//! Searching the agent's past days. Every transcript message is indexed as
//! it's saved (migration 8 keeps the index in step with triggers), so the
//! agent can find what it said, read and decided on any earlier day, without
//! the transcripts themselves ever coming back into its context whole.
//!
//! The handle is its own connection to the state file, like the schedule's,
//! so a tool can search while a wake holds the main store.

use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use rusqlite::{Connection, params};
use time::OffsetDateTime;

use crate::{Result, open_file, prepare, timestamp};

/// Most hits one search returns.
pub const MAX_HITS: usize = 20;
/// Most words a query keeps.
const MAX_TERMS: usize = 12;

/// One message that matched.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionHit {
    pub day_id: i64,
    /// When that day started.
    pub day_started_at: OffsetDateTime,
    pub seq: i64,
    /// `user` or `assistant`.
    pub role: String,
    /// The matching part, with the matched words in `[brackets]`.
    pub snippet: String,
}

pub struct SessionSearch {
    conn: Mutex<Connection>,
}

impl SessionSearch {
    /// Opens the index in the state file at `path`.
    pub fn open(path: &Path) -> Result<Self> {
        Ok(Self {
            conn: Mutex::new(prepare(open_file(path)?)?),
        })
    }

    fn conn(&self) -> MutexGuard<'_, Connection> {
        self.conn
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// The messages that best match `query`, best first. Every word must
    /// match; if nothing does, any word may. `before` leaves out days that
    /// started at or after it, such as today, which is already in context.
    pub fn search(
        &self,
        query: &str,
        before: Option<OffsetDateTime>,
        limit: usize,
    ) -> Result<Vec<SessionHit>> {
        let terms = terms(query);
        if terms.is_empty() {
            return Ok(vec![]);
        }
        let limit = limit.clamp(1, MAX_HITS) as i64;
        let before = before.map_or(i64::MAX, OffsetDateTime::unix_timestamp);
        let conn = self.conn();
        let mut select = conn.prepare(
            "SELECT s.day_id, d.started_at, s.seq, s.role,
                    snippet(transcript_search, 0, '[', ']', '…', 24)
             FROM transcript_search s JOIN days d ON d.id = s.day_id
             WHERE transcript_search MATCH ?1 AND d.started_at < ?2
             ORDER BY bm25(transcript_search), s.day_id DESC, s.seq
             LIMIT ?3",
        )?;
        for joiner in [" ", " OR "] {
            let rows = select
                .query_map(params![terms.join(joiner), before, limit], |row| {
                    Ok((
                        row.get::<_, i64>(0)?,
                        row.get::<_, i64>(1)?,
                        row.get::<_, i64>(2)?,
                        row.get::<_, Option<String>>(3)?,
                        row.get::<_, Option<String>>(4)?,
                    ))
                })?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            if rows.is_empty() {
                continue;
            }
            return rows
                .into_iter()
                .map(|(day_id, started, seq, role, snippet)| {
                    Ok(SessionHit {
                        day_id,
                        day_started_at: timestamp(started)?,
                        seq,
                        role: role.unwrap_or_default(),
                        snippet: snippet
                            .unwrap_or_default()
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" "),
                    })
                })
                .collect();
        }
        Ok(vec![])
    }
}

/// The words of a query, each quoted, so nothing in it is read as FTS5
/// syntax (`NEAR`, `*`, column filters, unbalanced quotes).
pub(crate) fn terms(query: &str) -> Vec<String> {
    query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .take(MAX_TERMS)
        .map(|word| format!("\"{}\"", word.to_lowercase()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn queries_cannot_carry_fts_syntax() {
        assert_eq!(
            terms("title:secret OR \"x* NEAR(a b)"),
            [
                "\"title\"",
                "\"secret\"",
                "\"or\"",
                "\"x\"",
                "\"near\"",
                "\"a\"",
                "\"b\""
            ]
        );
        assert!(terms("  -- ** ").is_empty());
    }
}
