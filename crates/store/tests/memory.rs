//! The agent's long memory in the state file: searching past days, and the
//! owner's taste.

use harness_providers::{ContentBlock, Message, Role, ToolCall, ToolResult, Usage};
use harness_store::{Level, NewPitch, Route, SessionSearch, Store, TasteBook, Verdict, WakeRecord};
use serde_json::json;
use time::Duration;
use time::macros::datetime;

fn record(day_id: i64, at: time::OffsetDateTime) -> WakeRecord {
    WakeRecord {
        day_id,
        reason: r#"{"kind":"next_look"}"#.into(),
        started_at: at,
        ended_at: at,
        end: "slept".into(),
        turns: 1,
        usage: Usage::default(),
        cost_usd: 0.0,
    }
}

#[test]
fn past_days_are_searchable_and_rewrites_keep_the_index_true() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("state.sqlite");
    let monday = datetime!(2026-01-05 09:00 UTC);
    let mut store = Store::open(&path).unwrap();
    let search = SessionSearch::open(&path).unwrap();

    let day = store.start_day(monday).unwrap();
    store
        .append(
            day.id,
            &[
                Message::user_text("Mischa: the flaky login test keeps failing on CI"),
                Message {
                    role: Role::Assistant,
                    content: vec![ContentBlock::ToolCall(ToolCall {
                        id: "t1".into(),
                        name: "journal_write".into(),
                        arguments: json!({"content": "Quarantined nothing; found the race in session refresh."}),
                    })],
                },
                Message {
                    role: Role::User,
                    content: vec![ContentBlock::ToolResult(ToolResult {
                        call_id: "t1".into(),
                        content: "Saved to journal/2026-01-05.md".into(),
                        is_error: false,
                    })],
                },
            ],
        )
        .unwrap();
    store
        .end_day(day.id, monday + Duration::hours(17), None)
        .unwrap();

    // Stemmed and case-folded; every word must match first.
    let hits = search.search("Logins failing", None, 5).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].day_id, day.id);
    assert_eq!(hits[0].role, "user");
    assert!(hits[0].snippet.contains("[login]"), "{}", hits[0].snippet);
    // Tool calls are indexed by name and arguments.
    let hits = search.search("session refresh race", None, 5).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].role, "assistant");
    // No message has every word, so any word will do.
    assert_eq!(search.search("login giraffe", None, 5).unwrap().len(), 1);
    assert!(search.search("giraffe", None, 5).unwrap().is_empty());
    // Days from `before` on are left out.
    assert!(search.search("login", Some(monday), 5).unwrap().is_empty());

    // A message the saver replaces leaves the index with it.
    let tuesday = monday + Duration::days(1);
    let today = store.start_day(tuesday).unwrap();
    let wake = record(today.id, tuesday);
    let id = store.begin_wake(&wake).unwrap();
    let pending = Message::user_text("pending: zebra crossing");
    store
        .save_wake_with_pending(id, 0, &[], Some(&pending), &wake, 0)
        .unwrap();
    assert_eq!(search.search("zebra", None, 5).unwrap().len(), 1);
    store
        .save_wake(id, 0, &[Message::user_text("final: okapi")], &wake, 0)
        .unwrap();
    assert!(search.search("zebra", None, 5).unwrap().is_empty());
    assert_eq!(search.search("okapi", None, 5).unwrap().len(), 1);
}

fn pitch(project: &str, route: Route, title: &str, summary: &str) -> NewPitch {
    NewPitch {
        project: project.into(),
        route,
        title: title.into(),
        summary: summary.into(),
        link: None,
    }
}

