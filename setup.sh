#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 安裝腳本：安裝相依、建置、測試，最後印出 MCP 用戶端設定範例。
# 不會修改 .mcp.json 或任何用戶端設定，也不會推送映像檔。
#
#   ./setup.sh                       # 本機 Node.js 模式
#   ./setup.sh --docker              # 建置 Docker 映像檔
#   ./setup.sh --host 10.0.0.5 --port 25565 --username TestDummy_1
set -eu

MODE=node
HOST='<主機>'
PORT='<遊戲埠>'
USERNAME=TestDummy_1
IMAGE=abmbt-testdummy
SKIP_TESTS=0

usage() {
  cat <<'EOF'
用法：./setup.sh [選項]

  --docker            建置 Docker 映像檔，而不是在本機安裝 Node.js 相依
  --image <名稱>      Docker 映像檔名稱（預設 abmbt-testdummy）
  --host <位址>       設定範例中的伺服器位址
  --port <埠>         設定範例中的遊戲埠
  --username <名稱>   設定範例中的機器人名稱（預設 TestDummy_1）
  --skip-tests        Node.js 模式下不執行單元測試
  -h, --help          顯示說明
EOF
}

need_value() {
  if [ $# -lt 2 ] || [ -z "$2" ]; then
    echo "錯誤：$1 需要一個值" >&2
    exit 2
  fi
}

while [ $# -gt 0 ]; do
  case "$1" in
    --docker) MODE=docker ;;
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

case "$USERNAME" in
  *[!A-Za-z0-9_]*) echo "錯誤：--username 只能包含英數字和底線" >&2; exit 2 ;;
esac
if [ ${#USERNAME} -lt 3 ] || [ ${#USERNAME} -gt 16 ]; then
  echo "錯誤：--username 長度必須是 3–16 個字元" >&2
  exit 2
fi

if [ "$PORT" != '<遊戲埠>' ]; then
  case "$PORT" in
    ''|*[!0-9]*) echo "錯誤：--port 必須是數字" >&2; exit 2 ;;
  esac
fi
# 這些值會直接印進 JSON，擋掉會破壞格式的字元
for v in "$HOST" "$IMAGE"; do
  case "$v" in
    *[\"\\\ ]*|'') echo "錯誤：--host／--image 不能是空的，也不能包含引號、反斜線或空白" >&2; exit 2 ;;
  esac
done

ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$ROOT"

if [ "$MODE" = docker ]; then
  command -v docker >/dev/null 2>&1 || { echo "錯誤：找不到 docker" >&2; exit 1; }
  docker info >/dev/null 2>&1 || { echo "錯誤：Docker daemon 沒有在執行" >&2; exit 1; }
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

NAME=$(printf '%s' "$USERNAME" | tr 'A-Z_' 'a-z-')
cat <<EOF

==> 完成。把下面的設定加進 AI 用戶端（例如 Claude Code 的 .mcp.json 的 mcpServers）：

    "$NAME": {
      "command": "$COMMAND",
      "args": [$ARGS, "--host", "$HOST", "--port", "$PORT", "--username", "$USERNAME"]
    }

其他用戶端與注意事項見 docs/CLIENT-SETUP.md。
EOF
if [ "$MODE" = docker ]; then
  echo "提醒：伺服器跑在同一台電腦上時，--host 要用 host.docker.internal。"
fi
