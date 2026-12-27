//! Deliveries with a journal, so a crash never causes a blind resend.
//!
//! States: `reserved` (journaled; destination not yet contacted) ->
//! `dispatching` (journaled; destination is being contacted) -> `delivered`,
//! `failed`, or `unknown`. After a restart, a `reserved` delivery is safe to
//! retry; a `dispatching` one is reconciled with the destination if it supports
//! lookup by idempotency key, and otherwise left unresolved for the owner.

use crate::store::{Reminder, Store};
use serde_json::json;
use std::collections::BTreeMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tern_model::BoxFuture;

/// A place a message can be delivered.
pub trait Channel: Send + Sync {
    fn name(&self) -> &str;
    /// Deliver `text` to `target`. `key` is stable across retries of one delivery.
    fn send<'a>(
        &'a self,
        target: &'a str,
        text: &'a str,
        key: &'a str,
    ) -> BoxFuture<'a, Result<(), String>>;
    /// Did a delivery with this key arrive? `None` means the channel cannot tell.
    fn lookup(&self, key: &str) -> Option<bool>;
}

/// A local file destination. `inbox` is the owner's own terminal inbox; other
/// names simulate remote destinations for tests and demos.
pub struct FileChannel {
    pub name: String,
    pub path: PathBuf,
    /// Whether this destination can answer "did key K arrive?".
    pub supports_lookup: bool,
}

impl FileChannel {
    pub fn read(&self) -> Vec<serde_json::Value> {
        std::fs::read_to_string(&self.path)
            .unwrap_or_default()
            .lines()
            .filter_map(|l| serde_json::from_str(l).ok())
            .collect()
    }
}

impl Channel for FileChannel {
    fn name(&self) -> &str {
        &self.name
    }
    fn send<'a>(
        &'a self,
        target: &'a str,
        text: &'a str,
        key: &'a str,
    ) -> BoxFuture<'a, Result<(), String>> {
        Box::pin(async move {
            if let Some(d) = self.path.parent() {
                std::fs::create_dir_all(d).map_err(|e| e.to_string())?;
            }
            let mut f = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(&self.path)
                .map_err(|e| e.to_string())?;
            let line = json!({"key": key, "to": target, "text": text}).to_string();
            writeln!(f, "{line}").map_err(|e| e.to_string())?;
            f.sync_all().map_err(|e| e.to_string())
        })
    }
    fn lookup(&self, key: &str) -> Option<bool> {
        if !self.supports_lookup {
            return None;
        }
        Some(self.read().iter().any(|v| v["key"] == key))
    }
}

#[derive(Clone, Default)]
pub struct Channels(pub Arc<Mutex<BTreeMap<String, Arc<dyn Channel>>>>);

impl Channels {
    pub fn add(&self, c: Arc<dyn Channel>) {
        self.0.lock().unwrap().insert(c.name().to_string(), c);
    }
    pub fn remove(&self, name: &str) {
        self.0.lock().unwrap().remove(name);
    }
    pub fn get(&self, name: &str) -> Option<Arc<dyn Channel>> {
        self.0.lock().unwrap().get(name).cloned()
    }
    pub fn names(&self) -> Vec<String> {
        self.0.lock().unwrap().keys().cloned().collect()
    }
}

/// Test hook: `TERN_CRASH=before_accept|after_effect` aborts the process at that point.
fn crash_point(at: &str) {
    if std::env::var("TERN_CRASH").as_deref() == Ok(at) {
        eprintln!("[TERN_CRASH] aborting at {at}");
        std::process::abort();
    }
}

#[derive(Debug, Clone, PartialEq)]
pub enum Report {
    Delivered { reminder: i64, late_by_secs: i64 },
    Skipped { reminder: i64, reason: String },
    Failed { reminder: i64, reason: String },
    Unresolved { reminder: i64, reason: String },
    Reconciled { reminder: i64, outcome: String },
}

