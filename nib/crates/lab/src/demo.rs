//! A short tour that checks itself. Offline, with invented data.

use std::{
    path::{Path, PathBuf},
    process::{Command, Output},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use async_trait::async_trait;
use nib::{Assistant, Chat, Edition, Quiet, outbox::Destinations};
use nib_model::{Message, Provider, Request};
use nib_turn::{Brief, Context, Material, Selection, Standard};
use serde_json::json;
use tokio_util::sync::CancellationToken;

use crate::{
    calendar::{QUESTION, Week},
    compare::{Bench, StandIn, Way, header},
    home::{Home, Recording, Result},
};

#[derive(Default)]
pub struct Checks {
    failed: usize,
}

impl Checks {
    pub fn that(&mut self, what: &str, ok: bool) {
        println!("  {}  {what}", if ok { "ok    " } else { "FAILED" });
        self.failed += usize::from(!ok);
    }
    pub fn done(self) -> Result<()> {
        if self.failed == 0 { Ok(()) } else { Err(format!("{} checks failed", self.failed)) }
    }
}

fn title(text: &str) {
    println!("\n== {text}\n");
}

/// Counts how often a strategy is asked to do anything.
struct Counted<C>(C, Arc<AtomicUsize>);

#[async_trait]
impl<C: Context> Context for Counted<C> {
    async fn select(&self, brief: &Brief, material: &dyn Material) -> Result<Selection> {
        self.1.fetch_add(1, Ordering::SeqCst);
        self.0.select(brief, material).await
    }
}

async fn say(assistant: &Assistant, chat: &Chat, text: &str) -> Result<nib::Outcome> {
    Ok(assistant.turn(chat, text, Arc::new(Quiet), CancellationToken::new(), Destinations::default()).await?)
}

/// What a request says about saved material, line by line.
fn evidence(request: &Request) -> Vec<&str> {
    let earlier =
        request.messages.iter().rev().skip(1).rev().filter(|m| matches!(m, Message::User { .. })).map(Message::text);
    request.system.lines().filter(|l| l.starts_with("- [") || l.starts_with("Summary")).chain(earlier).collect()
}

pub async fn context(checks: &mut Checks) -> Result<()> {
    title("Replacing how the assistant decides what the model sees");
    let home = Home::at("2031-03-28T18:00")?;
    let (standard, passages) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
    let record = Recording::new(Arc::new(nib::offline::Offline) as Arc<dyn Provider>);
    let edition = Edition::standard()
        .context(
            "standard",
            Counted(Standard { recent_bytes: 1_200, slack_bytes: 600, ..Standard::default() }, standard.clone()),
        )
        .context("passages", Counted(nib_passages::Passages::default(), passages.clone()))
        .provider(record.clone());
    let nib = home.open(edition)?;
    let first = Chat::private(1, nib.store.new_conversation(1)?);
    println!("28 March  Remember that choir rehearses Thursdays at North Hall at seven.");
    say(&nib, &first, "Remember that choir rehearses Thursdays at North Hall at seven.").await?;
    home.go("2031-04-01T18:00")?;
    println!("1 April   For April 3 only, we're rehearsing at the Library instead. Same time.");
    say(&nib, &first, "For April 3 only, we're rehearsing at the Library instead. Same time.").await?;
    say(&nib, &first, "Remember that the piano tuner is called Ana.").await?;
    let before = nib.store.transcript(1, 1_000)?;

    home.go("2031-04-03T17:05")?;
    for name in ["standard", "passages"] {
        home.configure(|c| c.local.context = Some(name.into()))?;
        for question in ["Where am I going tonight?", "Where is choir rehearsal on April 10?"] {
            let (s, p) = (standard.load(Ordering::SeqCst), passages.load(Ordering::SeqCst));
            record.take();
            let chat = Chat::private(1, nib.store.new_conversation(1)?);
            let outcome = say(&nib, &chat, question).await?;
            let sent = record.take();
            println!("\n[{name}] 3 April  {question}\n  Sent to the model:");
            evidence(&sent[0]).iter().for_each(|l| println!("    {l}"));
            println!(
                "  Looked at and left out: {}",
                if outcome.report.omitted.is_empty() { "nothing".into() } else { outcome.report.omitted.join(", ") }
            );
            println!("  Answer: {}", outcome.text);
            let library = question.contains("tonight");
            checks.that(
                if library {
                    "the Library reached the model and the answer"
                } else {
                    "North Hall is still the answer for next week"
                },
                {
                    let place = if library { "Library" } else { "North Hall" };
                    evidence(&sent[0]).join("\n").contains(place)
                        && outcome.text.contains(place)
                        && (library || !outcome.text.contains("Library"))
                },
            );
            let ran = (standard.load(Ordering::SeqCst) - s, passages.load(Ordering::SeqCst) - p);
            checks.that(&format!("only {name} did any work"), ran == if name == "standard" { (1, 0) } else { (0, 1) });
        }
    }

    // A long conversation is where the two really differ.
    println!("\nA long conversation, then one more question:");
    let long = Chat::private(1, nib.store.new_conversation(1)?);
    home.configure(|c| c.local.context = Some("passages".into()))?;
    for i in 0..14 {
        say(&nib, &long, &format!("Thinking aloud, part {i}: the garden, the shed, the paint and what to plant along the back wall this spring.")).await?;
    }
    for name in ["passages", "standard"] {
        home.configure(|c| c.local.context = Some(name.into()))?;
        record.take();
        let outcome = say(&nib, &long, "Where am I going tonight?").await?;
        let extra = outcome.report.requests.iter().filter(|r| r.purpose == "context").count();
        println!("  [{name}] {extra} extra model request(s) to summarize, {} tokens in all", outcome.report.tokens().0);
        checks.that(
            &format!("{name} {}", if name == "standard" { "summarizes the older part" } else { "never summarizes" }),
            extra == usize::from(name == "standard"),
        );
    }
    let after = nib.store.transcript(1, 1_000)?;
    checks.that("switching back and forth left the first conversation as it was", json!(before) == json!(after));
    Ok(())
}

pub async fn calendar(checks: &mut Checks) -> Result<()> {
    title("Code Mode against ordinary calls");
    println!("{QUESTION}\n");
    println!("Stand-in rules play the model, so this shows the mechanics and the cost, not a model's judgment.\n");
    if nib::parts::Helper::find(Path::new("/")).is_none() {
        println!("The nib-code helper is not next to this program. Ordinary calls still work, programs are skipped.\n");
    }
    println!("{}", header());
    let week = Week::busy(400);
    let mut rows = vec![];
    for way in [Way::Direct, Way::Program, Way::Dedicated] {
        if way == Way::Program && nib::parts::Helper::find(Path::new("/")).is_none() {
            continue;
        }
        let bench = Bench::new(way, week.clone(), Arc::new(StandIn))?;
        if way == Way::Program {
            bench.ask(QUESTION).await?;
        }
        let row = bench.ask(QUESTION).await?;
        println!("{}  {}", row.line(), row.outcome.text);
        rows.push(row);
    }
    println!();
    checks.that("every route finds Tuesday one, Thursday one", rows.iter().all(|r| r.correct));
    checks.that("ordinary calls put other people's titles in front of the model", rows[0].private_sent > 100);
    checks.that("the other routes send none", rows[1..].iter().all(|r| r.private_sent == 0));
    for way in [Way::Direct, Way::Program, Way::Dedicated] {
        let bench = Bench::new(way, Week::broken_page(2), Arc::new(StandIn))?;
        let row = bench.ask(QUESTION).await?;
        checks.that(
            &format!("a page that fails is never counted as complete ({way:?})"),
            row.correct && !row.outcome.text.contains("Tuesday: "),
        );
    }
    Ok(())
}

fn beside(name: &str) -> Result<PathBuf> {
    let here = std::env::current_exe().map_err(|e| e.to_string())?;
    let program = here.with_file_name(name);
    program.is_file().then_some(program).ok_or(format!("{name} is not next to nib-lab"))
}

/// Kill the real program at the two moments it cannot tell apart.
pub fn delivery(checks: &mut Checks) -> Result<()> {
    title("Losing power in the middle of sending");
    let program = beside("nib")?;
    for at in ["before-accept", "after-accept", "after-delivery"] {
        let home = tempfile::tempdir().map_err(|e| e.to_string())?;
        let settings = "zone = \"UTC\"\n[model]\nprotocol = \"offline\"\n[features]\nmessages = true\n[contacts.ana]\nvia = \"practice\"\naddress = \"ana@practice\"\n";
        std::fs::write(home.path().join("local.toml"), settings).map_err(|e| e.to_string())?;
        let nib = |args: &[&str], crash: Option<&str>| -> Result<Output> {
            let mut c = Command::new(&program);
            c.args(args).env("NIB_HOME", home.path()).stdin(std::process::Stdio::null());
            crash.map(|at| c.env("NIB_CRASH_AT", at));
            c.output().map_err(|e| e.to_string())
        };
        let inbox =
            || std::fs::read_to_string(home.path().join("practice-inbox.jsonl")).unwrap_or_default().lines().count();
        let state = |out: Output| String::from_utf8_lossy(&out.stdout).trim().to_string();
        nib(&["ask", "Tell Ana I am running late"], None)?;
        let died = !nib(&["actions", "approve", "1", "--yes"], Some(at))?.status.success();
        let arrived = inbox();
        let shown = state(nib(&["actions"], None)?);
        println!("  killed {at}: the practice inbox has {arrived}, and nib says\n    {shown}");
        let again = state(nib(&["actions", "approve", "1", "--yes"], None)?);
        println!("    approving it again: {}", again.lines().last().unwrap_or(""));
        if at == "before-accept" {
            checks.that("nothing had been sent, so it goes out once now", died && arrived == 0 && inbox() == 1);
        } else {
            checks.that(
                "it is reported as uncertain and not sent again",
                died && shown.contains("unresolved") && inbox() == arrived,
            );
        }
    }
    println!("\n  The last two look the same from inside. Only the inbox knows, so only you can decide.");
    Ok(())
}

pub async fn run(which: &str) -> Result<()> {
    let mut checks = Checks::default();
    if matches!(which, "" | "context") {
        context(&mut checks).await?;
    }
    if matches!(which, "" | "calendar") {
        calendar(&mut checks).await?;
    }
    if matches!(which, "" | "delivery") {
        delivery(&mut checks)?;
    }
    println!();
    checks.done()
}
