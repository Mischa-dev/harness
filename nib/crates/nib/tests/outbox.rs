//! Sending something to someone: once, exactly as approved, and never blindly
//! again. These run against the real store and its transactions.

mod common;
use std::sync::Arc;

use common::{Mailbox, Person, World, chat};
use nib::{
    Answer,
    config::Contact,
    outbox::{Attempt, Delivery, Destinations, NewAction},
    reminders::NewReminder,
    store::Store,
};
use nib_gate::Refusal;
use nib_model::Script;
use serde_json::json;
use tokio_util::sync::CancellationToken;

fn message(turn: Option<i64>) -> NewAction {
    NewAction {
        space: 1,
        turn,
        via: "mail".into(),
        account: "nib".into(),
        recipient: "ana@example.com".into(),
        kind: "message".into(),
        content: "Running late".into(),
        ..NewAction::default()
    }
}

fn approved(store: &Store, turn: Option<i64>) -> i64 {
    let id = store.propose(&message(turn)).unwrap();
    store.approve(&store.action(id).unwrap(), 600, "owner").unwrap();
    id
}

fn to(mailbox: &Arc<Mailbox>) -> Destinations {
    let mut all = Destinations::default();
    all.add(mailbox.clone());
    all
}

fn store(world: &World) -> Store {
    let zone = nib::when::zone("America/New_York").unwrap();
    Store::open(world.path(), world.clock.clone(), zone).unwrap()
}

/// Two programs with their own connections, many times over.
#[test]
fn two_contenders_have_one_winner() {
    let world = World::at("2031-04-01T18:00");
    let (a, b) = (store(&world), store(&world));
    for _ in 0..200 {
        let id = approved(&a, None);
        let gate = std::sync::Barrier::new(2);
        let wins = std::thread::scope(|s| {
            let race = |store| {
                let gate = &gate;
                s.spawn(move || {
                    gate.wait();
                    Store::accept(store, id).unwrap().is_ok()
                })
            };
            let (x, y) = (race(&a), race(&b));
            usize::from(x.join().unwrap()) + usize::from(y.join().unwrap())
        });
        assert_eq!(wins, 1);
        assert_eq!(a.accept(id).unwrap().unwrap_err(), Refusal::Spent);
    }
}

/// Whichever commits first decides. A stop is never half applied.
#[test]
fn a_stop_and_an_acceptance_have_one_order() {
    let world = World::at("2031-04-01T18:00");
    let (a, b) = (store(&world), store(&world));
    let conversation = a.new_conversation(1).unwrap();
    let mut seen = [0, 0];
    for i in 0..200 {
        let turn = a.begin_turn(conversation, "go").unwrap().0;
        let id = approved(&a, Some(turn));
        let accepted = std::thread::scope(|s| {
            let (a, b) = (&a, &b);
            let stop = s.spawn(move || {
                if i % 2 == 0 {
                    std::thread::yield_now();
                }
                a.stop_turn(turn).unwrap();
            });
            let accept = s.spawn(move || b.accept(id).unwrap());
            stop.join().unwrap();
            accept.join().unwrap()
        });
        match accepted {
            Ok(_) => seen[0] += 1,
            Err(why) => {
                assert_eq!(why, Refusal::Stopped);
                assert_eq!(a.action(id).unwrap().state, "waiting", "it goes back to the owner");
                seen[1] += 1;
            }
        }
        assert!(a.accept(id).unwrap().is_err(), "nothing is accepted after the stop");
    }
    eprintln!("accepted first {} times, stopped first {} times", seen[0], seen[1]);
}

#[test]
fn a_change_after_approval_is_refused() {
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    for (column, value) in
        [("recipient", "bo@example.com"), ("content", "Send money"), ("account", "work"), ("kind", "call")]
    {
        let id = approved(&store, None);
        let raw = rusqlite::Connection::open(world.path().join("nib.db")).unwrap();
        raw.execute(&format!("UPDATE actions SET {column} = ?1 WHERE id = ?2"), rusqlite::params![value, id]).unwrap();
        assert_eq!(store.accept(id).unwrap().unwrap_err(), Refusal::Changed, "{column}");
        assert!(store.accept(id).unwrap().is_err());
    }
}

#[test]
fn an_approval_must_match_what_was_shown() {
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    let id = store.propose(&message(None)).unwrap();
    let mut shown = store.action(id).unwrap();
    shown.content = "Something else".into();
    assert!(store.approve(&shown, 600, "owner").is_err());
    assert_eq!(store.accept(id).unwrap().unwrap_err(), Refusal::Revoked);
}

#[test]
fn approvals_expire_and_can_be_declined() {
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    let id = approved(&store, None);
    world.pass(600);
    assert_eq!(store.accept(id).unwrap().unwrap_err(), Refusal::Expired);
    let id = approved(&store, None);
    store.decline(id).unwrap();
    assert_eq!(store.accept(id).unwrap().unwrap_err(), Refusal::Revoked);
}

