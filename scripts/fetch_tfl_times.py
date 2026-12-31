#!/usr/bin/env python3
"""Ask TfL's Journey Planner for the journeys listed in tfl_plan.json.

    python3 scripts/fetch_tfl_times.py            # about 40 minutes
    python3 scripts/fetch_tfl_times.py --dry-run  # say what it would do, ask nothing
    python3 scripts/fetch_tfl_times.py --limit 5  # try five first

What it does, and all it does:
  * GETs https://api.tfl.gov.uk/Journey/JourneyResults/... and no other address,
    without a key, a login or any personal detail. It refuses redirects elsewhere.
  * Waits at least 1.25 s between requests. (TfL allows 50 a minute without a key.)
  * Makes at most 1,800 requests in total, retries and earlier runs included.
  * Writes only two files, in data/raw/: tfl-journeys.jsonl (one line a journey)
    and tfl-state.json (the date asked about and the number of requests made).

Stop it whenever you like and run it again: it carries on where it left off.
Needs Python 3.8 or later and nothing else.
"""

import argparse
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / "data" / "raw"
HOST = "api.tfl.gov.uk"
MOST_REQUESTS = 1800
MIN_GAP = 1.0      # never faster than this, whatever is asked for
TRIES = 3          # for one journey, in one run
GIVE_UP = 6        # journeys failing in a row


def a_monday(today):
    """A Monday at least a week away, so that every run of a long fetch asks about
    a future day, and not one of England's Monday bank holidays."""
    day = today + dt.timedelta(days=(7 - today.weekday()) % 7 or 7)
    if (day - today).days < 7:
        day += dt.timedelta(days=7)
    while bank_holiday(day):
        day += dt.timedelta(days=7)
    return day


def bank_holiday(monday):
    m, d = monday.month, monday.day
    if (m == 5 and (d <= 7 or d >= 25)) or (m == 8 and d >= 25):
        return True                                   # early May, spring, summer
    if (m == 12 and d >= 25) or (m == 1 and d <= 3):
        return True                                   # Christmas and New Year, with substitutes
    a = monday.year % 19                              # Easter Monday (anonymous Gregorian method)
    b, c = divmod(monday.year, 100)
    e, f = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - e - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * f + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * n + 114, 31)
    return monday == dt.date(monday.year, month, day + 1) + dt.timedelta(days=1)


def address(a, b, date):
    point = lambda s: f"{s[1]:.5f},{s[2]:.5f}"
    query = urllib.parse.urlencode({"date": date, "time": "0900", "timeIs": "Arriving", "journeyPreference": "LeastTime"})
    return f"https://{HOST}/Journey/JourneyResults/{point(a)}/to/{point(b)}?{query}"


