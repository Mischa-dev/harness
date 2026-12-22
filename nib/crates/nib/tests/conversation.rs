//! What a person relies on in conversation, through the real assistant.

mod common;
use std::{sync::Arc, time::Duration};

use common::{Person, World, chat, say};
use nib::{Answer, Chat, Edition, outbox::Destinations};
use nib_model::{End, Event, Message, Script, Stop};
use serde_json::json;
use tokio_util::sync::CancellationToken;

/// Every byte the store has on disk.
fn everything(world: &World) -> String {
    let mut all = String::new();
    for name in ["nib.db", "nib.db-wal"] {
        all += &String::from_utf8_lossy(&std::fs::read(world.path().join(name)).unwrap_or_default());
    }
    all
}

#[tokio::test]
async fn a_conversation_survives_a_restart() {
    let world = World::at("2031-04-01T12:00");
    let script = Arc::new(Script::new([Script::text("Nice to meet you, Ana.")]));
    let first = world.scripted(&script);
    let c = chat(&first);
    say(&first, &c, "My name is Ana.").await;
    drop(first);

    let script = Arc::new(Script::new([Script::text("Ana.")]));
    let second = world.scripted(&script);
    let id = second.store.conversations(1, 1).unwrap()[0].id;
    say(&second, &Chat::private(1, id), "What is my name?").await;
    let sent = &script.requests()[0].messages;
    assert_eq!(
        sent.iter().map(Message::text).collect::<Vec<_>>(),
        [
            "My name is Ana.",
            "Nice to meet you, Ana.",
            "[Tuesday 2031-04-01, 12:00, America/New_York]\nWhat is my name?"
        ]
    );
}

#[tokio::test]
async fn an_exception_wins_for_its_day_only() {
    let world = World::at("2031-03-28T18:00");
    let nib = world.offline();
    say(&nib, &chat(&nib), "Remember that choir rehearses Thursdays at North Hall at seven.").await;
    world.go("2031-04-01T18:00");
    say(&nib, &chat(&nib), "For April 3 only, we're rehearsing at the Library instead. Same time.").await;
    world.go("2031-04-03T17:05");
    let tonight = say(&nib, &chat(&nib), "Where am I going tonight?").await;
    assert!(tonight.text.contains("Library") && tonight.text.contains("(n2, 2031-04-01)"), "{}", tonight.text);
    assert_eq!(tonight.report.used, ["n1", "n2"]);
    let later = say(&nib, &chat(&nib), "Where is rehearsal on April 10?").await;
    assert!(later.text.contains("North Hall") && !later.text.contains("Library"), "{}", later.text);
}

#[tokio::test]
async fn a_correction_replaces_and_a_doubt_saves_nothing() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    let c = chat(&nib);
    say(&nib, &c, "Remember that choir rehearses Thursdays at North Hall at seven.").await;
    say(&nib, &c, "I might be thinking about moving choir rehearsal to Fridays").await;
    assert_eq!(nib.store.notes(1, true).unwrap().len(), 1);
    say(&nib, &c, "Choir rehearsals moved to the Library permanently.").await;
    let current = nib.store.notes(1, false).unwrap();
    assert_eq!(current.len(), 1);
    assert!(current[0].text.contains("Library"));
    assert_eq!(nib.store.notes(1, true).unwrap()[0].replaced_by, Some(current[0].id));
}

#[tokio::test]
async fn a_temporary_chat_leaves_nothing_and_uses_nothing() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    nib.store.add_note(1, "The spare key is under the blue pot", None, None, None).unwrap();
    let before = everything(&world).len();
    let script = Arc::new(Script::new([Script::text("Noted for now."), Script::text("Marmalade.")]));
    let nib = world.scripted(&script);
    let c = Chat::temporary(1);
    say(&nib, &c, "My password hint is zanzibar-marmalade").await;
    say(&nib, &c, "What was it?").await;
    let requests = script.requests();
    assert_eq!(requests[1].messages.len(), 3, "it still remembers within itself");
    for request in &requests {
        assert!(!format!("{request:?}").contains("blue pot"));
        assert!(request.tools.is_empty());
    }
    assert!(!everything(&world).contains("zanzibar"));
    assert!(everything(&world).len() >= before);
    assert_eq!(nib.store.conversations(1, 10).unwrap().len(), 0);
}

