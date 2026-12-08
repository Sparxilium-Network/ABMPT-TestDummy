# MCP 工具一覽

> 最後修改：2026-12-09 ｜ 基於 commit：`f57db70`

共 15 個工具：3 個管理機器人，其餘 12 個操作某一個機器人。AI 連線時會自動取得每個工具的描述與參數格式，以及整體的使用說明；本文件是給人看的整理。用戶端的連線設定見 [CLIENT-SETUP.md](CLIENT-SETUP.md)。

相關文件：[開發說明](PROJECT-DEV.md)。

## 典型流程

以「部署新版插件後，從玩家端確認指令行為」為例：

1. 用 ABMPT 部署插件並啟動伺服器。
2. `bot-create` 指定伺服器位址、遊戲埠和名稱，建立機器人並等它上線。
3. `run-command` 執行指令，並用 `expect` 等待預期的回應。
4. 要確認其他玩家看到的訊息時，再 `bot-create` 一個機器人，用它的 `read-chat` 搭配 `sinceId` 讀取。
5. 插件有 GUI 時，用 `get-window` 查看內容、`click-window` 點擊。
6. 測試玩家進出伺服器的處理時，用 `reconnect`。
7. 測完用 `bot-remove` 移除機器人。忘了移除的機器人閒置一段時間後也會自動回收。

## 共通規則

- **指定機器人**：操作類工具都有必填的 `bot` 參數，填機器人名稱（不分大小寫）。名稱不存在時，錯誤訊息會列出現有的機器人。
- **自動重連**：機器人斷線時會以指數退避自動重連（最長間隔 60 秒）。只有呼叫 `disconnect` 或 `bot-remove` 後才會停止。
- **閒置回收**：超過閒置時間（預設 30 分鐘，`deploy/config/config.conf` 的 `idle-timeout`）沒有任何工具指定它的機器人會被自動移除，訊息紀錄也一起刪除。`bot-list` 不算操作，不會延長時間；`bot-list`／`bot-status` 的 `removedIfIdleUntil` 是預計回收的時間（每分鐘檢查一次，實際可能晚最多 1 分鐘）。
- **共用**：所有 AI 共用同一組機器人，彼此看得到、也操作得到對方的機器人。請用能辨識的名稱，例如加上工作代號。服務只會擋掉自己內部重複的名稱；如果有服務以外的程式用同一個名稱連到同一台伺服器，兩邊會一直互相擠下線（「logged in from another location」）。
- **等待上線**：需要機器人在線的工具，會最多等 15 秒讓它上線，超過時間就回傳錯誤，並附上最後的錯誤原因。
- **錯誤**：失敗時回傳 `isError: true`，內容以 `Error:` 開頭。
- **正規表示式**：`match`／`expect` 使用 JavaScript 正規表示式，比對的是去掉顏色碼後的純文字。預設區分大小寫，可以用 `ignoreCase` 關閉。
- **只支援離線模式**：機器人不接受密碼或 Microsoft 帳號。
- **顏色與格式**：`run-command`、`read-chat`、`wait-for-message`、`list-inventory`、`get-window`、`click-window` 都有選填的 `format` 參數，見下一節。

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

`read-chat` 的 `includeJson` 會一併回傳伺服器送來的原始 chat component，保留 `click_event`、`hover_event` 等欄位。

**按鈕**：訊息裡有可點擊、可懸停或 Shift 點擊插入文字的部分時，`read-chat`、`run-command`、`wait-for-message`、`click-window` 會在該則訊息下方逐一列出，例如：

```
#12 ... [system] Trade from Bob: [Accept] [Deny]
    button [1] "[Accept]" run_command /trade accept 3 (hover: Click to accept)
    button [2] "[Deny]" run_command /trade deny 3
```

用 `click-chat` 指定訊息編號與按鈕來點擊，見下方「聊天按鈕」。

## 顏色與格式（`format`）

`format` 預設為 `plain`，只回傳純文字。設成 `tagged` 時，顏色與格式會轉成類似 MiniMessage 的標記，可以直接和插件設定檔裡的字串比對：

```
plain:   [Shop] Bought! Balance 100
tagged:  <gold>[Shop] </gold><green>Bought! </green>Balance <yellow><bold>100</bold></yellow>
```

- 支援 16 種具名顏色、十六進位色（`<#rrggbb>`）、`bold`、`italic`、`underlined`、`strikethrough`、`obfuscated`，以及舊式 `§` 色碼（包含 Spigot 的 `§x` 十六進位寫法）。可翻譯的訊息（例如成就、原版指令回饋）會依機器人的語言檔填入參數。
- 漸層在伺服器送來的資料裡就是每個字各自的十六進位色，所以會顯示成一連串 `<#xxxxxx>`，不會還原成 `<gradient>`。
- 文字中原本的 `<` 會寫成 `\<`。插件忘了解析 MiniMessage 時，會看到 `\<green>` 這樣的字樣。
- 物品名稱與 lore 會套用遊戲客戶端的預設樣式：自訂名稱是斜體，lore 是暗紫色斜體，除非插件明確覆寫。所以 `<dark_purple><italic>` 代表玩家實際看到的就是這個樣子，通常表示插件沒有設定 lore 的顏色。
- 只呈現外觀；點擊、懸停事件與字型不會顯示，要看這些請用 `read-chat` 的 `includeJson`。
- `match`／`expect` 一律比對純文字，不受 `format` 影響。

## 機器人管理

