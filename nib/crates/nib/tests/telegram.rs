//! The Telegram client against a small Bot API server in this process.
#![cfg(feature = "telegram")]

use std::{
    collections::VecDeque,
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicI64, Ordering},
    },
    time::Duration,
};

use nib::{
    Assistant, Edition, Part,
    offline::Offline,
    outbox::Delivery,
    parts::telegram::{Telegram, begin_pairing, bot_name, links, unlink},
    when::Clock,
};
use nib_model::{EventStream, Provider, Request};
use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
    task::JoinHandle,
};
use tokio_util::sync::CancellationToken;

const TOKEN: &str = "4242:THE-SECRET-TOKEN";
const OWNER: i64 = 7;
const STRANGER: i64 = 8;
const GROUP: i64 = -100;

/// What the server does with the next `sendMessage` instead of accepting it.
#[derive(Clone, Copy)]
enum Fault {
    Status(u16, &'static str),
    Drop,
    Garbage,
    Pass,
}

#[derive(Default)]
struct Api {
    updates: Mutex<Vec<Value>>,
    calls: Mutex<Vec<(String, Value)>>,
    faults: Mutex<VecDeque<Fault>>,
    /// Answer every `getUpdates` like this.
    polling: Mutex<Option<(u16, &'static str)>>,
    next: AtomicI64,
}

impl Api {
    async fn start() -> (Arc<Self>, String) {
        let api = Arc::new(Self { next: AtomicI64::new(1000), ..Self::default() });
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        let server = api.clone();
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                let api = server.clone();
                tokio::spawn(async move { api.serve(socket).await });
            }
        });
        (api, url)
    }

    async fn serve(&self, socket: TcpStream) -> Option<()> {
        let mut socket = BufReader::new(socket);
        loop {
            let (mut line, mut length) = (String::new(), 0);
            socket.read_line(&mut line).await.ok().filter(|n| *n > 0)?;
            let path = line.split(' ').nth(1)?.to_string();
            loop {
                let mut header = String::new();
                socket.read_line(&mut header).await.ok()?;
                if let Some(n) = header.to_lowercase().strip_prefix("content-length:") {
                    length = n.trim().parse().ok()?;
                }
                if header.trim().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; length];
            socket.read_exact(&mut body).await.ok()?;
            let body: Value = serde_json::from_slice(&body).unwrap_or_default();
            let (token, method) = path.strip_prefix("/bot")?.split_once('/')?;
            let (status, answer) =
                if token == TOKEN { self.answer(method, body).await? } else { (401, refusal(401, "Unauthorized")) };
            let head = format!("HTTP/1.1 {status} x\r\ncontent-length: {}\r\n\r\n", answer.len());
            socket.write_all((head + &answer).as_bytes()).await.ok()?;
        }
    }

    /// `None` hangs up without a word.
    async fn answer(&self, method: &str, body: Value) -> Option<(u16, String)> {
        let ok = |result: Value| Some((200, json!({ "ok": true, "result": result }).to_string()));
        if method == "GetUpdates" {
            self.calls.lock().unwrap().push((method.into(), body.clone()));
            if let Some((status, why)) = *self.polling.lock().unwrap() {
                return Some((status, refusal(status, why)));
            }
            for _ in 0..10 {
                // Each entry goes out once, whatever the offset says, so a test
                // can send an update again after it was confirmed.
                let ready = std::mem::take(&mut *self.updates.lock().unwrap());
                if !ready.is_empty() {
                    return ok(json!(ready));
                }
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            return ok(json!([]));
        }
        let chat = body["chat_id"].clone();
        self.calls.lock().unwrap().push((method.into(), body.clone()));
        if method.eq_ignore_ascii_case("sendMessage") {
            let fault = self.faults.lock().unwrap().pop_front();
            match fault {
                Some(Fault::Drop) => return None,
                Some(Fault::Garbage) => return Some((200, "<html>".into())),
                Some(Fault::Status(status, why)) => return Some((status, refusal(status, why))),
                Some(Fault::Pass) | None => {}
            }
        }
        match method {
            "GetMe" => ok(json!({ "id": 4242, "is_bot": true, "first_name": "nib", "username": "nib_test_bot",
                "can_join_groups": true, "can_read_all_group_messages": false, "supports_inline_queries": false,
                "has_main_web_app": false })),
            "SendMessage" | "sendMessage" | "EditMessageText" => {
                let id = body["message_id"].as_i64().unwrap_or_else(|| self.next.fetch_add(1, Ordering::SeqCst));
                ok(json!({ "message_id": id, "date": 1_900_000_000, "chat": room(chat.as_i64().unwrap()),
                    "text": body["text"] }))
            }
            _ => ok(json!(true)),
        }
    }

    fn say(&self, update: i64, chat: i64, from: i64, text: &str) {
        self.push(update, chat, from, json!({ "text": text }));
    }
    fn push(&self, update: i64, chat: i64, from: i64, extra: Value) {
        let mut message =
            json!({ "message_id": update, "date": 1_900_000_000, "chat": room(chat), "from": user(from) });
        message.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        self.updates.lock().unwrap().push(json!({ "update_id": update, "message": message }));
    }
    /// Press a button on a message this server gave out.
    fn press(&self, update: i64, from: i64, question: &(i64, Value), button: usize, chat: i64) {
        let data = &question.1["reply_markup"]["inline_keyboard"][0][button]["callback_data"];
        self.updates.lock().unwrap().push(json!({ "update_id": update, "callback_query": {
            "id": update.to_string(), "from": user(from), "chat_instance": "x", "data": data,
            "message": { "message_id": question.0, "date": 1_900_000_000, "chat": room(chat), "text": question.1["text"] } } }));
    }

    /// Texts sent or edited into a chat, in order.
    fn texts(&self, chat: i64) -> Vec<String> {
        let calls = self.calls.lock().unwrap();
        let here = calls.iter().filter(|(_, b)| b["chat_id"].as_i64() == Some(chat));
        here.filter_map(|(_, b)| b["text"].as_str().map(str::to_string)).collect()
    }
    fn count(&self, method: &str) -> usize {
        self.calls.lock().unwrap().iter().filter(|(m, _)| m == method).count()
    }
    fn toasts(&self) -> Vec<String> {
        let calls = self.calls.lock().unwrap();
        let toasts = calls.iter().filter(|(m, _)| m == "AnswerCallbackQuery");
        toasts.filter_map(|(_, b)| b["text"].as_str().map(str::to_string)).collect()
    }
    /// The question with buttons, and the id its message got.
    async fn question(&self, nth: usize) -> (i64, Value) {
        for _ in 0..500 {
            let found = {
                let calls = self.calls.lock().unwrap();
                let sent = calls.iter().filter(|(m, _)| m == "SendMessage").map(|(_, b)| b).enumerate();
                sent.filter(|(_, b)| b["reply_markup"].is_object()).nth(nth).map(|(i, b)| (1000 + i as i64, b.clone()))
            };
            // Also lets the bot hear which id it got.
            tokio::time::sleep(Duration::from_millis(50)).await;
            if let Some(found) = found {
                return found;
            }
        }
        panic!("no question was asked: {:?}", self.calls.lock().unwrap());
    }
    async fn hears(&self, chat: i64, what: &str) -> String {
        for _ in 0..500 {
            if let Some(found) = self.texts(chat).into_iter().find(|t| t.contains(what)) {
                return found;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("chat {chat} never heard {what:?}, only {:?}", self.texts(chat));
    }
}

fn refusal(status: u16, why: &str) -> String {
    let mut body = json!({ "ok": false, "error_code": status, "description": why });
    if status == 429 {
        body["parameters"] = json!({ "retry_after": 1 });
    }
    body.to_string()
}
fn room(id: i64) -> Value {
    if id < 0 {
        json!({ "id": id, "type": "group", "title": "Quartet" })
    } else {
        json!({ "id": id, "type": "private", "first_name": "Someone" })
    }
}
fn user(id: i64) -> Value {
    json!({ "id": id, "is_bot": false, "first_name": "Someone" })
}

struct Hands(AtomicI64);
impl Clock for Hands {
    fn unix(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

/// The offline rules, keeping every request for inspection.
#[derive(Default)]
struct Recorder(Mutex<Vec<String>>);
impl Provider for Recorder {
    fn destination(&self) -> nib_model::Destination {
        Offline.destination()
    }
    fn stream(&self, request: Request) -> EventStream {
        self.0.lock().unwrap().push(format!("{request:?}"));
        Offline.stream(request)
    }
}

struct Bench {
    home: tempfile::TempDir,
    api: Arc<Api>,
    clock: Arc<Hands>,
    sent: Arc<Recorder>,
    assistant: Arc<Assistant>,
    me: i64,
    up: Option<(JoinHandle<Result<(), String>>, CancellationToken)>,
}

fn open(home: &Path, clock: &Arc<Hands>, sent: &Arc<Recorder>) -> Arc<Assistant> {
    Assistant::open(home, Edition::standard().provider(sent.clone()), clock.clone()).unwrap()
}

impl Bench {
    async fn new() -> Self {
        let (api, url) = Api::start().await;
        let home = tempfile::tempdir().unwrap();
        let local = format!(
            "zone = \"Europe/Amsterdam\"\n[model]\nprotocol = \"offline\"\n[features]\ntelegram = true\nmessages = true\n\
             [contacts.ana]\nvia = \"practice\"\naddress = \"ana@example.org\"\n[extra.telegram]\napi = \"{url}\"\n"
        );
        std::fs::write(home.path().join("local.toml"), local).unwrap();
        std::fs::write(home.path().join("secrets.toml"), format!("TELEGRAM_BOT_TOKEN = \"{TOKEN}\"\n")).unwrap();
        let clock = Arc::new(Hands(AtomicI64::new(1_900_000_000)));
        let sent = Arc::new(Recorder::default());
        let assistant = open(home.path(), &clock, &sent);
        let me = assistant.store.space("me").unwrap();
        Self { home, api, clock, sent, assistant, me, up: None }
    }
    /// With the owner's chat paired and the loop running.
    async fn paired() -> Self {
        let mut bench = Self::new().await;
        bench.start();
        let code = begin_pairing(&bench.assistant.store, bench.me).unwrap();
        bench.api.say(1, OWNER, OWNER, &format!("/start {code}"));
        bench.api.hears(OWNER, "Paired").await;
        bench
    }
    fn start(&mut self) {
        let (assistant, stop) = (self.assistant.clone(), CancellationToken::new());
        let until = stop.clone();
        self.up = Some((tokio::spawn(async move { Telegram.run(assistant, until).await }), stop));
    }
    /// End the loop with no chance to tidy up, and open everything again.
    async fn crash(&mut self) {
        let (task, _) = self.up.take().unwrap();
        task.abort();
        let _ = task.await;
        // The server must notice too, or it hands updates to a dead line.
        tokio::time::sleep(Duration::from_millis(300)).await;
        // Nothing may still hold the old store, or its turns would look alive.
        let empty = tempfile::tempdir().unwrap();
        let old = std::mem::replace(&mut self.assistant, open(empty.path(), &self.clock, &self.sent));
        assert_eq!(Arc::strong_count(&old), 1);
        drop(old);
        self.assistant = open(self.home.path(), &self.clock, &self.sent);
        self.start();
    }
    fn rows(&self, table: &str) -> i64 {
        let db = rusqlite::Connection::open(self.home.path().join("nib.db")).unwrap();
        db.query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0)).unwrap()
    }
    fn state(&self, action: i64) -> String {
        self.assistant.store.action(action).unwrap().state
    }
    fn inbox(&self) -> usize {
        std::fs::read_to_string(self.home.path().join("practice-inbox.jsonl")).unwrap_or_default().lines().count()
    }
    async fn deliver(&self, to: &str, text: &str) -> Delivery {
        let config = self.assistant.config().unwrap();
        self.assistant.destinations(&config).get("telegram").unwrap().deliver("nib-1", to, text).await
    }
}

async fn soon(what: impl Fn() -> bool) {
    for _ in 0..500 {
        if what() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("it never happened");
}
async fn a_moment() {
    tokio::time::sleep(Duration::from_millis(500)).await;
}

#[tokio::test]
async fn a_code_pairs_one_private_chat_once() {
    let bench = Bench::paired().await;
    let all = links(&bench.assistant.store).unwrap();
    assert_eq!((all.len(), all[0].chat.as_str(), all[0].person.as_str(), all[0].space), (1, "7", "7", bench.me));
    bench.api.say(2, OWNER, OWNER, "Remember that rehearsal is at the Fox");
    bench.api.hears(OWNER, "Fox").await;
    soon(|| bench.assistant.store.notes(bench.me, false).unwrap().len() == 1).await;
    // The code is spent.
    let code = begin_pairing(&bench.assistant.store, bench.me).unwrap();
    assert!(code.len() >= 8);
    bench.api.say(3, OWNER, OWNER, &format!("/start {code}"));
    soon(|| bench.api.texts(OWNER).iter().filter(|t| t.contains("Paired")).count() == 2).await;
    bench.api.say(4, STRANGER, STRANGER, &code);
    bench.api.hears(STRANGER, "private assistant").await;
    assert_eq!(links(&bench.assistant.store).unwrap().len(), 1);
}

#[tokio::test]
async fn wrong_and_old_codes_do_not_pair() {
    let mut bench = Bench::new().await;
    bench.start();
    let store = bench.assistant.store.clone();
    let code = begin_pairing(&store, bench.me).unwrap();
    for guess in 0..5 {
        bench.api.say(10 + guess, STRANGER, STRANGER, "/start AAAABBBB");
    }
    bench.api.say(20, OWNER, OWNER, &code);
    bench.api.hears(OWNER, "private assistant").await;
    assert!(links(&store).unwrap().is_empty(), "five wrong guesses must end a code");

    let code = begin_pairing(&store, bench.me).unwrap();
    bench.clock.0.fetch_add(601, Ordering::SeqCst);
    bench.api.say(21, OWNER, OWNER, &code);
    a_moment().await;
    assert!(links(&store).unwrap().is_empty(), "an old code must not work");

    // Ordinary words are not guesses, and lower case is fine.
    let code = begin_pairing(&store, bench.me).unwrap();
    for word in 0..6 {
        bench.api.say(30 + word, STRANGER, STRANGER, "hello there");
    }
    bench.api.say(40, OWNER, OWNER, &code.to_lowercase());
    bench.api.hears(OWNER, "Paired").await;
    assert_eq!(bench.api.texts(STRANGER).len(), 1, "a stranger gets one reply");
    assert!(begin_pairing(&store, store.make_space("room", true).unwrap()).is_err());
}

#[tokio::test]
async fn strangers_reach_nothing() {
    let bench = Bench::paired().await;
    for n in 0..3 {
        bench.api.say(10 + n, STRANGER, STRANGER, "xyzzy, what is on my calendar?");
    }
    bench.api.say(15, GROUP, STRANGER, "/link");
    bench.api.say(16, GROUP, STRANGER, "@nib_test_bot hello");
    bench.api.hears(STRANGER, "private assistant").await;
    a_moment().await;
    assert_eq!(bench.api.texts(STRANGER).len(), 1);
    assert!(bench.api.texts(GROUP).is_empty());
    assert_eq!((bench.rows("messages"), bench.rows("turns"), bench.rows("links")), (0, 0, 1));
    assert!(bench.sent.0.lock().unwrap().is_empty());
    let file = std::fs::read(bench.home.path().join("nib.db-wal")).unwrap_or_default();
    assert!(!file.windows(5).any(|w| w == b"xyzzy"));
}

#[tokio::test]
async fn a_repeat_does_nothing_and_a_second_message_does() {
    let bench = Bench::paired().await;
    let text = "Remind me in 1 minute to call the plumber";
    bench.api.say(10, OWNER, OWNER, text);
    bench.api.hears(OWNER, "Scheduled").await;
    bench.api.updates.lock().unwrap().push(json!({ "update_id": 1, "message": {
        "message_id": 1, "date": 1, "chat": room(OWNER), "from": user(OWNER), "text": text } }));
    bench.api.say(10, OWNER, OWNER, text);
    a_moment().await;
    let reminders = || bench.assistant.store.reminders(bench.me, false).unwrap();
    assert_eq!(reminders().len(), 1);
    assert_eq!((reminders()[0].via.as_str(), reminders()[0].recipient.as_str()), ("telegram", "7"));
    // Someone who says it twice means it twice.
    bench.api.say(11, OWNER, OWNER, text);
    soon(|| reminders().len() == 2).await;

    bench.clock.0.fetch_add(61, Ordering::SeqCst);
    let destinations = bench.assistant.destinations(&bench.assistant.config().unwrap());
    let sent = nib::reminders::deliver_due(&bench.assistant.store, &destinations).await.unwrap();
    assert_eq!(sent.len(), 2);
    assert_eq!(bench.api.texts(OWNER).iter().filter(|t| *t == "Reminder: call the plumber").count(), 2);
}

#[tokio::test]
async fn a_question_nobody_answers_waits_with_its_buttons() {
    let bench = Bench::paired().await;
    let mut config = bench.assistant.config().unwrap();
    config.local.limits.approval_seconds = 1;
    config.save_local().unwrap();
    bench.api.say(10, OWNER, OWNER, "tell ana no hurry");
    let question = bench.api.question(0).await;
    bench.api.hears(OWNER, "waits for the person's approval").await;
    assert_eq!((bench.state(1).as_str(), bench.inbox()), ("waiting", 0));
    bench.api.press(11, OWNER, &question, 0, OWNER);
    bench.api.hears(OWNER, "Approved and delivered").await;
    assert_eq!((bench.state(1).as_str(), bench.inbox()), ("delivered", 1));

    // Stopping while it asks declines it, and the buttons know.
    config.local.limits.approval_seconds = 60;
    config.save_local().unwrap();
    bench.api.say(12, OWNER, OWNER, "tell ana too late");
    let question = bench.api.question(1).await;
    bench.api.say(13, OWNER, OWNER, "/stop");
    bench.api.hears(OWNER, "(stopped)").await;
    bench.api.press(14, OWNER, &question, 0, OWNER);
    bench.api.hears(OWNER, "already declined").await;
    assert_eq!((bench.state(2).as_str(), bench.inbox()), ("declined", 1));
}

#[tokio::test]
async fn stop_works_in_the_middle_and_the_queue_goes_on() {
    let bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "count to 200");
    bench.api.say(11, OWNER, OWNER, "hello");
    bench.api.hears(OWNER, "1 2 3").await;
    tokio::time::sleep(Duration::from_millis(2200)).await;
    let edits = bench.api.count("EditMessageText");
    assert_eq!(bench.api.texts(OWNER).iter().filter(|t| t.contains("Hello")).count(), 0, "one at a time");
    assert!((1..=4).contains(&edits), "{edits} edits in about three seconds");
    let asked = std::time::Instant::now();
    bench.api.say(12, OWNER, OWNER, "/stop");
    let last = bench.api.hears(OWNER, "(stopped)").await;
    assert!(asked.elapsed() < Duration::from_secs(2), "{:?}", asked.elapsed());
    assert!(last.starts_with("1 2 3") && !last.contains("200"));
    bench.api.hears(OWNER, "Hello. I am running").await;
    bench.api.say(13, OWNER, OWNER, "/stop");
    bench.api.hears(OWNER, "Nothing is running").await;
}

#[tokio::test]
async fn only_the_owners_button_approves() {
    let bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "tell ana hello from the bus");
    let question = bench.api.question(0).await;
    let text = question.1["text"].as_str().unwrap();
    assert!(text.contains("ana@example.org") && text.contains("hello from the bus"), "{text}");
    bench.api.say(11, OWNER, OWNER, "yes");
    bench.api.press(12, STRANGER, &question, 0, OWNER);
    bench.api.press(13, STRANGER, &question, 0, STRANGER);
    // The right person on another message.
    bench.api.press(14, OWNER, &(question.0 + 50, question.1.clone()), 0, OWNER);
    soon(|| bench.api.toasts().len() == 3).await;
    a_moment().await;
    assert_eq!((bench.state(1).as_str(), bench.inbox()), ("waiting", 0));
    bench.api.press(15, OWNER, &question, 0, OWNER);
    bench.api.hears(OWNER, "Sent to ana").await;
    assert_eq!((bench.state(1).as_str(), bench.inbox()), ("delivered", 1));
    bench.api.press(16, OWNER, &question, 0, OWNER);
    soon(|| bench.api.toasts().last().unwrap().contains("no longer valid")).await;
    assert_eq!(bench.inbox(), 1);

    bench.api.say(20, OWNER, OWNER, "tell ana never mind");
    let question = bench.api.question(1).await;
    bench.api.press(21, OWNER, &question, 1, OWNER);
    soon(|| bench.state(2) == "declined").await;
    assert_eq!(bench.inbox(), 1);
}

#[tokio::test]
async fn buttons_still_work_after_a_restart_but_only_for_what_was_shown() {
    let mut bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "tell ana first");
    let first = bench.api.question(0).await;
    bench.crash().await;
    let notice = bench.api.hears(OWNER, "stopped before it finished").await;
    assert!(notice.contains("not tried it again"));
    assert_eq!((bench.state(1).as_str(), bench.rows("actions")), ("waiting", 1));
    bench.api.press(11, OWNER, &first, 0, OWNER);
    bench.api.hears(OWNER, "Approved and delivered").await;
    assert_eq!((bench.state(1).as_str(), bench.inbox()), ("delivered", 1));

    bench.api.say(12, OWNER, OWNER, "tell ana second");
    let second = bench.api.question(1).await;
    bench.crash().await;
    let db = rusqlite::Connection::open(bench.home.path().join("nib.db")).unwrap();
    db.execute("UPDATE actions SET content = 'something else' WHERE id = 2", []).unwrap();
    bench.api.press(13, OWNER, &second, 0, OWNER);
    bench.api.hears(OWNER, "changed since it was shown").await;
    assert_eq!((bench.state(2).as_str(), bench.inbox()), ("waiting", 1));
}

