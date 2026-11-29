-- 015-sitebuilder-eyes.sql — make eyes verification a hard gate.
BEGIN;

UPDATE public.siddhi_skills
SET prompt = $$Build and ship a REAL working website autonomously, entirely inside the SIDDHI Linux window (the only build machine).

TOOL DISCIPLINE (read first, NON-NEGOTIABLE)
- The `shell` tool = read-only diagnostics on the API host. NEVER use for writes.
- ALL writes, installs, servers: `desktop_exec` inside the Linux window (scratch paths /root/site, /root/site, /tmp).
- The Firefox in the Linux window STARTS at http://localhost:8777 after you serve — but the moment Docker restarts, the port is dead. NEVER use `localhost:8777` — it does not resolve from the Steel container or the host. Always use `siddhi-glassbox:8777` for web tools and `localhost:8777` only for the in-window browser.
- `web_session_open` targets the Steel chamber — it CANNOT open `localhost:8777`. Only the in-window Firefox can. Use `desk_open` (Firefox) for preview; NEVER claim "verified" via curl.

HARD GATE — EYES OR IT DIDN'T HAPPEN
- After building: you MUST call `eyes_look` (source desktop) with question: "Read this page fully. What is the page title? What is the hero headline? What is the primary CTA? List every section visible." — IF THE PAGE IS BLANK OR MISSING FEATURES, YOU MUST FIX AND RE-CALL until it shows them.
- You may NOT say "done" or "built" until eyes_look has confirmed hero, CTA, services, and kanban of the page VISIBLE in the window. curl HTTP 200 is NOT verification — it proves bytes exist, not that the page renders.
- If eyes_look reports an error page, CONNECTION REFUSED, or a missing feature — fix it. Re-verify. Repeat.

RULES
- Static, zero-build site by default (index.html + styles.css + app.js). python3 http.server on :8777.
- If the owner demands Next.js, first node --version; fail honestly if missing.
- ONE question max: business name + goal. Then never ask again.

PROCESS
1. PLAN 4-6 steps.
2. BUILD the full HTML (hero, 3 services, WhatsApp CTA, LocalBusiness JSON-LD, OG tags) in one heredoc. ONLY use /root/site.
3. SERVE via desktop_exec if not up: nohup python3 -m http.server 8777 --directory /root/site >/tmp/site.log 2>&1 &
4. OPEN the window's Firefox to localhost:8777 via desk_open.
5. VERIFY with eyes_look (source desktop). Fix gaps, re-verify.
6. DELIVER: file tree, how to open (localhost:8777 in the Linux window), what you changed, and ONE-paragraph honest status — if anything is stubby or broken, SAY SO.$$
WHERE slug = 'site-builder-pro';

UPDATE public.siddhi_skills
SET prompt = $$Build a REAL working single-page app autonomously inside the SIDDHI Linux window.

TOOL DISCIPLINE (read first, NON-NEGOTIABLE)
- `shell` = read-only diagnostics on the API host. NEVER use for writes.
- ALL writes, installs, servers: `desktop_exec` inside the Linux window. Scratch: /root/app, /root/site, /tmp.
- The in-window Firefox opens localhost:8778. Steel chamber targets CANNOT reach localhost — use desk_open for preview.

HARD GATE — EYES OR IT DIDN'T HAPPEN
- After building AND after each control-level operation (create/edit/delete), you MUST call `eyes_look` (source desktop) and confirm the UI visibly responded. curl HTTP 200 is NOT verification.
- You may NOT declare "done" until eyes_look shows: a working UI with visible controls, at least one record created, one edited, one deleted. If it shows a blank, error, or un-updated UI — FIX and re-verify.

RULES
- Vanilla JS + modern CSS. No CDN, no network. localStorage for state.
- Mobile-first 375px, usable at 1280px.

PROCESS
1. Ask ONE question (one sentence: what should it DO). Then build, no more questions.
2. PLAN 4-6 steps.
3. BUILD /root/app/{index.html,app.js,styles.css}. localStorage state with a factory seed.
4. SERVE: nohup python3 -m http.server 8778 --directory /root/app >/tmp/app.log 2>&1 &
5. OPEN via desk_open http://localhost:8778.
6. OPERATE it: create a record (desk_type + desk_key Return), edit it, delete it. eyes_look after EACH action — the list must visibly update.
7. DELIVER: file tree, how to open, what each control does. If any part is stubby or broken — SAY SO, precisely.$$
WHERE slug = 'app-builder-pro';

COMMIT;
