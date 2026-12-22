//! One chat's side of a turn: commands, streaming and questions.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use teloxide_core::{
    ApiError, RequestError,
    payloads::SendMessageSetters,
    requests::Requester,
    types::{ChatAction, ChatId, InlineKeyboardButton, InlineKeyboardMarkup, MessageId, ReplyParameters},
};
use tokio::sync::oneshot;
use tokio_util::sync::CancellationToken;

use super::{
    Hub, Job, Open,
    api::{describe, edit, no_preview, send, split},
    links::{self, Buttons, Link},
    lock,
};
use crate::{
    assistant::{Chat, History, Outcome},
    outbox::Action,
    part::{Answer, Client, Question, Show},
    store::Result,
};

/// Telegram slows down bots that edit a message more often.
const PACE: Duration = Duration::from_secs(1);

impl Hub {
    /// Do what one message asks. `temporary` is this chat's temporary
    /// conversation, if it is in one.
    pub(super) async fn handle(self: &Arc<Self>, chat: ChatId, job: &Job, temporary: &mut Option<Chat>) -> Result<()> {
        let store = self.store();
        // It may have been unlinked while this waited in the queue.
        let Some(link) = links::link(store, &chat.to_string())? else { return Ok(()) };
        let config = self.assistant.config()?;
        let reply = link.is_group().then_some(job.message);
        let mode = format!("telegram/temporary/{chat}");
        let fresh = || Chat {
            history: History::Temporary(Mutex::default()),
            space: link.space,
            shared: false,
            via: "telegram".into(),
            recipient: link.chat.clone(),
        };
        if temporary.is_none() && store.meta(&mode)?.is_some() {
            // Going back to saving things without a word would be a bad surprise.
            *temporary = Some(fresh());
            let text = "nib was restarted. This is still a temporary chat, but its earlier messages are gone.";
            self.tell(chat, text, None).await;
        }
        let text = match job.command.as_str() {
            "ask" => {
                let talk =
                    Arc::new(Talk { hub: self.clone(), chat, reply, group: reply.is_some(), text: Mutex::default() });
                let saved;
                let here = match temporary {
                    Some(chat) => chat,
                    None => {
                        saved = Chat {
                            history: History::Saved(self.conversation(&link)?),
                            shared: link.is_group(),
                            ..fresh()
                        };
                        &saved
                    }
                };
                let destinations = self.assistant.destinations(&config);
                let turn = self.assistant.turn(here, &job.text, talk.clone(), job.stop.clone(), destinations);
                return if talk.answer(turn).await {
                    Ok(())
                } else {
                    crate::store::say("an answer could not be shown")
                };
            }
            "new" => {
                *temporary = None;
                links::drop_meta(store, &mode)?;
                links::set_conversation(store, &link.chat, None)?;
                "New conversation. Your notes and reminders are still there.".into()
            }
            "temp" if link.is_group() => "Temporary chats only work in a private chat.".into(),
            "temp" => {
                store.set_meta(&mode, "on")?;
                *temporary = Some(fresh());
                "This is now a temporary chat, until you send /new.\n\n\
                 nib does not save these messages, reads no notes or past conversations here, and forgets this chat \
                 when it stops. It still counts tokens.\n\n\
                 Telegram keeps the messages until you delete them here, and your model provider still receives them."
                    .into()
            }
            "notes" if link.is_group() => "Notes are only shown in a private chat.".into(),
            "notes" if !config.feature("notes") => "Notes are switched off.".into(),
            "notes" => {
                let notes = store.notes(link.space, false)?;
                let lines: Vec<String> = notes.iter().map(|n| format!("n{}: {} ({})", n.id, n.text, n.day)).collect();
                if lines.is_empty() { "No notes yet.".into() } else { lines.join("\n") }
            }
            "reminders" if !config.feature("reminders") => "Reminders are switched off.".into(),
            "reminders" => {
                let all = store.reminders(link.space, false)?;
                let lines: Vec<String> = all.iter().map(|r| store.describe_reminder(r)).collect();
                if lines.is_empty() { "No reminders.".into() } else { lines.join("\n") }
            }
            "unreadable" if link.is_group() => self.help(&link),
            "unreadable" => "I can only read text messages here.".into(),
            "start" | "help" => self.help(&link),
            other => format!("I do not know /{other}.\n\n{}", self.help(&link)),
        };
        self.tell(chat, &text, reply).await;
        Ok(())
    }

