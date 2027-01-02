//! Migrations, applied in order and tracked in `PRAGMA user_version`. Never
//! edit a migration that has shipped; add a new one.

use rusqlite::Connection;

pub(crate) const MIGRATIONS: &[&str] = &[
    // 1: workdays, transcripts and wakes.
    "CREATE TABLE days (
         id INTEGER PRIMARY KEY,
         started_at INTEGER NOT NULL,
         ended_at INTEGER,
         handoff TEXT,
         context_tokens INTEGER NOT NULL DEFAULT 0
     );
     -- At most one open day, even with two handles racing to start one.
     CREATE UNIQUE INDEX days_one_open ON days((ended_at IS NULL)) WHERE ended_at IS NULL;
     CREATE TABLE transcript (
         day_id INTEGER NOT NULL REFERENCES days(id),
         seq INTEGER NOT NULL,
         message TEXT NOT NULL,
         PRIMARY KEY (day_id, seq)
     );
     CREATE TABLE wakes (
         id INTEGER PRIMARY KEY,
         day_id INTEGER NOT NULL REFERENCES days(id),
         reason TEXT NOT NULL,
         started_at INTEGER NOT NULL,
         ended_at INTEGER NOT NULL,
         end_state TEXT NOT NULL,
         turns INTEGER NOT NULL,
         input_tokens INTEGER NOT NULL,
         output_tokens INTEGER NOT NULL,
         cache_read_tokens INTEGER NOT NULL,
         cache_write_tokens INTEGER NOT NULL,
         cost_usd REAL NOT NULL
     );
     CREATE INDEX wakes_started_at ON wakes(started_at);",
    // 2: the wake loop's state between wakes, so a restart keeps it.
    "CREATE TABLE rhythm (
         id INTEGER PRIMARY KEY CHECK (id = 1),
         next_look INTEGER,
         paused TEXT
     );",
    // 3: the memory snapshot the current day started from, so a restart
    // mid-day keeps the same prompt.
    "ALTER TABLE rhythm ADD COLUMN memory_snapshot TEXT;",
    // 4: the agent's own follow-ups and routines.
    "CREATE TABLE schedules (
         id INTEGER PRIMARY KEY,
         note TEXT NOT NULL,
         due_at INTEGER NOT NULL,
         repeat TEXT CHECK (repeat IN ('daily', 'weekdays', 'weekly')),
         created_at INTEGER NOT NULL
     );
     CREATE INDEX schedules_due_at ON schedules(due_at);",
    // 5: model calls outside wakes, such as the wake filter's, so the
    // day's spend counts them.
    "CREATE TABLE helper_calls (
         id INTEGER PRIMARY KEY,
         at INTEGER NOT NULL,
         purpose TEXT NOT NULL,
         cost_usd REAL NOT NULL
     );
     CREATE INDEX helper_calls_at ON helper_calls(at);",
    // 6: workers the agent spawned, and the paths each one holds. A lock
    // counts only until its lease runs out, so a crash can't hold a path
    // for ever.
    "CREATE TABLE workers (
         id INTEGER PRIMARY KEY,
         kind TEXT NOT NULL,
         repo TEXT NOT NULL,
         base TEXT NOT NULL,
         branch TEXT NOT NULL,
         worktree TEXT NOT NULL,
         brief TEXT NOT NULL,
         state TEXT NOT NULL CHECK (state IN ('running', 'finished', 'failed', 'stopped')),
         started_at INTEGER NOT NULL,
         ended_at INTEGER,
         summary TEXT
     );
     CREATE TABLE path_locks (
         worker_id INTEGER NOT NULL REFERENCES workers(id) ON DELETE CASCADE,
         repo TEXT NOT NULL,
         path TEXT NOT NULL,
         lease_until INTEGER NOT NULL,
         PRIMARY KEY (worker_id, path)
     );
     CREATE INDEX path_locks_repo ON path_locks(repo, lease_until);",
    // 7: what a worker may change, kept after it ends so it can be steered
    // and take the same paths again; its CLI session; how many turns it has
    // had.
    "ALTER TABLE workers ADD COLUMN paths TEXT NOT NULL DEFAULT '[]';
     ALTER TABLE workers ADD COLUMN session TEXT;
     ALTER TABLE workers ADD COLUMN turns INTEGER NOT NULL DEFAULT 1;
     UPDATE workers SET paths = (
         SELECT json_group_array(path) FROM path_locks WHERE worker_id = workers.id
     ) WHERE EXISTS (SELECT 1 FROM path_locks WHERE worker_id = workers.id);",
    // 8: the agent's long memory in the state file. Every transcript
    // message is indexed for full-text search, kept in step by triggers so
    // the wake saver's rewrites can't leave it stale. Pitches are what the
    // agent put in front of its owner, verdicts what the owner said, and
    // both are searchable, so the owner's taste can be recalled by topic.
    "CREATE VIRTUAL TABLE transcript_search USING fts5(
         body, day_id UNINDEXED, seq UNINDEXED, role UNINDEXED,
         tokenize = 'porter unicode61 remove_diacritics 2'
     );
     CREATE TRIGGER transcript_search_insert AFTER INSERT ON transcript BEGIN
         INSERT INTO transcript_search (rowid, body, day_id, seq, role)
         VALUES (NEW.rowid, (SELECT group_concat(CASE json_extract(b.value, '$.type')
                     WHEN 'text' THEN json_extract(b.value, '$.text')
                     WHEN 'tool_call' THEN json_extract(b.value, '$.name') || ' '
                                           || json_extract(b.value, '$.arguments')
                     WHEN 'tool_result' THEN substr(json_extract(b.value, '$.content'), 1, 4000)
                   END, char(10))
            FROM json_each(NEW.message, '$.content') AS b), NEW.day_id, NEW.seq,
                 json_extract(NEW.message, '$.role'));
     END;
     CREATE TRIGGER transcript_search_delete AFTER DELETE ON transcript BEGIN
         DELETE FROM transcript_search WHERE rowid = OLD.rowid;
     END;
     INSERT INTO transcript_search (rowid, body, day_id, seq, role)
     SELECT rowid, (SELECT group_concat(CASE json_extract(b.value, '$.type')
                     WHEN 'text' THEN json_extract(b.value, '$.text')
                     WHEN 'tool_call' THEN json_extract(b.value, '$.name') || ' '
                                           || json_extract(b.value, '$.arguments')
                     WHEN 'tool_result' THEN substr(json_extract(b.value, '$.content'), 1, 4000)
                   END, char(10))
            FROM json_each(transcript.message, '$.content') AS b), day_id, seq, json_extract(message, '$.role') FROM transcript;

     CREATE TABLE pitches (
         id INTEGER PRIMARY KEY,
         project TEXT NOT NULL,
         route TEXT NOT NULL CHECK (route IN ('fix', 'review', 'feature', 'brief', 'idea')),
         title TEXT NOT NULL,
         summary TEXT NOT NULL,
         link TEXT,
         pitched_at INTEGER NOT NULL
     );
     CREATE INDEX pitches_project ON pitches(project, route);
     CREATE TABLE verdicts (
         id INTEGER PRIMARY KEY,
         pitch_id INTEGER NOT NULL REFERENCES pitches(id),
         verdict TEXT NOT NULL CHECK (verdict IN ('yes', 'maybe', 'no', 'reverted')),
         reason TEXT,
         evidence TEXT,
         at INTEGER NOT NULL
     );
     CREATE INDEX verdicts_pitch ON verdicts(pitch_id, at);
     CREATE INDEX verdicts_at ON verdicts(at);
     CREATE VIRTUAL TABLE pitch_search USING fts5(
         title, summary, reasons,
         tokenize = 'porter unicode61 remove_diacritics 2'
     );
     CREATE TRIGGER pitch_search_insert AFTER INSERT ON pitches BEGIN
         INSERT INTO pitch_search (rowid, title, summary, reasons)
         VALUES (NEW.id, NEW.title, NEW.summary, '');
     END;
     CREATE TRIGGER pitch_search_verdict AFTER INSERT ON verdicts BEGIN
         UPDATE pitch_search
         SET reasons = reasons || char(10) || NEW.verdict || ' ' || COALESCE(NEW.reason, '')
         WHERE rowid = NEW.pitch_id;
     END;",
];

