#!/usr/bin/env bash
# Runs one lane of the Playwright suite on a CI runner without building images: the same stack as compose.test.yaml,
# started as plain processes next to Postgres, S3 and Mailpit service containers. Every service reads the environment
# that compose.test.yaml gives it (`docker compose config`), so the settings cannot drift from the compose file.
#
#   tools/ci/e2e-lane.sh --project=desktop-light --shard=1/4
#
# Needs: WEB_BUILD_DIR (the Next.js standalone output with .next/static copied in), the host names web, postgres, s3,
# mailpit (127.0.0.1) and mocks (127.0.0.2) in /etc/hosts, jq, and an installed workspace.
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${WEB_BUILD_DIR:?set WEB_BUILD_DIR to the standalone web build}"
root="$PWD"
logs="$root/test-results/ci-logs"
mkdir -p "$logs"
config="$(mktemp)"
docker compose -f compose.test.yaml config --format json > "$config"

# Prints `export KEY='value'` lines for one compose service, ready to eval in a subshell.
env_of() {
  jq -r --arg s "$1" '.services[$s].environment // {} | to_entries[] | "export \(.key)=\(.value | tostring | @sh)"' "$config"
}
# A throwaway GitHub App key for the mock GitHub, which does not check the signature (same as compose.test.yaml).
app_key() {
  node -e "process.stdout.write(require('crypto').generateKeyPairSync('rsa',{modulusLength:2048,privateKeyEncoding:{type:'pkcs8',format:'pem'},publicKeyEncoding:{type:'spki',format:'pem'}}).privateKey)"
}

# The folder of the backups, shared by the web apps and the worker. pg_dump comes from the Postgres container, because
# the client on the runner may be older than the server.
backups="$(mktemp -d)"
STUDIO_PG_CONTAINER="$(docker compose -f compose.test.yaml ps -q postgres)"
export STUDIO_PG_CONTAINER
export PATH="$root/tools/local/pg-bin:$PATH"

pids=()
cleanup() {
  for pid in "${pids[@]:-}"; do
    [[ -n "$pid" ]] && kill -- "-$pid" 2>/dev/null || true
  done
}
trap cleanup EXIT

# start <service> <directory> <command...>: runs in its own process group, logs to test-results/ci-logs/<service>.log.
start() {
  local service="$1" dir="$2"
  shift 2
  (
    eval "$(env_of "${service%%@*}")"
    export BACKUP_DIR="$backups"
    cd "$dir"
    exec setsid "$@"
  ) > "$logs/$service.log" 2>&1 &
  pids+=("$!")
}

wait_for() {
  local name="$1"
  shift
  for _ in $(seq 1 90); do
    if "$@" > /dev/null 2>&1; then
      echo "ready: $name"
      return 0
    fi
    sleep 1
  done
  echo "not ready after 90 s: $name" >&2
  for log in "$logs"/*.log; do
    echo "--- $log"
    tail -30 "$log"
  done
  return 1
}

(
  eval "$(env_of migrate)"
  pnpm -s --filter @studio/core db:migrate
) > "$logs/migrate.log" 2>&1 || {
  tail -30 "$logs/migrate.log"
  exit 1
}

# Two mock servers on port 4010: `mocks` (127.0.0.2) for the main app, localhost for the setup app.
MOCK_HOST=127.0.0.2 start mocks "$root" pnpm -s --filter @studio/mock-servers start
MOCK_HOST=127.0.0.1 start mocks-setup "$root" pnpm -s --filter @studio/mock-servers start
wait_for "mocks" curl -fsS http://mocks:4010/health
wait_for "mocks-setup" curl -fsS http://127.0.0.1:4010/health

GITHUB_APP_PRIVATE_KEY="$(app_key)" PORT=3000 HOSTNAME=0.0.0.0 start web "$WEB_BUILD_DIR" node apps/web/server.js
GITHUB_APP_PRIVATE_KEY="$(app_key)" start worker "$root" pnpm -s --filter @studio/worker start
start web-setup "$WEB_BUILD_DIR" node apps/web/server.js
wait_for "web" curl -fsS http://localhost:3000/api/health/live
wait_for "web-setup" curl -fsS http://localhost:3001/api/health/live
wait_for "worker heartbeat" node -e "const t=+require('fs').readFileSync('/tmp/studio-worker-heartbeat','utf8');process.exit(Date.now()-t<60000?0:1)"

(
  eval "$(env_of test)"
  exec pnpm -s exec playwright test "$@"
)
