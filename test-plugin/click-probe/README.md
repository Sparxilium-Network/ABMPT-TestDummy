# ClickProbe（測試用插件）

> 最後修改：2026-12-13 ｜ 基於 commit：`c31e1e4`

驗證 `click-chat` 與 `click-window` 用的 Paper／Folia 插件，只在開發時使用，不隨服務發布。

- `/clickprobe`：送出一則訊息，帶 5 個按鈕：Paper 的 `ClickEvent.callback`，以及 4 個 custom 點擊動作（無 payload、字串、整數、compound）。
- 收到 `probe:` 開頭的 custom 點擊時，把 id 與 payload（SNBT）回傳給玩家並寫進 log；callback 被點擊時回傳 `probe: callback ok`。
- 每次背包點擊與拖曳都寫進 log（不分插件、不改變結果）：`probe: inventory click who=... click=<ClickType> action=<InventoryAction> slot=... hotbar=... cancelled=...` 與 `probe: inventory drag who=... type=... slots=[...]`，用來比對 `click-window` 送出的點擊在伺服器端是什麼。

建置（使用本機 Maven 快取中的 Paper API 26.2）：

```sh
cd test-plugin/click-probe
mvn package        # 產生 target/ClickProbe-0.1.0.jar
```

用 ABMPT 部署到測試實例後，以機器人執行 `/clickprobe`，再用 `click-chat` 逐一點擊，回應應為 `probe: callback ok` 與 `probe: custom id=... tag=...`。測完記得移除插件。

驗證 `click-window` 時，部署後用機器人打開箱子或插件 GUI，再以 `logs_tail`（`contains: "probe:"`）查看伺服器收到的點擊類型。
