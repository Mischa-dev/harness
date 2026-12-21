//! Durable local state in one SQLite file. Every row that holds personal data
//! is tied to an identity; queries always filter by it.

use crate::approval::{self, Binding, Contender, Decision, Grant, GrantStatus};
use rusqlite::{Connection, OptionalExtension, TransactionBehavior, params};
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use tern_model::{Message, Role};

pub struct Store {
    pub conn: Connection,
}

/// One edit of a note: (old text, new text, time, kind of change).
pub type NoteChange = (Option<String>, Option<String>, i64, String);

pub type Res<T> = Result<T, String>;

fn e(x: rusqlite::Error) -> String {
    x.to_string()
}

const SCHEMA: &str = r#"
PRAGMA journal_mode=WAL;
PRAGMA synchronous=FULL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS conversations(
  id INTEGER PRIMARY KEY, identity TEXT NOT NULL, title TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
  id INTEGER PRIMARY KEY, conversation INTEGER NOT NULL REFERENCES conversations(id),
  role TEXT NOT NULL, parts TEXT NOT NULL, text TEXT NOT NULL, local_date TEXT NOT NULL,
  created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation, id);
CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY, identity TEXT NOT NULL, text TEXT NOT NULL, source TEXT NOT NULL,
  local_date TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'current');
