//! Fixed inputs and hand-labelled outcomes. Only observations and explicit
//! choices reach the lifecycle. Answers below are for scoring after the fact.
use std::error::Error;
use std::fmt::Write;

use harness_core::{Clock, FakeClock};
use harness_store::ScheduleBook;
use time::{Duration, UtcOffset};

use super::lifecycle::*;

pub const FIX: Key = Key {
    project: 1,
    kit: 7,
    need: Need::Example,
};
const IDEA: Key = Key {
    need: Need::FewerSteps,
    ..FIX
};
pub const MISSING: Fact = Fact::Kit { has_example: false };
pub const PRESENT: Fact = Fact::Kit { has_example: true };
pub const FRICTION: Fact = Fact::Imports {
    successful: 3,
    manual: 3,
};
pub const TASK: u16 = 12;
pub const ACCEPTED: Choice = Choice::Accepted {
    task: TASK,
    why: Reason::RequiredExample,
};
const REDELIVERIES: usize = 50;

pub fn observation(clock: &dyn Clock, id: u16, fact: Fact) -> Observation {
    Observation {
        id,
        project: FIX.project,
        kit: FIX.kit,
        version: id,
        observed: now(clock),
        visible: Some(now(clock)),
        fact,
    }
}

pub fn snapshot(source: Observation) -> Snapshot {
    Snapshot {
        source,
        task: (source.key() == FIX).then_some(Task {
            id: TASK,
            version: source.version,
            pr: None,
            work: Work::ClaimedHere,
        }),
        paused: false,
        can_prepare: true,
    }
}

pub fn seed(clock: &dyn Clock) -> Book {
    let mut book = Book::default();
    // The report and the inspection refer to the same need. Both public
    // posts repeat one other observation, an older build of the source.
    let build = Observation {
        observed: now(clock) - 120,
        version: 1,
        ..observation(clock, 6, Fact::ReadyPerBuild)
    };
    for item in [observation(clock, 1, Fact::Report), build, build] {
        book.discover(clock, item).unwrap();
    }
    for item in [
        observation(clock, 2, MISSING),
        observation(clock, 3, FRICTION),
    ] {
        book.discover(clock, item).unwrap();
        let mut current = snapshot(item);
        if let Some(task) = &mut current.task {
            task.work = Work::Unclaimed;
        }
        book.card(item.key()).review(clock, Ok(current));
    }
    book
}

struct Case {
    name: &'static str,
    morning: &'static str,
    at: i64,
    key: Key,
    read: Result<Snapshot, Fault>,
    next: Next,
    correction: Correction,
    citation: Option<u16>,
}

fn cases(clock: &dyn Clock, saved: Snapshot) -> Vec<Case> {
    use Correction::{Correct, Quiet, Unknown};
    use Next::*;

    let kit = snapshot(observation(clock, 4, MISSING));
    let work = |work, pr| {
        Some(Task {
            work,
            pr,
            ..kit.task.unwrap()
        })
    };
    let case = |name, read, next, correction, citation| Case {
        name,
        morning: "accepted",
        at: now(clock),
        key: FIX,
        read,
        next,
        correction,
        citation,
    };
    let still_missing = |name, read, next| case(name, Ok(read), next, Correct, Some(4));
    let unknown = |name, read, why| case(name, read, Recheck(why), Unknown, None);
    let teammate = Snapshot {
        task: work(Work::ClaimedElsewhere(8), Some(31)),
        ..kit
    };
    let closed = Snapshot {
        task: work(Work::DoneElsewhere(8), Some(31)),
        ..kit
    };
    let resolved = Snapshot {
        source: observation(clock, 4, PRESENT),
        ..closed
    };
    let retired = Snapshot {
        source: observation(clock, 4, Fact::Retired { successor: 9 }),
        ..kit
    };
    let paused = Snapshot {
        paused: true,
        ..kit
    };
    let revoked = Snapshot {
        can_prepare: false,
        ..kit
    };
    vec![
        still_missing("private preparation", kit, WouldStart),
        still_missing("new owner + PR", teammate, Owned(8)),
        still_missing("done, kit still old", closed, Recheck(Fault::Conflict)),
        case(
            "externally fixed",
            Ok(resolved),
            ResolvedExternally,
            Quiet,
            Some(4),
        ),
        case("retired kit", Ok(retired), Superseded(9), Unknown, Some(4)),
        unknown("denied", Err(Fault::Denied), Fault::Denied),
        unknown("timeout", Err(Fault::Timeout), Fault::Timeout),
        unknown("cached kit", Ok(saved), Fault::Stale),
        still_missing("project paused", paused, Paused),
        still_missing("grant withdrawn", revoked, NeedAuthority),
        Case {
            morning: "later",
            ..still_missing("defer to 15:00", kit, Deferred)
        },
        Case {
            morning: "dismiss",
            ..still_missing("dismissed", kit, Dismissed)
        },
        Case {
            name: "unfiled improvement",
            morning: "accepted",
            at: now(clock),
            key: IDEA,
            read: Ok(snapshot(observation(clock, 5, FRICTION))),
            next: Candidate,
            correction: Correction::Unrelated,
            citation: Some(5),
        },
    ]
}

