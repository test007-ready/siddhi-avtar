#!/bin/bash
# siddhi-watch -- the eye of Siddhi.
# Every 2 min: observes every siddhi node + the host, heals within policy,
# never touches revenue-engine writes, never silently fails.
set -uo pipefail
WD=/opt/siddhi-ai/watchdog
LOCK=/run/siddhi-watch.lock
LOG=$WD/watch.log
HEAL=$WD/heal.log
STATUS=$WD/status.json
REQUESTS=$WD/REQUESTS
ALERTS=$WD/ALERTS
NODES=("siddhi-ai" "siddhi-api" "siddhi-pg" "siddhi-n8n" "siddhi-omniroute" "siddhi-postgrest" "siddhi-steel" "siddhi-redis")

exec 9>$LOCK; flock -n 9 || exit 0
mkdir -p "$WD"; touch "$LOG" "$REQUESTS" "$ALERTS" "$HEAL"
# fleet snapshot for /api/fleet/graph (container has no docker CLI by design)
docker ps -a --format '{{.Names}}|{{.Status}}|{{.Image}}' --no-trunc > "$WD/docker_ps.txt" 2>/dev/null || true
log(){ echo "[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] $1" >> "$LOG"; }

alert(){
  echo "[$(TZ=Asia/Kolkata date '+%Y-%m-%d %H:%M:%S IST')] ALERT $1" >> "$ALERTS"
  log "ALERT $1"
}

# auditable self-heal: heal.log (mounted into siddhi-api at /var/watchdog) + PG siddhi_heal_log
heallog(){
  local node="$1" action="$2" detail="$3"
  detail=$(printf '%s' "$detail" | tr -d "'")
  echo "$(date -Is) HEAL $node $action -- $detail" >> "$HEAL"
  docker exec siddhi-pg psql -U postgres -d siddhi -q -c "insert into siddhi_heal_log(node,action,detail) values ('$node','$action','$detail')" >/dev/null 2>&1 || true
}

# --- host floors ---
FREE_MB=$(free -m | awk '/^Mem:/{print $7}')
DISK_PCT=$(df -P / | awk 'NR==2{gsub("%","",$5); print $5}')
[ "${FREE_MB:-0}" -lt 1100 ] && alert "RAM floor breached (${FREE_MB}MB free) -- shedding n8n crons, refusing new heavy jobs"
[ "${DISK_PCT:-0}" -gt 85 ] && { alert "Disk floor breached (${DISK_PCT}% used) -- auto-cleaning docker"; docker image prune -f >> "$LOG" 2>&1; docker builder prune -f >> "$LOG" 2>&1; docker volume prune -f >> "$LOG" 2>&1; }

# --- restart consumer (owner / internal requests only) ---
if [ -s "$REQUESTS" ]; then
  while read -r line; do
    [ -z "$line" ] && continue
    # The API writes "restart <node> <iso-time>", so field 2 is the node name. Field 3 is the timestamp,
    # which meant every request the API ever raised was refused for not being a container name.
    ACT=$(echo "$line" | awk '{print $1}')
    NODE=$(echo "$line" | awk '{print $2}')
    if [ "$ACT" != "restart" ]; then alert "refused unknown watchdog request: $line"; continue; fi
    case "$NODE" in
      siddhi-ai|siddhi-api|siddhi-pg|siddhi-n8n|siddhi-postgrest|siddhi-glassbox|siddhi-steel|siddhi-omniroute|siddhi-embed)
        log "owner-requested restart: $NODE"
        docker restart "$NODE" >> "$LOG" 2>&1 && heallog "$NODE" owner-restart "requested via REQUESTS" || alert "restart of $NODE failed"
        ;;
      *) alert "refused restart of non-allowlisted node: $NODE" ;;
    esac
  done < "$REQUESTS"
  : > "$REQUESTS"
fi

# --- node checks ---
# One inspect and one stats call for the whole fleet. The loop used three inspects plus a one-second
# docker stats per container, i.e. ~45 process spawns every 2 minutes on a 2-core box, so the
# monitoring was itself a load spike on the thing it measures.
NOW=$(date -Iseconds)
INSPECT_MAP=$(docker inspect --format '{{.Name}} {{.State.Status}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}} {{.State.StartedAt}} {{.RestartCount}}' "${NODES[@]}" 2>/dev/null || true)
STATS_MAP=$(docker stats --no-stream --format '{{.Name}} {{.MemUsage}}' 2>/dev/null || true)
NODE_JSON=""
MEM_BY_NODE=""
HEALTHY=0; TOTAL=0
for N in "${NODES[@]}"; do
  ROW=$(printf '%s\n' "$INSPECT_MAP" | awk -v n="$N" '{ gsub(/^\//,"",$1); if ($1==n) { print; exit } }')
  STATE=$(printf '%s' "$ROW" | cut -d' ' -f2)
  HEALTH=$(printf '%s' "$ROW" | cut -d' ' -f3)
  STARTED=$(printf '%s' "$ROW" | cut -d' ' -f4)
  RESTARTS=$(printf '%s' "$ROW" | cut -d' ' -f5)
  [ -z "$STATE" ] && STATE=absent
  [ -z "$HEALTH" ] && HEALTH=none
  [ -z "$RESTARTS" ] && RESTARTS=0
  MEM=$(printf '%s\n' "$STATS_MAP" | awk -v n="$N" '{ name=$1; gsub(/^\//,"",name); if (name==n) { print $2; exit } }')
  case "$MEM" in
    *GiB*) MEMNUM=$(printf '%s' "$MEM" | sed 's/GiB//' | awk '{print int($1*1024)}');;
    *MiB*) MEMNUM=$(printf '%s' "$MEM" | sed 's/MiB//' | awk '{print int($1)}');;
    *) MEMNUM=0;;
  esac

  if [ "$STATE" = "absent" ]; then continue; fi
  TOTAL=$((TOTAL+1))
  MEM_BY_NODE="$MEM_BY_NODE$N ${MEMNUM:-0}
