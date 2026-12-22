//! How long things take on this computer. Run it on a release build.

use std::{
    path::{Path, PathBuf},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use nib::{
    Answer, Assistant, Chat, Client, Desk, Edition, Part, Question, Quiet, Show,
    outbox::Destinations,
    parts::{Helper, ScriptLimits, desk_tool, run_script, spec},
    store::NewMessage,
};
use nib_model::{Destination, End, Event, EventStream, Provider, Request, Stop};
use nib_turn::{Effect, Kind, Output, Tool};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

use crate::{
    home::{Home, Result},
    recorder::Recorder,
};

struct Row {
    what: &'static str,
    target: Option<f64>,
    ms: Vec<f64>,
}

impl Row {
    fn new(what: &'static str, target: Option<f64>, mut ms: Vec<f64>) -> Self {
        ms.sort_by(f64::total_cmp);
        Self { what, target, ms }
    }
    fn at(&self, share: f64) -> f64 {
        let i = ((self.ms.len() as f64 * share).ceil() as usize).clamp(1, self.ms.len());
        self.ms[i - 1]
    }
    fn print(&self) {
        let target = match self.target {
            Some(t) if self.at(0.95) < t => format!("under {t} ms: met"),
            Some(t) => format!("under {t} ms: MISSED"),
            None => String::new(),
        };
        let what = self.what;
        println!(
            "| {what} | {:.2} | {:.2} | {:.2} | {} | {target} |",
            self.at(0.5),
            self.at(0.95),
            self.at(1.0),
            self.ms.len()
        );
    }
}

fn ms(d: Duration) -> f64 {
    d.as_secs_f64() * 1000.0
}

/// Answers at once, or streams numbered pieces with the time each was sent.
struct Prompt {
    pieces: usize,
    hang: bool,
}

impl Provider for Prompt {
    fn destination(&self) -> Destination {
        Destination { model: "instant".into(), host: "this process".into(), local: true }
    }
    fn stream(&self, _: Request) -> EventStream {
        let (send, receive) = tokio::sync::mpsc::unbounded_channel();
        let (pieces, hang) = (self.pieces, self.hang);
        tokio::spawn(async move {
            for _ in 0..pieces {
                let _ = send.send(Event::Text(format!("{} ", now())));
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            if hang {
                std::future::pending::<()>().await;
            }
            if pieces == 0 {
                let _ = send.send(Event::Text("Shelf 3, I think.".into()));
            }
            let _ = send.send(Event::End(End::new(Stop::Finished)));
        });
        Box::pin(tokio_stream::wrappers::UnboundedReceiverStream::new(receive))
    }
}

fn now() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_micros())
}

/// Notes how long each piece took to get here.
#[derive(Default)]
struct Watch(Mutex<Vec<f64>>);

#[async_trait::async_trait]
impl Client for Watch {
    fn show(&self, what: Show<'_>) {
        if let Show::Text(text) = what
            && let Ok(sent) = text.trim().parse::<u128>()
        {
            self.0.lock().expect("watch lock").push(now().saturating_sub(sent) as f64 / 1000.0);
        }
    }
    async fn decide(&self, _: &Question) -> Answer {
        Answer::Later
    }
}

struct Unused(String);
impl Part for Unused {
    fn name(&self) -> &str {
        &self.0
    }
    fn about(&self) -> &str {
        "is never used"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let one = spec(&self.0, "Something nobody switched on", &[("x", json!({ "type": "string" }))]);
        vec![desk_tool(desk, one, Effect::Read, |_, _| async { Ok(Output::data(Value::Null)) })]
    }
}

fn filled(home: &Home, messages: usize, notes: usize) -> Result<i64> {
    let nib = home.open(Edition::standard())?;
    let conversation = talked(&nib, messages)?;
    for i in 0..notes {
        nib.store.add_note(1, &format!("Shelf {i} in the cellar holds jars from {i} years ago."), None, None, None)?;
    }
    Ok(conversation)
}

fn talked(nib: &Assistant, messages: usize) -> Result<i64> {
    let conversation = nib.store.new_conversation(1)?;
    for i in 0..messages {
        let kind = if i % 2 == 0 { Kind::Said } else { Kind::Replied };
        let text = format!("Message {i} about the garden, the shed, a train to Lisbon and the {i}th thing to buy.");
        nib.store.add_message(NewMessage { conversation, turn: None, kind, text: &text, state: "whole" })?;
    }
    Ok(conversation)
}

