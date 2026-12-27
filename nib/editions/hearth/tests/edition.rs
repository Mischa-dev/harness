//! The parts of this edition through the real assistant, with scripted models.

use std::sync::{Arc, atomic::Ordering};

use nib::{
    Assistant, Chat, Outcome, Part, Quiet,
    config::{Config, Setting, ToolAccess},
    outbox::Destinations,
    when::{self, Clock},
};
use nib_model::{Message, Script};
use serde_json::json;
use tokio_util::sync::CancellationToken;

struct Hand(std::sync::atomic::AtomicI64);
impl Clock for Hand {
    fn unix(&self) -> i64 {
        self.0.load(Ordering::SeqCst)
    }
}

struct World {
    home: tempfile::TempDir,
    clock: Arc<Hand>,
}

impl World {
    fn at(local: &str) -> Self {
        let world = Self { home: tempfile::tempdir().unwrap(), clock: Arc::new(Hand(0.into())) };
        world.configure(|c| {
            c.local.zone = Some("America/New_York".into());
            c.local.model = Some(nib::config::Model::offline());
        });
        world.go(local);
        world
    }
    fn go(&self, local: &str) {
        let zone = when::zone("America/New_York").unwrap();
        self.clock.0.store(when::at_local(local, &zone).unwrap(), Ordering::SeqCst);
    }
    fn configure(&self, change: impl FnOnce(&mut Config)) {
        let mut config = Config::load(self.home.path()).unwrap();
        change(&mut config);
        config.save_local().unwrap();
    }
    fn on(&self, parts: &[&str]) {
        self.configure(|c| {
            parts.iter().for_each(|p| {
                c.local.features.insert((*p).into(), true);
            })
        });
    }
    fn open(&self, script: Option<&Arc<Script>>) -> Arc<Assistant> {
        let mut edition = nib_hearth::edition(self.home.path());
        if let Some(script) = script {
            edition = edition.provider(script.clone());
        }
        Assistant::open(self.home.path(), edition, self.clock.clone()).unwrap()
    }
}

async fn say(nib: &Assistant, text: &str) -> Outcome {
    let chat = Chat::private(1, nib.store.new_conversation(1).unwrap());
    nib.turn(&chat, text, Arc::new(Quiet), CancellationToken::new(), Destinations::default()).await.unwrap()
}

fn words(text: &str) -> Vec<String> {
    text.split(' ').map(str::to_string).collect()
}

/// Every part can be taken away, and then it costs nothing at all.
#[tokio::test]
async fn a_part_that_is_off_or_removed_costs_nothing() {
    let world = World::at("2031-04-03T17:00");
    let size = |on: &[&str]| {
        world.configure(|c| {
            c.local.features = ["notes", "history", "reminders", "skills"].map(|p| (p.into(), false)).into()
        });
        world.on(on);
        let script = Arc::new(Script::new([Script::text("ok")]));
        let nib = world.open(Some(&script));
        async move {
            say(&nib, "hello").await;
            script.requests()[0].bytes()
        }
    };
    let none = size(&[]).await;
    for part in ["board", "research", "notes", "reminders", "code"] {
        assert!(size(&[part]).await > none, "{part} should add something while it is on");
    }
    // These cost nothing in a request even while on, until they have something.
    for part in ["briefs", "web", "files", "mcp", "skills"] {
        assert_eq!(size(&[part]).await, none, "{part}");
    }
    // Everything this edition adds, installed and off, is exactly nothing.
    let script = Arc::new(Script::new([Script::text("ok")]));
    world.configure(|c| {
        c.local.features = ["notes", "history", "reminders", "skills"].map(|p| (p.into(), false)).into()
    });
    let plain = nib::Edition::standard().provider(script.clone());
    say(&Assistant::open(world.home.path(), plain, world.clock.clone()).unwrap(), "hello").await;
    assert_eq!(script.requests()[0].bytes(), none);
}

