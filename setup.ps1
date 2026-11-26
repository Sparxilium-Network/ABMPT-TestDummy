# SPDX-License-Identifier: AGPL-3.0-or-later
#
# ABMBT-TestDummy 安裝腳本：安裝相依、建置、測試，最後印出 MCP 用戶端設定範例。
# 不會修改 .mcp.json 或任何用戶端設定，也不會推送映像檔。
#
#   .\setup.ps1                      # 本機 Node.js 模式
#   .\setup.ps1 -Docker              # 建置 Docker 映像檔
#   .\setup.ps1 -HostName 10.0.0.5 -Port 25565 -Username TestDummy_1

[CmdletBinding()]
param(
    [switch]$Docker,
    [string]$Image = 'abmbt-testdummy',
    [string]$HostName = '<主機>',
    [string]$Port = '<遊戲埠>',
    [ValidatePattern('^[A-Za-z0-9_]{3,16}$')]
    [string]$Username = 'TestDummy_1',
    [switch]$SkipTests
)

$ErrorActionPreference = 'Stop'

function Invoke-Step {
    param([string]$Title, [string]$Exe, [string[]]$Arguments)
    Write-Host "==> $Title"
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Title 失敗（exit code $LASTEXITCODE）" }
}

if ($Port -ne '<遊戲埠>' -and $Port -notmatch '^[0-9]+$') { throw '-Port 必須是數字' }
if ([string]::IsNullOrWhiteSpace($HostName) -or $HostName -match '\s') { throw '-HostName 不能是空的，也不能包含空白' }

$root = $PSScriptRoot
Push-Location $root
try {
    if ($Docker) {
        if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { throw '找不到 docker' }
        & docker info *> $null
        if ($LASTEXITCODE -ne 0) { throw 'Docker daemon 沒有在執行' }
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

$name = $Username.ToLower().Replace('_', '-')
$entry = [ordered]@{
    command = $command
    args    = @($baseArgs + @('--host', $HostName, '--port', $Port, '--username', $Username))
}
$json = @{ mcpServers = [ordered]@{ $name = $entry } } | ConvertTo-Json -Depth 5

Write-Host ''
Write-Host '==> 完成。把下面的設定加進 AI 用戶端（例如 Claude Code 的 .mcp.json）：'
Write-Host ''
Write-Host $json
Write-Host ''
Write-Host '其他用戶端與注意事項見 docs/CLIENT-SETUP.md。'
if ($Docker) { Write-Host '提醒：伺服器跑在同一台電腦上時，-HostName 要用 host.docker.internal。' }
