//! Telegram as a client, and as a place reminders can go.
//!
//! One loop asks Telegram for updates and never waits for anything else, so
//! `/stop` works in the middle of an answer. Each linked chat has its own
//! queue and answers one message at a time.
//!
//! What a crash can do: an update is marked as seen and as waiting in one
//! commit, before Telegram is told it arrived. The waiting mark goes away
//! when the answer has been sent. A mark that is still there at the next
//! start means the message was cut off somewhere, so the person is told and
//! nothing runs a second time. No message is lost quietly, and none can
//! create two reminders.

mod api;
mod links;
mod talk;

use std::{
    collections::{HashMap, VecDeque},
    sync::{Arc, Mutex, MutexGuard, PoisonError},
    time::Duration,
};

use async_trait::async_trait;
use teloxide_core::{
    ApiError, Bot, RequestError,
    payloads::{AnswerCallbackQuerySetters, GetUpdatesSetters},
    requests::{Request, Requester},
    types::{AllowedUpdate, CallbackQuery, ChatId, Message, MessageId, Update, UpdateKind},
};
use tokio::{
    sync::{mpsc, oneshot},
    task::JoinSet,
};
use tokio_util::sync::CancellationToken;

use crate::{
    assistant::Assistant,
    config::Config,
    outbox::{Attempt, Delivery, Destination},
    part::Part,
    store::{Result, Store},
};
use api::{Account, describe, edit, send};
pub use links::{Link, begin_pairing, links, unlink};
use links::{Waiting, link};

pub struct Telegram;

/// Check the token with Telegram. Returns the bot's username, for a link like
/// `https://t.me/NAME?start=CODE`.
pub async fn bot_name(config: &Config) -> Result<String, String> {
    let me = Account::load(config)?.bot(20)?.get_me().await.map_err(|e| explain(&e).0)?;
    Ok(me.user.username.unwrap_or_default())
}

#[async_trait]
impl Destination for Account {
    fn name(&self) -> &str {
        "telegram"
    }
    async fn deliver(&self, _key: &str, recipient: &str, text: &str) -> Delivery {
        Account::deliver(self, recipient, text).await
    }
}

#[async_trait]
impl Part for Telegram {
    fn name(&self) -> &str {
        "telegram"
    }
    fn about(&self) -> &str {
        "lets you talk to the assistant from Telegram, which sees and keeps those messages"
    }
    fn destination(&self, config: &Config) -> Option<Arc<dyn Destination>> {
        Account::load(config).ok().map(|account| Arc::new(account) as Arc<dyn Destination>)
    }

    async fn command(&self, assistant: &Arc<Assistant>, arguments: &[String]) -> Result<(), String> {
        let store = &assistant.store;
        let words: Vec<&str> = arguments.iter().map(String::as_str).collect();
        match words.as_slice() {
            ["pair"] | ["pair", _] => {
                let space = store.space(words.get(1).unwrap_or(&"me"))?;
                let config = assistant.config()?;
                if !config.feature("telegram") {
                    return Err("telegram is off. `nib on telegram` first".into());
                }
                let name = bot_name(&config).await?;
                let code = begin_pairing(store, space)?;
                println!("Open https://t.me/{name}?start={code} on your phone, or send this to @{name}: {code}");
                println!("It works once, within ten minutes, while `nib up` is running.");
            }
            [] | ["links"] => {
                let all = links(store)?;
                if all.is_empty() {
                    println!("No chat is linked. `nib telegram pair` links yours.");
                }
                for link in all {
                    let kind = if link.is_group() { "group" } else { "private chat" };
                    println!("{}: {} ({kind})", link.chat, link.title);
                }
            }
            ["unlink", chat] => match unlink(store, chat)? {
                0 => println!("Unlinked."),
                n => println!("Unlinked. {n} waiting reminder(s) went there and are now paused, see `nib reminders`."),
            },
            _ => return Err("use `nib telegram pair`, `nib telegram links` or `nib telegram unlink CHAT`".into()),
        }
        Ok(())
    }

