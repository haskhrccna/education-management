#!/usr/bin/env bash
# E2E runner: reset E2E DB → seed → verify server is on the E2E DB → maestro test.
set -euo pipefail

E2E_DB_URL="postgresql://postgres:postgres@localhost:5433/quran_review_test"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$SCRIPT_DIR/../../packages/server"
# the optional argument is relative to mobile/e2e/ (e.g. "flows/auth"); default: all flows
selection="${1:-flows}"
FLOWS="$SCRIPT_DIR/$selection"

echo "==> [1/4] E2E database up + reset"
(cd "$SERVER_DIR" && docker compose -f docker-compose.test.yml up -d --wait)
# terminate lingering connections so migrate reset cannot fail on an open pool
(cd "$SERVER_DIR" && docker compose -f docker-compose.test.yml exec -T db-test \
  psql -U postgres -d postgres -c \
  "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname='quran_review_test' AND pid <> pg_backend_pid();" >/dev/null)
(cd "$SERVER_DIR" && DATABASE_URL="$E2E_DB_URL" npx prisma migrate reset --force --skip-seed)

echo "==> [2/4] E2E seed"
(cd "$SERVER_DIR" && DATABASE_URL="$E2E_DB_URL" npx ts-node src/prisma/seed-e2e.ts)

echo "==> [3/4] Server checks"
if ! curl -fsS http://localhost:4000/api/health >/dev/null 2>&1; then
  echo "ERROR: server not running on :4000."
  echo "Start it with:  cd packages/server && DATABASE_URL=\"$E2E_DB_URL\" npm run dev"
  exit 1
fi
# parent@ exists ONLY in the E2E seed → proves the server is on the E2E DB, not dev.
LOGIN_STATUS=$(curl -s -o /dev/null -w "%{http_code}" -X POST http://localhost:4000/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"parent@quran-review.com","password":"'"${SEED_PARENT_PASSWORD:-Parent1234!}"'"}')
if [ "$LOGIN_STATUS" != "200" ]; then
  echo "ERROR: server on :4000 is NOT connected to the E2E database (parent login returned $LOGIN_STATUS)."
  echo "Restart it with:  cd packages/server && DATABASE_URL=\"$E2E_DB_URL\" npm run dev"
  exit 1
fi

node "$SCRIPT_DIR/../scripts/check-testids.js"

echo "==> [4/4] Maestro: $FLOWS"
case "${selection%/}" in
  flows)
    for suite in auth student teacher admin; do
      maestro test "$SCRIPT_DIR/flows/$suite"
    done
    ;;
  flows/journeys) ;;
  *) maestro test "$FLOWS"; exit 0 ;;
esac

# Keychain and app resets do not undo grades, streaks or roster changes.
# Keep the schema and migration ledger intact while the API is running.
for journey in "$SCRIPT_DIR"/flows/journeys/*.yaml; do
  (cd "$SERVER_DIR" && DATABASE_URL="$E2E_DB_URL" npx ts-node -e \
    'import "./src/types/express";
     import {truncateAll, disconnect} from "./src/__integration__/db";
     truncateAll().finally(disconnect).catch(e => {console.error(e); process.exitCode = 1;});')
  (cd "$SERVER_DIR" && DATABASE_URL="$E2E_DB_URL" npx ts-node src/prisma/seed-e2e.ts)
  maestro test "$journey"
done
