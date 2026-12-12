"""Built-in clock reader for "local mode".

When the dashboard runs on a PC that can reach the clock (on the office network,
or anywhere via Tailscale), it can read the clock itself - no separate sync
program and no cloud server needed. Enabled by setting CLOCK_IP.

Only READS from the clock; never changes or deletes anything on it.
"""
import logging
import threading

import db

log = logging.getLogger("timeclock.local_sync")


def read_clock(ip: str, port: int, comm_key: int, force_udp: bool) -> tuple[dict, list[dict], list[dict]]:
    from zk import ZK

    conn = ZK(ip, port=port, timeout=15, password=comm_key, force_udp=force_udp, ommit_ping=True).connect()
    try:
        def safe(fn):
            try:
                return str(fn() or "")
            except Exception:
                return ""
        device = {"sn": safe(conn.get_serialnumber) or ip, "name": safe(conn.get_device_name),
                  "firmware": safe(conn.get_firmware_version)}
        users = [{"user_id": str(u.user_id), "name": (u.name or "").strip()} for u in (conn.get_users() or [])]
        punches = [{"user_id": str(r.user_id), "ts": r.timestamp.strftime("%Y-%m-%d %H:%M:%S"),
                    "status": int(r.status or 0), "punch": int(r.punch or 0)}
                   for r in (conn.get_attendance() or [])]
    finally:
        conn.disconnect()
    return device, users, punches


class ClockSync:
    def __init__(self, engine, ip: str, port: int = 4370, comm_key: int = 0,
                 force_udp: bool = False, interval_minutes: float = 5, reader=read_clock):
        self.engine, self.ip, self.port, self.comm_key = engine, ip, port, comm_key
        self.force_udp, self.interval = force_udp, max(1.0, interval_minutes) * 60
        self.reader = reader
        self._wake = threading.Event()
        self._lock = threading.Lock()
        self._device = {"sn": ip, "name": "", "firmware": ""}

    def sync_once(self) -> int:
        with self._lock:
            try:
                device, users, punches = self.reader(self.ip, self.port, self.comm_key, self.force_udp)
            except Exception as e:
                log.error("Could not read clock at %s:%s - %s", self.ip, self.port, e)
                with self.engine.begin() as conn:
                    d = self._device
                    db.upsert_device(conn, self.engine, d["sn"], d["name"], d["firmware"],
                                     f"Could not read clock at {self.ip}: {e}"[:500])
                raise
            self._device = device
            with self.engine.begin() as conn:
                db.upsert_device(conn, self.engine, device["sn"], device["name"], device["firmware"], None)
                db.upsert_employees(conn, self.engine, users)
                inserted = 0
                for i in range(0, len(punches), 2000):
                    inserted += db.insert_punches(conn, self.engine, punches[i:i + 2000], device["sn"])
            log.info("Clock %s: %d employees, %d punches read, %d new", device["sn"], len(users), len(punches), inserted)
            return inserted

    def request_sync(self):
        """Ask the background loop to sync now (e.g. the dashboard's Refresh button)."""
        self._wake.set()

    def _loop(self):
        while True:
            try:
                self.sync_once()
            except Exception:
                pass  # already logged and shown on the dashboard
            self._wake.wait(self.interval)
            self._wake.clear()

    def start(self):
        threading.Thread(target=self._loop, name="clock-sync", daemon=True).start()