| 工具 | 參數 | 說明 |
|---|---|---|
| `bot-create` | `host`、`username`、`port`（預設 25565）、`version`（預設自動偵測）、`timeoutMs`（預設 20000） | 建立機器人並連線，等到 spawn 才回傳。名稱重複、超過數量上限（預設 10）、或逾時沒有上線時回傳錯誤；沒有上線的機器人會被直接移除，不會留在背景重試。 |
| `bot-list` | — | 列出所有機器人：伺服器、狀態、建立與最後操作時間、預計回收時間，以及數量上限與閒置時間設定。 |
| `bot-remove` | `bot` | 讓機器人離線並刪除它和它的訊息紀錄。 |

## 狀態

除了 `bot-create`、`bot-list`、`bot-remove`，以下所有工具都有必填的 `bot` 參數，表格中不再列出。

| 工具 | 參數 | 說明 |
|---|---|---|
| `bot-status` | — | 伺服器、連線狀態、最後的錯誤與斷線原因、`lastMessageId`、建立與最後操作時間；上線時還會回傳版本、座標、維度、遊戲模式、血量、飢餓值、經驗等級、手持格、開啟中的視窗、線上玩家。 |

## 聊天與指令

| 工具 | 參數 | 說明 |
|---|---|---|
| `send-chat` | `message` | 發送聊天訊息，或以 `/` 開頭的指令。回傳 `cursor`。 |
| `run-command` | `command`、`expect`、`ignoreCase`、`timeoutMs`（預設 5000）、`settleMs`、`types`、`format`（皆選填，除了 `command`） | 執行指令（可省略開頭的 `/`），回傳之後收到的所有訊息。有 `expect` 時，會等到符合的訊息（或逾時），再多收集 `settleMs`（預設 500）；逾時沒有符合時回傳 `isError`。沒有 `expect` 時收集 `settleMs`（預設 1500）。 |

## 訊息讀取

| 工具 | 參數 | 說明 |
|---|---|---|
| `read-chat` | `sinceId`、`limit`（預設 50）、`types`、`match`、`ignoreCase`、`includeJson`、`format`（皆選填） | 讀取訊息紀錄。有 `sinceId` 時，從最舊的開始回傳（可以往後翻頁）；沒有時回傳最新的幾筆。 |
| `wait-for-message` | `match`、`ignoreCase`、`sinceId`、`types`、`timeoutMs`（預設 10000，最多 120000）、`format` | 等待符合的訊息出現。沒有 `sinceId` 時，只算呼叫之後收到的訊息。逾時回傳 `isError`。 |

## 聊天按鈕

| 工具 | 參數 | 說明 |
|---|---|---|
| `click-chat` | `messageId`、`button`（按鈕文字的一部分，不分大小寫）、`index`（按鈕編號）、`shift`、`send`、`append`、`settleMs`（預設 1000）、`format` | 像玩家一樣點擊訊息裡的按鈕，回傳之後收到的訊息。不給 `button` 和 `index` 時只列出按鈕。`button` 符合多個按鈕時回傳錯誤並列出，請改用 `index`。 |

各種點擊動作的處理：

| 動作 | 處理 |
|---|---|
| `run_command` | 送出該指令。 |
| `custom`（1.21.6 以後） | 送出 `custom_click_action` 封包（id 與 payload），插件以 `PlayerCustomClickEvent` 接收。payload 照伺服器送來的 NBT 原樣送回，型別不變。Paper 的 `ClickEvent.callback` 也是這個動作（id `paper:click_callback`），點擊後會執行插件的回呼；預設只能用一次，再點不會有反應，和真人玩家一樣。 |
| `suggest_command` | 遊戲裡只會填進聊天欄。預設只回傳文字；`send: true` 時送出，`append` 會接在後面（例如補上參數）。 |
| Shift 點擊（`insertion`） | `shift: true`。和 `suggest_command` 一樣，預設只回傳文字，`send: true` 才送出。 |
| `open_url`、`copy_to_clipboard` | 只在玩家端作用，回傳網址或文字，不送出任何東西。 |
| 其他（`open_file`、`change_page`、`show_dialog`） | 不支援。 |

懸停內容會在按鈕列表中顯示：`show_text` 顯示文字（`format: "tagged"` 時帶顏色標記），`show_item` 顯示物品 id、數量與名稱，`show_entity` 顯示實體類型與名稱。

只能點紀錄裡還在的訊息（預設保留最近 500 筆）。1.21.6 以後的客戶端點到需要權限的指令時會先跳確認畫面，機器人會直接送出。

## 背包與 GUI

| 工具 | 參數 | 說明 |
|---|---|---|
| `list-inventory` | `format` | 列出背包物品：格位、物品 id、數量、顯示名稱（有自訂名稱時用自訂名稱）、lore。 |
| `get-window` | `format` | 查看目前開啟的容器或插件 GUI：標題、容器格數、物品。只列出容器的格子，不包含玩家背包。 |
| `click-window` | `slot`、`button`（`left`／`right`，預設 left）、`shift`、`waitMs`（預設 500）、`format` | 點擊目前視窗的格子，回傳點擊後的視窗內容與收到的訊息。 |
| `close-window` | — | 關閉目前的視窗。 |

## 連線

| 工具 | 參數 | 說明 |
|---|---|---|
| `reconnect` | — | 離開（如果在線上）後重新進入伺服器，並等待 spawn，最多 20 秒。也可以在 `disconnect` 之後用來重新上線。 |
| `disconnect` | — | 離開伺服器並停止自動重連，直到呼叫 `reconnect` 為止。機器人仍保留在 `bot-list` 裡；要刪除用 `bot-remove`。 |
