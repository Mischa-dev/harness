//! What the agent has learned about its owner's taste: every pitch it put in
//! front of them, what they said, and the track record that follows from it
//! (ARCHITECTURE.md, "Memory": taste and outcomes; the coworker design's
//! "freedom grows with track record").
//!
//! A pitch is anything the agent proposed or did for the owner to judge: a
//! fix, a PR answering review findings, a feature, a brief, a raw idea. A
//! verdict is the owner's answer, in their words where there are any. A
//! pitch can collect several, such as `maybe` and later `yes`, or `yes` and
//! then `reverted`.
//!
//! The trust ledger is computed from verdicts, never stored, so it can't
//! drift from them. It is advice: the agent's walls still decide what needs
//! the owner's yes, and only the owner raises a wall. That matters because
//! the agent records verdicts itself, and a ledger that let it promote
//! itself would be a wall in prompt text.

use std::fmt;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, OptionalExtension, params};
use time::OffsetDateTime;

use crate::search::terms;
use crate::{Result, StoreError, open_file, prepare, timestamp};

/// Accepted pitches in a row, with no `no` or revert between, that earn a
/// route one more level.
pub const PROMOTE_AFTER: u32 = 5;

/// The kinds of work, each with its own route (the coworker design, §5).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Route {
    /// A bug fix it can verify.
    Fix,
    /// Review findings nobody handled.
    Review,
    /// A feature already discussed.
    Feature,
    /// An idea it researched into a short brief with options.
    Brief,
    /// A raw idea, for the inbox.
    Idea,
}

impl Route {
    pub const ALL: [Route; 5] = [
        Route::Fix,
        Route::Review,
        Route::Feature,
        Route::Brief,
        Route::Idea,
    ];

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|r| r.as_str() == text)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Route::Fix => "fix",
            Route::Review => "review",
            Route::Feature => "feature",
            Route::Brief => "brief",
            Route::Idea => "idea",
        }
    }
}

/// What the owner said about a pitch.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Verdict {
    Yes,
    Maybe,
    No,
    /// Something already done was undone: a revert, or the owner objecting
    /// to it ("why did you do this?").
    Reverted,
}

impl Verdict {
    pub const ALL: [Verdict; 4] = [Verdict::Yes, Verdict::Maybe, Verdict::No, Verdict::Reverted];

    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|v| v.as_str() == text)
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Verdict::Yes => "yes",
            Verdict::Maybe => "maybe",
            Verdict::No => "no",
            Verdict::Reverted => "reverted",
        }
    }
}

/// How much a route may do without asking, from least to most.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Level {
    ProposeOnly = 1,
    BuildThenAsk = 2,
    MergeThenTell = 3,
    MergeQuietly = 4,
}

impl Level {
    fn up(self) -> Self {
        match self {
            Level::ProposeOnly => Level::BuildThenAsk,
            Level::BuildThenAsk => Level::MergeThenTell,
            Level::MergeThenTell | Level::MergeQuietly => Level::MergeQuietly,
        }
    }

    fn down(self) -> Self {
        match self {
            Level::ProposeOnly | Level::BuildThenAsk => Level::ProposeOnly,
            Level::MergeThenTell => Level::BuildThenAsk,
            Level::MergeQuietly => Level::MergeThenTell,
        }
    }
}

impl fmt::Display for Level {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Level::ProposeOnly => "1, propose only",
            Level::BuildThenAsk => "2, build to ready, then ask",
            Level::MergeThenTell => "3, merge, then tell",
            Level::MergeQuietly => "4, merge quietly",
        })
    }
}

/// Where a route stands after a run of verdicts.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Standing {
    pub level: Level,
    /// Accepted pitches since the last promotion, `no` or revert.
    pub streak: u32,
}

impl Default for Standing {
    fn default() -> Self {
        Self {
            level: Level::ProposeOnly,
            streak: 0,
        }
    }
}

impl Standing {
    /// The standing after one more verdict. Every route starts careful; a
    /// run of yeses earns a level, a revert costs one, and a no starts the
    /// run again. A maybe changes nothing.
    pub fn after(self, verdict: Verdict) -> Self {
        match verdict {
            Verdict::Yes
                if self.streak + 1 >= PROMOTE_AFTER && self.level < Level::MergeQuietly =>
            {
                Self {
                    level: self.level.up(),
                    streak: 0,
                }
            }
            Verdict::Yes => Self {
                level: self.level,
                streak: (self.streak + 1).min(PROMOTE_AFTER),
            },
            Verdict::Maybe => self,
            Verdict::No => Self {
                level: self.level,
                streak: 0,
            },
            Verdict::Reverted => Self {
                level: self.level.down(),
                streak: 0,
            },
        }
    }

