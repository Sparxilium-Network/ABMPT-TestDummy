# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMPT-TestDummy：以 MCP（HTTP）提供的 Minecraft 測試機器人中央服務。
# 部署：deploy/docker-compose.yml，用 deploy/setup.sh 或 deploy/setup.ps1 啟動。
# 設定檔掛在 /config/config.conf，token 掛在 /run/secrets/token（唯讀）。

ARG NODE_VERSION=26-alpine

# ---- 建置階段：安裝全部相依（含 TypeScript）並編譯 ----
FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
# 修正上游問題的 patch（src/patches.ts），測試會比對 node_modules 裡的原始檔
COPY patches ./patches
RUN npm run build && npm test

# ---- 執行階段：只有正式相依與編譯結果 ----
FROM node:${NODE_VERSION}
LABEL org.opencontainers.image.title="ABMPT-TestDummy" \
      org.opencontainers.image.description="Minecraft bot MCP server for plugin development testing" \
      org.opencontainers.image.source="https://github.com/Sparxilium-Network/ABMPT-TestDummy" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN rm -rf ./dist/test
# config.conf 的 patches 設定啟用時載入
COPY patches ./patches
# 映像檔會一併散布 node_modules，所以授權與聲明檔也要放進去
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY licenses ./licenses
# 專用的非 root 使用者；deploy/setup.sh 把 secrets/ 的擁有者設成這個 uid
RUN addgroup -S -g 10001 testdummy && adduser -S -D -H -u 10001 -G testdummy testdummy
# 帳號池的 token（具名 volume 第一次建立時會沿用這個目錄的擁有者與權限）
RUN mkdir -p /data/accounts && chown 10001:10001 /data/accounts && chmod 700 /data/accounts
EXPOSE 3400
USER 10001:10001
ENTRYPOINT ["node", "dist/main.js"]
CMD ["--listen", "0.0.0.0:3400", "--config", "/config/config.conf", "--token-file", "/run/secrets/token"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s   CMD ["node", "-e", "fetch('http://127.0.0.1:3400/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