#[tokio::test]
async fn forgetting_removes_the_text_from_disk_and_from_later_requests() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    let c = chat(&nib);
    say(&nib, &c, "Remember that Dana is allergic to pistachiozz").await;
    let gone = nib.store.forget(1, "n1").unwrap();
    let message = gone.transcript.expect("it says the transcript still has it");
    assert!(everything(&world).contains("pistachiozz"), "the transcript still has it, as reported");
    // Not used again even in the same conversation.
    drop(nib);
    let script = Arc::new(Script::new([Script::text("I do not know.")]));
    let nib = world.scripted(&script);
    say(&nib, &c, "What is Dana allergic to?").await;
    assert!(!format!("{:?}", script.requests()).contains("pistachiozz"));
    assert!(nib.store.search(1, "pistachiozz", None, 10).unwrap().is_empty());

    nib.store.forget(1, &format!("m{message}")).unwrap();
    assert!(!everything(&world).contains("pistachiozz"), "the title, the answer and the tool arguments went too");
    nib.store.backup(&world.path().join("copy.db")).unwrap();
    drop(nib);
    let copy = String::from_utf8_lossy(&std::fs::read(world.path().join("copy.db")).unwrap()).into_owned();
    assert!(!copy.contains("pistachiozz"));
}

fn c_id(c: &Chat) -> i64 {
    match c.history {
        nib::History::Saved(id) => id,
        nib::History::Temporary(_) => panic!("not saved"),
    }
}

#[tokio::test]
async fn stopping_keeps_what_arrived_and_starts_nothing_new() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    let c = chat(&nib);
    let (person, stop) = (Person::who_says(Answer::Yes), CancellationToken::new());
    let cancel = stop.clone();
    let watch = person.clone();
    tokio::spawn(async move {
        while watch.shown.lock().unwrap().len() < 4 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        cancel.cancel();
    });
    let outcome = nib.turn(&c, "count to 400", person, stop, Destinations::default()).await.unwrap();
    assert_eq!(outcome.report.ended, "stopped");
    assert!(outcome.text.starts_with("1 2"), "{:?}", outcome.text);
    let kept = nib.store.transcript(c_id(&c), 10).unwrap();
    assert_eq!((kept[1].state.as_str(), kept[1].text.as_str()), ("interrupted", outcome.text.as_str()));
}

#[tokio::test]
async fn a_cut_off_response_is_never_presented_as_finished_and_runs_nothing() {
    let world = World::at("2031-04-01T18:00");
    // Text, then the connection ends. A half-written tool call would be lost
    // with it, because calls arrive only with a finished response.
    let script = Arc::new(Script::new([vec![Event::Text("The answer is".into())]]));
    let nib = world.scripted(&script);
    let c = chat(&nib);
    let outcome = say(&nib, &c, "What is the answer?").await;
    assert_eq!(outcome.report.ended, "incomplete");
    assert_eq!(nib.store.transcript(c_id(&c), 10).unwrap()[1].state, "interrupted");
    assert_eq!(script.requests().len(), 1, "and it was not silently retried");
}

#[tokio::test]
async fn malformed_and_unknown_calls_are_rejected_and_explained() {
    let world = World::at("2031-04-01T18:00");
    let bad = End {
        malformed: vec![nib_model::MalformedCall {
            id: "1".into(),
            name: "remember".into(),
            raw: "{\"text\": \"x".into(),
        }],
        ..End::new(Stop::Tools)
    };
    let script = Arc::new(Script::new([
        vec![Event::End(bad)],
        Script::call("2", "launch_missiles", json!({})),
        Script::call("3", "remember", json!({ "text": 7 })),
        Script::text("Sorry."),
    ]));
    let nib = world.scripted(&script);
    let outcome = say(&nib, &chat(&nib), "Remember x").await;
    assert_eq!(outcome.report.ended, "done");
    assert!(nib.store.notes(1, true).unwrap().is_empty());
    assert!(outcome.report.calls.iter().all(|c| c.state == "rejected"), "{:?}", outcome.report.calls);
}

#[tokio::test]
async fn a_denied_tool_is_absent_and_cannot_be_called_anyway() {
    let world = World::at("2031-04-01T18:00");
    world.configure(|c| {
        c.local.tools.insert(
            "remember".into(),
            nib::config::ToolAccess { direct: Some(nib::config::Setting::Off), script: None },
        );
    });
    let script =
        Arc::new(Script::new([Script::call("1", "remember", json!({ "text": "x" })), Script::text("I cannot.")]));
    let nib = world.scripted(&script);
    say(&nib, &chat(&nib), "Remember x").await;
    assert!(!script.requests()[0].tools.iter().any(|t| t.name == "remember"));
    assert!(nib.store.notes(1, true).unwrap().is_empty());
}

