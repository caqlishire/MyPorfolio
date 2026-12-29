"""Read-only connectivity test for the time clock.

Only calls read methods: get_device_name, get_serialnumber, get_users,
get_attendance. Does not call disable_device, clear_*, delete_*, set_*, etc.
"""
from zk import ZK

IP = "192.168.0.32"
PORT = 4370
COMM_KEY = 0


def try_connect(force_udp):
    zk = ZK(IP, port=PORT, timeout=10, password=COMM_KEY,
            force_udp=force_udp, ommit_ping=True)
    return zk.connect()


def main():
    conn = None
    for udp in (False, True):
        mode = "UDP" if udp else "TCP"
        try:
            print(f"Connecting via {mode}...")
            conn = try_connect(udp)
            print(f"Connected via {mode}\n")
            break
        except Exception as e:
            print(f"{mode} failed: {e!r}")
    if conn is None:
        print("Could not connect over TCP or UDP.")
        return

    try:
        print("Device name  :", conn.get_device_name())
        print("Serial number:", conn.get_serialnumber())
        users = conn.get_users()
        print("Users        :", len(users))
        punches = conn.get_attendance()
        print("Punches      :", len(punches))
        print("\nLast 5 punches:")
        for p in sorted(punches, key=lambda a: a.timestamp)[-5:]:
            print(f"  user_id={p.user_id}  time={p.timestamp}  "
                  f"status={p.status}  punch={p.punch}")
    finally:
        conn.disconnect()


if __name__ == "__main__":
    main()
