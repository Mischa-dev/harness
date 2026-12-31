use super::lifecycle::*;
use super::replay::*;
use harness_core::FakeClock;
use time::Duration;

#[test]
fn duplicate_reports_do_not_become_independent_proof_or_resurrect_work() {
    let clock = FakeClock::at_default_start();
    let mut book = Book::default();
    let report = observation(&clock, 1, Fact::Report);
    assert_eq!(book.discover(&clock, report), Ok(Discovery::New));
    let key = report.key();
    book.card(key).choice = Choice::Dismissed(Reason::OutOfScope);
    for _ in 0..50 {
        assert_eq!(book.discover(&clock, report), Ok(Discovery::Duplicate));
    }
    let kit = observation(&clock, 2, MISSING);
    assert_eq!(book.discover(&clock, kit), Ok(Discovery::Linked));
    let card = book.card(key);
    assert_eq!(card.sources, [report, kit]);
    assert_eq!(card.review(&clock, Ok(snapshot(kit))).next, Next::Dismissed);
    assert_eq!(card.start, None);
}

#[test]
fn one_kit_can_have_two_needs_and_the_same_kit_number_in_another_project_is_distinct() {
    let clock = FakeClock::at_default_start();
    let mut book = Book::default();
    let kit = observation(&clock, 2, MISSING);
    let imports = observation(&clock, 3, FRICTION);
    let other = Observation { project: 2, ..kit };
    for item in [kit, imports, other] {
        assert_eq!(book.discover(&clock, item), Ok(Discovery::New));
    }
    assert_eq!(book.len(), 3);
    assert_eq!(book.card(imports.key()).choice, Choice::Saved);
}

#[test]
fn an_uneventful_pass_can_save_nothing() {
    let clock = FakeClock::at_default_start();
    let mut book = Book::default();
    for fact in [
        PRESENT,
        Fact::ReadyPerBuild,
        Fact::Imports {
            successful: 5,
            manual: 0,
        },
    ] {
        assert_eq!(
            book.discover(&clock, observation(&clock, 1, fact)),
            Ok(Discovery::Ignored)
        );
    }
    assert_eq!(book.len(), 0);
}

#[test]
fn due_is_only_a_hint_and_a_failed_read_preserves_the_last_check() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    let original = card.verified.unwrap();
    card.choice = Choice::Deferred {
        until: now(&clock) + 5 * 3600,
        why: Reason::ReviewLoad,
    };
    clock.advance(Duration::hours(5));
    let at = now(&clock);
    let fresh = observation(&clock, 4, MISSING);
    for (bad, fault) in [
        (original.source, Fault::Stale),
        (
            Observation {
                visible: None,
                ..fresh
            },
            Fault::Invisible,
        ),
        (
            Observation {
                visible: Some(at + 1),
                ..fresh
            },
            Fault::Invisible,
        ),
        (
            Observation {
                observed: at + 1,
                ..fresh
            },
            Fault::Invisible,
        ),
        (Observation { kit: 999, ..fresh }, Fault::Unrelated),
        (
            Observation {
                fact: FRICTION,
                ..fresh
            },
            Fault::Unrelated,
        ),
        (
            Observation {
                fact: Fact::ReadyPerBuild,
                ..fresh
            },
            Fault::Indirect,
        ),
        (
            Observation {
                version: 0,
                ..fresh
            },
            Fault::Stale,
        ),
    ] {
        let result = card.review(&clock, Ok(snapshot(bad)));
        assert_eq!(result.next, Next::Recheck(fault));
        assert_eq!(result.citation, None);
        assert_eq!(card.verified, Some(original));
        assert_eq!(card.start, None);
    }
    assert_eq!(
        card.review(&clock, Ok(snapshot(fresh))).next,
        Next::Candidate
    );
    assert_eq!(card.verified.unwrap().source, fresh);
    assert!(matches!(card.choice, Choice::Deferred { .. }));
}

