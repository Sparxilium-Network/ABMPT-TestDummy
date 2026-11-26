#!/usr/bin/env sh
# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 中央服務部署腳本：以 Docker Compose 建置並啟動服務。
#
#   ./setup.sh
#
# .env 不存在時會從 .env.example 建立並產生 token；已存在就沿用，不會覆寫。
# 重新執行即可升級（重新建置映像檔並重啟服務）。不會修改任何 AI 用戶端設定。
set -eu

case "${1:-}" in
  '') ;;
  -h|--help)
    echo '用法：./setup.sh    （設定在 .env，見 .env.example）'
    exit 0 ;;
  *) echo "錯誤：未知的選項 $1" >&2; exit 2 ;;
esac

ROOT=$(cd "$(dirname "$0")" && pwd)
cd "$ROOT"

command -v docker >/dev/null 2>&1 || { echo "錯誤：找不到 docker" >&2; exit 1; }
docker info >/dev/null 2>&1 || { echo "錯誤：Docker daemon 沒有在執行" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "錯誤：需要 Docker Compose v2（docker compose）" >&2; exit 1; }

# 讀 .env 裡的一個值（不 source，避免執行任意內容）
env_value() {
  sed -n "s/^$1=//p" .env | tail -n 1 | tr -d '\r'
}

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

echo "==> 建置並啟動服務（docker compose up -d --build，建置時會執行單元測試）"
docker compose up -d --build

PORT=$(env_value ABMBT_PORT); PORT=${PORT:-3308}
printf '==> 等待服務就緒'
i=0
until docker compose exec -T abmbt node -e "fetch('http://127.0.0.1:3308/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ $i -ge 30 ]; then echo; echo "錯誤：服務 30 秒內沒有就緒，請看 docker compose logs" >&2; exit 1; fi
  printf '.'; sleep 1
done
echo ' 完成'

cat <<EOF

==> 服務已啟動：http://<這台主機的位址>:$PORT/mcp
    token 存在 $ROOT/.env 的 ABMBT_TOKEN（不要加入版本控制）。

在每台 AI 所在的機器設定環境變數 ABMBT_TOKEN（值同 .env），再把下面的設定加進 .mcp.json 的 mcpServers：

    "testdummy": {
      "type": "http",
      "url": "http://<這台主機的位址>:$PORT/mcp",
      "headers": { "Authorization": "Bearer \${ABMBT_TOKEN}" }
    }

其他用戶端見 docs/CLIENT-SETUP.md。
查看 log：docker compose logs -f    停止服務：docker compose down
EOF