    fn conversation(&self, link: &Link) -> Result<i64> {
        if let Some(conversation) = link.conversation {
            return Ok(conversation);
        }
        let conversation = self.store().new_conversation(link.space)?;
        links::set_conversation(self.store(), &link.chat, Some(conversation))?;
        Ok(conversation)
    }

    fn help(&self, link: &Link) -> String {
        if link.is_group() {
            let me = &self.name;
            return format!(
                "Mention me, reply to me or use /ask and your question.\n\
                 /stop: stop the current answer\n\
                 /new@{me}: start a new conversation\n\
                 /reminders@{me}: list this group's reminders"
            );
        }
        "Just write to me.\n\
         /stop: stop the current answer\n\
         /new: start a new conversation\n\
         /temp: start a chat that nib does not save\n\
         /notes: what I have noted\n\
         /reminders: what I will remind you of\n\
         In a group, /link gives that group a space of its own."
            .into()
    }
}

/// The person's side of one turn.
struct Talk {
    hub: Arc<Hub>,
    chat: ChatId,
    /// In a group, the message this answers.
    reply: Option<MessageId>,
    group: bool,
    text: Mutex<String>,
}

impl Talk {
    /// Show the answer as it is written, then as it ended.
    async fn answer(&self, turn: impl Future<Output = Result<Outcome>>) -> bool {
        let over = CancellationToken::new();
        let turn = async {
            let outcome = turn.await;
            over.cancel();
            outcome
        };
        // An edit already on its way finishes first, so it cannot land on top
        // of the final text.
        let (outcome, (message, shown)) = tokio::join!(turn, self.stream(&over));
        let hub = &self.hub;
        if !matches!(links::link(hub.store(), &self.chat.to_string()), Ok(Some(_))) {
            return true;
        }
        let text = self.ending(outcome);
        let mut parts = split(&text).into_iter();
        if let Some(id) = message
            && let Some(first) = parts.next()
            && first != shown
        {
            match edit(&hub.bot, self.chat, id, first).await {
                Ok(()) => {}
                Err(RequestError::Api(ApiError::MessageToEditNotFound | ApiError::MessageCantBeEdited)) => {
                    if !hub.tell(self.chat, first, self.reply).await {
                        return false;
                    }
                }
                Err(e) => {
                    eprintln!("telegram: an answer was not finished on screen: {}", describe(&e));
                    return false;
                }
            }
        }
        for part in parts {
            if !hub.tell(self.chat, part, self.reply).await {
                return false;
            }
        }
        true
    }

    /// Keep one message up to date while the turn runs. Returns it with the
    /// text it shows.
    async fn stream(&self, over: &CancellationToken) -> (Option<MessageId>, String) {
        let (bot, chat) = (&self.hub.bot, self.chat);
        let (mut message, mut shown) = (None, String::new());
        let typing = async { drop(bot.send_chat_action(chat, ChatAction::Typing).await) };
        tokio::select! { () = over.cancelled() => return (message, shown), () = typing => {} }
        // A quick answer needs no half-written version.
        let mut pause = PACE / 2;
        loop {
            tokio::select! { () = over.cancelled() => return (message, shown), () = tokio::time::sleep(pause) => {} }
            pause = PACE;
            let now = split(&lock(&self.text)).first().map(ToString::to_string).unwrap_or_default();
            if now.is_empty() || now == shown {
                continue;
            }
            let sent = match message {
                Some(id) => bot.edit_message_text(chat, id, &now).await.map(|_| id),
                None => {
                    let mut first = bot.send_message(chat, &now).link_preview_options(no_preview());
                    if let Some(id) = self.reply {
                        first = first.reply_parameters(ReplyParameters::new(id).allow_sending_without_reply());
                    }
                    first.await.map(|m| m.id)
                }
            };
            match sent {
                Ok(id) => (message, shown) = (Some(id), now),
                Err(RequestError::RetryAfter(wait)) => pause = wait.duration().max(PACE),
                // It may have arrived, so do not start another one.
                Err(RequestError::Network(e)) if message.is_none() && !e.is_connect() => {
                    over.cancelled().await;
                    return (None, String::new());
                }
                Err(_) => {}
            }
        }
    }

