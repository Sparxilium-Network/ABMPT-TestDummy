#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 安裝腳本。三種模式：
#
#   ./setup.sh               # 本機 Node.js：npm ci、建置、測試（AI 以 stdio 啟動）
#   ./setup.sh --docker      # 建置 Docker 映像檔（AI 以 docker run -i 啟動）
#   ./setup.sh --service     # 以 Docker Compose 啟動常駐的中央服務（AI 以 HTTP 連線）
#
# 最後印出 MCP 用戶端設定範例。不會修改 .mcp.json 或任何用戶端設定；
# --service 只會在 .env 不存在時建立它，不會覆寫。
set -eu

MODE=node
HOST=''
PORT=''
USERNAME=''
IMAGE=abmbt-testdummy
SKIP_TESTS=0

usage() {
  cat <<'EOF'
用法：./setup.sh [選項]

  --docker            建置 Docker 映像檔，而不是在本機安裝 Node.js 相依
  --service           以 Docker Compose 啟動中央服務（設定在 .env）
  --image <名稱>      Docker 映像檔名稱（預設 abmbt-testdummy；--docker 用）
  --host <位址>       啟動時就連線的伺服器（省略時由 AI 用 bot-create 決定）
  --port <埠>         啟動時連線的遊戲埠（預設 25565）
  --username <名稱>   啟動時建立的機器人名稱（預設 TestDummy）
  --skip-tests        Node.js 模式下不執行單元測試
  -h, --help          顯示說明
EOF
}

die() { echo "錯誤：$*" >&2; exit 2; }

need_value() {
  if [ $# -lt 2 ] || [ -z "$2" ]; then die "$1 需要一個值"; fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --docker) MODE=docker ;;
    --service) MODE=service ;;
    --image) need_value "$@"; IMAGE=$2; shift ;;
    --host) need_value "$@"; HOST=$2; shift ;;
    --port) need_value "$@"; PORT=$2; shift ;;
    --username) need_value "$@"; USERNAME=$2; shift ;;
    --skip-tests) SKIP_TESTS=1 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "錯誤：未知的選項 $1" >&2; usage >&2; exit 2 ;;
  esac
  shift
done

