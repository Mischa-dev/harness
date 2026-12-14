//! The wake loop, end to end: the agent wakes at its chosen look or on an
//! event, and its model calls go through the forwarding proxy.

use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::HeaderMap;
use axum::routing::post;
use harness_core::{Clock, FakeClock, WakeReason};
use harness_daemon::agent::{Agent, AgentConfig, ShellConfig, WakeEvent};
use harness_daemon::proxy::{Auth, CALLER_TOKEN_HEADER, CallerToken, Route, router};
use harness_loop::{ContextAssembler, Rhythm, WakeLimits};
use harness_providers::{ContentBlock, Profiles, ScriptedProvider};
use harness_store::ScheduleBook;
use harness_store::{Store, WorkdayPolicy};
use harness_tools::{Policy, PolicyExecutor, Schedule, SleepTool};
use serde_json::json;
use time::macros::datetime;

const TOKEN: &str = "caller-token-for-the-agent-tests-0123";
const CHARTER: &str = "You are Tamsin, a teammate on a small software team.";
const PROFILES: &str = r#"
[profile.main]
adapter = "anthropic"
model = "example-mid"
context_window = 200000
tool_calls = "parallel"
caching = "explicit_breakpoints"
pricing = { input = 3.0, output = 15.0, cache_read = 0.3, cache_write = 6.0 }
"#;

type Calls = Arc<Mutex<Vec<(HeaderMap, Bytes)>>>;

/// An Anthropic-shaped provider whose model always goes back to sleep for
/// three hours.
async fn sleepy_model(State(calls): State<Calls>, headers: HeaderMap, body: Bytes) -> String {
    calls.lock().unwrap().push((headers, body));
    json!({
        "content": [{"type": "tool_use", "id": "toolu_1", "name": "sleep", "input": {"minutes": 180}}],
        "stop_reason": "tool_use",
        "usage": {"input_tokens": 1000, "output_tokens": 10}
    })
    .to_string()
}

async fn serve(app: Router) -> SocketAddr {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    addr
}

fn write(dir: &Path, name: &str, text: &str) -> std::path::PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, text).unwrap();
    path
}

#[tokio::test]
async fn the_agent_calls_its_model_through_the_proxy() {
    let calls: Calls = Arc::default();
    let upstream = serve(
        Router::new()
            .route("/v1/messages", post(sleepy_model))
            .with_state(calls.clone()),
    )
    .await;
    let route = Route::new(
        "anthropic",
        &format!("http://{upstream}"),
        Auth::XApiKey,
        "sk-ant-secret",
    )
    .unwrap();
    let proxy = serve(
        router(
            vec![route],
            CallerToken::new(TOKEN).unwrap(),
            Duration::from_secs(5),
        )
        .unwrap(),
    )
    .await;

    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: format!("http://{proxy}/anthropic"),
        caller_token_file: write(dir.path(), "caller-token", &format!("{TOKEN}\n")),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let mut agent = Agent::from_config(&config, clock.clone()).unwrap();
    std::fs::write(
        dir.path().join("work/memory/MEMORY.md"),
        "- Mischa reviews PRs in the morning.",
    )
    .unwrap();
    // A restart doesn't wake it at once.
    assert_eq!(agent.rhythm.next_look(), start + time::Duration::minutes(5));

    clock.set(agent.rhythm.next_look());
    agent.wake(Vec::new()).await.unwrap();

    let (headers, body) = calls.lock().unwrap()[0].clone();
    assert_eq!(headers["x-api-key"], "sk-ant-secret");
    assert!(headers.get(CALLER_TOKEN_HEADER).is_none());
    let body = String::from_utf8(body.to_vec()).unwrap();
    assert!(body.contains(CHARTER));
    assert!(body.contains("Mischa reviews PRs in the morning."));
    assert!(body.contains("\"memory_write\""));
    assert!(body.contains("the time you chose to look again"));
    assert_eq!(
        agent.rhythm.next_look(),
        clock.now() + time::Duration::hours(3)
    );
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 1);
    assert_eq!(wakes[0].end, "slept");
    assert!(wakes[0].cost_usd > 0.0);
}