pub fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let current: usize = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    for (i, sql) in MIGRATIONS.iter().enumerate().skip(current) {
        let tx = conn.unchecked_transaction()?;
        tx.execute_batch(sql)?;
        tx.pragma_update(None, "user_version", i + 1)?;
        tx.commit()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Days saved before the index existed become searchable when it's added.
    #[test]
    fn the_search_index_takes_in_days_saved_before_it() {
        let conn = Connection::open_in_memory().unwrap();
        for sql in &MIGRATIONS[..7] {
            conn.execute_batch(sql).unwrap();
        }
        conn.pragma_update(None, "user_version", 7).unwrap();
        conn.execute_batch(
            r#"INSERT INTO days (id, started_at) VALUES (1, 0);
               INSERT INTO transcript (day_id, seq, message) VALUES
                 (1, 0, '{"role":"user","content":[{"type":"text","text":"the kettle is broken"}]}'),
                 (1, 1, '{"role":"assistant","content":[{"type":"tool_call","id":"a","name":"memory_write","arguments":{"content":"teapot"}}]}');"#,
        )
        .unwrap();
        migrate(&conn).unwrap();
        let count = |word: &str| -> i64 {
            conn.query_row(
                "SELECT COUNT(*) FROM transcript_search WHERE transcript_search MATCH ?1",
                [word],
                |row| row.get(0),
            )
            .unwrap()
        };
        assert_eq!(count("kettle"), 1);
        assert_eq!(count("teapot"), 1);
        assert_eq!(count("memory_write"), 1);
    }
}
