-- What OpenClaw 2026.12.21 keeps in state/openclaw.sqlite, in its table for routines.
-- The columns and the insides of job_json are those of a job that the real program made in a sandbox on 2026-12-26 with
-- `openclaw automations create`. Left out: columns that were empty, and who made it. The names and words are ours.
-- A test makes the file with: sqlite3 openclaw.sqlite < cron_jobs.sql, or with Python's sqlite3.
CREATE TABLE cron_jobs (store_key TEXT NOT NULL, job_id TEXT NOT NULL, owner_agent_id TEXT, name TEXT NOT NULL, description TEXT,
  enabled INTEGER NOT NULL, agent_id TEXT, payload_kind TEXT NOT NULL, job_json TEXT NOT NULL, state_json TEXT NOT NULL DEFAULT '{}',
  sort_order INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL, PRIMARY KEY (store_key, job_id));
INSERT INTO cron_jobs VALUES ('/home/example/.openclaw/cron/jobs.json', '00000000-0000-4000-8000-000000000001', NULL, 'The week', NULL, 1, 'main', 'agentTurn',
  '{"id":"00000000-0000-4000-8000-000000000001","agentId":"main","name":"The week","enabled":true,"createdAtMs":1798255541688,"schedule":{"kind":"cron","expr":"0 18 * * 0","tz":"Europe/Amsterdam"},"sessionTarget":"isolated","wakeMode":"now","payload":{"kind":"agentTurn","message":"What does each of us have this week?","toolsAllow":["*"]},"delivery":{"mode":"announce","channel":"last"}}',
  '{"nextRunAtMs":1798390800000}', 0, 1798255541688);
