"""Run the dashboard ON the office PC (local mode).

The dashboard reads the clock directly every few minutes and stores punches in a
local file (timeclock.db). Open it from anywhere through Tailscale:
    http://<office-PC-Tailscale-IP>:8000
"""
import configparser
import logging
import os
import secrets
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONFIG = HERE / "local.ini"


def main():
    if not CONFIG.exists():
        sys.exit("local.ini is missing. Copy local.example.ini to local.ini and fill it in.")
    cp = configparser.ConfigParser(interpolation=None)  # allow % in passwords
    cp.read(CONFIG)
    password = cp.get("dashboard", "admin_password", fallback="").strip()
    if len(password) < 8 or password.upper().startswith("CHANGE"):
        sys.exit("Set admin_password in local.ini (at least 8 characters).")
    port = cp.getint("dashboard", "port", fallback=8000)

    key_file = HERE / ".secret_key"  # keeps you logged in across restarts
    if not key_file.exists():
        key_file.write_text(secrets.token_hex(32))

    os.environ.update(
        ADMIN_PASSWORD=password,
        SECRET_KEY=key_file.read_text().strip(),
        COOKIE_SECURE="0",  # plain http; Tailscale already encrypts the connection
        DATABASE_URL="sqlite:///" + (HERE / "timeclock.db").as_posix(),
        CLOCK_IP=cp.get("clock", "ip"),
        CLOCK_PORT=cp.get("clock", "port", fallback="4370"),
        CLOCK_COMM_KEY=cp.get("clock", "comm_key", fallback="0"),
        CLOCK_FORCE_UDP="1" if cp.getboolean("clock", "force_udp", fallback=False) else "0",
        SYNC_MINUTES=cp.get("dashboard", "sync_minutes", fallback="5"),
    )

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(), logging.FileHandler(HERE / "dashboard.log", encoding="utf-8")])
    try:
        ts_ip = subprocess.run(["tailscale", "ip", "-4"], capture_output=True, text=True, timeout=5).stdout.split()[0]
    except Exception:
        ts_ip = "<Tailscale IP of this PC>"
    print("\n" + "=" * 60)
    print(" Time Clock dashboard is running. Keep this window open.")
    print(f"   On this PC:          http://localhost:{port}")
    print(f"   From your phone:     http://{ts_ip}:{port}   (Tailscale on)")
    print("=" * 60 + "\n")

    import uvicorn
    uvicorn.run("main:app", app_dir=str(HERE / "server"), host="0.0.0.0", port=port, log_level="warning")


if __name__ == "__main__":
    main()
