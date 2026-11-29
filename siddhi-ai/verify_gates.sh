#!/bin/bash
# siddhi-verify - read-only fleet proof harness for SIDDHI.
# Run ON the VPS:  bash /opt/siddhi-ai/verify_gates.sh
# Optional:        EDGE_URL=https://siddhi-os.kalki-intelligence.in bash verify_gates.sh
# Writes nothing, sends nothing, publishes nothing, spends nothing. Exit 0 = every gate passed.
set -u

RAM_FLOOR_MB=1100
EDGE_URL=${EDGE_URL:-https://siddhi-os.kalki-intelligence.in}
API=http://127.0.0.1:3012
NGINX=http://127.0.0.1:8080
PASS=0
FAIL=0
WARN=0

sec()  { printf '\n== %s ==\n' "$1"; }
ok()   { printf '  PASS  %s\n' "$1"; PASS=$((PASS + 1)); }
bad()  { printf '  FAIL  %s\n' "$1"; FAIL=$((FAIL + 1)); }
warn() { printf '  WARN  %s\n' "$1"; WARN=$((WARN + 1)); }

# http_expect <name> <url> <acceptable codes> [header]
http_expect() {
  local name="$1" url="$2" want="$3" hdr="${4:-}" code
  if [ -n "$hdr" ]; then
    code=$(curl -s -o /dev/null -m 12 -w '%{http_code}' -H "$hdr" "$url" 2>/dev/null || echo 000)
  else
    code=$(curl -s -o /dev/null -m 12 -w '%{http_code}' "$url" 2>/dev/null || echo 000)
  fi
  case " $want " in
    *" $code "*) ok  "$name -> $code" ;;
    *)           bad "$name -> $code (want $want)  [$url]" ;;
  esac
}

# psql_scalar <sql>
psql_scalar() {
  docker exec siddhi-pg psql -U postgres -d siddhi -t -A -c "$1" 2>/dev/null | head -1
}

printf 'SIDDHI gate harness  %s UTC  (read-only)\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ---------------------------------------------------------------- host floors
sec "host floors"
CPUS=$(nproc 2>/dev/null || echo 2)
LOAD1=$(awk '{print $1}' /proc/loadavg 2>/dev/null || echo 0)
FREE_MB=$(free -m | awk '/^Mem:/{print $7}')
SWAP_USED=$(free -m | awk '/^Swap:/{print $3}')
DISK_PCT=$(df -P / | awk 'NR==2{gsub("%","",$5); print $5}')
awk -v l="$LOAD1" -v c="$CPUS" 'BEGIN{exit !(l <= c*2)}' \
  && ok "load 1m $LOAD1 on $CPUS cpu" \
  || bad "load 1m $LOAD1 exceeds $CPUS cpu - something is thrashing"
# Stall time is what makes a request feel like a crash. The provider spoofs loadavg and meminfo per
# container but not /proc/pressure, so this reads the shared node underneath: warn, never fail, since
# a neighbour's stall is not something the fleet can fix.
CPU_SOME=$(awk '/^some/{gsub("avg10=","",$2); print $2; exit}' /proc/pressure/cpu 2>/dev/null || echo 0)
[ -n "$CPU_SOME" ] || CPU_SOME=0
awk -v p="$CPU_SOME" 'BEGIN{exit !(p<=10)}' \
  && ok "cpu stall ${CPU_SOME}% over the last 10s" \
  || warn "cpu stall ${CPU_SOME}% over the last 10s - the cores under this box are contended"
[ "${FREE_MB:-0}" -ge "$RAM_FLOOR_MB" ] \
  && ok "ram available ${FREE_MB}MB (floor ${RAM_FLOOR_MB}MB)" \
  || bad "ram available ${FREE_MB}MB below floor ${RAM_FLOOR_MB}MB - organs will time out"
[ "${SWAP_USED:-0}" -le 64 ] \
  && ok "swap used ${SWAP_USED}MB" \
  || warn "swap used ${SWAP_USED}MB - stale swapped pages, no burst headroom"
[ "${DISK_PCT:-100}" -le 85 ] && ok "disk ${DISK_PCT}% used" || bad "disk ${DISK_PCT}% used"

