#!/usr/bin/env bash
# Starts Postgres, S3 and Mailpit from compose.test.yaml (same images, settings and health checks) with their ports
# published. `start` returns at once so the image pull overlaps with the install; `wait` blocks until they are healthy.
set -euo pipefail
cd "$(dirname "$0")/../.."
logs=test-results/ci-logs
mkdir -p "$logs"
case "${1:-}" in
  start)
    rm -f "$logs/services.status"
    (
      status=0
      # Docker Hub sometimes answers 502, which used to fail the whole lane before its first test.
      tools/ci/retry.sh 90 docker compose -f compose.test.yaml -f compose.ci.yaml pull -q postgres s3 mailpit > "$logs/services.log" 2>&1 || true
      docker compose -f compose.test.yaml -f compose.ci.yaml up -d --wait postgres s3 mailpit >> "$logs/services.log" 2>&1 || status=$?
      echo "$status" > "$logs/services.status"
    ) > /dev/null 2>&1 &
    ;;
  wait)
    for _ in $(seq 1 330); do
      [[ -f "$logs/services.status" ]] && break
      sleep 1
    done
    cat "$logs/services.log" || true
    [[ "$(cat "$logs/services.status" 2>/dev/null)" == "0" ]]
    ;;
  *)
    echo "usage: $0 start|wait" >&2
    exit 2
    ;;
esac
