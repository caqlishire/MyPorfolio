# Reset the Time Clock dashboard password on this PC. Run in PowerShell AS ADMINISTRATOR:
#   irm https://raw.githubusercontent.com/caqlishire/MyPorfolio/timeclock-dashboard/timeclock/reset_password.ps1 | iex
#
# 1. Finds the dashboard(s) running on this PC and where their password is set
# 2. Asks you for a new password and saves it (a .bak copy of the old file is kept)
# 3. Restarts the dashboard so the new password works

$ErrorActionPreference = "Stop"
function Step($m) { Write-Host "`n=== $m ===" -ForegroundColor Cyan }

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Write-Host "Please run PowerShell as Administrator, then run this again." -ForegroundColor Red; return }

# ------------------------------------------------------------ running dashboards
Step "Dashboards running on this PC"
$procs = @{}
Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^pythonw?\.exe$|^py\.exe$|^uvicorn' } | ForEach-Object { $procs[[int]$_.ProcessId] = $_ }
$running = @()
foreach ($c in (Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue)) {
    $p = $procs[[int]$c.OwningProcess]
    if ($p -and ($running.ProcessId -notcontains $p.ProcessId)) {
        $running += [pscustomobject]@{ Port = $c.LocalPort; ProcessId = $p.ProcessId; CommandLine = $p.CommandLine; Exe = $p.ExecutablePath }
    }
}
if ($running.Count -eq 0) { Write-Host "  No Python web server is running right now." -ForegroundColor Yellow }
foreach ($r in $running) {
    $ok = $false
    try { $ok = (Invoke-WebRequest "http://127.0.0.1:$($r.Port)/healthz" -UseBasicParsing -TimeoutSec 3).StatusCode -eq 200 } catch {}
    Write-Host ("  Port {0}  PID {1}  {2}" -f $r.Port, $r.ProcessId, $(if ($ok) { "[Time Clock dashboard]" } else { "" }))
    Write-Host ("     " + $r.CommandLine)
}

# ------------------------------------------------------------ where passwords are set
Step "Password settings found"
$roots = @("C:\TimeClock", $env:USERPROFILE, "C:\") | Where-Object { Test-Path $_ }
$files = @()
foreach ($root in $roots) {
    $depth = 6; if ($root -eq "C:\") { $depth = 2 }
    $found = Get-ChildItem -Path $root -Recurse -Depth $depth -File -Force -ErrorAction SilentlyContinue -Include local.ini, .env, *.env |
        Where-Object { $_.FullName -notmatch '\\(AppData|node_modules|\.git|site-packages|Windows)\\' }
    foreach ($f in $found) {
        $hit = Select-String -Path $f.FullName -Pattern '^\s*(admin_password\s*=|ADMIN_PASSWORD\s*=)' -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($hit -and ($files.FullName -notcontains $f.FullName)) { $files += $f }
    }
}
$envPw = @([Environment]::GetEnvironmentVariable("ADMIN_PASSWORD", "Machine"), [Environment]::GetEnvironmentVariable("ADMIN_PASSWORD", "User")) | Where-Object { $_ }
if ($envPw) { Write-Host "  NOTE: an ADMIN_PASSWORD Windows environment variable is also set (it may override files)." -ForegroundColor Yellow }

if ($files.Count -eq 0) {
    Write-Host "  No password setting found. Send Claude a screenshot of this window." -ForegroundColor Red
    return
}
for ($i = 0; $i -lt $files.Count; $i++) {
    $dir = $files[$i].DirectoryName
    $inUse = $running | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$dir*" }
    $tag = ""; if ($inUse) { $tag = "  <-- used by the running dashboard on port $($inUse[0].Port)" }
    Write-Host ("  [{0}] {1}  (changed {2}){3}" -f ($i + 1), $files[$i].FullName, $files[$i].LastWriteTime, $tag)
}

# ------------------------------------------------------------ choose + new password
$choice = Read-Host "`nType the number to reset, or A for all of them"
if ($choice -match '^[Aa]$') { $targets = $files }
elseif ($choice -match '^\d+$' -and [int]$choice -ge 1 -and [int]$choice -le $files.Count) { $targets = @($files[[int]$choice - 1]) }
else { Write-Host "Nothing changed." ; return }

do {
    $s1 = Read-Host "New password (at least 8 characters)" -AsSecureString
    $s2 = Read-Host "Type it again" -AsSecureString
    $p1 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s1))
    $p2 = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($s2))
    if ($p1 -ne $p2) { Write-Host "  They don't match, try again." -ForegroundColor Yellow }
    elseif ($p1.Length -lt 8) { Write-Host "  Too short, try again." -ForegroundColor Yellow }
    elseif ($p1 -notmatch '^[\x21-\x7E]+$') { Write-Host "  Use only letters, numbers and symbols (no spaces or accents)." -ForegroundColor Yellow; $p1 = "" }
} while ($p1 -ne $p2 -or $p1.Length -lt 8)

foreach ($f in $targets) {
    Copy-Item $f.FullName ($f.FullName + ".bak") -Force
    $lines = Get-Content $f.FullName
    $lines = $lines | ForEach-Object {
        if ($_ -match '^\s*admin_password\s*=') { "admin_password = $p1" }
        elseif ($_ -match '^\s*ADMIN_PASSWORD\s*=') { "ADMIN_PASSWORD=$p1" }
        else { $_ }
    }
    Set-Content -Path $f.FullName -Value $lines -Encoding ASCII
    Write-Host "  Saved new password in $($f.FullName)" -ForegroundColor Green
}

# ------------------------------------------------------------ restart
Step "Restarting the dashboard"
foreach ($f in $targets) {
    $dir = $f.DirectoryName
    $procsHere = $running | Where-Object { $_.CommandLine -and $_.CommandLine -like "*$dir*" }
    if (-not $procsHere -and $running.Count -eq 1) { $procsHere = $running }   # the only running dashboard
    foreach ($r in $procsHere) { Stop-Process -Id $r.ProcessId -Force -ErrorAction SilentlyContinue }
    Start-Sleep -Seconds 2
    $bat = Join-Path $dir "start_dashboard_windows.bat"
    if (Test-Path $bat) {
        Start-Process -FilePath $bat -WorkingDirectory $dir -WindowStyle Minimized
        Write-Host "  Started $bat" -ForegroundColor Green
    } elseif ($procsHere) {
        foreach ($r in $procsHere) {
            $argList = $r.CommandLine.Substring($r.CommandLine.IndexOf(" ") + 1)
            Start-Process -FilePath $r.Exe -ArgumentList $argList -WorkingDirectory $dir -WindowStyle Minimized
            Write-Host "  Restarted: $($r.CommandLine)" -ForegroundColor Green
        }
    } else {
        Write-Host "  Couldn't find how to start the dashboard in $dir - restart it the way you normally do (or restart the PC)." -ForegroundColor Yellow
    }
}
Start-Sleep -Seconds 6
Write-Host "`nDone. Open https://shire.ink and sign in with the NEW password." -ForegroundColor Green
Write-Host "If it still says wrong password, send Claude a screenshot of this whole window."
