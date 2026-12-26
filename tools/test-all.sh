#!/usr/bin/env bash
# Runs every test gate, keeps going after a failure, writes a summary and
# exits non-zero if any gate failed. Used by compose.test.yaml.
set -uo pipefail
cd "$(dirname "$0")/.."
mkdir -p test-results
summary=test-results/summary.md
: > "$summary"
failed=0

run() {
  local name="$1"; shift
  local log="test-results/${name}.log"
  local start=$SECONDS
  if "$@" > "$log" 2>&1; then
    echo "| $name | passed | $((SECONDS - start))s |" >> "$summary"
    echo "PASS $name"
  else
    echo "| $name | FAILED | $((SECONDS - start))s |" >> "$summary"
    echo "FAIL $name (see $log)"
    tail -40 "$log"
    failed=1
  fi
}

if [[ -n "${MAILPIT_URL:-}" ]]; then
  for _ in $(seq 1 30); do node -e "fetch(process.argv[1]).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" "$MAILPIT_URL/readyz" && break; sleep 1; done
fi

run lint pnpm -s lint
run typecheck pnpm -s typecheck
run text-check pnpm -s check:text
run format pnpm -s exec prettier --check . --log-level warn
run unit pnpm -s exec vitest run --project unit --reporter=default --reporter=json --outputFile.json=test-results/unit.json
# One file at a time: this container shares 4 GB with the whole stack (vitest.config.ts).
export INT_WORKERS=1
run integration pnpm -s exec vitest run --project integration --passWithNoTests --reporter=default --reporter=json --outputFile.json=test-results/integration.json
run contract pnpm -s exec vitest run --project contract --passWithNoTests --reporter=default --reporter=json --outputFile.json=test-results/contract.json
run e2e pnpm -s exec playwright test
run live pnpm -s test:live

{
  echo "| Gate | Result | Time |"
  echo "| --- | --- | --- |"
  cat "$summary"
} > "$summary.tmp" && mv "$summary.tmp" "$summary"
cat "$summary"
exit $failed
