#!/usr/bin/env bash
# Runs the Cloudflare tunnel that gives the local Studio (compose.local.yaml) a public webhook address, so
# "Create GitHub App" works on localhost and GitHub can send push events.
#
#   tools/webhook-tunnel.sh        keep it running; Ctrl-C closes the tunnel
#
# Only /api/github/webhook is reachable from outside (that route checks GitHub's signature); every other path
# answers 404. Set up once, with your own hostname on a domain in your Cloudflare account:
#
#   cloudflared tunnel login
#   cloudflared tunnel create invizo-studio-dev
#   cloudflared tunnel route dns invizo-studio-dev studio-dev.example.com
#   put WEBHOOK_BASE_URL=https://studio-dev.example.com in .env, then start the web service again
#
# STUDIO_TUNNEL and STUDIO_PORT change the tunnel name and the local port.
set -euo pipefail
cd "$(dirname "$0")/.."

tunnel="${STUDIO_TUNNEL:-invizo-studio-dev}"
port="${STUDIO_PORT:-3010}"
command -v cloudflared >/dev/null || { echo "cloudflared is not installed: brew install cloudflared" >&2; exit 1; }

base=$(sed -n 's/^WEBHOOK_BASE_URL=//p' .env 2>/dev/null | tail -1)
[[ "$base" =~ ^https://([A-Za-z0-9.-]+)/?$ ]] || {
  echo "Set WEBHOOK_BASE_URL in .env to the tunnel's https address first (see the top of this file)." >&2
  exit 1
}
host="${BASH_REMATCH[1]}"

work=$(mktemp -d)
pid=""
cleanup() {
  trap - EXIT
  [[ -z "$pid" ]] || kill "$pid" 2>/dev/null || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM HUP

# Its own config file, so a personal ~/.cloudflared/config.yml is not used.
cat >"$work/config.yml" <<YAML
ingress:
  - hostname: $host
    path: ^/api/github/webhook$
    service: http://localhost:$port
  - service: http_status:404
YAML

echo "https://$host/api/github/webhook goes to http://localhost:$port. Ctrl-C closes the tunnel."
cloudflared tunnel --no-autoupdate --config "$work/config.yml" run "$tunnel" &
pid=$!
wait "$pid"
