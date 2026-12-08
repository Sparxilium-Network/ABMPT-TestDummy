#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Install or upgrade the ABMPT-TestDummy central service (Linux/macOS; on Windows use setup.ps1).
#   config/config.conf   created from config.conf.example if missing; older formats are upgraded
#   secrets/token        token for AI clients; generated if missing (shown only once)
#   ownership            secrets/ is owned by the container user (uid 10001), token is chmod 400
#   start the service and wait for /health
#
# Usage (in the deploy directory): sudo ./setup.sh
#                                  sudo ./setup.sh upgrade   (after git pull, asks no questions)
# Safe to re-run: existing config and token are kept by default. This script never runs git pull
# and never changes AI client configuration.
set -euo pipefail

SERVICE_UID=10001
SERVICE=testdummy
SCRIPT=$(readlink -f "$0")
cd "$(dirname "$SCRIPT")"

MODE=
case ${1:-} in
  "") ;;
  upgrade) MODE=upgrade ;;
  -h|--help) sed -n '3,13p' "$SCRIPT" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "Usage: sudo ./setup.sh [upgrade]" >&2; exit 2 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
  echo "setup.sh needs root to set file ownership; re-running with sudo..."
  exec sudo -- bash "$SCRIPT" "$@"
fi

CONFIG=config/config.conf
CONFIG_EXAMPLE=config/config.conf.example
# config.conf format version written by this script; must match CONFIG_VERSION in src/config.ts
CONFIG_VERSION=1
TOKEN=secrets/token

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32mOK\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33m!!\033[0m  %s\n' "$*"; }
fail() { printf '  \033[31mERROR\033[0m  %s\n' "$*" >&2; exit 1; }

# ask_yes "question" Y|N  -> exit status 0 when the answer is yes
ask_yes() {
  local answer hint="[y/N]"
  [ "$2" = Y ] && hint="[Y/n]"
  read -rp "  $1 $hint " answer
  answer=${answer:-$2}
  [[ $answer =~ ^[Yy] ]]
}

command -v docker >/dev/null || fail "docker not found"
docker info >/dev/null 2>&1 || fail "The Docker daemon is not running"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 (docker compose) is required"
[ -f "$CONFIG_EXAMPLE" ] || fail "$CONFIG_EXAMPLE not found. Run this script from the project's deploy directory."
mkdir -p secrets

# ---- config.conf: create, or upgrade to CONFIG_VERSION ---------------------------------
# If docker compose up runs before the config file exists, Docker creates an empty directory
# at the mount point. Remove it automatically only if it holds nothing else (or just a copy of
# the example).
if [ -d "$CONFIG" ]; then
  leftover=$(find "$CONFIG" -mindepth 1 ! -name "$(basename "$CONFIG_EXAMPLE")" ! -name "$(basename "$CONFIG")" -print -quit)
  [ -z "$leftover" ] || fail "$CONFIG is a directory containing other files ($leftover). Move them away, delete the directory and re-run."
  for f in "$CONFIG"/*; do
    [ -e "$f" ] || continue
    cmp -s "$f" "$CONFIG_EXAMPLE" || fail "$CONFIG is a directory and $f differs from the example. Move it away, delete the directory and re-run."
  done
  rm -rf -- "$CONFIG"
  warn "Removed $CONFIG: it was a directory created by docker compose, not a file"
fi
if [ ! -f "$CONFIG" ]; then
  install -m 644 "$CONFIG_EXAMPLE" "$CONFIG"
  ok "Created $CONFIG from $CONFIG_EXAMPLE"
fi
config_version=$(sed -n 's/^config\.version=//p' "$CONFIG" | tr -d '[:space:]')
if [ -z "$config_version" ]; then
  sed -i '1i # File format version. setup upgrades older files when settings are added or renamed; do not edit.\nconfig.version=1\n' "$CONFIG"
  config_version=1
  ok "Added config.version=1 to $CONFIG"
fi
[[ $config_version =~ ^[0-9]+$ ]] || fail "config.version in $CONFIG is '$config_version', not a number."
if [ "$config_version" -gt "$CONFIG_VERSION" ]; then
  fail "$CONFIG is version $config_version, newer than this script knows ($CONFIG_VERSION). Run git pull first."
fi
while [ "$config_version" -lt "$CONFIG_VERSION" ]; do
  case $config_version in
    # 1) ... edit the existing file for settings added or renamed in version 2 ... ;;
    *) fail "No upgrade step from config.version=$config_version." ;;
  esac
  config_version=$((config_version + 1))
  sed -i "s/^config\.version=.*/config.version=$config_version/" "$CONFIG"
  ok "Upgraded $CONFIG to version $config_version"
done

# ---- mode ----------------------------------------------------------------------------
if [ -s "$TOKEN" ]; then
  if [ -z "$MODE" ]; then
    bold "Existing installation found"
    cat <<'EOF'
    1) Upgrade   keep all settings and the token, fix permissions, rebuild and restart
                 (run git pull yourself first; this script does not)
    2) Setup     review settings, or regenerate the token
