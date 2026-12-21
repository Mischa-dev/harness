//! What the page promises, asked over plain HTTP as a browser or a stranger would.

use std::{path::Path, sync::Arc, time::Duration};

use nib::{Assistant, Edition, outbox::NewAction, reminders::NewReminder, when::System};
use nib_web::Web;
use reqwest::{Client, Method, RequestBuilder, Response, StatusCode};
use serde_json::{Value, json};
use tempfile::TempDir;
use tokio::{net::TcpListener, task::JoinHandle, time::timeout};
use tokio_util::sync::CancellationToken;

const LOCAL: &str = "zone = \"UTC\"\n[model]\nprotocol = \"offline\"\n[features]\nweb = true\nmessages = true\n\
                     [contacts.ana]\nvia = \"practice\"\naddress = \"ana@practice\"\n";

/// The assistant with its page open on a free port.
struct World {
    home: TempDir,
    nib: Arc<Assistant>,
    base: String,
    token: String,
    http: Client,
    stop: CancellationToken,
    serving: JoinHandle<Result<(), String>>,
}

impl World {
    async fn new() -> Self {
        let home = tempfile::tempdir().unwrap();
        std::fs::write(home.path().join("local.toml"), LOCAL).unwrap();
        let nib = Assistant::open(home.path(), Edition::standard().part(Web), Arc::new(System)).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let address = nib_web::address(&nib.config().unwrap()).unwrap();
        let token = address.split_once("#token=").unwrap().1.to_string();
        let stop = CancellationToken::new();
        let serving = tokio::spawn(nib_web::serve(nib.clone(), listener, stop.clone()));
        let http = Client::builder().no_proxy().build().unwrap();
        Self { home, nib, base, token, http, stop, serving }
    }
    fn bare(&self, method: Method, path: &str) -> RequestBuilder {
        self.http.request(method, format!("{}{path}", self.base))
    }
    async fn get(&self, path: &str) -> Response {
        self.bare(Method::GET, path).bearer_auth(&self.token).send().await.unwrap()
    }
    async fn json(&self, path: &str) -> Value {
        let answer = self.get(path).await;
        assert_eq!(answer.status(), StatusCode::OK, "{path}");
        answer.json().await.unwrap()
    }
    async fn post(&self, path: &str, body: Value) -> Response {
        let request = self.bare(Method::POST, path).bearer_auth(&self.token).header("origin", &self.base);
        request.json(&body).send().await.unwrap()
    }
    async fn done(&self, path: &str, body: Value) -> Value {
        let answer = self.post(path, body).await;
        let (status, text) = (answer.status(), answer.text().await.unwrap());
        assert_eq!(status, StatusCode::OK, "{path}: {text}");
        serde_json::from_str(&text).unwrap()
    }
    /// Say something. Returns the conversation and the answer in progress.
    async fn say(&self, chat: Option<&str>, text: &str) -> (String, String) {
        let begun = self.done("/api/say", json!({ "chat": chat, "text": text })).await;
        (begun["chat"].as_str().unwrap().into(), begun["live"].as_str().unwrap().into())
    }
    async fn follow(&self, live: &str) -> Lines {
        let answer = self.get(&format!("/api/live?id={live}")).await;
        assert_eq!(answer.status(), StatusCode::OK);
        Lines { answer, rest: String::new() }
    }
    fn inbox(&self) -> Vec<Value> {
        let text = std::fs::read_to_string(self.home.path().join("practice-inbox.jsonl")).unwrap_or_default();
        text.lines().map(|l| serde_json::from_str(l).unwrap()).collect()
    }
}

/// JSON lines as they arrive.
struct Lines {
    answer: Response,
    rest: String,
}

