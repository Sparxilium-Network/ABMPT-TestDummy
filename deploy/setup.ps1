# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMPT-TestDummy 中央服務的安裝與升級（Windows；Linux/macOS 用 setup.sh）。會處理：
#   config/config.conf   不存在時從 config.conf.example 建立；舊格式升級到目前的 config.version
#   secrets/token        AI 連線用的 token；不存在時產生（只顯示這一次）
#   啟動服務並等待 /health
#
# 用法（在 deploy 目錄）：.\setup.ps1
#                        .\setup.ps1 upgrade   （git pull 之後，不問任何問題）
# 可以重複執行：已存在的設定與 token 預設保留。本腳本不會執行 git pull，也不會修改 AI 用戶端設定。
# 相容 Windows PowerShell 5.1；本檔需存成含 BOM 的 UTF-8。

[CmdletBinding()]
param(
    [ValidateSet('', 'upgrade')]
    [string]$Command = ''
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

# ValidateSet 會一直綁在參數變數上，所以另外用 $Mode 記錄模式
$Mode = $Command
$Service = 'testdummy'
$Config = 'config/config.conf'
$ConfigExample = 'config/config.conf.example'
# 本腳本寫出的 config.conf 格式版本；與 src/config.ts 的 CONFIG_VERSION 相同
$ConfigVersion = 1
$Token = 'secrets/token'
$Utf8NoBom = New-Object System.Text.UTF8Encoding $false

function Write-Bold([string]$Text) { Write-Host ''; Write-Host $Text -ForegroundColor White }
function Write-Ok([string]$Text) { Write-Host '  OK  ' -ForegroundColor Green -NoNewline; Write-Host $Text }
function Write-Warn([string]$Text) { Write-Host '  !!  ' -ForegroundColor Yellow -NoNewline; Write-Host $Text }
function Stop-Setup([string]$Text) { Write-Host '  ERROR  ' -ForegroundColor Red -NoNewline; Write-Host $Text; exit 1 }

function Test-Yes([string]$Question, [string]$Default) {
    $hint = if ($Default -eq 'Y') { '[Y/n]' } else { '[y/N]' }
    $answer = Read-Host "  $Question $hint"
    if (-not $answer) { $answer = $Default }
    return $answer -match '^[Yy]'
}

# 執行 docker 並丟棄輸出。5.1 在 ErrorActionPreference=Stop 時會把原生程式的 stderr 當成例外，所以暫時放寬
function Invoke-Quiet([string[]]$Arguments) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { & docker @Arguments *> $null } catch { }
    $ErrorActionPreference = $saved
    return $LASTEXITCODE -eq 0
}

function Test-Health {
    # 不放雙引號：Windows PowerShell 5.1 傳給原生程式時會吃掉雙引號
    return Invoke-Quiet @('compose', 'exec', '-T', $Service, 'node', '-e', 'fetch(`http://127.0.0.1:3308/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))')
}

# 容器狀態：running、restarting、exited 等
function Get-ServiceState {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try { $state = & docker compose ps -a --format '{{.State}}' $Service 2> $null } catch { $state = '' }
    $ErrorActionPreference = $saved
    return "$state".Trim()
}

# 換行一律寫成 LF、不含 BOM，容器裡才讀得正確
function Write-Lf([string]$Path, [string[]]$Lines) {
    [System.IO.File]::WriteAllText((Join-Path $PSScriptRoot $Path), (($Lines -join "`n") + "`n"), $Utf8NoBom)
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Stop-Setup '找不到 docker' }
if (-not (Invoke-Quiet @('info'))) { Stop-Setup 'Docker daemon 沒有在執行' }
if (-not (Invoke-Quiet @('compose', 'version'))) { Stop-Setup '需要 Docker Compose v2（docker compose）' }
if (-not (Test-Path -LiteralPath $ConfigExample -PathType Leaf)) { Stop-Setup "找不到 $ConfigExample。請在專案的 deploy 目錄執行本腳本。" }
New-Item -ItemType Directory -Force secrets | Out-Null

# ---- config.conf：建立，或升級到 ConfigVersion -----------------------------------
# 設定檔還不存在時就執行 docker compose up，Docker 會在掛載位置建立一個空目錄；空的才自動移除。
if (Test-Path -LiteralPath $Config -PathType Container) {
    if (Get-ChildItem -LiteralPath $Config -Force) { Stop-Setup "$Config 是一個目錄，而且裡面有檔案。請移走後刪除該目錄，再重新執行。" }
    Remove-Item -LiteralPath $Config
    Write-Warn "已移除 $Config：它是 docker compose 建立的目錄，不是檔案"
}
if (-not (Test-Path -LiteralPath $Config)) {
    Write-Lf $Config (Get-Content -LiteralPath $ConfigExample -Encoding UTF8)
    Write-Ok "從 $ConfigExample 建立 $Config"
}
$lines = @(Get-Content -LiteralPath $Config -Encoding UTF8)
$versionLine = $lines | Where-Object { $_ -match '^config\.version=' } | Select-Object -First 1
if (-not $versionLine) {
    $lines = @('# 檔案格式版本。新版本增加或改名設定時，setup 會自動升級舊檔；請勿手動修改。', 'config.version=1', '') + $lines
    Write-Lf $Config $lines
    $versionLine = 'config.version=1'
    Write-Ok "在 $Config 加上 config.version=1"
}
$current = ($versionLine -replace '^config\.version=', '').Trim()
if ($current -notmatch '^[0-9]+$') { Stop-Setup "$Config 的 config.version 是 '$current'，不是數字。" }
$current = [int]$current
if ($current -gt $ConfigVersion) { Stop-Setup "$Config 是第 $current 版，比本腳本認得的版本（$ConfigVersion）新。請先 git pull。" }
while ($current -lt $ConfigVersion) {
    switch ($current) {
        # 1 { ... 第 2 版增加或改名的設定，直接修改既有檔案 ... }
        default { Stop-Setup "沒有從 config.version=$current 升級的步驟。" }
    }
    $current++
    Write-Lf $Config ((Get-Content -LiteralPath $Config -Encoding UTF8) -replace '^config\.version=.*$', "config.version=$current")
    Write-Ok "$Config 升級到第 $current 版"
}

