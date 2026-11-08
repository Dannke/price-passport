# Регистрирует ежедневную задачу PricePassportPublish: scripts\publish.ps1 в 11:30 по Москве,
# через два часа после прогона price_panel (PricePanelDaily, 09:30 МСК).
#
#   powershell -ExecutionPolicy Bypass -File scripts\register_task.ps1
#
# Как у PricePanelDaily: от текущего пользователя, только когда он вошёл в систему (пароль не
# нужен), StartWhenAvailable, без второго экземпляра, conhost --headless без окна.
# Удалить задачу:  Unregister-ScheduledTask -TaskName PricePassportPublish

param(
    [string]$TaskName = "PricePassportPublish",
    [string]$MoscowTime = "11:30"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$moscow = [TimeZoneInfo]::FindSystemTimeZoneById("Russian Standard Time")
$today = [DateTime]::SpecifyKind([DateTime]::Today.Add([TimeSpan]::Parse($MoscowTime)), "Unspecified")
$localTime = [TimeZoneInfo]::ConvertTime($today, $moscow, [TimeZoneInfo]::Local).ToString("HH:mm")

$script = Join-Path $root "scripts\publish.ps1"
$action = New-ScheduledTaskAction -Execute "conhost.exe" `
    -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$script`"" `
    -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At $localTime
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew `
    -ExecutionTimeLimit (New-TimeSpan -Hours 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" `
    -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force `
    -Description "Price passport: daily publish ($MoscowTime MSK)" | Out-Null

$info = Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo
"Task '$TaskName': daily at $localTime local time = $MoscowTime MSK"
"Next run: $($info.NextRunTime)"
