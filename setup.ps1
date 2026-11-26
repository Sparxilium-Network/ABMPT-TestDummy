# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 中央服務部署腳本：以 Docker Compose 建置並啟動服務。
#
#   .\setup.ps1
#
# .env 不存在時會從 .env.example 建立並產生 token；已存在就沿用，不會覆寫。
# 重新執行即可升級（重新建置映像檔並重啟服務）。不會修改任何 AI 用戶端設定。
# 相容 Windows PowerShell 5.1；本檔需存成含 BOM 的 UTF-8。

[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$envFile = Join-Path $root '.env'

# 讀 .env 裡的一個值（不執行檔案內容）
function Get-EnvValue {
    param([string]$Name)
    $line = Get-Content -LiteralPath $envFile | Where-Object { $_ -like "$Name=*" } | Select-Object -Last 1
    if ($line) { return $line.Substring($Name.Length + 1).Trim() }
    return ''
}

# Windows PowerShell 5.1 的 ConvertTo-Json 會把角括號轉成 unicode 跳脫序列，還原成原字元方便閱讀
function ConvertTo-JsonText {
    param($Value)
    $escape = [regex]::Escape([string][char]92)
    return ($Value | ConvertTo-Json -Depth 5) -replace ($escape + 'u003c'), '<' -replace ($escape + 'u003e'), '>'
}

if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw '找不到 docker' }
& docker info *> $null
if ($LASTEXITCODE -ne 0) { throw 'Docker daemon 沒有在執行' }
& docker compose version *> $null
if ($LASTEXITCODE -ne 0) { throw '需要 Docker Compose v2（docker compose）' }

Push-Location $root
try {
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

    Write-Host '==> 建置並啟動服務（docker compose up -d --build，建置時會執行單元測試）'
    & docker compose up -d --build
    if ($LASTEXITCODE -ne 0) { throw "docker compose up 失敗（exit code $LASTEXITCODE）" }

    $port = Get-EnvValue 'ABMBT_PORT'
    if (-not $port) { $port = '3308' }
    Write-Host -NoNewline '==> 等待服務就緒'
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        # 不放雙引號：Windows PowerShell 5.1 傳給原生程式時會吃掉雙引號
        & docker compose exec -T abmbt node -e 'fetch(`http://127.0.0.1:3308/health`).then(r=>process.exit(r.ok?0:1),()=>process.exit(1))' *> $null
        if ($LASTEXITCODE -eq 0) { $ready = $true; break }
        Write-Host -NoNewline '.'
        Start-Sleep -Seconds 1
    }
    Write-Host ''
    if (-not $ready) { throw '服務 30 秒內沒有就緒，請看 docker compose logs' }
}
finally {
    Pop-Location
}

$entry = [ordered]@{
    type    = 'http'
    url     = "http://<這台主機的位址>:$port/mcp"
    headers = [ordered]@{ Authorization = 'Bearer ${ABMBT_TOKEN}' }
}
Write-Host ''
Write-Host "==> 服務已啟動：http://<這台主機的位址>:$port/mcp"
Write-Host "    token 存在 $envFile 的 ABMBT_TOKEN（不要加入版本控制）。"
Write-Host ''
Write-Host '在每台 AI 所在的機器設定環境變數 ABMBT_TOKEN（值同 .env），再把下面的設定加進 .mcp.json：'
Write-Host ''
Write-Host (ConvertTo-JsonText @{ mcpServers = [ordered]@{ testdummy = $entry } })
Write-Host ''
Write-Host '其他用戶端見 docs/CLIENT-SETUP.md。'
Write-Host '查看 log：docker compose logs -f    停止服務：docker compose down'
