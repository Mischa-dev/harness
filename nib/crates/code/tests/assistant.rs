//! Code Mode inside the real assistant, with the real sandbox.

use std::{
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

use nib::{
    Assistant, Chat, Desk, Edition, Outcome, Part, Quiet,
    config::{Config, Setting, ToolAccess},
    outbox::Destinations,
    parts::{desk_tool, spec},
};
use nib_model::Script;
use nib_turn::{Effect, Output, Tool, ToolError};
use serde_json::{Value, json};
use tokio_util::sync::CancellationToken;

/// Invented tools that show each way a call can go.
struct Shelf {
    acted: Arc<AtomicBool>,
}

impl Part for Shelf {
    fn name(&self) -> &str {
        "shelf"
    }
    fn about(&self) -> &str {
        "test tools"
    }
    fn tools(&self, desk: &Arc<Desk>) -> Vec<Arc<dyn Tool>> {
        let acted = self.acted.clone();
        let tool = |name: &str, effect: Effect, result: fn() -> nib_turn::ToolResult| {
            desk_tool(desk, spec(name, "a test tool", &[]), effect, move |_, _| async move { result() })
        };
        vec![
            tool("rows", Effect::Read, || Ok(Output::data(json!([1, 2, 3])))),
            tool("private", Effect::Read, || Ok(Output::data(json!("PRIVATE-ROW")))),
            tool("half", Effect::Read, || Ok(Output::data(json!([1])).partial())),
            tool("odd", Effect::Read, || Ok(Output::data(json!("not what was promised")))),
            tool("broken", Effect::Read, || Err(ToolError::Failed("the source is down".into()))),
            desk_tool(desk, spec("slow", "waits", &[]), Effect::Read, |_, _| async {
                tokio::time::sleep(Duration::from_secs(60)).await;
                Ok(Output::data(Value::Null))
            }),
            desk_tool(desk, spec("act", "changes something", &[]), Effect::Act, move |_, _| {
                acted.store(true, Ordering::SeqCst);
                async { Ok(Output::data(Value::Null)) }
            }),
        ]
    }
}

struct World {
    home: tempfile::TempDir,
    acted: Arc<AtomicBool>,
}

impl World {
    fn new() -> Self {
        let home = tempfile::tempdir().unwrap();
        let world = Self { home, acted: Arc::default() };
        #[cfg(unix)]
        {
            let bin = world.home.path().join("bin");
            std::fs::create_dir(&bin).unwrap();
            std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_nib-code"), bin.join("nib-code")).unwrap();
        }
        world.configure(|c| {
            c.local.zone = Some("UTC".into());
            c.local.model = Some(nib::config::Model::offline());
            for part in ["shelf", "code"] {
                c.local.features.insert(part.into(), true);
            }
            for tool in ["rows", "half", "odd", "broken", "slow", "act"] {
                c.local.tools.insert(tool.into(), ToolAccess { direct: Some(Setting::On), script: Some(true) });
            }
        });
        world
    }
    fn configure(&self, change: impl FnOnce(&mut Config)) {
        let mut config = Config::load(self.home.path()).unwrap();
        change(&mut config);
        config.save_local().unwrap();
    }
    fn open(&self, script: &Arc<Script>) -> Arc<Assistant> {
        let edition = Edition::standard().part(Shelf { acted: self.acted.clone() }).provider(script.clone());
        Assistant::open(self.home.path(), edition, Arc::new(nib::when::System)).unwrap()
    }
    /// The model runs one program. Returns what the model was told about it.
    async fn program(&self, code: &str) -> (Outcome, String) {
        self.programs(&[code]).await.pop().unwrap()
    }
    async fn programs(&self, all: &[&str]) -> Vec<(Outcome, String)> {
        let mut out = vec![];
        for code in all {
            let script =
                Arc::new(Script::new([Script::call("c1", "run_code", json!({ "code": code })), Script::text("done")]));
            let nib = self.open(&script);
            let chat = Chat::private(1, nib.store.new_conversation(1).unwrap());
            let none = Destinations::default();
            let outcome = nib.turn(&chat, "go", Arc::new(Quiet), CancellationToken::new(), none).await.unwrap();
            let told = script.requests().get(1).map_or("", |r| r.messages.last().unwrap().text()).to_string();
            out.push((outcome, told));
        }
        out
    }
}

fn states(outcome: &Outcome) -> Vec<(&str, &str)> {
    outcome.report.calls.iter().map(|c| (c.tool.as_str(), c.state.as_str())).collect()
}

#[tokio::test(flavor = "multi_thread")]
async fn only_the_returned_value_reaches_the_model() {
    let world = World::new();
    let (outcome, told) = world.program("const r = await rows(); return r.filter(x => x > 1).length;").await;
    assert_eq!(told, "2");
    assert_eq!(states(&outcome), [("rows", "ok"), ("run_code", "ok")]);
    assert!(outcome.report.calls[0].script && !outcome.report.calls[1].script);
}

/// A program may call only what was granted to programs, however it asks.
#[tokio::test(flavor = "multi_thread")]
async fn a_program_cannot_widen_its_own_permission() {
    let world = World::new();
    // `private` is on for the model and was never granted to programs. `act`
    // was granted by a mistaken setting and still may not be called.
    let ungranted = "return typeof private_ + typeof act + typeof run_code + typeof globalThis['private'];";
    assert_eq!(world.program(ungranted).await.1, "\"undefinedundefinedundefinedundefined\"");
    for name in ["act", "private", "run_code"] {
        let (outcome, told) =
            world.program(&format!("return await {name}({{}});").replace("private(", "globalThis.private(")).await;
        assert!(told.starts_with("ERROR"), "{name}: {told}");
        assert!(!told.contains("PRIVATE-ROW"));
        assert!(
            !states(&outcome).iter().any(|(tool, state)| *tool == name && *state == "ok"),
            "{:?}",
            states(&outcome)
        );
    }
    assert!(!world.acted.load(Ordering::SeqCst));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_call_nobody_waited_for_is_admitted() {
    let world = World::new();
    for code in ["broken().catch(() => {}); return 0;", "slow().catch(() => {}); return 0;"] {
        let (outcome, told) = world.program(code).await;
        assert_eq!(states(&outcome).last(), Some(&("run_code", "partial")), "{code}");
        assert!(told.contains("may be incomplete") || told.contains("failed"), "{told}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn an_incomplete_read_cannot_pass_as_complete() {
    let world = World::new();
    let runs = world
        .programs(&[
            "return (await half()).length;",
            "try { await half() } catch (e) {} return 0;",
            "try { await broken() } catch (e) {} return 'all good';",
            "return (await odd()).map(x => x);",
        ])
        .await;
    assert!(runs[0].1.starts_with("ERROR") && runs[0].1.contains("half: incomplete"), "{}", runs[0].1);
    assert!(runs[1].1.starts_with("INCOMPLETE") && runs[1].1.contains("1 of 1 calls failed"), "{}", runs[1].1);
    assert!(runs[2].1.starts_with("INCOMPLETE") && runs[2].1.contains("the source is down"), "{}", runs[2].1);
    assert!(runs[3].1.starts_with("ERROR"), "data of the wrong shape fails: {}", runs[3].1);
}

#[tokio::test(flavor = "multi_thread")]
async fn runs_share_nothing_and_have_limits() {
    let world = World::new();
    world.configure(|c| {
        c.local.extra.insert("code".into(), toml::from_str("wall_ms = 2000\ncpu_ms = 300\ncalls = 3").unwrap());
    });
    let runs = world
        .programs(&[
            "globalThis.kept = 'from before'; return 1;",
            "return typeof kept;",
            "for (;;) {}",
            "for (let i = 0; i < 9; i++) await rows(); return 1;",
            "return 'x'.repeat(100000);",
            "return (",
        ])
        .await;
    assert_eq!(runs[1].1, "\"undefined\"");
    for (i, kind) in [(2, "cpu"), (3, "calls"), (4, "output"), (5, "syntax")] {
        assert!(runs[i].1.starts_with("ERROR"), "{}", runs[i].1);
        assert!(runs[i].1.contains(kind) || i == 2 && runs[i].1.contains("timeout"), "{kind}: {}", runs[i].1);
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_ends_the_program_and_its_calls() {
    let world = World::new();
    let script = Arc::new(Script::new([Script::call("c1", "run_code", json!({ "code": "await slow(); return 1;" }))]));
    let nib = world.open(&script);
    let chat = Chat::private(1, nib.store.new_conversation(1).unwrap());
    let stop = CancellationToken::new();
    let running = {
        let (nib, stop) = (nib.clone(), stop.clone());
        tokio::spawn(
            async move { nib.turn(&chat, "go", Arc::new(Quiet), stop, Destinations::default()).await.unwrap() },
        )
    };
    // Wait until the program has made its call.
    let began = std::time::Instant::now();
    while !nib.store.calls(1).unwrap().iter().any(|c| c.0 == "slow") {
        assert!(began.elapsed() < Duration::from_secs(60));
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    let asked = std::time::Instant::now();
    stop.cancel();
    let outcome = running.await.unwrap();
    assert!(asked.elapsed() < Duration::from_secs(1), "{:?}", asked.elapsed());
    assert_eq!(outcome.report.ended, "stopped");
    let left: Vec<_> = nib.store.calls(1).unwrap().into_iter().map(|c| c.2).collect();
    assert!(!left.contains(&"running".to_string()), "a record was left open: {left:?}");
}

/// Off means the model is not told about it and nothing starts.
#[tokio::test(flavor = "multi_thread")]
async fn off_or_missing_leaves_ordinary_calls_working() {
    let world = World::new();
    let turn = || async {
        let script = Arc::new(Script::new([Script::call("c1", "rows", json!({})), Script::text("done")]));
        let nib = world.open(&script);
        let chat = Chat::private(1, nib.store.new_conversation(1).unwrap());
        let outcome =
            nib.turn(&chat, "go", Arc::new(Quiet), CancellationToken::new(), Destinations::default()).await.unwrap();
        (outcome, script.requests())
    };
    let (_, on) = turn().await;
    world.configure(|c| {
        c.local.features.insert("code".into(), false);
    });
    let (outcome, off) = turn().await;
    assert_eq!(states(&outcome), [("rows", "ok")]);
    assert!(format!("{on:?}").contains("run_code") && !format!("{off:?}").contains("run_code"));
    assert!(off[0].bytes() + 500 < on[0].bytes());
    assert!(!world.home.path().join("cache").exists(), "nothing was started or compiled");

    world.configure(|c| {
        c.local.features.insert("code".into(), true);
    });
    #[cfg(unix)]
    std::fs::remove_file(world.home.path().join("bin").join("nib-code")).unwrap();
    let (_, told) = world.program("return 1;").await;
    assert!(told.starts_with("ERROR") && told.contains("use the tools directly"), "{told}");
}