/// The helper's reading stays with the helper. Only its answer comes back.
#[tokio::test]
async fn a_helper_reads_much_and_returns_little() {
    let world = World::at("2031-04-03T17:00");
    world.on(&["research"]);
    let script = Arc::new(Script::new([
        Script::call("c1", "investigate", json!({ "question": "Which day is choir?" })),
        Script::call("h1", "recall", json!({ "query": "choir" })),
        Script::text("Thursdays, from n1."),
        Script::text("Choir is on Thursdays."),
    ]));
    let nib = world.open(Some(&script));
    nib.store.add_note(1, "choir rehearses Thursdays, and Mireille is planning a surprise", None, None, None).unwrap();
    // Without a grant it cannot read anything, and says so.
    let refused = say(&nib, "Which day is choir?").await;
    assert!(
        refused.report.calls.iter().any(|c| c.tool == "investigate" && c.state == "failed"),
        "{:?}",
        refused.report
    );

    let script = Arc::new(Script::new([
        Script::call("c1", "investigate", json!({ "question": "Which day is choir?" })),
        Script::call("h1", "recall", json!({ "query": "choir" })),
        Script::call("h2", "forget", json!({ "id": "n1" })),
        Script::text("Thursdays, from n1."),
        Script::text("Choir is on Thursdays."),
    ]));
    world.configure(|c| {
        for tool in ["recall", "forget", "investigate"] {
            c.local.tools.insert(tool.into(), ToolAccess { direct: None, script: Some(true) });
        }
    });
    let nib = world.open(Some(&script));
    let done = say(&nib, "What about choir?").await;
    let requests = script.requests();
    let helper: Vec<&str> = requests[1].tools.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(helper, ["recall"], "a helper only reads, and cannot start another helper");
    assert_eq!(nib.store.notes(1, false).unwrap().len(), 1, "it could not forget anything");
    let last = requests.last().unwrap().messages.last().unwrap();
    assert!(matches!(last, Message::Tool { content, .. } if content.contains("Thursdays, from n1.")), "{last:?}");
    assert_eq!(done.report.requests.iter().filter(|r| r.purpose == "research").count(), 3);
}

/// A brief is written once, arrives as a reminder, and never doubles.
#[tokio::test]
async fn a_brief_comes_once_a_day_and_not_hours_late() {
    let world = World::at("2031-04-02T20:00");
    world.on(&["briefs"]);
    let nib = world.open(None);
    nib_hearth::Briefs.command(&nib, &words("add 07:30 weekdays Where does choir rehearse?")).await.unwrap();
    nib.store.add_note(1, "choir rehearses Thursdays at North Hall at seven", None, None, None).unwrap();
    let run = |nib: &Arc<Assistant>| {
        let (nib, stop) = (nib.clone(), CancellationToken::new());
        async move {
            let ending = stop.clone();
            let end = async {
                tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                ending.cancel();
            };
            tokio::join!(nib_hearth::Briefs.run(nib, stop), end).0.unwrap();
        }
    };
    let waiting = |nib: &Assistant| nib.store.reminders(1, false).unwrap();
    run(&nib).await;
    assert!(waiting(&nib).is_empty(), "not yet");
    world.go("2031-04-03T07:30");
    // Two programs at once, as during an update.
    let other = world.open(None);
    tokio::join!(run(&nib), run(&other));
    let sent = waiting(&nib);
    assert_eq!(sent.len(), 1);
    assert!(sent[0].text.contains("North Hall"), "{}", sent[0].text);
    // The computer was off on Friday morning until noon.
    world.go("2031-04-04T12:00");
    run(&nib).await;
    assert_eq!(waiting(&nib).len(), 1, "a morning brief at noon is not a morning brief");
    let kept = std::fs::read_to_string(world.home.path().join("briefs.json")).unwrap();
    assert!(kept.contains("skipped 2031-04-04T07:30") && kept.contains("2031-04-07T07:30"), "{kept}");
}

