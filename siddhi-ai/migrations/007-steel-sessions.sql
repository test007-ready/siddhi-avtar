-- 007 — steel browser session ledger (who launched which agent-computer session, when)
CREATE TABLE IF NOT EXISTS siddhi_browser_sessions (
  id               bigserial PRIMARY KEY,
  employee_slug    text NOT NULL,
  steel_session_id text,
  url              text NOT NULL DEFAULT 'about:blank',
  status           text NOT NULL DEFAULT 'started' CHECK (status IN ('started','released','error')),
  detail           text NOT NULL DEFAULT '',
  created_at       timestamptz NOT NULL DEFAULT now(),
  closed_at        timestamptz
);
CREATE INDEX IF NOT EXISTS idx_browser_sessions_emp ON siddhi_browser_sessions(employee_slug, created_at DESC);
