-- 008 — PostgREST privilege lockdown
-- The previous anon role was the `postgres` superuser (full access via /table REST).
-- Replace with a dedicated NOLOGIN role limited to an explicit read whitelist.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'siddhi_anon') THEN
    CREATE ROLE siddhi_anon NOLOGIN;
  END IF;
END $$;

-- Whitelist: read-only, non-PII tables only
GRANT USAGE ON SCHEMA public TO siddhi_anon;
GRANT SELECT ON public.siddhi_employees        TO siddhi_anon;
GRANT SELECT ON public.siddhi_assignments      TO siddhi_anon;
GRANT SELECT ON public.siddhi_plugin_registry  TO siddhi_anon;
GRANT SELECT ON public.siddhi_jobs             TO siddhi_anon;
GRANT SELECT ON public.siddhi_audits           TO siddhi_anon;
GRANT SELECT ON public.siddhi_heal_log         TO siddhi_anon;
GRANT SELECT ON public.siddhi_browser_sessions TO siddhi_anon;

-- Explicitly revoke everything else (belt and braces)
REVOKE ALL ON public.siddhi_leads              FROM siddhi_anon;
REVOKE ALL ON public.siddhi_plugin_credentials FROM siddhi_anon;

COMMENT ON ROLE siddhi_anon IS 'PostgREST anonymous role — read-only whitelist, no PII tables';
