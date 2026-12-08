# 授權決策

2026-11-27

- 授權選用 `AGPL-3.0-or-later`（使用者決定）。LICENSE 只有 AGPL v3 全文，沒有「或更新版本」字樣；版本範圍由 package.json 的 `license` 欄位、README、THIRD_PARTY_NOTICES.md，以及每個原始碼檔案的 SPDX 標頭共同標明。
- 文件結構參考 Sparxilium-Network/MISF-Management-Terminal：README 有「授權」章節；手寫的 `THIRD_PARTY_NOTICES.md`；由工具產生的 `licenses/THIRD_PARTY_LICENSES.*`，並檢查允許清單（對應 MISF 的 cargo-about 和 cargo-deny）。npm 生態沒有直接對應的工具，所以自己寫 `scripts/licenses.mjs`，避免多一個相依套件。
- 只列正式相依套件（package-lock 裡 `dev` 為 false 的項目），同名同版本只列一次；2026-11-27 共 180 個。
- 發布形式只有原始碼，node_modules 由使用者自行從 npm 安裝。產生的清單主要是讓使用者知道裝了哪些東西、以及授權相容性的紀錄，不是因為我們重新散布了這些套件。
- `vec3` 宣告為不明確的 `BSD`，上游也沒有授權全文 → 人工審查後列為例外。理由：它是 mineflayer 的核心相依（2026-12-09 起本專案也直接使用），無法替換；本專案不重新散布它。風險：如果實際上是 4 條款 BSD，就與 GPL 系列不相容。上游補上授權全文時要重新評估。
- `railroad-diagrams` 的 package.json 宣告 CC0-1.0，但上游 repository 是 MIT → 兩者都相容，列為例外並記錄。
- AGPL §13（網路互動要提供原始碼）：本專案以 HTTP 中央服務提供，因此適用。做法：MCP `instructions` 附上原始碼網址（`main.ts` 的 `SOURCE_URL`），映像檔加 OCI label `org.opencontainers.image.source`。修改後對外提供服務時，網址要指向修改後的原始碼。
- 查證方式：從 package-lock 的 license 欄位、套件目錄裡的 LICENSE/NOTICE 檔，以及 GitHub 的 license API 交叉比對。PrismarineJS 有許多 repo，GitHub 偵測不到授權檔，以 package.json 宣告為準。
