//! Everything the assistant does to the outside world goes through here.
//!
//! An action is written down first. An approval covers its exact terms, once.
//! Right before acting, one transaction loads the approval and the stop flag,
//! asks [`nib_gate::decide`], and commits the answer. Only then is the message
//! handed over. If nobody can say whether it arrived, it stays unresolved
//! until the owner decides. It is never sent again on a guess.

use std::{collections::BTreeMap, io::Write, path::PathBuf, sync::Arc};

use async_trait::async_trait;
use nib_gate::{Event, Grant, Refusal, State, Terms, Verdict};
use rusqlite::{OptionalExtension, Row, params};
use serde::{Deserialize, Serialize};

use crate::store::{Result, Store, say};

/// What the destination told us.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Delivery {
    /// It has the message. The text is its receipt.
    Delivered(String),
    /// It certainly does not have the message.
    NotSent(String),
    /// It may or may not have it.
    Unknown(String),
}

#[async_trait]
pub trait Destination: Send + Sync {
    /// The name used in settings, such as `telegram`.
    fn name(&self) -> &str;
    /// `key` is the same for every attempt at one action.
    async fn deliver(&self, key: &str, recipient: &str, text: &str) -> Delivery;
    /// Ask whether it has a message with this key. `None` means it cannot say.
    async fn has(&self, _key: &str) -> Option<bool> {
        None
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Action {
    pub id: i64,
    pub space: i64,
    pub turn: Option<i64>,
    pub reminder: Option<i64>,
    pub retry_of: Option<i64>,
    pub via: String,
    pub account: String,
    pub recipient: String,
    pub kind: String,
    pub content: String,
    /// waiting, approved, accepted, delivered, failed, unresolved, declined
    pub state: String,
    pub receipt: Option<String>,
    pub note: Option<String>,
    pub changed: i64,
}

#[derive(Clone, Debug, Default)]
pub struct NewAction {
    pub space: i64,
    pub turn: Option<i64>,
    pub reminder: Option<i64>,
    pub retry_of: Option<i64>,
    pub via: String,
    pub account: String,
    pub recipient: String,
    pub kind: String,
    pub content: String,
}

const ACTION: &str = "SELECT id, space, turn, reminder, retry_of, via, account, recipient, kind, content, state, \
                      receipt, note, changed FROM actions";

fn read(r: &Row<'_>) -> rusqlite::Result<Action> {
    Ok(Action {
        id: r.get(0)?,
        space: r.get(1)?,
        turn: r.get(2)?,
        reminder: r.get(3)?,
        retry_of: r.get(4)?,
        via: r.get(5)?,
        account: r.get(6)?,
        recipient: r.get(7)?,
        kind: r.get(8)?,
        content: r.get(9)?,
        state: r.get(10)?,
        receipt: r.get(11)?,
        note: r.get(12)?,
        changed: r.get(13)?,
    })
}

/// How an attempt went, in terms the owner can act on.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Attempt {
    Delivered(String),
    NotSent(String),
    Unresolved(String),
    Refused(Refusal),
}

impl std::fmt::Display for Attempt {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Delivered(_) => write!(f, "delivered"),
            Self::NotSent(why) => write!(f, "not sent: {why}"),
            Self::Unresolved(why) => write!(f, "outcome unknown, it will not be sent again on its own: {why}"),
            Self::Refused(why) => f.write_str(refusal(*why)),
        }
    }
}

pub fn refusal(why: Refusal) -> &'static str {
    match why {
        Refusal::Stopped => "not sent, because you stopped it first",
        Refusal::Spent => "not sent, because its approval was already used",
        Refusal::Revoked => "not sent, because its approval was withdrawn",
        Refusal::Expired => "not sent, because its approval ran out",
        Refusal::Changed => "not sent, because it no longer matches what was approved",
    }
}

impl Store {
    pub fn propose(&self, a: &NewAction) -> Result<i64> {
        self.write(|tx| {
            tx.execute(
                "INSERT INTO actions (space, turn, reminder, retry_of, via, account, recipient, kind, content, state, created, changed)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'waiting', ?10, ?10)",
                params![a.space, a.turn, a.reminder, a.retry_of, a.via, a.account, a.recipient, a.kind, a.content, self.now()],
            )?;
            Ok(tx.last_insert_rowid())
        })
    }

