//! Durable local state. One SQLite file, no server.
//!
//! Everything belongs to a space. A space is one person, room or purpose, and
//! nothing reads across spaces. Storage happens between streamed tokens, never
//! on the token path.

use std::{
    collections::BTreeSet,
    fs::File,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, MutexGuard},
};

use jiff::tz::TimeZone;
use nib_turn::{Derived, Kind, Now, Passage};
use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};
use serde::Serialize;

use crate::when::{self, Clock};

pub type Result<T, E = Error> = std::result::Result<T, E>;

/// A storage failure, or something the owner should read as a sentence.
#[derive(Debug)]
pub enum Error {
    Db(rusqlite::Error),
    Say(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Db(rusqlite::Error::SqliteFailure(e, _)) if e.code == rusqlite::ErrorCode::DiskFull => {
                write!(f, "the disk is full, so nothing was saved")
            }
            Self::Db(e) => write!(f, "could not save or read local data: {e}"),
            Self::Say(text) => f.write_str(text),
        }
    }
}
impl std::error::Error for Error {}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Db(e)
    }
}
impl From<String> for Error {
    fn from(text: String) -> Self {
        Self::Say(text)
    }
}
impl From<Error> for String {
    fn from(e: Error) -> Self {
        e.to_string()
    }
}
pub fn say<T>(text: impl Into<String>) -> Result<T> {
    Err(Error::Say(text.into()))
}

pub(crate) const SCHEMA_VERSION: i64 = 1;
const SCHEMA: &str = "
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE spaces (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, shared INTEGER NOT NULL);
CREATE TABLE conversations (
  id INTEGER PRIMARY KEY, space INTEGER NOT NULL REFERENCES spaces, title TEXT NOT NULL DEFAULT '',
  parent INTEGER REFERENCES conversations, parent_message INTEGER, created INTEGER NOT NULL);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conversation INTEGER NOT NULL REFERENCES conversations, turn INTEGER,
  kind TEXT NOT NULL, text TEXT NOT NULL, state TEXT NOT NULL,
  -- 0 keeps a message in the transcript but out of every future model input.
  recall INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL, day TEXT NOT NULL);
CREATE INDEX messages_by_conversation ON messages (conversation, id);
CREATE TABLE notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space INTEGER NOT NULL REFERENCES spaces, text TEXT NOT NULL,
  from_day TEXT, to_day TEXT, source INTEGER, state TEXT NOT NULL DEFAULT 'current', replaced_by INTEGER,
  at INTEGER NOT NULL, day TEXT NOT NULL);
CREATE INDEX notes_by_space ON notes (space, state, id);
CREATE VIRTUAL TABLE words USING fts5(text, space UNINDEXED, tokenize = 'porter unicode61');
CREATE VIRTUAL TABLE note_words USING fts5(text, space UNINDEXED, tokenize = 'porter unicode61');
CREATE TABLE derived (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conversation INTEGER NOT NULL, key TEXT NOT NULL, text TEXT NOT NULL,
  last TEXT NOT NULL, UNIQUE (conversation, key));
CREATE TABLE derived_from (ref TEXT NOT NULL, derived INTEGER NOT NULL, PRIMARY KEY (ref, derived)) WITHOUT ROWID;
CREATE INDEX derived_from_by_derived ON derived_from (derived);
CREATE TABLE turns (
  id INTEGER PRIMARY KEY AUTOINCREMENT, conversation INTEGER NOT NULL, state TEXT NOT NULL,
  stopped INTEGER NOT NULL DEFAULT 0, process TEXT NOT NULL, started INTEGER NOT NULL, ended INTEGER, report TEXT);
CREATE TABLE calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT, turn INTEGER, parent INTEGER, via TEXT NOT NULL, tool TEXT NOT NULL,
  arguments TEXT NOT NULL, state TEXT NOT NULL, bytes INTEGER, note TEXT, ms INTEGER, at INTEGER NOT NULL);
CREATE INDEX calls_by_turn ON calls (turn);
CREATE TABLE actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space INTEGER NOT NULL, turn INTEGER, reminder INTEGER, retry_of INTEGER,
  via TEXT NOT NULL, account TEXT NOT NULL, recipient TEXT NOT NULL, kind TEXT NOT NULL, content TEXT NOT NULL,
  state TEXT NOT NULL, process TEXT, receipt TEXT, note TEXT, created INTEGER NOT NULL, changed INTEGER NOT NULL);
CREATE TABLE grants (
  action INTEGER PRIMARY KEY REFERENCES actions, account TEXT NOT NULL, recipient TEXT NOT NULL, kind TEXT NOT NULL,
  content TEXT NOT NULL, expires_at INTEGER NOT NULL, state INTEGER NOT NULL DEFAULT 0, given_by TEXT NOT NULL);
CREATE TABLE reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT, space INTEGER NOT NULL, text TEXT NOT NULL, local TEXT NOT NULL,
  zone TEXT NOT NULL, due INTEGER NOT NULL,
  -- The time a repeat counts from, so that the 31st stays the 31st.
  start TEXT NOT NULL, repeat TEXT, via TEXT NOT NULL, recipient TEXT NOT NULL,
  late TEXT NOT NULL, state TEXT NOT NULL, action INTEGER, note TEXT, tries INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL);
CREATE INDEX reminders_by_due ON reminders (state, due);
CREATE TABLE links (
  via TEXT NOT NULL, chat TEXT NOT NULL, person TEXT NOT NULL, space INTEGER NOT NULL, title TEXT NOT NULL,
  conversation INTEGER, created INTEGER NOT NULL, PRIMARY KEY (via, chat)) WITHOUT ROWID;
CREATE TABLE seen (via TEXT NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (via, key)) WITHOUT ROWID;
CREATE TABLE spending (
  id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, tokens INTEGER NOT NULL, settled INTEGER NOT NULL,
  process TEXT NOT NULL);
CREATE INDEX spending_by_day ON spending (day);
";

pub struct Store {
    db: Mutex<Connection>,
    /// A connection that does not wait for the disk. Only for token counts.
    counts: Mutex<Option<Connection>>,
    pub clock: Arc<dyn Clock>,
    pub zone: TimeZone,
    pub home: PathBuf,
    /// This process, as recorded on work it has in flight.
    pub process: String,
    _alive: File,
}

