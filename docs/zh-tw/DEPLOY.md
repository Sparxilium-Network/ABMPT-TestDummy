# 部署與維運

> 最後修改：2026-12-17 ｜ 基於 commit：`3c5feec`

[English](../DEPLOY.md) | 繁體中文

相關文件：[設定 AI 用戶端](CLIENT-SETUP.md)、[MCP 工具一覽](MCP-TOOLS.md)、[桌面 GUI 用的管理通道](ADMIN-SSH.md)、[開發說明](PROJECT-DEV.md)。

ABMPT-TestDummy 以 Docker Compose 部署成區網內常駐的中央服務。所有部署用的檔案都在 `deploy/` 目錄。

> [!WARNING]
> 服務目前是**純 HTTP**，token 以明文在網路上傳送；**所有 AI 共用一個 token**，彼此看得到、也能操作對方的機器人；**不限制機器人可以連線的主機**，拿到 token 的人可以讓服務以離線模式連到任何 Minecraft 伺服器。請只在受信任的開發用區網中使用，不要把埠開放到網際網路。Docker 發布的埠會繞過 ufw／firewalld。桌面 GUI 用的管理通道（可選）是以管理金鑰驗證的加密 SSH（[ADMIN-SSH.md](ADMIN-SSH.md)）。

## 目錄結構

| 路徑（`deploy/` 下） | 版本控制 | 內容 |
|---|---|---|
| `docker-compose.yml` | 是 | 服務定義：埠、掛載、記憶體上限、重啟策略 |
| `docker-compose.ssh.yml` | 是 | 允許桌面 GUI 連線時，由 setup 透過 `.env` 的 `COMPOSE_FILE` 加上：發布 SSH 埠並掛載 `ssh/` |
| `setup.sh` | 是 | Linux／macOS 的安裝與升級腳本（需要 sudo） |
| `setup.ps1` | 是 | Windows 的安裝與升級腳本 |
| `config/config.conf.example` | 是 | 設定範例 |
| `config/config.conf` | 否 | 實際設定，由 setup 從範例建立 |
| `secrets/token` | 否 | AI 連線用的 token，由 setup 產生 |
| `.env` | 否 | 綁定位址 `TESTDUMMY_BIND_IP`、埠號 `TESTDUMMY_PORT`、SSH 埠號 `TESTDUMMY_SSH_PORT` 與 `COMPOSE_FILE`，由 setup 寫入，docker compose 自動讀取 |
| `ssh/host_ed25519`、`ssh/admin_keys` | 否 | 桌面 GUI 的 SSH 通道用的主機金鑰與管理金鑰，只在開啟這個通道時由 setup 寫入 |

容器內的對應：`config/config.conf` 以唯讀掛在 `/config/config.conf`，`secrets/` 以唯讀掛在 `/run/secrets/`（開啟 GUI 通道時，`ssh/` 以唯讀掛在 `/ssh/`）。帳號池的 token 存在具名 Docker volume `accounts`（`/data/accounts`），是只有 uid 10001 能讀的明文 JSON；帳號只能透過桌面 GUI 新增（[ADMIN-SSH.md](ADMIN-SSH.md#帳號池)），`docker compose down -v` 會一併刪除。token 不經過環境變數，所以 `docker inspect` 看不到它。容器以專用的 uid 10001 執行。

## 安裝

需要 Docker（含 Compose v2）。在要常駐服務的主機上：

```sh
git clone <repo> ABMPT-TestDummy
cd ABMPT-TestDummy/deploy
sudo ./setup.sh               # Windows：.\setup.ps1
```

腳本會：

1. 建立 `config/config.conf`（從範例複製；已存在就沿用），舊格式會升級到目前的 `config.version`。
2. 產生 `secrets/token`（隨機 32 位元組，hex）。
3. 詢問綁定位址（預設 `0.0.0.0`，即所有介面；也可以選這台主機的某個 IP，或 `127.0.0.1` 只給本機用）與埠號（預設 `3400`），寫進 `.env`。埠號已被其他容器或程式占用時會要求換一個。
4. 詢問要維持純預設，還是啟用哪些修正上游問題的 patch（見下方的 `patches`），寫進 `config.conf`。新安裝時預設建議啟用。
5. 詢問是否允許桌面 GUI 透過 SSH 連線（預設否）。允許時會詢問 SSH 埠號（預設 `3401`）和要允許哪些管理金鑰：setup 會把這台主機各使用者 `authorized_keys`（Windows：目前使用者的 `.ssh\*.pub`）裡的金鑰列成一份編號清單，一次勾選（已允許的金鑰預設勾選；終端機有 gum 時用空白鍵切換），之後還可以再貼上其他公鑰；接著建立主機金鑰。需要 `ssh-keygen`。見 [ADMIN-SSH.md](ADMIN-SSH.md)。
6. Linux／macOS：把 `secrets/` 和 `ssh/` 的擁有者設成 uid 10001，token 與金鑰檔權限設成 400。
7. 確認埠號沒有被占用，再執行 `docker compose up -d --build --force-recreate`，等到 `/health` 回應為止。
8. 顯示埠號、綁定位址與 MCP 網址；開啟 GUI 通道時也顯示 SSH 位址與主機金鑰指紋（`upgrade` 也會顯示）。
9. 顯示 token（**只顯示這一次**）和用戶端設定範例。

`setup.sh` 在終端機中用 [gum](https://github.com/charmbracelet/gum) 顯示選單（方向鍵移動、Enter 確認、Ctrl+C 取消），做法與 ABMPT 相同。沒有 gum 時會先安裝（只限 Linux）：系統套件庫有就用 apt 安裝；沒有時詢問要加入 Charm 的 APT 套件庫（repo.charm.sh，有簽章），或從 GitHub 下載固定版本並比對 SHA-256。設定環境變數 `TESTDUMMY_SETUP_PLAIN=1`、gum 無法安裝，或不在終端機中執行時，改用純文字輸入。`setup.ps1` 一律用文字輸入。

之後要查看 token：`sudo cat deploy/secrets/token`（Windows：`Get-Content deploy\secrets\token`）。

可以重複執行。已經安裝過時，腳本會先問：

| 選項 | 動作 |
|---|---|
| 1) 升級（預設） | 保留所有設定與 token，修正權限，重新建置並重啟服務 |
| 2) 設定 | 重新詢問所有問題：是否重新產生 token（所有 AI 用戶端都要改用新的 token）、位址與埠號、patch、桌面 GUI |