#[tokio::test]
async fn an_interrupted_message_is_owned_up_to_and_not_run_again() {
    let mut bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "count to 300");
    bench.api.say(11, OWNER, OWNER, "Remind me in 1 minute to stretch");
    bench.api.hears(OWNER, "1 2").await;
    bench.crash().await;
    let notices = || bench.api.texts(OWNER).iter().filter(|t| t.contains("stopped before it finished")).count();
    soon(|| notices() == 2).await;
    // Telegram may send both again.
    bench.api.say(10, OWNER, OWNER, "count to 300");
    bench.api.say(11, OWNER, OWNER, "Remind me in 1 minute to stretch");
    a_moment().await;
    assert_eq!((bench.rows("reminders"), bench.rows("messages")), (0, 1));
    drop(bench.api.calls.lock().unwrap().drain(..));
    bench.crash().await;
    a_moment().await;
    assert_eq!(bench.api.texts(OWNER).len(), 0, "it says so once");
}

#[tokio::test]
async fn a_group_has_its_own_space() {
    let bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "Remember that the surprise party is at the Heron");
    bench.api.hears(OWNER, "Heron").await;
    bench.api.say(11, GROUP, OWNER, "/ask where is the party?");
    bench.api.hears(GROUP, "not linked yet").await;
    bench.api.say(12, GROUP, OWNER, "/link");
    bench.api.hears(GROUP, "Linked").await;
    let before = bench.sent.0.lock().unwrap().len();
    bench.api.say(13, GROUP, STRANGER, "where is the surprise party?");
    a_moment().await;
    assert_eq!(bench.sent.0.lock().unwrap().len(), before, "it answers only when addressed");

    bench.api.say(14, GROUP, STRANGER, "@nib_test_bot where is the surprise party?");
    bench.api.say(15, GROUP, STRANGER, "/ask where is the surprise party?");
    let reply = json!({ "text": "where is the surprise party?", "reply_to_message": { "message_id": 1, "date": 1,
        "chat": room(GROUP), "text": "x", "from": { "id": 4242, "is_bot": true, "first_name": "nib" } } });
    bench.api.push(16, GROUP, OWNER, reply);
    bench.api.say(17, GROUP, OWNER, "/notes@nib_test_bot");
    bench.api.say(18, GROUP, OWNER, "/new@some_other_bot");
    soon(|| bench.api.texts(GROUP).iter().filter(|t| t.contains("nothing saved")).count() == 3).await;
    bench.api.hears(GROUP, "only shown in a private chat").await;
    assert!(bench.api.texts(GROUP).iter().all(|t| !t.contains("Heron")));
    assert!(bench.sent.0.lock().unwrap()[before..].iter().all(|r| !r.contains("Heron")));
    let (id, _, shared) =
        bench.assistant.store.spaces().unwrap().into_iter().find(|(_, name, _)| name == "telegram:-100").unwrap();
    assert!(shared && id != bench.me);
    // Taking away the owner's chat takes the group with it.
    unlink(&bench.assistant.store, "7").unwrap();
    assert!(links(&bench.assistant.store).unwrap().is_empty());
}