    /// The standing after a whole history, oldest first.
    pub fn from_history(verdicts: impl IntoIterator<Item = Verdict>) -> Self {
        verdicts
            .into_iter()
            .fold(Self::default(), |standing, v| standing.after(v))
    }
}

/// A pitch as the agent records it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NewPitch {
    pub project: String,
    pub route: Route,
    pub title: String,
    pub summary: String,
    pub link: Option<String>,
}

/// One answer from the owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct VerdictRecord {
    pub verdict: Verdict,
    /// The owner's reason, in their words.
    pub reason: Option<String>,
    /// Where they said it: a message or PR link.
    pub evidence: Option<String>,
    pub at: OffsetDateTime,
}

/// A pitch with everything the owner said about it, oldest first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pitch {
    pub id: i64,
    pub project: String,
    pub route: Route,
    pub title: String,
    pub summary: String,
    pub link: Option<String>,
    pub pitched_at: OffsetDateTime,
    pub verdicts: Vec<VerdictRecord>,
}

impl Pitch {
    /// The owner's latest answer, if they've given one.
    pub fn verdict(&self) -> Option<&VerdictRecord> {
        self.verdicts.last()
    }
}

/// One project and route's record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrackRecord {
    pub project: String,
    pub route: Route,
    pub yes: u32,
    pub maybe: u32,
    pub no: u32,
    pub reverted: u32,
    pub standing: Standing,
}

pub struct TasteBook {
    conn: Mutex<Connection>,
}

impl TasteBook {
    /// Opens the taste store in the state file at `path`.
    pub fn open(path: &Path) -> Result<Self> {
        Ok(Self {
            conn: Mutex::new(prepare(open_file(path)?)?),
        })
    }

    /// A store of its own in memory, for tests and simulations.
    pub fn open_in_memory() -> Result<Self> {
        Ok(Self {
            conn: Mutex::new(prepare(Connection::open_in_memory()?)?),
        })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn record_pitch(&self, pitch: &NewPitch, now: OffsetDateTime) -> Result<Pitch> {
        let conn = self.conn();
        conn.execute(
            "INSERT INTO pitches (project, route, title, summary, link, pitched_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                pitch.project,
                pitch.route.as_str(),
                pitch.title,
                pitch.summary,
                pitch.link,
                now.unix_timestamp()
            ],
        )?;
        let id = conn.last_insert_rowid();
        drop(conn);
        self.get(id)?
            .ok_or_else(|| StoreError::Corrupt(format!("pitch {id} vanished")))
    }

