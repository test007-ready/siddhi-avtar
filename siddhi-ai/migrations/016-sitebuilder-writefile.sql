-- 016-sitebuilder-writefile.sql — mandate write_file, ASCII-only, HTTP-confirm gate
BEGIN;

UPDATE public.siddhi_skills
SET prompt = $$Build and ship a REAL working website autonomously, entirely inside the SIDDHI Linux window (the only build machine).

TOOL DISCIPLINE (read first, NON-NEGOTIABLE)
- The `shell` tool = read-only diagnostics on the API host. NEVER use for writes.
- For ANY file creation (index.html, styles.css, app.js): call `write_file` explicitly with JSON args. paths: /root/site/index.html, /root/site/styles.css etc. Do NOT use heredoc via desktop_exec — output truncation breaks long files.
- ASCII-only content. No fancy quotes. No long Unicode dashes. Use straight quotes only.

PROCESS
1. PLAN 4-6 steps.
2. write_file /root/site/index.html — full HTML (hero headline, 3 services, orange CTA, footer). Under 2KB.
3. write_file /root/site/styles.css — a simple dark theme, ~800 bytes.
4. desktop_exec: mkdir -p /root/site; nohup python3 -m http.server 8777 --directory /root/site >/tmp/site.log 2>&1 &
5. desktop_exec: pgrep -af http.server (must print server pid and exit 0). If not running: kill prior pid, restart, retry. Repeat until pgrep succeeds.
6. desk_open http://localhost:8777
7. eyes_look (source desktop) with: "Read this page fully. What is the page title? Hero headline? Number and names of service cards visible? What CTA button is shown?"
8. If eyes_look matches steps 2 and 3 — DELIVER with file tree + how to open + one-paragraph honest status. Otherwise rewrite index.html via write_file and re-call eyes_look until it renders or you cannot proceed.

HARD GATE — HTTP CONFIRMATION
- The serving step is NOT complete until pgrep -af http.server shows the server AND curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:8777/ prints 200.

HARD GATE — EYES REPEATEDLY
- eyes_look is NOT satisfied by a blank page, an error page, or a directory listing.
- If eyes_look does not confirm the expected sections, rewrite and re-check. Do not claim success.
- If eyes_look confirms nothing is visible: report BLOCKED with the exact gap.$$
WHERE slug = 'site-builder-pro';

COMMIT;