#[tokio::test]
async fn a_temporary_chat_leaves_nothing_even_after_a_restart() {
    let mut bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "/temp");
    bench.api.hears(OWNER, "Telegram keeps the messages").await;
    bench.api.say(11, OWNER, OWNER, "Remember that xyzzy is the word");
    bench.api.hears(OWNER, "offline rules").await;
    bench.crash().await;
    bench.api.say(12, OWNER, OWNER, "hello");
    bench.api.hears(OWNER, "still a temporary chat").await;
    bench.api.hears(OWNER, "Hello. I am running").await;
    assert_eq!((bench.rows("messages"), bench.rows("notes")), (0, 0));
    bench.api.say(13, OWNER, OWNER, "/new");
    bench.api.say(14, OWNER, OWNER, "good morning");
    soon(|| bench.rows("messages") == 2).await;
}

#[tokio::test]
async fn a_delivery_says_what_is_certain() {
    let bench = Bench::new().await;
    let fault = |f: Fault| bench.api.faults.lock().unwrap().push_back(f);
    assert_eq!(bench.deliver("7", "hi").await, Delivery::Delivered("telegram message 1000".into()));
    fault(Fault::Status(403, "Forbidden: bot was blocked by the user"));
    assert!(matches!(bench.deliver("7", "hi").await, Delivery::NotSent(why) if why.contains("blocked")));
    fault(Fault::Status(429, "Too Many Requests: retry after 1"));
    assert!(matches!(bench.deliver("7", "hi").await, Delivery::NotSent(_)));
    for doubtful in [Fault::Drop, Fault::Garbage, Fault::Status(502, "Bad Gateway")] {
        let before = bench.api.count("sendMessage");
        fault(doubtful);
        let said = bench.deliver("7", "hi").await;
        assert!(matches!(&said, Delivery::Unknown(why) if !why.contains("SECRET")), "{said:?}");
        assert_eq!(bench.api.count("sendMessage"), before + 1, "it must not be sent again");
    }
    let long = "word ".repeat(1500);
    assert!(matches!(bench.deliver("7", &long).await, Delivery::Delivered(ids) if ids.contains(", ")));
    // Half of a long message is not a delivery and not a failure either.
    fault(Fault::Pass);
    fault(Fault::Status(403, "Forbidden"));
    assert!(matches!(bench.deliver("7", &long).await, Delivery::Unknown(why) if why.contains("1 of 2")));

    // Nobody listens here any more.
    let port = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap().port();
    let mut config = bench.assistant.config().unwrap();
    config.local.extra = toml::from_str(&format!("[telegram]\napi = \"http://127.0.0.1:{port}\"")).unwrap();
    config.save_local().unwrap();
    let said = bench.deliver("7", "hi").await;
    assert!(matches!(&said, Delivery::NotSent(why) if !why.contains("SECRET")), "{said:?}");
    let why = bot_name(&config).await.unwrap_err();
    assert!(why.contains("could not connect") && !why.contains("SECRET"), "{why}");
}