    pub fn action(&self, id: i64) -> Result<Action> {
        let found = self.db().query_row(&format!("{ACTION} WHERE id = ?1"), [id], read).optional()?;
        found.map_or_else(|| say(format!("there is no action {id}")), Ok)
    }

    pub fn actions(&self, space: i64, open_only: bool, limit: usize) -> Result<Vec<Action>> {
        let db = self.db();
        let mut q = db.prepare(&format!(
            "{ACTION} WHERE space = ?1 AND (NOT ?2 OR state IN ('waiting', 'approved', 'accepted', 'unresolved'))
             ORDER BY id DESC LIMIT ?3"
        ))?;
        let rows = q.query_map(params![space, open_only, limit as i64], read)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Approve exactly what the owner was shown. `shown` must still match, so
    /// a preview that went stale cannot be approved.
    pub fn approve(&self, shown: &Action, seconds: i64, by: &str) -> Result<()> {
        self.write(|tx| {
            let now = tx.query_row(&format!("{ACTION} WHERE id = ?1"), [shown.id], read)?;
            if now.state != "waiting" {
                return say(format!("action {} is already {}", now.id, now.state));
            }
            if (&now.account, &now.recipient, &now.kind, &now.content)
                != (&shown.account, &shown.recipient, &shown.kind, &shown.content)
            {
                return say(format!("action {} changed since it was shown, look again", now.id));
            }
            tx.execute(
                "INSERT INTO grants (action, account, recipient, kind, content, expires_at, given_by)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT (action) DO UPDATE SET account = excluded.account, recipient = excluded.recipient,
                   kind = excluded.kind, content = excluded.content, expires_at = excluded.expires_at,
                   given_by = excluded.given_by, state = 0 WHERE state = 2",
                params![now.id, now.account, now.recipient, now.kind, now.content, self.now() + seconds, by],
            )?;
            tx.execute(
                "UPDATE actions SET state = 'approved', note = NULL, changed = ?2 WHERE id = ?1",
                params![now.id, self.now()],
            )?;
            Ok(())
        })
    }

    /// Separate a waiting action from the turn that proposed it, so the owner
    /// can approve it later on its own. That turn's stop still counted until now.
    pub fn detach(&self, id: i64) -> Result<()> {
        self.db().execute("UPDATE actions SET turn = NULL WHERE id = ?1 AND state = 'waiting'", [id])?;
        Ok(())
    }

    pub fn decline(&self, id: i64) -> Result<()> {
        self.write(|tx| {
            withdraw(tx, id)?;
            tx.execute(
                "UPDATE actions SET state = 'declined', changed = ?2 WHERE id = ?1 AND state IN ('waiting', 'approved')",
                params![id, self.now()],
            )?;
            Ok(())
        })
    }

    /// The authorization decision, at the one place it is made. Reads the
    /// approval and the stop flag and records the answer in one transaction.
    pub fn accept(&self, id: i64) -> Result<Result<Action, Refusal>> {
        // Counted, so that a copy of the database from before this moment is
        // recognized as old if someone puts it back.
        let mut epoch = 0;
        let answer = self.write(|tx| {
            let action = tx.query_row(&format!("{ACTION} WHERE id = ?1"), [id], read)?;
            let stopped: i64 = match action.turn {
                Some(turn) => tx
                    .query_row("SELECT stopped FROM turns WHERE id = ?1", [turn], |r| r.get(0))
                    .optional()?
                    .unwrap_or(1),
                None => 0,
            };
            type Row = (String, String, String, String, i64, i64);
            let grant: Option<Row> = tx
                .query_row(
                    "SELECT account, recipient, kind, content, expires_at, state FROM grants WHERE action = ?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
                )
                .optional()?;
            // No approval is the same as a withdrawn one.
            let Some((account, recipient, kind, content, expires_at, code)) = grant else {
                return Ok(Err(Refusal::Revoked));
            };
            let approved = Terms {
                account: account.as_bytes(),
                recipient: recipient.as_bytes(),
                kind: kind.as_bytes(),
                content: content.as_bytes(),
            };
            let terms = Terms {
                account: action.account.as_bytes(),
                recipient: action.recipient.as_bytes(),
                kind: action.kind.as_bytes(),
                content: action.content.as_bytes(),
            };
            let state = State::from_row(stopped, code);
            let attempt = Event::Attempt { terms, now: self.now() };
            let (next, verdict) = nib_gate::decide(&Grant { terms: approved, expires_at }, state, attempt);
            match verdict {
                Verdict::Accept => {
                    epoch = tx.query_row(
                        "UPDATE meta SET value = value + 1 WHERE key = 'epoch' RETURNING CAST(value AS INTEGER)",
                        [],
                        |r| r.get(0),
                    )?;
                    tx.execute("UPDATE grants SET state = ?2 WHERE action = ?1", [id, next.to_row().1])?;
                    tx.execute(
                        "UPDATE actions SET state = 'accepted', process = ?2, changed = ?3 WHERE id = ?1",
                        params![id, self.process, self.now()],
                    )?;
                    Ok(Ok(action))
                }
                Verdict::Refuse(why) => {
                    // A duplicate must not disturb the attempt that won.
                    if matches!(why, Refusal::Stopped | Refusal::Expired | Refusal::Changed) {
                        tx.execute(
                            "UPDATE actions SET state = 'waiting', note = ?2, changed = ?3 WHERE id = ?1 AND state = 'approved'",
                            params![id, refusal(why), self.now()],
                        )?;
                        withdraw(tx, id)?;
                    }
                    Ok(Err(why))
                }
                Verdict::Noted => unreachable!("an attempt is accepted or refused"),
            }
        })?;
        if epoch > 0 {
            self.epoch_reached(epoch);
        }
        Ok(answer)
    }

    pub(crate) fn finish(&self, id: i64, state: &str, receipt: Option<&str>, note: Option<&str>) -> Result<()> {
        self.db().execute(
            "UPDATE actions SET state = ?2, receipt = ?3, note = ?4, changed = ?5 WHERE id = ?1 AND state IN ('accepted', 'unresolved')",
            params![id, state, receipt, note, self.now()],
        )?;
        Ok(())
    }

    /// Withdraw an approval that cannot be used here. A reminder tries again
    /// with a new action. Anything else goes back to the owner.
    fn unreachable(&self, id: i64, why: &str) -> Result<()> {
        self.write(|tx| {
            withdraw(tx, id)?;
            tx.execute(
                "UPDATE actions SET state = CASE WHEN reminder IS NULL THEN 'waiting' ELSE 'failed' END, note = ?2,
                 changed = ?3 WHERE id = ?1 AND state = 'approved'",
                params![id, why, self.now()],
            )?;
            Ok(())
        })
    }

    /// The owner says what happened to an unresolved action.
    pub fn resolve(&self, id: i64, arrived: bool) -> Result<()> {
        let action = self.action(id)?;
        if action.state != "unresolved" {
            return say(format!("action {id} is {}, there is nothing to resolve", action.state));
        }
        let state = if arrived { "delivered" } else { "failed" };
        self.finish(
            id,
            state,
            None,
            Some(if arrived { "you confirmed it arrived" } else { "you said it did not arrive" }),
        )
    }
}

pub(crate) fn withdraw(tx: &rusqlite::Transaction<'_>, id: i64) -> Result<()> {
    let code: Option<i64> =
        tx.query_row("SELECT state FROM grants WHERE action = ?1", [id], |r| r.get(0)).optional()?;
    if let Some(code) = code {
        let none = Terms { account: b"", recipient: b"", kind: b"", content: b"" };
        let (next, _) =
            nib_gate::decide(&Grant { terms: none, expires_at: 0 }, State::from_row(0, code), Event::Revoke);
        tx.execute("UPDATE grants SET state = ?2 WHERE action = ?1", [id, next.to_row().1])?;
    }
    Ok(())
}

/// The destinations this installation can reach.
#[derive(Clone, Default)]
pub struct Destinations(BTreeMap<String, Arc<dyn Destination>>);

impl Destinations {
    pub fn add(&mut self, destination: Arc<dyn Destination>) {
        self.0.insert(destination.name().to_string(), destination);
    }
    pub fn get(&self, name: &str) -> Option<&Arc<dyn Destination>> {
        self.0.get(name)
    }
    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.0.keys().map(String::as_str)
    }

