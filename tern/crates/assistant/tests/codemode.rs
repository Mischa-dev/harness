//! Code Mode against the real worker binary. Build it first:
//! `cargo build --release -p tern-codemode` (the test fails, not skips, without it).
//!
//! The scripts below are fixtures: they test the runner and the host's
//! accounting, not a model's ability to write them.

use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tern::codemode::{CodeRun, Limits};
use tern::config::Config;
use tern::{Builder, OWNER};
use tern_model::Cancel;
use tern_turn::tools::{ToolCtx, Toolbox};

fn worker() -> PathBuf {
    let p = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../target/release/tern-codemode");
    assert!(
        p.exists(),
        "build the worker first: cargo build --release -p tern-codemode"
    );
    p
}

fn fixture() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/calendar-week.json")
}

fn runner(cal: PathBuf, cache: &std::path::Path) -> CodeRun {
    let mut tb = Toolbox::new();
    tern::sources::install(cal, &mut tb);
    let ops = vec!["calendar_list".to_string(), "rehearsals_list".to_string()];
    CodeRun::standalone(
        tb,
        ops,
        Some(worker()),
        cache.to_path_buf(),
        Limits {
            timeout_ms: 5_000,
            ..Limits::default()
        },
    )
}

fn ctx() -> ToolCtx {
    ToolCtx {
        principal: OWNER.into(),
        ..Default::default()
    }
}

const SCRIPT: &str = include_str!("../../../fixtures/scripts/rehearsal-conflicts.js");

#[tokio::test(flavor = "multi_thread")]
async fn the_rehearsal_question_answered_by_a_real_script() {
    let d = tempfile::tempdir().unwrap();
    let r = runner(fixture(), d.path()).run(&ctx(), SCRIPT).await;
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(
        r["result"],
        json!({"nights":[{"date":"2031-04-08","conflicts":1},{"date":"2031-04-10","conflicts":1}]})
    );
    assert_eq!(r["host"]["complete"], true);
    let calls = r["host"]["calls"].as_array().unwrap();
    assert_eq!(calls.len(), 3, "rehearsals + 2 calendar pages: {calls:?}");
    // Nothing identifying reaches the model-facing result.
    let s = r["result"].to_string();
    for leak in ["Priya", "Sam", "Jun", "example.org", "Dentist"] {
        assert!(!s.contains(leak));
    }
    assert!(r["host"]["worker"].as_str().unwrap().starts_with("exited"));
}