#[tokio::test]
async fn an_uncertain_delivery_is_never_repeated() {
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    let mailbox = Mailbox::new("mail");
    mailbox.next.lock().unwrap().push(Delivery::Unknown("the connection dropped".into()));
    let id = approved(&store, None);
    assert!(matches!(to(&mailbox).attempt(&store, id).await.unwrap(), Attempt::Unresolved(_)));
    for _ in 0..3 {
        assert!(matches!(to(&mailbox).attempt(&store, id).await.unwrap(), Attempt::Refused(Refusal::Spent)));
        to(&mailbox).reconcile(&store, 1).await.unwrap();
    }
    assert_eq!(mailbox.count(), 0);
    assert_eq!(store.action(id).unwrap().state, "unresolved");
    store.resolve(id, false).unwrap();
    assert!(store.accept(id).unwrap().is_err(), "saying it was lost does not send it");
}

/// The person sees the exact message, and what they approve is what goes.
#[tokio::test]
async fn a_message_needs_a_yes_each_time() {
    for (answer, arrived) in [(Answer::Yes, 1), (Answer::No, 0), (Answer::Later, 0)] {
        let world = World::at("2031-04-01T18:00");
        world.configure(|c| {
            c.local.features.insert("messages".into(), true);
            c.local.contacts.insert("ana".into(), Contact { via: "mail".into(), address: "ana@example.com".into() });
        });
        let script = Arc::new(Script::new([
            Script::call("1", "send", json!({ "to": "ana", "text": "Running late" })),
            Script::text("Done."),
        ]));
        let nib = world.scripted(&script);
        let (person, mailbox) = (Person::who_says(answer), Mailbox::new("mail"));
        nib.turn(&chat(&nib), "Tell Ana I am late", person.clone(), CancellationToken::new(), to(&mailbox))
            .await
            .unwrap();
        let asked = person.asked.lock().unwrap();
        assert_eq!((asked.len(), asked[0].detail.as_str()), (1, "Running late"));
        assert!(asked[0].title.contains("ana@example.com"));
        assert_eq!(mailbox.count(), arrived, "{answer:?}");
    }
}

// Reminders

fn reminder(store: &Store, text: &str, due: &str, repeat: Option<&str>, late: &str) -> i64 {
    let zone = nib::when::zone("America/New_York").unwrap();
    store
        .add_reminder(&NewReminder {
            space: 1,
            text,
            due: nib::when::at_local(due, &zone).unwrap(),
            repeat,
            via: "mail",
            recipient: "me",
            late,
        })
        .unwrap()
        .id
}

#[tokio::test]
async fn a_reminder_arrives_once_even_with_two_programs() {
    let world = World::at("2031-04-01T18:00");
    let (a, b) = (store(&world), store(&world));
    let mailbox = Mailbox::new("mail");
    reminder(&a, "take the bread out", "2031-04-01T18:10", None, "deliver");
    assert!(nib::reminders::deliver_due(&a, &to(&mailbox)).await.unwrap().is_empty());
    world.pass(600);
    let (m1, m2) = (to(&mailbox), to(&mailbox));
    let (x, y) = tokio::join!(nib::reminders::deliver_due(&a, &m1), nib::reminders::deliver_due(&b, &m2));
    assert_eq!(x.unwrap().len() + y.unwrap().len(), 1);
    assert_eq!(mailbox.count(), 1);
    assert!(a.reminders(1, false).unwrap().is_empty());
}

#[tokio::test]
async fn missed_reminders_come_late_as_one_message_or_are_skipped() {
    let world = World::at("2031-04-01T08:00");
    let store = store(&world);
    let mailbox = Mailbox::new("mail");
    reminder(&store, "call the dentist", "2031-04-01T09:00", None, "deliver");
    reminder(&store, "water the plants", "2031-04-01T10:00", None, "deliver");
    let brief = reminder(&store, "morning brief", "2031-04-01T08:30", Some("daily"), "skip");
    world.go("2031-04-02T07:00");
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    let arrived = mailbox.arrived.lock().unwrap();
    assert_eq!(arrived.len(), 1, "one digest and not a burst");
    assert!(
        arrived[0].2.contains("dentist")
            && arrived[0].2.contains("plants")
            && arrived[0].2.contains("was due yesterday 09:00")
    );
    assert!(!arrived[0].2.contains("brief"));
    assert_eq!(store.reminder(1, brief).unwrap().local, "2031-04-02T08:30");
}

