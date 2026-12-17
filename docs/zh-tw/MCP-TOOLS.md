# MCP 工具一覽

> 最後修改：2026-12-17 ｜ 基於 commit：`6ed55e6`

[English](../MCP-TOOLS.md) | 繁體中文

共 32 個工具：3 個管理機器人，其餘 29 個操作某一個機器人。AI 連線時會自動取得每個工具的描述與參數格式，以及整體的使用說明；本文件是給人看的整理。用戶端的連線設定見 [CLIENT-SETUP.md](CLIENT-SETUP.md)。

相關文件：[開發說明](PROJECT-DEV.md)。

## 典型流程

以「部署新版插件後，從玩家端確認指令行為」為例：

1. 用 ABMPT 部署插件並啟動伺服器。
2. `bot-create` 指定伺服器位址、遊戲埠和名稱，建立機器人並等它上線。
3. `run-command` 執行指令，並用 `expect` 等待預期的回應。
4. 要確認其他玩家看到的訊息時，再 `bot-create` 一個機器人，用它的 `read-chat` 搭配 `sinceId` 讀取。
5. 插件有 GUI 時，用 `get-window` 查看內容、`click-window` 點擊。選單是由物品、方塊或 NPC 打開的，就用 `use-item`、`interact-block`、`interact-entity`。
6. 要到別的位置操作時，先用 `run-command` 執行 `tp`（機器人不會走路，見下方「移動」）。
7. 測試玩家進出伺服器的處理時，用 `reconnect`。
8. 測完用 `bot-remove` 移除機器人。忘了移除的機器人閒置一段時間後也會自動回收。

## 共通規則