#[tokio::test]
async fn unlinking_pauses_its_reminders() {
    let bench = Bench::paired().await;
    bench.api.say(10, OWNER, OWNER, "Remind me in 1 minute to stretch");
    bench.api.hears(OWNER, "Scheduled").await;
    let store = &bench.assistant.store;
    assert!(unlink(store, "99").is_err());
    assert_eq!(unlink(store, "7").unwrap(), 1);
    let reminder = &store.reminders(bench.me, false).unwrap()[0];
    assert_eq!(reminder.state, "paused");
    assert!(reminder.note.as_ref().unwrap().contains("unlinked"));
    let before = bench.sent.0.lock().unwrap().len();
    bench.api.say(11, OWNER, OWNER, "hello");
    bench.api.hears(OWNER, "private assistant").await;
    assert_eq!(bench.sent.0.lock().unwrap().len(), before);
}

#[tokio::test]
async fn polling_trouble_is_explained_and_slows_down() {
    let mut bench = Bench::new().await;
    *bench.api.polling.lock().unwrap() = Some((
        409,
        "Conflict: terminated by other getUpdates request; make sure that only one bot instance is running",
    ));
    bench.start();
    tokio::time::sleep(Duration::from_millis(2500)).await;
    let polls = bench.api.count("GetUpdates");
    assert!((1..=3).contains(&polls), "{polls} polls while another program had the bot");
    let (task, stop) = bench.up.take().unwrap();
    stop.cancel();
    assert_eq!(task.await.unwrap(), Ok(()));

    std::fs::write(bench.home.path().join("secrets.toml"), "TELEGRAM_BOT_TOKEN = \"1:WRONG-SECRET\"").unwrap();
    let stop = CancellationToken::new();
    let why = Telegram.run(bench.assistant.clone(), stop.clone()).await.unwrap_err();
    assert!(why.contains("rejected the bot token") && !why.contains("SECRET"), "{why}");
    assert!(!stop.is_cancelled(), "its trouble is not everyone's");

    std::fs::remove_file(bench.home.path().join("secrets.toml")).unwrap();
    let why = Telegram.run(bench.assistant.clone(), stop).await.unwrap_err();
    assert!(why.contains("needs a bot token"), "{why}");
    let config = bench.assistant.config().unwrap();
    assert!(bench.assistant.destinations(&config).get("telegram").is_none());
}
