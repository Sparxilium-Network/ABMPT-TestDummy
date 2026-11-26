# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 安裝腳本。三種模式：
#
#   .\setup.ps1              # 本機 Node.js：npm ci、建置、測試（AI 以 stdio 啟動）
#   .\setup.ps1 -Docker      # 建置 Docker 映像檔（AI 以 docker run -i 啟動）
#   .\setup.ps1 -Service     # 以 Docker Compose 啟動常駐的中央服務（AI 以 HTTP 連線）
#
# 最後印出 MCP 用戶端設定範例。不會修改 .mcp.json 或任何用戶端設定；
# -Service 只會在 .env 不存在時建立它，不會覆寫。

[CmdletBinding()]
param(
    [switch]$Docker,
    [switch]$Service,
    [string]$Image = 'abmbt-testdummy',
    # 啟動時就連線的伺服器；省略時由 AI 用 bot-create 決定
    [string]$HostName = '',
    [ValidateRange(1, 65535)]
    [int]$Port = 0,
    [ValidatePattern('^([A-Za-z0-9_]{3,16})?$')]
    [string]$Username = '',
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

function Invoke-Step {
    param([string]$Title, [string]$Exe, [string[]]$Arguments)
    Write-Host "==> $Title"
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Title 失敗（exit code $LASTEXITCODE）" }
}

function Assert-Docker {
    if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw '找不到 docker' }
    & docker info *> $null
    if ($LASTEXITCODE -ne 0) { throw 'Docker daemon 沒有在執行' }
}

# Windows PowerShell 5.1 的 ConvertTo-Json 會把角括號跳脫成 unicode 跳脫序列，還原成原字元方便閱讀
function ConvertTo-JsonText {
    param($Value)
    return ($Value | ConvertTo-Json -Depth 5) -replace ('\\' + 'u003c'), '<' -replace ('\\' + 'u003e'), '>'
}

# 讀 .env 裡的一個值（不執行檔案內容）
function Get-EnvValue {
    param([string]$Name)
    $line = Get-Content -LiteralPath (Join-Path $PSScriptRoot '.env') | Where-Object { $_ -like "$Name=*" } | Select-Object -Last 1
    if ($line) { return $line.Substring($Name.Length + 1).Trim() }
    return ''
}

if ($Docker -and $Service) { throw '-Docker 和 -Service 只能選一個' }
if ($HostName -match '\s') { throw '-HostName 不能包含空白' }
if (-not $HostName -and ($Port -or $Username)) { throw '-Port／-Username 要和 -HostName 一起使用' }
if ($Service -and $HostName) { throw '-Service 模式不用 -HostName；機器人由 AI 透過 bot-create 建立' }

$root = $PSScriptRoot
Push-Location $root
try {
    # ---------------- 中央服務 ----------------
    if ($Service) {
        Assert-Docker
        & docker compose version *> $null
        if ($LASTEXITCODE -ne 0) { throw '需要 Docker Compose v2（docker compose）' }

        $envFile = Join-Path $root '.env'
        if (Test-Path -LiteralPath $envFile) {
            Write-Host '==> 使用現有的 .env（不會覆寫）'
            if (-not (Get-EnvValue 'ABMBT_TOKEN')) { throw '.env 裡的 ABMBT_TOKEN 是空的' }
        }
        else {
            Write-Host '==> 建立 .env 並產生 token'
            $bytes = New-Object byte[] 32
            [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
            $token = -join ($bytes | ForEach-Object { $_.ToString('x2') })
            $content = (Get-Content -LiteralPath (Join-Path $root '.env.example')) -replace '^ABMBT_TOKEN=.*$', "ABMBT_TOKEN=$token"
            # 不含 BOM 的 UTF-8、LF 換行，Docker Compose 才讀得正確
            [System.IO.File]::WriteAllText($envFile, (($content -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
            Remove-Variable token, bytes
        }

        Invoke-Step '建置並啟動服務（docker compose up -d --build）' docker @('compose', 'up', '-d', '--build')

        $svcPort = Get-EnvValue 'ABMBT_PORT'
        if (-not $svcPort) { $svcPort = '3308' }
        Write-Host -NoNewline '==> 等待服務就緒'
        $ready = $false
        for ($i = 0; $i -lt 30; $i++) {
            & docker compose exec -T abmbt node -e 'fetch(`http://127.0.0.1:3308/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' *> $null
            if ($LASTEXITCODE -eq 0) { $ready = $true; break }
            Write-Host -NoNewline '.'
            Start-Sleep -Seconds 1
        }
        Write-Host ''
        if (-not $ready) { throw '服務 30 秒內沒有就緒，請看 docker compose logs' }

        $entry = [ordered]@{
            type    = 'http'
            url     = "http://<這台主機的位址>:$svcPort/mcp"
            headers = [ordered]@{ Authorization = 'Bearer ${ABMBT_TOKEN}' }
        }
        Write-Host ''
        Write-Host "==> 服務已啟動：http://<這台主機的位址>:$svcPort/mcp"
        Write-Host "    token 存在 $envFile 的 ABMBT_TOKEN（不要加入版本控制）。"
        Write-Host ''
        Write-Host '在每台 AI 所在的機器設定環境變數 ABMBT_TOKEN（值同 .env），再把下面的設定加進 .mcp.json：'
        Write-Host ''
        Write-Host (ConvertTo-JsonText @{ mcpServers = [ordered]@{ testdummy = $entry } })
        Write-Host ''
        Write-Host '其他用戶端見 docs/CLIENT-SETUP.md。停止服務：docker compose down'
        return
    }

    # ---------------- stdio（本機 Node.js 或 docker run） ----------------
    if ($Docker) {
        Assert-Docker
        Invoke-Step "建置 Docker 映像檔 $Image（會一併執行單元測試）" docker @('build', '-t', $Image, '.')
        $command = 'docker'
        $baseArgs = @('run', '-i', '--rm', $Image)
    }
    else {
        if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw '找不到 node，需要 Node.js 22 以上' }
        # 不放引號：Windows PowerShell 5.1 傳給原生程式時會吃掉雙引號
        $nodeMajor = [int](& node -p 'parseInt(process.versions.node)')
        if ($nodeMajor -lt 22) { throw "需要 Node.js 22 以上，目前是 $(& node -v)" }
        Invoke-Step '安裝相依（npm ci）' npm @('ci')
        Invoke-Step '建置' npm @('run', 'build')
        if (-not $SkipTests) { Invoke-Step '單元測試' npm @('test') }
        $command = 'node'
        $baseArgs = @((Join-Path $root 'dist/main.js') -replace '\\', '/')
    }
}
finally {
    Pop-Location
}

$botArgs = @()
if ($HostName) {
    $botArgs += @('--host', $HostName)
    if ($Port) { $botArgs += @('--port', [string]$Port) }
    if ($Username) { $botArgs += @('--username', $Username) }
}
$entry = [ordered]@{ command = $command; args = @($baseArgs + $botArgs) }

Write-Host ''
Write-Host '==> 完成。把下面的設定加進 AI 用戶端（例如 Claude Code 的 .mcp.json）：'
Write-Host ''
Write-Host (ConvertTo-JsonText @{ mcpServers = [ordered]@{ testdummy = $entry } })
Write-Host ''
if (-not $HostName) { Write-Host '沒有指定 -HostName：AI 會用 bot-create 工具自己決定要連哪台伺服器、用什麼名稱。' }
if ($Docker) { Write-Host '提醒：伺服器跑在同一台電腦上時，位址要用 host.docker.internal。' }
Write-Host '其他用戶端與注意事項見 docs/CLIENT-SETUP.md。'