    /// Records the owner's answer to a pitch. `None` if there's no such
    /// pitch.
    pub fn record_verdict(
        &self,
        pitch_id: i64,
        verdict: Verdict,
        reason: Option<&str>,
        evidence: Option<&str>,
        now: OffsetDateTime,
    ) -> Result<Option<Pitch>> {
        {
            let conn = self.conn();
            let exists = conn
                .query_row(
                    "SELECT 1 FROM pitches WHERE id = ?1",
                    params![pitch_id],
                    |_| Ok(()),
                )
                .optional()?
                .is_some();
            if !exists {
                return Ok(None);
            }
            conn.execute(
                "INSERT INTO verdicts (pitch_id, verdict, reason, evidence, at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    pitch_id,
                    verdict.as_str(),
                    reason,
                    evidence,
                    now.unix_timestamp()
                ],
            )?;
        }
        self.get(pitch_id)
    }

    pub fn get(&self, id: i64) -> Result<Option<Pitch>> {
        let mut found = self.load("WHERE p.id = ?1", params![id])?;
        Ok(found.pop())
    }

    /// Past pitches most like `query`, best first, with what the owner said.
    /// An empty query gives the most recently answered.
    pub fn recall(&self, query: &str, project: Option<&str>, limit: usize) -> Result<Vec<Pitch>> {
        let limit = limit.clamp(1, 50) as i64;
        let terms = terms(query);
        if terms.is_empty() {
            return self.load(
                "WHERE (?1 IS NULL OR p.project = ?1)
                   AND EXISTS (SELECT 1 FROM verdicts v WHERE v.pitch_id = p.id)
                 ORDER BY (SELECT MAX(at) FROM verdicts v WHERE v.pitch_id = p.id) DESC, p.id DESC
                 LIMIT ?2",
                params![project, limit],
            );
        }
        for joiner in [" ", " OR "] {
            let ids: Vec<i64> = {
                let conn = self.conn();
                let mut select = conn.prepare(
                    "SELECT s.rowid FROM pitch_search s JOIN pitches p ON p.id = s.rowid
                     WHERE pitch_search MATCH ?1 AND (?2 IS NULL OR p.project = ?2)
                     ORDER BY bm25(pitch_search), p.id DESC LIMIT ?3",
                )?;
                select
                    .query_map(params![terms.join(joiner), project, limit], |row| {
                        row.get(0)
                    })?
                    .collect::<rusqlite::Result<_>>()?
            };
            if ids.is_empty() {
                continue;
            }
            let mut pitches = Vec::with_capacity(ids.len());
            for id in ids {
                pitches.extend(self.get(id)?);
            }
            return Ok(pitches);
        }
        Ok(vec![])
    }

    /// Pitches the owner hasn't answered yet, oldest first.
    pub fn awaiting(&self, limit: usize) -> Result<Vec<Pitch>> {
        self.load(
            "WHERE NOT EXISTS (SELECT 1 FROM verdicts v WHERE v.pitch_id = p.id)
             ORDER BY p.pitched_at, p.id LIMIT ?1",
            params![limit.clamp(1, 200) as i64],
        )
    }

    /// How many pitches are still waiting for an answer.
    pub fn awaiting_count(&self) -> Result<usize> {
        let n: i64 = self.conn().query_row(
            "SELECT COUNT(*) FROM pitches p
             WHERE NOT EXISTS (SELECT 1 FROM verdicts v WHERE v.pitch_id = p.id)",
            [],
            |row| row.get(0),
        )?;
        Ok(n as usize)
    }

    /// Pitches that got a verdict at or after `since`, in the order the
    /// verdicts came, for the evening turn to learn from.
    pub fn answered_since(&self, since: OffsetDateTime) -> Result<Vec<Pitch>> {
        self.load(
            "WHERE EXISTS (SELECT 1 FROM verdicts v WHERE v.pitch_id = p.id AND v.at >= ?1)
             ORDER BY (SELECT MAX(at) FROM verdicts v WHERE v.pitch_id = p.id), p.id",
            params![since.unix_timestamp()],
        )
    }

    /// Every project and route with a verdict, and where it stands.
    pub fn track_records(&self) -> Result<Vec<TrackRecord>> {
        let rows: Vec<(String, String, String)> = {
            let conn = self.conn();
            let mut select = conn.prepare(
                "SELECT p.project, p.route, v.verdict FROM verdicts v
                 JOIN pitches p ON p.id = v.pitch_id
                 ORDER BY p.project, p.route, v.at, v.id",
            )?;
            select
                .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
                .collect::<rusqlite::Result<_>>()?
        };
        let mut records: Vec<TrackRecord> = Vec::new();
        for (project, route, verdict) in rows {
            let route = parse_route(&route)?;
            let verdict = Verdict::parse(&verdict)
                .ok_or_else(|| StoreError::Corrupt(format!("unknown verdict {verdict}")))?;
            let record = match records.last_mut() {
                Some(last) if last.project == project && last.route == route => last,
                _ => {
                    records.push(TrackRecord {
                        project,
                        route,
                        yes: 0,
                        maybe: 0,
                        no: 0,
                        reverted: 0,
                        standing: Standing::default(),
                    });
                    records.last_mut().expect("just pushed")
                }
            };
            match verdict {
                Verdict::Yes => record.yes += 1,
                Verdict::Maybe => record.maybe += 1,
                Verdict::No => record.no += 1,
                Verdict::Reverted => record.reverted += 1,
            }
            record.standing = record.standing.after(verdict);
        }
        Ok(records)
    }

    /// The record for one project and route, fresh if it has none.
    pub fn track_record(&self, project: &str, route: Route) -> Result<TrackRecord> {
        Ok(self
            .track_records()?
            .into_iter()
            .find(|r| r.project == project && r.route == route)
            .unwrap_or(TrackRecord {
                project: project.to_string(),
                route,
                yes: 0,
                maybe: 0,
                no: 0,
                reverted: 0,
                standing: Standing::default(),
            }))
    }

    fn load(&self, tail: &str, args: impl rusqlite::Params) -> Result<Vec<Pitch>> {
        let conn = self.conn();
        let mut select = conn.prepare(&format!(
            "SELECT p.id, p.project, p.route, p.title, p.summary, p.link, p.pitched_at
             FROM pitches p {tail}"
        ))?;
        let rows = select
            .query_map(args, |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, Option<String>>(5)?,
                    row.get::<_, i64>(6)?,
                ))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mut verdicts = conn.prepare(
            "SELECT verdict, reason, evidence, at FROM verdicts WHERE pitch_id = ?1
             ORDER BY at, id",
        )?;
        rows.into_iter()
            .map(|(id, project, route, title, summary, link, pitched_at)| {
                let answers = verdicts
                    .query_map(params![id], |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, Option<String>>(1)?,
                            row.get::<_, Option<String>>(2)?,
                            row.get::<_, i64>(3)?,
                        ))
                    })?
                    .collect::<rusqlite::Result<Vec<_>>>()?
                    .into_iter()
                    .map(|(verdict, reason, evidence, at)| {
                        Ok(VerdictRecord {
                            verdict: Verdict::parse(&verdict).ok_or_else(|| {
                                StoreError::Corrupt(format!("unknown verdict {verdict}"))
                            })?,
                            reason,
                            evidence,
                            at: timestamp(at)?,
                        })
                    })
                    .collect::<Result<Vec<_>>>()?;
                Ok(Pitch {
                    id,
                    project,
                    route: parse_route(&route)?,
                    title,
                    summary,
                    link,
                    pitched_at: timestamp(pitched_at)?,
                    verdicts: answers,
                })
            })
            .collect()
    }
}