impl Lines {
    async fn next(&mut self) -> Option<Value> {
        loop {
            if let Some((line, rest)) = self.rest.split_once('\n') {
                let (line, rest) = (line.to_string(), rest.to_string());
                self.rest = rest;
                if !line.is_empty() {
                    return Some(serde_json::from_str(&line).unwrap());
                }
                continue;
            }
            let chunk = timeout(Duration::from_secs(20), self.answer.chunk()).await.expect("too slow").ok()??;
            self.rest.push_str(std::str::from_utf8(&chunk).unwrap());
        }
    }
    async fn until(&mut self, kind: &str) -> Value {
        while let Some(line) = self.next().await {
            if line["type"] == kind {
                return line;
            }
        }
        panic!("the stream ended without {kind}");
    }
}

#[tokio::test]
async fn nobody_gets_in_without_the_token() {
    let world = World::new().await;
    world.nib.store.add_note(1, "The spare key is under the blue pot", None, None, None).unwrap();
    let paths =
        ["/api/home", "/api/notes", "/api/conversations", "/api/chat?id=1", "/api/events?seen=true", "/nowhere"];
    for path in paths {
        for token in [None, Some(""), Some("0"), Some(&*"0".repeat(64)), Some(&world.token[1..])] {
            let request = world.bare(Method::GET, path);
            let request = if let Some(token) = token { request.bearer_auth(token) } else { request };
            let answer = request.send().await.unwrap();
            assert_eq!(answer.status(), StatusCode::UNAUTHORIZED, "{path} {token:?}");
            assert!(!answer.text().await.unwrap().contains("blue pot"));
        }
    }
    let add = json!({ "do": "add", "text": "planted" });
    let answer = world.bare(Method::POST, "/api/notes").header("origin", &world.base).json(&add).send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    // The token counts only in the header, never in the address.
    let answer = world.bare(Method::GET, &format!("/api/notes?token={}", world.token)).send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
    assert_eq!(world.nib.store.notes(1, true).unwrap().len(), 1);

    // The page itself opens for anyone, so it must not hold anything of theirs.
    let page = world.bare(Method::GET, "/").send().await.unwrap();
    assert_eq!(page.status(), StatusCode::OK);
    let head = |name: &str| page.headers()[name].to_str().unwrap().to_string();
    assert_eq!(head("cache-control"), "no-store");
    assert_eq!(head("x-content-type-options"), "nosniff");
    assert_eq!(head("referrer-policy"), "no-referrer");
    let policy = head("content-security-policy");
    assert!(
        policy.contains("default-src 'none'") && policy.contains("script-src 'self'") && !policy.contains("unsafe")
    );
    let text = page.text().await.unwrap();
    assert!(!text.contains(&world.token) && !text.contains("blue pot"));
}

#[cfg(unix)]
#[tokio::test]
async fn the_token_is_private_and_can_be_replaced() {
    use nib::Part;
    use std::os::unix::fs::PermissionsExt;
    let world = World::new().await;
    let file = world.home.path().join("web-token");
    assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    Web.command(&world.nib, &["new".into()]).await.unwrap();
    assert_eq!(file.metadata().unwrap().permissions().mode() & 0o777, 0o600);
    assert_eq!(world.get("/api/home").await.status(), StatusCode::UNAUTHORIZED, "the old address still works");
    // An emptied file lets nobody in.
    std::fs::write(&file, "").unwrap();
    let answer = world.bare(Method::GET, "/api/home").header("authorization", "Bearer ").send().await.unwrap();
    assert_eq!(answer.status(), StatusCode::UNAUTHORIZED);
}