#[tokio::test]
async fn an_ask_tool_waits_for_the_person() {
    let world = World::at("2031-04-01T18:00");
    world.configure(|c| {
        c.local.tools.insert(
            "remember".into(),
            nib::config::ToolAccess { direct: Some(nib::config::Setting::Ask), script: None },
        );
    });
    for (answer, notes) in [(Answer::No, 0), (Answer::Later, 0), (Answer::Yes, 1)] {
        let nib = world.offline();
        let person = Person::who_says(answer);
        nib.turn(
            &chat(&nib),
            "Remember that I like tea",
            person.clone(),
            CancellationToken::new(),
            Destinations::default(),
        )
        .await
        .unwrap();
        assert_eq!(person.asked.lock().unwrap().len(), 1);
        assert_eq!(nib.store.notes(1, false).unwrap().len(), notes, "{answer:?}");
    }
}

#[tokio::test]
async fn spaces_do_not_see_each_other() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    say(&nib, &chat(&nib), "Remember that Ana's surprise party is on Friday").await;
    let choir = nib.store.make_space("choir", true).unwrap();
    let script =
        Arc::new(Script::new([Script::call("1", "recall", json!({ "words": "party" })), Script::text("Nothing.")]));
    let nib = world.scripted(&script);
    let room = Chat { shared: true, ..Chat::private(choir, nib.store.new_conversation(choir).unwrap()) };
    say(&nib, &room, "What about a party?").await;
    assert!(!format!("{:?}", script.requests()).contains("surprise"));
    assert!(nib.store.note(choir, 1).is_err());
    assert!(nib.store.search(choir, "party", None, 10).unwrap().iter().all(|p| !p.text.contains("surprise")));
}

#[tokio::test]
async fn a_missing_strategy_is_an_error_and_not_a_quiet_replacement() {
    let world = World::at("2031-04-01T18:00");
    world.configure(|c| c.local.context = Some("fancy".into()));
    let script = Arc::new(Script::new([Script::text("hi")]));
    let nib = world.scripted(&script);
    let error = nib
        .turn(&chat(&nib), "hello", Arc::new(nib::Quiet), CancellationToken::new(), Destinations::default())
        .await
        .err()
        .unwrap()
        .to_string();
    assert!(error.contains("fancy"), "{error}");
    assert!(script.requests().is_empty());
}

#[tokio::test]
async fn a_daily_limit_is_reserved_before_the_request() {
    let world = World::at("2031-04-01T18:00");
    world.configure(|c| c.local.limits.tokens_per_day = Some(5_000));
    let nib = world.offline();
    let mut limited = 0;
    for _ in 0..12 {
        if say(&nib, &chat(&nib), "hello").await.report.ended == "limited" {
            limited += 1;
        }
    }
    assert!(limited > 0);
    assert!(nib.store.spent_today().unwrap() <= 5_000);
    world.go("2031-04-02T18:00");
    assert_eq!(say(&nib, &chat(&nib), "hello").await.report.ended, "done");
}

#[tokio::test]
async fn branching_keeps_both_and_runs_nothing_again() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    let c = chat(&nib);
    say(&nib, &c, "Remember that I like tea").await;
    say(&nib, &c, "Remember that I like coffee").await;
    let first = nib.store.transcript(c_id(&c), 10).unwrap()[1].id;
    let branch = nib.store.branch(1, first).unwrap();
    assert_eq!(nib.store.transcript(branch, 10).unwrap().len(), 2);
    assert_eq!(nib.store.transcript(c_id(&c), 10).unwrap().len(), 4);
    assert_eq!(nib.store.notes(1, false).unwrap().len(), 2);
}