- **指定機器人**：操作類工具都有必填的 `bot` 參數，填機器人名稱（不分大小寫）。名稱不存在時，錯誤訊息會列出現有的機器人。
- **自動重連**：機器人斷線時會以指數退避自動重連（最長間隔 60 秒）。只有呼叫 `disconnect` 或 `bot-remove` 後才會停止。
- **閒置回收**：超過閒置時間（預設 30 分鐘，`deploy/config/config.conf` 的 `idle-timeout`）沒有任何工具指定它的機器人會被自動移除，訊息紀錄也一起刪除。`bot-list` 不算操作，不會延長時間；`bot-list`／`bot-status` 的 `removedIfIdleUntil` 是預計回收的時間（每分鐘檢查一次，實際可能晚最多 1 分鐘）。
- **共用**：所有 AI 共用同一組機器人，彼此看得到、也操作得到對方的機器人。請用能辨識的名稱，例如加上工作代號。服務只會擋掉自己內部重複的名稱；如果有服務以外的程式用同一個名稱連到同一台伺服器，兩邊會一直互相擠下線（「logged in from another location」）。
- **等待上線**：需要機器人在線的工具，會最多等 15 秒讓它上線，超過時間就回傳錯誤，並附上最後的錯誤原因。
- **錯誤**：失敗時回傳 `isError: true`，內容以 `Error:` 開頭。
- **正規表示式**：`match`／`expect` 使用 JavaScript 正規表示式，比對的是去掉顏色碼後的純文字。預設區分大小寫，可以用 `ignoreCase` 關閉。
- **沒指定帳號時用離線模式**：機器人不接受密碼；`bot-create` 指定 `account` 時，用帳號池裡的 Microsoft 帳號登入。
- **移動**：機器人不會走路或尋路，要換位置請用 `run-command` 執行 `tp <機器人> <x> <y> <z>`（機器人需要 tp 權限，例如先在控制台 `op` 它）。傳送後區塊和實體需要一點時間載入，剛傳送完就找不到方塊或實體時，稍等一下再試。保護插件可能擋下傳送（例如 Residence 領地的 `tp` 旗標），這時訊息紀錄會有插件的提示。
- **觸及距離**：右鍵、挖掘、放置、攻擊都照真人玩家的距離限制：方塊 4.5 格（創造模式 5 格）、實體 3 格（創造模式 5 格），從眼睛算到目標的碰撞箱。超過時工具會回傳錯誤和實際距離，不會送出封包。
- **顏色與格式**：會回傳訊息或文字的工具大多有選填的 `format` 參數，見下一節。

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
| `bot-create` | `host`、`username`、`port`（預設 25565）、`version`（預設自動偵測）、`account`、`timeoutMs`（預設 20000） | 建立機器人並連線，等到 spawn、附近區塊載入（最多再等 5 秒）才回傳。沒有 `account` 時以 `username` 用離線模式登入；有 `account`（`account-list` 裡的遊戲名稱或 UUID）時用該 Microsoft 帳號登入，可以進正版伺服器，機器人以帳號名稱命名，可以不填 `username`。名稱重複、超過數量上限（預設 10）、或逾時沒有上線時回傳錯誤；沒有上線的機器人會被直接移除，不會留在背景重試。 |
| `bot-list` | — | 列出所有機器人：伺服器、狀態、建立與最後操作時間、預計回收時間，以及數量上限與閒置時間設定。 |
| `bot-remove` | `bot` | 讓機器人離線並刪除它和它的訊息紀錄。 |
| `account-list` | — | 列出機器人可以用來登入的帳號池帳號：Java 角色的 `name` 和 `uuid`、`status`（`ok` 可用；`needs-login` 要等管理者重新登入後才能用）、`error`，以及 `usedBy`（正在用這個帳號的機器人）。不會顯示 token 或登入代碼。帳號由管理者在桌面 GUI 新增與登入（[ADMIN-SSH.md](ADMIN-SSH.md#帳號池)）。 |

## 狀態

除了 `bot-create`、`bot-list`、`bot-remove`、`account-list`，以下所有工具都有必填的 `bot` 參數，表格中不再列出。

| 工具 | 參數 | 說明 |
|---|---|---|
| `bot-status` | — | 伺服器、連線狀態、最後的錯誤與斷線原因（被踢時是 `kicked: 原因`）、`lastMessageId`、建立與最後操作時間；上線時還會回傳版本、座標與朝向（`yaw`／`pitch` 是 Minecraft 的角度，和 F3 一樣）、維度、遊戲模式、血量、飢餓值與飽和度、氧氣、經驗（等級、點數、進度）、世界時間（`timeOfDay`、天數、白天與否、月相、日夜循環）、天氣、重生點、手持格、開啟中的視窗、線上玩家。 |
| `get-hud` | `players`（預設 true）、`format` | 畫面上聊天以外的資訊：側邊欄計分板、boss bar、Tab 列表的 header／footer 與玩家，以及頭上分數。見下方「畫面資訊」。 |

被踢出伺服器時，原因也會以 `event` 類型記在訊息紀錄裡（`kicked: ...`，登入階段被踢會標示 `during login`）。

### 畫面資訊（`get-hud`）

- **側邊欄**：照遊戲客戶端的方式組出每一行：有個別顯示名稱（1.20.3 以後）就用它，否則是「隊伍前綴 + 名稱（隊伍顏色）+ 後綴」。依分數由高到低、同分依名稱排序，名稱以 `#` 開頭的不顯示，最多 15 行。右側數字照數字格式顯示：預設是紅色數字（Tab 列表的分數預設黃色、頭上分數預設沒有顏色），`blank` 不顯示，`fixed` 顯示指定文字。機器人所在隊伍有顏色、而且伺服器設定了該顏色專用的側邊欄時，會顯示那一個。
- **Boss bar**：標題、進度（0 到 1）、顏色、樣式（分段數），以及讓天空變暗、龍戰配樂、霧氣三個旗標。
- **Tab 列表**：header、footer，以及每位玩家的 Tab 名稱（伺服器有設定顯示名稱就用它，否則是隊伍前綴 + 名稱 + 後綴）、隊伍、延遲、遊戲模式和列表分數。
- **頭上分數**（below name）：目標名稱、標題與每位玩家的分數。
- 這些資料直接讀取伺服器送來的封包；mineflayer 內建的計分板會丟掉 1.20.3 以後每一行的顯示名稱與數字格式，看不到大部分插件畫出來的側邊欄。
- Folia 停用了計分板、隊伍與 boss bar 的原版指令和 Bukkit 計分板 API，所以在 Folia 上通常只看得到插件直接用封包送出的內容（例如 NPC 插件的隊伍前綴）。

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
| `click-window` | `slot`、`click`（預設 `left`）、`hotbar`、`dragSlots`、`force`、`waitMs`（預設 500）、`format`；舊的 `button`（`left`／`right`／`middle`）+ `shift` 仍可使用 | 像玩家一樣點擊目前視窗的格子，回傳點擊後的視窗內容與收到的訊息。見下方「點擊方式」。 |
| `close-window` | — | 關閉目前的視窗。 |

### 點擊方式（`click-window`）

| `click` | 玩家的操作 | 插件收到的 `ClickType` |
|---|---|---|
| `left`、`right` | 左鍵／右鍵 | `LEFT`、`RIGHT` |
| `shift-left`、`shift-right` | Shift + 點擊 | `SHIFT_LEFT`、`SHIFT_RIGHT` |
| `middle` | 中鍵 | `MIDDLE` |
| `number` + `hotbar`（1–9） | 游標停在格子上按數字鍵（和該快捷欄格交換） | `NUMBER_KEY`（`getHotbarButton()` 是 `hotbar` − 1） |
| `offhand` | 游標停在格子上按 F（和副手交換） | `SWAP_OFFHAND` |
| `drop`、`drop-stack` | 游標停在格子上按 Q／Ctrl+Q | `DROP`、`CONTROL_DROP` |
| `double` | 雙擊 | 照原版客戶端先送一或兩次 `LEFT`，再送 `DOUBLE_CLICK` |
| `drag` + `dragSlots`、`button`（`left`／`right`／`middle`） | 拿著游標上的物品拖過多個格子 | `InventoryDragEvent`（`EVEN`／`SINGLE`） |

- `slot: -999` 搭配 `left` 或 `right` 是點視窗外，會丟出游標上的物品。
- **中鍵只有創造模式能用。** 原版客戶端只在創造模式送出中鍵點擊（包括中鍵拖曳），生存模式按中鍵什麼都不會送，所以真人玩家觸發不了 `MIDDLE`。工具在其他遊戲模式會拒絕這類點擊；`force: true` 會照樣送出，伺服器不檢查遊戲模式、會觸發 `MIDDLE`，可以用來測插件有沒有自己擋掉。
- `drag` 要先讓游標上有物品（例如先對一疊物品 `left`）。
- `offhand`、`double`、`drag`、`number`、`drop`、`drop-stack`、`middle` 照原版客戶端的方式送出，伺服器之後會送回完整的視窗內容，所以工具回報的視窗與背包和伺服器一致。

## 物品與視角

| 工具 | 參數 | 說明 |
|---|---|---|
| `hold-item` | `hotbar`（0–8）或 `item`（物品 id 或自訂名稱的一部分）、`to`（`hand`、`off-hand`、`head`、`torso`、`legs`、`feet`，預設 hand） | 切換快捷欄，或把背包裡的物品拿到手上／副手／裝備欄。回傳主手與副手的物品。 |
| `use-item` | `hand`（`main`／`off`）、`holdMs`、`sneak`、`settleMs`（預設 1000）、`format` | 手持物品對空氣按右鍵，例如大廳的選單指南針、魔杖。`holdMs` 會按住一段時間再放開（吃東西、拉弓）。回傳打開的視窗與收到的訊息。 |
| `toss-item` | `slot` 或 `item`、`count`（預設整疊）、`settleMs`、`format` | 像按 Q 一樣把物品丟出去，剩下的留在原格。有視窗開著時要先關閉。 |
| `look` | `yaw`／`pitch`（Minecraft 角度：yaw 0 朝南、90 朝西，pitch -90 朝上），或 `x`／`y`／`z` | 轉頭。回傳新的角度。 |
| `set-settings` | `locale`（例如 `zh_tw`）、`viewDistance`（2–32）、`chat`（`enabled`／`commandsOnly`／`disabled`）、`colors`、`mainHand` | 修改伺服器看到的用戶端設定，例如測試依玩家語言翻譯的插件訊息。只改有給的項目；重新連線後恢復預設。 |

## 方塊

| 工具 | 參數 | 說明 |
|---|---|---|
| `block-info` | `x`、`y`、`z` | 方塊 id、方塊狀態屬性、告示牌文字（逐行）、與眼睛的距離、看不看得到、挖掘需要的時間。只能查機器人附近已載入的區塊。 |
| `find-blocks` | `blocks`（方塊 id 陣列，`*` 為萬用字元，例如 `*_sign`）、`maxDistance`（預設 16，最多 64）、`count`（預設 10） | 找出附近最近的方塊與座標，告示牌會附上文字。 |
| `interact-block` | `x`、`y`、`z`、`face`（預設朝向機器人的那一面）、`sneak`、`settleMs`、`format` | 對方塊按右鍵：開箱子或插件 GUI、按按鈕、拉拉桿、點商店告示牌等。回傳方塊之後的狀態、打開的視窗或告示牌編輯器，以及收到的訊息。 |
| `dig-block` | `x`、`y`、`z`、`settleMs`、`format` | 像玩家一樣挖掉方塊（需要正常的挖掘時間，創造模式是瞬間）。結果依伺服器送回的方塊更新判斷，所以被保護插件或出生點保護擋下時會回報「Not broken」，並附上插件的提示訊息。 |
| `place-block` | `x`、`y`、`z`、`item`、`against`（貼著哪一側的方塊放，預設先找下方）、`settleMs`、`format` | 放置手上的方塊（有 `item` 時先拿到手上）。被拒絕時回報「Not placed」。 |
| `place-entity` | `x`、`y`、`z`、`face`（預設 up）、`item`、`settleMs`、`format` | 對方塊使用會生成實體的物品：船、礦車、盔甲座、生怪蛋、終界水晶、物品展示框等。回傳出現的實體。 |
| `edit-sign` | `lines`（最多 4 行，每行最多 45 字）、`x`／`y`／`z`、`back`、`settleMs`、`format` | 像玩家一樣寫告示牌。有座標時會先右鍵打開編輯器（剛放下告示牌、編輯器已經開著時會略過）；伺服器只在編輯器開著時接受文字。不給座標時，回覆伺服器最後打開的編輯器，例如插件用告示牌當輸入框。 |

## 實體與交易

| 工具 | 參數 | 說明 |
|---|---|---|
| `list-entities` | `name`、`type`、`maxDistance`（預設 16，最多 64）、`limit`（預設 20）、`format` | 列出附近的實體，由近到遠：id、類型、玩家名稱、自訂名稱、名牌（`nameTag`，隊伍前綴 + 名稱 + 後綴）、Tab 名稱、掉落物內容、座標、距離、血量。 |
| `interact-entity` | `id`、`name`、`type`、`maxDistance`、`action`（`use` 右鍵／`attack` 攻擊，預設 use）、`settleMs`、`format` | 對最近的符合實體按右鍵或攻擊：NPC（例如 FancyNpcs）、村民、盔甲座、生物、玩家。回傳打開的視窗與收到的訊息。 |
| `trade` | `id`／`name`／`type`、`maxDistance`、`tradeIndex`、`times`（預設 1）、`keepOpen`、`format` | 和商人交易。沒指定實體時，使用已經開著的交易視窗（例如插件商店），否則找最近的村民或流浪商人。沒有 `tradeIndex` 時列出所有報價；有的話照玩家的方式選擇報價、取出結果，重複 `times` 次，回傳背包的變化。背包要有足夠的材料。 |
| `fish` | `x`／`y`／`z`（拋竿的目標，例如水面）、`timeoutMs`（預設 45000）、`format` | 拋竿並等待上鉤（沒拿釣竿時會先從背包拿）。回傳背包的變化；漁獲落在撿取範圍外時，會列出地上的掉落物，用 `tp` 移過去就能撿起來。 |

`name` 會比對玩家名稱、自訂名稱、名牌與 Tab 名稱。NPC 插件通常給假玩家一個隨機名稱，再用隊伍前綴或 Tab 名稱顯示真正的名字，所以用 NPC 的名字搜尋即可找到。

## 連線

| 工具 | 參數 | 說明 |
|---|---|---|
| `reconnect` | — | 離開（如果在線上）後重新進入伺服器，並等待 spawn（最多 20 秒）與附近區塊載入。也可以在 `disconnect` 之後用來重新上線。 |
| `disconnect` | — | 離開伺服器並停止自動重連，直到呼叫 `reconnect` 為止。機器人仍保留在 `bot-list` 裡；要刪除用 `bot-remove`。 |
