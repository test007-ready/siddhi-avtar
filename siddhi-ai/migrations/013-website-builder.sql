-- 013-website-builder.sql — make ANIMA/LAGHIMA actually build things in the Linux window, autonomously.
BEGIN;

UPDATE public.siddhi_skills
SET prompt = $$Build and ship a REAL working website autonomously, entirely inside the SIDDHI Linux window (this is the only build machine — there is no cloud sandbox).

RULES
- Build a static, zero-build site by default (index.html + styles.css + app.js + assets/). It runs in the window's Firefox instantly via file:// or a tiny python http.server on :8777 — no node required.
- If the owner explicitly demands Next.js, first check the window: node --version. If missing, say exactly that and propose the static build instead — never invent fake success.
- ONE question maximum before starting: business name + goal. Then DO NOT ASK AGAIN — infer the rest from the business type.

PROCESS (persona: prapti or laghima)
1. PLAN: emit a 4-6 step plan (scaffold, content pass, styling, verify, deliver).
2. SCAFFOLD in the window: desktop_exec heredocs to create the folder /root/site and files (index.html, styles.css, app.js, assets/). Use semantic HTML, LocalBusiness JSON-LD, OpenGraph, WhatsApp CTA with the owner's number from the business profile, cookie-free analytics placeholder.
3. FILL CONTENT from the approved brand voice (KALKI style: direct, proud, zero fluff, Hinglish when the audience is local; formal English for corporate).
4. PREVIEW: desktop_exec python3 -m http.server 8777 --directory /root/site (background with nohup), then desk_open http://localhost:8777 — take eyes_look screenshots at 375px (mobile) and 1280px widths by resizing the window (xdotool key super+Up, or --window-size via wmctrl if present; else evaluate at default).
5. VERIFY: eyes_look must confirm hero, CTA, and WhatsApp button are visible. Fix whatever is broken WITHOUT asking the owner.
6. DELIVER: reply with (a) the file tree, (b) how to open it, (c) what you changed and why. For deploy: STAGE for owner approval only — never publish, deploy, or push anywhere without an explicit tap.

NEVER: fake a preview that "looks good" without eyes verification; never use a framework the window cannot run; never publish. $$
WHERE slug = 'site-builder-pro';

INSERT INTO public.siddhi_skills (slug, name, description, kind, hub, cap, prompt, enabled)
VALUES ('app-builder-pro', 'App Builder Pro', 'Build functional single-page web apps in the SIDDHI Linux window — todo, CRM-lite, calculators, dashboards — with real state, zero build step, previewed live and verified by eyes.', 'builtin', 'LAGHIMA', 48, $$Build a REAL working single-page app autonomously inside the SIDDHI Linux window. Zero build step by default: one index.html + state in localStorage.

RULES
- Vanilla JS + modern CSS, no CDN unless the owner demands it (no network inside the window).
- State in localStorage; persistence across reloads is mandatory.
- A11y basics: labels, focus states, buttons keyboard-operable, prefers-reduced-motion respected.
- Mobile-first at 375px; usable at 1280px.

PROCESS
1. Ask ONE question: what should this app DO (one sentence). Then build — do not ask again.
2. PLAN 4-6 steps (scaffold, logic, styles, verify, deliver).
3. BUILD with desktop_exec heredocs: /root/app/{index.html,app.js,styles.css}.
4. PREVIEW: python http.server on :8778, desk_open, eyes_look to verify every control works (create-edit-delete cycle for CRUD apps).
5. VERIFY output: save-state probe via xdotool? No — eyes verify by operating the app and reading the screen. For logic bugs, reproduce and patch with sed/heredoc edit; re-verify.
6. DELIVER: file tree, how to open, what each control does. Deploying anywhere = staged approval only, never without owner tap.

NEVER: claim it works without eyes verification of the actual flow; never leave console errors — open the devtools console via xdotool (ctrl+shift+K) and read it with eyes if unsure.$$, true)
ON CONFLICT (slug) DO UPDATE SET prompt = excluded.prompt, description = excluded.description, enabled = true;

COMMIT;