# ---- 模式 ---------------------------------------------------------------------------
$hasToken = (Test-Path -LiteralPath $Token -PathType Leaf) -and ((Get-Item -LiteralPath $Token).Length -gt 0)
if ($hasToken) {
    if (-not $Mode) {
        Write-Bold '找到既有的安裝'
        Write-Host '    1) 升級   保留所有設定與 token，並重新建置、重啟服務'
        Write-Host '              （請先自行 git pull；本腳本不會執行）'
        Write-Host '    2) 設定   檢查設定，或重新產生 token'
        while (-not $Mode) {
            $choice = Read-Host '  選擇 [1]'
            if (-not $choice) { $choice = '1' }
            switch ($choice) {
                '1' { $Mode = 'upgrade' }
                '2' { $Mode = 'setup' }
                default { Write-Warn '請輸入 1 或 2。' }
            }
        }
    }
}
elseif ($Mode -eq 'upgrade') {
    Stop-Setup "沒有可以升級的安裝：$Token 不存在。請執行 .\setup.ps1（不加 upgrade）。"
}
else {
    $Mode = 'setup'
}

# ---- token --------------------------------------------------------------------------
$newToken = $null
if ($Mode -eq 'setup') {
    Write-Bold 'AI 連線用的 token'
    if ($hasToken -and -not (Test-Yes 'token 已存在。要重新產生嗎？（所有 AI 用戶端都要改用新的 token）' 'N')) {
        Write-Ok "保留既有的 $Token"
    }
    else {
        $bytes = New-Object byte[] 32
        [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        $newToken = -join ($bytes | ForEach-Object { $_.ToString('x2') })
        Remove-Variable bytes
        # 不含換行與 BOM。既有的 token 可能是唯讀的（例如 setup.sh 的 chmod 400 經 Docker Desktop 掛載後
        # 變成 Windows 的 ReadOnly 屬性），WriteAllText 無法覆寫，要先清掉；寫完再設回唯讀。
        $tokenPath = Join-Path $PSScriptRoot $Token
        if (Test-Path -LiteralPath $tokenPath -PathType Leaf) {
            $item = Get-Item -LiteralPath $tokenPath -Force
            $item.Attributes = $item.Attributes -band (-bnot [System.IO.FileAttributes]::ReadOnly)
        }
        [System.IO.File]::WriteAllText($tokenPath, $newToken, $Utf8NoBom)
        $item = Get-Item -LiteralPath $tokenPath -Force
        $item.Attributes = $item.Attributes -bor [System.IO.FileAttributes]::ReadOnly
        Write-Ok "已產生 $Token"
    }
}

# ---- 啟動 ---------------------------------------------------------------------------
Write-Host ''
if ($Mode -eq 'setup' -and -not (Test-Yes '現在啟動（或重啟）服務嗎？' 'Y')) {
    Write-Host ''
    Write-Host '  之後可以用這個指令啟動：docker compose up -d --build --force-recreate'
}
else {
    & docker compose up -d --build --force-recreate
    if ($LASTEXITCODE -ne 0) { Stop-Setup "docker compose up 失敗（exit code $LASTEXITCODE）" }
    Write-Host -NoNewline '  等待服務就緒 '
    $ready = $false
    $state = ''
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Seconds 2
        $state = Get-ServiceState
        # 啟動失敗（例如設定錯誤）時容器會一直重啟，不必等到逾時
        if ($state -in @('restarting', 'exited', 'dead')) { break }
        if (Test-Health) { $ready = $true; break }
        Write-Host -NoNewline '.'
    }
    Write-Host ''
    if (-not $ready) {
        if ($state -in @('restarting', 'exited', 'dead')) { Write-Warn "服務沒有啟動成功（容器狀態：$state）。最近的 log：" }
        else { Write-Warn '服務 60 秒內沒有就緒。最近的 log：' }
        & docker compose logs --tail=40 $Service
        exit 1
    }
    Write-Ok '服務已啟動'
}

if ($Mode -ne 'setup') { exit 0 }

if ($newToken) {
    Write-Host ''
    Write-Host "  token（只顯示這一次；之後可以用 Get-Content $PSScriptRoot\secrets\token 查看）："
    Write-Host ''
    Write-Host "      $newToken"
    Write-Host ''
    Remove-Variable newToken
}
Write-Host '  接下來：'
Write-Host '    在每台 AI 所在的機器設定環境變數 ABMPT_TESTDUMMY_TOKEN（值為上面的 token），'
Write-Host '    再把下面的設定加進 .mcp.json 的 mcpServers（其他用戶端見 docs/CLIENT-SETUP.md）：'
Write-Host ''
Write-Host '      "ABMPT-TestDummy": {'
Write-Host '        "type": "http",'
Write-Host '        "url": "http://<這台主機的位址>:3308/mcp",'
Write-Host '        "headers": { "Authorization": "Bearer ${ABMPT_TESTDUMMY_TOKEN}" }'
Write-Host '      }'