fn parse_route(text: &str) -> Result<Route> {
    Route::parse(text).ok_or_else(|| StoreError::Corrupt(format!("unknown route {text}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_route_starts_proposing_only() {
        assert_eq!(Standing::default().level, Level::ProposeOnly);
    }

    #[test]
    fn a_run_of_yeses_earns_one_level_at_a_time() {
        let four = Standing::from_history([Verdict::Yes; 4]);
        assert_eq!(four.level, Level::ProposeOnly);
        assert_eq!(four.streak, 4);
        let five = four.after(Verdict::Yes);
        assert_eq!(five.level, Level::BuildThenAsk);
        assert_eq!(five.streak, 0);
        let all = Standing::from_history([Verdict::Yes; 100]);
        assert_eq!(all.level, Level::MergeQuietly);
    }

    #[test]
    fn a_no_restarts_the_run_and_a_maybe_changes_nothing() {
        let mut history = vec![Verdict::Yes; 4];
        history.push(Verdict::Maybe);
        assert_eq!(Standing::from_history(history.clone()).streak, 4);
        history.push(Verdict::No);
        history.push(Verdict::Yes);
        let standing = Standing::from_history(history);
        assert_eq!(standing.level, Level::ProposeOnly);
        assert_eq!(standing.streak, 1);
    }

    #[test]
    fn a_revert_costs_a_level_but_never_below_the_first() {
        let earned = Standing::from_history([Verdict::Yes; 10]);
        assert_eq!(earned.level, Level::MergeThenTell);
        let reverted = earned.after(Verdict::Reverted);
        assert_eq!(reverted.level, Level::BuildThenAsk);
        assert_eq!(reverted.streak, 0);
        let floor = Standing::default().after(Verdict::Reverted);
        assert_eq!(floor.level, Level::ProposeOnly);
    }

    /// Every history, up to a length, keeps the ledger's promises: the level
    /// stays in range, no single verdict moves it more than one step, only a
    /// yes raises it and only a revert lowers it.
    #[test]
    fn no_history_breaks_the_ledgers_rules() {
        fn walk(standing: Standing, depth: usize) {
            assert!(standing.streak < PROMOTE_AFTER || standing.level == Level::MergeQuietly);
            if depth == 0 {
                return;
            }
            for verdict in Verdict::ALL {
                let next = standing.after(verdict);
                let step = next.level as i8 - standing.level as i8;
                assert!((-1..=1).contains(&step));
                if step > 0 {
                    assert_eq!(verdict, Verdict::Yes);
                }
                if step < 0 {
                    assert_eq!(verdict, Verdict::Reverted);
                }
                walk(next, depth - 1);
            }
        }
        walk(Standing::default(), 8);
    }
}