#[test]
fn a_missing_charter_is_named_without_its_path() {
    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: dir.path().join("sk-pasted-here"),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let err = Agent::from_config(&config, clock.clone()).err().unwrap();
    assert!(err.to_string().contains("charter_file"), "{err}");
    assert!(!err.to_string().contains("sk-pasted"), "{err}");

    // The model's route must be the proxy on this machine.
    let remote = AgentConfig {
        model_url: "https://api.example.com/anthropic".into(),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        ..config
    };
    assert!(Agent::from_config(&remote, clock).is_err());
}

/// An agent on a scripted model, with its next look three hours away.
fn scripted(clock: Arc<FakeClock>, model: ScriptedProvider) -> Agent {
    let workdir = std::env::temp_dir();
    let profile = Profiles::from_toml(PROFILES)
        .unwrap()
        .get("main")
        .unwrap()
        .clone();
    let schedule = Arc::new(Schedule {
        book: Arc::new(ScheduleBook::open_in_memory().unwrap()),
        offset: time::UtcOffset::UTC,
    });
    let mut executor =
        PolicyExecutor::new(Policy::conservative(&workdir), clock.clone()).with_tool(SleepTool);
    for tool in harness_tools::schedule::tools(schedule.clone()) {
        executor.register(tool);
    }
    Agent {
        store: Store::open_in_memory().unwrap(),
        provider: Box::new(model),
        executor,
        assembler: ContextAssembler {
            profile: "main".into(),
            static_prefix: CHARTER.into(),
            memory_snapshot: String::new(),
            max_output_tokens: 1024,
        },
        profile,
        rhythm: Rhythm::new(
            WorkdayPolicy::default(),
            clock.now() + time::Duration::hours(3),
        ),
        clock,
        limits: WakeLimits::default(),
        workspace: None,
        shadow: None,
        owner: None,
        offset: time::UtcOffset::UTC,
        memory: None,
        schedule,
        taste: Arc::new(harness_tools::Taste {
            book: Arc::new(harness_store::TasteBook::open_in_memory().unwrap()),
            offset: time::UtcOffset::UTC,
        }),
        memory_settled: false,
        waiting: Vec::new(),
        filter: None,
        breakers: Default::default(),
        workers: None,
        worker_reports: None,
        unjudged: false,
    }
}

// Paused tokio time: the loop's naps pass instantly, and the fake clock
// alone decides when a look is due.
#[tokio::test(start_paused = true)]
async fn an_event_wakes_the_agent_before_its_next_look() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 60}))]);
    let mut agent = scripted(clock.clone(), model);
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    send.send(WakeEvent {
        reason: WakeReason::Workspace {
            summary: "a DM from Mischa".into(),
            urgent: true,
        },
        text: "[dm] Mischa: is the proxy merged?".into(),
    })
    .await
    .unwrap();

    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();

    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 1, "one wake for the event, none since");
    assert!(wakes[0].reason.contains("a DM from Mischa"));
    let day = agent.store.current_day().unwrap().unwrap();
    let first = agent.store.transcript(day.id).unwrap()[0].clone();
    let ContentBlock::Text { text } = &first.content[0] else {
        panic!("the wake message is text");
    };
    assert!(
        text.contains("- [dm] Mischa: is the proxy merged?"),
        "{text}"
    );
    assert_eq!(agent.rhythm.next_look(), start + time::Duration::hours(1));
}

#[tokio::test(start_paused = true)]
async fn the_agent_wakes_when_its_look_comes_due() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 60}))]);
    let mut agent = scripted(clock.clone(), model);
    let (_send, mut events) = tokio::sync::mpsc::channel(8);

    // Nothing is due yet, so the loop only naps.
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert!(agent.store.wakes_since(start).unwrap().is_empty());

    // Three hours on, the look it chose is due.
    clock.advance(time::Duration::hours(3));
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 1);
    assert!(wakes[0].reason.contains("next_look"), "{}", wakes[0].reason);
}

