//! Promises about time.
//!
//! A reminder is one durable row. When it falls due, one transaction turns it
//! into an approved action, and the outbox does the rest. Creating a reminder
//! is what approves its delivery, to that destination and no other.

use rusqlite::{OptionalExtension, Row, Transaction, params};
use serde::Serialize;

use crate::{
    outbox::{Attempt, Destinations},
    store::{Result, Store, say},
    when,
};

/// Later than this and a delivery says it is late.
const LATE: i64 = 5 * 60;
const MAX_TRIES: i64 = 5;
/// Long enough for something prepared, such as a brief.
pub const MAX_TEXT: usize = 8_000;

#[derive(Clone, Debug, Serialize)]
pub struct Reminder {
    pub id: i64,
    pub space: i64,
    pub text: String,
    /// Wall-clock time in `zone`, such as `2031-04-03T19:00`.
    pub local: String,
    #[serde(skip)]
    start: String,
    pub zone: String,
    pub due: i64,
    pub repeat: Option<String>,
    pub via: String,
    pub recipient: String,
    /// What to do when it is missed: `deliver` or `skip`.
    pub late: String,
    /// waiting, paused, sending, done, unsure, missed, failed, cancelled
    pub state: String,
    pub note: Option<String>,
    /// The action that carries it while it is being sent.
    #[serde(skip)]
    action: Option<i64>,
    #[serde(skip)]
    tries: i64,
}

impl Reminder {
    /// The next time after `now`, if it repeats.
    fn next(&self, now: i64) -> Option<(String, i64)> {
        when::next_repeat(
            &self.start,
            self.repeat.as_deref()?,
            now.max(self.due_first()?),
            &when::zone(&self.zone).ok()?,
        )
    }
    /// When this occurrence was first due. Trying again moves `due` only.
    fn due_first(&self) -> Option<i64> {
        when::at_local(&self.local, &when::zone(&self.zone).ok()?).ok()
    }
}

pub struct NewReminder<'a> {
    pub space: i64,
    pub text: &'a str,
    pub due: i64,
    pub repeat: Option<&'a str>,
    pub via: &'a str,
    pub recipient: &'a str,
    pub late: &'a str,
}

const REMINDER: &str = "SELECT id, space, text, local, zone, due, repeat, via, recipient, late, state, note, start, action, tries FROM reminders";

