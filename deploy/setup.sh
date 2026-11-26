#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 中央服務的安裝與升級（Linux/macOS；Windows 用 setup.ps1）。會處理：
#   config/config.conf   不存在時從 config.conf.example 建立；舊格式升級到目前的 config.version
#   secrets/token        AI 連線用的 token；不存在時產生（只顯示這一次）
#   擁有者與權限          secrets/ 屬於容器使用者 uid 10001，token 為 chmod 400
#   啟動服務並等待 /health
#
# 用法（在 deploy 目錄）：sudo ./setup.sh
#                        sudo ./setup.sh upgrade   （git pull 之後，不問任何問題）
# 可以重複執行：已存在的設定與 token 預設保留。本腳本不會執行 git pull，也不會修改 AI 用戶端設定。
set -euo pipefail

SERVICE_UID=10001
SERVICE=abmbt
SCRIPT=$(readlink -f "$0")
cd "$(dirname "$SCRIPT")"

MODE=
case ${1:-} in
  "") ;;
  upgrade) MODE=upgrade ;;
  -h|--help) sed -n '3,12p' "$SCRIPT" | sed 's/^# \{0,1\}//'; exit 0 ;;
  *) echo "用法：sudo ./setup.sh [upgrade]" >&2; exit 2 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
  echo "setup.sh 需要 root 權限來設定檔案擁有者，改用 sudo 重新執行..."
  exec sudo -- bash "$SCRIPT" "$@"
fi

CONFIG=config/config.conf
CONFIG_EXAMPLE=config/config.conf.example
# 本腳本寫出的 config.conf 格式版本；與 src/config.ts 的 CONFIG_VERSION 相同
CONFIG_VERSION=1
TOKEN=secrets/token

bold() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ok()   { printf '  \033[32mOK\033[0m  %s\n' "$*"; }
warn() { printf '  \033[33m!!\033[0m  %s\n' "$*"; }
fail() { printf '  \033[31mERROR\033[0m  %s\n' "$*" >&2; exit 1; }

# ask_yes "問題" Y|N  -> 回答 yes 時 exit status 為 0
ask_yes() {
  local answer hint="[y/N]"
  [ "$2" = Y ] && hint="[Y/n]"
  read -rp "  $1 $hint " answer
  answer=${answer:-$2}
  [[ $answer =~ ^[Yy] ]]
}

command -v docker >/dev/null || fail "找不到 docker"
docker info >/dev/null 2>&1 || fail "Docker daemon 沒有在執行"
docker compose version >/dev/null 2>&1 || fail "需要 Docker Compose v2（docker compose）"
[ -f "$CONFIG_EXAMPLE" ] || fail "找不到 $CONFIG_EXAMPLE。請在專案的 deploy 目錄執行本腳本。"
mkdir -p secrets

# ---- config.conf：建立，或升級到 CONFIG_VERSION -------------------------------
# 設定檔還不存在時就執行 docker compose up，Docker 會在掛載位置建立一個空目錄。
# 只有目錄裡沒有其他東西（或只有範例的複本）時才自動移除。
if [ -d "$CONFIG" ]; then
  leftover=$(find "$CONFIG" -mindepth 1 ! -name "$(basename "$CONFIG_EXAMPLE")" ! -name "$(basename "$CONFIG")" -print -quit)
  [ -z "$leftover" ] || fail "$CONFIG 是一個目錄，裡面有其他檔案（$leftover）。請移走後刪除該目錄，再重新執行。"
  for f in "$CONFIG"/*; do
    [ -e "$f" ] || continue
    cmp -s "$f" "$CONFIG_EXAMPLE" || fail "$CONFIG 是一個目錄，裡面的 $f 與範例不同。請移走後刪除該目錄，再重新執行。"
  done
  rm -rf -- "$CONFIG"
  warn "已移除 $CONFIG：它是 docker compose 建立的目錄，不是檔案"
fi
if [ ! -f "$CONFIG" ]; then
  install -m 644 "$CONFIG_EXAMPLE" "$CONFIG"
  ok "從 $CONFIG_EXAMPLE 建立 $CONFIG"
fi
config_version=$(sed -n 's/^config\.version=//p' "$CONFIG" | tr -d '[:space:]')
if [ -z "$config_version" ]; then
  sed -i '1i # 檔案格式版本。新版本增加或改名設定時，setup 會自動升級舊檔；請勿手動修改。\nconfig.version=1\n' "$CONFIG"
  config_version=1
  ok "在 $CONFIG 加上 config.version=1"
fi
[[ $config_version =~ ^[0-9]+$ ]] || fail "$CONFIG 的 config.version 是 '$config_version'，不是數字。"
if [ "$config_version" -gt "$CONFIG_VERSION" ]; then
  fail "$CONFIG 是第 $config_version 版，比本腳本認得的版本（$CONFIG_VERSION）新。請先 git pull。"
fi
while [ "$config_version" -lt "$CONFIG_VERSION" ]; do
  case $config_version in
    # 1) ... 第 2 版增加或改名的設定，直接修改既有檔案 ... ;;
    *) fail "沒有從 config.version=$config_version 升級的步驟。" ;;
  esac
  config_version=$((config_version + 1))
  sed -i "s/^config\.version=.*/config.version=$config_version/" "$CONFIG"
  ok "$CONFIG 升級到第 $config_version 版"