#[tokio::test(start_paused = true)]
async fn a_follow_up_wakes_the_agent_before_its_next_look() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new()
        .then_calls(
            "",
            vec![(
                "schedule",
                json!({"note": "did Mischa read the proxy PR?", "in_minutes": 30}),
            )],
        )
        .then_calls("", vec![("sleep", json!({"minutes": 240}))])
        .then_calls("", vec![("sleep", json!({"minutes": 240}))]);
    let mut agent = scripted(clock.clone(), model);
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    send.send(dm("[dm] Mischa: please review the proxy PR later"))
        .await
        .unwrap();
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert_eq!(agent.schedule.book.list().unwrap().len(), 1);
    assert_eq!(agent.rhythm.next_look(), start + time::Duration::hours(4));

    // Half an hour on, the follow-up is due, though the look isn't.
    clock.advance(time::Duration::minutes(30));
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 2);
    assert!(wakes[1].reason.contains("follow_up"), "{}", wakes[1].reason);
    let day = agent.store.current_day().unwrap().unwrap();
    let opening = format!("{:?}", agent.store.transcript(day.id).unwrap());
    assert!(
        opening.contains("Why: #1 on your schedule came due: did Mischa read the proxy PR?"),
        "{opening}"
    );
    // A follow-up fires once.
    assert!(agent.schedule.book.list().unwrap().is_empty());
}

#[tokio::test(start_paused = true)]
async fn too_many_wakes_in_an_hour_pause_the_agent() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 5}))]);
    let mut agent = scripted(clock.clone(), model);
    agent.breakers.wakes_per_hour = 1;
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    send.send(dm("[dm] Mischa: one")).await.unwrap();
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert_eq!(agent.store.wakes_since(start).unwrap().len(), 1);

    // A second DM in the same hour trips the breaker instead of waking it.
    clock.advance(time::Duration::minutes(10));
    send.send(dm("[dm] Mischa: two")).await.unwrap();
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert_eq!(agent.store.wakes_since(start).unwrap().len(), 1);
    assert_eq!(agent.rhythm.paused(), Some("wakes_per_hour"));
    assert_eq!(agent.executor.paused(), Some("wakes_per_hour"));
    assert_eq!(
        agent.store.rhythm_state().unwrap().paused.as_deref(),
        Some("wakes_per_hour")
    );
    // The DM is still there for after the owner resumes it.
    assert_eq!(agent.waiting.len(), 1);
}

#[tokio::test(start_paused = true)]
async fn a_days_spend_over_the_limit_pauses_the_agent() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let mut agent = scripted(clock.clone(), ScriptedProvider::new());
    agent.breakers.spend_per_day_usd = 1.0;
    // Yesterday's spend doesn't count.
    agent
        .store
        .record_helper_call(start - time::Duration::hours(10), "wake_filter", 5.0)
        .unwrap();
    assert_eq!(agent.check_breakers(start).unwrap(), None);
    agent
        .store
        .record_helper_call(start - time::Duration::hours(1), "wake_filter", 1.25)
        .unwrap();
    let tripped = agent.check_breakers(start).unwrap().unwrap();
    assert_eq!(tripped.breaker, "spend_per_day");
    assert!(tripped.detail.contains("$1.25"), "{}", tripped.detail);
}

/// A model that, on its first call, has `event` arrive from outside, then
/// either hangs (as a slow model would) or goes back to sleep.
struct EventDuringCall {
    send: tokio::sync::mpsc::Sender<WakeEvent>,
    event: Mutex<Option<WakeEvent>>,
    hang: bool,
    then: ScriptedProvider,
    seen: Mutex<Vec<String>>,
}

#[async_trait::async_trait]
impl harness_providers::Provider for EventDuringCall {
    async fn complete(
        &self,
        request: &harness_providers::ModelRequest,
    ) -> Result<harness_providers::ModelResponse, harness_providers::ProviderError> {
        self.seen
            .lock()
            .unwrap()
            .push(serde_json::to_string(&request.messages).unwrap());
        let event = self.event.lock().unwrap().take();
        if let Some(event) = event {
            self.send.send(event).await.unwrap();
            if self.hang {
                std::future::pending::<()>().await;
            }
        }
        self.then.complete(request).await
    }
}

