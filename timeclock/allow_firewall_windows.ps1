# Run once in PowerShell AS ADMINISTRATOR.
# Lets your phone (via Tailscale) and office computers open the dashboard on port 8000.
New-NetFirewallRule -DisplayName "Time Clock Dashboard" -Direction Inbound -Protocol TCP -LocalPort 8000 `
  -RemoteAddress 100.64.0.0/10,192.168.0.0/24 -Action Allow -Profile Any