done

# ---- 模式 ---------------------------------------------------------------------
if [ -s "$TOKEN" ]; then
  if [ -z "$MODE" ]; then
    bold "找到既有的安裝"
    cat <<'EOF'
    1) 升級   保留所有設定與 token，修正權限並重新建置、重啟服務
              （請先自行 git pull；本腳本不會執行）
    2) 設定   檢查設定，或重新產生 token
EOF
    while [ -z "$MODE" ]; do
      read -rp "  選擇 [1]: " choice
      case ${choice:-1} in
        1) MODE=upgrade ;;
        2) MODE=setup ;;
        *) warn "請輸入 1 或 2。" ;;
      esac
    done
  fi
elif [ "$MODE" = upgrade ]; then
  fail "沒有可以升級的安裝：$TOKEN 不存在。請執行 sudo ./setup.sh（不加 upgrade）。"
else
  MODE=setup
fi

# ---- token --------------------------------------------------------------------
new_token=
if [ "$MODE" = setup ]; then
  bold "1/2  AI 連線用的 token"
  if [ -s "$TOKEN" ] && ! ask_yes "token 已存在。要重新產生嗎？（所有 AI 用戶端都要改用新的 token）" N; then
    ok "保留既有的 $TOKEN"
  else
    new_token=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
    rm -f -- "$TOKEN"
    (umask 077 && printf '%s' "$new_token" > "$TOKEN")
    ok "已產生 $TOKEN"
  fi
fi

# ---- 擁有者與權限 ---------------------------------------------------------------
if [ "$MODE" = setup ]; then bold "2/2  擁有者與權限（容器使用者 uid $SERVICE_UID）"; else bold "擁有者與權限（容器使用者 uid $SERVICE_UID）"; fi
chown -R "$SERVICE_UID:$SERVICE_UID" secrets
chmod 700 secrets
chmod 400 "$TOKEN"
chmod 644 "$CONFIG"
ls -ln "$TOKEN" | sed 's/^/  /'
ok "secrets/ 屬於 uid $SERVICE_UID"

# ---- 啟動 -----------------------------------------------------------------------
health() {
  docker compose exec -T "$SERVICE" node -e "fetch('http://127.0.0.1:3308/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1
}

echo
if [ "$MODE" = setup ] && ! ask_yes "現在啟動（或重啟）服務嗎？" Y; then
  echo
  echo "  之後可以用這個指令啟動：docker compose up -d --build --force-recreate"
else
  docker compose up -d --build --force-recreate
  printf '  等待服務就緒 '
  ready=
  state=
  for _ in $(seq 1 30); do
    sleep 2
    state=$(docker compose ps -a --format '{{.State}}' "$SERVICE" 2>/dev/null || true)
    # 啟動失敗（例如設定錯誤）時容器會一直重啟，不必等到逾時
    case $state in restarting|exited|dead) break ;; esac
    if health; then ready=1; break; fi
    printf '.'
  done
  echo
  if [ -z "$ready" ]; then
    case $state in
      restarting|exited|dead) warn "服務沒有啟動成功（容器狀態：$state）。最近的 log：" ;;
      *) warn "服務 60 秒內沒有就緒。最近的 log：" ;;
    esac
    docker compose logs --tail=40 "$SERVICE"
    exit 1
  fi
  ok "服務已啟動"
fi

[ "$MODE" = setup ] || exit 0

if [ -n "$new_token" ]; then
  cat <<EOF

  token（只顯示這一次；之後可以用 sudo cat $PWD/$TOKEN 查看）：

      $new_token

EOF
fi
unset new_token
server=$(hostname -I 2>/dev/null | awk '{print $1}')
cat <<EOF
  接下來：
    在每台 AI 所在的機器設定環境變數 ABMBT_TOKEN（值為上面的 token），
    再把下面的設定加進 .mcp.json 的 mcpServers（其他用戶端見 docs/CLIENT-SETUP.md）：

      "testdummy": {
        "type": "http",
        "url": "http://${server:-<這台主機的位址>}:3308/mcp",
        "headers": { "Authorization": "Bearer \${ABMBT_TOKEN}" }
      }
EOF