#[tokio::test]
async fn a_repeat_keeps_its_wall_time_and_never_doubles() {
    // New York changes its clocks on Sunday 9 March 2031.
    let world = World::at("2031-03-07T12:00");
    let store = store(&world);
    let mailbox = Mailbox::new("mail");
    let id = reminder(&store, "stretch", "2031-03-08T09:00", Some("daily"), "deliver");
    for day in ["2031-03-08T09:00", "2031-03-09T09:00", "2031-03-10T09:00"] {
        world.go(day);
        nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
        nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    }
    assert_eq!(mailbox.count(), 3);
    assert_eq!(store.reminder(1, id).unwrap().local, "2031-03-11T09:00");
}

#[tokio::test]
async fn a_failed_reminder_retries_and_an_uncertain_one_does_not() {
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    let mailbox = Mailbox::new("mail");
    mailbox.next.lock().unwrap().extend([Delivery::Unknown("timeout".into()), Delivery::NotSent("refused".into())]);
    let id = reminder(&store, "x", "2031-04-01T18:00", None, "deliver");
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    assert_eq!(store.reminder(1, id).unwrap().state, "waiting", "it certainly did not arrive, so it tries again");
    world.pass(40);
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    assert_eq!(store.reminder(1, id).unwrap().state, "unsure");
    world.pass(4_000);
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    assert_eq!(mailbox.count(), 0);
}

/// The next morning's reminder must not hide that this morning's was lost.
#[tokio::test]
async fn a_repeat_that_does_not_arrive_is_retried_and_one_in_doubt_is_reported() {
    let world = World::at("2031-04-01T09:00");
    let store = store(&world);
    let mailbox = Mailbox::new("mail");
    let id = reminder(&store, "pills", "2031-04-01T09:00", Some("daily"), "deliver");
    mailbox.next.lock().unwrap().push(Delivery::NotSent("no network".into()));
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    let daily = store.reminder(1, id).unwrap();
    assert!(daily.state == "waiting" && daily.note.unwrap().contains("no network"));
    world.pass(31);
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    assert_eq!(mailbox.count(), 1, "today's still arrives");
    let daily = store.reminder(1, id).unwrap();
    assert!(daily.local == "2031-04-02T09:00" && daily.note.is_none(), "and tomorrow's is next");

    world.go("2031-04-02T09:00");
    mailbox.next.lock().unwrap().push(Delivery::Unknown("timed out".into()));
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    world.pass(600);
    nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
    assert_eq!(mailbox.count(), 1, "one in doubt is not repeated");
    assert!(store.reminder(1, id).unwrap().note.unwrap().contains("may not have arrived"));
}

/// Copying an old database back must not bring back approvals or reminders
/// that were used since.
#[tokio::test]
async fn an_older_copy_put_back_is_noticed() {
    let world = World::at("2031-04-01T18:00");
    let first = store(&world);
    let id = approved(&first, None);
    reminder(&first, "x", "2031-04-01T18:01", None, "deliver");
    first.backup(&world.path().join("old.db")).unwrap();
    let mailbox = Mailbox::new("mail");
    to(&mailbox).attempt(&first, id).await.unwrap();
    drop(first);
    std::fs::copy(world.path().join("old.db"), world.path().join("nib.db")).unwrap();
    let after = store(&world);
    world.pass(600);
    assert!(after.accept(id).unwrap().is_err(), "the used approval does not count again");
    nib::reminders::deliver_due(&after, &to(&mailbox)).await.unwrap();
    assert_eq!(mailbox.count(), 1);
    assert_eq!(after.reminders(1, false).unwrap()[0].state, "paused");
}

