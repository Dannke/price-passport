# Ежедневная публикация «Паспорта цены»: выгрузка -> карточки -> wrangler deploy -> Telegram.
#
#   powershell -ExecutionPolicy Bypass -File scripts\publish.ps1
#
# Код 3 от export: сегодняшнего прогона WB ещё нет - сайт не трогаем, сообщаем.
# Лог - logs\publish.log; в Telegram уходит итог или шаг с ошибкой (TELEGRAM_* в .env).

$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$python = Join-Path $root ".venv\Scripts\python.exe"
$log = Join-Path $root "logs\publish.log"
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
$env:PYTHONIOENCODING = "utf-8"
# PowerShell декодирует вывод python/wrangler кодировкой консоли (cp866): без этого в логе кракозябры.
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-Log([string]$message) {
    "$(Get-Date -Format 's') $message" | Out-File $log -Append -Encoding utf8
}

function Send-Telegram([string[]]$arguments) {
    & $python -m passport notify @arguments *>&1 | Out-File $log -Append -Encoding utf8
}

function Invoke-Step([string]$name, [scriptblock]$command) {
    Write-Log "шаг: $name"
    & $command *>&1 | Out-File $log -Append -Encoding utf8
    $code = $LASTEXITCODE
    Write-Log "шаг: $name - код $code"
    return $code
}

Write-Log "=== публикация"
$code = Invoke-Step "export" { & $python -m passport export --out worker\site }
if ($code -eq 3) {
    Send-Telegram @("Паспорт цены: сегодняшнего прогона WB нет, сайт не обновлён")
    exit 3
}
if ($code -eq 0) { $code = Invoke-Step "cards" { & npm.cmd --prefix worker run site } ; $step = "cards" } else { $step = "export" }
if ($code -eq 0) {
    Push-Location worker
    $code = Invoke-Step "deploy" { & npx.cmd wrangler deploy }
    Pop-Location
    $step = "deploy"
}
if ($code -ne 0) {
    Send-Telegram @("Паспорт цены: ошибка на шаге $step (код $code), лог logs\publish.log")
    exit $code
}
Send-Telegram @("--summary", "worker\site\index.json")
Write-Log "=== готово"
