CREATE TABLE IF NOT EXISTS siddhi_plugin_registry (
  id           serial PRIMARY KEY,
  slug         text UNIQUE NOT NULL,
  name         text NOT NULL,
  category     text NOT NULL,
  description  text NOT NULL,
  icon_emoji   text NOT NULL DEFAULT '🔌',
  status       text NOT NULL DEFAULT 'disconnected', -- connected|disconnected|error|available
  enabled      boolean NOT NULL DEFAULT true,
  requires_oauth boolean NOT NULL DEFAULT false,
  health_check text, -- shell snippet executed via psql from inside the API container
  connected_at timestamptz,
  error_message text
);

INSERT INTO siddhi_plugin_registry (slug, name, category, description, icon_emoji, requires_oauth, health_check) VALUES
  ('n8n',        'n8n Workflows',   'Automation',  'Self-hosted n8n at 127.0.0.1:5678 — siddhi-audit, siddhi-sheet-sync, siddhi-watch', '🔁', false, 'select 1'),
  ('pg',         'Postgres 16',     'Database',    'siddhi-pg — leads, jobs, audits, consent ledger, plugin registry',                     '🗄️', false, 'select current_database()'),
  ('razorpay',   'Razorpay',        'Payments',    'INR payments, webhooks — plug in merchant keys to auto-collect UPI',                    '₹',   true,  null),
  ('gmail',      'Gmail · Google',  'Mail',        'Inbox read/write via Google OAuth — auto-triage, reply-as-you, draft follow-ups',        '✉️',  true,  null),
  ('google_cal', 'Google Calendar', 'Calendar',    'Read/write events — GMB appointment slots, follow-up cadences',                        '📅',  true,  null),
  ('google_drv', 'Google Drive',    'Storage',     'Upload PDF audit reports, sync GST invoices, share with team',                           '📁',  true,  null),
  ('twilio',     'Twilio · WhatsApp','Messaging',  'WhatsApp Cloud API (CoEx) for approved message templates, opt-out ledger',             '💬',  true,  null),
  ('slack',      'Slack',           'Chat',        'Post to your workspace on hot lead, error from watchdog, or new founding signup',        '💬',  true,  null),
  ('telegram',   'Telegram',        'Chat',        'Bot API for owner ops alerts and live audit delivery',                                '✉️',  true,  null),
  ('searxng',    'SearXNG',         'Search',      'Self-hosted search index on 127.0.0.1:8888 — no IP rate limits, full query fidelity',    '🔎',  false, 'select 1'),
  ('postgres',   'Postgres · read', 'Database',    'Same as above, exposed as a read-only node for reporting workloads',                    '🗄️',  false, 'select 1'),
  ('vercel',     'Vercel',          'Deployment',  'Push Siddhi PWA revisions live to siddhi.kalki-intelligence.in via linked project',       '▲',   true,  null),
  ('cloudflr',   'Cloudflare Tunnel','Network',    'Public HTTPS URL for the PWA without opening host port 80',                               '☁️',  false, 'select 1'),
  ('icarepay',   'Meta Cloud API',  'Messaging',   'Official WhatsApp Cloud API — coexistence mode with owner-tap handoff',                   '📞',  true,  null)
ON CONFLICT (slug) DO UPDATE SET
  name=excluded.name, category=excluded.category, description=excluded.description,
  icon_emoji=excluded.icon_emoji, requires_oauth=excluded.requires_oauth,
  health_check=excluded.health_check;

SELECT slug, name, category, status FROM siddhi_plugin_registry ORDER BY category, slug;
