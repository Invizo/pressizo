#!/usr/bin/env bash
# The fast gates used before every task commit, side by side: lint, types, texts, format and every unit test.
# While working, `pnpm check` is quicker: it runs what the change touches, integration tests included.
set -euo pipefail
cd "$(dirname "$0")/.."
exec node tools/check.mjs --all