/// Deliver one reminder exactly through the journal.
pub async fn deliver(
    store: &Mutex<Store>,
    channels: &Channels,
    r: &Reminder,
    now: i64,
    missed: &str,
) -> Option<Report> {
    let late = now - r.due_at;
    if late > 15 * 60 && missed == "skip" {
        let s = store.lock().unwrap();
        let _ = s.set_reminder_status(
            &r.identity,
            r.id,
            &["scheduled"],
            "missed",
            &format!("skipped: found {} min late", late / 60),
        );
        return Some(Report::Skipped {
            reminder: r.id,
            reason: format!("{} min late", late / 60),
        });
    }
    let Some(ch) = channels.get(&r.channel) else {
        // No channel: the promise cannot be fulfilled. Pause visibly; never fall back elsewhere.
        let s = store.lock().unwrap();
        let _ = s.set_reminder_status(
            &r.identity,
            r.id,
            &["scheduled"],
            "paused",
            &format!("channel {} is not available", r.channel),
        );
        return Some(Report::Failed {
            reminder: r.id,
            reason: format!("channel {} is not available; paused", r.channel),
        });
    };
    let d = store
        .lock()
        .unwrap()
        .begin_delivery(r, now)
        .ok()
        .flatten()?;
    crash_point("before_accept");
    store.lock().unwrap().mark_dispatching(r.id, now).ok()?;
    let text = if late > 15 * 60 {
        let due = jiff::Timestamp::from_second(r.due_at).ok().and_then(|t| {
            jiff::tz::TimeZone::get(&r.tz)
                .ok()
                .map(|z| t.to_zoned(z))
                .or(Some(t.to_zoned(jiff::tz::TimeZone::UTC)))
        });
        format!(
            "Reminder (overdue, was due {}): {}",
            due.map(|z| z.strftime("%a %b %-d %H:%M").to_string())
                .unwrap_or_default(),
            r.text
        )
    } else {
        format!("Reminder: {}", r.text)
    };
    let res = ch.send(&r.target, &text, &d.idem_key).await;
    crash_point("after_effect");
    let s = store.lock().unwrap();
    Some(match res {
        Ok(()) => {
            let _ = s.finish_delivery(
                r.id,
                "delivered",
                "delivered",
                if late > 15 * 60 { "delivered late" } else { "" },
                now,
            );
            Report::Delivered {
                reminder: r.id,
                late_by_secs: late.max(0),
            }
        }
        Err(e) if e.starts_with("unknown:") => {
            let _ = s.finish_delivery(r.id, "unknown", "unresolved", &e, now);
            Report::Unresolved {
                reminder: r.id,
                reason: e,
            }
        }
        Err(e) => {
            let _ = s.finish_delivery(r.id, "failed", "failed", &e, now);
            Report::Failed {
                reminder: r.id,
                reason: e,
            }
        }
    })
}

/// Run once at startup, before delivering anything new.
pub fn recover(store: &Mutex<Store>, channels: &Channels, now: i64) -> Vec<Report> {
    let s = store.lock().unwrap();
    let mut out = vec![];
    for d in s.in_flight().unwrap_or_default() {
        if d.state == "reserved" {
            // The destination was never contacted: retrying is not a resend.
            let _ = s.release_reservation(d.reminder);
            out.push(Report::Reconciled {
                reminder: d.reminder,
                outcome: "interrupted before sending; will send normally".into(),
            });
            continue;
        }
        match channels.get(&d.channel).and_then(|c| c.lookup(&d.idem_key)) {
            Some(true) => {
                let _ = s.finish_delivery(
                    d.reminder,
                    "delivered",
                    "delivered",
                    "confirmed by destination after restart",
                    now,
                );
                out.push(Report::Reconciled {
                    reminder: d.reminder,
                    outcome: "the destination has it; marked delivered without resending".into(),
                });
            }
            Some(false) => {
                let _ = s
                    .conn
                    .execute("DELETE FROM deliveries WHERE reminder=?", [d.reminder]);
                let _ = s.conn.execute("UPDATE reminders SET status='scheduled', detail='destination confirmed it never arrived' WHERE id=?", [d.reminder]);
                out.push(Report::Reconciled {
                    reminder: d.reminder,
                    outcome: "the destination confirms it never arrived; will send".into(),
                });
            }
            None => {
                let why = format!(
                    "interrupted while sending to {}; it may or may not have arrived, and {} cannot tell us. Not resent.",
                    d.channel, d.channel
                );
                let _ = s.finish_delivery(d.reminder, "unknown", "unresolved", &why, now);
                out.push(Report::Unresolved {
                    reminder: d.reminder,
                    reason: why,
                });
            }
        }
    }
    out
}

/// Deliver everything due.
pub async fn tick(
    store: &Mutex<Store>,
    channels: &Channels,
    now: i64,
    missed: &str,
) -> Vec<Report> {
    let due = store.lock().unwrap().due(now).unwrap_or_default();
    let mut out = vec![];
    for r in due {
        if let Some(rep) = deliver(store, channels, &r, now, missed).await {
            out.push(rep);
        }
    }
    out
}
