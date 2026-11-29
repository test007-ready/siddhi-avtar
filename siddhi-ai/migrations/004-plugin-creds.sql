CREATE TABLE IF NOT EXISTS siddhi_plugin_credentials (
  id           bigserial PRIMARY KEY,
  provider     text NOT NULL,
  label        text NOT NULL,
  kind         text NOT NULL CHECK (kind IN ('oauth2','apikey','bearer','cookie','basic','webhook')),
  secret_enc   bytea NOT NULL,
  metadata     jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, label)
);

CREATE INDEX IF NOT EXISTS idx_plugin_cred_provider ON siddhi_plugin_credentials(provider);

CREATE TABLE IF NOT EXISTS siddhi_plugin_sessions (
  id           bigserial PRIMARY KEY,
  plugin_id    bigint REFERENCES siddhi_plugin_credentials(id) ON DELETE CASCADE,
  state        text NOT NULL CHECK (state IN ('active','expired','revoked','error')),
  last_seen_at timestamptz,
  expires_at   timestamptz,
  FOREIGN KEY (plugin_id) REFERENCES siddhi_plugin_credentials(id) ON DELETE CASCADE
);

-- Seed one live dogfood credential so the path is demonstrably wired
INSERT INTO siddhi_plugin_credentials (provider, label, kind, secret_enc, metadata)
VALUES ('n8n', 'siddhi-internal', 'webhook', decode('7379647e7375756e646e696765', 'hex'), '{"url":"/webhook/siddhi-audit","firstSeen":"2026-11-15T11:52:00Z"}'::jsonb)
ON CONFLICT DO NOTHING;