#[tokio::test]
async fn the_board_is_one_file_and_loses_nothing() {
    let world = World::at("2031-04-03T17:00");
    world.on(&["board"]);
    let calls = (0..5)
        .map(|i| Script::call(&format!("c{i}"), "board", json!({ "change": "add", "text": format!("task {i}") })));
    let script = Arc::new(Script::new(calls.chain([Script::text("done")])));
    let nib = world.open(Some(&script));
    let by_hand = async {
        for i in 5..10 {
            nib_hearth::Board.command(&nib, &words(&format!("add task {i}"))).await.unwrap();
        }
    };
    tokio::join!(say(&nib, "add them"), by_hand);
    let board = std::fs::read_to_string(world.home.path().join("board.md")).unwrap();
    assert!((0..10).all(|i| board.contains(&format!("task {i}\n"))) && board.contains("#10 "), "{board}");
}

/// One file you write decides what the model sees. If it is wrong, nothing is
/// sent and you are told why.
#[tokio::test(flavor = "multi_thread")]
async fn your_own_context_file() {
    let helper = std::env::current_exe().unwrap().parent().unwrap().parent().unwrap().join("nib-code");
    assert!(helper.is_file(), "build the helper first: cargo build -p nib-code");
    let world = World::at("2031-04-03T17:05");
    std::fs::create_dir(world.home.path().join("bin")).unwrap();
    std::fs::copy(helper, world.home.path().join("bin/nib-code")).unwrap();
    world.configure(|c| c.local.context = Some("own".into()));
    let file = world.home.path().join("context.js");
    let example = include_str!("../context.example.js");
    std::fs::write(&file, example).unwrap();
    let nib = world.open(None);
    nib.store.add_note(1, "choir rehearses Thursdays at North Hall at seven", None, None, None).unwrap();
    let only = Some(("2031-04-03", "2031-04-03"));
    nib.store.add_note(1, "For April 3 only, rehearsal is at the Library", only, None, None).unwrap();
    let good = say(&nib, "Where am I going tonight?").await;
    assert!(good.text.contains("Library"), "{:?}", good.report);
    assert_eq!(good.report.used, ["n2", "n1"]);
    assert_eq!(good.report.context, "own");

    for (script, why) in [
        ("return { use: ['n99'] };", "never given"),
        ("return { use: 'n1' };", "must return"),
        ("throw new Error('oops');", "oops"),
        ("for (;;) {}", "context.js failed"),
        ("return { use: [", "syntax"),
    ] {
        std::fs::write(&file, script).unwrap();
        let bad = say(&nib, "Where am I going tonight?").await;
        assert!(bad.report.requests.is_empty(), "{script}: something was sent");
        assert!(bad.report.why.as_ref().is_some_and(|w| w.contains(why)), "{script}: {:?}", bad.report.why);
    }
}

#[tokio::test]
async fn edits_wait_for_a_yes() {
    let world = World::at("2031-04-03T17:00");
    let folder = tempfile::tempdir().unwrap();
    std::fs::write(folder.path().join("song.txt"), "la").unwrap();
    world.on(&["files"]);
    let settings = format!("folders = [{:?}]\nchecks = {{ sing = [\"false\"] }}", folder.path());
    world.configure(|c| drop(c.local.extra.insert("files".into(), toml::from_str(&settings).unwrap())));
    let edit = || Script::call("c1", "edit_file", json!({ "path": "song.txt", "old": "la", "new": "do" }));
    let text = || std::fs::read_to_string(folder.path().join("song.txt")).unwrap();
    let nib = world.open(Some(&Arc::new(Script::new([edit(), Script::text("ok")]))));
    let asked = say(&nib, "fix it").await;
    assert_eq!((asked.report.calls[0].state.as_str(), text().as_str()), ("denied", "la"));

    // A standing yes the owner wrote down.
    world.configure(|c| {
        for tool in ["edit_file", "run_check"] {
            c.local.tools.insert(tool.into(), ToolAccess { direct: Some(Setting::On), script: Some(true) });
        }
    });
    let script =
        Arc::new(Script::new([edit(), Script::call("c2", "run_check", json!({ "name": "sing" })), Script::text("ok")]));
    say(&world.open(Some(&script)), "fix it").await;
    assert_eq!(text(), "do");
    let told = script.requests()[2].messages.last().unwrap().text().to_string();
    assert!(told.contains("sing failed"), "a check that fails is reported as failing: {told}");
}