class StayHere(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl)[:2] != ("https", HOST):
            raise urllib.error.HTTPError(newurl, code, "redirect to another site refused", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def get(url, opener=urllib.request.build_opener(StayHere)):
    """-> (status, parsed body or None, seconds TfL asked us to wait)"""
    request = urllib.request.Request(url, headers={"User-Agent": "journey-time-sampler/1.0", "Accept": "application/json"})
    try:
        with opener.open(request, timeout=45) as r:
            return r.status, json.loads(r.read().decode("utf-8")), 0
    except urllib.error.HTTPError as e:
        wait = str(e.headers.get("Retry-After") or "") if e.headers else ""
        return e.code, None, int(wait) if wait.isdigit() else 0
    except (OSError, ValueError) as e:          # no network, timed out, not JSON
        return f"{type(e).__name__}: {e}"[:120], None, 0


def slim(body, known):
    """Keep what teaches the model: times, lines, and the stations called at."""
    names = {}

    def stop(p):
        p = p or {}
        code = p.get("naptanId") or p.get("icsCode") or p.get("id") or p.get("commonName") or "?"
        if code not in known and p.get("lat") is not None:
            names[code] = [p.get("commonName") or "", round(p["lat"], 5), round(p["lon"], 5)]
        elif code not in known and code not in names and p.get("name"):
            names[code] = [p["name"]]
        return code

    journeys = []
    for j in body.get("journeys") or []:
        legs = []
        for leg in j.get("legs") or []:
            mode = (leg.get("mode") or {}).get("id") or "?"
            option = (leg.get("routeOptions") or [{}])[0] or {}
            line = (option.get("lineIdentifier") or {}).get("id") or option.get("name") or ""
            item = {"mode": mode, "min": leg.get("duration"), "dep": (leg.get("departureTime") or "")[11:16],
                    "arr": (leg.get("arrivalTime") or "")[11:16]}
            if mode != "walking":
                item["line"] = line
            if mode not in ("walking", "bus"):
                item["from"], item["to"] = stop(leg.get("departurePoint")), stop(leg.get("arrivalPoint"))
                item["via"] = [stop(s) for s in (leg.get("path") or {}).get("stopPoints") or []]
            legs.append(item)
        journeys.append({"min": j.get("duration"), "dep": (j.get("startDateTime") or "")[11:16],
                         "arr": (j.get("arrivalDateTime") or "")[11:16], "legs": legs})
    known.update(names)
    return journeys, names


def read_done(path):
    """Journeys already answered. A line cut short by a crash is dropped."""
    done, known, good = set(), set(), []
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            try:
                row = json.loads(line)
                done.add((row["from"], row["to"]))
            except (ValueError, KeyError, TypeError):
                continue
            known.update(row.get("stops") or {})
            good.append(line)
        text = "".join(g + "\n" for g in good)
        if text != path.read_text(encoding="utf-8"):
            path.write_text(text, encoding="utf-8")
    return done, known


def main(argv=None, fetch=get, sleep=time.sleep, out=OUT, today=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true", help="ask TfL nothing")
    ap.add_argument("--limit", type=int, default=MOST_REQUESTS, help="stop after this many requests in this run")
    ap.add_argument("--gap", type=float, default=1.25, help="seconds between requests (never under 1)")
    args = ap.parse_args(argv)
    gap = max(MIN_GAP, args.gap)

    plan = json.loads((HERE / "tfl_plan.json").read_text(encoding="utf-8"))
    stations = plan["stations"]
    rows, state_file = out / "tfl-journeys.jsonl", out / "tfl-state.json"
    state = json.loads(state_file.read_text()) if state_file.exists() else {"date": a_monday(today or dt.date.today()).strftime("%Y%m%d"), "requests": 0}
    done, known = read_done(rows)
    todo = [j for j in plan["journeys"] if (stations[j[1]][0], stations[j[2]][0]) not in done]
    left = MOST_REQUESTS - state["requests"]
    print(f"{len(plan['journeys'])} journeys planned, {len(done)} already answered, {len(todo)} to go.")
    print(f"Arriving 09:00 on {state['date']}. {state['requests']} of {MOST_REQUESTS} requests used. About {min(len(todo), left, args.limit) * (gap + 0.3) / 60:.0f} minutes.")
    if args.dry_run:
        if todo:
            print("First:", address(stations[todo[0][1]], stations[todo[0][2]], state["date"]))
        return 0

    out.mkdir(parents=True, exist_ok=True)
    asked = failed = answered = 0
    last = None
    with rows.open("a", encoding="utf-8") as file:
        for kind, a, b in todo:
            a, b = stations[a], stations[b]
            for attempt in range(TRIES):
                if state["requests"] >= MOST_REQUESTS or asked >= args.limit:
                    print(f"Stopping: request limit reached. {answered} answered in this run.")
                    return 0
                if last is not None:
                    sleep(max(0.0, gap - (time.monotonic() - last)))
                last = time.monotonic()
                state["requests"] += 1                # counted before asking, so a crash can't lose one
                asked += 1
                state_file.write_text(json.dumps(state))
                status, body, wait = fetch(address(a, b, state["date"]))
                if (status == 200 and isinstance(body, dict)) or status == 404:
                    break
                if attempt + 1 < TRIES:
                    sleep(min(300, max(wait, 60 if status == 429 else 5 * (attempt + 1))))
            else:
                failed += 1
                print(f"  no answer for {a[0]} to {b[0]}: {status}")
                if failed >= GIVE_UP:
                    print("Too many failures in a row. Nothing is lost; run it again later.")
                    return 1
                continue
            failed = 0
            journeys, names = slim(body or {}, known)
            row = {"set": kind, "from": a[0], "to": b[0], "journeys": journeys}   # none: TfL found no way
            if names:
                row["stops"] = names
            file.write(json.dumps(row, ensure_ascii=False, separators=(",", ":")) + "\n")
            file.flush()
            answered += 1
            if answered == 5 and not any(j["min"] for line in rows.read_text(encoding="utf-8").splitlines() for j in json.loads(line)["journeys"]):
                print("The first answers hold no journeys, so something is wrong. Stopping.")
                return 1
            if answered % 50 == 0:
                print(f"  {len(done) + answered} of {len(plan['journeys'])}", flush=True)
    print(f"Finished. {answered} answered in this run. Now commit data/raw/.")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        print("\nStopped. Run it again to carry on.")
