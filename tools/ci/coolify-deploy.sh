#!/usr/bin/env bash
#   COOLIFY_WEBHOOK=<deploy webhook of the resource> COOLIFY_TOKEN=<API token> tools/ci/coolify-deploy.sh
# Asks Coolify to deploy, after the images of a release are published. Without the two values it does nothing.
# Shows neither value, and fails unless Coolify says that a deployment was queued.
set -euo pipefail
if [[ -z "${COOLIFY_WEBHOOK:-}" && -z "${COOLIFY_TOKEN:-}" ]]; then
  echo "No Coolify server is set for this repository: nothing to deploy."
  exit 0
fi
if [[ -z "${COOLIFY_WEBHOOK:-}" || -z "${COOLIFY_TOKEN:-}" ]]; then
  echo "Set both COOLIFY_WEBHOOK and COOLIFY_TOKEN, or neither." >&2
  exit 1
fi
answer=$(mktemp)
trap 'rm -f "$answer"' EXIT
# From standard input, so that the token is not in the list of processes.
status=$(printf 'url = "%s"\nheader = "Authorization: Bearer %s"\n' "$COOLIFY_WEBHOOK" "$COOLIFY_TOKEN" |
  curl --config - --silent --request POST --max-time 60 --output "$answer" --write-out '%{http_code}') || {
  echo "Coolify did not answer." >&2
  exit 1
}
# 200 alone is not enough: Coolify also answers 200 when it refuses the resource.
if [[ "$status" != 2?? ]] || ! grep -q '"deployment_uuid":"[^"]' "$answer"; then
  echo "Coolify queued no deployment (HTTP $status). Check the webhook, and that the token has the deploy permission." >&2
  exit 1
fi
echo "Coolify queued the deployment."
