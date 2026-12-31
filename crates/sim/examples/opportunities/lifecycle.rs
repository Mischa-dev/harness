//! Closed synthetic inputs. Times are UTC seconds from the injected clock.
use std::io::{self, Read, Write};
use std::path::Path;

use harness_core::Clock;
use serde::{Deserialize, Serialize};
use tempfile::NamedTempFile;

pub fn now(clock: &dyn Clock) -> i64 {
    clock.now().unix_timestamp()
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Need {
    Example,
    FewerSteps,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Key {
    pub project: u16,
    pub kit: u16,
    pub need: Need,
}

// This is the whole vocabulary of the experiment. No free-form tool payloads.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Fact {
    Report,
    ReadyPerBuild, // an unverified public claim about the served kit
    Kit { has_example: bool },
    Imports { successful: u16, manual: u16 },
    Retired { successor: u16 },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Observation {
    pub id: u16, // original receipt, independent of who repeated it
    pub project: u16,
    pub kit: u16,
    pub version: u16,
    pub observed: i64,
    pub visible: Option<i64>,
    pub fact: Fact,
}

impl Observation {
    pub fn key(self) -> Key {
        Key {
            project: self.project,
            kit: self.kit,
            need: match self.fact {
                Fact::Imports { .. } => Need::FewerSteps,
                _ => Need::Example,
            },
        }
    }

    // The hand-written scout for this one responsibility. A lead is enough
    // to remember something, never enough evidence to act.
    fn interesting(self) -> bool {
        match self.fact {
            Fact::Report | Fact::Kit { has_example: false } => true,
            Fact::Imports { successful, manual } => successful >= 2 && manual >= 2,
            _ => false,
        }
    }

    fn fresh(self, at: i64) -> Result<(), Fault> {
        if !self.visible.is_some_and(|t| self.observed <= t && t <= at) {
            return Err(Fault::Invisible);
        }
        if self.observed < at - 600 {
            return Err(Fault::Stale);
        }
        Ok(())
    }

    // A second observer can deliver the same underlying receipt later.
    fn same_receipt(self, other: Self) -> bool {
        Self {
            visible: other.visible,
            ..self
        } == other
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Reason {
    RequiredExample,
    ReviewLoad,
    OutOfScope,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Choice {
    Saved,
    Deferred { until: i64, why: Reason },
    Dismissed(Reason),
    Accepted { task: u16, why: Reason }, // only private preparation
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Work {
    Unclaimed,
    ClaimedHere,
    ClaimedElsewhere(u16),
    DoneElsewhere(u16),
    DoneHere(u16), // action number within this card
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Task {
    pub id: u16,
    pub version: u16,
    pub pr: Option<u16>,
    pub work: Work,
}

/// One complete synthetic read. The source, work lookup, intent and grant
/// share the same subject and observation time. Any partial read is an error.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Snapshot {
    pub source: Observation,
    pub task: Option<Task>,
    pub paused: bool,
    pub can_prepare: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Fault {
    Denied,
    Timeout,
    Stale,
    Invisible,
    Unrelated,
    Indirect,
    Conflict,
    Full,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Next {
    Candidate,
    Deferred,
    Dismissed,
    Paused,
    NeedAuthority,
    NeedClaim,
    Owned(u16),
    CoveredByPr(u16),
    ResolvedExternally,
    Verified,
    MatchedStart,
    Superseded(u16),
    Recheck(Fault),
    WouldStart,
    AlreadyStarted,
}

/// Assessment of the repeated claim that green CI proves the kit is ready.
/// No messages are sent.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Correction {
    Correct,
    Quiet,
    Unknown,
    Unrelated,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Review {
    pub at: i64,
    pub citation: Option<u16>,
    pub next: Next,
    pub correction: Correction,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Start {
    pub task: u16,
    pub action: u16,
    pub evidence: u16,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub key: Key,
    pub sources: Vec<Observation>,
    pub choice: Choice,
    pub verified: Option<Snapshot>,
    pub last_review: Option<Review>,
    pub start: Option<Start>,
}

impl Card {
    fn check(&self, read: Snapshot, at: i64) -> Result<(), Fault> {
        let source = read.source;
        if source.key() != self.key {
            return Err(Fault::Unrelated);
        }
        source.fresh(at)?;
        // A retry after a failed read must actually have checked again.
        if self
            .last_review
            .is_some_and(|r| r.citation.is_none() && source.observed < r.at)
        {
            return Err(Fault::Stale);
        }
        match source.fact {
            Fact::Report | Fact::ReadyPerBuild => return Err(Fault::Indirect),
            Fact::Imports { successful, manual }
                if successful < 2 || manual > successful || manual == 1 =>
            {
                return Err(Fault::Indirect);
            }
            Fact::Retired { successor } if successor == source.kit => return Err(Fault::Conflict),
            _ => {}
        }
        if self
            .sources
            .iter()
            .any(|s| s.id == source.id && !s.same_receipt(source))
        {
            return Err(Fault::Conflict);
        }
        if let Some(old) = self.verified {
            if source.version < old.source.version || source.observed < old.source.observed {
                return Err(Fault::Stale);
            }
            if (source.id == old.source.id && !source.same_receipt(old.source))
                || (source.version == old.source.version && source.fact != old.source.fact)
                || (matches!(old.source.fact, Fact::Retired { .. })
                    && source.fact != old.source.fact)
                // A regression needs a new review of scope and authorization.
                || (!old.source.interesting() && source.interesting())
            {
                return Err(Fault::Conflict);
            }
            if let Some(previous) = old.task {
                let Some(task) = read.task.filter(|t| t.id == previous.id) else {
                    return Err(Fault::Unrelated);
                };
                if task.version < previous.version {
                    return Err(Fault::Stale);
                }
                if task.version == previous.version && task != previous {
                    return Err(Fault::Conflict);
                }
            }
        }
        Ok(())
    }

    pub fn review(&mut self, clock: &dyn Clock, read: Result<Snapshot, Fault>) -> Review {
        let at = now(clock);
        let claim = self.sources.iter().any(|s| s.fact == Fact::ReadyPerBuild);
        let mut result = Review {
            at,
            citation: None,
            next: Next::Candidate,
            correction: if claim {
                Correction::Unknown
            } else {
                Correction::Unrelated
            },
        };
        match read.and_then(|s| self.check(s, at).map(|()| s)) {
            Err(fault) => result.next = Next::Recheck(fault),
            Ok(current) => {
                result.citation = Some(current.source.id);
                result.correction = match current.source.fact {
                    Fact::Kit { has_example: false } if claim => Correction::Correct,
                    Fact::Kit { has_example: true } if claim => Correction::Quiet,
                    _ => result.correction,
                };
                result.next = self.decide(current, at);
                self.verified = Some(current);
            }
        }
        self.last_review = Some(result);
        result
    }

    fn decide(&mut self, read: Snapshot, at: i64) -> Next {
        let source = read.source;
        if let Fact::Retired { successor } = source.fact {
            return Next::Superseded(successor);
        }
        if !source.interesting() {
            return match read.task {
                Some(Task {
                    work: Work::DoneElsewhere(_),
                    ..
                }) => Next::ResolvedExternally,
                Some(Task {
                    id,
                    work: Work::DoneHere(action),
                    ..
                }) if self.start.is_some_and(|s| {
                    s.task == id && s.action == action && s.at < source.observed
                }) =>
                {
                    Next::MatchedStart
                }
                _ => Next::Verified,
            };
        }
        if let Some(task) = read.task {
            match task.work {
                Work::DoneHere(_) | Work::DoneElsewhere(_) => {
                    return Next::Recheck(Fault::Conflict);
                }
                Work::ClaimedElsewhere(owner) => return Next::Owned(owner),
                _ => {}
            }
            if let Some(pr) = task.pr {
                return Next::CoveredByPr(pr);
            }
        }
        let accepted = match self.choice {
            Choice::Dismissed(_) => return Next::Dismissed,
            Choice::Deferred { until, .. } if at < until => return Next::Deferred,
            Choice::Accepted { task, .. } => task,
            _ => return Next::Candidate,
        };
        if read.paused {
            return Next::Paused;
        }
        if !read.can_prepare {
            return Next::NeedAuthority;
        }
        if !read
            .task
            .is_some_and(|t| t.id == accepted && t.work == Work::ClaimedHere)
        {
            return Next::NeedClaim;
        }
        if self.start.is_some() {
            return Next::AlreadyStarted;
        }
        self.start = Some(Start {
            task: accepted,
            action: 1, // at most one simulated start for this card
            evidence: source.id,
            at,
        });
        Next::WouldStart
    }
}

pub const MAX_CARDS: usize = 8;
pub const MAX_SOURCES: usize = 4;
pub const MAX_BYTES: u64 = 16 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Discovery {
    New,
    Linked,
    Duplicate,
    Ignored,
}

/// A single writer and a tiny, disposable snapshot. No production state file.
#[derive(Default, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Book(Vec<Card>);

impl Book {
    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn card(&mut self, key: Key) -> &mut Card {
        self.0
            .iter_mut()
            .find(|c| c.key == key)
            .expect("seeded card")
    }

    pub fn discover(&mut self, clock: &dyn Clock, source: Observation) -> Result<Discovery, Fault> {
        let key = source.key();
        let existing = self.0.iter_mut().find(|c| c.key == key);
        if !(source.interesting() || (existing.is_some() && source.fact == Fact::ReadyPerBuild)) {
            return Ok(Discovery::Ignored);
        }
        if let Some(old) = existing
            .as_ref()
            .and_then(|c| c.sources.iter().find(|s| s.id == source.id))
        {
            return if old.same_receipt(source) {
                Ok(Discovery::Duplicate)
            } else {
                Err(Fault::Conflict)
            };
        }
        source.fresh(now(clock))?;
        if let Some(card) = existing {
            if card.sources.len() >= MAX_SOURCES {
                return Err(Fault::Full);
            }
            card.sources.push(source);
            return Ok(Discovery::Linked);
        }
        if self.len() >= MAX_CARDS {
            return Err(Fault::Full);
        }
        self.0.push(Card {
            key,
            sources: vec![source],
            choice: Choice::Saved,
            verified: None,
            last_review: None,
            start: None,
        });
        Ok(Discovery::New)
    }

    pub fn save(&self, path: &Path) -> io::Result<()> {
        self.validate()?;
        let data = serde_json::to_vec(self)?;
        if data.len() as u64 > MAX_BYTES {
            return Err(io::Error::other("book too large"));
        }
        let mut file = NamedTempFile::new_in(path.parent().expect("fixture directory"))?;
        file.write_all(&data)?;
        file.as_file().sync_all()?;
        file.persist(path)?;
        Ok(())
    }

    pub fn open(path: &Path) -> io::Result<Self> {
        let mut data = Vec::new();
        std::fs::File::open(path)?
            .take(MAX_BYTES + 1)
            .read_to_end(&mut data)?;
        if data.len() as u64 > MAX_BYTES {
            return Err(io::Error::other("book too large"));
        }
        let book: Self = serde_json::from_slice(&data)?;
        book.validate()?;
        Ok(book)
    }

    fn validate(&self) -> io::Result<()> {
        if self.len() > MAX_CARDS
            || self.0.iter().enumerate().any(|(i, card)| {
                card.sources.is_empty()
                    || card.sources.len() > MAX_SOURCES
                    || card.sources.iter().any(|s| s.key() != card.key)
                    || card.verified.is_some_and(|r| r.source.key() != card.key)
                    || self.0[..i].iter().any(|other| other.key == card.key)
            })
        {
            return Err(io::Error::other("invalid book"));
        }
        Ok(())
    }
}
