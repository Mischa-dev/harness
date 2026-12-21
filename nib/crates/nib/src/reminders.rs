//! Promises about time.
//!
//! A reminder is one durable row. When it falls due, one transaction turns it
//! into an approved action, and the outbox does the rest. Creating a reminder
//! is what approves its delivery, to that destination and no other.

use rusqlite::{OptionalExtension, Row, params};
use serde::Serialize;

use crate::{
    outbox::{Attempt, Destinations},
    store::{Result, Store, say},
    when,
};

/// Later than this and a delivery says it is late.
const LATE: i64 = 5 * 60;
const MAX_TRIES: i64 = 5;

#[derive(Clone, Debug, Serialize)]
pub struct Reminder {
    pub id: i64,
    pub space: i64,
    pub text: String,
    /// Wall-clock time in `zone`, such as `2031-04-03T19:00`.
    pub local: String,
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

const REMINDER: &str =
    "SELECT id, space, text, local, zone, due, repeat, via, recipient, late, state, note FROM reminders";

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
        if text.is_empty() || text.len() > 1_000 {
            return say("a reminder needs between 1 and 1000 characters");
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
        let id =
            {
                let db = self.db();
                db.execute(
                "INSERT INTO reminders (space, text, local, zone, due, repeat, via, recipient, late, state, created)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'waiting', ?10)",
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
        let now = self.reminder(space, id)?;
        let (from, to): (&[&str], &str) = match change {
            Change::Cancel => (&["waiting", "paused", "failed", "unsure", "missed"], "cancelled"),
            Change::Pause => (&["waiting"], "paused"),
            Change::Resume => (&["paused", "failed", "missed"], "waiting"),
        };
        if !from.contains(&now.state.as_str()) {
            return say(format!("reminder {id} is {}, so that would change nothing", now.state));
        }
        self.db().execute(
            "UPDATE reminders SET state = ?2, note = NULL, tries = 0 WHERE id = ?1 AND state = ?3",
            params![id, to, now.state],
        )?;
        self.reminder(space, id)
    }

    /// Move a reminder to another time or destination.
    pub fn move_reminder(&self, space: i64, id: i64, due: Option<i64>, to: Option<(&str, &str)>) -> Result<Reminder> {
        let now = self.reminder(space, id)?;
        if matches!(now.state.as_str(), "sending" | "done" | "cancelled") {
            return say(format!("reminder {id} is already {}", now.state));
        }
        let due = due.unwrap_or(now.due);
        let local = when::local(due, &when::zone(&now.zone)?).strftime("%Y-%m-%dT%H:%M").to_string();
        let (via, recipient) = to.unwrap_or((&now.via, &now.recipient));
        self.db().execute(
            "UPDATE reminders SET due = ?2, local = ?3, via = ?4, recipient = ?5, state = 'waiting', note = NULL, tries = 0
             WHERE id = ?1 AND state NOT IN ('sending', 'done', 'cancelled')",
            params![id, due, local, via, recipient],
        )?;
        self.reminder(space, id)
    }

    /// Pause what a destination can no longer deliver. Nothing falls back to
    /// another destination on its own.
    pub fn strand(&self, via: &str, recipient: Option<&str>, why: &str) -> Result<usize> {
        Ok(self.db().execute(
            "UPDATE reminders SET state = 'paused', note = ?3
             WHERE state = 'waiting' AND via = ?1 AND (?2 IS NULL OR recipient = ?2)",
            params![via, recipient, why],
        )?)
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
                    let next = r.repeat.as_deref().and_then(|p| when::next_repeat(&r.local, p, now, &when::zone(&r.zone).ok()?));
                    match next {
                        Some((local, due)) => tx.execute(
                            "UPDATE reminders SET local = ?2, due = ?3, note = 'skipped one it missed' WHERE id = ?1",
                            params![r.id, local, due],
                        )?,
                        None => tx.execute(
                            "UPDATE reminders SET state = 'missed', note = 'nib was not running when it was due' WHERE id = ?1",
                            [r.id],
                        )?,
                    };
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
                    "INSERT INTO actions (space, reminder, via, account, recipient, kind, content, state, created, changed)
                     VALUES (?1, ?2, ?3, 'nib', ?4, 'reminder', ?5, 'approved', ?6, ?6)",
                    params![first.space, first.id, first.via, first.recipient, content, now],
                )?;
                let action = tx.last_insert_rowid();
                // The owner approved this delivery by creating the reminder.
                tx.execute(
                    "INSERT INTO grants (action, account, recipient, kind, content, expires_at, given_by)
                     VALUES (?1, 'nib', ?2, 'reminder', ?3, ?4, ?5)",
                    params![action, first.recipient, content, now + 24 * 3600, format!("reminder {}", first.id)],
                )?;
                for r in &group {
                    let next = r.repeat.as_deref().and_then(|p| when::next_repeat(&r.local, p, now, &when::zone(&r.zone).ok()?));
                    match next {
                        Some((local, due)) => tx.execute(
                            "UPDATE reminders SET local = ?2, due = ?3, action = ?4, note = NULL WHERE id = ?1",
                            params![r.id, local, due, action],
                        )?,
                        None => tx.execute("UPDATE reminders SET state = 'sending', action = ?2 WHERE id = ?1", [r.id, action])?,
                    };
                }
                actions.push(action);
            }
            Ok(actions)
        })
    }

    /// Record on the reminders what became of the action that carried them.
    fn settle_reminders(&self, action: i64, attempt: &Attempt) -> Result<()> {
        self.write(|tx| {
            let now = self.now();
            let once = "WHERE action = ?1 AND state = 'sending'";
            // A repeat has already moved on to its next time. Say what became
            // of the last one, and give one that did not arrive its own retry.
            let again = "WHERE action = ?1 AND state = 'waiting' AND repeat IS NOT NULL";
            if let Attempt::NotSent(_) = attempt {
                tx.execute(
                    &format!(
                        "INSERT INTO reminders (space, text, local, zone, due, via, recipient, late, state, note, tries, created)
                         SELECT space, text, local, zone, ?2 + 30, via, recipient, late, 'waiting', 'trying again for number ' || id, 1, ?2
                         FROM reminders {again}"
                    ),
                    [action, now],
                )?;
            }
            let last = match attempt {
                Attempt::Delivered(_) => None,
                Attempt::Unresolved(why) => Some(format!("the last one may not have arrived: {why}")),
                Attempt::Refused(why) => Some(format!("the last one was not sent, because {}", crate::outbox::refusal(*why))),
                Attempt::NotSent(why) => Some(format!("the last one did not arrive yet: {why}")),
            };
            tx.execute(&format!("UPDATE reminders SET note = ?2 {again}"), params![action, last])?;
            match attempt {
                Attempt::Delivered(_) => {
                    tx.execute(&format!("UPDATE reminders SET state = 'done' {once}"), [action])?;
                }
                Attempt::Unresolved(why) => {
                    tx.execute(
                        &format!("UPDATE reminders SET state = 'unsure', note = ?2 {once}"),
                        params![action, why],
                    )?;
                }
                Attempt::Refused(why) => {
                    let why = crate::outbox::refusal(*why);
                    tx.execute(
                        &format!("UPDATE reminders SET state = 'paused', note = ?2 {once}"),
                        params![action, why],
                    )?;
                }
                // It certainly did not arrive, so trying again cannot repeat it.
                Attempt::NotSent(why) => {
                    tx.execute(
                        &format!(
                            "UPDATE reminders SET tries = tries + 1, note = ?2, due = ?3 + 30 * (1 << tries),
                             state = CASE WHEN tries + 1 >= {MAX_TRIES} THEN 'failed' ELSE 'waiting' END {once}"
                        ),
                        params![action, why, now],
                    )?;
                }
            }
            Ok(())
        })
    }

    /// Reminders whose carrier turned out to be unresolved after a restart.
    pub(crate) fn mark_unsure_reminders(&self) -> Result<()> {
        self.db().execute(
            "UPDATE reminders SET state = 'unsure', note = 'nib stopped while sending it, so it may have arrived'
             WHERE state = 'sending' AND action IN (SELECT id FROM actions WHERE state = 'unresolved')",
            [],
        )?;
        self.db().execute(
            "UPDATE reminders SET note = 'nib stopped while sending the last one, so it may not have arrived'
             WHERE state = 'waiting' AND repeat IS NOT NULL
             AND action IN (SELECT id FROM actions WHERE state = 'unresolved')",
            [],
        )?;
        self.db().execute(
            "UPDATE reminders SET state = 'done' WHERE state IN ('sending', 'unsure')
             AND action IN (SELECT id FROM actions WHERE state = 'delivered')",
            [],
        )?;
        Ok(())
    }
}

/// Deliver what is due, and finish approved work a restart interrupted.
pub async fn deliver_due(store: &Store, destinations: &Destinations) -> Result<Vec<(i64, Attempt)>> {
    let reachable: Vec<&str> = destinations.names().collect();
    let claimed = store.claim_due(&reachable)?;
    let mut actions = vec![];
    for id in store.ready()? {
        let action = store.action(id)?;
        // Approved sends from a live conversation are that conversation's job.
        if claimed.contains(&id) || (action.reminder.is_some() && reachable.contains(&action.via.as_str())) {
            actions.push(id);
        }
    }
    let mut out = vec![];
    for id in actions {
        let attempt = destinations.attempt(store, id).await?;
        // Losing a race to another process is not news.
        if attempt == Attempt::Refused(nib_gate::Refusal::Spent) {
            continue;
        }
        store.settle_reminders(id, &attempt)?;
        out.push((id, attempt));
    }
    Ok(out)
}
