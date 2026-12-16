#!/bin/bash
# Start the fake Google + the app (wrangler dev) with a fresh local database.
cd "$(dirname "$0")/.."
LOGS="${LOGS:-.test-logs}"; mkdir -p "$LOGS"
[ -f .dev.vars ] || cp .dev.vars.example .dev.vars
pkill -f "test/mock-google.mjs" 2>/dev/null; pkill -f "wrangler dev --local --port 8787" 2>/dev/null; pkill -f "workerd serve" 2>/dev/null; sleep 1
rm -rf .wrangler/state
npx wrangler d1 migrations apply greenhaven-shop --local > "$LOGS/migr.log" 2>&1 || { cat "$LOGS/migr.log"; exit 1; }
nohup node test/mock-google.mjs > "$LOGS/mock.log" 2>&1 & echo $! > .mock.pid
nohup npx wrangler dev --local --port 8787 --ip 127.0.0.1 > "$LOGS/wrangler.log" 2>&1 & echo $! > .wrangler.pid
for i in $(seq 1 90); do curl -s -o /dev/null http://127.0.0.1:8787/api/me && break; sleep 1; done
curl -s http://127.0.0.1:8787/api/me; echo
