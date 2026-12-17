# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMPT-TestDummy 中央服務的安裝與升級（Windows；Linux/macOS 用 setup.sh）。會處理：
#   config/config.conf   不存在時從 config.conf.example 建立；舊格式升級到目前的 config.version
#   secrets/token        AI 連線用的 token；不存在時產生（只顯示這一次）
#   .env                 TESTDUMMY_BIND_IP 與 TESTDUMMY_PORT：AI 連線用的主機位址與埠號
#                        （預設 0.0.0.0，即所有介面，與 3400）
#   ssh/                 桌面 GUI 用的管理通道（SSH，預設關閉）：host_ed25519（自動產生）與 admin_keys（選定的公鑰）
#   啟動服務、等待 /health，最後顯示埠號與 MCP 網址
#
# 用法（在 deploy 目錄）：.\setup.ps1
#                        .\setup.ps1 upgrade   （git pull 之後，不問任何問題）
# 可以重複執行：已存在的設定、位址、埠號與 token 預設保留。本腳本不會執行 git pull，也不會修改 AI 用戶端設定。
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
$ConfigVersion = 2
$Token = 'secrets/token'
$EnvFile = '.env'
$DefaultPort = 3400   # .env 的 TESTDUMMY_PORT；容器內固定監聽 3400
$DefaultSshPort = 3401   # .env 的 TESTDUMMY_SSH_PORT；管理用 SSH 在容器內固定監聽 3401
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
    return Invoke-Quiet @('compose', 'exec', '-T', $Service, 'node', '-e', 'fetch(`http://127.0.0.1:3400/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))')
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

# .env：讀取 KEY 的值（沒有時回傳空字串）
function Get-EnvValue([string]$Key) {
    $path = Join-Path $PSScriptRoot $EnvFile
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return '' }
    $line = Get-Content -LiteralPath $path -Encoding UTF8 | Where-Object { $_ -match "^$Key=" } | Select-Object -Last 1
    if (-not $line) { return '' }
    return ($line -replace "^$Key=", '').Trim()
}

# .env：取代 KEY 那一行，沒有就加上（檔案不存在時建立並加上說明）
function Set-EnvValue([string]$Key, [string]$Value) {
    $path = Join-Path $PSScriptRoot $EnvFile
    if (Test-Path -LiteralPath $path -PathType Leaf) { $lines = @(Get-Content -LiteralPath $path -Encoding UTF8) }
    else { $lines = @('# Written by setup.sh / setup.ps1; read by docker compose. Change it by re-running setup.') }
    if ($lines -match "^$Key=") { $lines = $lines -replace "^$Key=.*$", "$Key=$Value" }
    else { $lines += "$Key=$Value" }
    Write-Lf $EnvFile $lines
}

function Test-Port([string]$Value) {
    return ($Value -match '^[0-9]+$') -and ([int64]$Value -ge 1) -and ([int64]$Value -le 65535)
}

function Test-IPv4([string]$Value) { return $Value -match '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' }

# 這台主機的 IPv4 位址（不含 127.x 與 169.254.x）
function Get-HostIPs {
    try {
        return @(Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | ForEach-Object { $_.IPAddress })
    }
    catch { return @() }
}