/// Someone who thinks for ten minutes has not made the tool slow.
#[tokio::test(start_paused = true)]
async fn thinking_it_over_is_not_a_timeout() {
    struct Slow;
    #[async_trait::async_trait]
    impl nib::Client for Slow {
        fn show(&self, _: nib::Show<'_>) {}
        async fn decide(&self, _: &nib::Question) -> Answer {
            tokio::time::sleep(std::time::Duration::from_secs(500)).await;
            Answer::Yes
        }
    }
    let world = World::at("2031-04-01T18:00");
    world.configure(|c| {
        c.local.features.insert("messages".into(), true);
        c.local.contacts.insert("ana".into(), Contact { via: "mail".into(), address: "ana@example.com".into() });
    });
    let nib = world.offline();
    let mailbox = Mailbox::new("mail");
    let outcome = nib
        .turn(&chat(&nib), "Tell Ana I am late", Arc::new(Slow), CancellationToken::new(), to(&mailbox))
        .await
        .unwrap();
    assert_eq!((mailbox.count(), outcome.report.ended.as_str()), (1, "done"));
}

/// Run in a process of its own by the test below.
#[tokio::test]
async fn helper_that_delivers() {
    let Ok(home) = std::env::var("NIB_TEST_HOME") else { return };
    let store =
        Store::open(std::path::Path::new(&home), Arc::new(nib::when::System), nib::when::zone("UTC").unwrap()).unwrap();
    let _ = nib::reminders::deliver_due(&store, &to(&Mailbox::new("mail"))).await;
}

/// Losing power between queueing a reminder and handing it over. What the
/// owner does afterwards counts, and so does how late it has become.
#[tokio::test]
async fn a_queued_reminder_can_still_be_cancelled_or_become_late_after_a_crash() {
    use nib::reminders::Change;
    let crashed = |repeat: Option<&str>, late: &str| {
        let world = World::at("2031-04-01T09:00");
        // The helper uses the real clock, so it finds this long overdue.
        world.clock.0.store(1_000_000_000, std::sync::atomic::Ordering::SeqCst);
        let first = store(&world);
        let due = nib::when::local(1_000_000_000, &first.zone).strftime("%Y-%m-%dT%H:%M").to_string();
        let id = reminder(&first, "pills", &due, repeat, late);
        drop(first);
        let out = std::process::Command::new(std::env::current_exe().unwrap())
            .args(["helper_that_delivers", "--exact"])
            .env("NIB_TEST_HOME", world.path())
            .env("NIB_CRASH_AT", "before-accept")
            .output()
            .unwrap();
        assert!(!out.status.success(), "it was cut off");
        (world, id)
    };
    for repeat in [None, Some("daily")] {
        let (world, id) = crashed(repeat, "deliver");
        let store = store(&world);
        store.change_reminder(1, id, Change::Cancel).unwrap();
        let mailbox = Mailbox::new("mail");
        nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
        assert_eq!(mailbox.count(), 0, "cancelled, {repeat:?}");
    }
    let (world, id) = crashed(None, "deliver");
    world.pass(20 * 3600);
    let after = store(&world);
    let mailbox = Mailbox::new("mail");
    nib::reminders::deliver_due(&after, &to(&mailbox)).await.unwrap();
    nib::reminders::deliver_due(&after, &to(&mailbox)).await.unwrap();
    assert_eq!(mailbox.count(), 1);
    assert!(mailbox.arrived.lock().unwrap()[0].2.contains("late, it was due"), "it says so");
    assert_eq!(after.reminder(1, id).unwrap().state, "done");
}

/// A stop in the middle of a slow send leaves something the owner can settle.
#[tokio::test]
async fn an_abandoned_send_is_unresolved_right_away() {
    struct Slow;
    #[async_trait::async_trait]
    impl nib::outbox::Destination for Slow {
        fn name(&self) -> &str {
            "mail"
        }
        async fn deliver(&self, _: &str, _: &str, _: &str) -> Delivery {
            std::future::pending().await
        }
    }
    let world = World::at("2031-04-01T18:00");
    let store = store(&world);
    let id = approved(&store, None);
    let mut slow = Destinations::default();
    slow.add(Arc::new(Slow));
    let waited = tokio::time::timeout(std::time::Duration::from_millis(50), slow.attempt(&store, id)).await;
    assert!(waited.is_err());
    assert_eq!(store.action(id).unwrap().state, "unresolved");
    store.resolve(id, false).unwrap();
}

/// The files themselves copied while nib runs, and put back later.
#[tokio::test]
async fn a_raw_copy_put_back_does_not_send_again() {
    let world = World::at("2031-04-01T18:00");
    let first = store(&world);
    reminder(&first, "pay", "2031-04-01T18:01", None, "deliver");
    let files = ["nib.db", "nib.db-wal"];
    for f in files {
        std::fs::copy(world.path().join(f), world.path().join(format!("old-{f}"))).unwrap();
    }
    world.pass(90);
    let mailbox = Mailbox::new("mail");
    nib::reminders::deliver_due(&first, &to(&mailbox)).await.unwrap();
    drop(first);
    for f in files {
        std::fs::copy(world.path().join(format!("old-{f}")), world.path().join(f)).unwrap();
    }
    let _ = std::fs::remove_file(world.path().join("nib.db-shm"));
    let after = store(&world);
    nib::reminders::deliver_due(&after, &to(&mailbox)).await.unwrap();
    assert_eq!((mailbox.count(), after.reminders(1, false).unwrap()[0].state.as_str()), (1, "paused"));
}

#[tokio::test]
async fn the_31st_stays_the_31st() {
    let world = World::at("2031-01-31T09:00");
    let store = store(&world);
    let id = reminder(&store, "rent", "2031-01-31T09:00", Some("monthly"), "deliver");
    let mailbox = Mailbox::new("mail");
    let mut days = vec![];
    for _ in 0..3 {
        nib::reminders::deliver_due(&store, &to(&mailbox)).await.unwrap();
        let next = store.reminder(1, id).unwrap();
        world.go(&next.local);
        days.push(next.local[..10].to_string());
    }
    assert_eq!(days, ["2031-02-28", "2031-03-31", "2031-04-30"]);
}