#[derive(Clone, Debug, Serialize)]
pub struct Note {
    pub id: i64,
    pub text: String,
    pub days: Option<(String, String)>,
    pub source: Option<i64>,
    pub state: String,
    pub replaced_by: Option<i64>,
    pub day: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Conversation {
    pub id: i64,
    pub title: String,
    pub messages: i64,
    pub last_at: i64,
    pub parent: Option<i64>,
}

#[derive(Clone, Debug, Serialize)]
pub struct Said {
    pub id: i64,
    pub kind: String,
    pub text: String,
    pub state: String,
    pub at: i64,
}

/// What happened when something was forgotten.
#[derive(Clone, Debug, Default, Serialize)]
pub struct Forgotten {
    pub what: String,
    /// The transcript message it came from, which still exists.
    pub transcript: Option<i64>,
    pub summaries_dropped: usize,
    /// Notes made from a forgotten message. They are still kept.
    pub notes: Vec<i64>,
    /// Everything that left future recall, such as `n3` and `m12`.
    pub gone: Vec<String>,
}

impl Store {
    pub fn open(home: &Path, clock: Arc<dyn Clock>, zone: TimeZone) -> Result<Self> {
        let io = |e: std::io::Error| Error::Say(format!("cannot use {}: {e}", home.display()));
        private_dir(home).map_err(io)?;
        let run = home.join("run");
        private_dir(&run).map_err(io)?;
        let process = format!("{}-{}", std::process::id(), unique());
        // Lock first, then take the name others look for, so that nobody ever
        // sees this process unlocked.
        let starting = run.join(format!("{process}.starting"));
        let alive = File::create(&starting).map_err(io)?;
        alive.lock().map_err(io)?;
        std::fs::rename(&starting, run.join(format!("{process}.lock"))).map_err(io)?;

        let path = home.join("nib.db");
        let mut db = Connection::open(&path)?;
        db.set_prepared_statement_cache_capacity(64);
        db.busy_timeout(std::time::Duration::from_secs(10))?;
        // FULL makes a commit wait for the disk, so "saved" means saved.
        db.execute_batch(
            "PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;
             PRAGMA secure_delete = ON; PRAGMA temp_store = MEMORY;",
        )?;
        owner_only(&path);
        let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version > SCHEMA_VERSION {
            return say(format!(
                "this data was written by a newer version (format {version}, this one reads {SCHEMA_VERSION}). \
                 Nothing was changed. Use the newer version, or point NIB_HOME somewhere else"
            ));
        }
        if version == 0 {
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            // Another process may have created it while this one waited.
            if tx.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))? == 0 {
                tx.execute_batch(SCHEMA)?;
                tx.execute_batch(
                    "INSERT INTO words(words, rank) VALUES ('secure-delete', 1);
                     INSERT INTO note_words(note_words, rank) VALUES ('secure-delete', 1);",
                )?;
                tx.execute("INSERT INTO spaces (name, shared) VALUES ('me', 0)", [])?;
                tx.pragma_update(None, "user_version", SCHEMA_VERSION)?;
            }
            tx.commit()?;
        }
        let store = Self {
            db: Mutex::new(db),
            counts: Mutex::default(),
            clock,
            zone,
            home: home.to_path_buf(),
            process,
            _alive: alive,
        };
        store.recover()?;
        Ok(store)
    }

    pub fn now(&self) -> i64 {
        self.clock.unix()
    }
    pub fn moment(&self) -> Now {
        when::now(self.now(), &self.zone)
    }
    pub fn day(&self) -> String {
        self.moment().day
    }

    pub(crate) fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Run a transaction that takes the write lock first, so that reading,
    /// deciding and writing cannot interleave with another writer.
    pub(crate) fn write<T>(&self, f: impl FnOnce(&Transaction<'_>) -> Result<T>) -> Result<T> {
        let mut db = self.db();
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    /// The same, without waiting for the disk. It survives a crash of nib, and
    /// losing power can undo it. Only for counts, where that is harmless.
    fn count<T>(&self, f: impl FnOnce(&Transaction<'_>) -> Result<T>) -> Result<T> {
        let mut held = self.counts.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let db = match &mut *held {
            Some(db) => db,
            none => {
                let db = Connection::open(self.home.join("nib.db"))?;
                db.busy_timeout(std::time::Duration::from_secs(10))?;
                db.execute_batch("PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;")?;
                none.insert(db)
            }
        };
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let out = f(&tx)?;
        tx.commit()?;
        Ok(out)
    }

    /// Settle what a dead process left behind, and notice an older database
    /// that was copied back into place.
    fn recover(&self) -> Result<()> {
        let mut dead = vec![];
        let run = self.home.join("run");
        for entry in std::fs::read_dir(&run).into_iter().flatten().flatten() {
            let path = entry.path();
            let name = path.file_stem().unwrap_or_default().to_string_lossy().into_owned();
            if name == self.process || path.extension().is_none_or(|e| e != "lock") {
                continue;
            }
            // The lock vanishes with the process, however it ended.
            if File::open(&path).is_ok_and(|f| f.try_lock().is_ok()) {
                dead.push((name, path));
            }
        }
        let now = self.now();
        self.write(|tx| {
            // Anything in flight whose process is not provably alive is lost.
            let live = |process: &str| {
                process == self.process
                    || (run.join(format!("{process}.lock")).exists() && !dead.iter().any(|(n, _)| n == process))
            };
            for (id, process) in pairs(tx, "SELECT id, process FROM turns WHERE state = 'running'")? {
                if !live(&process) {
                    tx.execute(
                        "UPDATE turns SET state = 'lost', stopped = 1, ended = ?2 WHERE id = ?1",
                        params![id, now],
                    )?;
                }
            }
            for (id, process) in pairs(tx, "SELECT id, process FROM actions WHERE state = 'accepted'")? {
                if !live(&process) {
                    tx.execute(
                        "UPDATE actions SET state = 'unresolved', changed = ?2,
                         note = 'nib stopped after handing this over and before hearing back' WHERE id = ?1",
                        params![id, now],
                    )?;
                }
            }
            // A reservation nobody settled counts as spent.
            for (id, process) in pairs(tx, "SELECT id, process FROM spending WHERE settled = 0")? {
                if !live(&process) {
                    tx.execute("UPDATE spending SET settled = 1 WHERE id = ?1", [id])?;
                }
            }
            Ok(())
        })?;
        for (_, path) in dead {
            let _ = std::fs::remove_file(path);
        }

        // Count openings in the database and beside it. A database that is
        // behind the file is an old copy, so its promises may be out of date.
        let beside = self.home.join("epoch");
        let seen: i64 = std::fs::read_to_string(&beside).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(0);
        let epoch: i64 = self.meta("epoch")?.and_then(|t| t.parse().ok()).unwrap_or(0);
        // A copy made by `backup` says so itself.
        let copied = self.db().execute("DELETE FROM meta WHERE key = 'backup'", [])? > 0;
        if epoch < seen || copied {
            self.pause_everything("restored from an older copy, check it before resuming")?;
        }
        let next = epoch.max(seen) + 1;
        self.set_meta("epoch", &next.to_string())?;
        self.epoch_reached(next);
        Ok(())
    }

    /// Note beside the database how far it has come.
    pub(crate) fn epoch_reached(&self, epoch: i64) {
        let beside = self.home.join("epoch");
        let seen = std::fs::read_to_string(&beside).ok().and_then(|t| t.trim().parse().ok()).unwrap_or(0);
        let _ = std::fs::write(&beside, epoch.max(seen).to_string());
    }

    /// Whether the process that took on some work is still running.
    pub(crate) fn is_running(&self, process: &str) -> bool {
        process == self.process
            || File::open(self.home.join("run").join(format!("{process}.lock"))).is_ok_and(|f| f.try_lock().is_err())
    }

    /// Pause every promise and withdraw every unused approval.
    /// Chats paired with another app are unpaired, because the copy may be
    /// older than an unpairing.
    pub fn pause_everything(&self, why: &str) -> Result<()> {
        self.write(|tx| {
            tx.execute("DELETE FROM links", [])?;
            tx.execute("UPDATE reminders SET state = 'paused', note = ?1 WHERE state = 'waiting'", [why])?;
            tx.execute("UPDATE grants SET state = 2 WHERE state = 0", [])?;
            tx.execute("UPDATE actions SET state = 'waiting', note = ?1 WHERE state = 'approved'", [why])?;
            Ok(())
        })
    }

    pub fn meta(&self, key: &str) -> Result<Option<String>> {
        Ok(self.db().query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).optional()?)
    }
    pub fn set_meta(&self, key: &str, value: &str) -> Result<()> {
        self.db().execute("INSERT OR REPLACE INTO meta VALUES (?1, ?2)", [key, value])?;
        Ok(())
    }

    // Spaces and conversations

    pub fn space(&self, name: &str) -> Result<i64> {
        match self.db().query_row("SELECT id FROM spaces WHERE name = ?1", [name], |r| r.get(0)).optional()? {
            Some(id) => Ok(id),
            None => say(format!("there is no space called {name}")),
        }
    }
    pub fn make_space(&self, name: &str, shared: bool) -> Result<i64> {
        let db = self.db();
        db.execute("INSERT OR IGNORE INTO spaces (name, shared) VALUES (?1, ?2)", params![name, shared])?;
        Ok(db.query_row("SELECT id FROM spaces WHERE name = ?1", [name], |r| r.get(0))?)
    }
    pub fn spaces(&self) -> Result<Vec<(i64, String, bool)>> {
        let db = self.db();
        let mut q = db.prepare("SELECT id, name, shared FROM spaces ORDER BY id")?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
    pub fn is_shared(&self, space: i64) -> Result<bool> {
        Ok(self.db().query_row("SELECT shared FROM spaces WHERE id = ?1", [space], |r| r.get(0))?)
    }

    pub fn new_conversation(&self, space: i64) -> Result<i64> {
        let db = self.db();
        db.execute("INSERT INTO conversations (space, created) VALUES (?1, ?2)", [space, self.now()])?;
        Ok(db.last_insert_rowid())
    }

    /// Continue from a message in a new conversation. Nothing is run again.
    pub fn branch(&self, space: i64, message: i64) -> Result<i64> {
        self.write(|tx| {
            let parent: Option<i64> = tx
                .query_row(
                    "SELECT c.id FROM messages m JOIN conversations c ON c.id = m.conversation
                     WHERE m.id = ?1 AND c.space = ?2",
                    [message, space],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(parent) = parent else { return say(format!("there is no message m{message} here")) };
            tx.execute(
                "INSERT INTO conversations (space, title, parent, parent_message, created)
                 SELECT space, title, id, ?2, ?3 FROM conversations WHERE id = ?1",
                [parent, message, self.now()],
            )?;
            Ok(tx.last_insert_rowid())
        })
    }

    pub fn conversations(&self, space: i64, limit: usize) -> Result<Vec<Conversation>> {
        let db = self.db();
        let mut q = db.prepare(
            "SELECT c.id, c.title, c.parent, COUNT(m.id), COALESCE(MAX(m.at), c.created) AS last
             FROM conversations c LEFT JOIN messages m ON m.conversation = c.id
             WHERE c.space = ?1 GROUP BY c.id HAVING COUNT(m.id) > 0 OR c.parent IS NOT NULL
             ORDER BY last DESC, c.id DESC LIMIT ?2",
        )?;
        let rows = q.query_map(params![space, limit as i64], |r| {
            Ok(Conversation {
                id: r.get(0)?,
                title: r.get(1)?,
                parent: r.get(2)?,
                messages: r.get(3)?,
                last_at: r.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn conversation_space(&self, conversation: i64) -> Result<i64> {
        let found = self.db().query_row("SELECT space FROM conversations WHERE id = ?1", [conversation], |r| r.get(0));
        found.optional()?.map_or_else(|| say(format!("there is no conversation {conversation}")), Ok)
    }

    /// Delete a conversation with its transcript, summaries and reports.
    pub fn delete_conversation(&self, conversation: i64) -> Result<()> {
        self.write(|tx| {
            let branched: i64 =
                tx.query_row("SELECT COUNT(*) FROM conversations WHERE parent = ?1", [conversation], |r| r.get(0))?;
            if branched > 0 {
                return say("another conversation branches from this one, delete that first");
            }
            tx.execute(
                "DELETE FROM words WHERE rowid IN (SELECT id FROM messages WHERE conversation = ?1)",
                [conversation],
            )?;
            tx.execute(
                "DELETE FROM derived_from WHERE derived IN (SELECT id FROM derived WHERE conversation = ?1)",
                [conversation],
            )?;
            tx.execute(
                "DELETE FROM calls WHERE turn IN (SELECT id FROM turns WHERE conversation = ?1)",
                [conversation],
            )?;
            for table in ["messages", "derived", "turns"] {
                tx.execute(&format!("DELETE FROM {table} WHERE conversation = ?1"), [conversation])?;
            }
            tx.execute("UPDATE links SET conversation = NULL WHERE conversation = ?1", [conversation])?;
            tx.execute("DELETE FROM conversations WHERE id = ?1", [conversation])?;
            Ok(())
        })?;
        self.fold_journal();
        Ok(())
    }

    // Messages

    pub fn add_message(&self, m: NewMessage<'_>) -> Result<i64> {
        self.write(|tx| self.insert_message(tx, &m))
    }

    fn insert_message(&self, tx: &Transaction<'_>, m: &NewMessage<'_>) -> Result<i64> {
        let (now, day) = (self.now(), self.day());
        let space: i64 =
            tx.query_row("SELECT space FROM conversations WHERE id = ?1", [m.conversation], |r| r.get(0))?;
        let kind = if m.kind == Kind::Replied { "replied" } else { "said" };
        tx.prepare_cached(
            "INSERT INTO messages (conversation, turn, kind, text, state, at, day)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )?
        .execute(params![m.conversation, m.turn, kind, m.text, m.state, now, day])?;
        let id = tx.last_insert_rowid();
        if !m.text.is_empty() {
            tx.prepare_cached("INSERT INTO words (rowid, text, space) VALUES (?1, ?2, ?3)")?
                .execute(params![id, m.text, space])?;
        }
        if m.kind == Kind::Said {
            let title: String = m.text.lines().next().unwrap_or("").chars().take(60).collect();
            tx.prepare_cached("UPDATE conversations SET title = ?2 WHERE id = ?1 AND title = ''")?
                .execute(params![m.conversation, title])?;
        }
        Ok(id)
    }

    /// Messages for a model, newest first, following branches back.
    pub fn passages(&self, conversation: i64, before: Option<i64>, limit: usize) -> Result<Vec<Passage>> {
        let db = self.db();
        let mut out = vec![];
        let (mut at, mut before) = (Some(conversation), before.unwrap_or(i64::MAX));
        while let Some(conversation) = at {
            if out.len() < limit {
                let mut q = db.prepare_cached(
                    "SELECT id, kind, at, day, text, state FROM messages
                     WHERE conversation = ?1 AND id < ?2 AND recall = 1 AND text <> '' ORDER BY id DESC LIMIT ?3",
                )?;
                let rows = q.query_map(params![conversation, before, (limit - out.len()) as i64], message_passage)?;
                for row in rows {
                    out.push(row?);
                }
            }
            let parent: (Option<i64>, Option<i64>) =
                db.query_row("SELECT parent, parent_message FROM conversations WHERE id = ?1", [conversation], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            at = parent.0;
            before = before.min(parent.1.map_or(i64::MAX, |m| m + 1));
        }
        Ok(out)
    }

    /// The latest messages as a person would read them, following branches.
    pub fn transcript(&self, conversation: i64, limit: usize) -> Result<Vec<Said>> {
        let db = self.db();
        let mut q = db.prepare(
            "WITH RECURSIVE line(id, upto) AS (
               SELECT ?1, 9223372036854775807
               UNION ALL
               SELECT c.parent, min(c.parent_message, line.upto) FROM line JOIN conversations c ON c.id = line.id
               WHERE c.parent IS NOT NULL)
             SELECT m.id, m.kind, m.text, m.state, m.at FROM line JOIN messages m ON m.conversation = line.id AND m.id <= line.upto
             ORDER BY m.id DESC LIMIT ?2",
        )?;
        let rows = q.query_map(params![conversation, limit as i64], |r| {
            Ok(Said { id: r.get(0)?, kind: r.get(1)?, text: r.get(2)?, state: r.get(3)?, at: r.get(4)? })
        })?;
        let mut out = rows.collect::<Result<Vec<_>, _>>()?;
        out.reverse();
        Ok(out)
    }

    // Notes

    pub fn add_note(
        &self,
        space: i64,
        text: &str,
        days: Option<(&str, &str)>,
        source: Option<i64>,
        replaces: Option<i64>,
    ) -> Result<i64> {
        let text = text.trim();
        if text.is_empty() {
            return say("a note needs some text");
        }
        if text.len() > 2_000 {
            return say("a note can hold up to 2000 characters");
        }
        if let Some((from, to)) = days {
            let ok = |d: &str| d.parse::<jiff::civil::Date>().is_ok() && d.len() == 10;
            if !ok(from) || !ok(to) || from > to {
                return say(format!("{from} to {to} is not a range of days like 2031-04-03"));
            }
        }
        self.write(|tx| {
            tx.execute(
                "INSERT INTO notes (space, text, from_day, to_day, source, at, day) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![space, text, days.map(|d| d.0), days.map(|d| d.1), source, self.now(), self.day()],
            )?;
            let id = tx.last_insert_rowid();
            if let Some(old) = replaces {
                let changed = tx.execute(
                    "UPDATE notes SET state = 'replaced', replaced_by = ?1 WHERE id = ?2 AND space = ?3 AND state = 'current'",
                    [id, old, space],
                )?;
                if changed == 0 {
                    return say(format!("there is no current note n{old} to replace"));
                }
                tx.execute("DELETE FROM note_words WHERE rowid = ?1", [old])?;
            }
            tx.execute("INSERT INTO note_words (rowid, text, space) VALUES (?1, ?2, ?3)", params![id, text, space])?;
            Ok(id)
        })
    }

    pub fn note(&self, space: i64, id: i64) -> Result<Note> {
        let found =
            self.db().query_row(&format!("{NOTE} WHERE id = ?1 AND space = ?2"), [id, space], read_note).optional()?;
        found.map_or_else(|| say(format!("there is no note n{id}")), Ok)
    }

    pub fn notes(&self, space: i64, all: bool) -> Result<Vec<Note>> {
        let db = self.db();
        let mut q = db.prepare(&format!("{NOTE} WHERE space = ?1 AND (?2 OR state = 'current') ORDER BY id"))?;
        let rows = q.query_map(params![space, all], read_note)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn note_passages(&self, space: i64, limit: usize) -> Result<Vec<Passage>> {
        let db = self.db();
        let mut q = db.prepare_cached(
            "SELECT id, at, day, text, from_day, to_day FROM notes WHERE space = ?1 AND state = 'current'
             ORDER BY id DESC LIMIT ?2",
        )?;
        let rows = q.query_map(params![space, limit as i64], note_passage)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Best matches for some words, notes and past messages by turns, so that a
    /// long history cannot hide a note.
    pub fn search(&self, space: i64, text: &str, before: Option<i64>, limit: usize) -> Result<Vec<Passage>> {
        let mut notes = self.search_notes(space, text, limit)?.into_iter();
        let mut messages = self.search_messages(space, text, before, limit)?.into_iter();
        let mut out = vec![];
        while out.len() < limit {
            let (note, message) = (notes.next(), messages.next());
            if note.is_none() && message.is_none() {
                break;
            }
            out.extend(note.into_iter().chain(message));
        }
        out.truncate(limit);
        Ok(out)
    }

    pub fn search_notes(&self, space: i64, text: &str, limit: usize) -> Result<Vec<Passage>> {
        let Some(terms) = terms(text) else { return Ok(vec![]) };
        let db = self.db();
        let mut q = db.prepare_cached(
            "SELECT n.id, n.at, n.day, n.text, n.from_day, n.to_day FROM note_words w JOIN notes n ON n.id = w.rowid
             WHERE note_words MATCH ?1 AND n.space = ?2 AND n.state = 'current' ORDER BY w.rank LIMIT ?3",
        )?;
        let rows = q.query_map(params![terms, space, limit as i64], note_passage)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    fn search_messages(&self, space: i64, text: &str, before: Option<i64>, limit: usize) -> Result<Vec<Passage>> {
        let Some(terms) = terms(text) else { return Ok(vec![]) };
        let db = self.db();
        // Ranking comes first, so only the few that are wanted are read.
        let mut q = db.prepare_cached(
            "SELECT m.id, m.kind, m.at, m.day, m.text, m.state
             FROM (SELECT rowid AS id, rank FROM words WHERE words MATCH ?1 AND space = ?2 AND rowid < ?3
                   ORDER BY rank LIMIT ?4) w
             JOIN messages m ON m.id = w.id WHERE m.recall = 1 ORDER BY w.rank",
        )?;
        let rows = q.query_map(params![terms, space, before.unwrap_or(i64::MAX), limit as i64], message_passage)?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Whether every passage may still be sent. Checked right before sending.
    pub fn all_allowed(&self, space: i64, refs: &[String]) -> Result<bool> {
        let of =
            |kind: char| -> BTreeSet<i64> { refs.iter().filter_map(|r| r.strip_prefix(kind)?.parse().ok()).collect() };
        let (notes, messages, derived) = (of('n'), of('m'), of('d'));
        if refs.iter().collect::<BTreeSet<_>>().len() != notes.len() + messages.len() + derived.len() {
            return Ok(false);
        }
        let list = |ids: &BTreeSet<i64>| serde_json::to_string(ids).unwrap_or_default();
        // One statement, so all of them are checked at one moment.
        let found: i64 = self
            .db()
            .prepare_cached(
                "SELECT (SELECT COUNT(*) FROM json_each(?2) j CROSS JOIN notes n ON n.id = j.value
                         WHERE n.space = ?1 AND n.state = 'current')
                      + (SELECT COUNT(*) FROM json_each(?3) j CROSS JOIN messages m ON m.id = j.value
                         JOIN conversations c ON c.id = m.conversation WHERE c.space = ?1 AND m.recall = 1)
                      + (SELECT COUNT(*) FROM json_each(?4) j CROSS JOIN derived d ON d.id = j.value
                         JOIN conversations c ON c.id = d.conversation WHERE c.space = ?1)",
            )?
            .query_row(params![space, list(&notes), list(&messages), list(&derived)], |r| r.get(0))?;
        Ok(found as usize == notes.len() + messages.len() + derived.len())
    }

    /// Forget a note or a message. The text is erased, anything summarized from
    /// it is dropped, and the exchange a note came from leaves future recall.
    pub fn forget(&self, space: i64, reference: &str) -> Result<Forgotten> {
        let out = self.erase(space, reference)?;
        self.fold_journal();
        Ok(out)
    }

    /// The journal keeps earlier pages until it is folded into the database.
    /// If another process is reading, its own next write does this.
    fn fold_journal(&self) {
        let _ = self.db().query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
    }

    fn erase(&self, space: i64, reference: &str) -> Result<Forgotten> {
        let Some((kind, id)) = split_ref(reference) else {
            return say(format!("{reference:?} is not a note like n3 or a message like m12"));
        };
        self.write(|tx| {
            let mut gone = vec![format!("{kind}{id}")];
            let mut out = Forgotten::default();
            if kind == 'n' {
                let found: Option<(String, Option<i64>)> = tx
                    .query_row(
                        "SELECT text, source FROM notes WHERE id = ?1 AND space = ?2 AND state <> 'forgotten'",
                        [id, space],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                let Some((text, source)) = found else { return say(format!("there is no note n{id}")) };
                gone.clear();
                out.what = text;
                // Its earlier wordings say much the same, so they go too.
                let earlier: Vec<(i64, Option<i64>)> = {
                    let mut q = tx.prepare(
                        "WITH RECURSIVE line(id) AS (SELECT ?1 UNION SELECT n.id FROM notes n JOIN line ON n.replaced_by = line.id)
                         SELECT n.id, n.source FROM line JOIN notes n ON n.id = line.id",
                    )?;
                    q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?
                };
                for (id, source) in earlier {
                    tx.execute(
                        "UPDATE notes SET state = 'forgotten', text = '', from_day = NULL, to_day = NULL WHERE id = ?1",
                        [id],
                    )?;
                    gone.push(format!("n{id}"));
                    if let Some(source) = source {
                        // The question and the answer both repeat the fact.
                        gone.extend(exchange(tx, source)?.iter().map(|m| format!("m{m}")));
                    }
                    forget_calls(tx, source)?;
                }
                gone.sort();
                gone.dedup();
                out.transcript = source.filter(|s| gone.contains(&format!("m{s}")));
            } else {
                let found: Option<(String, i64)> = tx
                    .query_row(
                        "SELECT m.text, m.conversation FROM messages m JOIN conversations c ON c.id = m.conversation
                         WHERE m.id = ?1 AND c.space = ?2",
                        [id, space],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                let Some((text, conversation)) = found else { return say(format!("there is no message m{id}")) };
                // A question and its answer usually repeat each other, so they
                // go together.
                let ids = exchange(tx, id)?;
                gone = ids.iter().map(|m| format!("m{m}")).collect();
                forget_calls(tx, Some(id))?;
                for m in ids {
                    // A title is the start of what someone said.
                    tx.execute(
                        "UPDATE conversations SET title = 'untitled' WHERE title <> '' AND (id = ?1 OR parent = ?1)
                         AND instr((SELECT text FROM messages WHERE id = ?2), title) = 1",
                        [conversation, m],
                    )?;
                    tx.execute("UPDATE messages SET text = '', state = 'forgotten' WHERE id = ?1", [m])?;
                    let mut q = tx.prepare_cached("SELECT id FROM notes WHERE source = ?1 AND state = 'current'")?;
                    out.notes.extend(q.query_map([m], |r| r.get::<_, i64>(0))?.collect::<Result<Vec<_>, _>>()?);
                }
                out.what = text;
            }
            for reference in &gone {
                if let Some(id) = reference.strip_prefix('m') {
                    tx.execute("DELETE FROM words WHERE rowid = ?1", [id])?;
                    tx.execute("UPDATE messages SET recall = 0 WHERE id = ?1", [id])?;
                } else {
                    tx.execute("DELETE FROM note_words WHERE rowid = ?1", [&reference[1..]])?;
                }
                let made: Vec<i64> = {
                    let mut q = tx.prepare_cached("SELECT derived FROM derived_from WHERE ref = ?1")?;
                    q.query_map([reference], |r| r.get(0))?.collect::<Result<_, _>>()?
                };
                for id in made {
                    tx.execute("DELETE FROM derived_from WHERE derived = ?1", [id])?;
                    out.summaries_dropped += tx.execute("DELETE FROM derived WHERE id = ?1", [id])?;
                }
            }
            out.gone = gone;
            Ok(out)
        })
    }

    /// Kept text. Its sources are itself, which stands for everything it was
    /// made from, and the last thing it was made from. So a long history costs
    /// nothing to carry along.
    pub fn derived(&self, conversation: i64, key: &str) -> Result<Option<Derived>> {
        let found = self.db().query_row(
            "SELECT id, text, last FROM derived WHERE conversation = ?1 AND key = ?2",
            params![conversation, key],
            |r| Ok(Derived { sources: vec![format!("d{}", r.get::<_, i64>(0)?), r.get(2)?], text: r.get(1)? }),
        );
        Ok(found.optional()?)
    }

    pub fn keep_derived(&self, conversation: i64, key: &str, derived: &Derived) -> Result<()> {
        self.write(|tx| {
            let old: Option<i64> = tx
                .query_row(
                    "SELECT id FROM derived WHERE conversation = ?1 AND key = ?2",
                    params![conversation, key],
                    |r| r.get(0),
                )
                .optional()?;
            let itself = old.map(|id| format!("d{id}"));
            let extends = itself.is_some() && derived.sources.iter().any(|s| Some(s) == itself.as_ref());
            if derived.sources.iter().any(|s| s.starts_with('d') && Some(s) != itself.as_ref()) {
                return say("something this was made from was forgotten meanwhile");
            }
            if let (Some(old), false) = (old, extends) {
                tx.execute("DELETE FROM derived_from WHERE derived = ?1", [old])?;
                tx.execute("DELETE FROM derived WHERE id = ?1", [old])?;
            }
            let last = derived.sources.last().map_or("", String::as_str);
            let id: i64 = tx.query_row(
                "INSERT INTO derived (conversation, key, text, last) VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT (conversation, key) DO UPDATE SET text = excluded.text, last = excluded.last RETURNING id",
                params![conversation, key, derived.text, last],
                |r| r.get(0),
            )?;
            let mut add = tx.prepare_cached("INSERT OR IGNORE INTO derived_from VALUES (?1, ?2)")?;
            for source in derived.sources.iter().filter(|s| !s.starts_with('d')) {
                add.execute(params![source, id])?;
            }
            Ok(())
        })
    }

    /// What a reference in a trace stands for.
    pub fn describe(&self, space: i64, reference: &str) -> String {
        let text = match split_ref(reference) {
            Some(('n', id)) => {
                self.note(space, id).map(|n| if n.state == "forgotten" { "(forgotten)".into() } else { n.text })
            }
            Some((_, id)) => self.message_text(space, id),
            None => self
                .db()
                .query_row(
                    "SELECT '(a summary of ' || COUNT(*) || ' earlier messages) ' || d.text
                     FROM derived d JOIN derived_from f ON f.derived = d.id JOIN conversations c ON c.id = d.conversation
                     WHERE 'd' || d.id = ?1 AND c.space = ?2 GROUP BY d.id",
                    params![reference, space],
                    |r| r.get(0),
                )
                .map_err(Into::into),
        };
        text.unwrap_or_else(|_| "(gone)".into())
    }

    /// Whether a summary was made from this message.
    pub fn is_behind(&self, summary: &str, reference: &str) -> Result<bool> {
        let sql = "SELECT EXISTS (SELECT 1 FROM derived_from WHERE ref = ?1 AND 'd' || derived = ?2)";
        Ok(self.db().query_row(sql, [reference, summary], |r| r.get(0))?)
    }

    // Turns and calls

    /// Begin a turn with what the person said. Returns the turn and message.
    pub fn begin_turn(&self, conversation: i64, text: &str) -> Result<(i64, i64)> {
        self.write(|tx| {
            tx.prepare_cached(
                "INSERT INTO turns (conversation, state, process, started) VALUES (?1, 'running', ?2, ?3)",
            )?
            .execute(params![conversation, self.process, self.now()])?;
            let turn = tx.last_insert_rowid();
            let said = NewMessage { conversation, turn: Some(turn), kind: Kind::Said, text, state: "whole" };
            Ok((turn, self.insert_message(tx, &said)?))
        })
    }
    /// Record a stop. From this commit on, the turn can authorize nothing new.
    pub fn stop_turn(&self, turn: i64) -> Result<()> {
        self.write(|tx| {
            tx.execute("UPDATE turns SET stopped = 1 WHERE id = ?1", [turn])?;
            Ok(())
        })
    }
    /// Keep the reply, if there is one, and the account of the turn together.
    pub fn end_turn(
        &self,
        turn: i64,
        reply: Option<NewMessage<'_>>,
        state: &str,
        report: &impl Serialize,
    ) -> Result<()> {
        self.write(|tx| {
            if let Some(reply) = reply {
                self.insert_message(tx, &reply)?;
            }
            tx.prepare_cached("UPDATE turns SET state = ?2, ended = ?3, report = ?4 WHERE id = ?1")?
                .execute(params![turn, state, self.now(), serde_json::to_string(report).unwrap_or_default()])?;
            // Calls nobody waited for, such as a stopped program's.
            tx.prepare_cached("UPDATE calls SET state = 'abandoned' WHERE turn = ?1 AND state = 'running'")?
                .execute([turn])?;
            Ok(())
        })
    }
    /// `(tool, via, state)` for each call a turn made, in order. This is kept
    /// as it happens, so it is there after a crash when the report is not.
    pub fn calls(&self, turn: i64) -> Result<Vec<(String, String, String)>> {
        let db = self.db();
        let mut q = db.prepare("SELECT tool, via, state FROM calls WHERE turn = ?1 ORDER BY id")?;
        let rows = q.query_map([turn], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }
    pub fn report(&self, turn: Option<i64>) -> Result<Option<(i64, String, String)>> {
        let found = self.db().query_row(
            "SELECT id, state, COALESCE(report, '{}') FROM turns WHERE (?1 IS NULL AND report IS NOT NULL) OR id = ?1 ORDER BY id DESC LIMIT 1",
            [turn],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        );
        Ok(found.optional()?)
    }
    /// Turns that ended because the process did, not shown to the owner yet.
    pub fn lost_turns(&self) -> Result<Vec<(i64, i64)>> {
        self.write(|tx| {
            let rows = {
                let mut q = tx.prepare("SELECT id, conversation FROM turns WHERE state = 'lost'")?;
                q.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<Vec<_>, _>>()?
            };
            tx.execute("UPDATE turns SET state = 'lost, shown' WHERE state = 'lost'", [])?;
            Ok(rows)
        })
    }

    pub fn begin_call(
        &self,
        turn: Option<i64>,
        parent: Option<i64>,
        via: &str,
        tool: &str,
        arguments: &str,
    ) -> Result<i64> {
        let db = self.db();
        db.execute(
            "INSERT INTO calls (turn, parent, via, tool, arguments, state, at) VALUES (?1, ?2, ?3, ?4, ?5, 'running', ?6)",
            params![turn, parent, via, tool, arguments, self.now()],
        )?;
        Ok(db.last_insert_rowid())
    }
    pub fn end_call(&self, call: i64, state: &str, bytes: usize, note: Option<&str>, ms: u64) -> Result<()> {
        self.db().execute(
            "UPDATE calls SET state = ?2, bytes = ?3, note = ?4, ms = ?5 WHERE id = ?1",
            params![call, state, bytes as i64, note, ms as i64],
        )?;
        Ok(())
    }

    // Spending

    /// Set aside tokens before a request. Several processes share the limit.
    pub fn reserve(&self, limit: Option<u64>, tokens: u64) -> Result<i64> {
        let day = self.day();
        self.count(|tx| {
            if let Some(limit) = limit {
                let (spent, held): (i64, i64) = tx.query_row(
                    "SELECT COALESCE(SUM(tokens * settled), 0), COALESCE(SUM(tokens * (1 - settled)), 0) FROM spending WHERE day = ?1",
                    [&day],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?;
                if nib_gate::reserve(limit, spent.max(0) as u64, held.max(0) as u64, tokens).is_none() {
                    return say(format!(
                        "today's limit of {limit} tokens would be passed ({spent} used, {held} set aside, about {tokens} needed)"
                    ));
                }
            }
            tx.prepare_cached("INSERT INTO spending (day, tokens, settled, process) VALUES (?1, ?2, 0, ?3)")?.execute(params![day, tokens as i64, self.process])?;
            Ok(tx.last_insert_rowid())
        })
    }
    pub fn settle(&self, reservation: i64, tokens: u64) -> Result<()> {
        self.count(|tx| {
            tx.prepare_cached("UPDATE spending SET tokens = ?2, settled = 1 WHERE id = ?1")?
                .execute(params![reservation, tokens as i64])?;
            Ok(())
        })
    }
    pub fn spent_today(&self) -> Result<u64> {
        let day = self.day();
        let n: i64 =
            self.db().query_row("SELECT COALESCE(SUM(tokens), 0) FROM spending WHERE day = ?1", [day], |r| r.get(0))?;
        Ok(n.max(0) as u64)
    }

    // Channels

    /// True the first time a delivery key is seen. Channels redeliver.
    pub fn first_time(&self, via: &str, key: &str) -> Result<bool> {
        let db = self.db();
        let new = db.execute("INSERT OR IGNORE INTO seen VALUES (?1, ?2, ?3)", params![via, key, self.now()])? == 1;
        Ok(new)
    }

    /// The chat paired with a space on another service, if there is one.
    pub fn linked_chat(&self, via: &str, space: i64) -> Result<Option<String>> {
        let sql = "SELECT chat FROM links WHERE via = ?1 AND space = ?2 ORDER BY created LIMIT 1";
        Ok(self.db().query_row(sql, params![via, space], |r| r.get(0)).optional()?)
    }

    pub fn message_text(&self, space: i64, id: i64) -> Result<String> {
        let sql = "SELECT m.text FROM messages m JOIN conversations c ON c.id = m.conversation WHERE m.id = ?1 AND c.space = ?2";
        Ok(self.db().query_row(sql, [id, space], |r| r.get(0))?)
    }

    /// Whether a note or message existed before a turn began.
    pub fn known_before(&self, space: i64, reference: &str, turn: i64) -> Result<bool> {
        let (sql, id) = match split_ref(reference) {
            Some(('n', id)) => (
                "SELECT n.source IS NULL AND n.at <= t.started OR n.source IN (SELECT id FROM messages WHERE turn < t.id)
                 FROM notes n, turns t WHERE n.id = ?1 AND n.space = ?2 AND t.id = ?3",
                id,
            ),
            Some((_, id)) => (
                "SELECT m.turn < ?3 FROM messages m JOIN conversations c ON c.id = m.conversation
                 WHERE m.id = ?1 AND c.space = ?2",
                id,
            ),
            None => return Ok(false),
        };
        Ok(self.db().query_row(sql, [id, space, turn], |r| r.get(0)).optional()?.unwrap_or(false))
    }

    /// Copy the database to a file while it is in use.
    pub fn backup(&self, to: &Path) -> Result<()> {
        if to.exists() {
            return say(format!("{} already exists", to.display()));
        }
        self.db().execute("VACUUM INTO ?1", [to.to_string_lossy()])?;
        owner_only(to);
        Connection::open(to)?.execute("INSERT INTO meta VALUES ('backup', '1')", [])?;
        Ok(())
    }
}

pub struct NewMessage<'a> {
    pub conversation: i64,
    pub turn: Option<i64>,
    pub kind: Kind,
    pub text: &'a str,
    pub state: &'a str,
}

/// Whether a file is a sound nib database this version can read.
pub(crate) fn check_copy(path: &Path) -> Result<(), String> {
    let not = |_| "is not a nib backup".to_string();
    let db = Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE).map_err(not)?;
    let fine: String = db.query_row("PRAGMA integrity_check", [], |r| r.get(0)).map_err(not)?;
    if fine != "ok" {
        return Err("is damaged".into());
    }
    let version: i64 = db.query_row("PRAGMA user_version", [], |r| r.get(0)).map_err(not)?;
    if version > SCHEMA_VERSION {
        return Err(format!("was written by a newer version (format {version}, this one reads {SCHEMA_VERSION})"));
    }
    db.query_row("SELECT COUNT(*) FROM spaces, notes, reminders, grants WHERE 0", [], |_| Ok(())).map_err(not)
}

const NOTE: &str = "SELECT id, text, from_day, to_day, source, state, replaced_by, day FROM notes";

fn read_note(r: &Row<'_>) -> rusqlite::Result<Note> {
    Ok(Note {
        id: r.get(0)?,
        text: r.get(1)?,
        days: r.get::<_, Option<String>>(2)?.zip(r.get::<_, Option<String>>(3)?),
        source: r.get(4)?,
        state: r.get(5)?,
        replaced_by: r.get(6)?,
        day: r.get(7)?,
    })
}

fn note_passage(r: &Row<'_>) -> rusqlite::Result<Passage> {
    Ok(Passage {
        id: format!("n{}", r.get::<_, i64>(0)?),
        kind: Kind::Note,
        at: r.get(1)?,
        day: r.get(2)?,
        text: r.get(3)?,
        days: r.get::<_, Option<String>>(4)?.zip(r.get::<_, Option<String>>(5)?),
    })
}

fn message_passage(r: &Row<'_>) -> rusqlite::Result<Passage> {
    let kind = if r.get::<_, String>(1)? == "replied" { Kind::Replied } else { Kind::Said };
    let mut text: String = r.get(4)?;
    if r.get::<_, String>(5)? == "interrupted" {
        text.push_str(" [interrupted here]");
    }
    Ok(Passage { id: format!("m{}", r.get::<_, i64>(0)?), kind, at: r.get(2)?, day: r.get(3)?, text, days: None })
}

/// A message and the others from the same turn.
fn exchange(tx: &Transaction<'_>, message: i64) -> Result<Vec<i64>> {
    let mut q = tx.prepare(
        "SELECT id FROM messages WHERE id = ?1 OR turn = (SELECT turn FROM messages WHERE id = ?1 AND turn IS NOT NULL)",
    )?;
    Ok(q.query_map([message], |r| r.get(0))?.collect::<Result<_, _>>()?)
}

/// Tool arguments repeat what was said. Keep that a call was made, not its text.
fn forget_calls(tx: &Transaction<'_>, message: Option<i64>) -> Result<()> {
    let sql = "UPDATE calls SET arguments = '(forgotten)', note = NULL
               WHERE turn = (SELECT turn FROM messages WHERE id = ?1 AND turn IS NOT NULL)";
    tx.execute(sql, [message])?;
    Ok(())
}

/// `n3` is note 3 and `m12` is message 12.
/// The words worth searching for, as a query that matches any of them.
fn terms(text: &str) -> Option<String> {
    let terms: Vec<String> = text
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() > 1 && !COMMON.contains(&w.to_lowercase().as_str()))
        .take(24)
        .map(|w| format!("\"{w}\""))
        .collect();
    (!terms.is_empty()).then(|| terms.join(" OR "))
}

pub fn split_ref(reference: &str) -> Option<(char, i64)> {
    let kind = reference.chars().next().filter(|c| matches!(c, 'n' | 'm'))?;
    Some((kind, reference[1..].parse().ok()?))
}

fn pairs(tx: &Transaction<'_>, sql: &str) -> Result<Vec<(i64, String)>> {
    let mut q = tx.prepare(sql)?;
    let rows = q.query_map([], |r| Ok((r.get(0)?, r.get::<_, Option<String>>(1)?.unwrap_or_default())))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Words that match everything and mean nothing in a search.
const COMMON: &[&str] = &[
    "the", "and", "for", "are", "was", "were", "is", "am", "to", "of", "in", "on", "at", "it", "do", "did", "does",
    "what", "when", "where", "who", "which", "how", "why", "my", "me", "we", "our", "you", "your", "an", "be", "with",
    "that", "this", "have", "has", "had", "can", "will", "would", "about", "from", "or", "so", "if", "going",
];

pub fn unique() -> String {
    use std::hash::{BuildHasher, Hasher, RandomState};
    let mut out = String::new();
    for _ in 0..2 {
        out.push_str(&format!("{:016x}", RandomState::new().build_hasher().finish()));
    }
    out[..20].to_string()
}

#[cfg(unix)]
pub(crate) fn private_dir(path: &Path) -> std::io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    std::fs::DirBuilder::new().recursive(true).mode(0o700).create(path)
}
#[cfg(not(unix))]
pub(crate) fn private_dir(path: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(path)
}

pub fn owner_only(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
    }
    #[cfg(not(unix))]
    let _ = path;
}