/// Parts that are off are never consulted, whatever they would have done.
#[tokio::test]
async fn what_is_off_costs_nothing() {
    struct Loud(String);
    impl nib::Part for Loud {
        fn name(&self) -> &str {
            &self.0
        }
        fn about(&self) -> &str {
            "must never be asked for anything"
        }
        fn tools(&self, _: &Arc<nib::Desk>) -> Vec<Arc<dyn nib_turn::Tool>> {
            panic!("{} was consulted", self.0)
        }
        fn offer(&self, _: &nib::Desk, _: &str) -> Option<String> {
            panic!("{} was consulted", self.0)
        }
    }
    let world = World::at("2031-04-01T18:00");
    let mut sent = vec![];
    for extra in [0, 100] {
        let script = Arc::new(Script::new([Script::text("hi")]));
        let edition =
            (0..extra).fold(Edition::standard(), |e, i| e.part(Loud(format!("loud{i}")))).provider(script.clone());
        let nib = world.open(edition);
        say(&nib, &chat(&nib), "hello").await;
        sent.push(script.requests().remove(0));
    }
    assert_eq!(sent[0], sent[1], "a hundred unselected parts change no byte of the request");
}

#[tokio::test]
async fn switching_a_part_off_removes_its_text_and_tools() {
    let world = World::at("2031-04-01T18:00");
    let mut size = vec![];
    for on in [true, false] {
        world.configure(|c| {
            for part in ["notes", "history", "reminders", "skills"] {
                c.local.features.insert(part.into(), on);
            }
        });
        let nib = world.offline();
        let input = say(&nib, &chat(&nib), "hello").await.report.input;
        size.push((input.tools.len(), input.system + input.messages + input.tools.iter().map(|t| t.1).sum::<usize>()));
    }
    assert!(size[0].0 >= 5 && size[1].0 == 0);
    assert!(size[1].1 < 700, "a bare turn sends {} bytes", size[1].1);
}

/// Hundreds of newer notes must not put an old one out of reach.
#[tokio::test]
async fn an_old_note_is_found_among_many() {
    let world = World::at("2031-04-01T18:00");
    let nib = world.offline();
    nib.store.add_note(1, "The hallway bulbs are E14, warm white", None, None, None).unwrap();
    for i in 0..700 {
        nib.store.add_note(1, &format!("Jar {i} is on shelf {}", i % 9), None, None, None).unwrap();
    }
    let outcome = say(&nib, &chat(&nib), "Which bulbs does the hallway take?").await;
    assert!(outcome.report.used.contains(&"n1".to_string()), "{:?}", outcome.report.used.len());
    assert!(outcome.report.used.len() < 150);
}

/// Asking for a note to go, or to change, is part of the conversation.
#[tokio::test]
async fn a_turn_goes_on_after_its_own_forgetting_and_correcting() {
    let forget = ("forget", json!({ "note": "n1" }));
    let correct = ("remember", json!({ "text": "Dentist is Friday", "replaces": "n1" }));
    for (tool, arguments) in [forget, correct] {
        let world = World::at("2031-04-01T18:00");
        let script = Arc::new(Script::new([Script::call("a", tool, arguments), Script::text("Done.")]));
        let nib = world.scripted(&script);
        nib.store.add_note(1, "Dentist is Thursday", None, None, None).unwrap();
        let outcome = say(&nib, &chat(&nib), "The dentist one is wrong").await;
        assert_eq!((outcome.report.ended.as_str(), outcome.text.as_str()), ("done", "Done."), "{tool}");
    }
}

/// Forgetting looks everywhere the text was kept.
#[tokio::test]
async fn forgetting_reaches_every_copy() {
    let world = World::at("2031-04-01T18:00");
    let script = Arc::new(Script::new([
        Script::text("Noted."),
        Script::call("a", "recall", json!({ "words": "pistachio" })),
        Script::text("Dana cannot eat those."),
    ]));
    let nib = world.scripted(&script);
    let first = chat(&nib);
    say(&nib, &first, "Dana reacts to pistachio").await;
    say(&nib, &chat(&nib), "What about Dana?").await;
    // By its answer, which must also take the question out of the title.
    nib.store.forget(1, "m2").unwrap();
    // A note takes its earlier wordings along.
    nib.store.add_note(1, "Card pistachio 4471", None, None, None).unwrap();
    nib.store.add_note(1, "Card pistachio 4471, the blue one", None, None, Some(1)).unwrap();
    nib.store.forget(1, "n2").unwrap();
    let mut kept = String::new();
    for table in ["messages", "notes", "conversations", "words", "derived", "turns"] {
        let db = rusqlite::Connection::open(world.path().join("nib.db")).unwrap();
        let mut q = db.prepare(&format!("SELECT * FROM {table}")).unwrap();
        let width = q.column_count();
        let mut rows = q.query([]).unwrap();
        while let Some(row) = rows.next().unwrap() {
            (0..width).for_each(|i| kept += &format!("{:?} ", row.get_ref(i).unwrap().as_str().unwrap_or("")));
        }
    }
    assert!(!kept.contains("pistachio"), "{kept}");
}