# 埠號在 $Bind 上已被占用、Docker 無法發布時回傳占用者（其他容器或程式），沒有時回傳 $null。
# 本服務目前發布的埠不算：容器會重建，先釋放它。
function Get-PortHolder([int]$Port, [string]$Bind) {
    $saved = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        $me = "$(& docker compose ps -q $Service 2> $null)".Trim()
        if ($me) {
            $ours = @(& docker port $me 2> $null) | ForEach-Object { if ($_ -match ':([0-9]+)$') { [int]$Matches[1] } }
            if ($ours -contains $Port) { return $null }
        }
        foreach ($line in @(& docker ps --no-trunc --format '{{.ID}} {{.Names}} {{.Ports}}' 2> $null)) {
            $parts = "$line" -split ' ', 3
            if ($parts.Count -ge 3 -and $parts[0] -ne $me -and $parts[2].Contains(":$Port->")) { return "容器 $($parts[1])" }
        }
    }
    catch { }
    finally { $ErrorActionPreference = $saved }
    $conn = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue |
        Where-Object { $Bind -eq '0.0.0.0' -or $_.LocalAddress -in @($Bind, '0.0.0.0', '::') } | Select-Object -First 1
    if ($conn) {
        $proc = Get-Process -Id $conn.OwningProcess -ErrorAction SilentlyContinue
        if ($proc) { return "程式 $($proc.ProcessName)" }
        return '未知的程式'
    }
    return $null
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
$configCreated = $false
if (-not (Test-Path -LiteralPath $Config)) {
    Write-Lf $Config (Get-Content -LiteralPath $ConfigExample -Encoding UTF8)
    $configCreated = $true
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
        1 {
            $lines = @(Get-Content -LiteralPath $Config -Encoding UTF8)
            if (-not ($lines | Where-Object { $_ -match '^patches=' })) {
                Write-Lf $Config ($lines + @('', '# 修正上游問題的 patch，以逗號分隔；留空或 none = 不套用（純預設）。', '#   tick-end  每個 client tick 結束時送出 tick_end（mineflayer#4137）。26.3 以上的伺服器沒有它會把 bot 踢掉。', 'patches='))
            }
        }
        default { Stop-Setup "沒有從 config.version=$current 升級的步驟。" }
    }
    $current++
    Write-Lf $Config ((Get-Content -LiteralPath $Config -Encoding UTF8) -replace '^config\.version=.*$', "config.version=$current")
    Write-Ok "$Config 升級到第 $current 版"
}

# ---- .env：埠號 ---------------------------------------------------------------------
$Port = Get-EnvValue 'TESTDUMMY_PORT'
if ($Port -and -not (Test-Port $Port)) {
    if ($Mode -eq 'upgrade') { Stop-Setup "$EnvFile 的 TESTDUMMY_PORT 是 '$Port'，不是埠號。請執行 .\setup.ps1 重新選擇。" }
    Write-Warn "$EnvFile 的 TESTDUMMY_PORT 是 '$Port'，不是埠號；改用 $DefaultPort。"
    $Port = ''
}
if (-not $Port) { $Port = "$DefaultPort" }
$Bind = Get-EnvValue 'TESTDUMMY_BIND_IP'
if ($Bind -and -not (Test-IPv4 $Bind)) {
    if ($Mode -eq 'upgrade') { Stop-Setup "$EnvFile 的 TESTDUMMY_BIND_IP 是 '$Bind'，不是 IPv4 位址。請執行 .\setup.ps1 重新選擇。" }
    Write-Warn "$EnvFile 的 TESTDUMMY_BIND_IP 是 '$Bind'，不是 IPv4 位址；改用 0.0.0.0。"
    $Bind = ''
}
if (-not $Bind) { $Bind = '0.0.0.0' }