# ---------------------------------------------------------------- fleet
sec "fleet"
UNHEALTHY=$(docker ps --format '{{.Names}} {{.Status}}' 2>/dev/null | grep -c unhealthy)
DOWN=$(docker ps -a --format '{{.Names}} {{.Status}}' 2>/dev/null | grep -E 'Exited|Restarting|Created' | awk '{printf "%s ", $1}')
[ "$UNHEALTHY" -eq 0 ] && ok "no unhealthy containers" || bad "$UNHEALTHY containers unhealthy"
[ -z "$DOWN" ] && ok "no stopped containers" || warn "not running: $DOWN"
for N in siddhi-ai siddhi-api siddhi-pg siddhi-n8n siddhi-omniroute siddhi-postgrest \
         siddhi-steel siddhi-redis; do
  S=$(docker inspect -f '{{.State.Status}}/{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$N" 2>/dev/null || echo absent)
  case "$S" in
    running/healthy|running/none) ok "$N $S" ;;
    running/*)                    warn "$N $S" ;;
    *)                            bad  "$N $S" ;;
  esac
done

# ---------------------------------------------------------------- watchdog / self-heal
sec "self-heal watchdog"
ST=/opt/siddhi-ai/watchdog/status.json
if [ -r "$ST" ]; then
  AGE=$(( $(date +%s) - $(stat -c %Y "$ST") ))
  [ "$AGE" -le 300 ] && ok "watchdog ticked ${AGE}s ago" || bad "watchdog stale by ${AGE}s - cron dead, heals will not act"
  # status.json is one line, so pull the two counters with a pattern instead of an awk field index that
  # shifts as soon as another key is added.
  HN=$(tr -d ' \n' < "$ST" | sed -n 's/.*"healthy":\([0-9]*\),"total":\([0-9]*\).*/\1 \2/p')
  if [ -n "$HN" ]; then
    W_H=$(printf '%s' "$HN" | cut -d' ' -f1); W_T=$(printf '%s' "$HN" | cut -d' ' -f2)
    [ "$W_H" = "$W_T" ] && ok "watchdog sees $W_H/$W_T nodes healthy" || bad "watchdog sees only $W_H/$W_T nodes healthy"
  else
    warn "watchdog status.json carries no healthy/total counters"
  fi
else
  bad "status.json unreadable - watchdog has never completed a tick"
fi
# Only the recency of a RAM alert matters; the file is a rolling log of every past breach.
RAM_ALERT=$(grep 'RAM floor breached' /opt/siddhi-ai/watchdog/ALERTS 2>/dev/null | tail -1 | tr -d '[]' | awk '{print $1" "$2}')
if [ -n "$RAM_ALERT" ]; then
  ALERT_AGE=$(( ( $(date +%s) - $(TZ=Asia/Kolkata date -d "$RAM_ALERT" +%s 2>/dev/null || echo 0) ) / 60 ))
  if [ "$ALERT_AGE" -ge 0 ] && [ "$ALERT_AGE" -le 30 ]; then
    bad "RAM floor breached ${ALERT_AGE}m ago - relief did not hold"
  else
    ok "last RAM-floor breach was ${ALERT_AGE}m ago"
  fi
else
  ok "no RAM-floor breach recorded"
fi
# A box once sat behind "last breach 46m ago" while carrying 1,461 breach lines in 24h. ALERTS only
# grows when something is wrong, so a line count is not a time window - filter on the timestamp each
# line carries. The tick runs every 2 min, so an hour of sustained breach is ~30 counts.
NOW_EPOCH=$(date +%s)
BREACH_60M=0
while read -r B_DATE B_TIME; do
  [ -z "${B_DATE:-}" ] && continue
  B_EPOCH=$(TZ=Asia/Kolkata date -d "$B_DATE $B_TIME" +%s 2>/dev/null || echo 0)
  case "$B_EPOCH" in ''|*[!0-9]*) B_EPOCH=0;; esac
  [ "$B_EPOCH" -gt 0 ] && [ $((NOW_EPOCH - B_EPOCH)) -le 3600 ] && BREACH_60M=$((BREACH_60M + 1))
done <<EOF_BREACH
$(grep 'RAM floor breached' /opt/siddhi-ai/watchdog/ALERTS 2>/dev/null | tail -80 | tr -d '[]' | awk '{print $1, $2}')
EOF_BREACH
if [ ! -r /opt/siddhi-ai/watchdog/ALERTS ]; then
  bad "watchdog ALERTS is unreadable - breach history cannot be judged"
elif [ "$BREACH_60M" -ge 15 ]; then
  bad "$BREACH_60M breach alerts in the last hour - the RAM floor is chronically breached"
