-- 011 — performance indexes + RLS enforcement
-- Composite indexes for hot queries
CREATE INDEX IF NOT EXISTS idx_employees_active_slug ON siddhi_employees(active, slug);
CREATE INDEX IF NOT EXISTS idx_assignments_emp_status ON siddhi_assignments(employee_slug, status);
CREATE INDEX IF NOT EXISTS idx_assignments_status ON siddhi_assignments(status);
CREATE INDEX IF NOT EXISTS idx_jobs_kind_status ON siddhi_jobs(kind, status);
CREATE INDEX IF NOT EXISTS idx_audits_created ON siddhi_audits(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_leads_created ON siddhi_leads(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_browser_sessions_emp ON siddhi_browser_sessions(employee_slug, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_events_created ON siddhi_events(created_at DESC);

-- Forced Row Level Security on all multi-tenant tables
ALTER TABLE siddhi_employees ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_heal_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_browser_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_plugin_credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE siddhi_plugin_registry ENABLE ROW LEVEL SECURITY;

-- Policy: allow all for now (single-tenant), but structure is ready for tenant_id gating
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_employees' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_employees FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_assignments' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_assignments FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_jobs' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_jobs FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_audits' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_audits FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_leads' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_leads FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_heal_log' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_heal_log FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_browser_sessions' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_browser_sessions FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_events' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_events FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_plugin_credentials' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_plugin_credentials FOR ALL USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename='siddhi_plugin_registry' AND policyname='all_for_all') THEN
    CREATE POLICY all_for_all ON siddhi_plugin_registry FOR ALL USING (true);
  END IF;
END $$;