/// Dropping a summary means condensing a lot again, in portions.
#[tokio::test]
async fn a_long_conversation_survives_forgetting_its_beginning() {
    let world = World::at("2031-04-01T18:00");
    let answers = (0..400).map(|_| Script::text(&"answer words ".repeat(60)));
    let script = Arc::new(Script::new(answers.collect::<Vec<_>>()));
    let nib = world.scripted(&script);
    let chat = chat(&nib);
    for i in 0..160 {
        let outcome = say(&nib, &chat, &format!("question {i} {}", "some words ".repeat(80))).await;
        assert_eq!(outcome.report.ended, "done");
    }
    assert_eq!(nib.store.forget(1, "m1").unwrap().summaries_dropped, 1);
    let outcome = say(&nib, &chat, "hello again").await;
    assert_eq!((outcome.report.ended.as_str(), outcome.report.why), ("done", None));
    let sizes: Vec<usize> = outcome.report.requests.iter().map(|r| r.bytes).collect();
    assert!(sizes.len() > 2 && sizes.iter().all(|s| *s < 80_000), "{sizes:?}");
    // Later turns carry the summary along and not a list of all it covers.
    let later = say(&nib, &chat, "and again").await.report;
    assert!(later.used.len() < 40 && later.used[0].starts_with('d'), "{:?}", later.used);
    assert!(nib.store.describe(1, &later.used[0]).starts_with("(a summary of"));
    assert!(nib.store.is_behind(&later.used[0], "m20").unwrap());
}

/// However much was said about something, a note about it is still found.
#[tokio::test]
async fn talk_does_not_hide_a_note() {
    let world = World::at("2031-04-01T18:00");
    let script = Arc::new(Script::new([Script::text("At seven.")]));
    let nib = world.scripted(&script);
    nib.store.add_note(1, "Choir starts at seven", None, None, None).unwrap();
    for i in 0..200 {
        nib.store.add_note(1, &format!("Something else to remember, number {i}"), None, None, None).unwrap();
    }
    let old = nib.store.new_conversation(1).unwrap();
    for _ in 0..300 {
        nib.store.begin_turn(old, "choir choir choir").unwrap();
    }
    let outcome = say(&nib, &chat(&nib), "When is choir?").await;
    assert!(outcome.report.used.contains(&"n1".to_string()));
}

/// Seen with a real small model: it saved the exception and dropped the rule.
#[tokio::test]
async fn an_exception_cannot_replace_the_usual_fact() {
    let world = World::at("2031-04-01T18:00");
    let exception = |replaces: Option<&str>| {
        let mut a = json!({ "text": "Choir is at the Library", "from": "2031-04-03", "until": "2031-04-03" });
        replaces.iter().for_each(|n| a["replaces"] = json!(n));
        Script::call("a", "remember", a)
    };
    let script = Arc::new(Script::new([exception(Some("n1")), exception(None), Script::text("Noted.")]));
    let nib = world.scripted(&script);
    nib.store.add_note(1, "Choir is at North Hall", None, None, None).unwrap();
    say(&nib, &chat(&nib), "Just this Thursday we are at the Library").await;
    let kept: Vec<String> = nib.store.notes(1, false).unwrap().into_iter().map(|n| n.text).collect();
    assert_eq!(kept, ["Choir is at North Hall", "Choir is at the Library"]);
}

/// The recommendation of the experiments, one setting away.
#[tokio::test]
async fn more_room_for_notes_is_a_choice() {
    let world = World::at("2031-04-03T17:05");
    let script = Arc::new(Script::new([Script::text("Home?"), Script::text("The Library.")]));
    let nib = world.scripted(&script);
    let day = Some(("2031-04-03", "2031-04-03"));
    nib.store.add_note(1, "Rehearsal is at the Library", day, None, None).unwrap();
    for i in 0..90 {
        nib.store
            .add_note(1, &format!("Something about the garden, the shed and shelf {i}"), None, None, None)
            .unwrap();
    }
    let tonight = "Where am I going tonight?";
    assert!(say(&nib, &chat(&nib), tonight).await.report.omitted.contains(&"n1".to_string()));
    world.configure(|c| c.local.context = Some("roomy".into()));
    assert!(say(&nib, &chat(&nib), tonight).await.report.used.contains(&"n1".to_string()));
}