CREATE TABLE IF NOT EXISTS note_history(
  note INTEGER NOT NULL, old_text TEXT, new_text TEXT, at INTEGER NOT NULL, change TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS turns(
  id INTEGER PRIMARY KEY, conversation INTEGER, identity TEXT NOT NULL, at INTEGER NOT NULL,
  strategy TEXT NOT NULL, driver TEXT NOT NULL, destination TEXT NOT NULL, plan TEXT NOT NULL,
  request TEXT NOT NULL, status TEXT NOT NULL, model_calls INTEGER, tool_calls INTEGER,
  input_tokens INTEGER, output_tokens INTEGER, harness_us INTEGER, first_request_us INTEGER,
  total_ms INTEGER, receipts TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS reminders(
  id INTEGER PRIMARY KEY, identity TEXT NOT NULL, text TEXT NOT NULL, due_at INTEGER NOT NULL,
  tz TEXT NOT NULL, channel TEXT NOT NULL, target TEXT NOT NULL,
  status TEXT NOT NULL, created INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS deliveries(
  id INTEGER PRIMARY KEY, reminder INTEGER NOT NULL REFERENCES reminders(id),
  channel TEXT NOT NULL, target TEXT NOT NULL, idem_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL, updated INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS grants(
  id INTEGER PRIMARY KEY, identity TEXT NOT NULL, action TEXT NOT NULL, recipient TEXT NOT NULL,
  payload TEXT NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL,
  run TEXT NOT NULL, created INTEGER NOT NULL, consumed_at INTEGER);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS links(
  channel TEXT NOT NULL, external_id TEXT NOT NULL, identity TEXT NOT NULL, created INTEGER NOT NULL,
  PRIMARY KEY(channel, external_id));
CREATE TABLE IF NOT EXISTS seen_events(channel TEXT NOT NULL, event_id TEXT NOT NULL, at INTEGER NOT NULL,
  PRIMARY KEY(channel, event_id));
CREATE TABLE IF NOT EXISTS pairing(code TEXT PRIMARY KEY, channel TEXT NOT NULL, identity TEXT NOT NULL, expires_at INTEGER NOT NULL);
"#;

#[derive(Clone, Debug, Serialize)]
pub struct Note {
    pub id: i64,
    pub identity: String,
    pub text: String,
    pub source: String,
    pub local_date: String,
    pub created: i64,
    pub updated: i64,
    pub status: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct StoredMessage {
    pub id: i64,
    pub role: Role,
    pub message: Message,
    pub local_date: String,
    pub created: i64,
}

#[derive(Clone, Debug, Serialize)]
pub struct Reminder {
    pub id: i64,
    pub identity: String,
    pub text: String,
    pub due_at: i64,
    pub tz: String,
    pub channel: String,
    pub target: String,
    pub status: String,
    pub detail: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct Delivery {
    pub id: i64,
    pub reminder: i64,
    pub channel: String,
    pub target: String,
    pub idem_key: String,
    pub state: String,
    pub detail: String,
}

impl Store {
    pub fn open(path: &Path) -> Res<Store> {
        if let Some(d) = path.parent() {
            std::fs::create_dir_all(d).map_err(|x| x.to_string())?;
        }
        let conn = Connection::open(path).map_err(e)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))
            .map_err(e)?;
        conn.execute_batch(SCHEMA).map_err(e)?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o600));
        }
        Ok(Store { conn })
    }

    pub fn memory() -> Res<Store> {
        let conn = Connection::open_in_memory().map_err(e)?;
        conn.execute_batch(SCHEMA).map_err(e)?;
        Ok(Store { conn })
    }

    // ---- settings
    pub fn setting(&self, key: &str) -> Option<String> {
        self.conn
            .query_row("SELECT value FROM settings WHERE key=?", [key], |r| {
                r.get(0)
            })
            .optional()
            .ok()
            .flatten()
    }
    pub fn set_setting(&self, key: &str, value: &str) -> Res<()> {
        self.conn
            .execute("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", params![key, value])
            .map_err(e)?;
        Ok(())
    }

    // ---- conversations
    pub fn new_conversation(&self, identity: &str, now: i64) -> Res<i64> {
        self.conn
            .execute(
                "INSERT INTO conversations(identity,created,updated) VALUES(?,?,?)",
                params![identity, now, now],
            )
            .map_err(e)?;
        Ok(self.conn.last_insert_rowid())
    }
    pub fn latest_conversation(&self, identity: &str) -> Option<i64> {
        self.conn
            .query_row("SELECT id FROM conversations WHERE identity=? ORDER BY updated DESC, id DESC LIMIT 1", [identity], |r| r.get(0))
            .optional()
            .ok()
            .flatten()
    }
    pub fn conversation_owner(&self, id: i64) -> Option<String> {
        self.conn
            .query_row("SELECT identity FROM conversations WHERE id=?", [id], |r| {
                r.get(0)
            })
            .optional()
            .ok()
            .flatten()
    }
    pub fn conversations(&self, identity: &str) -> Res<Vec<(i64, String, i64, i64)>> {
        let mut st = self
            .conn
            .prepare(
                "SELECT c.id, COALESCE((SELECT text FROM messages m WHERE m.conversation=c.id AND role='user' ORDER BY id LIMIT 1),''), c.updated,
                 (SELECT COUNT(*) FROM messages m WHERE m.conversation=c.id) FROM conversations c WHERE identity=? ORDER BY updated DESC LIMIT 50",
            )
            .map_err(e)?;
        let rows = st
            .query_map([identity], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
            })
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    // ---- messages
    pub fn append(&self, conv: i64, m: &Message, local_date: &str, now: i64) -> Res<i64> {
        let role = match m.role {
            Role::User => "user",
            Role::Assistant => "assistant",
        };
        let parts = serde_json::to_string(&m.parts).map_err(|x| x.to_string())?;
        self.conn
            .execute(
                "INSERT INTO messages(conversation,role,parts,text,local_date,created) VALUES(?,?,?,?,?,?)",
                params![conv, role, parts, m.text(), local_date, now],
            )
            .map_err(e)?;
        let id = self.conn.last_insert_rowid();
        self.conn
            .execute(
                "UPDATE conversations SET updated=? WHERE id=?",
                params![now, conv],
            )
            .map_err(e)?;
        Ok(id)
    }
    fn row_msg(r: &rusqlite::Row) -> rusqlite::Result<StoredMessage> {
        let role: String = r.get(1)?;
        let role = if role == "user" {
            Role::User
        } else {
            Role::Assistant
        };
        let parts: String = r.get(2)?;
        let parts = serde_json::from_str(&parts).unwrap_or_default();
        Ok(StoredMessage {
            id: r.get(0)?,
            role,
            message: Message { role, parts },
            local_date: r.get(3)?,
            created: r.get(4)?,
        })
    }
    /// Messages in a conversation, oldest first: the `limit` messages preceding the `skip` newest.
    pub fn messages(&self, conv: i64, skip: usize, limit: usize) -> Res<Vec<StoredMessage>> {
        let mut st = self
            .conn
            .prepare("SELECT id,role,parts,local_date,created FROM messages WHERE conversation=? ORDER BY id DESC LIMIT ? OFFSET ?")
            .map_err(e)?;
        let mut v: Vec<StoredMessage> = st
            .query_map(params![conv, limit as i64, skip as i64], Self::row_msg)
            .map_err(e)?
            .collect::<Result<_, _>>()
            .map_err(e)?;
        v.reverse();
        Ok(v)
    }
    pub fn message_count(&self, conv: i64) -> usize {
        self.conn
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE conversation=?",
                [conv],
                |r| r.get::<_, i64>(0),
            )
            .unwrap_or(0) as usize
    }
    pub fn search_messages(
        &self,
        conv: i64,
        terms: &[String],
        limit: usize,
    ) -> Res<Vec<StoredMessage>> {
        if terms.is_empty() {
            return Ok(vec![]);
        }
        let mut sql = String::from(
            "SELECT id,role,parts,local_date,created FROM messages WHERE conversation=?1 AND (",
        );
        for i in 0..terms.len() {
            if i > 0 {
                sql.push_str(" OR ");
            }
            sql.push_str(&format!("lower(text) LIKE ?{}", i + 2));
        }
        sql.push_str(&format!(") ORDER BY id DESC LIMIT {limit}"));
        let mut st = self.conn.prepare(&sql).map_err(e)?;
        let mut p: Vec<Box<dyn rusqlite::ToSql>> = vec![Box::new(conv)];
        for t in terms {
            p.push(Box::new(format!(
                "%{}%",
                t.to_lowercase().replace(['%', '_'], "")
            )));
        }
        let rows = st
            .query_map(rusqlite::params_from_iter(p.iter()), Self::row_msg)
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    // ---- notes
    pub fn add_note(
        &self,
        identity: &str,
        text: &str,
        source: &str,
        local_date: &str,
        now: i64,
    ) -> Res<i64> {
        self.conn
            .execute(
                "INSERT INTO notes(identity,text,source,local_date,created,updated) VALUES(?,?,?,?,?,?)",
                params![identity, text, source, local_date, now, now],
            )
            .map_err(e)?;
        let id = self.conn.last_insert_rowid();
        self.conn
            .execute(
                "INSERT INTO note_history VALUES(?,NULL,?,?,'created')",
                params![id, text, now],
            )
            .map_err(e)?;
        Ok(id)
    }
    fn row_note(r: &rusqlite::Row) -> rusqlite::Result<Note> {
        Ok(Note {
            id: r.get(0)?,
            identity: r.get(1)?,
            text: r.get(2)?,
            source: r.get(3)?,
            local_date: r.get(4)?,
            created: r.get(5)?,
            updated: r.get(6)?,
            status: r.get(7)?,
        })
    }
    pub fn notes(&self, identity: &str, include_forgotten: bool) -> Res<Vec<Note>> {
        let sql = if include_forgotten {
            "SELECT id,identity,text,source,local_date,created,updated,status FROM notes WHERE identity=? ORDER BY id DESC"
        } else {
            "SELECT id,identity,text,source,local_date,created,updated,status FROM notes WHERE identity=? AND status='current' ORDER BY id DESC"
        };
        let mut st = self.conn.prepare(sql).map_err(e)?;
        let rows = st.query_map([identity], Self::row_note).map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }
    pub fn note(&self, identity: &str, id: i64) -> Res<Option<Note>> {
        self.conn
            .query_row("SELECT id,identity,text,source,local_date,created,updated,status FROM notes WHERE identity=? AND id=?", params![identity, id], Self::row_note)
            .optional()
            .map_err(e)
    }
    pub fn edit_note(&self, identity: &str, id: i64, text: &str, now: i64) -> Res<()> {
        let old = self
            .note(identity, id)?
            .ok_or_else(|| format!("no note {id}"))?;
        if old.status != "current" {
            return Err(format!("note {id} was forgotten; add a new note instead"));
        }
        self.conn
            .execute(
                "UPDATE notes SET text=?, updated=? WHERE id=? AND identity=?",
                params![text, now, id, identity],
            )
            .map_err(e)?;
        self.conn
            .execute(
                "INSERT INTO note_history VALUES(?,?,?,?,'edited')",
                params![id, old.text, text, now],
            )
            .map_err(e)?;
        Ok(())
    }
    /// Forget: the note leaves recall, and its text is erased from this database
    /// (history keeps only that a change happened).
    pub fn forget_note(&self, identity: &str, id: i64, now: i64) -> Res<()> {
        let n = self
            .conn
            .execute("UPDATE notes SET status='forgotten', text='', updated=? WHERE id=? AND identity=? AND status='current'", params![now, id, identity])
            .map_err(e)?;
        if n == 0 {
            return Err(format!("no current note {id}"));
        }
        self.conn
            .execute(
                "UPDATE note_history SET old_text=NULL, new_text=NULL WHERE note=?",
                [id],
            )
            .map_err(e)?;
        self.conn
            .execute(
                "INSERT INTO note_history VALUES(?,NULL,NULL,?,'forgotten')",
                params![id, now],
            )
            .map_err(e)?;
        Ok(())
    }
    pub fn note_history(&self, id: i64) -> Res<Vec<NoteChange>> {
        let mut st = self
            .conn
            .prepare(
                "SELECT old_text,new_text,at,change FROM note_history WHERE note=? ORDER BY rowid",
            )
            .map_err(e)?;
        let rows = st
            .query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    // ---- turn traces
    #[allow(clippy::too_many_arguments)]
    pub fn record_turn(
        &self,
        conv: Option<i64>,
        identity: &str,
        now: i64,
        strategy: &str,
        driver: &str,
        dest: &Value,
        plan: &Value,
        request: &Value,
        status: &str,
        stats: [i64; 7],
        receipts: &Value,
    ) -> Res<i64> {
        self.conn
            .execute(
                "INSERT INTO turns(conversation,identity,at,strategy,driver,destination,plan,request,status,model_calls,tool_calls,input_tokens,output_tokens,harness_us,first_request_us,total_ms,receipts)
                 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                params![conv, identity, now, strategy, driver, dest.to_string(), plan.to_string(), request.to_string(), status, stats[0], stats[1], stats[2], stats[3], stats[4], stats[5], stats[6], receipts.to_string()],
            )
            .map_err(e)?;
        Ok(self.conn.last_insert_rowid())
    }
    pub fn last_turns(&self, identity: &str, n: usize) -> Res<Vec<Value>> {
        let mut st = self
            .conn
            .prepare("SELECT id,at,strategy,driver,destination,plan,request,status,model_calls,tool_calls,input_tokens,output_tokens,harness_us,first_request_us,total_ms,receipts FROM turns WHERE identity=? ORDER BY id DESC LIMIT ?")
            .map_err(e)?;
        let rows = st
            .query_map(params![identity, n as i64], |r| {
                let j = |i: usize| -> rusqlite::Result<Value> { Ok(serde_json::from_str(&r.get::<_, String>(i)?).unwrap_or(Value::Null)) };
                Ok(serde_json::json!({
                    "id": r.get::<_, i64>(0)?, "at": r.get::<_, i64>(1)?, "strategy": r.get::<_, String>(2)?, "driver": r.get::<_, String>(3)?,
                    "destination": j(4)?, "plan": j(5)?, "request": j(6)?, "status": r.get::<_, String>(7)?,
                    "model_calls": r.get::<_, Option<i64>>(8)?, "tool_calls": r.get::<_, Option<i64>>(9)?,
                    "input_tokens": r.get::<_, Option<i64>>(10)?, "output_tokens": r.get::<_, Option<i64>>(11)?,
                    "harness_us": r.get::<_, Option<i64>>(12)?, "first_request_us": r.get::<_, Option<i64>>(13)?, "total_ms": r.get::<_, Option<i64>>(14)?,
                    "receipts": j(15)?,
                }))
            })
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    // ---- reminders and deliveries
    #[allow(clippy::too_many_arguments)]
    pub fn add_reminder(
        &self,
        identity: &str,
        text: &str,
        due_at: i64,
        tz: &str,
        channel: &str,
        target: &str,
        now: i64,
    ) -> Res<i64> {
        self.conn
            .execute(
                "INSERT INTO reminders(identity,text,due_at,tz,channel,target,status,created) VALUES(?,?,?,?,?,?,'scheduled',?)",
                params![identity, text, due_at, tz, channel, target, now],
            )
            .map_err(e)?;
        Ok(self.conn.last_insert_rowid())
    }
    fn row_rem(r: &rusqlite::Row) -> rusqlite::Result<Reminder> {
        Ok(Reminder {
            id: r.get(0)?,
            identity: r.get(1)?,
            text: r.get(2)?,
            due_at: r.get(3)?,
            tz: r.get(4)?,
            channel: r.get(5)?,
            target: r.get(6)?,
            status: r.get(7)?,
            detail: r.get(8)?,
        })
    }
    pub fn reminders(&self, identity: Option<&str>) -> Res<Vec<Reminder>> {
        let (sql, p): (&str, Vec<String>) = match identity {
            Some(i) => (
                "SELECT id,identity,text,due_at,tz,channel,target,status,detail FROM reminders WHERE identity=? ORDER BY due_at",
                vec![i.into()],
            ),
            None => (
                "SELECT id,identity,text,due_at,tz,channel,target,status,detail FROM reminders ORDER BY due_at",
                vec![],
            ),
        };
        let mut st = self.conn.prepare(sql).map_err(e)?;
        let rows = st
            .query_map(rusqlite::params_from_iter(p.iter()), Self::row_rem)
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }
    pub fn reminder(&self, id: i64) -> Res<Option<Reminder>> {
        self.conn
            .query_row("SELECT id,identity,text,due_at,tz,channel,target,status,detail FROM reminders WHERE id=?", [id], Self::row_rem)
            .optional()
            .map_err(e)
    }
    pub fn set_reminder_status(
        &self,
        identity: &str,
        id: i64,
        from: &[&str],
        to: &str,
        detail: &str,
    ) -> Res<bool> {
        let r = self
            .reminder(id)?
            .filter(|r| r.identity == identity)
            .ok_or_else(|| format!("no reminder {id}"))?;
        if !from.contains(&r.status.as_str()) {
            return Ok(false);
        }
        self.conn
            .execute(
                "UPDATE reminders SET status=?, detail=? WHERE id=?",
                params![to, detail, id],
            )
            .map_err(e)?;
        Ok(true)
    }
    pub fn update_reminder(
        &self,
        identity: &str,
        id: i64,
        text: Option<&str>,
        due_at: Option<i64>,
        channel: Option<(&str, &str)>,
    ) -> Res<()> {
        let r = self
            .reminder(id)?
            .filter(|r| r.identity == identity)
            .ok_or_else(|| format!("no reminder {id}"))?;
        if r.status != "scheduled" && r.status != "paused" {
            return Err(format!(
                "reminder {id} is {} and can no longer be changed",
                r.status
            ));
        }
        let (ch, tg) = channel
            .map(|(a, b)| (a.to_string(), b.to_string()))
            .unwrap_or((r.channel, r.target));
        self.conn
            .execute(
                "UPDATE reminders SET text=?, due_at=?, channel=?, target=? WHERE id=?",
                params![
                    text.unwrap_or(&r.text),
                    due_at.unwrap_or(r.due_at),
                    ch,
                    tg,
                    id
                ],
            )
            .map_err(e)?;
        Ok(())
    }
    /// Reminders due now, in order.
    pub fn due(&self, now: i64) -> Res<Vec<Reminder>> {
        let mut st = self
            .conn
            .prepare("SELECT id,identity,text,due_at,tz,channel,target,status,detail FROM reminders WHERE status='scheduled' AND due_at<=? ORDER BY due_at")
            .map_err(e)?;
        let rows = st.query_map([now], Self::row_rem).map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    /// Journal: reserve a delivery before touching the destination. Returns the
    /// delivery, or None if one already exists for this reminder (never a second).
    pub fn begin_delivery(&self, r: &Reminder, now: i64) -> Res<Option<Delivery>> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        let key = format!("tern-rem-{}", r.id);
        let n = tx
            .execute(
                "INSERT OR IGNORE INTO deliveries(reminder,channel,target,idem_key,state,updated) VALUES(?,?,?,?,'reserved',?)",
                params![r.id, r.channel, r.target, key, now],
            )
            .map_err(e)?;
        if n == 0 {
            return Ok(None);
        }
        tx.execute(
            "UPDATE reminders SET status='sending' WHERE id=? AND status='scheduled'",
            [r.id],
        )
        .map_err(e)?;
        tx.commit().map_err(e)?;
        self.delivery_for(r.id)
    }
    /// Durably record that the destination is about to be contacted.
    pub fn mark_dispatching(&self, reminder: i64, now: i64) -> Res<()> {
        self.conn.execute("UPDATE deliveries SET state='dispatching', updated=? WHERE reminder=? AND state='reserved'", params![now, reminder]).map_err(e)?;
        Ok(())
    }
    /// Undo a reservation whose destination was never contacted.
    pub fn release_reservation(&self, reminder: i64) -> Res<()> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        tx.execute(
            "DELETE FROM deliveries WHERE reminder=? AND state='reserved'",
            [reminder],
        )
        .map_err(e)?;
        tx.execute(
            "UPDATE reminders SET status='scheduled' WHERE id=? AND status='sending'",
            [reminder],
        )
        .map_err(e)?;
        tx.commit().map_err(e)
    }
    pub fn delivery_for(&self, reminder: i64) -> Res<Option<Delivery>> {
        self.conn
            .query_row("SELECT id,reminder,channel,target,idem_key,state,detail FROM deliveries WHERE reminder=?", [reminder], |r| {
                Ok(Delivery { id: r.get(0)?, reminder: r.get(1)?, channel: r.get(2)?, target: r.get(3)?, idem_key: r.get(4)?, state: r.get(5)?, detail: r.get(6)? })
            })
            .optional()
            .map_err(e)
    }
    pub fn finish_delivery(
        &self,
        reminder: i64,
        state: &str,
        rem_status: &str,
        detail: &str,
        now: i64,
    ) -> Res<()> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        tx.execute(
            "UPDATE deliveries SET state=?, detail=?, updated=? WHERE reminder=?",
            params![state, detail, now, reminder],
        )
        .map_err(e)?;
        tx.execute(
            "UPDATE reminders SET status=?, detail=? WHERE id=?",
            params![rem_status, detail, reminder],
        )
        .map_err(e)?;
        tx.commit().map_err(e)
    }
    /// Deliveries that were in flight when the process last stopped.
    pub fn in_flight(&self) -> Res<Vec<Delivery>> {
        let mut st = self.conn.prepare("SELECT id,reminder,channel,target,idem_key,state,detail FROM deliveries WHERE state IN ('reserved','dispatching')").map_err(e)?;
        let rows = st
            .query_map([], |r| {
                Ok(Delivery {
                    id: r.get(0)?,
                    reminder: r.get(1)?,
                    channel: r.get(2)?,
                    target: r.get(3)?,
                    idem_key: r.get(4)?,
                    state: r.get(5)?,
                    detail: r.get(6)?,
                })
            })
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }
    /// The owner resolves an unresolved delivery: either mark it delivered or
    /// explicitly allow one more attempt.
    pub fn resolve_unresolved(
        &self,
        identity: &str,
        reminder: i64,
        resend: bool,
        now: i64,
    ) -> Res<()> {
        let r = self
            .reminder(reminder)?
            .filter(|r| r.identity == identity)
            .ok_or("no such reminder")?;
        if r.status != "unresolved" {
            return Err(format!(
                "reminder {reminder} is {}, not unresolved",
                r.status
            ));
        }
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        if resend {
            tx.execute("DELETE FROM deliveries WHERE reminder=?", [reminder])
                .map_err(e)?;
            tx.execute("UPDATE reminders SET status='scheduled', due_at=?, detail='resend chosen by owner' WHERE id=?", params![now, reminder]).map_err(e)?;
        } else {
            tx.execute("UPDATE deliveries SET state='delivered', detail='confirmed by owner', updated=? WHERE reminder=?", params![now, reminder]).map_err(e)?;
            tx.execute(
                "UPDATE reminders SET status='delivered', detail='confirmed by owner' WHERE id=?",
                [reminder],
            )
            .map_err(e)?;
        }
        tx.commit().map_err(e)
    }

    // ---- one-use grants
    #[allow(clippy::too_many_arguments)]
    pub fn create_grant(
        &self,
        identity: &str,
        action: &str,
        recipient: &str,
        payload: &str,
        expires_at: i64,
        run: &str,
        now: i64,
    ) -> Res<i64> {
        self.conn
            .execute(
                "INSERT INTO grants(identity,action,recipient,payload,expires_at,status,run,created) VALUES(?,?,?,?,?,'open',?,?)",
                params![identity, action, recipient, payload, expires_at, run, now],
            )
            .map_err(e)?;
        Ok(self.conn.last_insert_rowid())
    }

    /// The real transaction boundary: read the grant, run [`approval::decide`],
    /// write the result, all under an IMMEDIATE transaction so contenders in
    /// any process are serialized by SQLite's write lock.
    pub fn contend_grant(&mut self, grant: i64, c: GrantContender<'_>, now: i64) -> Res<Decision> {
        let tx = self
            .conn
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(e)?;
        let row: Option<(String, String, String, String, i64)> = tx
            .query_row(
                "SELECT status,action,recipient,payload,expires_at FROM grants WHERE id=?",
                [grant],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
            )
            .optional()
            .map_err(e)?;
        let Some((status, action, recipient, payload, expires_at)) = row else {
            return Err(format!("no grant {grant}"));
        };
        let status = match status.as_str() {
            "open" => GrantStatus::Open,
            "consumed" => GrantStatus::Consumed,
            "stopped" => GrantStatus::Stopped,
            _ => GrantStatus::Revoked,
        };
        let g = Grant {
            status,
            binding: Binding {
                action: approval::h(&action),
                recipient: approval::h(&recipient),
                payload: approval::h(&payload),
            },
            expires_at,
        };
        let contender = match c {
            GrantContender::Accept {
                action: a,
                recipient: r,
                payload: p,
            } => {
                // Compare full values too, so a hash collision cannot widen a grant.
                let exact = a == action && r == recipient && p == payload;
                let mut b = Binding {
                    action: approval::h(a),
                    recipient: approval::h(r),
                    payload: approval::h(p),
                };
                if !exact && b == g.binding {
                    b.action = !b.action; // a hash collision is still a mismatch
                }
                Contender::Accept { binding: b, now }
            }
            GrantContender::Stop => Contender::Stop,
            GrantContender::Revoke => Contender::Revoke,
        };
        let (g2, d) = approval::decide(g, contender);
        let s = match g2.status {
            GrantStatus::Open => "open",
            GrantStatus::Consumed => "consumed",
            GrantStatus::Stopped => "stopped",
            GrantStatus::Revoked => "revoked",
        };
        tx.execute("UPDATE grants SET status=?, consumed_at=CASE WHEN ?='consumed' AND consumed_at IS NULL THEN ? ELSE consumed_at END WHERE id=?", params![s, s, now, grant])
            .map_err(e)?;
        tx.commit().map_err(e)?;
        Ok(d)
    }
    pub fn grant_status(&self, grant: i64) -> Res<String> {
        self.conn
            .query_row("SELECT status FROM grants WHERE id=?", [grant], |r| {
                r.get(0)
            })
            .map_err(e)
    }
    pub fn grants_for_run(&self, run: &str) -> Res<Vec<i64>> {
        let mut st = self
            .conn
            .prepare("SELECT id FROM grants WHERE run=? AND status='open'")
            .map_err(e)?;
        let rows = st.query_map([run], |r| r.get(0)).map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }

    // ---- links between external accounts and identities
    pub fn link(&self, channel: &str, external: &str) -> Option<String> {
        self.conn
            .query_row(
                "SELECT identity FROM links WHERE channel=? AND external_id=?",
                params![channel, external],
                |r| r.get(0),
            )
            .optional()
            .ok()
            .flatten()
    }
    pub fn links(&self, channel: &str) -> Res<Vec<(String, String)>> {
        let mut st = self
            .conn
            .prepare("SELECT external_id, identity FROM links WHERE channel=?")
            .map_err(e)?;
        let rows = st
            .query_map([channel], |r| Ok((r.get(0)?, r.get(1)?)))
            .map_err(e)?;
        rows.collect::<Result<_, _>>().map_err(e)
    }
    pub fn unlink_channel(&self, channel: &str) -> Res<usize> {
        self.conn
            .execute("DELETE FROM links WHERE channel=?", [channel])
            .map_err(e)
    }
    pub fn create_pairing(
        &self,
        code: &str,
        channel: &str,
        identity: &str,
        expires_at: i64,
    ) -> Res<()> {
        self.conn
            .execute("DELETE FROM pairing WHERE channel=?", [channel])
            .map_err(e)?;
        self.conn
            .execute(
                "INSERT INTO pairing VALUES(?,?,?,?)",
                params![code, channel, identity, expires_at],
            )
            .map_err(e)?;
        Ok(())
    }
    /// Consume a pairing code once. Returns the identity it binds to.
    pub fn redeem_pairing(
        &self,
        code: &str,
        channel: &str,
        external: &str,
        now: i64,
    ) -> Res<Option<String>> {
        let tx = self.conn.unchecked_transaction().map_err(e)?;
        let id: Option<String> = tx
            .query_row(
                "SELECT identity FROM pairing WHERE code=? AND channel=? AND expires_at>?",
                params![code, channel, now],
                |r| r.get(0),
            )
            .optional()
            .map_err(e)?;
        if let Some(i) = &id {
            tx.execute("DELETE FROM pairing WHERE code=?", [code])
                .map_err(e)?;
            tx.execute(
                "INSERT OR REPLACE INTO links VALUES(?,?,?,?)",
                params![channel, external, i, now],
            )
            .map_err(e)?;
        }
        tx.commit().map_err(e)?;
        Ok(id)
    }
    /// True the first time an event id is seen on a channel (redelivery guard).
    pub fn first_sighting(&self, channel: &str, event: &str, now: i64) -> Res<bool> {
        let n = self
            .conn
            .execute(
                "INSERT OR IGNORE INTO seen_events VALUES(?,?,?)",
                params![channel, event, now],
            )
            .map_err(e)?;
        Ok(n == 1)
    }
}

pub enum GrantContender<'a> {
    Accept {
        action: &'a str,
        recipient: &'a str,
        payload: &'a str,
    },
    Stop,
    Revoke,
}
