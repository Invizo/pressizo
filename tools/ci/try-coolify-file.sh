#!/usr/bin/env bash
# Starts compose.coolify.yaml with throwaway values in place of the ones Coolify makes, asks the Studio for its sign-in
# page and removes everything again. The images must exist: PRESSIZO_VERSION names their tag.
set -euo pipefail
cd "$(dirname "$0")/../.."
export SERVICE_URL_WEB=https://studio.example.com SERVICE_URL_S3=https://studio-files.example.com
SERVICE_REALBASE64_ENCRYPTION=$(openssl rand -base64 32)
SERVICE_HEX_64_AUTH=$(openssl rand -hex 32)
SERVICE_PASSWORD_64_POSTGRES=$(openssl rand -hex 32)
SERVICE_USER_STORAGE=$(openssl rand -hex 8)
SERVICE_PASSWORD_64_STORAGE=$(openssl rand -hex 32)
export SERVICE_REALBASE64_ENCRYPTION SERVICE_HEX_64_AUTH SERVICE_PASSWORD_64_POSTGRES SERVICE_USER_STORAGE SERVICE_PASSWORD_64_STORAGE
# Nothing listens there: the Studio has to stay online without a mail server.
export OWNER_EMAIL=owner@example.com SMTP_HOST=mail.example.com MAIL_FROM="Pressizo <studio@example.com>"
project="pressizo-try-$$"
compose() { docker compose -p "$project" --env-file /dev/null -f compose.coolify.yaml "$@"; }
trap 'compose down --volumes --timeout 5 >/dev/null 2>&1 || true' EXIT

compose up -d --pull missing --wait --wait-timeout 240 || {
  compose ps --all
  compose logs --tail 60
  exit 1
}
inside() { compose exec -T web node -e "$1"; }
inside "fetch('http://127.0.0.1:3000/sign-in').then(async r=>{const t=await r.text();if(!r.ok||!t.includes('Pressizo'))throw new Error('no sign-in page: '+r.status)})"
inside "fetch('http://127.0.0.1:3000/api/health/ready').then(async r=>{const {checks}=await r.json();console.log(checks);if(checks.database!=='ok'||checks.storage!=='ok')throw new Error('not ready')})"
# The storage is public on a server: without a signed link it must give nothing away.
inside "Promise.all(['/','/studio-media','/rustfs/console/'].map(async p=>{const r=await fetch('http://s3:9000'+p);console.log(p,r.status);if(r.ok)throw new Error(p+' is open to everybody')}))"
echo "The Studio starts from compose.coolify.yaml, without a mail server too."
