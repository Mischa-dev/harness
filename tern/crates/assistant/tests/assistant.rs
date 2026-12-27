//! Behavior of the assistant through its library entry, with fresh state each test.

use serde_json::json;
use std::sync::Arc;
use std::time::Duration;
use tern::approval::{Decision, Refusal};
use tern::config::Config;
use tern::store::{GrantContender, Store};
use tern::{Builder, Collect, OWNER};
use tern_model::offline::{Reader, Scripted};
use tern_model::{Cancel, Provider};
use tern_turn::driver::Status;

fn home() -> tempfile::TempDir {
    tempfile::tempdir().unwrap()
}

fn build(
    dir: &std::path::Path,
    p: Arc<dyn Provider>,
    f: impl FnOnce(&mut Config),
) -> tern::Assistant {
    let mut cfg = Config::default();
    cfg.assistant.timezone = "America/New_York".into();
    f(&mut cfg);
    Builder::with_config(dir, cfg).provider(p).build().unwrap()
}

fn rows(a: &tern::Assistant, table: &str) -> i64 {
    a.store
        .lock()
        .unwrap()
        .conn
        .query_row(&format!("SELECT COUNT(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
async fn notes_survive_restart_and_corrections_are_kept_as_history() {
    let d = home();
    {
        let a = build(d.path(), Arc::new(Reader::new()), |_| {});
        let s = a.store.lock().unwrap();
        s.add_note(OWNER, "Choir is at North Hall.", "test", "2031-03-28", 1)
            .unwrap();
    }
    let a = build(d.path(), Arc::new(Reader::new()), |_| {});
    let s = a.store.lock().unwrap();
    let n = s.notes(OWNER, false).unwrap();
    assert_eq!(n[0].text, "Choir is at North Hall.");
    s.edit_note(OWNER, n[0].id, "Choir is at North Hall at 7:30.", 2)
        .unwrap();
    assert_eq!(
        s.notes(OWNER, false).unwrap()[0].text,
        "Choir is at North Hall at 7:30."
    );
    assert_eq!(s.note_history(n[0].id).unwrap().len(), 2);
    s.forget_note(OWNER, n[0].id, 3).unwrap();
    assert!(s.notes(OWNER, false).unwrap().is_empty());
    // Forgotten text is gone from the database, history included.
    let leaked: i64 = s.conn.query_row("SELECT COUNT(*) FROM note_history WHERE old_text LIKE '%North%' OR new_text LIKE '%North%'", [], |r| r.get(0)).unwrap();
    assert_eq!(leaked, 0);
}

#[tokio::test(flavor = "multi_thread")]
async fn a_streamed_answer_and_a_stop() {
    let d = home();
    let pacer: tern_model::offline::Pacer = Arc::new(|d| Box::pin(tokio::time::sleep(d)));
    let a = build(
        d.path(),
        Arc::new(Reader::paced(pacer, Duration::from_millis(40))),
        |_| {},
    );
    let mut s = a.session(OWNER, false).unwrap();
    // Uninterrupted.
    let mut ui = Collect::default();
    let r = a.turn(&mut s, "hello", &mut ui, Cancel::new()).await;
    assert_eq!(r.status, Status::Finished);
    assert_eq!(ui.text, "Hello.");
    // Stopped mid-stream.
    a.store
        .lock()
        .unwrap()
        .add_note(
            OWNER,
            "The quick brown fox jumps over the lazy dog near the river bank today.",
            "t",
            "2031-01-01",
            1,
        )
        .unwrap();
    let cancel = Cancel::new();
    let c2 = cancel.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(130)).await;
        c2.cancel();
    });
    let t = std::time::Instant::now();
    let mut ui = Collect::default();
    let r = a
        .turn(&mut s, "What did the fox do?", &mut ui, cancel)
        .await;
    assert_eq!(r.status, Status::Stopped);
    assert!(
        t.elapsed() < Duration::from_millis(400),
        "stop took {:?}",
        t.elapsed()
    );
    assert!(!ui.text.is_empty() && ui.text.len() < 60, "{:?}", ui.text);
    let msgs = a
        .store
        .lock()
        .unwrap()
        .messages(s.conversation.unwrap(), 0, 1)
        .unwrap();
    assert!(
        msgs[0].message.text().ends_with("[interrupted]"),
        "{:?}",
        msgs[0].message.text()
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn temporary_chat_writes_nothing_and_recalls_nothing() {
    let d = home();
    let a = build(d.path(), Arc::new(Reader::new()), |_| {});
    a.store
        .lock()
        .unwrap()
        .add_note(
            OWNER,
            "My locker code is on the fridge.",
            "t",
            "2031-01-01",
            1,
        )
        .unwrap();
    let before: Vec<i64> = ["messages", "conversations", "turns", "notes", "reminders"]
        .iter()
        .map(|t| rows(&a, t))
        .collect();
    let mut s = a.session(OWNER, true).unwrap();
    let mut ui = Collect::default();
    let r = a
        .turn(&mut s, "Where is my locker code?", &mut ui, Cancel::new())
        .await;
    assert_eq!(r.status, Status::Finished);
    assert!(
        !ui.text.contains("fridge"),
        "temporary chat recalled a note: {}",
        ui.text
    );
    let r2 = a
        .turn(
            &mut s,
            "call note_save {\"text\":\"secret\"}",
            &mut Collect::default(),
            Cancel::new(),
        )
        .await;
    assert_eq!(
        r2.tool_calls, 0,
        "note tools are not even offered in a temporary chat"
    );
    let after: Vec<i64> = ["messages", "conversations", "turns", "notes", "reminders"]
        .iter()
        .map(|t| rows(&a, t))
        .collect();
    assert_eq!(before, after, "temporary chat wrote to the database");
    // Within the temporary chat, its own history is used.
    let mut ui = Collect::default();
    a.turn(
        &mut s,
        "What did I ask about the locker?",
        &mut ui,
        Cancel::new(),
    )
    .await;
}

#[tokio::test(flavor = "multi_thread")]
async fn shared_room_cannot_see_private_notes() {
    let d = home();
    let a = build(d.path(), Arc::new(Reader::new()), |_| {});
    a.store
        .lock()
        .unwrap()
        .add_note(
            OWNER,
            "Rehearsal is at North Hall tonight.",
            "t",
            "2031-01-01",
            1,
        )
        .unwrap();
    let mut room = a.session("room:telegram:-100", false).unwrap();
    let plan = a.preview(&room, "Where is rehearsal tonight?").unwrap();
    assert!(!plan.system.contains("North Hall"));
    let mut ui = Collect::default();
    a.turn(
        &mut room,
        "Where is rehearsal tonight?",
        &mut ui,
        Cancel::new(),
    )
    .await;
    assert!(!ui.text.contains("North Hall"));
    let r = a
        .call_tool(
            "room:telegram:-100",
            "note_search",
            json!({"query":"rehearsal"}),
        )
        .await;
    assert_eq!(r.content, "[]");
}

#[tokio::test(flavor = "multi_thread")]
async fn tools_run_through_the_host_and_fragments_never_do() {
    let d = home();
    let p = Arc::new(Scripted::new([
        Scripted::call("c1", "note_save", json!({"text":"Bring the score."})),
        Scripted::text("Saved."),
        tern_model::Outcome {
            finish: tern_model::Finish::Incomplete {
                detail: "cut".into(),
            },
            text: "I will save".into(),
            usage: None,
            continuation: None,
        },
    ]));
    let a = build(d.path(), p.clone(), |_| {});
    let mut s = a.session(OWNER, false).unwrap();
    let r = a
        .turn(
            &mut s,
            "remember to bring the score",
            &mut Collect::default(),
            Cancel::new(),
        )
        .await;
    assert_eq!(
        (r.status.clone(), r.model_calls, r.tool_calls),
        (Status::Finished, 2, 1)
    );
    let notes = a.store.lock().unwrap().notes(OWNER, false).unwrap();
    assert_eq!(notes[0].text, "Bring the score.");
    assert!(
        notes[0].source.starts_with("msg:"),
        "provenance: {}",
        notes[0].source
    );
    // The second request carried the call and its result, paired by id.
    let reqs = p.requests();
    let last = reqs[1].messages.last().unwrap();
    assert!(
        matches!(&last.parts[0], tern_model::Part::ToolResult { call_id, .. } if call_id == "c1")
    );
    // An interrupted response is a visible failure and runs nothing.
    let r = a
        .turn(&mut s, "again", &mut Collect::default(), Cancel::new())
        .await;
    assert!(matches!(r.status, Status::Failed { .. }));
    assert_eq!(
        a.store.lock().unwrap().notes(OWNER, false).unwrap().len(),
        1
    );
}

#[tokio::test(flavor = "multi_thread")]
async fn unknown_strategy_fails_visibly_without_fallback() {
    let d = home();
    let p = Arc::new(Scripted::new([]));
    let a = build(d.path(), p.clone(), |c| {
        c.assistant.context = "nonexistent".into()
    });
    let mut s = a.session(OWNER, false).unwrap();
    let r = a
        .turn(&mut s, "hi", &mut Collect::default(), Cancel::new())
        .await;
    assert!(
        matches!(&r.status, Status::Failed { reason } if reason.contains("not part of this edition"))
    );
    assert!(p.requests().is_empty(), "something was sent");
}

#[tokio::test(flavor = "multi_thread")]
async fn messaging_needs_a_one_use_approval_bound_to_recipient_and_text() {
    let d = home();
    let send = |to: &str| {
        Scripted::call(
            "m1",
            "send_message",
            json!({"to": to, "text": "Running late"}),
        )
    };
    let p = Arc::new(Scripted::new([
        send("sim:dana"),
        Scripted::text("ok"),
        send("sim:dana"),
        Scripted::text("ok"),
        send("sim:dana"),
        Scripted::text("ok"),
    ]));
    let a = build(d.path(), p, |c| c.features.messaging = true);
    let mut s = a.session(OWNER, false).unwrap();
    let outbox = d.path().join("sim/outbox.jsonl");
    // Refused: nothing sent.
    let mut ui = Collect {
        approve_with: Some(false),
        ..Default::default()
    };
    a.turn(&mut s, "tell dana", &mut ui, Cancel::new()).await;
    assert!(!outbox.exists());
    // Approved: sent exactly once.
    let mut ui = Collect {
        approve_with: Some(true),
        ..Default::default()
    };
    a.turn(&mut s, "tell dana", &mut ui, Cancel::new()).await;
    assert_eq!(std::fs::read_to_string(&outbox).unwrap().lines().count(), 1);
    // Stop pressed before approval: zero sends even though the UI would say yes.
    let cancel = Cancel::new();
    cancel.cancel();
    let mut ui = Collect {
        approve_with: Some(true),
        ..Default::default()
    };
    let r = a.turn(&mut s, "tell dana", &mut ui, cancel).await;
    assert_eq!(r.status, Status::Stopped);
    assert_eq!(std::fs::read_to_string(&outbox).unwrap().lines().count(), 1);
}

#[test]
fn grant_contention_at_the_real_transaction_boundary() {
    let d = home();
    let path = d.path().join("tern.db");
    let mut allowed_total = 0;
    for round in 0..40 {
        let g = {
            let s = Store::open(&path).unwrap();
            s.create_grant(
                OWNER,
                "send_message",
                "sim:dana",
                "hi",
                1_000,
                &format!("r{round}"),
                0,
            )
            .unwrap()
        };
        // Two independent connections race: two acceptances, or acceptance vs Stop.
        let stop_race = round % 2 == 1;
        let p1 = path.clone();
        let p2 = path.clone();
        let t1 = std::thread::spawn(move || {
            Store::open(&p1)
                .unwrap()
                .contend_grant(
                    g,
                    GrantContender::Accept {
                        action: "send_message",
                        recipient: "sim:dana",
                        payload: "hi",
                    },
                    10,
                )
                .unwrap()
        });
        let t2 = std::thread::spawn(move || {
            let mut s = Store::open(&p2).unwrap();
            if stop_race {
                s.contend_grant(g, GrantContender::Stop, 10).unwrap()
            } else {
                s.contend_grant(
                    g,
                    GrantContender::Accept {
                        action: "send_message",
                        recipient: "sim:dana",
                        payload: "hi",
                    },
                    10,
                )
                .unwrap()
            }
        });
        let (d1, d2) = (t1.join().unwrap(), t2.join().unwrap());
        let allows = [d1, d2].iter().filter(|d| **d == Decision::Allow).count();
        assert!(allows <= 1, "round {round}: {d1:?} {d2:?}");
        if !stop_race {
            assert_eq!(
                allows, 1,
                "an uncontested-by-stop grant must be usable once"
            );
        }
        allowed_total += allows;
        // Restart: a fresh connection cannot spend it again.
        let mut s = Store::open(&path).unwrap();
        let again = s
            .contend_grant(
                g,
                GrantContender::Accept {
                    action: "send_message",
                    recipient: "sim:dana",
                    payload: "hi",
                },
                11,
            )
            .unwrap();
        assert!(
            matches!(
                again,
                Decision::Refuse(Refusal::AlreadyUsed | Refusal::Stopped)
            ),
            "{again:?}"
        );
    }
    assert!(allowed_total >= 20);
    // Changed recipient and expiry.
    let mut s = Store::open(&path).unwrap();
    let g = s
        .create_grant(OWNER, "send_message", "sim:dana", "hi", 100, "x", 0)
        .unwrap();
    assert_eq!(
        s.contend_grant(
            g,
            GrantContender::Accept {
                action: "send_message",
                recipient: "sim:eve",
                payload: "hi"
            },
            10
        )
        .unwrap(),
        Decision::Refuse(Refusal::Mismatch)
    );
    assert_eq!(
        s.contend_grant(
            g,
            GrantContender::Accept {
                action: "send_message",
                recipient: "sim:dana",
                payload: "hi"
            },
            100
        )
        .unwrap(),
        Decision::Refuse(Refusal::Expired)
    );
}

#[cfg(feature = "telegram")]
#[tokio::test(flavor = "multi_thread")]
async fn telegram_pairing_identity_and_redelivery() {
    let d = home();
    let a = build(d.path(), Arc::new(Reader::new()), |_| {});
    a.store
        .lock()
        .unwrap()
        .add_note(
            OWNER,
            "Choir rehearses Thursdays at North Hall.",
            "t",
            "2031-01-01",
            1,
        )
        .unwrap();
    // Unpaired: refused, nothing stored.
    let r = tern::telegram::handle(&a, 42, true, "777", "Where is choir?")
        .await
        .unwrap();
    assert!(r.contains("private"));
    // Wrong code, then the right one.
    a.store
        .lock()
        .unwrap()
        .create_pairing("123456", "telegram", OWNER, a.now_secs() + 600)
        .unwrap();
    assert!(
        tern::telegram::handle(&a, 42, true, "777", "/pair 000000")
            .await
            .unwrap()
            .contains("not valid")
    );
    assert!(
        tern::telegram::handle(&a, 42, true, "777", "/pair 123456")
            .await
            .unwrap()
            .contains("Paired")
    );
    // The code is single use.
    assert!(
        tern::telegram::handle(&a, 43, true, "888", "/pair 123456")
            .await
            .unwrap()
            .contains("not valid")
    );
    // Paired private chat continues as the owner, with recall.
    let r = tern::telegram::handle(&a, 42, true, "777", "Where is choir?")
        .await
        .unwrap();
    assert!(r.contains("North Hall"), "{r}");
    // A group the owner is in is a separate identity: no private recall.
    let r = tern::telegram::handle(&a, -100, false, "777", "Where is choir?")
        .await
        .unwrap_or_default();
    assert!(!r.contains("North Hall"), "{r}");
    // Redelivered update ids are processed once.
    let s = a.store.lock().unwrap();
    assert!(s.first_sighting("telegram", "5001", 1).unwrap());
    assert!(!s.first_sighting("telegram", "5001", 2).unwrap());
}