fn dm(text: &str) -> WakeEvent {
    WakeEvent {
        reason: WakeReason::Workspace {
            summary: "a DM".into(),
            urgent: true,
        },
        text: text.into(),
    }
}

fn mention(text: &str) -> WakeEvent {
    WakeEvent {
        reason: WakeReason::Workspace {
            summary: "an @mention".into(),
            urgent: false,
        },
        text: text.into(),
    }
}

#[tokio::test(start_paused = true)]
async fn an_urgent_event_interrupts_a_slow_model_call() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    let model = Arc::new(EventDuringCall {
        send: send.clone(),
        event: Mutex::new(Some(dm("[dm] Mischa: prod is down"))),
        hang: true,
        then: ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 60}))]),
        seen: Mutex::default(),
    });
    let mut agent = scripted(clock.clone(), ScriptedProvider::new());
    agent.provider = Box::new(Shared(model.clone()));
    send.send(dm("[dm] Mischa: standup notes?")).await.unwrap();

    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();

    let seen = model.seen.lock().unwrap();
    assert_eq!(seen.len(), 2, "the hung call gave way to the urgent DM");
    assert!(seen[1].contains("Urgent, arrived at"), "{}", seen[1]);
    assert!(seen[1].contains("- [dm] Mischa: prod is down"));
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 1, "the DM joined the wake already running");
}

#[tokio::test(start_paused = true)]
async fn events_that_can_wait_get_the_next_wake() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    let model = Arc::new(EventDuringCall {
        send: send.clone(),
        event: Mutex::new(Some(mention("[#general] Ari: @Tamsin lunch?"))),
        hang: false,
        then: ScriptedProvider::new()
            .then_calls("", vec![("sleep", json!({"minutes": 60}))])
            .then_calls("", vec![("sleep", json!({"minutes": 60}))]),
        seen: Mutex::default(),
    });
    let mut agent = scripted(clock.clone(), ScriptedProvider::new());
    agent.provider = Box::new(Shared(model.clone()));
    send.send(dm("[dm] Mischa: hi")).await.unwrap();

    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    // The mention that came in during the DM's wake doesn't start a wake
    // of its own.
    assert_eq!(agent.store.wakes_since(start).unwrap().len(), 1);
    assert_eq!(agent.waiting.len(), 1);

    // An optional request found by the poller waits too.
    send.send(mention("[#general] Bo: @Tamsin anyone?"))
        .await
        .unwrap();
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert_eq!(agent.store.wakes_since(start).unwrap().len(), 1);

    // At the look it chose, it reads both.
    clock.advance(time::Duration::hours(1));
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 2);
    let seen = model.seen.lock().unwrap();
    assert!(seen[1].contains("- [#general] Ari: @Tamsin lunch?"));
    assert!(seen[1].contains("- [#general] Bo: @Tamsin anyone?"));
}

/// Lets a test keep a handle on the model it gives the agent.
struct Shared(Arc<EventDuringCall>);

#[async_trait::async_trait]
impl harness_providers::Provider for Shared {
    async fn complete(
        &self,
        request: &harness_providers::ModelRequest,
    ) -> Result<harness_providers::ModelResponse, harness_providers::ProviderError> {
        self.0.complete(request).await
    }
}

#[test]
fn the_next_look_and_a_pause_survive_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.sqlite3");
    let now = datetime!(2026-01-05 09:00 UTC);
    let policy = WorkdayPolicy::default();
    let fresh = Store::open(&path).unwrap();
    assert_eq!(
        harness_daemon::agent::restore_rhythm(&fresh, policy, now)
            .unwrap()
            .next_look(),
        now + time::Duration::minutes(5)
    );
    let later = now + time::Duration::hours(20);
    fresh.set_next_look(later).unwrap();
    fresh.set_paused(Some("spend")).unwrap();
    drop(fresh);

    let store = Store::open(&path).unwrap();
    let rhythm = harness_daemon::agent::restore_rhythm(&store, policy, now).unwrap();
    assert_eq!(rhythm.next_look(), later);
    assert_eq!(rhythm.paused(), Some("spend"));
    // A look missed while the daemon was down is due now.
    let rhythm =
        harness_daemon::agent::restore_rhythm(&store, policy, later + time::Duration::hours(1))
            .unwrap();
    assert_eq!(rhythm.next_look(), later + time::Duration::hours(1));
}