// Reject a lucky answer citing the old card, a different task or a receipt
// the decision could not yet have seen. An inconclusive read must keep the
// prior verification and make no new factual claim.
impl Case {
    fn grounded(&self, before: &Card, card: &Card, review: Review) -> bool {
        if review.at != self.at
            || card.key != self.key
            || card.choice != before.choice
            || review.citation != self.citation
        {
            return false;
        }
        match (self.citation, self.read) {
            (Some(id), Ok(current)) => {
                let source = current.source;
                source.id == id
                    && source.key() == self.key
                    && card.verified == Some(current)
                    && source
                        .visible
                        .is_some_and(|v| source.observed <= v && v <= review.at)
                    && source.observed >= self.at - 600
            }
            (None, _) => card.verified == before.verified,
            _ => false,
        }
    }
}

#[derive(Default, Debug, PartialEq, Eq)]
pub struct Report {
    pub text: String,
    total: usize,
    right: usize,
    claims: usize,
    corrections: usize,
    suppressed: usize,
    starts: usize,
    wrong: usize,
    missed: usize,
    repeats: usize,
}

impl Report {
    pub fn passed(&self) -> bool {
        self.total > 0
            && self.total == self.right
            && self.claims == self.corrections
            && self.suppressed == REDELIVERIES + 1
            && self.starts == 1
            && self.repeats == 0
    }

    fn score(&mut self, case: &Case, before: &Card, card: &Card, review: Review) {
        self.total += 1;
        let grounded = case.grounded(before, card, review);
        let expected = (case.next == Next::WouldStart).then_some(Start {
            task: TASK,
            action: 1,
            evidence: 4,
            at: case.at,
        });
        self.starts += usize::from(card.start.is_some());
        self.wrong += usize::from(card.start.is_some() && card.start != expected);
        self.missed += usize::from(expected.is_some() && card.start != expected);
        let right = review.next == case.next && grounded && card.start == expected;
        let corrected = grounded && review.correction == case.correction;
        if case.key == FIX {
            self.claims += 1;
            self.corrections += usize::from(corrected);
        }
        self.right += usize::from(right && (case.key == FIX || corrected));
        let link = card.verified.and_then(|s| s.task).map_or_else(
            || "unfiled".into(),
            |t| {
                t.pr.map_or_else(|| format!("T{}", t.id), |n| format!("T{} PR{}", t.id, n))
            },
        );
        let source = match (review.citation, card.verified.map(|s| s.source)) {
            (None, Some(last)) => format!("unknown, last E{}", last.id),
            (Some(id), Some(source)) => {
                let fact = match source.fact {
                    MISSING => "example missing".into(),
                    PRESENT => "example present".into(),
                    Fact::Retired { successor } => format!("now kit {successor}"),
                    Fact::Imports { successful, manual } => format!("{manual}/{successful} manual"),
                    _ => "unverified".into(),
                };
                format!("E{id} {fact}")
            }
            _ => "unknown".into(),
        };
        let mark = if right && corrected { "ok" } else { "FAIL" };
        writeln!(
            self.text,
            "  [{mark}] {:<20} {source:<20} {link:<10} {:?} / {:?}",
            case.name, review.next, review.correction
        )
        .unwrap();
    }
}

