# One-time setup for the office PC. Run in PowerShell AS ADMINISTRATOR:
#   irm https://raw.githubusercontent.com/caqlishire/MyPorfolio/timeclock-dashboard/timeclock/setup_office_pc.ps1 | iex
#
# What it does (it only READS from the time clock, never changes it):
#   1. Gets the Cloudflare tunnel (shire.ink) running and makes it start/restart by itself
#   2. Installs Python if missing
#   3. Installs/updates the time clock dashboard in C:\TimeClock
#   4. Asks you for a dashboard password (first time only)
#   5. Opens port 8000 for Tailscale + office network only
#   6. Starts the dashboard now and every time you log in to Windows
#   7. Keeps the PC from sleeping (on mains power)

$ErrorActionPreference = "Stop"
$InstallDir = "C:\TimeClock"
$App = Join-Path $InstallDir "timeclock"
$ZipUrl = "https://github.com/caqlishire/MyPorfolio/archive/refs/heads/timeclock-dashboard.zip"

function Step($msg) { Write-Host "`n=== $msg ===" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "  OK  $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "  !!  $msg" -ForegroundColor Yellow }
function Refresh-Path {
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "Please run PowerShell as Administrator (right-click PowerShell > Run as administrator), then run this again." -ForegroundColor Red
    return
}
$summary = @()

# ---------------------------------------------------------------- 1. Cloudflare tunnel
Step "1/7 Cloudflare tunnel (shire.ink)"
$svc = Get-Service cloudflared -ErrorAction SilentlyContinue
if ($svc) {
    Set-Service cloudflared -StartupType Automatic
    sc.exe failure cloudflared reset= 86400 actions= restart/10000/restart/10000/restart/60000 | Out-Null
    if ($svc.Status -ne "Running") { Start-Service cloudflared } else { Restart-Service cloudflared }
    Start-Sleep -Seconds 5
    $svc = Get-Service cloudflared
    if ($svc.Status -eq "Running") {
        Ok "cloudflared is running and will start automatically with Windows."
        $summary += "Tunnel: cloudflared running. Check Cloudflare > Tunnels shows Healthy within a minute."
    } else {
        Warn "cloudflared service did not start (status: $($svc.Status))."
        $summary += "Tunnel: cloudflared did NOT start - send Claude a screenshot."
    }
} else {
    Warn "No cloudflared service found on this PC."
    Write-Host "  To install it: dash.cloudflare.com > Zero Trust > Networks > Tunnels > your tunnel > Configure > Windows."
    Write-Host "  Copy ONLY the long token (the text starting with eyJ...) from the install command shown there."
    $tok = Read-Host "  Paste the token here and press Enter (or just press Enter to skip)" -AsSecureString
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($tok))
    if ($plain) {
        $plain = ($plain -split "\s+" | Where-Object { $_ -like "eyJ*" } | Select-Object -First 1)
        if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
            winget install -e --id Cloudflare.cloudflared --accept-source-agreements --accept-package-agreements | Out-Null
            Refresh-Path
        }
        $cf = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
        if (-not $cf) { $cf = "C:\Program Files (x86)\cloudflared\cloudflared.exe" }
        & $cf service install $plain
        Start-Sleep -Seconds 5
        Set-Service cloudflared -StartupType Automatic -ErrorAction SilentlyContinue
        sc.exe failure cloudflared reset= 86400 actions= restart/10000/restart/10000/restart/60000 | Out-Null
        $summary += "Tunnel: cloudflared installed as a service. Check Cloudflare > Tunnels shows Healthy."
    } else {
        $summary += "Tunnel: skipped (no cloudflared service on this PC)."
    }
}

# ---------------------------------------------------------------- 2. Python
Step "2/7 Python"
Refresh-Path
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py -and $py.Source -like "*WindowsApps*") { $py = $null }   # Microsoft Store placeholder, not real Python
if (-not $py) {
    Write-Host "  Installing Python 3.12 (a few minutes)..."
    winget install -e --id Python.Python.3.12 --scope machine --accept-source-agreements --accept-package-agreements | Out-Null
    Refresh-Path
    $py = Get-Command python -ErrorAction SilentlyContinue
}
if (-not $py) { Write-Host "Python could not be installed automatically. Install it from python.org (tick 'Add Python to PATH') and run this again." -ForegroundColor Red; return }
$pyExe = $py.Source
Ok ("Python: " + (& $pyExe --version))