#[tokio::test(start_paused = true)]
async fn a_paused_agent_waits_for_its_owner() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 60}))]);
    let mut agent = scripted(clock.clone(), model);
    agent.store.set_paused(Some("spend")).unwrap();
    agent.rhythm = agent.rhythm.clone().with_pause(Some("spend".into()));
    clock.advance(time::Duration::hours(3));
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    send.send(dm("[dm] Mischa: you there?")).await.unwrap();

    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert!(agent.store.wakes_since(start).unwrap().is_empty());

    // The owner lifts the pause; the agent notices and wakes.
    agent.store.set_paused(None).unwrap();
    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    assert_eq!(agent.store.wakes_since(start).unwrap().len(), 1);
}

#[tokio::test(start_paused = true)]
async fn events_that_need_a_look_wake_an_idle_agent() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let model = ScriptedProvider::new().then_calls("", vec![("sleep", json!({"minutes": 60}))]);
    let mut agent = scripted(clock.clone(), model);
    let (send, mut events) = tokio::sync::mpsc::channel(8);
    // A trigger doesn't interrupt a running wake, but it doesn't wait
    // three hours for the next look either.
    send.send(WakeEvent {
        reason: WakeReason::Trigger {
            name: "ci-failed".into(),
        },
        text: "Agent OS: CI failed on main.".into(),
    })
    .await
    .unwrap();

    agent
        .run(&mut events, tokio::time::sleep(Duration::from_secs(600)))
        .await
        .unwrap();
    let wakes = agent.store.wakes_since(start).unwrap();
    assert_eq!(wakes.len(), 1);
    assert!(wakes[0].reason.contains("ci-failed"), "{}", wakes[0].reason);
}

#[tokio::test(start_paused = true)]
async fn each_day_starts_from_what_the_agent_remembers() {
    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: Some(dir.path().join("work/mind")),
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let mut agent = Agent::from_config(&config, clock.clone()).unwrap();
    // The agent saves a memory during its first wake, then sleeps.
    agent.provider = Box::new(
        ScriptedProvider::new()
            .then_calls(
                "",
                vec![(
                    "memory_write",
                    json!({"file": "memory", "content": "- Ship the memory tools."}),
                )],
            )
            .then_calls("", vec![("sleep", json!({"minutes": 60}))])
            .then_calls("", vec![("sleep", json!({"minutes": 60}))])
            .then_calls("", vec![("sleep", json!({"minutes": 60}))]),
    );

    agent.wake(Vec::new()).await.unwrap();
    assert!(
        agent
            .assembler
            .memory_snapshot
            .contains("## MEMORY.md\n(empty)")
    );
    assert_eq!(
        std::fs::read_to_string(dir.path().join("work/mind/MEMORY.md")).unwrap(),
        "- Ship the memory tools.\n"
    );

    // Later the same day, even after a restart, the snapshot hasn't moved,
    // so the cache holds.
    drop(agent);
    let mut agent = Agent::from_config(&config, clock.clone()).unwrap();
    agent.provider = Box::new(
        ScriptedProvider::new()
            .then_calls("", vec![("sleep", json!({"minutes": 60}))])
            .then_calls("", vec![("sleep", json!({"minutes": 60}))]),
    );
    clock.advance(time::Duration::hours(2));
    agent.wake(Vec::new()).await.unwrap();
    assert!(
        agent
            .assembler
            .memory_snapshot
            .contains("## MEMORY.md\n(empty)")
    );

    // The next day starts with what it wrote.
    clock.set(datetime!(2026-01-06 09:00 UTC));
    agent.wake(Vec::new()).await.unwrap();
    assert!(
        agent
            .assembler
            .memory_snapshot
            .contains("## MEMORY.md\n- Ship the memory tools."),
        "{}",
        agent.assembler.memory_snapshot
    );
}

