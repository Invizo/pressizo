#!/usr/bin/env bash
# Creates .env from .env.example with fresh random secrets for local use.
# Refuses to overwrite an existing .env.
set -euo pipefail
cd "$(dirname "$0")/.."
if [[ -f .env ]]; then
  echo ".env already exists; leaving it unchanged." >&2
  exit 0
fi
key=$(openssl rand -base64 32)
secret=$(openssl rand -base64 48 | tr -d '\n')
sed -e "s|^ENCRYPTION_KEY=.*|ENCRYPTION_KEY=${key}|" \
    -e "s|^AUTH_SECRET=.*|AUTH_SECRET=${secret}|" \
    -e "s|^OWNER_EMAIL=.*|OWNER_EMAIL=owner@example.com|" \
    .env.example > .env
chmod 600 .env
echo "Created .env with new local secrets. Owner address: owner@example.com"
