"""Run the time clock dashboard on this PC, together with the clock sync, in one window.

  .venv\\Scripts\\python.exe run_dashboard.py             dashboard + clock sync every few minutes
  .venv\\Scripts\\python.exe run_dashboard.py --no-sync   dashboard only
  .venv\\Scripts\\python.exe run_dashboard.py --lan       also reachable from phones on the office Wi-Fi

Then open http://localhost:8000. The login password is in server\\local.env
(created on first run; change ADMIN_PASSWORD there and restart to pick your own).

The sync only READS from the clock (see agent\\sync_agent.py). Data is stored in
server\\timeclock.db on this PC; nothing is sent anywhere else.
"""
import argparse
import logging
import os
import secrets
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER = ROOT / "server"
AGENT = ROOT / "agent"
SETTINGS = SERVER / "local.env"
PORT = 8000
log = logging.getLogger("dashboard")


def load_settings() -> dict:
    vals: dict[str, str] = {}
    if SETTINGS.exists():
        for line in SETTINGS.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                k, v = line.split("=", 1)
                vals[k.strip()] = v.strip()
    changed = False
    for key, nbytes in (("ADMIN_PASSWORD", 9), ("AGENT_KEY", 32), ("SECRET_KEY", 32)):
        if not vals.get(key):
            vals[key] = secrets.token_urlsafe(nbytes)
            changed = True
    if changed:
        SETTINGS.write_text(
            "# Local dashboard settings (keep this file private).\n"
            "# ADMIN_PASSWORD is the dashboard login. Change it and restart to use your own.\n"
            + "".join(f"{k}={v}\n" for k, v in vals.items()),
            encoding="utf-8",
        )
    return vals


def wait_for_server(url: str, timeout: float = 30):
    end = time.time() + timeout
    while time.time() < end:
        try:
            urllib.request.urlopen(f"{url}/healthz", timeout=2)
            return True
        except Exception:
            time.sleep(0.5)
    return False


def sync_loop(server_url: str, agent_key: str):
    sys.path.insert(0, str(AGENT))
    import sync_agent  # noqa: E402

    # Keep the local dashboard's sync position separate from any cloud sync.
    sync_agent.STATE_FILE = SERVER / "sync_state.json"
    cfg = sync_agent.load_config(AGENT / "config.ini")
    cfg.update(url=server_url, agent_key=agent_key)

    if not wait_for_server(server_url):
        log.error("Dashboard did not start; clock sync not running.")
        return
    log.info("Clock sync started: reading %s every %d minutes (read-only).", cfg["ip"], cfg["interval"])
    while True:
        try:
            sync_agent.sync_once(cfg)
        except Exception as e:
            log.error("Sync failed: %s", e)
            sync_agent.report_error(cfg, f"Could not read clock: {e}")
        time.sleep(cfg["interval"] * 60)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--no-sync", action="store_true", help="don't read the clock, just serve the dashboard")
    ap.add_argument("--lan", action="store_true", help="listen on the office network, not just this PC")
    ap.add_argument("--port", type=int, default=PORT)
    ap.add_argument("--tunnel", action="store_true", help="also run the Cloudflare tunnel that serves https://shire.ink")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s",
                        handlers=[logging.StreamHandler(),
                                  logging.FileHandler(ROOT / "dashboard.log", encoding="utf-8")])
    s = load_settings()
    os.environ.update(
        ADMIN_PASSWORD=s["ADMIN_PASSWORD"], AGENT_KEY=s["AGENT_KEY"], SECRET_KEY=s["SECRET_KEY"],
        # Secure cookies work on https://shire.ink and on http://localhost; plain-http LAN access needs them off.
        COOKIE_SECURE="0" if args.lan else "1", DATABASE_URL=f"sqlite:///{(SERVER / 'timeclock.db').as_posix()}",
    )
    sys.path.insert(0, str(SERVER))
    import uvicorn
    import main as server  # noqa: E402  (reads the environment above)

    local_url = f"http://127.0.0.1:{args.port}"
    if not args.no_sync:
        threading.Thread(target=sync_loop, args=(local_url, s["AGENT_KEY"]), daemon=True).start()

    tunnel = None
    if args.tunnel:
        exe = shutil.which("cloudflared") or r"C:\Program Files (x86)\cloudflared\cloudflared.exe"
        tunnel = subprocess.Popen([exe, "tunnel", "--loglevel", "warn", "run", "timeclock"])
        log.info("Cloudflare tunnel started: https://shire.ink")

    log.info("Dashboard: http://localhost:%d  (password: see %s)", args.port, SETTINGS)
    try:
        uvicorn.run(server.app, host="0.0.0.0" if args.lan else "127.0.0.1", port=args.port, log_level="warning")
    finally:
        if tunnel:
            tunnel.terminate()


if __name__ == "__main__":
    main()
