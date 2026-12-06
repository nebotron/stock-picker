"""List saved game sessions from Firebase, grouped by player (one browser = one playerId).

Reads need the database secret:  FIREBASE_DB_SECRET=... python3 scripts/list_sessions.py [--json out.json]
"""
import json, os, sys, urllib.request
from collections import defaultdict

URL = "https://inaturalist-9001d-default-rtdb.firebaseio.com/stockPickerGame/sessions.json"

def main():
    secret = os.environ.get("FIREBASE_DB_SECRET")
    if not secret:
        sys.exit("Set FIREBASE_DB_SECRET (reads are not public).")
    with urllib.request.urlopen(f"{URL}?auth={secret}") as r:
        sessions = json.load(r) or {}
    if "--json" in sys.argv:
        json.dump(sessions, open(sys.argv[sys.argv.index("--json") + 1], "w"), indent=1)

    by_player = defaultdict(list)
    for sid, s in sessions.items():
        by_player[s.get("playerId", "?")].append((sid, s))
    print(f"{len(sessions)} sessions from {len(by_player)} players\n")
    for pid, items in sorted(by_player.items(), key=lambda kv: -len(kv[1])):
        c = items[0][1].get("client") or {}
        label = c.get("label") or c.get("userAgent", "")[:50]
        where = ", ".join(x for x in (c.get("timeZone"), c.get("language"), c.get("screen")) if x)
        print(f"{pid}  {label}  {where}  ({len(items)} sessions)")
        for sid, s in sorted(items):
            p = s.get("result") or s.get("progress") or {}
            months = p.get("monthsPlayed", len(s.get("decisions") or []))
            pct = p.get("percentile")
            line = f"  {sid}  v{s.get('v')}  {s.get('status', '?'):9} start {s['settings'].get('startMonth')}  {months:>4} months"
            if p.get("netWorth") is not None:
                line += f"  ${p['netWorth']:.2f} vs all-cash ${p.get('investAllCash', 0):.2f}"
            if pct is not None:
                line += f"  pct {pct:.0f} ({p.get('grade')})"
            print(line)
        print()

main()