#[tokio::test]
async fn other_names_and_other_sites_are_refused() {
    let world = World::new().await;
    let port = world.base.rsplit_once(':').unwrap().1;
    for host in ["evil.example", "127.0.0.1", "127.0.0.1:1", &format!("evil.example:{port}")] {
        for path in ["/", "/api/notes"] {
            let answer =
                world.bare(Method::GET, path).bearer_auth(&world.token).header("host", host).send().await.unwrap();
            assert_eq!(answer.status(), StatusCode::FORBIDDEN, "{host} {path}");
        }
    }
    let add = json!({ "do": "add", "text": "planted" });
    let nearby = "http://127.0.0.1:1".to_string();
    for origin in [Some("http://evil.example"), Some("null"), Some(&nearby), None] {
        let request = world.bare(Method::POST, "/api/notes").bearer_auth(&world.token).json(&add);
        let request = if let Some(origin) = origin { request.header("origin", origin) } else { request };
        let answer = request.send().await.unwrap();
        assert_eq!(answer.status(), StatusCode::FORBIDDEN, "{origin:?}");
        assert!(answer.headers().get("access-control-allow-origin").is_none());
    }
    let preflight =
        world.bare(Method::OPTIONS, "/api/notes").header("origin", "http://evil.example").send().await.unwrap();
    assert_eq!(preflight.status(), StatusCode::FORBIDDEN);
    let read = world.bare(Method::GET, "/api/notes").bearer_auth(&world.token).header("origin", "http://evil.example");
    assert_eq!(read.send().await.unwrap().status(), StatusCode::FORBIDDEN);
    assert!(world.nib.store.notes(1, true).unwrap().is_empty());
}

