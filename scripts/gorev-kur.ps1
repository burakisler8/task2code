# Otomasyonu Windows Görev Zamanlayıcı'ya ekler: 5 dakikada bir "tick" çalışır.
# Todo'nun ne zaman kontrol edileceğini bu görev değil config.yaml belirler.
#   Kurmak   : powershell -ExecutionPolicy Bypass -File scripts\gorev-kur.ps1
#   Kaldırmak: powershell -ExecutionPolicy Bypass -File scripts\gorev-kur.ps1 -Kaldir
param([switch]$Kaldir)
$ErrorActionPreference = 'Stop'
$name = 'task2code'
$eski = 'TrelloGitLabOtomasyon'   # eski adla kurulmus görev varsa kaldırılır

if (Get-ScheduledTask -TaskName $eski -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName $eski -Confirm:$false }

if ($Kaldir) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Output "Kaldirildi: $name"
    exit 0
}

$root = Split-Path -Parent $PSScriptRoot
$node = (Get-Command node).Source
# conhost --headless: her 5 dakikada bir siyah pencere acilmasin.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless `"$node`" src\cli.js tick" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Hours 24)
Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Output "Kuruldu: $name (5 dakikada bir, oturumun acikken calisir)"