async fn turns(nib: &Assistant, chat: &Chat, count: usize) -> Result<(Vec<f64>, usize)> {
    let (mut all, mut bytes) = (vec![], 0);
    for i in 0..count + 5 {
        let began = Instant::now();
        let quiet = Arc::new(Quiet);
        let o = nib
            .turn(chat, "Which shelf holds the jars?", quiet, CancellationToken::new(), Destinations::default())
            .await?;
        if o.report.ended != "done" {
            return Err(format!("a measured turn did not finish: {:?}", o.report.why));
        }
        if i >= 5 {
            all.push(ms(began.elapsed()));
        }
        bytes = o.report.requests.first().map_or(0, |r| r.bytes);
    }
    Ok((all, bytes))
}

fn beside(name: &str) -> Result<PathBuf> {
    Ok(std::env::current_exe().map_err(|e| e.to_string())?.with_file_name(name))
}

/// Memory in use of a child in megabytes, from the kernel's own account.
#[cfg(target_os = "linux")]
fn memory(pid: u32) -> Option<f64> {
    let status = std::fs::read_to_string(format!("/proc/{pid}/status")).ok()?;
    let line = status.lines().find(|l| l.starts_with("VmRSS"))?;
    Some(line.split_whitespace().nth(1)?.parse::<f64>().ok()? / 1024.0)
}
#[cfg(not(target_os = "linux"))]
fn memory(_: u32) -> Option<f64> {
    None
}