elif [ "$BREACH_60M" -gt 0 ]; then
  warn "$BREACH_60M breach alerts in the last hour"
else
  ok "no RAM floor breach in the last hour"
fi
HEAL_24H=$(psql_scalar "select count(*) from siddhi_heal_log where created_at > now() - interval '24 hours'")
[ "${HEAL_24H:-0}" -le 10 ] && ok "heal log ${HEAL_24H:-?} rows in 24h" || warn "heal log ${HEAL_24H:-?} rows in 24h - a node is flapping"

# ---------------------------------------------------------------- db + in-container dns
sec "database + name resolution"
DB_OK=0
for i in 1 2 3; do
  if docker exec siddhi-api sh -c 'psql -h siddhi-pg -U postgres -d siddhi -t -A -c "select 1"' 2>/dev/null | grep -qx 1; then
    DB_OK=1; break
  fi
  sleep 2
done
[ "$DB_OK" -eq 1 ] && ok "siddhi-api resolves and queries siddhi-pg" || bad "siddhi-api cannot reach siddhi-pg (3 tries) - imports and campaigns will fail"
# A repair does not erase history, so judge the live state on a short window and name the last failure
# instead of failing forever over one that predates the fix.
DNS_FAIL=$(docker logs --since 15m siddhi-api 2>&1 | grep -c 'could not translate')
DNS_LAST=$(docker logs -t --since 12h siddhi-api 2>&1 | grep 'could not translate' | tail -1 | awk '{print $1}' | cut -c1-19)
if [ "$DNS_FAIL" -eq 0 ]; then
  ok "no name-resolution failures in 15m (last: ${DNS_LAST:-none in 12h})"
else
  bad "$DNS_FAIL name-resolution failures in 15m - the host is starved again"
fi
SKIP=$(docker logs --since 15m siddhi-api 2>&1 | grep -c 'skipped')
[ "$SKIP" -eq 0 ] && ok "no import/campaign sweeps skipped in 15m" || warn "$SKIP sweeps skipped in 15m"
IMPORT=$(psql_scalar "select coalesce(status,'none') from siddhi_import_jobs order by updated_at desc limit 1")
case "$IMPORT" in
  done|none)  ok  "latest import job: $IMPORT" ;;
  running)    warn "latest import job: running (may be a large sheet in progress)" ;;
  *)          bad "latest import job: $IMPORT" ;;
esac
SESSIONS_LIVE=$(psql_scalar "select count(*) from siddhi_owner_sessions where expires_at > now()")
SESSIONS_DEAD=$(psql_scalar "select count(*) from siddhi_owner_sessions where expires_at <= now()")
ok "owner sessions: ${SESSIONS_LIVE:-?} live, ${SESSIONS_DEAD:-?} expired (purge needs owner approval)"

# ---------------------------------------------------------------- organs
sec "organs (loopback)"
http_expect "siddhi-api health"        "$API/api/health"                      "200"
http_expect "postgrest root"           "http://127.0.0.1:3005/"               "200 401 403"
http_expect "n8n"                      "http://127.0.0.1:5679/healthz"        "200"
http_expect "omniroute"                "http://127.0.0.1:20128/api/health"    "200"
http_expect "steel"                    "http://127.0.0.1:3008/"               "200 307 401 404"
REDIS_REPLY=$(docker exec siddhi-redis redis-cli ping 2>/dev/null | tr -d '\r')
[ "$REDIS_REPLY" = "PONG" ] && ok "redis PING" || bad "redis reply: ${REDIS_REPLY:-none}"

