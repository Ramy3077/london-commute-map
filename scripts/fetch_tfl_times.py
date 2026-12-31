#!/usr/bin/env python3
"""Ask TfL's Journey Planner for the journeys listed in a plan.

    python3 scripts/fetch_tfl_times.py --out-of-hours            # about 45 minutes
    python3 scripts/fetch_tfl_times.py --out-of-hours --dry-run  # say what it would do, ask nothing
    python3 scripts/fetch_tfl_times.py --out-of-hours --limit 20 # try a few first

--out-of-hours asks about arriving at 19:30 on a Friday and 14:00 on a Saturday.
Without it, the script does the first download: 09:00 on a Monday (already done).

What it does, and all it does:
  * GETs https://api.tfl.gov.uk/Journey/JourneyResults/... without a key, a login
    or any personal detail. It refuses redirects to any other site.
  * With --out-of-hours, first GETs https://api.tfl.gov.uk/Line/.../Status/... for
    the next four Fridays and Saturdays, at most 8 times, to pick the two days with
    the fewest planned closures.
  * Waits at least 1.25 s between requests. (TfL allows 50 a minute without a key.)
  * Makes at most 1,800 requests in total for each of the two downloads, with
    retries, closures and earlier runs included.
  * Writes only two files, in data/raw/: one line a journey, and a small state file
    (the dates asked about and the number of requests made). --out-of-hours has two
    of its own, tfl-out-of-hours.jsonl and tfl-out-of-hours-state.json, and never
    opens the first download's.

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
MIN_GAP = 1.25     # never faster than this, whatever is asked for
TRIES = 3          # for one journey, in one run
GIVE_UP = 6        # journeys failing in a row
TIMES = {"monday": "0900", "friday": "1930", "saturday": "1400"}
LINES = ("bakerloo,central,circle,district,hammersmith-city,jubilee,metropolitan,northern,piccadilly,victoria,waterloo-city,"
         "dlr,elizabeth,liberty,lioness,mildmay,suffragette,weaver,windrush")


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
    return monday == easter(monday.year) + dt.timedelta(days=1)


def easter(year):         # anonymous Gregorian method
    a = year % 19
    b, c = divmod(year, 100)
    e, f = divmod(b, 4)
    g = (8 * b + 13) // 25
    h = (19 * a + b - e - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * f + 2 * i - h - k) % 7
    n = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * n + 114, 31)
    return dt.date(year, month, day + 1)


def next_days(today, weekday, count=4):
    """The next few of a weekday, at least a week away, skipping Easter and the
    two weeks round Christmas."""
    day, out = today + dt.timedelta(days=7), []
    while len(out) < count:
        odd = (day.month == 12 and day.day >= 20) or (day.month == 1 and day.day <= 3)
        if day.weekday() == weekday and not odd and not 1 <= (easter(day.year) - day).days <= 2:
            out.append(day)
        day += dt.timedelta(days=1)
    return out


def closures(body):
    """Names of the lines with something planned, or None if the answer makes no sense."""
    if not isinstance(body, list) or not body:
        return None
    try:            # 10 is a good service and 18 is no issues
        return sorted(line["id"] for line in body if any(x["statusSeverity"] not in (10, 18) for x in line["lineStatuses"]))
    except (KeyError, TypeError):
        return None


def address(a, b, date, clock="0900"):
    point = lambda s: f"{s[1]:.5f},{s[2]:.5f}"
    query = urllib.parse.urlencode({"date": date, "time": clock, "timeIs": "Arriving", "journeyPreference": "LeastTime"})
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
                done.add((row["from"], row["to"], row.get("when", "monday")))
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
    ap.add_argument("--out-of-hours", action="store_true", help="Friday evening and Saturday afternoon, in files of their own")
    ap.add_argument("--dry-run", action="store_true", help="ask TfL nothing")
    ap.add_argument("--limit", type=int, default=MOST_REQUESTS, help="stop after this many requests in this run")
    ap.add_argument("--gap", type=float, default=1.25, help="seconds between requests (never under 1.25)")
    args = ap.parse_args(argv)
    gap = max(MIN_GAP, args.gap)

    today = today or dt.date.today()
    later = args.out_of_hours
    plan = json.loads((HERE / ("tfl_plan_out_of_hours.json" if later else "tfl_plan.json")).read_text(encoding="utf-8"))
    stations = plan["stations"]
    rows = out / ("tfl-out-of-hours.jsonl" if later else "tfl-journeys.jsonl")
    state_file = out / ("tfl-out-of-hours-state.json" if later else "tfl-state.json")
    if state_file.exists():
        state = json.loads(state_file.read_text())
    else:
        state = {"requests": 0} if later else {"date": a_monday(today).strftime("%Y%m%d"), "requests": 0}
    when = lambda j: j[3] if later else "monday"
    done, known = read_done(rows)
    todo = [j for j in plan["journeys"] if (stations[j[1]][0], stations[j[2]][0], when(j)) not in done]
    left = MOST_REQUESTS - state["requests"]
    print(f"{len(plan['journeys'])} journeys planned, {len(done)} already answered, {len(todo)} to go.")
    print(f"{state['requests']} of {MOST_REQUESTS} requests used. About {min(len(todo), left, args.limit) * (gap + 0.3) / 60:.0f} minutes.")
    choices = {d: next_days(today, n) for d, n in (("friday", 4), ("saturday", 5))} if later and "dates" not in state else {}
    dates = state.get("dates") or ({d: c[0].strftime("%Y%m%d") for d, c in choices.items()} if later else {"monday": state["date"]})
    for d, date in dates.items():
        print(f"Arriving {TIMES[d][:2]}:{TIMES[d][2:]} on {d.title()} {date}" + (", or a later one with fewer closures." if choices else "."))
    if args.dry_run:
        for d in dates:
            j = next((j for j in todo if when(j) == d), None)
            if j:
                print("First:", address(stations[j[1]], stations[j[2]], dates[d], TIMES[d]))
        return 0

    out.mkdir(parents=True, exist_ok=True)
    asked = failed = answered = 0
    last = None

    def ask(url):                                     # every request goes through here
        nonlocal last, asked
        if last is not None:
            sleep(max(0.0, gap - (time.monotonic() - last)))
        last = time.monotonic()
        state["requests"] += 1                        # counted before asking, so a crash can't lose one
        asked += 1
        state_file.write_text(json.dumps(state))
        return fetch(url)

    if choices:
        found = {}
        for d, days in choices.items():
            for day in days:
                if state["requests"] >= MOST_REQUESTS or asked >= args.limit:
                    print("Stopping before the days were chosen: request limit reached.")
                    return 0
                url = f"https://{HOST}/Line/{LINES}/Status/{day}/to/{day + dt.timedelta(days=1)}"
                status, body, _ = ask(url)
                shut = closures(body) if status == 200 else None
                found.setdefault(d, []).append((99 if shut is None else len(shut), day.strftime("%Y%m%d"), shut))
        best = {d: min(f, key=lambda x: x[:2]) for d, f in found.items()}
        dates = state["dates"] = {d: b[1] for d, b in best.items()}
        state["closures"] = {d: b[2] for d, b in best.items()}      # null: TfL didn't say
        state_file.write_text(json.dumps(state))
        for d, b in best.items():
            print(f"Chose {d.title()} {b[1]}. Lines with something planned: {'not known' if b[2] is None else ', '.join(b[2]) or 'none'}.")

    with rows.open("a", encoding="utf-8") as file:
        for j in todo:
            kind, a, b, d = j[0], stations[j[1]], stations[j[2]], when(j)
            for attempt in range(TRIES):
                if state["requests"] >= MOST_REQUESTS or asked >= args.limit:
                    print(f"Stopping: request limit reached. {answered} answered in this run.")
                    return 0
                status, body, wait = ask(address(a, b, dates[d], TIMES[d]))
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
            if later:
                row["when"] = d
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
