#!/usr/bin/env bash
# Deploy guard: wait while any candidate interview is live, so a PROD deploy never
# recreates the app / voice containers under a running interview (incident 30 Nov 2026:
# a candidate's interview died mid-way when the containers were recreated).
#
# Live = sessions.status IN_PROGRESS, interviewBeganAt set, not superseded, and a
# heartbeat within the last 30 s. The check is a read-only SELECT
# (PGOPTIONS default_transaction_read_only=on) run inside the db container with the
# container's own POSTGRES_USER / POSTGRES_DB, so no new secrets are needed.
#
# Behaviour:
#   0 live sessions           → exit 0 (deploy continues)
#   still live after max wait → exit 1 with a clear message (deploy FAILS; re-run later)
#   count unreadable          → warn and exit 0 after 3 straight failures (DB down = no
#                               interview can be progressing; the deploy may be the fix)
#   SKIP_LIVE_SESSION_GUARD=true → skip with a warning (manual "Run workflow" override)
#
# Env: DC (docker compose command, default "docker compose -f docker-compose.prod.yml"),
#      MAX_WAIT_SECONDS (default 1200 = 20 min), POLL_SECONDS (default 30),
#      LIVE_SESSION_COUNT_CMD (tests only: command that prints the count).
set -uo pipefail

MAX_WAIT_SECONDS="${MAX_WAIT_SECONDS:-1200}"
POLL_SECONDS="${POLL_SECONDS:-30}"
DC="${DC:-docker compose -f docker-compose.prod.yml}"

LIVE_SESSIONS_SQL="SELECT count(*) FROM sessions WHERE status = 'IN_PROGRESS' AND \"interviewBeganAt\" IS NOT NULL AND \"supersededAt\" IS NULL AND \"lastHeartbeatAt\" > now() - interval '30 seconds';"

if [ "${SKIP_LIVE_SESSION_GUARD:-false}" = "true" ]; then
  echo "::warning::Live-interview deploy guard SKIPPED (manual override). Running interviews may be interrupted."
  exit 0
fi

count_live() {
  if [ -n "${LIVE_SESSION_COUNT_CMD:-}" ]; then
    bash -c "$LIVE_SESSION_COUNT_CMD"
    return
  fi
  printf '%s\n' "$LIVE_SESSIONS_SQL" | $DC exec -T -e PGOPTIONS='-c default_transaction_read_only=on' db \
    sh -c 'psql -U "$POSTGRES_USER" -d "${POSTGRES_DB:-$POSTGRES_USER}" -XAtq -v ON_ERROR_STOP=1'
}

waited=0
failures=0
while :; do
  raw="$(count_live 2>/dev/null)"
  status=$?
  live="$(printf '%s' "$raw" | tr -dc '0-9')"
  if [ "$status" -ne 0 ] || [ -z "$live" ]; then
    failures=$((failures + 1))
    echo "Could not read live interview count (attempt ${failures}/3)." >&2
    if [ "$failures" -ge 3 ]; then
      echo "::warning::Live-interview count unreadable after 3 attempts; continuing the deploy (database not answering means no interview can be progressing)."
      exit 0
    fi
  else
    failures=0
    if [ "$live" -eq 0 ]; then
      echo "No live interviews. Deploy can proceed (waited ${waited}s)."
      exit 0
    fi
    echo "${live} live interview(s) in progress; waiting (${waited}s of ${MAX_WAIT_SECONDS}s)…"
  fi
  if [ "$waited" -ge "$MAX_WAIT_SECONDS" ]; then
    echo "::error::Deploy aborted: ${live:-unknown} interview(s) still live after ${MAX_WAIT_SECONDS}s. Nothing was restarted. Re-run the Deploy workflow when they finish (or use Run workflow with skip_live_session_guard)." >&2
    exit 1
  fi
  sleep "$POLL_SECONDS"
  waited=$((waited + POLL_SECONDS))
done
