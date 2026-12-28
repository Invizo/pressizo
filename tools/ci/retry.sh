#!/usr/bin/env bash
#   tools/ci/retry.sh <seconds> <command...>
# Runs a command that talks to a registry, at most three times. A try that takes longer than <seconds> is stopped:
# an upload that hangs is quicker to start again, because the registry keeps the layers it already has.
set -uo pipefail
limit="$1"
shift
for try in 1 2 3; do
  timeout --kill-after=5 "$limit" "$@" && exit 0
  echo "Try $try of 3 failed or took longer than $limit s: $*" >&2
  [[ "$try" == 3 ]] || sleep "${RETRY_PAUSE:-5}"
done
exit 1