    async fn run(&self, assistant: Arc<Assistant>, stop: CancellationToken) -> Result<(), String> {
        let account = Account::load(&assistant.config()?)?;
        // Asking for updates holds the line for up to 30 seconds.
        let (bot, poller) = (account.bot(20)?, account.bot(45)?);
        let mut trouble = Trouble::default();
        let me = loop {
            tokio::select! {
                () = stop.cancelled() => return Ok(()),
                me = bot.get_me().send() => match me {
                    Ok(me) => break me,
                    Err(e) => trouble.wait(&e, &stop).await?,
                }
            }
        };
        links::tidy_up(&assistant.store)?;
        let hub = Arc::new(Hub {
            bot,
            id: me.user.id.0,
            name: me.user.username.unwrap_or_default(),
            assistant,
            // Its own, so that ending here does not end everything else.
            stop: stop.child_token(),
            questions: Mutex::default(),
        });
        let mut tasks = JoinSet::new();
        for (key, waiting) in links::interrupted(&hub.assistant.store, hub.id)? {
            tasks.spawn(hub.clone().own_up(key, waiting));
        }
        let ended = hub.listen(&poller, trouble, &mut tasks).await;
        // Answers in progress see the same stop. Give them a moment to say so.
        hub.stop.cancel();
        let finish = async { while tasks.join_next().await.is_some() {} };
        let _ = tokio::time::timeout(Duration::from_secs(5), finish).await;
        ended
    }
}

/// Trouble reaching Telegram, told once and not once per attempt.
#[derive(Default)]
struct Trouble {
    failures: u32,
    told: String,
}

impl Trouble {
    async fn wait(&mut self, e: &RequestError, stop: &CancellationToken) -> Result<(), String> {
        let (line, hopeless) = explain(e);
        if hopeless {
            return Err(line);
        }
        let mut wait = Duration::from_secs(1 << self.failures.min(6)).min(Duration::from_secs(60));
        if let RequestError::RetryAfter(asked) = e {
            wait = wait.max(asked.duration());
        }
        self.tell(line);
        self.failures += 1;
        tokio::select! { () = stop.cancelled() => {}, () = tokio::time::sleep(wait) => {} }
        Ok(())
    }
    fn tell(&mut self, line: String) {
        if self.told != line {
            eprintln!("telegram: {line}. Trying again quietly");
            self.told = line;
        }
    }
    fn over(&mut self) {
        if self.failures > 0 {
            eprintln!("telegram: connected again");
        }
        *self = Self::default();
    }
}

