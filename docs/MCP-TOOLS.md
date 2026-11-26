# MCP 工具一覽

> 最後修改：2026-11-27 ｜ 基於 commit：`133b3ee`

每個機器人提供以下 11 個工具。AI 連線時會自動取得每個工具的描述與參數格式，本文件是給人看的整理。用戶端的連線設定見 [CLIENT-SETUP.md](CLIENT-SETUP.md)。

相關文件：[開發說明](PROJECT-DEV.md)。

## 典型流程

以「部署新版插件後，從玩家端確認指令行為」為例：

1. 用 ABMPT 部署插件並啟動伺服器，機器人會自動連線。
2. `bot-status` 確認機器人已上線（`state` 為 `online`）。
3. `run-command` 執行指令，並用 `expect` 等待預期的回應。
4. 要確認其他玩家看到的訊息時，用另一個機器人的 `read-chat` 搭配 `sinceId` 讀取。
5. 插件有 GUI 時，用 `get-window` 查看內容、`click-window` 點擊。
6. 測試玩家進出伺服器的處理時，用 `reconnect`。

## 共通規則

- **自動連線**：程序啟動後就會自動連線；斷線時會以指數退避自動重連（最長間隔 60 秒）。只有呼叫 `disconnect` 後才會停止重連。
- **等待上線**：需要機器人在線的工具，會最多等 15 秒讓它上線，超過時間就回傳錯誤，並附上最後的錯誤原因。
- **錯誤**：失敗時回傳 `isError: true`，內容以 `Error:` 開頭。
- **正規表示式**：`match`／`expect` 使用 JavaScript 正規表示式，比對的是去掉顏色碼後的純文字。預設區分大小寫，可以用 `ignoreCase` 關閉。
- **只支援離線模式**：機器人不接受密碼或 Microsoft 帳號。

## 訊息紀錄

機器人收到的訊息會存進一個有上限的紀錄（預設 500 筆），每筆都有遞增的 `id`。

| 類型 | 內容 |
|---|---|
| `chat` | 玩家聊天、私訊（1.19 以後的私訊也走這個類型） |
| `system` | 指令回饋、插件訊息、廣播、玩家進出訊息 |
| `actionbar` | action bar 文字 |
| `title`／`subtitle` | 標題與副標題 |
| `event` | 機器人自己的事件：spawn、respawn、death、kick、上線後的斷線 |

**游標**：`send-chat`、`run-command` 會回傳送出前的 `cursor`。把它當作 `sinceId` 傳給 `read-chat` 或 `wait-for-message`，就只會看到之後收到的訊息。`bot-status` 的 `lastMessageId` 也可以當作游標。

`read-chat` 的 `includeJson` 會一併回傳伺服器送來的原始 chat component，保留 `click_event`、`hover_event` 等欄位，可以用來確認可點擊訊息的內容。

## 狀態

| 工具 | 參數 | 說明 |
|---|---|---|
| `bot-status` | — | 連線狀態、最後的錯誤與斷線原因、`lastMessageId`；上線時還會回傳版本、座標、維度、遊戲模式、血量、飢餓值、經驗等級、手持格、開啟中的視窗、線上玩家。 |

## 聊天與指令

| 工具 | 參數 | 說明 |
|---|---|---|
| `send-chat` | `message` | 發送聊天訊息，或以 `/` 開頭的指令。回傳 `cursor`。 |
| `run-command` | `command`、`expect`、`ignoreCase`、`timeoutMs`（預設 5000）、`settleMs`、`types`（皆選填，除了 `command`） | 執行指令（可省略開頭的 `/`），回傳之後收到的所有訊息。有 `expect` 時，會等到符合的訊息（或逾時），再多收集 `settleMs`（預設 500）；逾時沒有符合時回傳 `isError`。沒有 `expect` 時收集 `settleMs`（預設 1500）。 |

## 訊息讀取

| 工具 | 參數 | 說明 |
|---|---|---|
| `read-chat` | `sinceId`、`limit`（預設 50）、`types`、`match`、`ignoreCase`、`includeJson`（皆選填） | 讀取訊息紀錄。有 `sinceId` 時，從最舊的開始回傳（可以往後翻頁）；沒有時回傳最新的幾筆。 |
| `wait-for-message` | `match`、`ignoreCase`、`sinceId`、`types`、`timeoutMs`（預設 10000，最多 120000） | 等待符合的訊息出現。沒有 `sinceId` 時，只算呼叫之後收到的訊息。逾時回傳 `isError`。 |

## 背包與 GUI

| 工具 | 參數 | 說明 |
|---|---|---|
| `list-inventory` | — | 列出背包物品：格位、物品 id、數量、顯示名稱（有自訂名稱時用自訂名稱）、lore。 |
| `get-window` | — | 查看目前開啟的容器或插件 GUI：標題、容器格數、物品。只列出容器的格子，不包含玩家背包。 |
| `click-window` | `slot`、`button`（`left`／`right`，預設 left）、`shift`、`waitMs`（預設 500） | 點擊目前視窗的格子，回傳點擊後的視窗內容與收到的訊息。 |
| `close-window` | — | 關閉目前的視窗。 |

## 連線

| 工具 | 參數 | 說明 |
|---|---|---|
| `reconnect` | — | 離開（如果在線上）後重新進入伺服器，並等待 spawn，最多 20 秒。也可以在 `disconnect` 之後用來重新上線。 |
| `disconnect` | — | 離開伺服器並停止自動重連，直到呼叫 `reconnect` 為止。 |