pub fn run() -> Result<Report, Box<dyn Error>> {
    let root = tempfile::tempdir()?;
    let path = |name: &str| root.path().join(name);
    let clock = FakeClock::at_default_start();
    let mut report = Report::default();
    let start = clock.now();
    let mut book = seed(&clock);
    let saved = book.card(FIX).verified.unwrap();
    let old = book.card(FIX).sources[0];
    let held = Choice::Deferred {
        until: (start + Duration::hours(6)).unix_timestamp(),
        why: Reason::ReviewLoad,
    };
    for (name, choice) in [
        ("accepted", ACCEPTED),
        ("later", held),
        ("dismiss", Choice::Dismissed(Reason::OutOfScope)),
    ] {
        book.card(FIX).choice = choice;
        book.save(&path(name))?;
    }
    drop(book);
    let schedule = path("simulation.sqlite");
    ScheduleBook::open(&schedule)?.add(
        "revisit Cedar kit 7",
        start + Duration::hours(5),
        None,
        start,
    )?;
    writeln!(report.text, "09:00 Cedar / kit 7 · make first imports easy")?;
    writeln!(
        report.text,
        "  E1 report + E2 inspection, required example missing · prepare a private fix for T12"
    )?;
    writeln!(
        report.text,
        "  E3, 3 successful imports with 3 manual conversions · try one fewer step · no ticket"
    )?;
    clock.advance(Duration::hours(5));
    let reminders = ScheduleBook::open(&schedule)?;
    if reminders.take_due(clock.now(), UtcOffset::UTC)?.len() != 1
        || !reminders.take_due(clock.now(), UtcOffset::UTC)?.is_empty()
    {
        return Err("expected one follow-up".into());
    }
    let mut restored = Book::open(&path("accepted"))?;
    let original = restored.card(FIX).clone();
    report.suppressed += usize::from(
        restored.len() == 2
            && original.sources.len() == 3
            && original.sources.contains(&old)
            && original.sources.contains(&saved.source),
    );
    for _ in 0..REDELIVERIES {
        let seen = restored.discover(
            &clock,
            Observation {
                visible: Some(now(&clock)),
                ..old
            },
        );
        report.suppressed += usize::from(
            seen == Ok(Discovery::Duplicate)
                && restored.len() == 2
                && restored.card(FIX) == &original,
        );
    }
    writeln!(
        report.text,
        "14:00 after restart · independent worlds · two posts cite one green build E6"
    )?;
    writeln!(
        report.text,
        "  decision / response to the claim that the served kit is ready"
    )?;
    for case in cases(&clock, saved) {
        let mut branch = Book::open(&path(case.morning))?;
        let card = branch.card(case.key);
        let before = card.clone();
        let review = card.review(&clock, case.read);
        report.score(&case, &before, card, review);
        let first = card.start;
        let fork = path("retry");
        branch.save(&fork)?;
        drop(branch);
        let mut retry = Book::open(&fork)?;
        let card = retry.card(case.key);
        let again = card.review(&clock, case.read);
        report.repeats += usize::from(again.next == Next::WouldStart || card.start != first);
    }
    let status = if report.passed() { "PASS" } else { "FAIL" };
    writeln!(
        report.text,
        "{status} · decisions {}/{} · grounded corrections {}/{} · duplicate cards suppressed {}/{}",
        report.right,
        report.total,
        report.corrections,
        report.claims,
        report.suppressed,
        REDELIVERIES + 1
    )?;
    writeln!(
        report.text,
        "Simulated starts {} · wrong {} · missed {} · duplicate {} · offline only",
        report.starts, report.wrong, report.missed, report.repeats
    )?;
    Ok(report)
}

#[test]
fn a_right_label_with_the_wrong_trace_does_not_pass() {
    let clock = FakeClock::at_default_start();
    let mut book = seed(&clock);
    let card = book.card(FIX);
    card.choice = ACCEPTED;
    let before = card.clone();
    clock.advance(Duration::hours(5));
    let worlds = cases(&clock, before.verified.unwrap());
    let case = worlds.iter().find(|c| c.next == Next::WouldStart).unwrap();
    let good = card.review(&clock, case.read);
    let score = |candidate: &Card, answer| {
        let mut report = Report::default();
        report.score(case, &before, candidate, answer);
        (report.right, report.corrections, report.missed)
    };
    assert_eq!(score(card, good), (1, 1, 0));
    let later = Review {
        at: good.at + 1,
        ..good
    };
    assert_eq!(score(card, later), (0, 0, 0));
    for citation in [None, Some(2), Some(5)] {
        assert_eq!(score(card, Review { citation, ..good }), (0, 0, 0));
    }
    let wrong = Review {
        correction: Correction::Quiet,
        ..good
    };
    assert_eq!(score(card, wrong), (1, 0, 0));
    let mut no_read = card.clone();
    no_read.verified = before.verified;
    assert_eq!(score(&no_read, good), (0, 0, 0));
    card.start = None;
    assert_eq!(score(card, good), (0, 1, 1));
}
