"""Turn raw punches into shifts and worked hours.

Rules (simple and predictable):
- Repeat scans within DOUBLE_SCAN_SECONDS of the previous punch are ignored.
- Each employee's punches are paired in time order, across midnight: 1st = in, 2nd = out,
  3rd = in, ... A pair is one shift. Overnight shifts (e.g. 11:55 PM -> 8:25 AM) just work.
- A punch whose next punch is more than MAX_SHIFT_HOURS later has no matching out. It is a
  "missing punch" (adds no time), unless it is the latest punch and still within
  MAX_SHIFT_HOURS of now, in which case the person is clocked in right now.
  This also re-aligns the in/out order after a forgotten punch.
- A shift belongs to the date it started. Its name comes from the start time:
  Day 5:00-11:59, Evening 12:00-19:59, Overnight 20:00-4:59.
- The clock's own In/Out flag is not used: on this clock it follows the time of day, so an
  overnight worker's morning clock-out is often recorded as "In".
"""
from collections import defaultdict
from datetime import date, datetime, timedelta

DOUBLE_SCAN_SECONDS = 120
MAX_SHIFT_HOURS = 16
FMT = "%Y-%m-%d %H:%M:%S"
CAP = timedelta(hours=MAX_SHIFT_HOURS)


def _parse(ts: str) -> datetime:
    return datetime.strptime(ts, FMT)


def shift_name(start: datetime) -> str:
    h = start.hour
    if 5 <= h < 12:
        return "Day"
    if 12 <= h < 20:
        return "Evening"
    return "Overnight"


def dedupe(times: list[datetime]) -> list[datetime]:
    out: list[datetime] = []
    for t in sorted(times):
        if out and (t - out[-1]).total_seconds() < DOUBLE_SCAN_SECONDS:
            continue
        out.append(t)
    return out


def pair_shifts(times: list[datetime], now: datetime | None = None) -> list[dict]:
    """Pair one employee's punches into shifts. Returns dicts ready for JSON."""
    times = dedupe(times)
    shifts = []
    i = 0
    while i < len(times):
        start = times[i]
        end = times[i + 1] if i + 1 < len(times) and times[i + 1] - start <= CAP else None
        i += 2 if end else 1
        is_last = i >= len(times)
        open_ = end is None and is_last and now is not None and start <= now and now - start <= CAP
        if end:
            minutes = round((end - start).total_seconds() / 60)
        elif open_:
            minutes = round((now - start).total_seconds() / 60)
        else:
            minutes = 0
        shifts.append({
            "date": start.strftime("%Y-%m-%d"),
            "shift": shift_name(start),
            "start": start.strftime(FMT),
            "end": end.strftime(FMT) if end else None,
            "in": start.strftime("%H:%M"),
            "out": end.strftime("%H:%M") if end else None,
            "overnight": bool(end and end.date() != start.date()),
            "minutes": minutes,
            "open": open_,
            "missing": end is None and not open_,
        })
    return shifts


def summarize_day(day: str, shifts: list[dict]) -> dict:
    """One row per employee per date: the shifts that started that day."""
    punches = []
    for s in shifts:
        punches.append(s["in"])
        if s["out"]:
            punches.append(s["out"] + (" (+1)" if s["overnight"] else ""))
    last = shifts[-1]
    return {
        "date": day,
        "shifts": shifts,
        "shift": shifts[0]["shift"],
        "first_in": shifts[0]["in"],
        "last_out": last["out"],
        "last_out_next_day": last["overnight"],
        "punch_count": sum(2 if s["end"] else 1 for s in shifts),
        "minutes": sum(s["minutes"] for s in shifts),
        "missing_punch": any(s["missing"] for s in shifts),
        "clocked_in": any(s["open"] for s in shifts),
        "punches": punches,
    }


def day_summary(times: list[datetime], now: datetime | None = None) -> dict:
    """Summary for punches that all start on one day (kept for simple callers/tests)."""
    shifts = pair_shifts(times, now)
    if not shifts:
        return {"date": None, "shifts": [], "shift": None, "first_in": None, "last_out": None, "last_out_next_day": False,
                "punch_count": 0, "minutes": 0, "missing_punch": False, "clocked_in": False, "punches": []}
    return summarize_day(shifts[0]["date"], shifts)


def shifts_by_user(punch_rows: list[dict], now: datetime | None = None) -> dict[str, list[dict]]:
    times: dict[str, list[datetime]] = defaultdict(list)
    for r in punch_rows:
        times[r["user_id"]].append(_parse(r["ts"]))
    return {u: pair_shifts(t, now) for u, t in times.items()}


def build_report(punch_rows: list[dict], names: dict[str, str], now: datetime | None = None,
                 start: date | None = None, end: date | None = None) -> dict:
    """punch_rows: [{user_id, ts}] -> per-employee daily breakdown and totals.

    Pass punches from a few days before `start` and up to MAX_SHIFT_HOURS after `end`, so
    shifts that cross the range edges pair correctly; only shifts that start inside
    [start, end] are reported.
    """
    lo = start.isoformat() if start else ""
    hi = end.isoformat() if end else "9999"

    def label(u: str) -> str:
        return names.get(u) or f"Employee {u}"

    employees = []
    for user_id, shifts in shifts_by_user(punch_rows, now).items():
        by_day: dict[str, list[dict]] = defaultdict(list)
        for s in shifts:
            if lo <= s["date"] <= hi:
                by_day[s["date"]].append(s)
        if not by_day:
            continue
        days = [summarize_day(d, by_day[d]) for d in sorted(by_day)]
        employees.append({
            "user_id": user_id,
            "name": label(user_id),
            "days": days,
            "total_minutes": sum(d["minutes"] for d in days),
            "days_worked": len(days),
            "missing_punches": sum(1 for d in days if d["missing_punch"]),
        })
    employees.sort(key=lambda e: (e["name"].lower(), e["user_id"]))
    return {
        "employees": employees,
        "total_minutes": sum(e["total_minutes"] for e in employees),
    }


def build_live(punch_rows: list[dict], names: dict[str, str], now: datetime) -> list[dict]:
    """Who is on shift right now, and who worked today. One entry per known employee."""
    today = now.strftime("%Y-%m-%d")
    by_user = shifts_by_user(punch_rows, now)
    out = []
    for user_id in sorted(set(names) | set(by_user), key=lambda u: (names.get(u) or "").lower()):
        shifts = by_user.get(user_id, [])
        current = next((s for s in shifts if s["open"]), None)
        today_shifts = [s for s in shifts if s["date"] == today or (s["end"] or "")[:10] == today or s["open"]]
        status = "in" if current else ("done" if any(not s["missing"] for s in today_shifts) else "off")
        out.append({
            "user_id": user_id,
            "name": names.get(user_id) or f"Employee {user_id}",
            "status": status,
            "current": current,
            "today": today_shifts,
            "minutes_today": sum(s["minutes"] for s in today_shifts),
            "last_punch": max((s["end"] or s["start"] for s in shifts), default=None),
        })
    return out