# ---- 模式 ---------------------------------------------------------------------------
$hasToken = (Test-Path -LiteralPath $Token -PathType Leaf) -and ((Get-Item -LiteralPath $Token).Length -gt 0)
if ($hasToken) {
    if (-not $Mode) {
        Write-Bold '找到既有的安裝'
        Write-Host '    1) 升級   保留所有設定與 token，並重新建置、重啟服務'
        Write-Host '              （請先自行 git pull；本腳本不會執行）'
        Write-Host '    2) 設定   更改位址或埠號，或重新產生 token'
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
$started = $false
if ($Mode -eq 'setup') {
    Write-Bold '1/4  AI 連線用的 token'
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

# ---- 埠號 ---------------------------------------------------------------------------
if ($Mode -eq 'setup') {
    Write-Bold '2/4  位址與埠號'
    $oldBind = Get-EnvValue 'TESTDUMMY_BIND_IP'
    $oldPort = Get-EnvValue 'TESTDUMMY_PORT'
    $ips = Get-HostIPs
    Write-Host '  服務要發布在哪個主機位址。0.0.0.0 = 所有介面（預設），127.0.0.1 = 只給這台主機上的 AI。'
    Write-Host '  Docker 發布的埠會繞過防火牆規則，請只在受信任的區網使用。'
    Write-Host "  這台主機的 IP：$(if ($ips) { $ips -join ', ' } else { '（偵測不到）' })"
    while ($true) {
        $answer = Read-Host "  綁定位址 [$Bind]"
        if (-not $answer) { $answer = $Bind }
        $answer = $answer.Trim()
        if (-not (Test-IPv4 $answer)) { Write-Warn '請輸入 IPv4 位址，例如 0.0.0.0、127.0.0.1 或 192.168.1.10。'; continue }
        if ($answer -notin (@('0.0.0.0', '127.0.0.1') + $ips)) {
            Write-Warn "$answer 不是這台主機的 IP，Docker 無法在上面發布。"
            if (-not (Test-Yes '仍然使用嗎？' 'N')) { continue }
        }
        $Bind = $answer
        break
    }
    Set-EnvValue 'TESTDUMMY_BIND_IP' $Bind
    Write-Ok "綁定位址：$Bind"
    Write-Host ''
    Write-Host "  AI 透過 http://<位址>:<埠號>/mcp 連線。預設埠號 $DefaultPort。"
    while ($true) {
        $answer = Read-Host "  AI 連線用的埠號 [$Port]"
        if (-not $answer) { $answer = $Port }
        $answer = $answer.Trim()
        if (-not (Test-Port $answer)) { Write-Warn '請輸入 1 到 65535 的埠號。'; continue }
        $holder = Get-PortHolder ([int]$answer) $Bind
        if ($holder) { Write-Warn "埠號 $answer 在 $Bind 上已被 ${holder} 使用，請換一個。"; continue }
        $Port = $answer
        break
    }
    Set-EnvValue 'TESTDUMMY_PORT' $Port
    Write-Ok "埠號：$Port"
    if (($oldPort -and $oldPort -ne $Port) -or ($oldBind -and $oldBind -ne $Bind)) { Write-Warn '位址或埠號改變了：所有 AI 用戶端的網址都要跟著改。' }
}
else {
    if (-not (Get-EnvValue 'TESTDUMMY_BIND_IP')) { Set-EnvValue 'TESTDUMMY_BIND_IP' $Bind; Write-Ok "在 $EnvFile 寫入 TESTDUMMY_BIND_IP=$Bind" }
    if (-not (Get-EnvValue 'TESTDUMMY_PORT')) { Set-EnvValue 'TESTDUMMY_PORT' $Port; Write-Ok "在 $EnvFile 寫入 TESTDUMMY_PORT=$Port" }
}

# ---- patch --------------------------------------------------------------------------
# 與 src/patches.ts 的 PATCHES 保持一致
$PatchList = @(
    @{ Name = 'tick-end'; Info = '每個 client tick 結束時送出 tick_end（mineflayer#4137）。26.3 以上的伺服器沒有它會把 bot 踢掉；對舊版伺服器沒有影響。' }
)
if ($Mode -eq 'setup') {
    Write-Bold '3/4  修正上游問題的 patch'
    $patchLine = @(Get-Content -LiteralPath $Config -Encoding UTF8) | Where-Object { $_ -match '^patches=' } | Select-Object -Last 1
    $cur = if ($patchLine) { ($patchLine -replace '^patches=', '').Trim() } else { '' }
    if ($cur -eq 'none') { $cur = '' }
    $curList = @($cur -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ })
    Write-Host '  mineflayer 還沒發佈修正的問題，可以用 patch 先修好。每個 patch 只對製作它的 mineflayer 版本生效。'
    Write-Host "  目前啟用：$(if ($cur) { $cur } else { '無' })"
    Write-Host '    1) 純預設：不套用任何 patch'
    Write-Host '    2) 選擇要啟用的 patch'
    $def = if ($cur -or $configCreated) { '2' } else { '1' }
    while ($true) {
        $answer = Read-Host "  選擇 [$def]"
        if (-not $answer) { $answer = $def }
        if ($answer -in @('1', '2')) { break }
        Write-Warn '請輸入 1 或 2。'
    }
    $selected = @()
    if ($answer -eq '2') {
        foreach ($p in $PatchList) {
            Write-Host "  $($p.Name)：$($p.Info)"
            $d = if ((-not $cur) -or ($curList -contains $p.Name)) { 'Y' } else { 'N' }
            if (Test-Yes "啟用 $($p.Name)？" $d) { $selected += $p.Name }
        }
    }
    $newPatches = $selected -join ','
    $lines = @(Get-Content -LiteralPath $Config -Encoding UTF8)
    if ($lines | Where-Object { $_ -match '^patches=' }) {
        $lines = $lines | ForEach-Object { if ($_ -match '^patches=') { "patches=$newPatches" } else { $_ } }
    }
    else {
        $lines = $lines + @("patches=$newPatches")
    }
    Write-Lf $Config $lines
    Write-Ok "patch：$(if ($newPatches) { $newPatches } else { '無' })"
}

# ---- 桌面 GUI（SSH）----------------------------------------------------------------
# 桌面 GUI（ABMPT-GUI）透過管理通道查看與移除 bot：在 SSH 子系統 testdummy-admin 上跑 MCP。
# 預設關閉；沒有管理金鑰時不開這個埠。
$SshDir = 'ssh'
$SshKeys = 'ssh/admin_keys'
$SshHostKey = 'ssh/host_ed25519'
$KeyRe = '(ssh-ed25519|ecdsa-sha2-nistp(256|384|521)|ssh-rsa|ssh-dss|sk-[a-z0-9@.-]+) [A-Za-z0-9+/]+=*( .*)?$'
$KeyTypes = @('ssh-ed25519', 'ecdsa-sha2-nistp384', 'ecdsa-sha2-nistp521')
function Test-SshOn { return (":$(Get-EnvValue 'COMPOSE_FILE'):") -like '*:docker-compose.ssh.yml:*' }
function Get-AdminKeyCount {
    $path = Join-Path $PSScriptRoot $SshKeys
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { return 0 }
    return @(Get-Content -LiteralPath $path -Encoding UTF8 | Where-Object { $_ -match '^(ssh-ed25519|ecdsa-sha2-nistp384|ecdsa-sha2-nistp521) ' }).Count
}
# 一行裡的公鑰（去掉前面的選項）；不是公鑰時回傳 $null
function Get-KeyLine([string]$Line) {
    if ($Line -match $KeyRe) { return $Matches[0].Trim() }
    return $null
}
function Get-KeyFingerprint([string]$Key) {
    $kg = Get-Command ssh-keygen -ErrorAction SilentlyContinue
    if (-not $kg) { return '' }
    $tmp = [System.IO.Path]::GetTempFileName()
    try {
        [System.IO.File]::WriteAllText($tmp, "$Key`n", $Utf8NoBom)
        $out = & $kg.Source -lf $tmp 2>$null
        if ($out) { return ($out -split ' ')[1] }
        return ''
    }
    finally { Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue }
}
# 清掉唯讀屬性（setup 寫完會設成唯讀），讓檔案可以覆寫或刪除
function Clear-ReadOnly([string]$Path) {
    if (Test-Path -LiteralPath $Path -PathType Leaf) {
        $item = Get-Item -LiteralPath $Path -Force
        $item.Attributes = $item.Attributes -band (-bnot [System.IO.FileAttributes]::ReadOnly)
    }
}
function Set-ReadOnly([string]$Path) {
    $item = Get-Item -LiteralPath $Path -Force
    $item.Attributes = $item.Attributes -bor [System.IO.FileAttributes]::ReadOnly
}
function Set-SshOff { Set-EnvValue 'COMPOSE_PATH_SEPARATOR' ':'; Set-EnvValue 'COMPOSE_FILE' 'docker-compose.yml' }
# 列出清單讓使用者一次勾選，回傳選到的索引（從 0 起）。$On 是預設勾選的索引；直接 Enter 保留預設
function Select-Many([string]$Title, [string[]]$Items, [int[]]$On) {
    if ($Items.Count -eq 0) { return @() }
    $def = @()
    for ($i = 0; $i -lt $Items.Count; $i++) {
        $mark = if ($On -contains $i) { '[x]' } else { '[ ]' }
        if ($On -contains $i) { $def += ($i + 1) }
        Write-Host "    $mark $($i + 1)) $($Items[$i])"
    }
    $defText = if ($def.Count -gt 0) { $def -join ' ' } else { 'none' }
    while ($true) {
        $answer = Read-Host "  $Title：輸入編號（以空格分隔）、all 或 none [$defText]"
        if (-not $answer) { $answer = $defText }
        $answer = "$answer".Trim().ToLowerInvariant()
        if ($answer -eq 'none') { return @() }
        if ($answer -eq 'all') { return @(0..($Items.Count - 1)) }
        $picked = @(); $ok = $true
        foreach ($t in ($answer -split '[\s,]+' | Where-Object { $_ })) {
            $n = 0
            if ([int]::TryParse($t, [ref]$n) -and $n -ge 1 -and $n -le $Items.Count) {
                if ($picked -notcontains ($n - 1)) { $picked += ($n - 1) }
            }
            else { $ok = $false }
        }
        if ($ok) { return $picked }
        Write-Warn "請輸入 1 到 $($Items.Count) 的編號、all 或 none。"
    }
}

if ($Mode -eq 'setup') {
    Write-Bold '4/4  桌面 GUI（SSH）'
    Write-Host '  桌面 GUI（ABMPT-GUI）可以列出所有 bot 與它們的 log、移除 bot，並管理帳號池（bot 可用來登入的 Microsoft 帳號）。它用管理金鑰透過 SSH 連線；'
    Write-Host '  持有管理金鑰的人可以查看並移除所有用戶端的 bot，也能新增或移除帳號。沒有管理金鑰時 SSH 埠不會開啟，管理金鑰只能在這裡變更。'
    Write-Host '  SSH 使用 ML-KEM 金鑰交換（mlkem768x25519-sha256）；支援的金鑰：Ed25519、ECDSA P-384 與 P-521。'
    $def = if (Test-SshOn) { 'Y' } else { 'N' }
    if (Test-Yes '允許桌面 GUI 透過 SSH 連線嗎？' $def) {
        $kg = Get-Command ssh-keygen -ErrorAction SilentlyContinue
        if (-not $kg) { Stop-Setup '需要 ssh-keygen 來產生 SSH 主機金鑰（Windows 設定 > 系統 > 選用功能 > OpenSSH 用戶端）。' }
        $sshPort = Get-EnvValue 'TESTDUMMY_SSH_PORT'
        if (-not (Test-Port $sshPort)) { $sshPort = $DefaultSshPort }
        Write-Host "  GUI 用 SSH 連到 <位址>:<埠號>。預設埠號 $DefaultSshPort。"
        while ($true) {
            $answer = Read-Host "  GUI 用的 SSH 埠號 [$sshPort]"
            if (-not $answer) { $answer = $sshPort }
            $answer = "$answer".Trim()
            if (-not (Test-Port $answer)) { Write-Warn '請輸入 1 到 65535 的埠號。'; continue }
            if ($answer -eq "$Port") { Write-Warn "埠號 $answer 是 MCP 用的埠號，請換一個。"; continue }
            $holder = Get-PortHolder ([int]$answer) $Bind
            if ($holder) { Write-Warn "埠號 $answer 在 $Bind 上已被 ${holder} 使用，請換一個。"; continue }
            $sshPort = $answer
            break
        }
        # 候選金鑰：已允許的金鑰，再加上目前使用者 .ssh 目錄裡的 *.pub
        $cands = New-Object System.Collections.ArrayList
        $keysPath = Join-Path $PSScriptRoot $SshKeys
        $sources = @()
        if (Test-Path -LiteralPath $keysPath -PathType Leaf) {
            $sources += @(Get-Content -LiteralPath $keysPath -Encoding UTF8 | ForEach-Object { @{ Line = $_; Src = '目前'; Cur = $true } })
        }
        $userSsh = Join-Path $env:USERPROFILE '.ssh'
        if (Test-Path -LiteralPath $userSsh) {
            foreach ($f in Get-ChildItem -LiteralPath $userSsh -Filter '*.pub' -File) {
                $sources += @(Get-Content -LiteralPath $f.FullName -Encoding UTF8 | ForEach-Object { @{ Line = $_; Src = $f.Name; Cur = $false } })
            }
        }
        foreach ($s in $sources) {
            $key = Get-KeyLine $s.Line
            if (-not $key) { continue }
            $parts = $key -split ' '
            if ($parts[0] -notin $KeyTypes) { Write-Host "  不支援，略過：$($s.Src) $($parts[0])"; continue }
            if (@($cands | Where-Object { ($_.Key -split ' ')[1] -eq $parts[1] }).Count -gt 0) { continue }
            [void]$cands.Add(@{ Key = $key; Src = $s.Src; Cur = $s.Cur })
        }
        $selected = @()
        $items = @(); $on = @()
        for ($i = 0; $i -lt $cands.Count; $i++) {
            $c = $cands[$i]
            $parts = $c.Key -split ' ', 3
            $comment = if ($parts.Count -ge 3) { $parts[2] } else { '（無註解）' }
            $items += "$($c.Src)：$($parts[0] -replace '^ecdsa-sha2-', '') $comment $(Get-KeyFingerprint $c.Key)"
            if ($c.Cur) { $on += $i }
        }
        if ($items.Count -gt 0) {
            Write-Host '  勾選可以連線的金鑰；[x] 是目前已允許的。'
            foreach ($i in (Select-Many '管理金鑰' $items $on)) { $selected += $cands[$i].Key }
        }
        while (Test-Yes '要貼上另一把公鑰嗎？' 'N') {
            $key = Get-KeyLine (Read-Host '  公鑰（一行，例如 ssh-ed25519 AAAA... name@pc）')
            if (-not $key) { Write-Warn '這不是公鑰。'; continue }
            $type = ($key -split ' ')[0]
            if ($type -notin $KeyTypes) { Write-Warn "不支援 $type，請用 Ed25519、ECDSA P-384 或 P-521。"; continue }
            $selected += $key
            Write-Ok "已加入：$type $(Get-KeyFingerprint $key)"
        }
        New-Item -ItemType Directory -Force -Path (Join-Path $PSScriptRoot $SshDir) | Out-Null
        Clear-ReadOnly $keysPath
        Write-Lf $SshKeys (@('# Admin keys for the ABMPT desktop GUI (SSH). Managed by setup; re-run it to change.') + $selected)
        Set-ReadOnly $keysPath
        if ((Get-AdminKeyCount) -gt 0) {
            $hostPath = Join-Path $PSScriptRoot $SshHostKey
            if (-not ((Test-Path -LiteralPath $hostPath -PathType Leaf) -and (Get-Item -LiteralPath $hostPath).Length -gt 0)) {
                Clear-ReadOnly $hostPath
                Remove-Item -LiteralPath $hostPath, "$hostPath.pub" -Force -ErrorAction SilentlyContinue
                # Windows PowerShell 5.1 傳空字串參數給原生程式時會被吃掉，所以 -N 用 '""'
                & $kg.Source -q -t ed25519 -N '""' -C abmpt-testdummy -f $hostPath | Out-Null
                if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $hostPath)) { Stop-Setup 'ssh-keygen 產生主機金鑰失敗。' }
                Remove-Item -LiteralPath "$hostPath.pub" -Force -ErrorAction SilentlyContinue
                Set-ReadOnly $hostPath
                Write-Ok "已產生 SSH 主機金鑰 $SshHostKey"
            }
            Set-EnvValue 'TESTDUMMY_SSH_PORT' $sshPort
            Set-EnvValue 'COMPOSE_PATH_SEPARATOR' ':'
            Set-EnvValue 'COMPOSE_FILE' 'docker-compose.yml:docker-compose.ssh.yml'
            Write-Ok "GUI 透過 SSH：開啟，埠號 $sshPort，管理金鑰 $(Get-AdminKeyCount) 把"
        }
        else {
            Set-SshOff
            Write-Warn '沒有選任何管理金鑰：GUI 透過 SSH 維持關閉，埠不會開啟'
        }
    }
    else {
        Set-SshOff
        Write-Ok 'GUI 透過 SSH：關閉（不開 SSH 埠）'
    }
}
$SshPort = Get-EnvValue 'TESTDUMMY_SSH_PORT'
if (-not $SshPort) { $SshPort = $DefaultSshPort }
if ((Test-SshOn) -and (((Get-AdminKeyCount) -eq 0) -or -not (Test-Path -LiteralPath (Join-Path $PSScriptRoot $SshHostKey)))) {
    Stop-Setup "GUI 透過 SSH 已開啟，但 $SshKeys 沒有管理金鑰或缺少 $SshHostKey。請執行 .\setup.ps1 選「設定」。"
}