#[tokio::test(flavor = "multi_thread")]
async fn a_failed_second_page_is_incomplete_even_if_the_script_hides_it() {
    let d = tempfile::tempdir().unwrap();
    let mut cal: Value =
        serde_json::from_str(&std::fs::read_to_string(fixture()).unwrap()).unwrap();
    cal["fail_pages"] = json!([2]);
    let p = d.path().join("cal.json");
    std::fs::write(&p, cal.to_string()).unwrap();
    // The honest script fails visibly.
    let r = runner(p.clone(), d.path()).run(&ctx(), SCRIPT).await;
    assert_eq!(r["ok"], false, "{r}");
    assert_eq!(r["host"]["complete"], false);
    // A script that swallows the error returns a plausible answer, but the host says incomplete.
    let sneaky = "let n = 0; for (const p of [1,2]) { try { const r = await calendar.list({week_start:'2031-04-07', page:p}); n += r.events.length; } catch (e) {} } return {events: n};";
    let r = runner(p, d.path()).run(&ctx(), sneaky).await;
    assert_eq!(r["ok"], true);
    assert_eq!(r["result"]["events"], 3);
    assert_eq!(
        r["host"]["complete"], false,
        "the host must not trust the script: {r}"
    );
    assert!(
        r["host"]["calls"]
            .as_array()
            .unwrap()
            .iter()
            .any(|c| c["status"] == "failed")
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn an_empty_calendar_is_a_complete_empty_result() {
    let d = tempfile::tempdir().unwrap();
    let mut cal: Value =
        serde_json::from_str(&std::fs::read_to_string(fixture()).unwrap()).unwrap();
    cal["pages"] = json!([[]]);
    let p = d.path().join("cal.json");
    std::fs::write(&p, cal.to_string()).unwrap();
    let r = runner(p, d.path()).run(&ctx(), SCRIPT).await;
    assert_eq!(r["result"], json!({"nights": []}));
    assert_eq!(r["host"]["complete"], true);
}

#[tokio::test(flavor = "multi_thread")]
async fn operations_outside_the_grant_do_not_exist_in_the_guest() {
    let d = tempfile::tempdir().unwrap();
    let r = runner(fixture(), d.path()).run(&ctx(), "await rehearsals.list({week_start:'x'}); return await reminder.create({text:'x', when:'18:00'});").await;
    assert_eq!(r["ok"], false, "{r}");
    assert!(
        r["error"]["message"].as_str().unwrap().contains("reminder"),
        "{r}"
    );
    // Nothing ambient either.
    for probe in [
        "return typeof fetch",
        "return typeof require",
        "return typeof process",
    ] {
        let r = runner(fixture(), d.path()).run(&ctx(), probe).await;
        assert_eq!(r["result"], "undefined", "{probe}: {r}");
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn stop_cancels_a_runaway_script_and_the_worker_is_accounted_for() {
    let d = tempfile::tempdir().unwrap();
    let c = ctx();
    let cancel = c.cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(300)).await;
        cancel.cancel();
    });
    let t = Instant::now();
    let r = runner(fixture(), d.path())
        .run(
            &c,
            "await rehearsals.list({week_start:'x'}); while (true) {}",
        )
        .await;
    let took = t.elapsed();
    assert_eq!(r["ok"], false);
    assert_eq!(r["host"]["stopped"], true, "{r}");
    assert!(took < Duration::from_millis(1500), "stop took {took:?}");
    assert!(r["host"]["worker"].as_str().is_some(), "{r}");
}

#[tokio::test(flavor = "multi_thread")]
async fn resource_cutoffs_and_malformed_output() {
    let d = tempfile::tempdir().unwrap();
    let r = runner(fixture(), d.path())
        .run(
            &ctx(),
            "const a = []; while (true) a.push('x'.repeat(100000));",
        )
        .await;
    assert_eq!(r["ok"], false, "{r}");
    let r = runner(fixture(), d.path())
        .run(&ctx(), "return 'x'.repeat(200000);")
        .await;
    assert_eq!(r["ok"], false, "{r}");
    let r = runner(fixture(), d.path())
        .run(&ctx(), "this is not javascript")
        .await;
    assert_eq!(r["ok"], false, "{r}");
    // A later run has no data from the previous one.
    runner(fixture(), d.path())
        .run(&ctx(), "globalThis.secret = 42; return 1;")
        .await;
    let r = runner(fixture(), d.path())
        .run(&ctx(), "return typeof globalThis.secret;")
        .await;
    assert_eq!(r["result"], "undefined");
}

#[tokio::test(flavor = "multi_thread")]
async fn code_mode_off_means_no_tool_no_prompt_text() {
    let d = tempfile::tempdir().unwrap();
    let mut cfg = Config::default();
    cfg.sources.calendar = fixture().display().to_string();
    let off = Builder::with_config(d.path(), cfg.clone())
        .provider(Arc::new(tern_model::offline::Reader::new()))
        .build()
        .unwrap();
    cfg.features.code_mode = true;
    let on = Builder::with_config(d.path(), cfg)
        .provider(Arc::new(tern_model::offline::Reader::new()))
        .build()
        .unwrap();
    let s = off.session(OWNER, true).unwrap();
    let names = |a: &tern::Assistant| {
        a.offered_specs(&s)
            .iter()
            .map(|t| t.name.clone())
            .collect::<Vec<_>>()
    };
    assert!(!names(&off).contains(&"code_run".to_string()));
    assert!(names(&on).contains(&"code_run".to_string()));
    assert!(!off.instructions().contains("Code Mode"));
    assert!(on.instructions().contains("Code Mode"));
    // Direct tools stay usable either way.
    let r = off
        .call_tool(OWNER, "rehearsals_list", json!({"week_start":"2031-04-07"}))
        .await;
    assert!(!r.is_error);
    let _ = Cancel::new();
}
