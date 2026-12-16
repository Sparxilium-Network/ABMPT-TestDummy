# 管理 SSH 通道實測

2026-12-17，ssh2 `341e034e`，本機 Node 26.12.1（OpenSSL 3.5.9），用戶端是 Git for Windows 附的 OpenSSH 10.6p1（Windows 內建的 OpenSSH 9.5 不支援 ML-KEM，不能用）。

## OpenSSH 實測（本機服務）

| 情境 | 結果 |
|---|---|
| 管理金鑰（Ed25519）連子系統，`initialize`、`tools/list`、`bot-list` | 正常，工具只有 bot-list／bot-log／bot-remove |
| 協商結果 | kex `mlkem768x25519-sha256`、主機金鑰 `ssh-ed25519`、chacha20-poly1305；指定 aes256-gcm 也可以 |
| 只允許 curve25519 或 sntrup761 | 協商失敗（伺服器只提供 mlkem768x25519-sha256 與 kex-strict） |
| 只允許 aes128-ctr | 協商失敗 |
| 不在清單的 Ed25519、RSA 金鑰 | Permission denied；log 記下被拒金鑰的指紋，和 `ssh-keygen -lf` 相同 |
| ECDSA P-384（前面有 `from=` 選項） | 可以登入（選項不套用） |
| exec、shell（pty）、`-W`、`-L` 轉送、sftp 子系統 | 全部被拒 |
| 主機金鑰指紋 | log 顯示的和 `ssh-keygen -lf` 相同 |
| 實際 bot（Paper 26.3 實例，tick-end patch）：`bot-log`、`bot-list`、`bot-remove` | 正常；管理通道呼叫後 `lastUsed` 沒變 |

## 單元測試

`src/test/admin-ssh.test.ts`：admin_keys 解析（只收 Ed25519、P-384、P-521，忽略選項）、指紋、主機金鑰檢查、設定（參數與環境變數），以及用 ssh2 用戶端實際連線：管理金鑰可以 `initialize`、未知金鑰被拒、只給 curve25519 時握手失敗、沒有管理金鑰時不監聽。

## Docker

- 映像檔建置（`npm ci --ignore-scripts` 從 codeload 安裝 ssh2）成功；容器內 log 顯示 `Admin SSH listening`，OpenSSH 連線協商到 mlkem768x25519-sha256，未知金鑰被拒。
- `docker compose config` 合併 `docker-compose.ssh.yml` 後：環境變數、`/ssh` 唯讀掛載、3401 埠都正確。
- Windows `ssh-keygen`（OpenSSH 9.5）以 `-N '""'` 在 PowerShell 5.1 產生的主機金鑰沒有密碼，服務可以讀取。

## 未驗證

- `setup.sh` 的 GUI 步驟只做了語法檢查與金鑰函式的單獨測試，沒有在 Linux 主機上完整跑一次。
- `setup.ps1` 只做了 PowerShell 5.1／7 的語法解析與金鑰函式測試。
- 實際的 ABMPT-GUI 還沒有接上。
