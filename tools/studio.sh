#!/usr/bin/env bash
# The Studio on your own computer. Needs Docker, nothing else. Guide: docs/run-locally.md
#
#   tools/studio.sh init              create .env.local, so you can fill in your own values before the first start
#   tools/studio.sh up                start at http://localhost:<STUDIO_PORT>, reachable from this computer only
#   tools/studio.sh up --tunnel       start at https://<TUNNEL_HOST> through your Cloudflare tunnel, until Ctrl-C
#   tools/studio.sh up --webhook-only start at the local address and let GitHub's webhook in, nothing else, until Ctrl-C
#   tools/studio.sh status            what runs, and at which address
#   tools/studio.sh down              stop it; the data stays
#   tools/studio.sh compose ...       any other docker compose command, for example: compose logs -f web
#
# Options: --project NAME (init and the first up: which Studio on this computer), --no-build (up: use the built images).
#
# Every setting is in .env.local. This script changes that file only once, when it creates it. It never prints a value of
# a secret, and it hands values to awk through the environment, so none shows up in the list of processes.
set -euo pipefail
cd "$(dirname "$0")/.."

settings=.env.local
template=.env.example
old=.env

say() { printf '%s\n' "$@"; }
stop() {
  printf '%s\n' "$@" >&2
  exit 1
}

# --- Reading and writing settings files --------------------------------------------------------------------------------

# Sets raw[NAME] (the text after "=", as written, also over several lines when it is quoted) and count[NAME] for a file
# of settings. The last line of a name wins, as in Compose.
read -r -d '' READ_SETTINGS <<'AWK' || true
function closed(text, quote,   i, c) {
  for (i = 2; i <= length(text); i++) {
    c = substr(text, i, 1)
    if (c == "\\" && quote == "\"") { i++; continue }
    if (c == quote) return 1
  }
  return 0
}
function read_settings(file,   line, name, value, quote, more) {
  while ((getline line < file) > 0) {
    sub(/\r$/, "", line)
    if (line !~ /^[ \t]*(export[ \t]+)?[A-Za-z_][A-Za-z0-9_]*[ \t]*=/) continue
    name = line
    sub(/=.*/, "", name)
    sub(/^[ \t]*(export[ \t]+)?/, "", name)
    sub(/[ \t]+$/, "", name)
    value = substr(line, index(line, "=") + 1)
    sub(/^[ \t]+/, "", value)
    quote = substr(value, 1, 1)
    if (quote == "\"" || quote == "\047")
      while (!closed(value, quote) && (getline more < file) > 0) value = value "\n" more
    if (!(name in count)) order[++names] = name
    raw[name] = value
    count[name]++
  }
  close(file)
}
AWK