fn read(r: &Row<'_>) -> rusqlite::Result<Reminder> {
    Ok(Reminder {
        id: r.get(0)?,
        space: r.get(1)?,
        text: r.get(2)?,
        local: r.get(3)?,
        zone: r.get(4)?,
        due: r.get(5)?,
        repeat: r.get(6)?,
        via: r.get(7)?,
        recipient: r.get(8)?,
        late: r.get(9)?,
        state: r.get(10)?,
        note: r.get(11)?,
        start: r.get(12)?,
        action: r.get(13)?,
        tries: r.get(14)?,
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Change {
    Cancel,
    Pause,
    Resume,
}

impl Store {
    pub fn add_reminder(&self, r: &NewReminder<'_>) -> Result<Reminder> {
        let text = r.text.trim();
        if text.is_empty() || text.len() > MAX_TEXT {
            return say(format!("a reminder needs between 1 and {MAX_TEXT} characters"));
        }
        if r.due < self.now() - 60 {
            return say(format!("{} has already passed", when::friendly(r.due, self.now(), &self.zone)));
        }
        if let Some(repeat) = r.repeat
            && !matches!(repeat, "daily" | "weekdays" | "weekly" | "monthly")
        {
            return say(format!("{repeat:?} is not daily, weekdays, weekly or monthly"));
        }
        let local = when::local(r.due, &self.zone).strftime("%Y-%m-%dT%H:%M").to_string();
        let id = {
            let db = self.db();
            db.execute(
                "INSERT INTO reminders (space, text, local, start, zone, due, repeat, via, recipient, late, state, created)
                 VALUES (?1, ?2, ?3, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'waiting', ?10)",
                params![
                    r.space, text, local, self.moment().zone, r.due, r.repeat, r.via, r.recipient, r.late, self.now()
                ],
            )?;
            db.last_insert_rowid()
        };
        self.reminder(r.space, id)
    }

    pub fn reminder(&self, space: i64, id: i64) -> Result<Reminder> {
        let sql = format!("{REMINDER} WHERE id = ?1 AND space = ?2");
        let found = self.db().query_row(&sql, [id, space], read).optional()?;
        found.map_or_else(|| say(format!("there is no reminder {id}")), Ok)
    }

    pub fn reminders(&self, space: i64, all: bool) -> Result<Vec<Reminder>> {
        let db = self.db();
        let mut q = db.prepare(&format!(
            "{REMINDER} WHERE space = ?1 AND (?2 OR state IN ('waiting', 'paused', 'sending', 'unsure', 'failed', 'missed'))
             ORDER BY due, id"
        ))?;
        let rows = q.query_map(params![space, all], read)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn change_reminder(&self, space: i64, id: i64, change: Change) -> Result<Reminder> {
        self.write(|tx| {
            let now = take_back(tx, space, id, self.now())?;
            let (from, to): (&[&str], &str) = match change {
                Change::Cancel => (&["waiting", "paused", "failed", "unsure", "missed"], "cancelled"),
                Change::Pause => (&["waiting"], "paused"),
                Change::Resume => (&["paused", "failed", "missed"], "waiting"),
            };
            if !from.contains(&now.state.as_str()) {
                return say(format!("reminder {id} is {}, so that would change nothing", now.state));
            }
            tx.execute("UPDATE reminders SET state = ?2, note = NULL, tries = 0 WHERE id = ?1", params![id, to])?;
            find(tx, space, id)
        })
    }

    /// Move a reminder to another time or destination.
    pub fn move_reminder(&self, space: i64, id: i64, due: Option<i64>, to: Option<(&str, &str)>) -> Result<Reminder> {
        self.write(|tx| {
            let now = take_back(tx, space, id, self.now())?;
            if matches!(now.state.as_str(), "sending" | "done" | "cancelled") {
                return say(format!("reminder {id} is already {}", now.state));
            }
            let (local, start) = match due {
                Some(due) => {
                    let local = when::local(due, &when::zone(&now.zone)?).strftime("%Y-%m-%dT%H:%M").to_string();
                    (local.clone(), local)
                }
                None => (now.local.clone(), now.start.clone()),
            };
            let (via, recipient) = to.unwrap_or((&now.via, &now.recipient));
            tx.execute(
                "UPDATE reminders SET due = ?2, local = ?3, start = ?4, via = ?5, recipient = ?6, state = 'waiting',
                 note = NULL, tries = 0 WHERE id = ?1",
                params![id, due.unwrap_or(now.due), local, start, via, recipient],
            )?;
            find(tx, space, id)
        })
    }

    /// Pause what a destination can no longer deliver. Nothing falls back to
    /// another destination on its own.
    pub fn strand(&self, via: &str, recipient: Option<&str>, why: &str) -> Result<usize> {
        self.write(|tx| {
            let there = "via = ?1 AND (?2 IS NULL OR recipient = ?2)";
            let sending: Vec<(i64, i64)> = {
                let mut q =
                    tx.prepare(&format!("SELECT space, id FROM reminders WHERE state = 'sending' AND {there}"))?;
                q.query_map(params![via, recipient], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?
            };
            for (space, id) in sending {
                take_back(tx, space, id, self.now())?;
            }
            Ok(tx.execute(
                &format!("UPDATE reminders SET state = 'paused', note = ?3 WHERE state = 'waiting' AND {there}"),
                params![via, recipient, why],
            )?)
        })
    }

    pub fn next_due(&self) -> Result<Option<i64>> {
        Ok(self.db().query_row("SELECT MIN(due) FROM reminders WHERE state = 'waiting'", [], |r| r.get(0))?)
    }

    /// Turn what is due into approved actions, once, whoever asks. Several
    /// late reminders for one place become a single message.
    fn claim_due(&self, reachable: &[&str]) -> Result<Vec<i64>> {
        self.write(|tx| {
            let now = self.now();
            let due = {
                let mut q = tx.prepare(&format!("{REMINDER} WHERE state = 'waiting' AND due <= ?1 ORDER BY due, id"))?;
                q.query_map([now], read)?.collect::<Result<Vec<_>, _>>()?
            };
            let mut groups: Vec<(bool, Vec<Reminder>)> = vec![];
            for r in due {
                if !reachable.contains(&r.via.as_str()) {
                    // Another process may be able to deliver it. If none can,
                    // it shows as overdue in the list.
                    continue;
                }
                let late = now - r.due > LATE;
                if late && r.late == "skip" {
                    if !advance(tx, &r, now, Some("skipped one it missed"))? {
                        tx.execute(
                            "UPDATE reminders SET state = 'missed', note = 'nib was not running when it was due' WHERE id = ?1",
                            [r.id],
                        )?;
                    }
                    continue;
                }
                let same = |g: &&mut (bool, Vec<Reminder>)| {
                    late && g.0 && (g.1[0].space, &g.1[0].via, &g.1[0].recipient) == (r.space, &r.via, &r.recipient)
                };
                match groups.iter_mut().find(same) {
                    Some(group) => group.1.push(r),
                    None => groups.push((late, vec![r])),
                }
            }
            let mut actions = vec![];
            for (late, group) in groups {
                let first = &group[0];
                let line = |r: &Reminder| {
                    let zone = when::zone(&r.zone).unwrap_or(self.zone.clone());
                    if late { format!("{} (late, it was due {})", r.text, when::friendly(r.due, now, &zone)) } else { r.text.clone() }
                };
                let content = match group.as_slice() {
                    [one] => format!("Reminder: {}", line(one)),
                    many => {
                        let lines: Vec<String> = many.iter().map(|r| format!("- {}", line(r))).collect();
                        format!("Reminders that were missed while nib was not running:\n{}", lines.join("\n"))
                    }
                };
                tx.execute(
                    "INSERT INTO actions (space, reminder, via, account, recipient, kind, content, state, process, created, changed)
                     VALUES (?1, ?2, ?3, 'nib', ?4, 'reminder', ?5, 'approved', ?7, ?6, ?6)",
                    params![first.space, first.id, first.via, first.recipient, content, now, self.process],
                )?;
                let action = tx.last_insert_rowid();
                // The owner approved this delivery by creating the reminder.
                tx.execute(
                    "INSERT INTO grants (action, account, recipient, kind, content, expires_at, given_by)
                     VALUES (?1, 'nib', ?2, 'reminder', ?3, ?4, ?5)",
                    params![action, first.recipient, content, now + 24 * 3600, format!("reminder {}", first.id)],
                )?;
                for r in &group {
                    tx.execute("UPDATE reminders SET state = 'sending', action = ?2 WHERE id = ?1", [r.id, action])?;
                }
                actions.push(action);
            }
            Ok(actions)
        })
    }

    /// Record on the reminders what became of the action that carried them. A
    /// repeat then moves on to its next time.
    fn settle_reminders(&self, action: i64, attempt: &Attempt) -> Result<()> {
        self.write(|tx| {
            let now = self.now();
            for r in carried(tx, action)? {
                let (state, note) = match attempt {
                    Attempt::Delivered(_) => ("done", None),
                    Attempt::Unresolved(why) => ("unsure", Some(why.clone())),
                    Attempt::Refused(why) => ("paused", Some(crate::outbox::refusal(*why).to_string())),
                    // It certainly did not arrive, so trying again cannot
                    // repeat it.
                    Attempt::NotSent(why) if r.tries + 1 < MAX_TRIES => {
                        tx.execute(
                            "UPDATE reminders SET state = 'waiting', tries = tries + 1, note = ?2, due = ?3 + 30 * (1 << tries)
                             WHERE id = ?1",
                            params![r.id, why, now],
                        )?;
                        continue;
                    }
                    Attempt::NotSent(why) => ("failed", Some(why.clone())),
                };
                let last = note.as_ref().map(|why| match attempt {
                    Attempt::Unresolved(_) => format!("the last one may not have arrived: {why}"),
                    _ => format!("the last one did not arrive: {why}"),
                });
                if !advance(tx, &r, now, last.as_deref())? {
                    tx.execute("UPDATE reminders SET state = ?2, note = ?3 WHERE id = ?1", params![r.id, state, note])?;
                }
            }
            Ok(())
        })
    }

    /// Finish what another process, or a stop, left between two steps.
    pub(crate) fn settle_left_over(&self) -> Result<()> {
        let sending: Vec<(i64, String, String)> = {
            let db = self.db();
            let mut q = db.prepare_cached(
                "SELECT DISTINCT a.id, a.state, COALESCE(a.process, '') FROM reminders r JOIN actions a ON a.id = r.action
                 WHERE r.state = 'sending'",
            )?;
            q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<Result<_, _>>()?
        };
        for (action, state, process) in sending {
            match state.as_str() {
                // Still being handed over, or about to be.
                "approved" | "accepted" if self.is_running(&process) => {}
                // Never handed over. It is due again and may be late by now.
                "approved" => self.write(|tx| hand_back(tx, action, self.now()))?,
                "delivered" => self.settle_reminders(action, &Attempt::Delivered(String::new()))?,
                "failed" => self.settle_reminders(action, &Attempt::NotSent("it did not arrive".into()))?,
                "unresolved" => {
                    let why = "nib stopped while sending it".to_string();
                    self.settle_reminders(action, &Attempt::Unresolved(why))?;
                }
                _ => {}
            }
        }
        // The owner or the destination said later that it did arrive.
        self.db().execute(
            "UPDATE reminders SET state = 'done' WHERE state = 'unsure'
             AND action IN (SELECT id FROM actions WHERE state = 'delivered')",
            [],
        )?;
        Ok(())
    }
}

fn find(tx: &Transaction<'_>, space: i64, id: i64) -> Result<Reminder> {
    let found = tx.query_row(&format!("{REMINDER} WHERE id = ?1 AND space = ?2"), [id, space], read).optional()?;
    found.map_or_else(|| say(format!("there is no reminder {id}")), Ok)
}

/// The reminders an action is carrying right now.
fn carried(tx: &Transaction<'_>, action: i64) -> Result<Vec<Reminder>> {
    let mut q = tx.prepare(&format!("{REMINDER} WHERE action = ?1 AND state = 'sending'"))?;
    Ok(q.query_map([action], read)?.collect::<Result<_, _>>()?)
}

/// Move a repeat to its next time. False if it does not repeat.
fn advance(tx: &Transaction<'_>, r: &Reminder, now: i64, note: Option<&str>) -> Result<bool> {
    let Some((local, due)) = r.next(now) else { return Ok(false) };
    tx.execute(
        "UPDATE reminders SET state = 'waiting', local = ?2, due = ?3, note = ?4, tries = 0 WHERE id = ?1",
        params![r.id, local, due, note],
    )?;
    Ok(true)
}

/// Withdraw an action nobody has handed over, and let everything it carried
/// wait again.
fn hand_back(tx: &Transaction<'_>, action: i64, now: i64) -> Result<()> {
    let taken = tx.execute(
        "UPDATE actions SET state = 'declined', note = 'taken back before it was sent', changed = ?2
         WHERE id = ?1 AND state = 'approved'",
        [action, now],
    )?;
    if taken == 1 {
        crate::outbox::withdraw(tx, action)?;
        tx.execute("UPDATE reminders SET state = 'waiting' WHERE action = ?1 AND state = 'sending'", [action])?;
    }
    Ok(())
}

/// A reminder about to be changed. If it is queued for sending and was not
/// handed over yet, it is taken out of the queue first.
fn take_back(tx: &Transaction<'_>, space: i64, id: i64, now: i64) -> Result<Reminder> {
    let r = find(tx, space, id)?;
    match r.action {
        Some(action) if r.state == "sending" => {
            hand_back(tx, action, now)?;
            find(tx, space, id)
        }
        _ => Ok(r),
    }
}

/// Deliver what is due.
pub async fn deliver_due(store: &Store, destinations: &Destinations) -> Result<Vec<(i64, Attempt)>> {
    let reachable: Vec<&str> = destinations.names().collect();
    store.settle_left_over()?;
    let mut out = vec![];
    for id in store.claim_due(&reachable)? {
        let attempt = destinations.attempt(store, id).await?;
        // It was cancelled or moved while others were being sent.
        if store.action(id)?.state == "declined" {
            continue;
        }
        store.settle_reminders(id, &attempt)?;
        out.push((id, attempt));
    }
    Ok(out)
}