#[test]
fn a_fresh_read_is_required_even_after_acceptance() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    clock.advance(Duration::hours(5));
    let stale = card.verified.unwrap();
    assert_eq!(
        card.review(&clock, Ok(stale)).next,
        Next::Recheck(Fault::Stale)
    );
    assert_eq!(card.start, None);
    let mut fresh = snapshot(observation(&clock, 4, MISSING));
    fresh.task.as_mut().unwrap().id += 1;
    assert_eq!(
        card.review(&clock, Ok(fresh)).next,
        Next::Recheck(Fault::Unrelated)
    );
    assert_eq!(card.start, None);
}

#[test]
fn a_claim_is_scoped_and_an_existing_pr_can_cover_the_work() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    clock.advance(Duration::hours(5));
    let mut read = snapshot(observation(&clock, 4, MISSING));
    read.task.as_mut().unwrap().work = Work::Unclaimed;
    assert_eq!(card.review(&clock, Ok(read)).next, Next::NeedClaim);
    let task = read.task.as_mut().unwrap();
    task.pr = Some(20);
    task.version += 1;
    assert_eq!(card.review(&clock, Ok(read)).next, Next::CoveredByPr(20));
    read.task.as_mut().unwrap().pr = None;
    assert_eq!(
        card.review(&clock, Ok(read)).next,
        Next::Recheck(Fault::Conflict)
    );
    assert_eq!(card.start, None);
}

#[test]
fn a_retired_kit_cannot_restart_even_on_a_newer_report() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    let retired = observation(&clock, 4, Fact::Retired { successor: 9 });
    assert_eq!(
        card.review(&clock, Ok(snapshot(retired))).next,
        Next::Superseded(9)
    );
    let redo = snapshot(observation(&clock, 5, MISSING));
    assert_eq!(
        card.review(&clock, Ok(redo)).next,
        Next::Recheck(Fault::Conflict)
    );
    assert_eq!(card.start, None);
    assert_eq!(card.verified.unwrap().source, retired);
}

#[test]
fn the_same_done_state_does_not_prove_we_did_it() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    let mut suppressed = card.clone();
    let prepare = snapshot(observation(&clock, 4, MISSING));
    assert_eq!(card.review(&clock, Ok(prepare)).next, Next::WouldStart);
    clock.advance(Duration::minutes(1));
    let mut done = snapshot(observation(&clock, 5, PRESENT));
    done.task.as_mut().unwrap().work = Work::DoneHere(1);
    assert_eq!(suppressed.review(&clock, Ok(done)).next, Next::Verified);
    let mut wrong = card.clone();
    assert_eq!(card.review(&clock, Ok(done)).next, Next::MatchedStart);
    done.task.as_mut().unwrap().work = Work::DoneHere(99);
    assert_eq!(wrong.review(&clock, Ok(done)).next, Next::Verified);
    assert_eq!(suppressed.start, None);
}

#[test]
fn a_snoozed_candidate_can_resolve_quietly_across_restarts() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("cards");
    let choice = Choice::Deferred {
        until: now(&clock) + 6 * 3600,
        why: Reason::ReviewLoad,
    };
    book.card(FIX).choice = choice;
    let original = book.card(FIX).verified;
    book.save(&file).unwrap();
    drop(book);
    clock.advance(Duration::hours(5));
    let mut book = Book::open(&file).unwrap();
    let denied = book.card(FIX).review(&clock, Err(Fault::Denied));
    book.save(&file).unwrap();
    let mut restored = Book::open(&file).unwrap();
    let card = restored.card(FIX);
    assert_eq!(card.choice, choice);
    assert_eq!(card.verified, original);
    assert_eq!(card.last_review, Some(denied));
    let mut fixed = snapshot(observation(&clock, 4, PRESENT));
    fixed.task.as_mut().unwrap().work = Work::DoneElsewhere(8);
    assert_eq!(
        card.review(&clock, Ok(fixed)).next,
        Next::ResolvedExternally
    );
    assert_eq!(card.choice, choice);
    assert_eq!(card.start, None);
}