## 設定

`deploy/config/config.conf`：

| 設定 | 預設值 | 說明 |
|---|---|---|
| `config.version` | `2` | 檔案格式版本，由 setup 管理，不要手動修改 |
| `idle-timeout` | `30` | 機器人超過幾分鐘沒有被任何工具操作，就自動離線並刪除；`0` 為不回收 |
| `max-bots` | `10` | 同時存在的機器人上限（1–100） |
| `max-messages` | `500` | 每個機器人保留的訊息筆數 |
| `reconnect-delay` | `3000` | 斷線後第一次重連的等待時間（毫秒），之後以指數退避增加，最長 60 秒 |
| `log-level` | `info` | `debug`／`info`／`warn`／`error` |
| `patches` | 空白 | 修正上游問題的 patch，以逗號分隔；空白或 `none` 表示不套用（純預設）。見下表 |

patch（`patches`）：

| patch | 作用 |
|---|---|
| `tick-end` | 像 1.21.2 以後的原版客戶端一樣，每個 client tick 結束時送出 `tick_end`（[mineflayer#4137](https://github.com/PrismarineJS/mineflayer/pull/4137)，已合併但還沒發佈）。沒有它的話，26.3 以上的伺服器會在 bot 進入約 1.5 秒後把它踢掉（`Invalid move player packet received`）。對舊版伺服器沒有影響 |

patch 只對製作它的 mineflayer 版本生效。版本不同時服務會略過它並在 log 警告，因為新版可能已經包含這個修正。服務啟動時 log 會列出啟用了哪些 patch。

設定名稱打錯時，服務會拒絕啟動並在 log 中指出是哪一行，避免錯誤的設定被默默忽略；setup 會偵測到容器一直重啟，並顯示 log。

改完後在 `deploy/` 執行 `docker compose up -d --force-recreate` 套用。

要更改綁定位址或埠號，重新執行 setup 並選「設定」。容器內固定監聽 3400，`.env` 只改主機端發布的位址與埠號。改了之後，所有 AI 用戶端的網址都要跟著改。

## 升級

```sh
git pull
cd deploy
sudo ./setup.sh upgrade       # Windows：.\setup.ps1 upgrade
```

`upgrade` 不會問任何問題：保留設定、綁定位址、埠號與 token，升級設定檔格式，重新建置並重啟服務。服務重啟時，所有機器人都會離線並被清除。

## 維運

在 `deploy/` 目錄執行：

```sh
docker compose logs -f        # 查看 log
docker compose ps             # 狀態（含健康檢查）
docker compose down           # 停止（所有機器人會離線）
```

| 路徑 | 說明 |
|---|---|
| `POST /mcp` | MCP Streamable HTTP（無 session），需要 `Authorization: Bearer <token>` |
| `GET /health` | 健康檢查，不需要 token，只回傳 `{"ok":true}` |
| SSH 埠（可選） | 桌面 GUI 用的管理通道：SSH 子系統 `testdummy-admin` 上的 MCP，只接受管理金鑰（[ADMIN-SSH.md](ADMIN-SSH.md)） |

Minecraft 伺服器和服務跑在同一台主機上時，`bot-create` 的 `host` 要用 `host.docker.internal`，不能用 `localhost`（`docker-compose.yml` 已經設定好，Linux 也能用）。

## 測試伺服器需求

- `server.properties` 設定 `online-mode=false`，機器人才能以離線模式登入。
- 伺服器版本比 mineflayer 支援的版本新時，需要安裝 ViaVersion 與 ViaBackwards。
- Paper 預設同一個 IP 每 4 秒只接受一次連線（`bukkit.yml` 的 `settings.connection-throttle`）。所有機器人都從服務這台主機連線，所以同時建立多個機器人時，有些會先被拒絕，之後會自動退避重試。想讓它們立刻全部連上，可以在測試伺服器把這個值設為 `-1`。
- 同名的離線帳號連到同一台伺服器會互相擠下線。服務只會擋掉自己內部重複的名稱，請確認沒有其他程式用相同的名稱連線。