    /// Try an approved action once.
    pub async fn attempt(&self, store: &Store, id: i64) -> Result<Attempt> {
        let via = store.action(id)?.via;
        let Some(destination) = self.get(&via) else {
            let why = format!("{via} is not connected here");
            store.unreachable(id, &why)?;
            return Ok(Attempt::NotSent(why));
        };
        crash_point("before-accept");
        let action = match store.accept(id)? {
            Ok(action) => action,
            Err(why) => return Ok(Attempt::Refused(why)),
        };
        crash_point("after-accept");
        // If this is abandoned halfway, by a stop for example, nobody knows
        // whether it arrived.
        struct Handed<'a>(&'a Store, i64);
        impl Drop for Handed<'_> {
            fn drop(&mut self) {
                if self.1 != 0 {
                    let _ = self.0.finish(self.1, "unresolved", None, Some("stopped while it was being sent"));
                }
            }
        }
        let mut handed = Handed(store, id);
        let key = format!("nib-{id}");
        let delivery = destination.deliver(&key, &action.recipient, &action.content).await;
        handed.1 = 0;
        crash_point("after-delivery");
        self.record(store, id, delivery)
    }

    fn record(&self, store: &Store, id: i64, delivery: Delivery) -> Result<Attempt> {
        Ok(match delivery {
            Delivery::Delivered(receipt) => {
                store.finish(id, "delivered", Some(&receipt), None)?;
                Attempt::Delivered(receipt)
            }
            Delivery::NotSent(why) => {
                store.finish(id, "failed", None, Some(&why))?;
                Attempt::NotSent(why)
            }
            Delivery::Unknown(why) => {
                store.finish(id, "unresolved", None, Some(&why))?;
                Attempt::Unresolved(why)
            }
        })
    }

    /// After a restart: ask destinations that keep track whether they have an
    /// unresolved action. The others stay unresolved for the owner.
    pub async fn reconcile(&self, store: &Store, space: i64) -> Result<Vec<Action>> {
        let mut open = vec![];
        for action in store.actions(space, true, 200)? {
            if action.state != "unresolved" {
                continue;
            }
            let has = match self.get(&action.via) {
                Some(destination) => destination.has(&format!("nib-{}", action.id)).await,
                None => None,
            };
            match has {
                Some(true) => {
                    store.finish(action.id, "delivered", None, Some("the destination confirmed it has this"))?
                }
                Some(false) => {
                    store.finish(action.id, "failed", None, Some("the destination confirmed it never arrived"))?
                }
                None => open.push(action),
            }
        }
        Ok(open)
    }
}