    fn ending(&self, outcome: Result<Outcome>) -> String {
        let outcome = match outcome {
            Ok(outcome) => outcome,
            // Details can name files and hosts, which a group should not see.
            Err(_) if self.group => return "I could not answer that. The owner can find out why with nib.".into(),
            Err(e) => return format!("I could not answer that: {e}"),
        };
        let why = outcome.report.why.filter(|_| !self.group).map(|why| format!(": {why}")).unwrap_or_default();
        let note = match outcome.report.ended.as_str() {
            "done" if outcome.text.trim().is_empty() => "(no answer)".into(),
            "done" => return outcome.text,
            "stopped" if self.hub.stop.is_cancelled() => "(stopped, because nib is shutting down)".into(),
            "stopped" => "(stopped)".into(),
            "failed" => format!("(that did not work{why})"),
            "limited" => format!("(stopped at a limit{why})"),
            _ => format!("(incomplete{why})"),
        };
        format!("{}\n\n{note}", outcome.text.trim_end()).trim_start().to_string()
    }

    /// Put a question on the screen with two buttons, and wait.
    async fn ask(&self, question: &Question, action: Option<Action>) -> Result<Answer> {
        let (hub, chat) = (&self.hub, self.chat);
        let nonce = links::random(16)?;
        let button = |text: &str, data: &str| InlineKeyboardButton::callback(text, format!("{data}:{nonce}"));
        let buttons = InlineKeyboardMarkup::new([[button("Approve", "yes"), button("Decline", "no")]]);
        let text = format!("{}\n\n{}", question.title, question.detail);
        let mut parts = split(&text);
        let last = parts.pop().unwrap_or("Allow this?");
        let failed = |e: RequestError| format!("a question could not be shown: {}", describe(&e));
        // Every part must be on screen before there is anything to press.
        for part in parts {
            send(&hub.bot, chat, part, self.reply, None).await.map_err(failed)?;
        }
        let message = send(&hub.bot, chat, last, self.reply, Some(buttons)).await.map_err(failed)?.id;

        let mut seconds = self.hub.assistant.config()?.local.limits.approval_seconds.max(1) as u64;
        if let Some(shown) = action {
            links::keep_buttons(hub.store(), &nonce, &Buttons { chat: chat.0, message: message.0, shown })?;
            // The buttons outlive the turn, so let it end and leave them there.
            seconds = seconds.min(100);
        }
        let (answer, mut told) = oneshot::channel();
        {
            let mut questions = lock(&hub.questions);
            questions.retain(|_, open| !open.answer.is_closed());
            questions.insert(nonce.clone(), Open { chat, message, answer });
        }
        let waited = tokio::time::timeout(Duration::from_secs(seconds), &mut told).await;
        // A press at the last moment still counts.
        lock(&hub.questions).remove(&nonce);
        let told = waited.ok().and_then(|told| told.ok()).or_else(|| told.try_recv().ok());
        if told.is_none() && question.action.is_none() {
            hub.close(chat, message, last, "Nobody answered in time").await;
        }
        Ok(match told {
            Some(true) => Answer::Yes,
            Some(false) => Answer::No,
            None => Answer::Later,
        })
    }
}

#[async_trait]
impl Client for Talk {
    fn show(&self, what: Show<'_>) {
        let mut text = lock(&self.text);
        match what {
            Show::Text(more) => text.push_str(more),
            // The next request continues in a new paragraph.
            Show::Waiting if !text.is_empty() => text.push_str("\n\n"),
            Show::Notice(notice) => eprintln!("telegram: {notice}"),
            _ => {}
        }
    }

    async fn decide(&self, question: &Question) -> Answer {
        let action = question.action.map(|id| self.hub.store().action(id)).transpose();
        let asked = match action {
            Ok(action) => self.ask(question, action).await,
            Err(e) => Err(e),
        };
        asked.unwrap_or_else(|e| {
            eprintln!("telegram: {e}");
            Answer::Later
        })
    }
}
