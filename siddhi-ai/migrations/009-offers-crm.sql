-- 009 — approved offers + Twenty-compatible mini CRM + px events (compliance split out; future)
CREATE TABLE IF NOT EXISTS siddhi_approved_offers (
  id           bigserial PRIMARY KEY,
  slug         text UNIQUE NOT NULL,
  brand        text NOT NULL DEFAULT 'SIDDHI',
  headline     text NOT NULL,
  discount     text NOT NULL DEFAULT 'FOUNDING 20',
  price        text NOT NULL,
  subline      text NOT NULL DEFAULT 'All 35 Services',
  tagline      text NOT NULL DEFAULT 'KALKI INTELLIGENCE · Indore',
  approved_by  text NOT NULL DEFAULT 'nikhil',
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);
INSERT INTO siddhi_approved_offers (slug, brand, headline, discount, price, subline, tagline) VALUES
 ('founding-999','SIDDHI','Legacy Led','FOUNDING 20','₹999','Google · WhatsApp · UPI · GST','KALKI INTELLIGENCE · Indore'),
 ('growth-scale-1999','SIDDHI','Scale Your Shop','GROWTH','₹1,999','Maps + Ads + Cards','KALKI INTELLIGENCE · Indore'),
 ('dominate-4999','SIDDHI','Dominate Locally','DOMINATE','₹4,999','Everything Including Paid Ads','KALKI INTELLIGENCE · Indore')
ON CONFLICT (slug) DO NOTHING;

CREATE TABLE IF NOT EXISTS siddhi_crm_companies (
  id           bigserial PRIMARY KEY,
  name         text NOT NULL,
  phone        text,
  city         text,
  source       text DEFAULT 'manual',
  owner_emp    text DEFAULT 'vashitva',
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS siddhi_crm_contacts (
  id           bigserial PRIMARY KEY,
  company_id   bigint REFERENCES siddhi_crm_companies(id) ON DELETE SET NULL,
  name         text NOT NULL,
  phone        text,
  email        text,
  role_title   text,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS siddhi_crm_deals (
  id           bigserial PRIMARY KEY,
  company_id   bigint REFERENCES siddhi_crm_companies(id) ON DELETE CASCADE,
  title        text NOT NULL,
  amount_inr   numeric(12,2) DEFAULT 0,
  stage        text NOT NULL DEFAULT 'lead' CHECK (stage IN ('lead','qualified','proposal','won','lost')),
  owner_emp    text DEFAULT 'vashitva',
  created_at   timestamptz NOT NULL DEFAULT now(),
  closed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS idx_crm_deals_stage ON siddhi_crm_deals(stage, owner_emp);

CREATE TABLE IF NOT EXISTS siddhi_events (
  id           bigserial PRIMARY KEY,
  created_at   timestamptz NOT NULL DEFAULT now(),
  event        text NOT NULL,
  path         text,
  ref          text,
  meta         jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS idx_events_created ON siddhi_events(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_event ON siddhi_events(event);