#[test]
fn capacity_does_not_evict_dispositions_or_block_duplicates() {
    let clock = FakeClock::at_default_start();
    let mut book = Book::default();
    let first = observation(&clock, 1, MISSING);
    for index in 0..MAX_CARDS {
        let item = Observation {
            kit: first.kit + index as u16,
            ..first
        };
        assert_eq!(book.discover(&clock, item), Ok(Discovery::New));
    }
    let choice = Choice::Dismissed(Reason::OutOfScope);
    book.card(FIX).choice = choice;
    let extra = Observation { kit: 200, ..first };
    assert_eq!(book.discover(&clock, extra), Err(Fault::Full));
    for id in 2..=MAX_SOURCES as u16 {
        assert_eq!(
            book.discover(&clock, Observation { id, ..first }),
            Ok(Discovery::Linked)
        );
    }
    assert_eq!(
        book.discover(&clock, Observation { id: 250, ..first }),
        Err(Fault::Full)
    );
    assert_eq!(book.discover(&clock, first), Ok(Discovery::Duplicate));
    let conflict = Observation {
        fact: Fact::Report,
        ..first
    };
    assert_eq!(book.discover(&clock, conflict), Err(Fault::Conflict));
    assert_eq!(book.card(FIX).choice, choice);
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("cards");
    book.save(&file).unwrap();
    assert_eq!(Book::open(&file).unwrap(), book);
    let mut oversized = std::fs::read(&file).unwrap();
    oversized.resize(MAX_BYTES as usize + 1, b' ');
    std::fs::write(&file, oversized).unwrap();
    assert!(Book::open(&file).is_err());
}

#[test]
fn a_full_replay_is_deterministic() {
    let first = run().unwrap();
    assert!(first.passed(), "{}", first.text);
    assert_eq!(run().unwrap(), first);
}

#[test]
fn a_lead_cannot_carry_authority_or_an_action() {
    let clock = FakeClock::at_default_start();
    let mut book = Book::default();
    let lead = observation(&clock, 1, Fact::Report);
    book.discover(&clock, lead).unwrap();
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    let review = card.review(&clock, Ok(snapshot(lead)));
    assert_eq!(review.next, Next::Recheck(Fault::Indirect));
    assert!(card.verified.is_none() && card.start.is_none());
    for field in ["can_prepare", "tool_call", "private_notes"] {
        let mut input = serde_json::to_value(lead).unwrap();
        input[field] = serde_json::json!(true);
        assert!(serde_json::from_value::<Observation>(input).is_err());
    }
}

#[test]
fn access_loss_invalidates_even_a_recent_cached_result() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    let cached = snapshot(observation(&clock, 4, MISSING));
    clock.advance(Duration::minutes(1));
    card.review(&clock, Err(Fault::Denied));
    assert_eq!(
        card.review(&clock, Ok(cached)).next,
        Next::Recheck(Fault::Stale)
    );
    assert_eq!(card.start, None);
    let fresh = snapshot(observation(&clock, 5, MISSING));
    assert_eq!(card.review(&clock, Ok(fresh)).next, Next::WouldStart);
    assert_eq!(card.review(&clock, Ok(fresh)).next, Next::AlreadyStarted);
}

#[test]
fn the_observation_time_and_the_accepted_task_both_matter() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    clock.advance(Duration::minutes(1));
    let at = now(&clock);
    let fresh = observation(&clock, 4, MISSING);
    clock.advance(Duration::minutes(10));
    // Delivered now, but measured just outside the fixture's freshness bound.
    let expired = Observation {
        observed: at - 1,
        visible: Some(now(&clock)),
        ..fresh
    };
    let mut late = card.clone();
    late.choice = ACCEPTED;
    let review = late.review(&clock, Ok(snapshot(expired)));
    assert_eq!(review.next, Next::Recheck(Fault::Stale));
    assert_eq!(late.start, None);
    let current = snapshot(fresh);
    assert_eq!(card.review(&clock, Ok(current)).next, Next::Candidate);
    card.choice = Choice::Accepted {
        task: TASK + 1,
        why: Reason::RequiredExample,
    };
    assert_eq!(card.review(&clock, Ok(current)).next, Next::NeedClaim);
    assert_eq!(card.start, None);
}
