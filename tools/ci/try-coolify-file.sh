#!/usr/bin/env bash
#   tools/ci/try-coolify-file.sh [compose.coolify.yaml | compose.coolify-own-database.yaml]
# Starts the file with throwaway values in place of the ones Coolify makes, asks the Studio for its sign-in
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
file="${1:-compose.coolify.yaml}"
project="pressizo-try-$$"
compose() { docker compose -p "$project" --env-file /dev/null -f "$file" "$@"; }
made_network=""
clean_up() {
  compose down --volumes --timeout 5 >/dev/null 2>&1 || true
  [[ "$file" != *own-database* ]] || docker rm --force --volumes "$project-database" >/dev/null 2>&1 || true
  [[ -z "$made_network" ]] || docker network rm coolify >/dev/null 2>&1 || true
}
trap clean_up EXIT

if [[ "$file" == *own-database* ]]; then
  # Coolify makes this network when it is installed, and the database when the owner asks for one.
  docker network inspect coolify >/dev/null 2>&1 || { docker network create coolify >/dev/null && made_network=yes; }
  image=$(grep -om1 'postgres:17[^ ]*' compose.coolify.yaml)
  docker run --detach --name "$project-database" --network coolify --env POSTGRES_PASSWORD="$SERVICE_PASSWORD_64_POSTGRES" \
    --health-cmd "pg_isready -U postgres -h 127.0.0.1" --health-interval 1s --health-retries 60 "$image" >/dev/null
  until [[ "$(docker inspect --format '{{.State.Health.Status}}' "$project-database")" != starting ]]; do sleep 1; done
  export DATABASE_URL="postgres://postgres:$SERVICE_PASSWORD_64_POSTGRES@$project-database:5432/postgres"
fi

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
echo "The Studio starts from $file, without a mail server too."