#[test]
fn the_owners_answers_are_kept_recalled_and_counted() {
    let book = TasteBook::open_in_memory().unwrap();
    let at = datetime!(2026-01-05 09:00 UTC);
    let dark = book
        .record_pitch(
            &pitch(
                "game",
                Route::Idea,
                "Dark mode for the map",
                "A night palette.",
            ),
            at,
        )
        .unwrap();
    let boss = book
        .record_pitch(
            &pitch(
                "game",
                Route::Feature,
                "Boss rush mode",
                "Fight every boss in a row.",
            ),
            at,
        )
        .unwrap();
    let ci = book
        .record_pitch(
            &pitch(
                "tool",
                Route::Fix,
                "Fix flaky CI",
                "Retry the network test.",
            ),
            at,
        )
        .unwrap();
    assert_eq!(book.awaiting_count().unwrap(), 3);
    assert_eq!(book.awaiting(10).unwrap()[0].id, dark.id);

    let later = at + Duration::hours(2);
    let answered = book
        .record_verdict(
            dark.id,
            Verdict::No,
            Some("Cosmetic; I want new mechanics, not palettes"),
            Some("https://example.test/m/1"),
            later,
        )
        .unwrap()
        .unwrap();
    assert_eq!(answered.verdict().unwrap().verdict, Verdict::No);
    book.record_verdict(boss.id, Verdict::Maybe, None, None, later)
        .unwrap();
    book.record_verdict(
        boss.id,
        Verdict::Yes,
        Some("love it"),
        None,
        later + Duration::hours(1),
    )
    .unwrap();
    assert!(
        book.record_verdict(999, Verdict::Yes, None, None, later)
            .unwrap()
            .is_none()
    );
    assert_eq!(book.awaiting_count().unwrap(), 1);

    // The owner's reasons are searchable along with the pitch.
    let recalled = book.recall("mechanics", None, 10).unwrap();
    assert_eq!(recalled.len(), 1);
    assert_eq!(recalled[0].id, dark.id);
    assert_eq!(book.recall("boss", Some("tool"), 10).unwrap(), vec![]);
    // No query: the most recently answered first.
    let recent: Vec<i64> = book
        .recall("", None, 10)
        .unwrap()
        .iter()
        .map(|p| p.id)
        .collect();
    assert_eq!(recent, [boss.id, dark.id]);
    assert_eq!(book.recall("", Some("tool"), 10).unwrap(), vec![]);

    let since: Vec<i64> = book
        .answered_since(later + Duration::minutes(30))
        .unwrap()
        .iter()
        .map(|p| p.id)
        .collect();
    assert_eq!(since, [boss.id]);

    let records = book.track_records().unwrap();
    assert_eq!(records.len(), 2);
    let feature = book.track_record("game", Route::Feature).unwrap();
    assert_eq!((feature.yes, feature.maybe), (1, 1));
    assert_eq!(feature.standing.streak, 1);
    let fresh = book.track_record("tool", Route::Fix).unwrap();
    assert_eq!(fresh.standing.level, Level::ProposeOnly);
    let _ = ci;
}

#[test]
fn five_accepted_fixes_earn_a_level_and_a_revert_takes_it_back() {
    let book = TasteBook::open_in_memory().unwrap();
    let mut at = datetime!(2026-01-05 09:00 UTC);
    for n in 0..5 {
        let p = book
            .record_pitch(&pitch("tool", Route::Fix, &format!("Fix {n}"), "x"), at)
            .unwrap();
        at += Duration::minutes(1);
        book.record_verdict(p.id, Verdict::Yes, None, None, at)
            .unwrap();
    }
    let record = book.track_record("tool", Route::Fix).unwrap();
    assert_eq!(record.standing.level, Level::BuildThenAsk);
    // Another project's routes start over.
    assert_eq!(
        book.track_record("game", Route::Fix)
            .unwrap()
            .standing
            .level,
        Level::ProposeOnly
    );
    at += Duration::minutes(1);
    book.record_verdict(1, Verdict::Reverted, Some("broke login"), None, at)
        .unwrap();
    assert_eq!(
        book.track_record("tool", Route::Fix)
            .unwrap()
            .standing
            .level,
        Level::ProposeOnly
    );
}
