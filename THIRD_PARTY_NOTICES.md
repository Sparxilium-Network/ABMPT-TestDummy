# 第三方聲明

ABMPT-TestDummy 本身以 GNU Affero General Public License v3.0 或更新版本（`AGPL-3.0-or-later`）授權，全文見 [`LICENSE`](LICENSE)。

## 發布形式

本專案只以原始碼形式發布。第三方 npm 套件不會隨本專案一起散布，而是由使用者執行 `npm install` 時，直接從 npm registry 下載到 `node_modules/`。

所有正式相依套件（不含開發用套件）的版本、授權、repository 和授權全文，都列在 [`licenses/THIRD_PARTY_LICENSES.md`](licenses/THIRD_PARTY_LICENSES.md)。這個檔案由 `scripts/licenses.mjs` 從 `package-lock.json` 產生；`npm run licenses:check` 會檢查兩件事：每個套件的授權都在允許清單內（MIT、ISC、BSD-2-Clause、BSD-3-Clause、Apache-2.0、0BSD、CC0-1.0，都與 AGPL v3 相容），以及檔案是否已跟上目前的 `package-lock.json`。

### Docker 映像檔

專案也提供 `Dockerfile`，讓使用者自己建置映像檔。建好的映像檔裡包含 Node.js 執行環境（官方 `node` Alpine 映像檔）、Alpine Linux 的系統套件，以及上述的 npm 正式相依套件；把映像檔散布給他人時，就等於一併散布了這些第三方元件。映像檔內的 `/app` 附有本專案的 `LICENSE`、本檔案與 `licenses/`。Node.js 與 Alpine 套件的授權，請參考 Node.js 官方映像檔與 Alpine Linux 的說明。本專案目前不發布預先建好的映像檔。

## Mineflayer 與 PrismarineJS

機器人的功能建立在 [PrismarineJS](https://github.com/PrismarineJS) 的 [mineflayer](https://github.com/PrismarineJS/mineflayer)、minecraft-protocol、prismarine-chat、prismarine-nbt、prismarine-item、minecraft-data、vec3 等套件上，這些套件大多以 MIT 授權。本專案透過 npm 使用它們。唯一的例外是 `patches/mineflayer-tick-end/physics.cjs`：它是 mineflayer 4.39.0 的 `lib/plugins/physics.js` 套用上游修正 [mineflayer#4137](https://github.com/PrismarineJS/mineflayer/pull/4137) 後的複本，用來修正還沒發佈的問題，檔案開頭保留了 mineflayer 的 MIT 授權聲明（Copyright (c) 2015 Andrew Kelley）。除此之外沒有複製或修改它們的原始碼。

`minecraft-data` 收錄了從 Minecraft 遊戲本身整理出來的協定與遊戲資料。套件本身以 MIT 授權，但遊戲資料的權利仍屬於 Mojang Studios。

## 需要特別說明的套件

| 套件 | 說明 |
|---|---|
| `vec3`（0.1.10、0.2.0；0.1.10 是本專案的直接相依，兩個版本也都是 mineflayer 的相依套件） | package.json 只寫了 `BSD`，沒有標明是幾條款版本；npm 套件和上游 repository 也都沒有附授權全文。本專案把它列為已人工審查的例外。如果上游日後補上授權全文，或發現它不是與 AGPL 相容的版本，就需要重新評估。 |
| `railroad-diagrams` 1.0.0 | package.json 寫的是 `CC0-1.0`，但上游 repository 目前附的是 MIT 授權檔。兩者都與 AGPL v3 相容。 |
| `ssh2`（GitHub commit `341e034e`，package.json 版本號仍是 1.17.0） | 桌面 GUI 的管理 SSH 通道使用 ssh2。npm 上的正式版還沒有 ML-KEM 金鑰交換，所以暫時鎖定在 [mscdex/ssh2](https://github.com/mscdex/ssh2) `master` 的 commit [`341e034e`](https://github.com/mscdex/ssh2/commit/341e034eef701d7f4264406b2c55e5fc2258fdb0)（從 codeload.github.com 安裝，package-lock 記錄 SHA-512）；有包含 ML-KEM 的正式版後就改回 npm 版本。ssh2、`cpu-features`、`buildcheck` 用舊式的 `licenses` 陣列宣告 MIT，授權清單腳本會讀取它。`cpu-features` 是可選的原生模組，映像檔以 `--ignore-scripts` 安裝，不會編譯它。 |
| `tweetnacl` 0.14.5 | 經由 `bcrypt-pbkdf`（ssh2 的相依套件）引入，以 Unlicense 授權（公眾領域聲明，與 AGPL v3 相容）。 |
| Apache-2.0 套件（`@xboxreplay/xboxlive-auth`、`ecdsa-sig-formatter`、`rxjs`） | 都沒有附 NOTICE 檔。`@xboxreplay/xboxlive-auth` 只會用在 Microsoft 帳號登入，本專案固定使用離線模式，不會呼叫到它。 |

另外有 17 個套件的 npm 包裡沒有授權檔（大多是 PrismarineJS 的套件），它們宣告的授權和 repository 都列在 `licenses/THIRD_PARTY_LICENSES.md` 裡。

## 設計參考

工具設計參考了 [yuniko-software/minecraft-mcp-server](https://github.com/yuniko-software/minecraft-mcp-server)（Apache-2.0），例如以 MCP 工具包裝 mineflayer 的連線與聊天處理。本專案的程式碼是重新撰寫的，沒有複製它的原始碼。

## 測試用插件

開發時，為了實際測試，會從 [Modrinth](https://modrinth.com) 下載 ViaVersion、ViaBackwards、zMenu、BetterGUI、LuckPerms 等伺服器插件，部署到測試伺服器。這些插件不屬於本專案，也不會隨本專案散布，各自依原作者的授權使用。

## 商標

Minecraft 是 Mojang Studios / Microsoft 的商標。本專案不是官方的 Minecraft 產品，也沒有經過 Mojang 或 Microsoft 的認可或授權，與它們沒有任何關聯。