# ---- 啟動 ---------------------------------------------------------------------------
Write-Host ''
if ($Mode -eq 'setup' -and -not (Test-Yes '現在啟動（或重啟）服務嗎？' 'Y')) {
    Write-Host ''
    Write-Host '  之後可以用這個指令啟動：docker compose up -d --build --force-recreate'
}
else {
    # 在舊容器移除之前檢查：埠號被占用時 compose up 會在舊容器移除後才失敗，服務就停著了
    $holder = Get-PortHolder ([int]$Port) $Bind
    if ($holder) { Stop-Setup "埠號 $Port 在 $Bind 上已被 ${holder} 使用。服務沒有被變更。請釋放該埠，或執行 .\setup.ps1 選「設定」換一個埠號。" }
    if (Test-SshOn) {
        $holder = Get-PortHolder ([int]$SshPort) $Bind
        if ($holder) { Stop-Setup "SSH 埠號 $SshPort 在 $Bind 上已被 ${holder} 使用。服務沒有被變更。請釋放該埠，或執行 .\setup.ps1 選「設定」換一個埠號。" }
    }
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
    $started = $true
}

# 綁在所有介面時，用有預設閘道的網卡的 IPv4 位址（通常就是區網位址）
$server = $null
if ($Bind -ne '0.0.0.0') { $server = $Bind }
else { try {
    $server = Get-NetIPConfiguration -ErrorAction Stop | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq 'Up' } |
        ForEach-Object { $_.IPv4Address.IPAddress } | Select-Object -First 1
} catch { } }
if (-not $server) { $server = '<這台主機的位址>' }
$url = "http://${server}:$Port/mcp"
Write-Host ''
if ($started) { Write-Host "  埠號：   $Port" -ForegroundColor White }
else { Write-Host "  埠號：   $Port（服務啟動後）" -ForegroundColor White }
Write-Host "  綁定位址：$Bind"
Write-Host "  MCP 網址：$url"
if (Test-SshOn) {
    Write-Host "  GUI SSH： ${server}:$SshPort，主機金鑰 $(Get-KeyFingerprint ((& ssh-keygen -y -f (Join-Path $PSScriptRoot $SshHostKey)) -join ''))"
    Write-Host '            GUI 第一次連線時，請確認它顯示的指紋與這裡相同'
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
Write-Host ''
Write-Host '  接下來：'
Write-Host '    在每台 AI 所在的機器設定環境變數 ABMPT_TESTDUMMY_TOKEN（值為上面的 token），'
Write-Host '    再把下面的設定加進 .mcp.json 的 mcpServers（其他用戶端見 docs/zh-tw/CLIENT-SETUP.md）：'
Write-Host ''
Write-Host '      "ABMPT-TestDummy": {'
Write-Host '        "type": "http",'
Write-Host "        `"url`": `"$url`","
Write-Host '        "headers": { "Authorization": "Bearer ${ABMPT_TESTDUMMY_TOKEN}" }'
Write-Host '      }'
