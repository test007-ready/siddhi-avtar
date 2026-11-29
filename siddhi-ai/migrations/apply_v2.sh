#!/bin/bash
# Sprint 1 migration runner (siddhi-pg @ siddhi-ai).
export PGPASSWORD=$(cat /tmp/pgpw)
psql -h 127.0.0.1 -U postgres -d siddhi -f /opt/siddhi-ai/migrations/2026_11_siddhi_v2_sovereign.sql 2>&1 | tail -6
echo "--- verify ---"
psql -h 127.0.0.1 -U postgres -d siddhi -tAc "select count(*) from siddhi_connected_platforms" 2>&1 | tail -1
psql -h 127.0.0.1 -U postgres -d siddhi -tAc "select count(*) from siddhi_trajectory_events" 2>&1 | tail -1
