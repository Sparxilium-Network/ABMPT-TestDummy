# 機器人行為實測

2026-11-27。這裡記錄機器人本身（訊息、GUI、事件）在實際伺服器上的行為；服務層的測試見 `central-service.md`。

## 測試環境規則

- 使用者指示：不要用 `essentialslite` 實例測試本專案，改用 ABMPT 上的專用測試實例（`online-mode=false`，裝 ViaVersion／ViaBackwards），用完要停止實例。測試插件從 Modrinth 下載 release 版並比對 sha512，或用 `reference-only/` 裡使用者提供的插件。
- HUD（計分板、boss bar）要用 Paper 實例測試，Folia 停用了這些功能。
- 權限：不給機器人 op。需要權限時用 LuckPerms 只給必要的 node，而且要在機器人第一次上線後才設定（之前 LuckPerms 沒有該玩家的資料）。

## 訊息

- 版本自動偵測選到 26.1，透過 ViaBackwards 連進 26.2 伺服器，不需要指定版本。
- Brigadier 未知指令錯誤、插件訊息（含中文）、join/left 廣播記錄為 `system`。
- console 的 `/msg`、`/say` 記錄為 `chat`（1.19+ 走 chat type），sender 為空。
- title、subtitle 轉成純文字；action bar 收得到；`tellraw` 的 `click_event`／`hover_event` 保留在 json 裡。
- `list-inventory`／`get-window`：component 格式的自訂名稱與 lore（含中文、legacy `&` 色碼）正確轉成純文字。

## GUI

- zMenu（console `zm open basic_inventory <player>`）：`get-window` 讀到 generic_9x2、標題、物品名稱與 lore；`click-window` 觸發 consoleCommands；插件取消點擊時物品不會進背包；`close-window` 後 `get-window` 回傳沒有視窗。
- BetterGUI：選單名稱要帶 `.yml`（`openmenu main.yml`），權限是 `bettergui.<檔名>.yml`；沒權限時只收到 `[BetterGUI] You don't have permission to do this`。
- BetterGUI 二級選單：主選單 → slot 11 進子選單（視窗 id 換新、訊息依序 MAIN closed、SUB opened）→ slot 18 返回 → 再進子選單 → slot 26 關閉，全部正確，物品沒有進背包。
- `click-window` 在視窗切換後回傳新視窗的內容，可以直接用來確認跳轉結果。
- 機器人還沒 spawn 時伺服器找不到該玩家；`bot-create` 已等到 spawn 才回傳。

## 事件

- 死亡：console `kill` → `system`「was killed」與 `event` died。
- 被踢：`event`「kicked: <原因>」、`disconnected`，退避約 3–4 秒後自動重連並 spawn。
- `reconnect`：舊連線結束後重新 spawn，事件依序記錄。

## 實測發現並已修正的問題

- 固定 3 秒重連間隔小於 Paper 的連線節流（同 IP 4 秒），導致永遠被拒 → 改為指數退避加隨機延遲。
- mineflayer 不處理 `action_bar` 封包，`title` 事件會把 NBT component 弄壞 → 直接監聽原始封包。
- prismarine-chat 的 `_sanitizeJson` 會丟掉 `click_event` → json 改取自原始 `system_chat` 封包。
- 連線中途呼叫 `disconnect` 時 `bot.quit` 還不存在 → fallback 到 `bot._client.end`。

## 互動工具（2026-12-09，Folia 26.2 + Via，bot 以 26.1 連線，FancyNpcs、Residence）

- `bot-status`：經驗、氧氣、時間、天氣、重生點與 F3 角度正確（`look` yaw 90／pitch 30 後讀回相同值）。
- `hold-item`、`toss-item`（指定數量時剩下的留在原格）、`set-settings` 正常。
- `place-block`／`dig-block`：op 可以放置、挖掘；沒有 op 的機器人在出生點保護內挖掘回報「Not broken」並帶出 action bar 提示，放置回報「Not placed」。修正前 `dig-block` 會誤報成功。
- `edit-sign`：放下告示牌後直接寫入；右鍵已放的告示牌會打開編輯器，不帶座標的 `edit-sign` 可回覆。
- `interact-entity`：FancyNpcs NPC 用名字（隊伍前綴）找到，右鍵、攻擊都觸發 `message` 動作，各一次；盔甲座右鍵正常。
- `place-entity`：盔甲座。
- `trade`：列出報價；兩種報價（單一材料、兩種材料）各交易多次，背包變化正確。
- `fish`：釣到後漁獲常落在撿取範圍外，會回報地上的掉落物。
- 機器人剛傳送時，區塊與實體還沒載入，需要等一下（`bot-create`、`reconnect` 會等附近區塊載入）。

## 互動工具（2026-12-09，Paper 26.2 + Via，Residence、NextEco、VaultUnlocked）

- `get-hud`：原版指令建立的側邊欄（標題粗體金色、個別顯示名稱、`fixed` 數字格式、`#` 開頭的項目不顯示、隊伍前綴與顏色）、boss bar（進度、顏色、`notched_10`）、Tab 名稱與列表分數、頭上分數都和設定一致；重新連線後伺服器會重送，狀態一樣。修正：預設數字顏色依位置不同（側邊欄紅、Tab 黃、頭上分數無色）。
- Residence（NextEco 經由 VaultUnlocked 扣款建立領地）：非成員挖掘回報「Not broken」、放置回報「Not placed」、開箱子沒有視窗，都帶出插件的 action bar 訊息；擁有者開箱子有視窗。領地預設擋下非成員傳送進入（`You don't have teleport access.`）。
- `use-item` 按住 2 秒吃麵包：飢餓值 0 → 5。
- 修正：`interact-block` 對空氣方塊直接回傳錯誤，不送出封包。