# The value of one setting, without quotes and without a comment behind it.
value() {
  NAME="$1" FILE="${2:-$settings}" awk "$READ_SETTINGS"'
    BEGIN {
      read_settings(ENVIRON["FILE"])
      v = raw[ENVIRON["NAME"]]
      q = substr(v, 1, 1)
      if (q == "\"" || q == "\047") { v = substr(v, 2); sub(q "[^" q "]*$", "", v) }
      else { sub(/^#.*/, "", v); sub(/[ \t]+#.*/, "", v); sub(/[ \t]+$/, "", v) }
      printf "%s", v
    }'
}

has_data() {
  local volumes
  volumes=$(docker volume ls --format '{{.Name}}')
  [[ $'\n'"$volumes"$'\n' == *$'\n'"$1_postgres-data"$'\n'* ]]
}
is_running() { [[ -n "$(docker ps --quiet --filter "label=com.docker.compose.project=$1")" ]]; }

random_hex() { openssl rand -hex 32; }

# The time zone of this computer, or nothing.
own_zone() {
  local link
  link=$(readlink /etc/localtime 2>/dev/null || true)
  if [[ "$link" == *zoneinfo/* ]]; then printf '%s' "${link##*zoneinfo/}"; elif [[ -f /etc/timezone ]]; then tr -d '\n' </etc/timezone; fi
}

# Which Studio on this computer an old .env belongs to. Never a guess between two databases.
old_project() {
  local found=() p
  for p in invizo-studio invizo-studio-local; do
    if is_running "$p"; then found+=("$p"); fi
  done
  if [[ ${#found[@]} -eq 0 ]]; then
    for p in invizo-studio invizo-studio-local; do
      if has_data "$p"; then found+=("$p"); fi
    done
  fi
  [[ ${#found[@]} -le 1 ]] || stop "Docker holds the data of two Studios: ${found[*]}." \
    "Say which one this folder belongs to, for example: tools/studio.sh up --project ${found[0]}"
  [[ ${#found[@]} -eq 0 ]] || printf '%s' "${found[0]}"
}

create_settings() {
  [[ -f "$template" ]] || stop "$template is missing. Restore it from the repository."
  command -v openssl >/dev/null || stop "openssl is not installed. It creates the keys."
  local from="" name="$project" data="" zone
  if [[ -f "$old" ]]; then
    from="$old"
    [[ -n "$name" ]] || name=$(old_project)
  fi
  [[ -n "$name" ]] || name=$(value COMPOSE_PROJECT_NAME "$template")
  if has_data "$name"; then data=1; fi
  if [[ -z "$from" && -n "$data" ]]; then
    stop "Docker holds the data of a Studio named $name, but its settings are not in this folder." \
      "With new keys nobody could open that data. Copy its .env.local (or .env) here, or start a separate Studio:" \
      "  tools/studio.sh up --project my-studio"
  fi
  zone=$(own_zone)

  # Values this script decides. An empty one is written as empty.
  export SET_COMPOSE_PROJECT_NAME="$name"
  SET_S3_SECRET_ACCESS_KEY=$(random_hex)
  SET_POSTGRES_PASSWORD=$(random_hex)
  export SET_S3_SECRET_ACCESS_KEY SET_POSTGRES_PASSWORD
  # Used where the old file has no value of its own.
  export NEW_OWNER_EMAIL="owner@example.com" NEW_WORKSPACE_TIME_ZONE="$zone" NEW_S3_BUCKET="studio-media"
  NEW_ENCRYPTION_KEY=$(openssl rand -base64 32)
  NEW_AUTH_SECRET=$(random_hex)
  export NEW_ENCRYPTION_KEY NEW_AUTH_SECRET
  if [[ -n "$from" ]]; then
    # An old .env without a zone ran in the zone that was built in before.
    export NEW_WORKSPACE_TIME_ZONE="Europe/Berlin"
    # The old Compose file fixed the database password and stored it in the volume.
    if [[ -n "$data" ]]; then export SET_POSTGRES_PASSWORD="studio"; fi
    # The addresses people of this Studio have used so far.
    if [[ "$name" == invizo-studio ]]; then export SET_STUDIO_PORT=3000 SET_STORAGE_PORT=9000 SET_MAIL_PORT=8025; fi
    # compose.local.yaml emptied these two, so that the App saved on the Integrations page is used.
    if [[ "$name" == invizo-studio-local ]]; then export SET_GITHUB_APP_ID="" SET_GITHUB_APP_SLUG=""; fi
    # The host name of the old webhook tunnel is the one for the Studio now.
    local hook
    hook=$(value WEBHOOK_BASE_URL "$from")
    if [[ "$hook" =~ ^https://([A-Za-z0-9.-]+)/?$ ]]; then export SET_TUNNEL_HOST="${BASH_REMATCH[1]}" SET_WEBHOOK_BASE_URL=""; fi
  fi

  local made="$settings.new"
  (umask 077 && : >"$made")
  # The old Compose file set these itself, so what .env says about them was never used.
  FIXED=" NODE_ENV APP_URL DATABASE_URL SMTP_HOST SMTP_PORT SMTP_SECURE SMTP_USER SMTP_PASSWORD S3_ENDPOINT S3_PUBLIC_ENDPOINT S3_ACCESS_KEY_ID S3_FORCE_PATH_STYLE BACKUP_DIR " \
  FROM="$from" TEMPLATE="$template" MADE="$made" awk "$READ_SETTINGS"'
    BEGIN {
      if (ENVIRON["FROM"] != "") read_settings(ENVIRON["FROM"])
      out = ENVIRON["MADE"]
      while ((getline line < ENVIRON["TEMPLATE"]) > 0) {
        if (line !~ /^[A-Z][A-Z0-9_]*=/) { print line >> out; continue }
        name = line
        sub(/=.*/, "", name)
        listed[name] = 1
        if (("SET_" name) in ENVIRON) line = name "=" ENVIRON["SET_" name]
        else if (raw[name] == "" && ("NEW_" name) in ENVIRON) line = name "=" ENVIRON["NEW_" name]
        else if (name in count && index(ENVIRON["FIXED"], " " name " ") == 0) line = name "=" raw[name]
        print line >> out
      }
      for (i = 1; i <= names; i++) {
        name = order[i]
        if (count[name] > 1) twice = twice " " name
        if (name in listed) continue
        if (!extra++) print "\n# --- Taken over from .env, not known to .env.example ---" >> out
        print name "=" raw[name] >> out
      }
      close(out)
      if (twice != "") print "Named more than once in .env, the last value was taken:" twice
    }'
  # -n leaves a file alone that appeared in the meantime.
  mv -n "$made" "$settings"
  [[ ! -e "$made" ]] || stop "$settings appeared while it was being created. It was left as it is; the new one is $made."

  if [[ -n "$from" ]]; then
    say "Created $settings from $from for the Studio named $name. $from is unchanged and no longer used."
    [[ -z "$data" ]] || say "Its keys and database password stay the same, so everything is still there. The storage password is new."
    [[ "$name" != invizo-studio-local ]] || say "GITHUB_APP_ID and GITHUB_APP_SLUG are left empty as before: the App saved on the Integrations page is used."
  else
    say "Created $settings with new random keys for a Studio named $name."
  fi
  [[ -n "$(value BLOG_BASE_URL)" ]] || say "BLOG_BASE_URL is empty: until you set it, the Studio says \"your site\" instead of its address."
  [[ -n "$(value WORKSPACE_TIME_ZONE)" ]] || say "The time zone of this computer is not known. Choose one in the Studio, under Settings."
}

# --- Docker -----------------------------------------------------------------------------------------------------------

need_docker() {
  command -v docker >/dev/null || stop "Docker is not installed. The Studio runs in Docker Desktop or Docker Engine with Compose v2."
  docker info >/dev/null 2>&1 || stop "Docker does not answer. Start it, then try again."
}

# Works out the addresses for this start. A value of your own in .env.local wins, except with --tunnel.
addresses() {
  local own_app own_files host
  studio_port=$(value STUDIO_PORT)
  storage_port=$(value STORAGE_PORT)
  mail_port=$(value MAIL_PORT)
  own_app=$(value APP_URL)
  own_files=$(value S3_PUBLIC_ENDPOINT)
  host=$(value TUNNEL_HOST)
  files_host=$(value TUNNEL_FILES_HOST)
  export APP_URL="${own_app:-http://localhost:$studio_port}"
  export S3_PUBLIC_ENDPOINT="${own_files:-http://localhost:$storage_port}"
  TRUST_PROXY=$(value TRUST_PROXY)
  export TRUST_PROXY="${TRUST_PROXY:-false}"
  WEBHOOK_BASE_URL=$(value WEBHOOK_BASE_URL)
  [[ -n "$WEBHOOK_BASE_URL" || -z "$host" ]] || WEBHOOK_BASE_URL="https://$host"
  export WEBHOOK_BASE_URL
  if [[ "$mode" == tunnel ]]; then
    export APP_URL="https://$host" TRUST_PROXY=true
    if [[ -n "$own_files" ]]; then files_host=""; else export S3_PUBLIC_ENDPOINT="https://$files_host"; fi
  fi
}

compose() { docker compose --env-file "$settings" -f compose.yaml "$@"; }

# --- Tunnel -----------------------------------------------------------------------------------------------------------

tunnel_steps() {
  stop "$1" "" \
    "Set it up once, with a domain that is in your Cloudflare account:" \
    "  brew install cloudflared          (other systems: https://developers.cloudflare.com/tunnel/downloads/)" \
    "  cloudflared tunnel login" \
    "  cloudflared tunnel create my-studio" \
    "  cloudflared tunnel route dns my-studio studio-dev.example.com" \
    "  cloudflared tunnel route dns my-studio studio-dev-files.example.com" \
    "Then fill in $settings:" \
    "  TUNNEL_NAME=my-studio" \
    "  TUNNEL_HOST=studio-dev.example.com" \
    "  TUNNEL_FILES_HOST=studio-dev-files.example.com" \
    "The Studio and its files each need a name directly below your domain. Guide: docs/run-locally.md"
}

check_tunnel() {
  local name host files own_files n v known pattern='^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+$'
  name=$(value TUNNEL_NAME)
  host=$(value TUNNEL_HOST)
  files=$(value TUNNEL_FILES_HOST)
  own_files=$(value S3_PUBLIC_ENDPOINT)
  [[ -n "$name" ]] || tunnel_steps "TUNNEL_NAME is empty in $settings."
  [[ -n "$host" ]] || tunnel_steps "TUNNEL_HOST is empty in $settings."
  [[ "$host" =~ $pattern ]] || stop "TUNNEL_HOST in $settings must be a host name only, such as studio-dev.example.com."
  if [[ "$mode" == tunnel && -z "$own_files" ]]; then
    [[ -n "$files" ]] || tunnel_steps "TUNNEL_FILES_HOST is empty in $settings."
    [[ "$files" =~ $pattern ]] || stop "TUNNEL_FILES_HOST in $settings must be a host name only, such as studio-dev-files.example.com."
    [[ "$files" != "$host" ]] || stop "TUNNEL_HOST and TUNNEL_FILES_HOST in $settings must be two different names."
  fi
  command -v cloudflared >/dev/null || tunnel_steps "cloudflared is not installed."
  for n in ENCRYPTION_KEY AUTH_SECRET S3_SECRET_ACCESS_KEY; do
    v=$(value "$n")
    known=$(value "$n" "$template")
    [[ -n "$v" ]] || stop "$n is empty in $settings."
    if [[ "$v" == "$known" || "$v" == studio-local-secret ]]; then
      stop "$n in $settings is a value printed in this repository, so everybody knows it. The tunnel does not start." \
        "Put a new one there, from: openssl rand $([[ "$n" == ENCRYPTION_KEY ]] && echo "-base64 32" || echo "-hex 32")"
    fi
  done
}

# Not local to run_tunnel: the exit handler reads them after the function has ended.
tunnel_config=""
tunnel_pid=""

close_tunnel() {
  trap - EXIT INT TERM HUP
  if [[ -n "$tunnel_pid" ]]; then
    kill "$tunnel_pid" 2>/dev/null || true
    wait "$tunnel_pid" 2>/dev/null || true
  fi
  rm -f "$tunnel_config"
  say "" "The tunnel is closed."
  if [[ "$mode" == tunnel ]]; then say "To use the Studio at its local address again: tools/studio.sh up"; fi
}

run_tunnel() {
  local name host
  name=$(value TUNNEL_NAME)
  host=$(value TUNNEL_HOST)
  # Its own configuration, so a personal ~/.cloudflared/config.yml is not used. It holds host names and ports only.
  tunnel_config=$(mktemp "${TMPDIR:-/tmp}/studio-tunnel.XXXXXX")
  {
    say "ingress:"
    say "  - hostname: $host"
    if [[ "$mode" == webhook ]]; then say "    path: ^/api/github/webhook\$"; fi
    say "    service: http://localhost:$studio_port"
    if [[ "$mode" == tunnel && -n "$files_host" ]]; then
      say "  - hostname: $files_host"
      say "    service: http://localhost:$storage_port"
    fi
    say "  - service: http_status:404"
  } >"$tunnel_config"
  trap close_tunnel EXIT
  trap 'exit 130' INT TERM HUP
  cloudflared tunnel --no-autoupdate --config "$tunnel_config" run "$name" &
  tunnel_pid=$!
  wait "$tunnel_pid"
}

# --- Commands ---------------------------------------------------------------------------------------------------------

where() {
  say "Studio:      $1"
  say "Mail viewer: http://localhost:$mail_port (sign-in codes arrive here, on this computer only)"
}

command="${1:-}"
[[ $# -eq 0 ]] || shift
mode=local
project=""
build=--build
rest=()
if [[ "$command" == compose ]]; then
  rest=("$@")
else
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --tunnel) mode=tunnel ;;
      --webhook-only) mode=webhook ;;
      --no-build) build=--no-build ;;
      --project)
        project="${2:-}"
        [[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ ]] || stop "--project needs a name of small letters, digits, - and _."
        shift
        ;;
      *) stop "Unknown option: $1. See the top of tools/studio.sh." ;;
    esac
    shift
  done