EOF
    while [ -z "$MODE" ]; do
      read -rp "  Choose [1]: " choice
      case ${choice:-1} in
        1) MODE=upgrade ;;
        2) MODE=setup ;;
        *) warn "Please enter 1 or 2." ;;
      esac
    done
  fi
elif [ "$MODE" = upgrade ]; then
  fail "Nothing to upgrade: $TOKEN does not exist. Run sudo ./setup.sh (without upgrade)."
else
  MODE=setup
fi

# ---- token ---------------------------------------------------------------------------
new_token=
if [ "$MODE" = setup ]; then
  bold "1/2  Token for AI clients"
  if [ -s "$TOKEN" ] && ! ask_yes "A token already exists. Regenerate it? (every AI client must switch to the new token)" N; then
    ok "Keeping the existing $TOKEN"
  else
    new_token=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
    rm -f -- "$TOKEN"
    (umask 077 && printf '%s' "$new_token" > "$TOKEN")
    ok "Generated $TOKEN"
  fi
fi

# ---- ownership and permissions ---------------------------------------------------------
if [ "$MODE" = setup ]; then bold "2/2  Ownership and permissions (container user uid $SERVICE_UID)"; else bold "Ownership and permissions (container user uid $SERVICE_UID)"; fi
chown -R "$SERVICE_UID:$SERVICE_UID" secrets
chmod 700 secrets
chmod 400 "$TOKEN"
chmod 644 "$CONFIG"
ls -ln "$TOKEN" | sed 's/^/  /'
ok "secrets/ is owned by uid $SERVICE_UID"

# ---- start ---------------------------------------------------------------------------
health() {
  docker compose exec -T "$SERVICE" node -e "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1
}

echo
if [ "$MODE" = setup ] && ! ask_yes "Start (or restart) the service now?" Y; then
  echo
  echo "  Start it later with: docker compose up -d --build --force-recreate"
else
  docker compose up -d --build --force-recreate
  printf '  Waiting for the service '
  ready=
  state=
  for _ in $(seq 1 30); do
    sleep 2
    state=$(docker compose ps -a --format '{{.State}}' "$SERVICE" 2>/dev/null || true)
    # If startup fails (e.g. a bad setting) the container keeps restarting; don't wait for the timeout
    case $state in restarting|exited|dead) break ;; esac
    if health; then ready=1; break; fi
    printf '.'
  done
  echo
  if [ -z "$ready" ]; then
    case $state in
      restarting|exited|dead) warn "The service failed to start (container state: $state). Recent log:" ;;
      *) warn "The service was not ready within 60 seconds. Recent log:" ;;
    esac
    docker compose logs --tail=40 "$SERVICE"
    exit 1
  fi
  ok "Service is running"
fi

[ "$MODE" = setup ] || exit 0

if [ -n "$new_token" ]; then
  cat <<EOF

  Token (shown only this once; view it later with sudo cat $PWD/$TOKEN):

      $new_token

EOF
fi
unset new_token
server=$(hostname -I 2>/dev/null | awk '{print $1}')
cat <<EOF
  Next steps:
    On every machine running an AI client, set the environment variable ABMPT_TESTDUMMY_TOKEN to the
    token above, then add this entry to mcpServers in .mcp.json (other clients: docs/CLIENT-SETUP.md):

      "ABMPT-TestDummy": {
        "type": "http",
        "url": "http://${server:-<this host's address>}:3400/mcp",
        "headers": { "Authorization": "Bearer \${ABMPT_TESTDUMMY_TOKEN}" }
      }
EOF