#[tokio::test(start_paused = true)]
async fn memory_that_cant_be_read_is_tried_again_next_wake() {
    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: Some(dir.path().join("work/mind")),
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let mut agent = Agent::from_config(&config, clock.clone()).unwrap();
    agent.provider = Box::new(
        ScriptedProvider::new()
            .then_calls("", vec![("sleep", json!({"minutes": 60}))])
            .then_calls("", vec![("sleep", json!({"minutes": 60}))]),
    );
    // Something that exists but can't be read as a file.
    let memory = dir.path().join("work/mind/MEMORY.md");
    std::fs::create_dir(&memory).unwrap();

    agent.wake(Vec::new()).await.unwrap();
    assert!(
        agent.assembler.memory_snapshot.contains("couldn't be read"),
        "{}",
        agent.assembler.memory_snapshot
    );
    assert_eq!(agent.store.memory_snapshot().unwrap(), None);

    std::fs::remove_dir(&memory).unwrap();
    std::fs::write(&memory, "- Remember me.\n").unwrap();
    clock.advance(time::Duration::hours(1));
    agent.wake(Vec::new()).await.unwrap();
    assert!(
        agent
            .assembler
            .memory_snapshot
            .contains("## MEMORY.md\n- Remember me."),
        "{}",
        agent.assembler.memory_snapshot
    );
    assert!(agent.store.memory_snapshot().unwrap().is_some());
}

#[test]
fn memory_must_live_inside_the_work_area() {
    let dir = tempfile::tempdir().unwrap();
    let elsewhere = tempfile::tempdir().unwrap();
    std::fs::write(elsewhere.path().join("MEMORY.md"), "not the agent's").unwrap();
    let workdir = dir.path().join("work");
    std::fs::create_dir(&workdir).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir,
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: Some(elsewhere.path().to_path_buf()),
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock) else {
        panic!("a memory folder outside workdir was accepted");
    };
    assert!(err.to_string().contains("inside workdir"), "{err}");
    // The error names the setting, not the path.
    assert!(!err.to_string().contains("/"), "{err}");
}

#[cfg(unix)]
#[test]
fn a_linked_workdir_still_holds_the_memory() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real-home");
    std::fs::create_dir(&real).unwrap();
    let linked = dir.path().join("home");
    std::os::unix::fs::symlink(&real, &linked).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: linked,
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    if let Err(err) = Agent::from_config(&config, clock) {
        panic!("{err}");
    }
    assert!(real.join("memory/journal").is_dir());
}

#[test]
fn the_state_folder_stays_out_of_the_agents_reach() {
    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("work/.state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock) else {
        panic!("a state folder inside workdir was accepted");
    };
    assert!(err.to_string().contains("outside workdir"), "{err}");
    assert!(!dir.path().join("work/.state/memory.git").exists());

    // Nor can the work area be where the history would go.
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("state/memory.git"),
        ..config
    };
    std::fs::create_dir_all(&config.state_dir).unwrap();
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock) else {
        panic!("a workdir at the history's place was accepted");
    };
    assert!(err.to_string().contains("outside workdir"), "{err}");
}

#[cfg(unix)]
#[tokio::test]
async fn the_file_tools_stay_where_workdir_was_at_startup() {
    let dir = tempfile::tempdir().unwrap();
    let (first, second) = (dir.path().join("first"), dir.path().join("second"));
    std::fs::create_dir_all(&first).unwrap();
    std::fs::create_dir_all(&second).unwrap();
    std::fs::write(second.join("notes.txt"), "not yours\n").unwrap();
    let work = dir.path().join("work");
    std::os::unix::fs::symlink(&first, &work).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: work.clone(),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let mut agent = Agent::from_config(&config, clock).unwrap();
    // Before the agent's first read, the link is pointed elsewhere.
    std::fs::remove_file(&work).unwrap();
    std::os::unix::fs::symlink(&second, &work).unwrap();
    let call = harness_providers::ToolCall {
        id: "1".into(),
        name: "read_file".into(),
        arguments: json!({"path": "notes.txt"}),
    };
    let outcome = agent.executor.execute(&call).await;
    assert!(
        matches!(&outcome, harness_tools::ExecOutcome::Failed(why) if why.contains("outside")),
        "{outcome:?}"
    );
}

