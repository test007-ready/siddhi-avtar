# Paperclip — owner handoff after deploy

**STATUS 18 Nov 2026: NOT DEPLOYED.** Owner chose to stop here because the `ghcr.io/paperclipai/paperclip:latest` image fails to extract on loop42 (two pulls, same layer). Compose services + secrets + nginx :3211 + tunnel unit are all committed to the host but **disabled / not started**. Nothing Paperclip runs on the host.

The single fix is a larger/different filesystem for `/var/lib/docker` (Proxmox-side). With it, the skeleton below is complete and can be brought up in minutes.

## What the agent installed

| Component | Where |
|---|---|
| `siddhi-paperclip` container (published image `ghcr.io/paperclipai/paperclip:latest`, embedded PostgreSQL under `/paperclip`) | `127.0.0.1:3211 → 3100` |
| nginx basic-auth on `:3211` — default auth, founder only | `/etc/nginx/.htpasswd` |
| `siddhi-mcp` bridge container — all 113 SIDDHI routes as MCP tools; Tap-Law staging for outbound/spend/publish | no host port, internal docker net only |
| `siddhi-paperclip-tunnel.service` | `/etc/systemd/system/siddhi-paperclip-tunnel.service` (unit created now, starts only after nginx 3211 is green) |
| DB | embedded `/paperclip` volume (`paperclip-data`) — nothing else touched |

## Owner checklist (Tap Law — agent cannot do these)

1. **Claim the instance.** Open `https://<paperclip-tunnel>.trycloudflare.com` (the URL printed by `siddhi-paperclip-tunnel.service` once it is started). Basic auth = founder. Sign in → "Claim this instance" → create CEO account.
2. **Decide on models** — the cloud / local adapter. If using OmniRoute (uv: `bunx…` no — just `auto/best-chat`), wire first, then hire agents.
3. **Add agent keys** — Paperclip agent env: `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_*` etc., via Secrets UI. Never email them.
4. **Grant the MCP connector.** Settings → Connectors → Custom → Web:
   - URL: `http://siddhi-mcp:3900/mcp`
   - Auth → **It wants a key** → `Bearer $SIDDHI_MCP_KEY` (in `.env` as `SIDDHI_MCP_KEY`)
   - Give the connector to the agents that need SIDDHI access; keep writes in **Ask first**.
5. **Telemetry** — already forced off (`PAPERCLIP_TELEMETRY_DISABLED=1 DO_NOT_TRACK=1`).
6. **CEO budget** — recommended: small default (e.g. ₹500/agents) so any agent going rogue hits the cap fast.
7. **Back-ups** — `paperclip-data` contains instance's entire history. Include it in the 03:00 backup.
8. **Restore** — `docker volume inspect paperclip-data` → dump.

## Known gaps (owner decisions, not agent tasks)

- **Tunnel host is temporary.** Without a permanent DNS/HTTPS origin (see `paperclip.*` in nginx), every reboot changes the URL. Choose: point a subdomain at the server + Let's Encrypt, or expose via Tailscale private access instead.
- **Google Workspace reconnect** only works after you add the permanent URL to the OAuth client's Authorized redirect URIs (Google Cloud console). Without it, expect ephemeral failure on connect.
- **Composio White-Label** — go to dashboard → Project Settings → White Labeling → set Logo + App Title + colour seed. For "looks like ours".
- **The 2 free Zernio slots** are already used (`gmail·INITIALIZING`, `googledrive` etc.) — before adding a third Zernio connect you must either add payment method or disconnect one.
