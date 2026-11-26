# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy：以 MCP 提供的 Minecraft 測試機器人。
# 用法：
#   stdio：docker run -i --rm abmbt-testdummy [--host <伺服器> --port <遊戲埠> --username TestDummy_1]
#   常駐服務：見 compose.yaml（--http，需要 ABMBT_TOKEN）

ARG NODE_VERSION=26-alpine

# ---- 建置階段：安裝全部相依（含 TypeScript）並編譯 ----
FROM node:${NODE_VERSION} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm test

# ---- 執行階段：只有正式相依與編譯結果 ----
FROM node:${NODE_VERSION}
LABEL org.opencontainers.image.title="ABMBT-TestDummy" \
      org.opencontainers.image.description="Minecraft bot MCP server for plugin development testing" \
      org.opencontainers.image.source="https://github.com/Sparxilium-Network/ABMBT-TestDummy" \
      org.opencontainers.image.licenses="AGPL-3.0-or-later"
ENV NODE_ENV=production
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY --from=build /app/dist ./dist
RUN rm -rf ./dist/test
# 映像檔會一併散布 node_modules，所以授權與聲明檔也要放進去
COPY LICENSE THIRD_PARTY_NOTICES.md ./
COPY licenses ./licenses
EXPOSE 3308
USER node
ENTRYPOINT ["node", "dist/main.js"]
