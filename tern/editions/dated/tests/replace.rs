//! Demonstration 2 as a test: replacing the context strategy from outside.
//! The displaced strategy is wrapped in a counter and must do zero work while
//! it is not selected; switching back must find the whole history intact.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tern::config::{Config, OffsetClock};
use tern::{Builder, Collect, OWNER};
use tern_model::offline::Reader;
use tern_model::{Cancel, Provider};
use tern_turn::context::{ContextInput, ContextPlan, ContextStrategy, SourceView, Standard};

struct Counted(Standard, Arc<AtomicUsize>);
impl ContextStrategy for Counted {
    fn name(&self) -> &str {
        "standard"
    }
    fn build(&self, v: &dyn SourceView, i: &ContextInput) -> Result<ContextPlan, String> {
        self.1.fetch_add(1, Ordering::SeqCst);
        self.0.build(v, i)
    }
}

async fn ask(a: &tern::Assistant, day: &str, q: &str) -> (String, String, usize) {
    let mut s = a.session(OWNER, false).unwrap();
    let mut ui = Collect::default();
    let _ = day;
    let r = a.turn(&mut s, q, &mut ui, Cancel::new()).await;
    (
        r.text,
        r.strategy,
        a.store
            .lock()
            .unwrap()
            .message_count(s.conversation.unwrap()),
    )
}

fn build(home: &std::path::Path, day: &str, calls: Arc<AtomicUsize>, ctx: &str) -> tern::Assistant {
    let mut cfg = Config::default();
    cfg.assistant.timezone = "America/New_York".into();
    let now: jiff::Timestamp = format!("{day}T17:00:00-04:00").parse().unwrap();
    let b = Builder::with_config(home, cfg)
        .provider(Arc::new(Reader::default()) as Arc<dyn Provider>)
        .clock(Arc::new(OffsetClock::new(now)));
    tern_dated::customize(b)
        .context(Arc::new(Counted(Standard::default(), calls)))
        .select_context(ctx)
        .build()
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn displaced_strategy_does_zero_work_and_history_survives_switching() {
    let home = tempfile::tempdir().unwrap();
    let calls = Arc::new(AtomicUsize::new(0));
    let fixture =
        std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/rehearsal.jsonl");
    {
        let a = build(home.path(), "2031-04-03", calls.clone(), "standard");
        tern::cli::import_file(&a, &fixture).unwrap();
        let (text, strat, _) = ask(&a, "2031-04-03", "Where am I going tonight?").await;
        assert_eq!(strat, "standard");
        assert!(
            text.contains("North Hall"),
            "the standard strategy's known failure: {text}"
        );
    }
    let standard_before = calls.load(Ordering::SeqCst);
    assert!(standard_before >= 1);

    let (n_before, n_after);
    {
        let a = build(home.path(), "2031-04-03", calls.clone(), "dated");
        let (t3, strat, n) = ask(&a, "2031-04-03", "Where am I going tonight?").await;
        n_before = n;
        assert_eq!(strat, "dated");
        assert!(t3.contains("Library"), "{t3}");
    }
    {
        let a = build(home.path(), "2031-04-10", calls.clone(), "dated");
        let (t10, _, _) = ask(&a, "2031-04-10", "Where am I going tonight?").await;
        assert!(
            t10.contains("North Hall") && !t10.contains("Library"),
            "{t10}"
        );
        // Preview too: still no call into the displaced strategy.
        let s = a.session(OWNER, false).unwrap();
        let _ = a.preview(&s, "Where am I going tonight?").unwrap();
    }
    assert_eq!(
        calls.load(Ordering::SeqCst),
        standard_before,
        "the displaced strategy did work while not selected"
    );

    {
        let a = build(home.path(), "2031-04-10", calls.clone(), "standard");
        let (_, strat, n) = ask(&a, "2031-04-10", "Where am I going tonight?").await;
        n_after = n;
        assert_eq!(strat, "standard");
        // Every message from every strategy's turns is still there (+2 for this turn).
        assert_eq!(n_after, n_before + 2 + 2);
        let turns = a.store.lock().unwrap().last_turns(OWNER, 10).unwrap();
        let strategies: Vec<&str> = turns
            .iter()
            .map(|t| t["strategy"].as_str().unwrap_or(""))
            .collect();
        assert_eq!(
            strategies.iter().filter(|s| **s == "dated").count(),
            2,
            "{strategies:?}"
        );
    }
}