## GUI 點擊方式（2026-12-13，Folia 26.2 + Via，bot 以 26.1 連線，BetterGUI 10.7、ClickProbe 記錄伺服器端事件）

- 使用者以真人客戶端在生存模式對 BetterGUI 測試選單按中鍵：沒有任何反應，與反組譯客戶端的結論一致。
- bot 在生存模式 `force: true` 送中鍵：伺服器觸發 `MIDDLE`、BetterGUI 執行 MIDDLE 動作，證實伺服器不檢查遊戲模式。不加 `force` 時工具回錯誤。
- BetterGUI 選單（點擊都被取消）：LEFT、RIGHT、SHIFT_LEFT、SHIFT_RIGHT、MIDDLE、SWAP_OFFHAND、DROP、CONTROL_DROP 都觸發對應動作。`NUMBER_KEY`（hotbar=2）與 `DOUBLE_CLICK` 在伺服器端有觸發（ClickProbe 記錄），但 BetterGUI 10.7（`use-modern-click-type: false`）沒有執行 `NUMBER_KEY`、`NUMBER_KEY_0`–`9` 或 `DOUBLE_CLICK` 的動作，也沒有走 DEFAULT，屬 BetterGUI 自身行為。
- 普通箱子（不取消）：左鍵拿起 16 個泥土 → 左鍵拖過 4 格各 4 個（`InventoryDragEvent` EVEN）→ 數字鍵 3 換到快捷欄（HOTBAR_SWAP）→ Q 丟 1 個（DROP_ONE_SLOT）→ F 換到副手 → 雙擊收集（COLLECT_TO_CURSOR）→ 點視窗外丟出（DROP_ALL_CURSOR）。每一步視窗與背包內容都和伺服器一致。
- 修正：mineflayer 不處理 `set_cursor_item`，插件取消拿取後 bot 的游標仍留著物品，雙擊因此少送一次左鍵。`bot-manager.ts` 改為自己套用這個封包。
- 出生點保護內非 op 的 bot 打不開箱子，測試箱子要放在保護範圍外。

## 未驗證

- 死亡後單獨的 `respawned` 事件（測試時死亡後 70 ms 就被踢）。
- 需要先取得物品的 GUI 操作（例如商店購買後物品進背包）。
- `get-hud` 的 Tab header／footer（原版沒有指令可設定，目前只有單元測試）。
- `use-item` 打開選單；`sneak`；插件商店的交易視窗。
- NBT byte 欄位（例如 `bold`）在 json 裡是 `1`，不是 `true`；目前沒有轉換。
- `npm audit`：yggdrasil 底下的 `uuid` 有 moderate 弱點（GHSA-w5hq-g745-h8pq），只在 Microsoft/Mojang 驗證時用到，離線模式不受影響，暫不處理。

## 26.3 伺服器（2026-12-13，Paper 26.3-277 + ViaVersion／ViaBackwards 5.13.0，bot 以 26.1 連線）

- 登入與生成都成功，但每次生成後大約 1–2 秒就被伺服器以 `multiplayer.disconnect.invalid_player_movement`（Invalid move player packet received）踢出，前後有 `moved too quickly` 警告。
- 被踢的是 bot 原地不動時約每秒送一次的位置封包；生成時的 `position_look` 和第一包 `position` 都有被接受。封包座標正常，沒有 NaN 或超出範圍的值；把 `onGround` 強制改成 false 也一樣被踢。
- 使用者判斷是 mineflayer 的已知問題（有相關討論），所以沒有再往下查。結論：目前 bot 無法停留在 26.3 伺服器，要等 mineflayer 或 Via 上游修正。
- 測試實例 `testdummy-263` 已停止。
- 原因（mineflayer#4189）：26.3 起伺服器每個 client tick 只接受一個位置封包，收到 `client_tick_end` 才重置；mineflayer 4.39.0 不送 `tick_end`。上游 master 已修（#4137），npm 還沒發佈。
- 加上 `tick-end` patch 後實測（經 BotRegistry 整個流程）：26.3 上 bot 停留 12 秒以上沒被踢、可走路、跳躍、送指令；不開 patch 約 1.3 秒被踢。26.2（bettergui-vl）開 patch 也正常。Docker 建置與 image 內載入 patch 也確認過。

## 動物互動與拉桿、按鈕（2026-12-16，bettergui-vl：Folia 26.2 + Via，bot 以 26.1 連線，生存模式）

以 `hold-item` 拿物品，再 `interact-entity`（右鍵）或 `interact-block`；伺服器端以 `execute if entity ... nbt=` 確認。

- 餵食：小麥餵牛、胡蘿蔔餵豬，各扣 1 個；豬的 `InLove` 非 0。
- 剪羊毛：羊 `Sheared:1b`，bot 2 格內自動撿起 2 個白色羊毛（地上不會留下掉落物）。
- 擠奶：空桶變成牛奶桶。
- 蘑菇湯：碗變成蘑菇湯。
- 拉桿：右鍵兩次，`powered` true → false。
- 石按鈕：右鍵後 `powered=true`，約 1 秒後自動回到 false。
- `interact-entity` 的回傳結果看不出物品變化，要另外 `list-inventory`。
