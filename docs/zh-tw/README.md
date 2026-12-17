<div align="center">

<img src="../../assets/ABMPT-TestDummy.png" alt="ABMPT-TestDummy" width="128" height="128">

# ABMPT-TestDummy

[English](../../README.md) | 繁體中文

</div>

> 最後修改：2026-12-17 ｜ 基於 commit：`3c5feec`

> [!WARNING]
> **請勿用於生產環境。** 本專案的定位類似 XAMPP，是方便在開發時使用的工具，安全性不足以對外提供服務。例如：服務只有純 HTTP、所有 AI 共用一個 token 且權限沒有分級、所有 AI 共用同一組機器人、不限制機器人能連線的主機；機器人以離線模式（`online-mode=false`）登入，不做任何帳號驗證；管理者在帳號池加入 Microsoft 帳號後，任何 AI 都能用這些帳號連到任何伺服器，而它們的 token 以未加密的方式存在主機上。AI 可以用機器人的身分執行它權限內的任何指令。請只在受信任的開發用區網中使用，不要把服務的埠開放到網際網路，也只讓機器人連線到開發用的測試伺服器，不要連到正式的遊戲伺服器。

讓 AI 以真實玩家的身分測試插件。AI（Claude Code、Codex CLI、Gemini CLI 等）透過 MCP 建立 Minecraft 機器人、自己決定要連哪台測試伺服器，執行指令，並讀取伺服器傳給玩家的所有訊息，包括系統訊息、指令回饋、插件訊息、action bar、title；也可以查看背包、操作插件 GUI、點擊聊天按鈕、讀取計分板／boss bar／Tab 列表，對方塊、NPC、村民按右鍵或攻擊，挖掘、放置、寫告示牌、交易、釣魚，以及測試進出伺服器。

> [!NOTE]
> **本工具不適合一般使用者。** 它是給團隊做大規模插件測試用的：以 Docker 部署成區網內的中央服務，讓多個 AI 同時建立、共用多個測試機器人，並自動回收閒置的機器人。部署和維運都需要 Docker 與網路的基本知識。
>
> 如果你只是想讓自己的 AI 在 Minecraft 裡操作一個機器人，推薦使用 [yuniko-software/minecraft-mcp-server](https://github.com/yuniko-software/minecraft-mcp-server)：用 `npx` 就能直接在本機執行，不需要部署服務，而且能走路、尋路與合成（本工具的機器人不會移動，改用 `tp` 傳送）。

建議與 [ABMPT](https://github.com/Sparxilium-Network/ABMPT-MCP) 搭配使用：ABMPT 負責部署插件與管理伺服器，ABMPT-TestDummy 負責從玩家端驗證結果。兩者都以 Docker 部署成區網內的中央服務，讓多個 AI 共用。

基於 [mineflayer](https://github.com/PrismarineJS/mineflayer) 4.39，支援的 Minecraft 版本以 mineflayer 為準。較新的伺服器可以透過 ViaVersion/ViaBackwards 連線。

## 安裝

需要 Docker（含 Compose v2）。在要常駐服務的主機上：

```sh
git clone <repo> ABMPT-TestDummy
cd ABMPT-TestDummy/deploy
sudo ./setup.sh               # Windows：.\setup.ps1
```

腳本會建立 `deploy/config/config.conf`（設定）與 `deploy/secrets/token`（AI 連線用的 token，只顯示這一次），詢問綁定位址與埠號（預設所有介面、3400），以 Docker Compose 建置並啟動服務，最後顯示埠號、MCP 網址與用戶端設定範例。它不會修改任何 AI 用戶端的設定檔。AI 連到 `http://<服務主機>:<埠號>/mcp`，以 `Authorization: Bearer <token>` 驗證。

升級：`git pull` 後在 `deploy/` 執行 `sudo ./setup.sh upgrade`（Windows：`.\setup.ps1 upgrade`），設定、埠號與 token 會沿用。

詳細步驟：

- [部署與維運](DEPLOY.md)：目錄結構、設定、升級、維運
- [設定 AI 用戶端](CLIENT-SETUP.md)：Claude Code、Codex CLI、Gemini CLI
- [MCP 工具一覽](MCP-TOOLS.md)
- [桌面 GUI 用的管理通道](ADMIN-SSH.md)：可選，跑在 SSH 上的 MCP，使用 ML-KEM 金鑰交換

## 使用

AI 連上後，用 `bot-create` 指定伺服器位址、遊戲埠和機器人名稱，機器人就會進入伺服器；之後用 `run-command`、`read-chat` 等工具操作它，測完用 `bot-remove` 移除。機器人不會走路，要換位置時用 `run-command` 執行 `tp`。服務可以同時有多個機器人（預設上限 10 個），所有 AI 共用，用 `bot` 參數指定要操作哪一個。

機器人超過 30 分鐘（可在 `deploy/config/config.conf` 調整）沒有被操作，就會自動離線並刪除。

## 授權

本專案以 GNU AGPL v3.0 或更新版本（`AGPL-3.0-or-later`）授權，全文見 [`LICENSE`](../../LICENSE)。第三方授權見 [`THIRD_PARTY_NOTICES.md`](../../THIRD_PARTY_NOTICES.md) 與 [`licenses/`](../../licenses/THIRD_PARTY_LICENSES.md)。

Minecraft 是 Mojang Studios / Microsoft 的商標。本專案不是官方的 Minecraft 產品，與 Mojang 及 Microsoft 沒有任何關聯。