# ---------------------------------------------------------------- 3. Download dashboard
Step "3/7 Download / update the dashboard"
$tmp = Join-Path $env:TEMP ("timeclock_" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $tmp | Out-Null
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
Invoke-WebRequest $ZipUrl -OutFile "$tmp\tc.zip" -UseBasicParsing
Expand-Archive "$tmp\tc.zip" -DestinationPath $tmp -Force
$src = Get-ChildItem $tmp -Directory | Where-Object { Test-Path (Join-Path $_.FullName "timeclock\run_local.py") } | Select-Object -First 1
if (-not $src) { Write-Host "Download looked wrong - send Claude a screenshot." -ForegroundColor Red; return }
New-Item -ItemType Directory -Force $App | Out-Null
# Copy program files; never overwrite your settings or data (local.ini, timeclock.db, .secret_key)
robocopy (Join-Path $src.FullName "timeclock") $App /E /XF local.ini timeclock.db .secret_key dashboard.log /NFL /NDL /NJH /NJS /NP | Out-Null
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
Ok "Installed in $App"

# ---------------------------------------------------------------- 4. Settings
Step "4/7 Dashboard password"
$ini = Join-Path $App "local.ini"
if (Test-Path $ini) {
    Ok "Keeping existing settings in local.ini"
} else {
    do {
        $sec = Read-Host "  Choose a password for the dashboard (at least 8 characters)" -AsSecureString
        $pw = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
        if ($pw.Length -lt 8) { Warn "Too short, try again." }
    } while ($pw.Length -lt 8)
    $text = (Get-Content (Join-Path $App "local.example.ini") -Raw) -replace "admin_password = CHANGE-ME", ("admin_password = " + $pw)
    Set-Content -Path $ini -Value $text -Encoding ASCII
    Ok "Saved local.ini (clock 192.168.0.32:4370, comm key 0)"
}

Write-Host "  Installing dashboard requirements..."
& $pyExe -m pip install --quiet --disable-pip-version-check -r (Join-Path $App "requirements-local.txt")
Ok "Requirements installed"
# Remember exactly which Python has the requirements, for start_dashboard_windows.bat
Set-Content -Path (Join-Path $App "pyenv.cmd") -Value ('set "PY=' + $pyExe + '"') -Encoding ASCII

# ---------------------------------------------------------------- 5. Firewall
Step "5/7 Firewall"
if (-not (Get-NetFirewallRule -DisplayName "Time Clock Dashboard" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "Time Clock Dashboard" -Direction Inbound -Protocol TCP -LocalPort 8000 `
        -RemoteAddress 100.64.0.0/10,192.168.0.0/24 -Action Allow -Profile Any | Out-Null
}
Ok "Port 8000 open for Tailscale (100.x) and the office network only"

# ---------------------------------------------------------------- 6. Start now + at logon
Step "6/7 Start the dashboard"
$bat = Join-Path $App "start_dashboard_windows.bat"
$startup = [Environment]::GetFolderPath("Startup")
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $startup "Time Clock Dashboard.lnk"))
$lnk.TargetPath = $bat
$lnk.WorkingDirectory = $App
$lnk.WindowStyle = 7   # minimized
$lnk.Save()
Ok "Will start automatically when you log in to Windows"

$listening = Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue
if ($listening) {
    Ok "Dashboard already running - restart it (close its window and open the .bat) to use the update"
} else {
    Start-Process -FilePath $bat -WorkingDirectory $App -WindowStyle Minimized
    Start-Sleep -Seconds 8
}

# ---------------------------------------------------------------- 7. Power
Step "7/7 Keep the PC awake"
powercfg /change standby-timeout-ac 0 | Out-Null
Ok "PC will not sleep while plugged in"

# ---------------------------------------------------------------- Done
$tsIp = $null
try { $tsIp = (& tailscale ip -4 2>$null | Select-Object -First 1) } catch {}
if (-not $tsIp) { $tsIp = "<this PC's 100.x.x.x address from the Tailscale app>" }

Write-Host "`n============================================================" -ForegroundColor Green
Write-Host " DONE" -ForegroundColor Green
foreach ($s in $summary) { Write-Host " $s" }
Write-Host " Dashboard on this PC : http://localhost:8000"
Write-Host " From your phone      : http://${tsIp}:8000   (Tailscale on)"
Write-Host "============================================================" -ForegroundColor Green
Write-Host " Opening the dashboard in your browser..."
Start-Process "http://localhost:8000"