fi

case "$command" in
  init)
    [[ ! -f "$settings" ]] || stop "$settings exists already and is left as it is."
    need_docker
    create_settings
    say "Fill in what you want to change, then: tools/studio.sh up"
    ;;
  up)
    need_docker
    if [[ ! -f "$settings" ]]; then
      create_settings
    elif [[ -n "$project" && "$project" != "$(value COMPOSE_PROJECT_NAME)" ]]; then
      stop "$settings belongs to the Studio named $(value COMPOSE_PROJECT_NAME). --project is only for the first start."
    fi
    [[ "$mode" == local ]] || check_tunnel
    addresses
    compose up -d "$build" --wait
    say ""
    where "$APP_URL"
    say "Sign in as:  $(value OWNER_EMAIL) (the first Owner)"
    if [[ "$mode" != local ]]; then
      if [[ "$mode" == webhook ]]; then say "Webhook:     https://$(value TUNNEL_HOST)/api/github/webhook"; fi
      say "The tunnel stays open until you press Ctrl-C."
      run_tunnel
    fi
    ;;
  down | status | compose)
    [[ -f "$settings" ]] || stop "There is no $settings yet. Start with: tools/studio.sh up"
    need_docker
    addresses
    case "$command" in
      down)
        compose down
        say "Stopped. The data stays; tools/studio.sh up starts it again."
        ;;
      status)
        compose ps --all
        running=$(compose exec -T web printenv APP_URL 2>/dev/null || true)
        if [[ -n "$running" ]]; then where "$running"; else say "The Studio is not running. Start it with: tools/studio.sh up"; fi
        ;;
      compose) compose ${rest[@]+"${rest[@]}"} ;;
    esac
    ;;
  *)
    sed -n '2,/^set -/p' tools/studio.sh | sed -e '$d' -e 's/^# \{0,1\}//' >&2
    [[ "$command" == help || "$command" == --help ]] || exit 2
    ;;
esac
