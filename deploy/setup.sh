#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# Install or upgrade the ABMPT-TestDummy central service (Linux/macOS; on Windows use setup.ps1).
#   config/config.conf   created from config.conf.example if missing; older formats are upgraded
#   secrets/token        token for AI clients; generated if missing (shown only once)
#   .env                 TESTDUMMY_BIND_IP and TESTDUMMY_PORT: the host address and port AI
#                        clients connect to (default 0.0.0.0, i.e. every interface, and 3400)
#   ssh/                 optional admin channel for the desktop GUI (SSH, off by default):
#                        host_ed25519 (generated) and admin_keys (chosen public keys)
#   ownership            secrets/ and ssh/ are owned by the container user (uid 10001)
#   start the service, wait for /health and print the port and the MCP URL
#
# Usage (in the deploy directory): sudo ./setup.sh
#                                  sudo ./setup.sh upgrade   (after git pull, asks no questions)
# Safe to re-run: existing config, address, port and token are kept by default. This script never runs
# git pull and never changes AI client configuration.
#
# In a terminal the prompts use gum (arrow keys, Enter to confirm, Ctrl+C to cancel), installed
# on first run when missing (Linux only): from the system's repositories, else (asked) Charm's
# APT repository or the SHA-256 pinned GitHub release. With TESTDUMMY_SETUP_PLAIN=1, when gum
# cannot be installed, or without a terminal: plain text prompts.
set -euo pipefail

SERVICE_UID=10001
SERVICE=testdummy
DEFAULT_PORT=3400   # TESTDUMMY_PORT in .env; the container always listens on 3400 inside
DEFAULT_SSH_PORT=3401   # TESTDUMMY_SSH_PORT in .env; the admin SSH channel listens on 3401 inside
SCRIPT=$(readlink -f "$0")
cd "$(dirname "$SCRIPT")"

MODE=
case ${1:-} in
  "") ;;
  upgrade) MODE=upgrade ;;
  -h|--help) sed -n '3,20p' "$SCRIPT" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "Usage: sudo ./setup.sh [upgrade]" >&2; exit 2 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
  echo "setup.sh needs root to set file ownership; re-running with sudo..."
  exec sudo -- bash "$SCRIPT" "$@"
fi

CONFIG=config/config.conf
CONFIG_EXAMPLE=config/config.conf.example
# config.conf format version written by this script; must match CONFIG_VERSION in src/config.ts
CONFIG_VERSION=2
TOKEN=secrets/token
ENV_FILE=.env
SSH_DIR=ssh
SSH_KEYS=$SSH_DIR/admin_keys
SSH_HOST_KEY=$SSH_DIR/host_ed25519

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32mOK\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33m!!\033[0m  %s\n' "$*"; }
fail() { printf '  \033[31mERROR\033[0m  %s\n' "$*" >&2; exit 1; }

# ---- Screens: gum or plain text ---------------------------------------------------------
# gum (https://github.com/charmbracelet/gum) draws the prompts in place: arrow keys move,
# Enter confirms, Ctrl+C cancels. Same setup as ABMPT's setup.sh.
GUM_VERSION=2.0.2   # GitHub release used when no APT package is wanted
GUM_SHA256_x86_64=d842e06d93dbed90af48cb8dd10698db6f22e331fc40346bb37bbc753109edc2
GUM_SHA256_arm64=8ebf8b54ec1e8c81f2bb58b59ff9b70998186a4d11375f0cf357b80e0ccfa1d5

# apt_quiet ARGS...: apt-get without prompts or progress output
apt_quiet() { DEBIAN_FRONTEND=noninteractive apt-get -qq "$@" >/dev/null 2>&1; }

# gum_from_github: install the pinned gum release to /usr/local/bin after checking its SHA-256
gum_from_github() {
  local arch sum tmp name
  case $(uname -m) in
    x86_64|amd64) arch=x86_64; sum=$GUM_SHA256_x86_64 ;;
    aarch64|arm64) arch=arm64; sum=$GUM_SHA256_arm64 ;;
    *) warn "No pinned gum build for $(uname -m)."; return 1 ;;
  esac
  command -v curl >/dev/null || { warn "curl is needed to download gum."; return 1; }
  command -v sha256sum >/dev/null || { warn "sha256sum is needed to check gum."; return 1; }
  name=gum_${GUM_VERSION}_Linux_$arch
  tmp=$(mktemp -d)
  echo "  downloading $name.tar.gz from github.com/charmbracelet/gum ..."
  if curl -fsSL --proto '=https' -o "$tmp/gum.tar.gz" \
       "https://github.com/charmbracelet/gum/releases/download/v$GUM_VERSION/$name.tar.gz" \
     && printf '%s  %s\n' "$sum" "$tmp/gum.tar.gz" | sha256sum -c - >/dev/null \
     && tar -xzf "$tmp/gum.tar.gz" -C "$tmp" "$name/gum" \
     && install -m 0755 "$tmp/$name/gum" /usr/local/bin/gum; then
    rm -rf -- "$tmp"
    ok "gum $GUM_VERSION installed to /usr/local/bin/gum (SHA-256 verified)"
  else
    rm -rf -- "$tmp"
    warn "Download or SHA-256 check of gum failed; nothing was installed."
    return 1
  fi
}