if [ -n "$USERNAME" ]; then
  case "$USERNAME" in *[!A-Za-z0-9_]*) die "--username 只能包含英數字和底線" ;; esac
  if [ ${#USERNAME} -lt 3 ] || [ ${#USERNAME} -gt 16 ]; then die "--username 長度必須是 3–16 個字元"; fi
fi
if [ -n "$PORT" ]; then
  case "$PORT" in *[!0-9]*) die "--port 必須是數字" ;; esac
fi
# 這些值會直接印進 JSON，擋掉會破壞格式的字元
for v in "$HOST" "$IMAGE"; do
  case "$v" in *[\"\\\ ]*) die "--host／--image 不能包含引號、反斜線或空白" ;; esac
done
if [ -z "$HOST" ] && { [ -n "$PORT" ] || [ -n "$USERNAME" ]; }; then
  die "--port／--username 要和 --host 一起使用"
fi
if [ "$MODE" = service ] && [ -n "$HOST" ]; then
  die "--service 模式不用 --host；機器人由 AI 透過 bot-create 建立"
fi

ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$ROOT"

require_docker() {
  command -v docker >/dev/null 2>&1 || { echo "錯誤：找不到 docker" >&2; exit 1; }
  docker info >/dev/null 2>&1 || { echo "錯誤：Docker daemon 沒有在執行" >&2; exit 1; }
}

# 讀 .env 裡的一個值（不 source，避免執行任意內容）
env_value() {
  sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'
}

# ---------------- 中央服務 ----------------
if [ "$MODE" = service ]; then
  require_docker
  docker compose version >/dev/null 2>&1 || { echo "錯誤：需要 Docker Compose v2（docker compose）" >&2; exit 1; }

  if [ -f .env ]; then
    echo "==> 使用現有的 .env（不會覆寫）"
    [ -n "$(env_value ABMBT_TOKEN)" ] || { echo "錯誤：.env 裡的 ABMBT_TOKEN 是空的" >&2; exit 1; }
  else
    echo "==> 建立 .env 並產生 token"
    TOKEN=$(od -An -tx1 -N32 /dev/urandom | tr -d ' \n')
    umask 077
    sed "s/^ABMBT_TOKEN=.*/ABMBT_TOKEN=$TOKEN/" .env.example > .env
    unset TOKEN
  fi

  echo "==> 建置並啟動服務（docker compose up -d --build）"
  docker compose up -d --build

  SVC_PORT=$(env_value ABMBT_PORT); SVC_PORT=${SVC_PORT:-3308}
  printf '==> 等待服務就緒'
  i=0
  until docker compose exec -T abmbt node -e "fetch('http://127.0.0.1:3308/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ $i -ge 30 ]; then echo; echo "錯誤：服務 30 秒內沒有就緒，請看 docker compose logs" >&2; exit 1; fi
    printf '.'; sleep 1
  done
  echo ' 完成'

  cat <<EOF

==> 服務已啟動：http://<這台主機的位址>:$SVC_PORT/mcp
    token 存在 $ROOT/.env 的 ABMBT_TOKEN（不要加入版本控制）。

在每台 AI 所在的機器設定環境變數 ABMBT_TOKEN（值同 .env），再把下面的設定加進 .mcp.json 的 mcpServers：

    "testdummy": {
      "type": "http",
      "url": "http://<這台主機的位址>:$SVC_PORT/mcp",
      "headers": { "Authorization": "Bearer \${ABMBT_TOKEN}" }
    }

其他用戶端見 docs/CLIENT-SETUP.md。停止服務：docker compose down
EOF
  exit 0
fi

# ---------------- stdio（本機 Node.js 或 docker run） ----------------
if [ "$MODE" = docker ]; then
  require_docker
  echo "==> 建置 Docker 映像檔 $IMAGE（會一併執行單元測試）"
  docker build -t "$IMAGE" .
  COMMAND=docker
  ARGS="\"run\", \"-i\", \"--rm\", \"$IMAGE\""
else
  command -v node >/dev/null 2>&1 || { echo "錯誤：找不到 node，需要 Node.js 22 以上" >&2; exit 1; }
  NODE_MAJOR=$(node -p 'parseInt(process.versions.node)')
  if [ "$NODE_MAJOR" -lt 22 ]; then
    echo "錯誤：需要 Node.js 22 以上，目前是 $(node -v)" >&2
    exit 1
  fi
  echo "==> 安裝相依（npm ci）"
  npm ci
  echo "==> 建置"
  npm run build
  if [ "$SKIP_TESTS" -eq 0 ]; then
    echo "==> 單元測試"
    npm test
  fi
  MAIN="$ROOT/dist/main.js"
  # Git Bash 下把 /c/... 轉成 C:/...，讓 Windows 上的用戶端也能使用
  if command -v cygpath >/dev/null 2>&1; then MAIN=$(cygpath -m "$MAIN"); fi
  COMMAND=node
  ARGS="\"$MAIN\""
fi

if [ -n "$HOST" ]; then
  ARGS="$ARGS, \"--host\", \"$HOST\""
  [ -z "$PORT" ] || ARGS="$ARGS, \"--port\", \"$PORT\""
  [ -z "$USERNAME" ] || ARGS="$ARGS, \"--username\", \"$USERNAME\""
fi

cat <<EOF

==> 完成。把下面的設定加進 AI 用戶端（例如 Claude Code 的 .mcp.json 的 mcpServers）：

    "testdummy": {
      "command": "$COMMAND",
      "args": [$ARGS]
    }

EOF
if [ -z "$HOST" ]; then
  echo "沒有指定 --host：AI 會用 bot-create 工具自己決定要連哪台伺服器、用什麼名稱。"
fi
if [ "$MODE" = docker ]; then
  echo "提醒：伺服器跑在同一台電腦上時，位址要用 host.docker.internal。"
fi
echo "其他用戶端與注意事項見 docs/CLIENT-SETUP.md。"
