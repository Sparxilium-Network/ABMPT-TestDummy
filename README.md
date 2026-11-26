# ABMBT-TestDummy

> 最後修改：2026-11-27 ｜ 基於 commit：`59f11ac`

> [!WARNING]
> **請勿用於生產環境。** 本專案是開發時使用的測試工具。機器人以離線模式（`online-mode=false`）登入，不做任何帳號驗證；AI 可以用機器人的身分執行它權限內的任何指令。中央服務模式是純 HTTP、所有 AI 共用一個 token，而且不限制機器人能連線的主機。請只在受信任的開發用區網中使用，只連線到開發用的測試伺服器，不要把服務的埠開放到網際網路。

讓 AI 以真實玩家的身分測試插件。AI（Claude Code、Codex CLI、Gemini CLI 等）透過 MCP 建立 Minecraft 機器人、自己決定要連哪台測試伺服器，執行指令，並讀取伺服器傳給玩家的所有訊息，包括系統訊息、指令回饋、插件訊息、action bar、title；也可以查看背包、操作插件 GUI、測試進出伺服器。

建議與 [ABMPT](https://github.com/Sparxilium-Network/ABMPT-MCP) 搭配使用：ABMPT 負責部署插件與管理伺服器，ABMBT-TestDummy 負責從玩家端驗證結果。兩者都可以用 Docker 部署成區網內的中央服務，讓多個 AI 共用。

基於 [mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39，支援的 Minecraft 版本以 mineflayer 為準。較新的伺服器可以透過 ViaVersion/ViaBackwards 連線。

## 安裝

兩種方式，擇一即可：

**中央服務**（Docker Compose，多個 AI 共用，閒置的機器人自動回收）：

```sh
git clone <repo> ABMBT-TestDummy
cd ABMBT-TestDummy
./setup.sh --service          # Windows：.\setup.ps1 -Service
```

腳本會產生 `.env`（含 token）、啟動服務，然後印出用戶端設定。AI 連到 `http://<服務主機>:3308/mcp`。

**stdio**（單機，AI 用戶端自己啟動程序；需要 Node.js 22 以上，或用 `--docker` 改成只需要 Docker）：

```sh
./setup.sh                    # Windows：.\setup.ps1
```

安裝腳本不會修改任何用戶端設定檔，只把設定範例印在畫面上。常用選項：

| setup.sh | setup.ps1 | 說明 |
|---|---|---|
| `--service` | `-Service` | 以 Docker Compose 啟動中央服務 |
| `--docker` | `-Docker` | 建置 Docker 映像檔，以 `docker run -i` 執行 stdio |
| `--host`、`--port`、`--username` | `-HostName`、`-Port`、`-Username` | stdio 模式下，啟動時就連到固定的伺服器（省略時由 AI 決定） |
| `--skip-tests` | `-SkipTests` | 不執行單元測試 |

升級：先執行 `git pull`，再重新執行安裝腳本，然後重新載入 AI 用戶端的 MCP server。

詳細步驟：

- [設定 AI 用戶端](docs/CLIENT-SETUP.md)：中央服務部署、`.env` 設定、各用戶端的設定方式
- [MCP 工具一覽](docs/MCP-TOOLS.md)

## 使用

AI 連上後，用 `bot-create` 指定伺服器位址、遊戲埠和機器人名稱，機器人就會進入伺服器；之後用 `run-command`、`read-chat` 等工具操作它，測完用 `bot-remove` 移除。一個服務可以同時有多個機器人（預設上限 10 個），用 `bot` 參數指定要操作哪一個。

中央服務模式下，機器人超過 30 分鐘（可在 `.env` 調整）沒有被操作，就會自動離線並刪除。

## 授權

本專案以 GNU AGPL v3.0 或更新版本（`AGPL-3.0-or-later`）授權，全文見 [`LICENSE`](LICENSE)。第三方授權見 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) 與 [`licenses/`](licenses/THIRD_PARTY_LICENSES.md)。

Minecraft 是 Mojang Studios / Microsoft 的商標。本專案不是官方的 Minecraft 產品，與 Mojang 及 Microsoft 沒有任何關聯。