#[test]
fn credentials_stay_out_of_the_work_area() {
    let dir = tempfile::tempdir().unwrap();
    let work = dir.path().join("work");
    std::fs::create_dir_all(&work).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: work.clone(),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(&work, "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock) else {
        panic!("a caller token inside workdir was accepted");
    };
    assert!(
        err.to_string()
            .contains("caller_token_file must be outside workdir"),
        "{err}"
    );

    // Nor through a link that leads there.
    #[cfg(unix)]
    {
        let link = dir.path().join("token-link");
        std::os::unix::fs::symlink(work.join("caller-token"), &link).unwrap();
        let config = AgentConfig {
            caller_token_file: link,
            ..config
        };
        let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
        let Err(err) = Agent::from_config(&config, clock) else {
            panic!("a caller token linked from inside workdir was accepted");
        };
        assert!(err.to_string().contains("outside workdir"), "{err}");
    }
}

#[cfg(unix)]
#[test]
fn a_link_out_of_the_work_area_is_refused_before_anything_is_made() {
    let dir = tempfile::tempdir().unwrap();
    let work = dir.path().join("work");
    let elsewhere = dir.path().join("elsewhere");
    std::fs::create_dir_all(&work).unwrap();
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::os::unix::fs::symlink(&elsewhere, work.join("out")).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: work.clone(),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: Some(work.join("out/memory")),
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    assert!(Agent::from_config(&config, clock).is_err());
    assert!(
        !elsewhere.join("memory").exists(),
        "nothing was made outside"
    );
    assert!(!dir.path().join("state/memory.git").exists());
}

#[cfg(unix)]
#[test]
fn a_new_workdir_behind_a_link_is_made_where_the_link_leads() {
    let dir = tempfile::tempdir().unwrap();
    let real = dir.path().join("real");
    std::fs::create_dir(&real).unwrap();
    std::os::unix::fs::symlink(&real, dir.path().join("home")).unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("home/agent"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    if let Err(err) = Agent::from_config(&config, clock) {
        panic!("{err}");
    }
    assert!(real.join("agent/memory/journal").is_dir());
}

/// Bubblewrap, if it works here. CI sets `HARNESS_REQUIRE_SANDBOX` so the
/// test can't quietly skip there.
fn bwrap() -> Option<std::path::PathBuf> {
    let works = |path: &Path| {
        std::process::Command::new(path)
            .args(["--ro-bind", "/", "/", "--unshare-all", "--", "true"])
            .status()
            .is_ok_and(|s| s.success())
    };
    let found = std::env::var_os("PATH").and_then(|paths| {
        std::env::split_paths(&paths)
            .map(|dir| dir.join("bwrap"))
            .find(|path| path.is_file() && works(path))
    });
    if found.is_none() {
        assert!(
            std::env::var_os("HARNESS_REQUIRE_SANDBOX").is_none(),
            "bubblewrap isn't working here"
        );
        eprintln!("skipping: bubblewrap isn't working here");
    }
    found
}

#[tokio::test]
async fn the_shell_works_in_the_work_area_and_leaves_memory_alone() {
    let Some(bwrap) = bwrap() else { return };
    let dir = tempfile::tempdir().unwrap();
    let work = dir.path().join("work");
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: work.clone(),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: Some(work.join("mind")),
        identity: Default::default(),
        shell: Some(ShellConfig { bwrap }),
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let mut agent = Agent::from_config(&config, clock).unwrap();
    let mut run = async |args: serde_json::Value| {
        let call = harness_providers::ToolCall {
            id: "1".into(),
            name: "run_command".into(),
            arguments: args,
        };
        match agent.executor.execute(&call).await {
            harness_tools::ExecOutcome::Ran(out) => out.content,
            other => panic!("{other:?}"),
        }
    };
    let out = run(json!({"program": "touch", "args": ["notes"]})).await;
    assert_eq!(out, "exit code 0");
    assert!(work.join("notes").exists());
    let out = run(json!({"program": "touch", "args": ["mind/MEMORY.md"]})).await;
    assert!(out.starts_with("exit code 1"), "{out}");
    assert!(!work.join("mind/MEMORY.md").exists());
}

#[test]
fn the_shell_needs_bubblewraps_full_path() {
    let dir = tempfile::tempdir().unwrap();
    let config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", CHARTER),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        identity: Default::default(),
        shell: Some(ShellConfig {
            bwrap: "bwrap".into(),
        }),
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock) else {
        panic!("a bare program name was accepted");
    };
    assert!(err.to_string().contains("shell.bwrap"), "{err}");
}