/// What went wrong, and whether trying again is pointless.
fn explain(e: &RequestError) -> (String, bool) {
    let other = "another program is already receiving this bot's messages. Stop it, or use a different bot here";
    match e {
        RequestError::Api(ApiError::InvalidToken) => {
            ("Telegram rejected the bot token. Get a new one from @BotFather and save it again".into(), true)
        }
        RequestError::Api(ApiError::TerminatedByOtherGetUpdates) => (other.into(), false),
        RequestError::Api(ApiError::Unknown(why)) if why.starts_with("Conflict") => (other.into(), false),
        RequestError::Api(ApiError::CantGetUpdates) => {
            ("this bot has a webhook, so its messages go to another program. Remove the webhook first".into(), false)
        }
        e => (describe(e), false),
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A question on someone's screen whose turn is still waiting for them.
struct Open {
    chat: ChatId,
    message: MessageId,
    answer: oneshot::Sender<bool>,
}

/// What the loop, the chats and their questions share.
struct Hub {
    bot: Bot,
    id: u64,
    name: String,
    assistant: Arc<Assistant>,
    stop: CancellationToken,
    questions: Mutex<HashMap<String, Open>>,
}

/// One chat's queue. `running` holds the questions not answered yet, so the
/// first one is what `/stop` means.
struct Room {
    jobs: mpsc::UnboundedSender<Job>,
    running: Arc<Mutex<VecDeque<CancellationToken>>>,
}

struct Job {
    key: String,
    message: MessageId,
    /// `ask`, or a command without its slash.
    command: String,
    text: String,
    stop: CancellationToken,
}

type Rooms = HashMap<ChatId, Room>;

impl Hub {
    fn store(&self) -> &Store {
        &self.assistant.store
    }

    async fn listen(
        self: &Arc<Self>,
        poller: &Bot,
        mut trouble: Trouble,
        tasks: &mut JoinSet<()>,
    ) -> Result<(), String> {
        let place = format!("telegram/offset/{}", self.id);
        // After a week without messages Telegram may start counting anywhere,
        // so an old position is worse than none. Repeats are caught anyway.
        let fresh = |at: i64| self.store().now() - at < 6 * 86_400;
        let saved = self.store().meta(&place)?;
        let mut next: Option<(i32, i64)> =
            saved.and_then(|t| t.split_once(' ').and_then(|(n, at)| Some((n.parse().ok()?, at.parse().ok()?))));
        let mut rooms = Rooms::new();
        while !self.stop.is_cancelled() {
            if self.assistant.config().is_ok_and(|c| !c.feature("telegram")) {
                return Ok(());
            }
            while tasks.try_join_next().is_some() {}
            let mut ask = poller
                .get_updates()
                .timeout(30)
                .allowed_updates([AllowedUpdate::Message, AllowedUpdate::CallbackQuery]);
            if let Some((offset, _)) = next.filter(|(_, at)| fresh(*at)) {
                ask = ask.offset(offset);
            }
            let updates = tokio::select! {
                () = self.stop.cancelled() => break,
                updates = ask.send() => updates,
            };
            let updates = match updates {
                Ok(updates) => updates,
                Err(e) => {
                    trouble.wait(&e, &self.stop).await?;
                    continue;
                }
            };
            trouble.over();
            let before = next;
            for update in updates {
                let after = update.id.as_offset();
                if let Err(e) = self.take(update, &mut rooms, tasks) {
                    // Nothing was saved, so do not tell Telegram it arrived.
                    trouble.tell(e.to_string());
                    tokio::time::sleep(Duration::from_secs(2)).await;
                    break;
                }
                next = Some((after, self.store().now()));
            }
            if let Some((offset, at)) = next.filter(|_| next != before) {
                // Only a shortcut for the next start, so failing is harmless.
                let _ = self.store().set_meta(&place, &format!("{offset} {at}"));
            }
        }
        Ok(())
    }

    /// Record one update and pass it on. Never waits for the network.
    fn take(self: &Arc<Self>, update: Update, rooms: &mut Rooms, tasks: &mut JoinSet<()>) -> Result<()> {
        let key = format!("{}/{}", self.id, update.id.0);
        match update.kind {
            UpdateKind::CallbackQuery(press) => {
                if links::receive(self.store(), &key, None)? {
                    self.press(press, tasks)?;
                }
                Ok(())
            }
            UpdateKind::Message(message) => self.message(key, &message, rooms, tasks),
            _ => Ok(()),
        }
    }

    fn message(
        self: &Arc<Self>,
        key: String,
        message: &Message,
        rooms: &mut Rooms,
        tasks: &mut JoinSet<()>,
    ) -> Result<()> {
        let Some(from) = message.from.as_ref().filter(|f| !f.is_bot) else { return Ok(()) };
        let (chat, person) = (message.chat.id, from.id.0.to_string());
        let (place, private) = (chat.to_string(), message.chat.is_private());
        let found = link(self.store(), &place)?;
        let text = message.text().unwrap_or_default();
        let (command, rest) = match self.read(text, message, private) {
            Some(read) => read,
            None => return Ok(()),
        };
        let say = |tasks: &mut JoinSet<()>, text: &'static str| {
            let hub = self.clone();
            tasks.spawn(async move {
                let _ = hub.tell(chat, text, None).await;
            });
        };

        if private {
            let start = command == "start" && !rest.is_empty();
            if start || (found.is_none() && links::looks_like_code(text)) {
                if !links::receive(self.store(), &key, None)? {
                    return Ok(());
                }
                let title = match &from.username {
                    Some(name) => format!("{} (@{name})", from.full_name()),
                    None => from.full_name(),
                };
                if links::pair(self.store(), if start { rest } else { text }, &place, &title)? {
                    say(tasks, PAIRED);
                    return Ok(());
                }
                if found.is_some() {
                    say(tasks, "That pairing code is wrong or too old. This chat stays linked as it was.");
                    return Ok(());
                }
            }
            if found.as_ref().is_none_or(|l| l.person != person) {
                // One reply ever, and nothing they wrote is kept.
                if self.store().first_time("telegram", &format!("stranger/{place}"))? {
                    say(tasks, STRANGER);
                }
                return Ok(());
            }
        } else if command == "link" || found.is_none() {
            // Only someone with a paired private chat can let a group in.
            let owner = link(self.store(), &person)?.is_some_and(|l| l.person == person);
            if owner && links::receive(self.store(), &key, None)? {
                if command != "link" {
                    say(tasks, "This group is not linked yet. Send /link here to give it a space of its own.");
                } else if found.is_some() {
                    say(tasks, "This group is already linked.");
                } else {
                    links::link_group(self.store(), &place, &person, message.chat.title().unwrap_or("group"))?;
                    say(tasks, GROUP);
                }
            }
            return Ok(());
        }

        if command == "stop" {
            if links::receive(self.store(), &key, None)? {
                match rooms.get(&chat).and_then(|r| lock(&r.running).front().cloned()) {
                    Some(running) => running.cancel(),
                    None => say(tasks, "Nothing is running."),
                }
            }
            return Ok(());
        }
        let waiting = Waiting { chat: chat.0, message: message.id.0 };
        if !links::receive(self.store(), &key, Some(&waiting))? {
            return Ok(());
        }
        let job = Job { key, message: message.id, command, text: rest.to_string(), stop: self.stop.child_token() };
        let gone = rooms.get(&chat).is_none_or(|r| r.jobs.is_closed());
        if gone {
            let (jobs, queue) = mpsc::unbounded_channel();
            let room = Room { jobs, running: Arc::default() };
            tasks.spawn(self.clone().room(chat, queue, room.running.clone()));
            rooms.insert(chat, room);
        }
        let room = &rooms[&chat];
        if job.command == "ask" {
            lock(&room.running).push_back(job.stop.clone());
        }
        // If the queue just closed, the waiting mark tells the person later.
        let _ = room.jobs.send(job);
        Ok(())
    }

    /// Split a message into a command and the rest. `None` if it is not for
    /// this bot. In a group that takes a mention, a reply or a command.
    fn read<'a>(&self, text: &'a str, message: &Message, private: bool) -> Option<(String, &'a str)> {
        let text = text.trim();
        if let Some(line) = text.strip_prefix('/') {
            let (word, rest) = line.split_once(char::is_whitespace).unwrap_or((line, ""));
            let (word, to) = word.split_once('@').map_or((word, None), |(word, to)| (word, Some(to)));
            let mine = to.is_some_and(|to| to.eq_ignore_ascii_case(&self.name));
            let word = word.to_lowercase();
            let bare = to.is_none() && (private || matches!(word.as_str(), "ask" | "link" | "stop"));
            if !mine && !bare {
                return None;
            }
            return Some(if word == "ask" && rest.trim().is_empty() {
                ("help".into(), "")
            } else {
                (word, rest.trim())
            });
        }
        let ask = |text: &'a str| (if text.is_empty() { "unreadable" } else { "ask" }.to_string(), text);
        if private {
            return Some(ask(text));
        }
        let to_me = message.reply_to_message().and_then(|m| m.from.as_ref()).is_some_and(|f| f.id.0 == self.id);
        // A name inside the sentence stays there. At either end it is only an address.
        let name = format!("@{}", self.name);
        let is_name = |word: &str| word.trim_end_matches([',', ':', '.', '!', '?']).eq_ignore_ascii_case(&name);
        let named = text.split_whitespace().any(is_name);
        if !named && !to_me {
            return None;
        }
        let first = text.split_whitespace().next().filter(|w| is_name(w)).map_or(0, str::len);
        let text = text[first..].trim_start();
        let last = text.split_whitespace().next_back().filter(|w| is_name(w)).map_or(0, str::len);
        Some(ask(text[..text.len() - last].trim_end()))
    }

    /// Answer one chat's messages in order.
    async fn room(
        self: Arc<Self>,
        chat: ChatId,
        mut queue: mpsc::UnboundedReceiver<Job>,
        running: Arc<Mutex<VecDeque<CancellationToken>>>,
    ) {
        let mut temporary = None;
        loop {
            let job = tokio::select! {
                biased;
                // What is left in the queue is mentioned at the next start.
                () = self.stop.cancelled() => return,
                job = queue.recv() => job,
            };
            let Some(job) = job else { return };
            let mut told = true;
            if let Err(e) = self.handle(chat, &job, &mut temporary).await {
                eprintln!("telegram: {e}");
                let sorry = "Something went wrong on the computer nib runs on, so the answer may be missing here.";
                told = self.tell(chat, sorry, Some(job.message)).await;
            }
            if job.command == "ask" {
                lock(&running).pop_front();
            }
            // If not even that arrived, the next start mentions the message.
            if told && let Err(e) = links::answered(self.store(), &job.key) {
                eprintln!("telegram: {e}");
            }
        }
    }

    /// After a restart: say which message was cut off. Running it again could
    /// do something twice.
    async fn own_up(self: Arc<Self>, key: String, waiting: Waiting) {
        let chat = ChatId(waiting.chat);
        if let Ok(Some(_)) = link(self.store(), &chat.to_string()) {
            let text = "nib stopped before it finished with this message or could show you the answer. I have not tried it again. \
                        Check /reminders if it asked for one, and send it again if you still need it.";
            if let Err(e) = send(&self.bot, chat, text, Some(MessageId(waiting.message)), None).await {
                eprintln!("telegram: could not say that a message was interrupted: {}", describe(&e));
                if matches!(&e, RequestError::Network(e) if e.is_connect()) {
                    return;
                }
            }
        }
        let _ = links::answered(self.store(), &key);
    }

    /// False if any of it was not sent.
    async fn tell(&self, chat: ChatId, text: &str, reply: Option<MessageId>) -> bool {
        for part in api::split(text) {
            if let Err(e) = send(&self.bot, chat, part, reply, None).await {
                eprintln!("telegram: a message was not sent: {}", describe(&e));
                return false;
            }
        }
        true
    }

    /// Someone pressed a button. It counts only from the person who paired
    /// the chat, in that chat, on the message that asked.
    fn press(self: &Arc<Self>, press: CallbackQuery, tasks: &mut JoinSet<()>) -> Result<()> {
        let hub = self.clone();
        let (Some(message), Some(data)) = (&press.message, &press.data) else { return Ok(()) };
        let (chat, id) = (message.chat().id, message.id());
        let shown = message.regular_message().and_then(Message::text).unwrap_or("Your decision").to_string();
        let answer = |tasks: &mut JoinSet<()>, text: &'static str, note: Option<&'static str>| {
            let (query, shown) = (press.id.clone(), shown.clone());
            tasks.spawn(async move {
                let _ = hub.bot.answer_callback_query(query).text(text).await;
                if let Some(note) = note {
                    hub.close(chat, id, &shown, note).await;
                }
            });
        };
        let owner = link(self.store(), &chat.to_string())?;
        let Some(owner) = owner.filter(|l| l.person == press.from.id.0.to_string()) else {
            answer(tasks, "Only the person who linked this chat can decide that.", None);
            return Ok(());
        };
        let (yes, nonce) = match data.split_once(':') {
            Some(("yes", nonce)) => (true, nonce.to_string()),
            Some(("no", nonce)) => (false, nonce.to_string()),
            _ => {
                answer(tasks, NOT_VALID, None);
                return Ok(());
            }
        };
        {
            let mut questions = lock(&self.questions);
            let here = questions.get(&nonce).is_some_and(|q| (q.chat, q.message) == (chat, id));
            if here
                && let Some(open) = questions.remove(&nonce)
                && !open.answer.is_closed()
            {
                // The waiting turn acts on this, so the buttons must not.
                links::use_buttons(self.store(), &nonce)?;
                if open.answer.send(yes).is_ok() {
                    let text = if yes { "Approved" } else { "Declined" };
                    answer(tasks, text, Some(text));
                    return Ok(());
                }
            }
        }
        // The turn that asked is over, or another process asked.
        let buttons = links::buttons(self.store(), &nonce)?
            .filter(|b| (b.chat, b.message, b.shown.space) == (chat.0, id.0, owner.space));
        let Some(buttons) = buttons else {
            answer(tasks, NOT_VALID, Some(NOT_VALID));
            return Ok(());
        };
        if !links::use_buttons(self.store(), &nonce)? {
            answer(tasks, NOT_VALID, None);
            return Ok(());
        }
        let hub = self.clone();
        tasks.spawn(async move {
            let _ = hub.bot.answer_callback_query(press.id).text(if yes { "Approving" } else { "Declined" }).await;
            let note = hub.decide_late(&buttons.shown, yes).await.unwrap_or_else(|e| format!("{NOT_VALID} ({e})"));
            hub.close(chat, id, &shown, &note).await;
        });
        Ok(())
    }

    /// Decide on an action whose turn no longer waits for the answer.
    async fn decide_late(&self, shown: &crate::outbox::Action, yes: bool) -> Result<String> {
        let store = self.store();
        let state = store.action(shown.id)?.state;
        if state != "waiting" {
            return Ok(format!("{NOT_VALID}, it is already {state}"));
        }
        if !yes {
            store.decline(shown.id)?;
            return Ok("Declined".into());
        }
        let config = self.assistant.config()?;
        // The turn gave up waiting, or is over. From here the action stands on
        // this person's approval alone.
        store.detach(shown.id)?;
        store.approve(shown, config.local.limits.approval_seconds, "owner, on Telegram")?;
        Ok(match self.assistant.destinations(&config).attempt(store, shown.id).await? {
            Attempt::Delivered(_) => "Approved and delivered".into(),
            other => format!("Approved, but {other}"),
        })
    }

    /// Take the buttons off a question and say how it went.
    async fn close(&self, chat: ChatId, id: MessageId, shown: &str, note: &str) {
        let text = format!("{shown}\n\n{note}");
        let text = if api::split(&text).len() == 1 { text } else { note.to_string() };
        if let Err(e) = edit(&self.bot, chat, id, &text).await {
            eprintln!("telegram: a question was not updated: {}", describe(&e));
        }
    }
}

const NOT_VALID: &str = "This is no longer valid";
const STRANGER: &str = "This is a private assistant. If it is yours, send the pairing code from your computer.";
const PAIRED: &str = "Paired. This chat now talks to your assistant, and only you can use it here. \
                      Telegram keeps what is written in this chat. Send /help to see what I can do.";
const GROUP: &str = "Linked. This group has a space of its own, and I cannot see anyone's private notes from here. \
                     Mention me, reply to me or use /ask.";