/// End the process at a named point, as a power cut would. Set
/// `NIB_CRASH_AT` to use it. Kept in release builds so that crash tests run
/// the same program people do.
pub fn crash_point(name: &str) {
    if std::env::var_os("NIB_CRASH_AT").is_some_and(|at| at == name) {
        eprintln!("nib: ending the process at {name}, as asked");
        std::process::abort();
    }
}

/// A pretend destination that appends to a local file. For practice and tests.
/// With `tracks`, it can answer whether it has a message, as some real
/// services can.
pub struct Practice {
    pub path: PathBuf,
    pub tracks: bool,
}

#[derive(Serialize, Deserialize)]
struct Received {
    key: String,
    to: String,
    text: String,
}

#[async_trait]
impl Destination for Practice {
    fn name(&self) -> &str {
        "practice"
    }
    async fn deliver(&self, key: &str, recipient: &str, text: &str) -> Delivery {
        let line = serde_json::json!(Received { key: key.into(), to: recipient.into(), text: text.into() });
        let mut file = match std::fs::OpenOptions::new().create(true).append(true).open(&self.path) {
            Ok(file) => file,
            Err(e) => return Delivery::NotSent(e.to_string()),
        };
        match file.write_all(format!("{line}\n").as_bytes()).and_then(|()| file.sync_all()) {
            Ok(()) => Delivery::Delivered(format!("practice inbox, {key}")),
            Err(e) => Delivery::Unknown(e.to_string()),
        }
    }
    async fn has(&self, key: &str) -> Option<bool> {
        self.tracks.then(|| {
            let text = std::fs::read_to_string(&self.path).unwrap_or_default();
            text.lines().filter_map(|l| serde_json::from_str::<Received>(l).ok()).any(|r| r.key == key)
        })
    }
}
