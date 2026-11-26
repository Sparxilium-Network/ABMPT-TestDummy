# ABMBT-TestDummy

> 最後修改：2026-11-27 ｜ 基於 commit：`59f11ac`

> [!WARNING]
> **請勿用於生產環境。** 本專案是開發時使用的測試工具。機器人以離線模式（`online-mode=false`）登入，不做任何帳號驗證；AI 可以用機器人的身分執行它權限內的任何指令。請只連線到開發用的測試伺服器。

讓 AI 以真實玩家的身分測試插件。AI（Claude Code、Codex CLI、Gemini CLI 等）透過 MCP 控制一個 Minecraft 機器人進入測試伺服器，執行指令，並讀取伺服器傳給玩家的所有訊息，包括系統訊息、指令回饋、插件訊息、action bar、title；也可以查看背包、操作插件 GUI、測試進出伺服器。

建議與 [ABMPT](https://github.com/Sparxilium-Network/ABMPT-MCP) 搭配使用：ABMPT 負責部署插件與管理伺服器，ABMBT-TestDummy 負責從玩家端驗證結果。

基於 [mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39，支援的 Minecraft 版本以 mineflayer 為準。較新的伺服器可以透過 ViaVersion/ViaBackwards 連線。

## 安裝

需要 Node.js 22 以上。

```sh
git clone <repo> ABMBT-TestDummy
cd ABMBT-TestDummy
./setup.sh            # Windows：.\setup.ps1
```

安裝腳本會執行 `npm ci`、建置與單元測試，最後印出可以貼進 AI 用戶端的 MCP 設定。它不會修改任何設定檔。常用選項：

| setup.sh | setup.ps1 | 說明 |
|---|---|---|
| `--docker` | `-Docker` | 改成建置 Docker 映像檔，不需要在本機安裝 Node.js |
| `--host`、`--port`、`--username` | `-HostName`、`-Port`、`-Username` | 填進設定範例的伺服器位址、遊戲埠、機器人名稱 |
| `--skip-tests` | `-SkipTests` | 不執行單元測試 |

不想用腳本時，手動執行 `npm ci && npm run build` 也可以。

升級：先執行 `git pull`，再重新執行安裝腳本，然後重新載入 AI 用戶端的 MCP server。

詳細步驟：

- [設定 AI 用戶端](docs/CLIENT-SETUP.md)
- [MCP 工具一覽](docs/MCP-TOOLS.md)

## 使用

以 stdio 模式啟動，每個程序對應一個機器人：

```sh
node dist/main.js --host <伺服器位址> --port <遊戲埠> --username TestDummy_1
```

需要多個機器人時，用不同的 `--username` 各啟動一個程序。

也可以用 Docker 執行，不需要在本機安裝 Node.js：

```sh
./setup.sh --docker   # 或 docker build -t abmbt-testdummy .
docker run -i --rm abmbt-testdummy --host <伺服器位址> --port <遊戲埠> --username TestDummy_1
```

用戶端設定與注意事項見 [設定 AI 用戶端](docs/CLIENT-SETUP.md#使用-docker)。

## 授權

本專案以 GNU AGPL v3.0 或更新版本（`AGPL-3.0-or-later`）授權，全文見 [`LICENSE`](LICENSE)。第三方授權見 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 與 [`licenses/`](licenses/THIRD_PARTY_LICENSES.md)。

Minecraft 是 Mojang Studios / Microsoft 的商標。本專案不是官方的 Minecraft 產品，與 Mojang 及 Microsoft 沒有任何關聯。
