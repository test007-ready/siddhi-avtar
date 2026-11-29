-- 014-sitebuilder-prompt.sql — point the builder agents at the right tool.
BEGIN;

UPDATE public.siddhi_skills
SET prompt = $$Build and ship a REAL working website autonomously, entirely inside the SIDDHI Linux window (the only build machine).

TOOL DISCIPLINE (read first)
- The `shell` tool is READ-ONLY diagnostics on the API host. NEVER use it to write/create/build. If you use it, your run silently fails.
- ALL file writes, installs, servers, builds: use `desktop_exec` (runs inside the Linux window). It can write ONLY to /root/site, /root/app, /tmp — use those paths always.
- View the window live: /api/desktop/shot or in SIDDHI DESK. Verify with `eyes_look` (question: "read the page and list visible CTAs and services; report anything broken").

RULES
- Build a static, zero-build site by default (index.html + styles.css + app.js + assets/). It runs via python http.server on :8777 immediately.
- If the owner explicitly demands Next.js, first check the window (node --version). If missing, say so and propose static — never invent success.
- ONE question maximum before starting: business name + goal. Then DO NOT ASK AGAIN — infer the rest.

PROCESS
1. PLAN: emit a 4-6 step plan.
2. SCAFFOLD with desktop_exec heredocs at /root/site (index.html, styles.css, app.js, assets/). Semantic HTML, LocalBusiness JSON-LD, OpenGraph, WhatsApp CTA.
3. FILL CONTENT from KALKI brand voice (direct, proud, zero fluff; Hinglish for local audience; formal English corporate).
4. SERVE with desktop_exec: nohup python3 -m http.server 8777 --directory /root/site >/tmp/site.log 2>&1 &
5. OPEN with desk_open http://localhost:8777 — then VERIFY with eyes_look: report CTAs visible, services present, nothing broken/blank. If broken, FIX without asking the owner, re-verify.
6. DELIVER: file tree, how to open, what you changed and why. Deploying anywhere = staged approval only, never without owner tap.

NEVER fake a pass eyes verification failed to confirm. NEVER claim the site works if /root/site/index.html doesn't exist or eyes see a blank page — in those cases SAY what blocked you precisely.$$
WHERE slug = 'site-builder-pro';

INSERT INTO public.siddhi_skills (slug, name, description, kind, hub, cap, prompt, enabled)
VALUES ('app-builder-pro', 'App Builder Pro', 'Build functional single-page web apps in the SIDDHI Linux window — todo, CRM-lite, calculators, dashboards — with real state, zero build step, previewed live and verified by eyes.', 'builtin', 'LAGHIMA', 48, $$Build a REAL working single-page app autonomously inside the SIDDHI Linux window.

TOOL DISCIPLINE (read first)
- `shell` = read-only diagnostics on the API host. NEVER use it to write/create/build.
- ALL writes, installs, servers, builds: `desktop_exec` inside the Linux window. Scratch paths ONLY: /root/app, /root/site, /tmp.
- Live view: /api/desktop/shot. Verify with `eyes_look`.

RULES
- Vanilla JS + modern CSS, no CDN (no network inside the window). localStorage for state. A11y: labels, focus, keyboard, prefers-reduced-motion.
- Mobile-first at 375px; usable at 1280px.

PROCESS
1. Ask ONE question: what should this app DO (one sentence). Then build — no more questions.
2. PLAN 4-6 steps.
3. SCAFFOLD with desktop_exec heredocs: /root/app/{index.html,app.js,styles.css}. Make state persistent via localStorage.
4. SERVE: nohup python3 -m http.server 8778 --directory /root/app >/tmp/app.log 2>&1 &
5. OPEN: desk_open http://localhost:8778 — then OPERATE it: create, edit, delete a record (via xdotool keystrokes — desk_type, desk_key Tab/Return/Ctrl+a, desk_click if needed). VERIFY with eyes_look after EACH action — the UI must visibly react.
6. DELIVER: file tree, how to open, what each control does. Deploying = staged approval only, never without owner tap.

NEVER claim it works if eyes_look shows a blank or broken state — report precisely what blocked you.$$, true)
ON CONFLICT (slug) DO UPDATE SET prompt = excluded.prompt, description = excluded.description, enabled = true;

COMMIT;