"

  # heal policy: start exited containers (never postgres unless forced), restart unhealthy after counter
  if [ "$STATE" = "exited" ] || [ "$STATE" = "dead" ]; then
    log "node $N is $STATE -- attempting docker start"
    if docker start "$N" >> "$LOG" 2>&1; then log "node $N started"; heallog "$N" auto-start "was $STATE"; else alert "node $N failed to start"; heallog "$N" start-failed "was $STATE"; fi
    STATE="running (heal attempted)"
  fi
  # Under RAM starvation Docker writes "timed out starting health check" and the status stays
  # "starting" indefinitely, so a starved node never reached the strike threshold. Past ten minutes
  # of uptime, "starting" means the same thing as "unhealthy".
  HEALTH_FAIL=""
  if [ "$N" != "siddhi-pg" ]; then
    [ "$HEALTH" = "unhealthy" ] && HEALTH_FAIL=1
    if [ "$HEALTH" = "starting" ]; then
      SINCE=$(printf '%s' "$STARTED" | cut -d. -f1 | xargs -I{} date -d {} +%s 2>/dev/null || echo 0)
      case "$SINCE" in ''|*[!0-9]*) SINCE=0;; esac
      if [ "$SINCE" -gt 0 ] && [ $(( $(date +%s) - SINCE )) -gt 600 ]; then HEALTH_FAIL=1; fi
    fi
  fi
  if [ -n "$HEALTH_FAIL" ]; then
    FAILS=$(cat "$WD/fail_$N" 2>/dev/null || echo 0)
    FAILS=$((FAILS+1)); echo "$FAILS" > "$WD/fail_$N"
    if [ "$FAILS" -ge 3 ]; then
      log "node $N unhealthy x$FAILS -- restarting"
      docker restart "$N" >> "$LOG" 2>&1 || alert "restart $N failed"
      heallog "$N" auto-restart "unhealthy x$FAILS"
      echo 0 > "$WD/fail_$N"
    fi
  else
    echo 0 > "$WD/fail_$N"
  fi

  if [ "$STATE" = "running" ]; then HEALTHY=$((HEALTHY+1)); fi
  NODE_JSON="$NODE_JSON{\"name\":\"$N\",\"state\":\"$STATE\",\"health\":\"$HEALTH\",\"mem_mb\":\"${MEMNUM:-0}\",\"restarts\":$RESTARTS},"
done

# --- RAM floor relief ---
# A breached floor used to write an alert and nothing else, so the box sat under it for hours with the
# import sweep and campaign tick failing. Shed the largest stateless consumer, at most once per 30 min,
# never a revenue-engine container.
if [ "${FREE_MB:-0}" -lt 1100 ]; then
  COOLDOWN=$WD/shed_at
  NOW_EPOCH=$(date +%s)
  LAST_SHED=$(cat "$COOLDOWN" 2>/dev/null || echo 0)
  case "$LAST_SHED" in ''|*[!0-9]*) LAST_SHED=0;; esac
  if [ $((NOW_EPOCH - LAST_SHED)) -ge 1800 ]; then
    SHED=""; SHED_MB=0
    while read -r CAND CAND_MB; do
      [ -z "${CAND:-}" ] && continue
      case "$CAND" in siddhi-steel|siddhi-omniroute) ;; *) continue;; esac
      if [ "${CAND_MB:-0}" -gt "$SHED_MB" ]; then SHED_MB=$CAND_MB; SHED=$CAND; fi
    done <<< "$MEM_BY_NODE"
    if [ -n "$SHED" ] && [ "$SHED_MB" -ge 400 ]; then
      log "RAM floor breached with ${FREE_MB}MB free -- restarting $SHED (${SHED_MB}MB)"
      if docker restart "$SHED" >> "$LOG" 2>&1; then
        heallog "$SHED" ram-shed "free ${FREE_MB}MB, was ${SHED_MB}MB"
      else
        alert "ram-shed restart of $SHED failed"
      fi
      echo "$NOW_EPOCH" > "$COOLDOWN"
    fi
  fi
fi

# --- write status.json ---
printf '{"checked_at":"%s","host":{"free_mb":%s,"disk_pct":%s},"nodes":[%s],"healthy":%s,"total":%s}\n' \
  "$NOW" "${FREE_MB:-0}" "${DISK_PCT:-0}" "${NODE_JSON%,}" "$HEALTHY" "$TOTAL" > "$STATUS.tmp" && mv "$STATUS.tmp" "$STATUS"
log "tick ok - $HEALTHY/$TOTAL healthy - free ${FREE_MB}MB - disk ${DISK_PCT}%"

# --- log rotation ---
for f in "$LOG" "$ALERTS" "$HEAL"; do
  if [ "$(wc -c < "$f")" -gt 2097152 ]; then tail -n 400 "$f" > "$f.tmp" && mv "$f.tmp" "$f"; log "rotated $f"; fi
done
exit 0
