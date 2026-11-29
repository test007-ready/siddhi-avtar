-- siddhi_employees — staff registry (built-in Ashta-Siddhis + hired customs)
CREATE TABLE IF NOT EXISTS siddhi_employees (
  id          bigserial PRIMARY KEY,
  slug        text UNIQUE NOT NULL,
  name        text NOT NULL,
  role        text NOT NULL DEFAULT '',
  kind        text NOT NULL DEFAULT 'review' CHECK (kind IN ('never','review','solo')),
  description text NOT NULL DEFAULT '',
  tagline     text NOT NULL DEFAULT '',
  lane_cls    text NOT NULL DEFAULT 'sig',
  avatar      text,                       -- data:image/jpeg;base64,... (<= ~400 KB), never leaves the box
  skills      jsonb NOT NULL DEFAULT '[]'::jsonb,
  active      boolean NOT NULL DEFAULT true,
  builtin     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- siddhi_assignments — work orders given to a specific employee
CREATE TABLE IF NOT EXISTS siddhi_assignments (
  id            bigserial PRIMARY KEY,
  employee_slug text NOT NULL,
  title         text NOT NULL,
  detail        text NOT NULL DEFAULT '',
  priority      text NOT NULL DEFAULT 'normal' CHECK (priority IN ('low','normal','high')),
  due_at        timestamptz,
  status        text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','working','done','dropped')),
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz
);
CREATE INDEX IF NOT EXISTS idx_assign_emp ON siddhi_assignments(employee_slug, status);

-- siddhi_heal_log — every self-heal action, auditable from /internal/heal
CREATE TABLE IF NOT EXISTS siddhi_heal_log (
  id         bigserial PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now(),
  node       text NOT NULL,
  action     text NOT NULL,
  detail     text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_heal_created ON siddhi_heal_log(created_at DESC);

-- Seed the built-in Ashta-Siddhi roster (idempotent)
INSERT INTO siddhi_employees (slug,name,role,kind,description,tagline,lane_cls,skills,builtin) VALUES
 ('samyama','SAMYAMA','Chief of Staff','never','Reads your intent, briefs the eight.','Routes · tap to ship','sig','["intent routing","briefing","triage"]',true),
 ('kalki','KALKI','Founder Mode','never','The founder alter-ego — drafts in your voice and style.','Draft · review','a','["founder voice","drafting","strategy"]',true),
 ('anima','ANIMA','Maps Inspector','review','CWV · schema · review velocity · rival deltas.','Audit · review','l','["CWV audit","schema","review velocity","rival deltas"]',true),
 ('garima','GARIMA','GBP Keeper','never','Guards the pin, hours, and review replies — all under your tap.','Guard · tap','q','["GBP","review replies","pin guard"]',true),
 ('laghima','LAGHIMA','Web Architect','review','Speed and schema audits, PRs only when you ask. Never auto-commits.','Speed · schema','i','["speed audit","schema","PRs"]',true),
 ('prapti','PRAPTI','Link Weaver','solo','Maps IndiaMART + Justdial + GST + Tally — reads, never writes.','Lists · read-only','i','["IndiaMART","Justdial","GST","Tally"]',true),
 ('prakamya','PRAKAMYA','Card Studio','never','What you wish, the card holds. 40+ festival packs on brand.','Design · tap','a','["festival cards","offer design","brand kit"]',true),
 ('ishitva','ISHITVA','Revenue Ledger','solo','UPI links, GST bills, RFM cohorts, weekly pulse.','Revenue','l','["UPI","GST invoice","RFM cohorts","weekly pulse"]',true),
 ('mahima','MAHIMA','Paid Media','review','Google Ads + Meta + CTWA + GBP boost. ROAS circuit-breaker.','Ads · budget','q','["Google Ads","Meta Ads","CTWA","ROAS guard"]',true),
 ('vashitva','VASHITVA','Closer','never','Hinglish/Hindi/Tamil drafted, you tap — inbox to zero.','Inbox · Hinglish','v','["Hinglish drafts","inbox zero","objection handling"]',true)
ON CONFLICT (slug) DO NOTHING;