# ---------------------------------------------------------------- security assertions
sec "security assertions"
PII_LEAK=$(curl -s -m 12 http://127.0.0.1:3005/ 2>/dev/null | grep -c siddhi_owner_sessions)
[ "${PII_LEAK:-0}" -eq 0 ] && ok "postgrest does not expose owner sessions" || bad "postgrest schema exposes siddhi_owner_sessions"
http_expect "internal route stays locked"  "$NGINX/internal/heal"            "401 403"
http_expect "mcp endpoint needs bearer"  "$NGINX/mcp-server/http"            "401 403"
http_expect "rag stays deleted"            "$NGINX/api/rag/query"            "410"
RAG_TABLES=$(psql_scalar "select count(*) from pg_tables where schemaname='public' and tablename in ('prana_memory_nodes','prana_knowledge_edges','prana_graph_nodes','prana_graph_edges','siddhi_agent_memory')")
[ "${RAG_TABLES:-0}" -eq 0 ] && ok "no RAG tables exist (owner order 18 Nov)" || bad "RAG tables reappeared: $RAG_TABLES"

# ------------------------------------------------------------- gateway upstreams
# Every hostname nginx proxies to must resolve from inside the nginx container. siddhi-n8n and
# siddhi-steel were on a network nginx did not belong to, so /mcp-server/ 502ed while the containers
# themselves were healthy - no other gate in this harness could see it.
sec "gateway upstreams"
for H in $(grep -oE 'http://[a-z0-9_-]+:[0-9]+' /opt/siddhi-ai/nginx.conf | sed 's|http://||; s|:.*||' | sort -u); do
  if docker exec siddhi-ai getent hosts "$H" >/dev/null 2>&1; then
    ok "nginx resolves $H"
  elif docker ps -a --format '{{.Names}}' 2>/dev/null | grep -qx "$H"; then
    bad "nginx cannot resolve $H although the container exists - shared network missing"
  else
    warn "nginx proxies to $H which is not deployed"
  fi
done

# ---------------------------------------------------------------- public gateways
sec "gateways (nginx)"
http_expect "marketing root"  "$NGINX/"          "200 301 302"
http_expect "console app"     "$NGINX/app/"      "200 301 302"
http_expect "api via nginx"   "$NGINX/api/health" "200"

# ---------------------------------------------------------------- edge
sec "edge (Vercel)"
http_expect "app root"            "$EDGE_URL/"                 "200"
SESSION_BODY=$(curl -s -m 20 -H "Origin: $EDGE_URL" "$EDGE_URL/api/auth/session" 2>/dev/null)
echo "$SESSION_BODY" | grep -q 'Sign in to your workspace' \
  && ok "anonymous session states the reason" \
  || bad "anonymous session body unexpected: $(printf '%s' "$SESSION_BODY" | cut -c1-80)"
LOGIN_CODE=$(curl -s -o /dev/null -m 20 -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
  -H "Origin: $EDGE_URL" --data '{"email":"gate-probe@invalid.example","password":"not-a-real-secret"}' \
  "$EDGE_URL/api/auth/login" 2>/dev/null || echo 000)
case "$LOGIN_CODE" in
  401|400|429) ok "login route answers $LOGIN_CODE for bad credentials" ;;
  000)         bad "login route unreachable" ;;
  *)           bad "login route returned $LOGIN_CODE (expected 401/400/429) - upstream hop may be broken" ;;
esac

# ---------------------------------------------------- what the owner actually receives
# A current repo proves nothing about the served bundle, so gate the js chunks the production shell
# really loads. The mojibake bytes are written as shell escapes to keep this file ASCII-only.
sec "edge bundle (served)"
SHELL_HTML=$(curl -s -m 25 "$EDGE_URL/" 2>/dev/null)
CHUNKS=$(printf '%s' "$SHELL_HTML" | grep -oE '/_next/static/[^"]+\.js' | sort -u)
NCHUNK=$(printf '%s\n' "$CHUNKS" | grep -c .)
if [ "${NCHUNK:-0}" -gt 0 ]; then
  ok "production shell loads $NCHUNK js bundles"
else
  bad "production shell served no js bundles - the edge is not rendering the app"
fi
MOJI_BYTES=$(printf '\303\202\302\200')
REASON_MARKER='error_reason'
MOJI=0
REASON_SEEN=0
for C in $CHUNKS; do
  BODY=$(curl -s -m 30 "$EDGE_URL$C" 2>/dev/null)
  case "$BODY" in
    *"$MOJI_BYTES"*) bad "mojibake survived in $C"; MOJI=$((MOJI + 1)) ;;
  esac
  case "$BODY" in
    *"$REASON_MARKER"*) REASON_SEEN=1 ;;
  esac
done
[ "$MOJI" -eq 0 ] && ok "no mojibake across $NCHUNK served bundles"
if [ "$REASON_SEEN" -eq 1 ]; then
  ok "served bundle carries the client session-reason contract"
else
  warn "no session-reason marker in the served bundles - the edge may predate the client change"
fi

# ---------------------------------------------------------------- summary
sec "summary"
printf '  %d pass, %d warn, %d fail\n' "$PASS" "$WARN" "$FAIL"
if [ "$FAIL" -gt 0 ]; then
  printf '  RESULT: NOT PRODUCTION-READY - fix the FAIL lines above.\n'
  exit 1
fi
printf '  RESULT: all gates green.\n'
exit 0