# gum_from_charm_apt: add Charm's signed APT repository (as in gum's README) and install gum
gum_from_charm_apt() {
  local need=()
  command -v curl >/dev/null || need+=(curl)
  command -v gpg >/dev/null || need+=(gnupg)
  [ -e /etc/ssl/certs/ca-certificates.crt ] || need+=(ca-certificates)
  if [ ${#need[@]} -gt 0 ]; then
    apt_quiet install -y "${need[@]}" || return 1
  fi
  mkdir -p /etc/apt/keyrings
  curl -fsSL --proto '=https' https://repo.charm.sh/apt/gpg.key \
    | gpg --dearmor --yes -o /etc/apt/keyrings/charm.gpg || return 1
  echo "deb [signed-by=/etc/apt/keyrings/charm.gpg] https://repo.charm.sh/apt/ * *" \
    > /etc/apt/sources.list.d/charm.list
  apt_quiet update && apt_quiet install -y gum
}

# ensure_gum: install gum when it is missing -> exit status 0 when gum can be used.
# When the system's repositories have it (Debian 13 and later), apt installs it; elsewhere the
# user picks Charm's APT repository or the SHA-256 pinned GitHub release. Linux only.
ensure_gum() {
  local answer
  command -v gum >/dev/null && return 0
  [ "$(uname -s)" = Linux ] || return 1
  bold "Installing gum (draws the setup screens)"
  if command -v apt-get >/dev/null; then
    apt_quiet update || true
    # grep without -q reads all input: with pipefail an early exit would fail apt-cache (SIGPIPE)
    if LC_ALL=C apt-cache policy gum 2>/dev/null | grep 'Candidate: [0-9]' >/dev/null; then
      apt_quiet install -y gum && { ok "gum installed from this system's repositories"; return 0; }
      warn "apt-get install gum failed."
      return 1
    else
      echo "  gum is not in this system's package repositories."
      echo "  Answer n to download gum $GUM_VERSION from GitHub instead (checked against a pinned SHA-256)."
      read -rp "  Add Charm's APT repository (repo.charm.sh, signed) and install gum from it? [Y/n] " answer || answer=
      if [[ ${answer:-Y} =~ ^[Yy] ]]; then
        gum_from_charm_apt && { ok "gum installed from repo.charm.sh"; return 0; }
        warn "Installing gum from repo.charm.sh failed."
        return 1
      fi
    fi
  fi
  gum_from_github
}

# say TEXT: details above a prompt, on stderr so $(ask_text ...) captures only the answer
say() { [ -n "$1" ] && printf '%s\n\n' "$1" | sed 's/^./  &/' >&2; return 0; }
# answered "Question" ANSWER: gum clears its prompt; keep the answer on screen (stderr)
answered() { printf '  %s \033[36m%s\033[0m\n' "$1" "$2" >&2; }

# Ctrl+C in a gum prompt (or a gum failure) cancels setup
cancelled() {
  fail "Setup cancelled; nothing after this point was changed."
}

# ask_yes "Question" Y|N ["Details"] -> exit status 0 for yes
ask_yes() {
  local answer hint="[y/N]" rc=0
  if [ -n "$TUI" ]; then
    if [ -n "${3:-}" ]; then say "$3"; else echo >&2; fi
    gum confirm --default="$([ "$2" = Y ] && echo true || echo false)" "$1" || rc=$?
    [ "$rc" -le 1 ] || cancelled
    answered "$1" "$([ "$rc" -eq 0 ] && echo yes || echo no)"
    return "$rc"
  fi
  [ -n "${3:-}" ] && printf '%s\n' "$3" | sed 's/^/  /'
  [ "$2" = Y ] && hint="[Y/n]"
  read -rp "  $1 $hint " answer || answer=
  answer=${answer:-$2}
  [[ $answer =~ ^[Yy] ]]
}

# ask_text "Prompt" DEFAULT ["Details"] -> prints the answer (DEFAULT on Enter)
ask_text() {
  local answer
  if [ -n "$TUI" ]; then
    say "${3:-}"
    answer=$(gum input --char-limit 0 --header "$1" --value "$2") || cancelled
    answered "$1:" "$answer"
    printf '%s' "$answer"
    return
  fi
  [ -n "${3:-}" ] && printf '%s\n' "$3" | sed 's/^/  /' >&2
  if [ -n "$2" ]; then
    read -rp "  $1 [$2]: " answer || answer=
  else
    read -rp "  $1: " answer || answer=
  fi
  printf '%s' "${answer:-$2}"
}

# choose "Title" "Text" DEFAULT_TAG TAG DESC [TAG DESC ...] -> prints the chosen tag
choose() {
  local title=$1 text=$2 def=$3 answer i
  shift 3
  local -a tags=() descs=()
  while [ $# -gt 0 ]; do tags+=("$1"); descs+=("$2"); shift 2; done
  if [ -n "$TUI" ]; then
    local -a selarg=()
    for i in "${!tags[@]}"; do [ "${tags[$i]}" = "$def" ] && selarg=(--selected "${descs[$i]}"); done
    say "$text"
    answer=$(gum choose --header "$title" ${selarg[@]+"${selarg[@]}"} "${descs[@]}") || cancelled
    for i in "${!descs[@]}"; do
      [ "${descs[$i]}" = "$answer" ] && { answered "$title:" "$answer"; printf '%s' "${tags[$i]}"; return; }
    done
    cancelled
  fi
  [ -n "$text" ] && printf '%s\n' "$text" | sed 's/^/  /' >&2
  local defn=1
  for i in "${!tags[@]}"; do
    printf '    %d) %s\n' $((i + 1)) "${descs[$i]}" >&2
    [ "${tags[$i]}" = "$def" ] && defn=$((i + 1))
  done
  while true; do
    read -rp "  Choose [$defn]: " answer || answer=
    answer=${answer:-$defn}
    if [[ $answer =~ ^[0-9]+$ ]] && [ "$answer" -ge 1 ] && [ "$answer" -le ${#tags[@]} ]; then
      printf '%s' "${tags[$((answer - 1))]}"
      return
    fi
    warn "Enter a number from 1 to ${#tags[@]}." >&2
  done
}

# choose_many "Title" "Text" ON DESC [ON DESC ...] -> prints the 0-based indexes picked, one per
# line. ON is 1 for items picked by default. Enter keeps the defaults.
choose_many() {
  local title=$1 text=$2 answer i n line ok
  shift 2
  local -a ons=() descs=() picked=()
  while [ $# -gt 0 ]; do ons+=("$1"); descs+=("$((${#descs[@]} + 1))) ${2//,/;}"); shift 2; done
  [ ${#descs[@]} -gt 0 ] || return 0
  if [ -n "$TUI" ]; then
    local sel=
    for i in "${!descs[@]}"; do [ -n "${ons[$i]}" ] && sel+="${sel:+,}${descs[$i]}"; done
    say "$text"
    answer=$(gum choose --no-limit --header "$title (space toggles, Enter confirms)" \
      ${sel:+--selected "$sel"} "${descs[@]}") || cancelled
    n=0
    while IFS= read -r line; do
      for i in "${!descs[@]}"; do [ "${descs[$i]}" = "$line" ] && { printf '%s\n' "$i"; n=$((n + 1)); }; done
    done <<< "$answer"
    answered "$title:" "$n picked"
    return 0
  fi
  [ -n "$text" ] && printf '%s\n' "$text" | sed 's/^/  /' >&2
  local def=
  for i in "${!descs[@]}"; do
    if [ -n "${ons[$i]}" ]; then printf '    [x] %s\n' "${descs[$i]}" >&2; def+="${def:+ }$((i + 1))"
    else printf '    [ ] %s\n' "${descs[$i]}" >&2; fi
  done
  while true; do
    read -rp "  $title - numbers separated by spaces, 'all' or 'none' [${def:-none}]: " answer || answer=
    answer=${answer:-${def:-none}}
    answer=${answer//,/ }
    case $answer in
      none) return 0 ;;
      all) for i in "${!descs[@]}"; do printf '%s\n' "$i"; done; return 0 ;;
    esac
    ok=1; picked=()
    for n in $answer; do
      if [[ $n =~ ^[0-9]+$ ]] && [ "$n" -ge 1 ] && [ "$n" -le ${#descs[@]} ]; then
        [[ " ${picked[*]-} " == *" $((n - 1)) "* ]] || picked+=("$((n - 1))")
      else ok=; fi
    done
    if [ -n "$ok" ]; then [ ${#picked[@]} -eq 0 ] || printf '%s\n' "${picked[@]}"; return 0; fi
    warn "Enter numbers from 1 to ${#descs[@]}, 'all' or 'none'." >&2
  done
}

command -v docker >/dev/null || fail "docker not found"
docker info >/dev/null 2>&1 || fail "The Docker daemon is not running"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 (docker compose) is required"
[ -f "$CONFIG_EXAMPLE" ] || fail "$CONFIG_EXAMPLE not found. Run this script from the project's deploy directory."
mkdir -p secrets

TUI=
if [ -z "${TESTDUMMY_SETUP_PLAIN:-}" ] && [ "$MODE" != upgrade ] && [ -t 0 ] && [ -t 1 ]; then
  if ensure_gum; then TUI=1; else warn "Continuing with plain text prompts."; fi
fi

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
config_created=
if [ ! -f "$CONFIG" ]; then
  install -m 644 "$CONFIG_EXAMPLE" "$CONFIG"
  config_created=1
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
    1) grep -q '^patches=' "$CONFIG" || printf '\n%s\n%s\n%s\n' \
         '# Patches for upstream bugs, comma separated; empty or none = no patches (pure defaults).' \
         '#   tick-end  send tick_end after every client tick (mineflayer#4137); 26.3+ servers kick bots without it.' \
         'patches=' >> "$CONFIG" ;;
    *) fail "No upgrade step from config.version=$config_version." ;;
  esac
  config_version=$((config_version + 1))
  sed -i "s/^config\.version=.*/config.version=$config_version/" "$CONFIG"
  ok "Upgraded $CONFIG to version $config_version"
done

# ---- .env: host port --------------------------------------------------------------------
# get_env KEY -> value in .env (empty when missing)
get_env() { [ -f "$ENV_FILE" ] && sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | tr -d '\r' || true; }
# set_env KEY VALUE: replace the line, or append it (creates .env with a header)
set_env() {
  if [ ! -f "$ENV_FILE" ]; then
    printf '# Written by setup.sh / setup.ps1; read by docker compose. Change it by re-running setup.\n' > "$ENV_FILE"
  fi
  if grep -q "^$1=" "$ENV_FILE"; then
    sed -i "s/^$1=.*/$1=$2/" "$ENV_FILE"
  else
    printf '%s=%s\n' "$1" "$2" >> "$ENV_FILE"
  fi
  chmod 644 "$ENV_FILE"
}
valid_ip() { [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; }
valid_port() { [[ $1 =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] && [ "$1" -le 65535 ]; }

PORT=$(get_env TESTDUMMY_PORT)
if [ -n "$PORT" ] && ! valid_port "$PORT"; then
  [ "$MODE" = upgrade ] && fail "TESTDUMMY_PORT in $ENV_FILE is '$PORT', not a port. Run sudo ./setup.sh to pick one."
  warn "TESTDUMMY_PORT in $ENV_FILE is '$PORT', not a port; using $DEFAULT_PORT."
  PORT=
fi
PORT=${PORT:-$DEFAULT_PORT}
BIND=$(get_env TESTDUMMY_BIND_IP)
if [ -n "$BIND" ] && ! valid_ip "$BIND"; then
  [ "$MODE" = upgrade ] && fail "TESTDUMMY_BIND_IP in $ENV_FILE is '$BIND', not an IPv4 address. Run sudo ./setup.sh to pick one."
  warn "TESTDUMMY_BIND_IP in $ENV_FILE is '$BIND', not an IPv4 address; using 0.0.0.0."
  BIND=
fi
BIND=${BIND:-0.0.0.0}

# lan_ips: IPv4 addresses of this host
lan_ips() {
  hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || true
}

# port_holder PORT BIND -> prints what already listens on PORT in a way that stops Docker from
# publishing it on BIND (another container or a program); exit status 1 when it is free. The
# port this service publishes now does not count: the container is recreated and frees it first.
port_holder() {
  local p=$1 bind=$2 me ours line
  me=$(docker compose ps -q "$SERVICE" 2>/dev/null || true)
  ours=
  [ -n "$me" ] && ours=" $(docker port "$me" 2>/dev/null | sed -n 's/.*:\([0-9][0-9]*\)$/\1/p' | sort -u | tr '\n' ' ') "
  [[ $ours == *" $p "* ]] && return 1
  # other containers (also catches Docker without its userland proxy, where ss shows nothing)
  line=$(docker ps --no-trunc --format '{{.ID}} {{.Names}} {{.Ports}}' 2>/dev/null \
    | awk -v p=":$p->" -v me="$me" '$1 != me && index($0, p) {print "container " $2; exit}') || true
  [ -n "$line" ] && { printf '%s' "$line"; return 0; }
  command -v ss >/dev/null || return 1
  line=$({ ss -ltnpH 2>/dev/null || true; } | awk -v p="$p" -v bind="$bind" '
    { n = split($4, a, ":"); if (a[n] + 0 != p) next
      host = substr($4, 1, length($4) - length(a[n]) - 1)
      if (bind != "0.0.0.0" && host != bind && host != "0.0.0.0" && host != "*" && host != "[::]") next
      who = $0; sub(/.*users:\(\("/, "", who); sub(/".*/, "", who); if (who == $0) who = "unknown program"
      print who; exit }') || true
  [ -n "$line" ] && { printf '%s' "$line"; return 0; }
  return 1
}

# ask_bind DEFAULT -> the host address to publish the port on
ask_bind() {
  local cur=$1 bind text ip
  local -a ips items
  mapfile -t ips < <(lan_ips)
  text="Host address to publish the MCP port on. 0.0.0.0 = every interface (the default),
127.0.0.1 = AI clients on this host only. Ports published by Docker bypass ufw/firewalld."
  if [ -n "$TUI" ]; then
    items=(0.0.0.0 "0.0.0.0          every interface")
    for ip in "${ips[@]}"; do items+=("$ip" "$(printf '%-16s IP address of this host' "$ip")"); done
    items+=(127.0.0.1 "127.0.0.1        this host only" other "another address...")
    local def=other
    case " 0.0.0.0 127.0.0.1 ${ips[*]} " in *" $cur "*) def=$cur ;; esac
    bind=$(choose "Bind address" "$text" "$def" "${items[@]}")
    if [ "$bind" = other ]; then
      while true; do
        bind=$(ask_text "IPv4 address" "$cur")
        valid_ip "$bind" && break
        warn "Enter an IPv4 address, e.g. 192.168.1.10." >&2
      done
    fi
  else
    printf '%s\n' "$text" | sed 's/^/  /' >&2
    echo "  IP addresses of this host: ${ips[*]:-(none detected)}" >&2
    while true; do
      read -rp "  Bind address [$cur]: " bind || bind=
      bind=${bind:-$cur}
      valid_ip "$bind" && break
      warn "Enter an IPv4 address, e.g. 0.0.0.0, 127.0.0.1 or 192.168.1.10." >&2
    done
  fi
  case " 0.0.0.0 127.0.0.1 ${ips[*]} " in
    *" $bind "*) ;;
    *) ask_yes "Use it anyway?" N "$bind is not an IP address of this host; Docker cannot publish on it." >&2 || { printf '%s' "$cur"; return; } ;;
  esac
  printf '%s' "$bind"
}

# ask_port DEFAULT -> a port that is free on $BIND
ask_port() {
  local p who
  while true; do
    p=$(ask_text "Port for AI clients" "$1" "AI clients connect to http://<address>:<port>/mcp. Default: $DEFAULT_PORT.")
    if ! valid_port "$p"; then
      warn "Enter a port from 1 to 65535." >&2
    elif who=$(port_holder "$p" "$BIND"); then
      warn "Port $p is already in use on $BIND by $who; pick another." >&2
    else
      printf '%s' "$p"
      return
    fi
  done
}

# ---- mode ----------------------------------------------------------------------------
if [ -s "$TOKEN" ]; then
  if [ -z "$MODE" ]; then
    bold "Existing installation found"
    MODE=$(choose "What to do" "" upgrade \
      upgrade "Upgrade - keep settings/port/token; rebuild and restart (run git pull yourself first)" \
      setup "Setup   - change the address or port, or regenerate the token")
  fi
elif [ "$MODE" = upgrade ]; then
  fail "Nothing to upgrade: $TOKEN does not exist. Run sudo ./setup.sh (without upgrade)."
else
  MODE=setup
fi

# ---- token ---------------------------------------------------------------------------
new_token=
if [ "$MODE" = setup ]; then
  bold "1/5  Token for AI clients"
  if [ -s "$TOKEN" ] && ! ask_yes "A token already exists. Regenerate it?" N "Every AI client must switch to the new token."; then
    ok "Keeping the existing $TOKEN"
  else
    new_token=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
    rm -f -- "$TOKEN"
    (umask 077 && printf '%s' "$new_token" > "$TOKEN")
    ok "Generated $TOKEN"
  fi
fi

# ---- address and port -----------------------------------------------------------------
if [ "$MODE" = setup ]; then
  bold "2/5  Address and port"
  old_bind=$(get_env TESTDUMMY_BIND_IP)
  old_port=$(get_env TESTDUMMY_PORT)
  BIND=$(ask_bind "$BIND")
  set_env TESTDUMMY_BIND_IP "$BIND"
  ok "Bind address: $BIND"
  PORT=$(ask_port "$PORT")
  set_env TESTDUMMY_PORT "$PORT"
  ok "Port: $PORT"
  if { [ -n "$old_port" ] && [ "$old_port" != "$PORT" ]; } || { [ -n "$old_bind" ] && [ "$old_bind" != "$BIND" ]; }; then
    warn "The address or port changed: update the URL in every AI client."
  fi
else
  [ -n "$(get_env TESTDUMMY_BIND_IP)" ] || { set_env TESTDUMMY_BIND_IP "$BIND"; ok "Wrote TESTDUMMY_BIND_IP=$BIND to $ENV_FILE"; }
  [ -n "$(get_env TESTDUMMY_PORT)" ] || { set_env TESTDUMMY_PORT "$PORT"; ok "Wrote TESTDUMMY_PORT=$PORT to $ENV_FILE"; }
fi

# ---- patches -------------------------------------------------------------------------
# Keep in sync with PATCHES in src/patches.ts.
PATCH_NAMES=(tick-end)
PATCH_INFO=("Send tick_end after every client tick (mineflayer#4137). 26.3+ servers kick bots without it; harmless on older servers.")
# get_conf KEY -> value in config.conf (empty when missing)
get_conf() { sed -n "s/^$1=//p" "$CONFIG" | tail -n 1 | tr -d '\r[:space:]'; }
if [ "$MODE" = setup ]; then
  bold "3/5  Patches for upstream bugs"
  cur=$(get_conf patches)
  [ "$cur" = none ] && cur=
  def=none
  { [ -n "$cur" ] || [ -n "$config_created" ]; } && def=pick
  text="Optional fixes for bugs in mineflayer that are not in a release yet. Each one only applies to the
mineflayer version it was made for. Currently enabled: ${cur:-none}"
  choice=$(choose "Patches" "$text" "$def" \
    none "Pure defaults: no patches" \
    pick "Choose which patches to enable")
  new=
  if [ "$choice" = pick ]; then
    for i in "${!PATCH_NAMES[@]}"; do
      name=${PATCH_NAMES[$i]}
      d=N
      { [ -z "$cur" ] || [[ ",$cur," == *",$name,"* ]]; } && d=Y
      if ask_yes "Enable $name?" "$d" "${PATCH_INFO[$i]}"; then new=${new:+$new,}$name; fi
    done
  fi
  if grep -q '^patches=' "$CONFIG"; then
    sed -i "s/^patches=.*/patches=$new/" "$CONFIG"
  else
    printf 'patches=%s\n' "$new" >> "$CONFIG"
  fi
  ok "Patches: ${new:-none}"
fi

# ---- desktop GUI over SSH --------------------------------------------------------------
# The desktop GUI (ABMPT-GUI) watches and removes bots over an admin channel: MCP on the SSH
# subsystem "testdummy-admin". Off by default; without an admin key the port is not opened.
# Keys come from the authorized_keys files of this host's users, or are pasted. Options in front
# of a key (from=, command=, ...) are not applied and are dropped.
KEY_RE='(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa|ssh-dss|sk-[a-z0-9@.-]+) [A-Za-z0-9+/]+=*( .*)?$'
key_supported() { case $1 in ssh-ed25519|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521) return 0 ;; esac; return 1; }
# key_fp "type blob [comment]" -> SHA256 fingerprint (empty without ssh-keygen)
key_fp() {
  command -v ssh-keygen >/dev/null || return 0
  printf '%s\n' "$1" | ssh-keygen -lf - 2>/dev/null | awk '{print $2}' || true
}
admin_key_count() {
  if [ -f "$SSH_KEYS" ]; then grep -cE '^(ssh-ed25519|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521) ' "$SSH_KEYS" || true; else echo 0; fi
}
ssh_on() { [[ :$(get_env COMPOSE_FILE): == *:docker-compose.ssh.yml:* ]]; }
host_login_users() {
  local min max
  min=$(awk '$1 == "UID_MIN" {print $2}' /etc/login.defs 2>/dev/null); min=${min:-1000}
  max=$(awk '$1 == "UID_MAX" {print $2}' /etc/login.defs 2>/dev/null); max=${max:-60000}
  getent passwd | awk -F: -v min="$min" -v max="$max" -v svc="$SERVICE_UID" \
    '$3 >= min && $3 <= max && $3 != svc && $7 !~ /(nologin|false|sync)$/ {print $1}' | sort -u
}
# add_key SOURCE KEYLINE OPTIONS CURRENT(1|""): add a supported key to klines/kdescs/kcur once
add_key() {
  local type blob comment fp l
  type=${2%% *}; blob=${2#* }; blob=${blob%% *}
  comment=${2#"$type $blob"}; comment=${comment# }
  if ! key_supported "$type"; then kskipped+=("$1: $type ${comment:-(no comment)}"); return 0; fi
  for l in ${klines[@]+"${klines[@]}"}; do [[ $l == "$type $blob"* ]] && return 0; done
  fp=$(key_fp "$2")
  klines+=("$type $blob${comment:+ $comment}"); kcur+=("$4")
  kdescs+=("$1: ${type#ecdsa-sha2-} ${comment:-(no comment)} ${fp:0:20}")
  [ -n "$3" ] && kskipped+=("$1: options before the key are not applied: $3")
  return 0
}
# collect_keys: keys already allowed, then those in the users' authorized_keys files
collect_keys() {
  klines=(); kdescs=(); kcur=(); kskipped=()
  local u home f raw key opts
  if [ -f "$SSH_KEYS" ]; then
    while IFS= read -r raw || [ -n "$raw" ]; do
      key=$(printf '%s' "$raw" | grep -oE "$KEY_RE" || true)
      [ -n "$key" ] && add_key "current" "$key" "" 1
    done < "$SSH_KEYS"
  fi
  for u in root $(host_login_users); do
    home=$(getent passwd "$u" | cut -d: -f6)
    for f in "$home/.ssh/authorized_keys" "$home/.ssh/authorized_keys2"; do
      [ -r "$f" ] || continue
      while IFS= read -r raw || [ -n "$raw" ]; do
        case $raw in ''|'#'*) continue ;; esac
        key=$(printf '%s' "$raw" | grep -oE "$KEY_RE" || true)
        [ -n "$key" ] || continue
        opts=${raw%"$key"}; opts=${opts%% }
        add_key "$u" "$key" "$opts" ""
      done < "$f"
    done
  done
  return 0
}
# ask_ssh_port DEFAULT -> a free port that differs from the MCP port
ask_ssh_port() {
  local p who
  while true; do
    p=$(ask_text "SSH port for the GUI" "$1" "The GUI connects to <address>:<port> with SSH. Default: $DEFAULT_SSH_PORT.")
    if ! valid_port "$p"; then
      warn "Enter a port from 1 to 65535." >&2
    elif [ "$p" = "$PORT" ]; then
      warn "Port $p is the MCP port; pick another." >&2
    elif who=$(port_holder "$p" "$BIND"); then
      warn "Port $p is already in use on $BIND by $who; pick another." >&2
    else
      printf '%s' "$p"; return
    fi
  done
}
set_ssh_off() { set_env COMPOSE_PATH_SEPARATOR :; set_env COMPOSE_FILE docker-compose.yml; }

if [ "$MODE" = setup ]; then
  bold "4/5  Desktop GUI (SSH)"
  gui_text="The desktop GUI (ABMPT-GUI) lists every bot with its log, can remove bots and manages the
account pool (Microsoft accounts bots can join with). It connects over SSH with an admin key;
whoever holds such a key can watch and remove the bots of every client and add or remove accounts.
Without an admin key the SSH port stays closed. Admin keys can only be changed here.
SSH uses ML-KEM key exchange (mlkem768x25519-sha256); supported keys: Ed25519, ECDSA P-384 and P-521."
  if ask_yes "Allow the desktop GUI to connect over SSH?" "$(ssh_on && echo Y || echo N)" "$gui_text"; then
    command -v ssh-keygen >/dev/null || fail "ssh-keygen is needed to create the SSH host key (install openssh-client)."
    cur=$(get_env TESTDUMMY_SSH_PORT); valid_port "${cur:-x}" || cur=$DEFAULT_SSH_PORT
    ssh_port=$(ask_ssh_port "$cur")
    collect_keys
    if [ ${#kskipped[@]} -gt 0 ]; then
      echo "  Not listed or not applied:"; printf '    %s\n' "${kskipped[@]}"
    fi
    [ ${#klines[@]} -gt 0 ] || warn "No supported key in the authorized_keys files of this host's users."
    selected=()
    pickargs=()
    for i in "${!klines[@]}"; do pickargs+=("${kcur[$i]}" "${kdescs[$i]}"); done
    picks=$(choose_many "Admin keys" "Pick the keys that may connect; [x] = allowed now." \
      ${pickargs[@]+"${pickargs[@]}"}) || exit 1
    for i in $picks; do selected+=("${klines[$i]}"); done
    while ask_yes "Add another public key by pasting it?" N; do
      pasted=$(ask_text "Public key (one line, e.g. ssh-ed25519 AAAA... name@pc)" "")
      key=$(printf '%s' "$pasted" | grep -oE "$KEY_RE" || true)
      if [ -z "$key" ]; then
        warn "That is not a public key line."
      elif ! key_supported "${key%% *}"; then
        warn "${key%% *} is not supported. Use Ed25519, ECDSA P-384 or P-521."
      else
        selected+=("$key"); ok "Added: ${key%% *} $(key_fp "$key")"
      fi
    done
    mkdir -p "$SSH_DIR"
    rm -f -- "$SSH_KEYS.tmp"
    {
      echo "# Admin keys for the ABMPT desktop GUI (SSH). Managed by setup; re-run it to change."
      [ ${#selected[@]} -eq 0 ] || printf '%s\n' "${selected[@]}"
    } > "$SSH_KEYS.tmp"
    mv -f -- "$SSH_KEYS.tmp" "$SSH_KEYS"
    if [ "$(admin_key_count)" -gt 0 ]; then
      if [ ! -s "$SSH_HOST_KEY" ]; then
        rm -f -- "$SSH_HOST_KEY" "$SSH_HOST_KEY.pub"
        ssh-keygen -q -t ed25519 -N '' -C abmpt-testdummy -f "$SSH_HOST_KEY" </dev/null >/dev/null
        rm -f -- "$SSH_HOST_KEY.pub"
        ok "Generated the SSH host key $SSH_HOST_KEY"
      fi
      set_env TESTDUMMY_SSH_PORT "$ssh_port"
      set_env COMPOSE_PATH_SEPARATOR :
      set_env COMPOSE_FILE docker-compose.yml:docker-compose.ssh.yml
      ok "GUI over SSH: on, port $ssh_port, $(admin_key_count) admin key(s)"
    else
      set_ssh_off
      warn "No admin key selected: GUI over SSH stays off and the port stays closed"
    fi
  else
    set_ssh_off
    ok "GUI over SSH: off (the SSH port is not opened)"
  fi
fi
SSH_PORT=$(get_env TESTDUMMY_SSH_PORT); SSH_PORT=${SSH_PORT:-$DEFAULT_SSH_PORT}
if ssh_on && { [ "$(admin_key_count)" -eq 0 ] || [ ! -s "$SSH_HOST_KEY" ]; }; then
  fail "GUI over SSH is on but $SSH_KEYS has no admin key or $SSH_HOST_KEY is missing. Run sudo ./setup.sh (Setup)."
fi

# ---- ownership and permissions ---------------------------------------------------------
if [ "$MODE" = setup ]; then bold "5/5  Ownership and permissions (container user uid $SERVICE_UID)"; else bold "Ownership and permissions (container user uid $SERVICE_UID)"; fi
chown -R "$SERVICE_UID:$SERVICE_UID" secrets
chmod 700 secrets
chmod 400 "$TOKEN"
chmod 644 "$CONFIG"
ls -ln "$TOKEN" | sed 's/^/  /'
ok "secrets/ is owned by uid $SERVICE_UID"
if [ -d "$SSH_DIR" ]; then
  chown -R "$SERVICE_UID:$SERVICE_UID" "$SSH_DIR"
  chmod 700 "$SSH_DIR"
  find "$SSH_DIR" -type f -exec chmod 400 {} +
  ok "$SSH_DIR/ is owned by uid $SERVICE_UID"
fi

# ---- start ---------------------------------------------------------------------------
health() {
  docker compose exec -T "$SERVICE" node -e "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1
}

started=
echo
if [ "$MODE" = setup ] && ! ask_yes "Start (or restart) the service now?" Y; then
  echo
  echo "  Start it later with: docker compose up -d --build --force-recreate"
else
  # Check before the old container is removed: if the port is taken, compose up would fail after
  # the old container is gone and the service would stay down.
  if who=$(port_holder "$PORT" "$BIND"); then
    fail "Port $PORT is already in use on $BIND by $who. The service was not touched. Free the port, or pick another one with sudo ./setup.sh (Setup)."
  fi
  if ssh_on && who=$(port_holder "$SSH_PORT" "$BIND"); then
    fail "SSH port $SSH_PORT is already in use on $BIND by $who. The service was not touched. Free the port, or pick another one with sudo ./setup.sh (Setup)."
  fi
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
  started=1
  ok "Service is running"
fi

case $BIND in
  0.0.0.0) server=$(lan_ips | head -n 1) ;;
  *) server=$BIND ;;
esac
[ -n "$server" ] || server='<this host address>'
url="http://$server:$PORT/mcp"
echo
if [ -n "$started" ]; then
  printf '  \033[1mPort:    %s\033[0m\n' "$PORT"
else
  printf '  \033[1mPort:    %s\033[0m (once the service is started)\n' "$PORT"
fi
printf '  Address: %s\n' "$BIND"
printf '  MCP URL: %s\n' "$url"
if ssh_on; then
  printf '  GUI SSH: %s:%s, host key %s\n' "$server" "$SSH_PORT" "$(ssh-keygen -lf "$SSH_HOST_KEY" 2>/dev/null | awk '{print $2}')"
  echo "           check that the GUI shows this fingerprint on its first connection"
fi

[ "$MODE" = setup ] || exit 0

if [ -n "$new_token" ]; then
  cat <<EOF

  Token (shown only this once; view it later with sudo cat $PWD/$TOKEN):

      $new_token

EOF
fi
unset new_token
cat <<EOF

  Next steps:
    On every machine running an AI client, set the environment variable ABMPT_TESTDUMMY_TOKEN to the
    token above, then add this entry to mcpServers in .mcp.json (other clients: docs/CLIENT-SETUP.md):

      "ABMPT-TestDummy": {
        "type": "http",
        "url": "$url",
        "headers": { "Authorization": "Bearer \${ABMPT_TESTDUMMY_TOKEN}" }
      }
EOF
