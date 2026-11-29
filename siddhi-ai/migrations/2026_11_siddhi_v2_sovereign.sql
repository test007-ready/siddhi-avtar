-- Sprint 1 — SIDDHI v2 Single-Owner Sovereign SQL Migrations (apply to siddhi-pg)
-- Zero multi-tenant bloat. owner_id = 'nikhil_owner' everywhere for the future RLS cliff.

-- 1) siddhi_connected_platforms — Turn-0 authoritative connected manifest (5ms SQL query).
CREATE TABLE IF NOT EXISTS siddhi_connected_platforms (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'nikhil_owner',
  platform TEXT NOT NULL,
  engine TEXT NOT NULL,
  account_id TEXT,
  profile_id TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (owner_id, platform)
);

-- 2) siddhi_trajectory_events — Git-modeled durable event log (Lovable Trajectories).
CREATE TABLE IF NOT EXISTS siddhi_trajectory_events (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'nikhil_owner',
  run_id UUID NOT NULL,
  parent_event_id BIGINT REFERENCES siddhi_trajectory_events(id),
  seq INT NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN (
    'user_goal','inbox_ingested','plan','tool_call','tool_result',
    'compaction_snapshot','critic_check','staged_ref','assistant_delta','agent_done','revert','omni_decision')
  ),
  actor TEXT NOT NULL,
  payload JSONB NOT NULL,
  idempotency_key TEXT,
  omni_decision TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (run_id, seq)
);

-- 3) siddhi_agent_inbox — Non-blocking owner interrupts + webhooks + child-job completion.
CREATE TABLE IF NOT EXISTS siddhi_agent_inbox (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'nikhil_owner',
  target_run_id UUID NOT NULL,
  source_actor TEXT NOT NULL,
  envelope JSONB NOT NULL,
  handled_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4) siddhi_signals — Tier-0 proactive sensor bus (zero-token sensors → 7 pre-wired employees).
CREATE TABLE IF NOT EXISTS siddhi_signals (
  id BIGSERIAL PRIMARY KEY,
  owner_id TEXT NOT NULL DEFAULT 'nikhil_owner',
  signal_type TEXT NOT NULL,
  dedupe_key TEXT NOT NULL,
  priority SMALLINT NOT NULL DEFAULT 50,
  payload JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','dispatched','ignored','done')),
  assigned_employee TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (owner_id, signal_type, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_signals_pending ON siddhi_signals (status, priority DESC, created_at ASC);

-- 5) siddhi_competitors — SHIKARI watchlist & delta state.
CREATE TABLE IF NOT EXISTS siddhi_competitors (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id TEXT NOT NULL DEFAULT 'nikhil_owner',
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('gmaps','playstore','justdial','trustpilot','g2')),
  target_url TEXT NOT NULL,
  last_seen_review_hash TEXT,
  last_scanned_at TIMESTAMPTZ,
  scan_interval_hours INT NOT NULL DEFAULT 6
);

-- 6) Cryptographic Tap-Law columns on siddhi_staged_ops (CAS + batch + draft + widget envelope).
ALTER TABLE siddhi_staged_ops
  ADD COLUMN IF NOT EXISTS batch_id UUID,
  ADD COLUMN IF NOT EXISTS payload_sha256 TEXT,
  ADD COLUMN IF NOT EXISTS execution_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS zernio_draft_id TEXT,
  ADD COLUMN IF NOT EXISTS widget_envelope JSONB,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

-- 7) Hot-Path Indexes
CREATE INDEX IF NOT EXISTS idx_traj_run_seq ON siddhi_trajectory_events (run_id, seq ASC);
CREATE INDEX IF NOT EXISTS idx_inbox_unhandled ON siddhi_agent_inbox (target_run_id) WHERE handled_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_staged_sha256_pending ON siddhi_staged_ops (payload_sha256) WHERE status='staged';