pub async fn run() -> Result<()> {
    if cfg!(debug_assertions) {
        println!("This is a debug build, so these numbers say little.\n");
    }
    println!("| What | Median ms | 95% ms | Worst ms | Runs | Goal at 95% |\n|---|---|---|---|---|---|");
    let small = Home::at("2031-04-03T17:05")?;
    let talk = filled(&small, 40, 30)?;
    let nib = small.open(Edition::standard().provider(Arc::new(Prompt { pieces: 0, hang: false })))?;

    // The real program, from being started to its request reaching a server.
    let recorder = Recorder::start(None).await.map_err(|e| e.to_string())?;
    let program = beside("nib")?;
    let there = tempfile::tempdir().map_err(|e| e.to_string())?;
    let settings = format!(
        "zone = \"America/New_York\"\n[model]\nprotocol = \"openai-chat\"\nendpoint = \"http://127.0.0.1:{}/v1/\"\nname = \"x\"\n",
        recorder.port
    );
    std::fs::write(there.path().join("local.toml"), settings).map_err(|e| e.to_string())?;
    let mut starts = vec![];
    for i in 0..55 {
        let began = Instant::now();
        let mut child = tokio::process::Command::new(&program)
            .args(["ask", "--json", "hello"])
            .env("NIB_HOME", there.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .map_err(|e| e.to_string())?;
        while recorder.is_empty() {
            tokio::time::sleep(Duration::from_micros(100)).await;
            if began.elapsed() > Duration::from_secs(20) {
                return Err("the program never made its request".into());
            }
        }
        if i >= 5 {
            starts.push(ms(began.elapsed()));
        }
        recorder.take();
        child.wait().await.map_err(|e| e.to_string())?;
    }
    Row::new("Start the program until its first request arrives at a server", Some(50.0), starts).print();

    let chat = Chat::private(1, talk);
    let (mut simple, mut plain) = (vec![], 0);
    for _ in 0..10 {
        let conversation = talked(&nib, 40)?;
        let (some, bytes) = turns(&nib, &Chat::private(1, conversation), 30).await?;
        simple.extend(some);
        plain = bytes;
    }
    Row::new("Everything nib does in a turn, 40 to 110 messages and 30 notes", Some(2.0), simple).print();
    let (long, _) = turns(&nib, &chat, 300).await?;
    Row::new("The same as that conversation grows to 650 messages", None, long).print();

    let large = Home::at("2031-04-03T17:05")?;
    let long = filled(&large, 100_000, 2_000)?;
    let old = large.open(Edition::standard().provider(Arc::new(Prompt { pieces: 0, hang: false })))?;
    let (big, _) = turns(&old, &Chat::private(1, long), 100).await?;
    Row::new("The same with 100000 messages and 2000 notes", None, big).print();

    let edition = (0..100).fold(Edition::standard(), |e, i| e.part(Unused(format!("unused{i}"))));
    let crowded = small.open(edition.provider(Arc::new(Prompt { pieces: 0, hang: false })))?;
    // A fresh conversation for each, so both sizes come from the same history.
    let sizes = {
        let a = Chat::private(1, nib.store.new_conversation(1)?);
        let b = Chat::private(1, nib.store.new_conversation(1)?);
        (turns(&nib, &a, 1).await?.1, turns(&crowded, &b, 1).await?.1)
    };
    let mut hundred = vec![];
    for _ in 0..10 {
        let conversation = talked(&crowded, 40)?;
        hundred.extend(turns(&crowded, &Chat::private(1, conversation), 30).await?.0);
    }
    Row::new("The small turn with 100 more parts installed and off", Some(2.0), hundred).print();

    let watch = Arc::new(Watch::default());
    let streaming = small.open(Edition::standard().provider(Arc::new(Prompt { pieces: 200, hang: false })))?;
    let fresh = Chat::private(1, nib.store.new_conversation(1)?);
    streaming.turn(&fresh, "go", watch.clone(), CancellationToken::new(), Destinations::default()).await?;
    let delays = watch.0.lock().expect("watch lock").clone();
    Row::new("A piece of text, from the provider's hands to the screen's", Some(10.0), delays).print();

    let hanging = small.open(Edition::standard().provider(Arc::new(Prompt { pieces: 1, hang: true })))?;
    let mut stops = vec![];
    for _ in 0..50 {
        let stop = CancellationToken::new();
        let turn = hanging.turn(&fresh, "go", Arc::new(Quiet), stop.clone(), Destinations::default());
        let cancel = async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            stop.cancel();
            Instant::now()
        };
        let (done, asked) = tokio::join!(turn, cancel);
        done?;
        stops.push(ms(asked.elapsed()));
    }
    Row::new("Stop, until the turn is over and recorded", Some(20.0), stops).print();

    match Helper::find(Path::new("/")) {
        None => println!("\nnib-code is not next to this program, so Code Mode was not measured."),
        Some(found) => {
            let program = "let t = 0; for (let i = 0; i < 5; i++) t += await one(); return t;";
            let one = |_: String, _: Value| async { Ok(Output::data(json!(1))) };
            let names = ["one".to_string()];
            let mut cold = vec![];
            let cache = tempfile::tempdir().map_err(|e| e.to_string())?;
            for i in 0..5 {
                let helper = Helper { cache: cache.path().join(i.to_string()), ..found.clone() };
                std::fs::create_dir(&helper.cache).map_err(|e| e.to_string())?;
                let began = Instant::now();
                let done =
                    run_script(&helper, program, &names, 0, &ScriptLimits::default(), CancellationToken::new(), one)
                        .await?;
                assert_eq!(done.result, 5, "{:?}", done.error);
                cold.push(ms(began.elapsed()));
            }
            Row::new("Code Mode, very first program (compiles the sandbox once)", None, cold).print();
            let helper = Helper { cache: cache.path().join("0"), ..found };
            let mut warm = vec![];
            for _ in 0..100 {
                let began = Instant::now();
                run_script(&helper, program, &names, 0, &ScriptLimits::default(), CancellationToken::new(), one)
                    .await?;
                warm.push(ms(began.elapsed()));
            }
            Row::new("Code Mode, each later program, new process and 5 calls", None, warm).print();
        }
    }

    println!(
        "\nA request with 100 unused parts is {} bytes. Without them it is {} bytes. (With history: {plain}.)",
        sizes.1, sizes.0
    );
    let mut up = tokio::process::Command::new(&program)
        .arg("up")
        .env("NIB_HOME", there.path())
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    tokio::time::sleep(Duration::from_secs(3)).await;
    if let Some(mb) = up.id().and_then(memory) {
        println!("`nib up`, idle for 3 seconds, uses {mb:.1} MB.");
    }
    let _ = up.kill().await;
    for name in ["nib", "nib-code", "hearth", "ask-once"] {
        if let Ok(found) = beside(name)?.metadata() {
            println!("{name} is {:.1} MB.", found.len() as f64 / 1e6);
        }
    }
    Ok(())
}