#[tokio::test]
async fn a_message_streams_and_is_saved() {
    let world = World::new().await;
    let (chat, live) = world.say(None, "Remember that choir rehearses at North Hall").await;
    let mut lines = world.follow(&live).await;
    assert_eq!(lines.until("call").await["tool"], "remember");
    assert_eq!(lines.until("call_done").await["ok"], true);
    let result = lines.until("result").await;
    assert_eq!(result["ended"], "done");

    let (_, live) = world.say(Some(&chat), "Where does choir rehearse?").await;
    let mut lines = world.follow(&live).await;
    let mut streamed = lines.until("text").await["text"].as_str().unwrap().to_string();
    let result = loop {
        let line = lines.next().await.unwrap();
        match line["type"].as_str().unwrap() {
            "text" => streamed += line["text"].as_str().unwrap(),
            "result" => break line,
            _ => {}
        }
    };
    assert_eq!(streamed, result["text"].as_str().unwrap());
    assert!(streamed.contains("North Hall"));
    assert_eq!(result["trace"]["used"][0]["text"], "choir rehearses at North Hall");

    let saved = world.json(&format!("/api/chat?id={chat}")).await;
    assert_eq!(saved["live"], Value::Null);
    let messages = saved["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 4);
    assert_eq!(messages[3]["text"], result["text"]);
    // The saved answer leads to the same report, though the transcript does not name its turn.
    let trace = world.json(&format!("/api/trace?message={}", messages[3]["id"])).await;
    assert_eq!(trace, result["trace"]);
    let first = world.json(&format!("/api/trace?message={}", messages[1]["id"])).await;
    assert_eq!(first["calls"][0]["tool"], "remember");
    assert_eq!(world.json("/api/conversations").await[0]["id"], chat.as_str());
}

#[tokio::test]
async fn an_answer_goes_on_without_a_page_until_it_is_stopped() {
    let world = World::new().await;
    let (chat, live) = world.say(None, "count to 400").await;
    let mut lines = world.follow(&live).await;
    lines.until("text").await;
    // The tab closes in the middle.
    drop(lines);
    tokio::time::sleep(Duration::from_millis(400)).await;
    let refused = world.post("/api/say", json!({ "chat": chat, "text": "hello" })).await;
    assert_eq!(refused.status(), StatusCode::CONFLICT, "one answer at a time");

    // A new tab finds it again, from the start.
    let open = world.json(&format!("/api/chat?id={chat}")).await;
    assert_eq!(open["live"]["id"], live.as_str());
    assert_eq!(open["messages"].as_array().unwrap().len(), 1);
    let mut lines = world.follow(&live).await;
    assert!(lines.until("text").await["text"].as_str().unwrap().starts_with("1 "));

    world.done("/api/stop", json!({ "id": live })).await;
    let result = lines.until("result").await;
    assert_eq!(result["ended"], "stopped");
    let saved = world.json(&format!("/api/chat?id={chat}")).await;
    assert_eq!(saved["live"], Value::Null);
    assert_eq!(saved["messages"][1]["state"], "interrupted");
    assert!(saved["messages"][1]["text"].as_str().unwrap().starts_with("1 2 3"));
}

#[tokio::test]
async fn an_answer_nobody_watched_is_saved() {
    let world = World::new().await;
    let (chat, _) = world.say(None, "count to 5").await;
    for _ in 0..100 {
        tokio::time::sleep(Duration::from_millis(50)).await;
        let open = world.json(&format!("/api/chat?id={chat}")).await;
        if open["live"].is_null() {
            assert_eq!(open["messages"][1]["text"], "1 2 3 4 5 ");
            assert_eq!(open["messages"][1]["state"], "whole");
            return;
        }
    }
    panic!("it never finished");
}

#[tokio::test]
async fn closing_nib_saves_the_answer_in_progress() {
    let world = World::new().await;
    let (chat, live) = world.say(None, "count to 400").await;
    world.follow(&live).await.until("text").await;
    let _open = world.get("/api/events?seen=true").await;
    world.stop.cancel();
    timeout(Duration::from_secs(5), world.serving).await.expect("it did not close").unwrap().unwrap();
    let saved = world.nib.store.transcript(chat.parse().unwrap(), 9).unwrap();
    assert_eq!(saved[1].state, "interrupted");
    assert!(world.http.get(&world.base).send().await.is_err(), "the port is still open");
}

#[tokio::test]
async fn a_message_to_someone_goes_once_and_only_after_yes() {
    let world = World::new().await;
    let (_, live) = world.say(None, "Tell Ana I am late").await;
    let mut lines = world.follow(&live).await;
    let question = lines.until("question").await;
    assert_eq!(question["detail"], "I am late");
    assert!(question["title"].as_str().unwrap().contains("ana@practice"));
    assert!(world.inbox().is_empty(), "sent before anyone agreed");

    let yes = json!({ "live": live, "question": question["id"], "yes": true });
    let (one, two) = tokio::join!(world.post("/api/answer", yes.clone()), world.post("/api/answer", yes.clone()));
    let mut codes = [one.status(), two.status()];
    codes.sort();
    assert_eq!(codes, [StatusCode::OK, StatusCode::CONFLICT]);
    assert_eq!(lines.until("result").await["text"], "Sent to ana.");
    assert_eq!(world.post("/api/answer", yes).await.status(), StatusCode::CONFLICT);
    let inbox = world.inbox();
    assert_eq!(inbox.len(), 1);
    assert_eq!((&inbox[0]["to"], &inbox[0]["text"]), (&json!("ana@practice"), &json!("I am late")));

    let (_, live) = world.say(None, "Tell Ana never mind").await;
    let mut lines = world.follow(&live).await;
    let question = lines.until("question").await;
    world.done("/api/answer", json!({ "live": live, "question": question["id"], "yes": false })).await;
    lines.until("result").await;
    // Stop also means no.
    let (_, live) = world.say(None, "Tell Ana to wait").await;
    let mut lines = world.follow(&live).await;
    lines.until("question").await;
    world.done("/api/stop", json!({ "id": live })).await;
    lines.until("result").await;
    assert_eq!(world.inbox().len(), 1);
    assert_eq!(world.json("/api/actions").await, json!([]));
}

fn to_ana(text: &str) -> NewAction {
    NewAction {
        space: 1,
        via: "practice".into(),
        account: "nib".into(),
        recipient: "ana@practice".into(),
        kind: "message".into(),
        content: text.into(),
        ..NewAction::default()
    }
}

#[tokio::test]
async fn a_waiting_message_is_sent_only_as_it_was_shown() {
    let world = World::new().await;
    world.nib.store.propose(&to_ana("See you at six")).unwrap();
    let shown = world.json("/api/actions").await[0]["shown"].clone();
    let mut stale = shown.clone();
    stale["content"] = "See you at five".into();
    assert_eq!(
        world.post("/api/actions", json!({ "do": "send", "shown": stale })).await.status(),
        StatusCode::CONFLICT
    );
    assert!(world.inbox().is_empty());
    let send = json!({ "do": "send", "shown": shown });
    assert_eq!(world.done("/api/actions", send.clone()).await["note"], "Sent.");
    assert_eq!(world.post("/api/actions", send).await.status(), StatusCode::CONFLICT);
    assert_eq!(world.inbox().len(), 1);

    // The list and the conversation can both ask about one message. It is one decision.
    let (_, live) = world.say(None, "Tell Ana I am late").await;
    let mut lines = world.follow(&live).await;
    lines.until("question").await;
    let shown = world.json("/api/actions").await[0]["shown"].clone();
    world.done("/api/actions", json!({ "do": "send", "shown": shown })).await;
    assert_eq!(lines.until("result").await["text"], "Sent to ana.");
    assert_eq!(world.inbox().len(), 2);
}

#[tokio::test]
async fn an_uncertain_message_is_settled_by_the_person() {
    let world = World::new().await;
    // A practice inbox that cannot be written to the end leaves the outcome open.
    // Stand in for that by ending the process that had handed it over.
    let store = &world.nib.store;
    let id = store.propose(&to_ana("Did this arrive?")).unwrap();
    store.approve(&store.action(id).unwrap(), 600, "owner").unwrap();
    store.accept(id).unwrap().unwrap();
    unresolve(world.home.path(), id);
    let shown = world.json("/api/actions").await[0]["shown"].clone();
    assert_eq!(shown["state"], "unresolved");
    assert_eq!(
        world.post("/api/actions", json!({ "do": "send", "shown": shown })).await.status(),
        StatusCode::CONFLICT
    );
    world.done("/api/actions", json!({ "do": "lost", "shown": shown })).await;
    assert_eq!(store.action(id).unwrap().state, "failed");
    assert!(world.inbox().is_empty(), "saying it was lost must not send it");
}

fn unresolve(home: &Path, id: i64) {
    let db = rusqlite::Connection::open(home.join("nib.db")).unwrap();
    db.execute("UPDATE actions SET state = 'unresolved' WHERE id = ?1", [id]).unwrap();
}

#[tokio::test]
async fn notes_are_added_changed_and_forgotten() {
    let world = World::new().await;
    let (_, live) = world.say(None, "Remember that the spare key is under the blue pot").await;
    world.follow(&live).await.until("result").await;
    let note = world.json("/api/notes").await[0].clone();
    assert!(note["said"].as_str().unwrap().starts_with("Remember that"));
    world.done("/api/notes", json!({ "do": "edit", "id": note["id"], "text": "The spare key is inside" })).await;
    let notes = world.json("/api/notes").await;
    assert_eq!(notes.as_array().unwrap().len(), 1);
    assert_eq!(notes[0]["source"], note["source"]);

    let gone = world.done("/api/notes", json!({ "do": "forget", "reference": format!("n{}", notes[0]["id"]) })).await;
    assert_eq!(gone["what"], "The spare key is inside");
    assert_eq!(gone["transcript"], note["source"], "the message it came from should be named");
    assert_eq!(world.json("/api/notes").await, json!([]));

    let bad = world.post("/api/notes", json!({ "do": "add", "text": "x", "from": "soon" })).await;
    assert_eq!(bad.status(), StatusCode::CONFLICT);
    world.done("/api/notes", json!({ "do": "add", "text": "Bring cake", "from": "2031-04-03", "until": "" })).await;
    assert_eq!(world.json("/api/notes").await[0]["days"], json!(["2031-04-03", "2031-04-03"]));
}

#[tokio::test]
async fn markup_in_a_note_is_only_ever_data() {
    let world = World::new().await;
    let text = "<script>document.title = 'owned'</script><img src=x onerror=alert(1)>";
    world.done("/api/notes", json!({ "do": "add", "text": text })).await;
    let answer = world.get("/api/notes").await;
    assert_eq!(answer.headers()["content-type"], "application/json");
    assert_eq!(answer.headers()["x-content-type-options"], "nosniff");
    assert_eq!(answer.json::<Value>().await.unwrap()[0]["text"], text);
    // A refusal repeats what was typed, so it must not be markup either.
    let answer = world.get("/api/chat?id=<script>alert(1)</script>").await;
    assert!(answer.headers()["content-type"].to_str().unwrap().starts_with("text/plain"));
    // The page has no way to turn text into markup.
    let script = world.bare(Method::GET, "/page.js").send().await.unwrap().text().await.unwrap();
    for sink in ["innerHTML", "outerHTML", "insertAdjacentHTML", "document.write", "eval(", "DOMParser", "srcdoc"] {
        assert!(!script.contains(sink), "{sink}");
    }
}

#[tokio::test]
async fn a_temporary_chat_is_never_written_down() {
    let world = World::new().await;
    let begun = world.done("/api/say", json!({ "temporary": true, "text": "My hint is zanzibar" })).await;
    let (chat, live) = (begun["chat"].as_str().unwrap(), begun["live"].as_str().unwrap());
    world.follow(live).await.until("result").await;
    let open = world.json(&format!("/api/chat?id={chat}")).await;
    assert_eq!(open["messages"][0]["text"], "My hint is zanzibar");
    assert_eq!(world.json("/api/conversations").await, json!([]));
    for file in ["nib.db", "nib.db-wal"] {
        let bytes = std::fs::read(world.home.path().join(file)).unwrap_or_default();
        assert!(!String::from_utf8_lossy(&bytes).contains("zanzibar"), "{file}");
    }
    world.done("/api/leave", json!({ "id": chat })).await;
    assert_eq!(world.get(&format!("/api/chat?id={chat}")).await.status(), StatusCode::CONFLICT);
    assert_eq!(world.get(&format!("/api/live?id={live}")).await.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn reminders_move_pause_resume_and_cancel() {
    let world = World::new().await;
    let (_, live) = world.say(None, "Remind me tomorrow at 9 to call the dentist").await;
    world.follow(&live).await.until("result").await;
    let reminder = world.json("/api/reminders").await[0].clone();
    assert_eq!((&reminder["via"], &reminder["when"]), (&json!("web"), &json!("tomorrow 09:00")));
    let change = |verb: &str, at: &str| json!({ "do": verb, "id": reminder["id"], "at": at });
    assert_eq!(world.done("/api/reminders", change("move", "tomorrow at 11")).await["when"], "tomorrow 11:00");
    assert_eq!(world.post("/api/reminders", change("move", "whenever")).await.status(), StatusCode::BAD_REQUEST);
    assert_eq!(world.done("/api/reminders", change("pause", "")).await["state"], "paused");
    assert_eq!(world.done("/api/reminders", change("resume", "")).await["state"], "waiting");
    assert_eq!(world.done("/api/reminders", change("cancel", "")).await["state"], "cancelled");
    assert_eq!(world.json("/api/reminders").await, json!([]));
}

fn due_now(world: &World) -> i64 {
    let store = &world.nib.store;
    let new = NewReminder {
        space: 1,
        text: "stretch",
        due: store.now(),
        repeat: None,
        via: "web",
        recipient: "you",
        late: "deliver",
    };
    store.add_reminder(&new).unwrap().id
}

/// What `nib up` does every second.
async fn deliver(world: &World) -> usize {
    let destinations = world.nib.destinations(&world.nib.config().unwrap());
    nib::reminders::deliver_due(&world.nib.store, &destinations).await.unwrap().len()
}

#[tokio::test]
async fn a_reminder_is_delivered_when_a_page_says_it_was_shown() {
    let world = World::new().await;
    let id = due_now(&world);
    let state = || world.nib.store.reminder(1, id).unwrap().state;
    // Nobody is looking, so nothing is even tried.
    assert_eq!(deliver(&world).await, 0);
    let mut news = Lines { answer: world.get("/api/events?seen=false").await, rest: String::new() };
    let page = news.until("hello").await["page"].clone();
    assert_eq!(deliver(&world).await, 0);
    assert_eq!(state(), "waiting");
    // A page in the background hears only that something waits.
    assert_eq!(news.until("due").await["count"], 1);

    world.done("/api/seen", json!({ "page": page, "seen": true })).await;
    let (sent, ()) = tokio::join!(deliver(&world), async {
        let offer = news.until("offer").await;
        assert_eq!(offer.as_object().unwrap().len(), 2, "the text must wait until it is taken");
        assert_eq!(state(), "sending");
        let text = world.done("/api/take", json!({ "id": offer["key"] })).await;
        assert_eq!(text["text"], "Reminder: stretch");
        assert_eq!(world.post("/api/take", json!({ "id": offer["key"] })).await.status(), StatusCode::NOT_FOUND);
        world.done("/api/shown", json!({ "id": offer["key"] })).await;
    });
    assert_eq!((sent, state().as_str()), (1, "done"));
}

#[tokio::test]
async fn a_reminder_no_page_took_is_tried_again_and_one_never_confirmed_is_not() {
    let world = World::new().await;
    let mut news = Lines { answer: world.get("/api/events?seen=true").await, rest: String::new() };
    let page = news.until("hello").await["page"].clone();
    let id = due_now(&world);
    // The page is frozen: connected, and not reacting.
    deliver(&world).await;
    let reminder = world.nib.store.reminder(1, id).unwrap();
    assert_eq!(reminder.state, "waiting");
    assert!(reminder.note.unwrap().contains("no open page reacted"));
    news.until("offer").await;

    world.done("/api/seen", json!({ "page": page, "seen": true })).await;
    world.nib.store.move_reminder(1, id, Some(world.nib.store.now()), None).unwrap();
    // The page takes it and breaks before it says that it was shown.
    tokio::join!(deliver(&world), async {
        let offer = news.until("offer").await;
        world.done("/api/take", json!({ "id": offer["key"] })).await;
    });
    assert_eq!(world.nib.store.reminder(1, id).unwrap().state, "unsure");
    assert_eq!(deliver(&world).await, 0, "it may have been seen, so it is not repeated");
}

#[tokio::test]
async fn switching_the_page_off_closes_it() {
    let world = World::new().await;
    let id = due_now(&world);
    let features = world.json("/api/features").await;
    let on = |name: &str| features.as_array().unwrap().iter().find(|f| f["name"] == name).unwrap()["on"].clone();
    assert_eq!((on("web"), on("code")), (json!(true), json!(false)));
    world.done("/api/features", json!({ "name": "code", "on": true })).await;
    assert!(world.nib.config().unwrap().feature("code"));
    assert_eq!(
        world.post("/api/features", json!({ "name": "nonsense", "on": true })).await.status(),
        StatusCode::BAD_REQUEST
    );
    assert_eq!(world.done("/api/features", json!({ "name": "web", "on": false })).await["paused"], 1);
    timeout(Duration::from_secs(5), world.serving).await.expect("it did not close").unwrap().unwrap();
    assert_eq!(world.nib.store.reminder(1, id).unwrap().state, "paused");
}

#[tokio::test]
async fn it_never_opens_to_other_computers() {
    let world = World::new().await;
    let listener = TcpListener::bind("0.0.0.0:0").await.unwrap();
    assert!(nib_web::serve(world.nib.clone(), listener, CancellationToken::new()).await.is_err());
}