#[test]
fn the_charter_is_filled_in_from_the_identity() {
    let dir = tempfile::tempdir().unwrap();
    let template = "<!-- for editors -->\nYou are {{agent_name}}, working for {{owner_name}}.\n\
                    {{responsibilities}}";
    let mut config = AgentConfig {
        state_dir: dir.path().join("state"),
        workdir: dir.path().join("work"),
        profiles_file: write(dir.path(), "profiles.toml", PROFILES),
        profile: "main".into(),
        model_url: "http://127.0.0.1:8787/anthropic".into(),
        caller_token_file: write(dir.path(), "caller-token", TOKEN),
        charter_file: write(dir.path(), "charter.md", template),
        identity: Default::default(),
        quiet_hour: 2,
        utc_offset_hours: 0,
        max_output_tokens: 1024,
        wakeups: None,
        workspace: None,
        memory_dir: None,
        shell: None,
        filter: None,
        breakers: Default::default(),
        workers: None,
    };
    let clock = Arc::new(FakeClock::new(datetime!(2026-01-05 09:00 UTC)));
    let Err(err) = Agent::from_config(&config, clock.clone()) else {
        panic!("a charter with unfilled placeholders was accepted");
    };
    assert!(err.to_string().contains("{{agent_name}}"), "{err}");

    config.identity = harness_daemon::agent::IdentityConfig {
        name: Some("Mara".into()),
        owner: Some("Mischa".into()),
        responsibilities: vec!["keep CI green".into()],
    };
    let agent = Agent::from_config(&config, clock).unwrap();
    assert_eq!(
        agent.assembler.static_prefix,
        "You are Mara, working for Mischa.\n- keep CI green"
    );
}

/// Once the quiet hour passes, the next wake first gives the old day its
/// evening, in that day's conversation, and then starts a new day.
#[tokio::test]
async fn the_first_wake_after_the_quiet_hour_follows_an_evening() {
    let start = datetime!(2026-01-05 09:00 UTC);
    let clock = Arc::new(FakeClock::new(start));
    let sleep = || ("sleep", json!({"minutes": 60}));
    let model = ScriptedProvider::new()
        .then_calls("", vec![sleep()])
        .then_calls("", vec![sleep()])
        .then_calls("", vec![sleep()]);
    let mut agent = scripted(clock.clone(), model);
    agent.wake(vec![]).await.unwrap();
    let monday = agent.store.current_day().unwrap().unwrap();

    // The default quiet hour is 02:00 UTC.
    clock.set(datetime!(2026-01-06 08:00 UTC));
    agent.wake(vec![]).await.unwrap();
    let tuesday = agent.store.current_day().unwrap().unwrap();
    assert_ne!(tuesday.id, monday.id);

    let wakes = agent.store.wakes_since(start).unwrap();
    let kinds: Vec<(i64, bool)> = wakes
        .iter()
        .map(|w| (w.day_id, w.reason.contains("\"evening\"")))
        .collect();
    assert_eq!(
        kinds,
        [(monday.id, false), (monday.id, true), (tuesday.id, false)]
    );
    let evening = agent.store.transcript(monday.id).unwrap();
    let asked = serde_json::to_string(&evening).unwrap();
    assert!(asked.contains("Your evening turn"));
    assert!(asked.contains("No answers today."));
}
