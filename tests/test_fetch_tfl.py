import datetime as dt
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts"))
import fetch_tfl_times as f

LEG = {"mode": {"id": "tube"}, "duration": 9, "departureTime": "2027-01-11T08:40:00", "arrivalTime": "2027-01-11T08:49:00",
       "routeOptions": [{"name": "Victoria", "lineIdentifier": {"id": "victoria"}}],
       "departurePoint": {"naptanId": "A1", "commonName": "Brixton", "lat": 51.46, "lon": -0.11},
       "arrivalPoint": {"naptanId": "A2", "commonName": "Victoria", "lat": 51.49, "lon": -0.14},
       "path": {"lineString": "long", "stopPoints": [{"id": "A9", "name": "Pimlico"}, {"id": "A2", "name": "Victoria"}]}}
BODY = {"journeys": [{"duration": 14, "startDateTime": "2027-01-11T08:38:00", "arrivalDateTime": "2027-01-11T08:52:00",
                      "legs": [{"mode": {"id": "walking"}, "duration": 2}, LEG]}]}


def run(tmp_path, answers, *argv):
    asked, naps = [], []

    def fetch(url):
        asked.append(url)
        return answers(len(asked))
    code = f.main(list(argv), fetch=fetch, sleep=naps.append, out=tmp_path, today=dt.date(2026, 12, 31))
    file = tmp_path / "tfl-journeys.jsonl"
    return code, asked, naps, [json.loads(x) for x in file.read_text().splitlines()] if file.exists() else []


def test_keeps_times_and_stations_and_resumes(tmp_path):
    ok = lambda n: (200, BODY, 0)
    code, asked, naps, rows = run(tmp_path, ok, "--limit", "7")
    assert code == 0 and len(asked) == len(rows) == 7 and all(n <= 1.25 for n in naps) and len(naps) == 6
    leg = rows[0]["journeys"][0]["legs"][1]
    assert leg["via"] == ["A9", "A2"] and leg["line"] == "victoria" and leg["dep"] == "08:40"
    assert rows[0]["stops"]["A1"] == ["Brixton", 51.46, -0.11] and "stops" not in rows[1]
    with (tmp_path / "tfl-journeys.jsonl").open("a") as h:
        h.write('{"set":"train","from":"Br')           # cut short
    _, again, _, rows = run(tmp_path, ok, "--limit", "3")
    assert len(rows) == 10 and not set(asked) & set(again)
    assert len({(r["from"], r["to"]) for r in rows}) == 10


def test_only_ever_asks_tfl(tmp_path):
    _, asked, _, _ = run(tmp_path, lambda n: (200, BODY, 0), "--limit", "50")
    assert all(u.startswith("https://api.tfl.gov.uk/Journey/JourneyResults/") for u in asked)
    assert all("timeIs=Arriving" in u and "time=0900" in u and "date=20270111" in u for u in asked)


def test_never_exceeds_the_cap_even_when_failing(tmp_path):
    (tmp_path / "tfl-state.json").write_text(json.dumps({"date": "20270111", "requests": f.MOST_REQUESTS - 4}))
    code, asked, _, _ = run(tmp_path, lambda n: (500, None, 0))
    assert code == 0 and len(asked) == 4
    assert json.loads((tmp_path / "tfl-state.json").read_text())["requests"] == f.MOST_REQUESTS


def test_backs_off_and_gives_up(tmp_path):
    code, asked, naps, rows = run(tmp_path, lambda n: (429, None, 90))
    assert code == 1 and rows == [] and len(asked) == f.TRIES * f.GIVE_UP and naps.count(90) == 2 * f.GIVE_UP


def test_dry_run_asks_nothing(tmp_path):
    code, asked, _, _ = run(tmp_path / "none", lambda n: 1 / 0, "--dry-run")
    assert code == 0 and not asked and not (tmp_path / "none").exists()


def test_mondays():
    for start in range(800):
        today = dt.date(2026, 12, 1) + dt.timedelta(days=start)
        day = f.a_monday(today)
        assert day.weekday() == 0 and (day - today).days >= 7
    assert f.bank_holiday(dt.date(2027, 3, 29)) and f.bank_holiday(dt.date(2027, 5, 3)) and not f.bank_holiday(dt.date(2027, 1, 11))


def test_the_plan_keeps_its_test_secret():
    plan = json.loads((f.HERE / "tfl_plan.json").read_text())
    names = [s[0] for s in plan["stations"]]
    secret = set(plan["homes"]) | set(plan["hidden"])
    train = [(names[a], names[b]) for k, a, b in plan["journeys"] if k == "train"]
    assert not secret & {x for p in train for x in p}
    matrix = {(names[a], names[b]) for k, a, b in plan["journeys"] if k == "matrix"}
    assert matrix == {(h, p) for h in plan["homes"] for p in plan["places"] + plan["hidden"]}
    assert len({(a, b) for _, a, b in plan["journeys"]}) == len(plan["journeys"]) <= f.MOST_REQUESTS - 50


STATUS = lambda *shut: [{"id": x, "lineStatuses": [{"statusSeverity": 4 if x in shut else 10}]} for x in ("victoria", "northern", "dlr")]


def later(tmp_path, *argv, status=None, today=dt.date(2026, 12, 31)):
    asked, naps, clock = [], [], []

    def fetch(url):
        asked.append(url)
        if "/Status/" in url:
            return status(url) if status else (200, STATUS(*(["victoria"] if "2027-01-08/to" in url else [])), 0)
        return 200, BODY, 0
    code = f.main(["--out-of-hours", *argv], fetch=fetch, sleep=naps.append, out=tmp_path, today=today)
    file = tmp_path / "tfl-out-of-hours.jsonl"
    return code, asked, naps, [json.loads(x) for x in file.read_text().splitlines()] if file.exists() else []


def test_out_of_hours_picks_quiet_days_and_leaves_the_first_download_alone(tmp_path):
    for name in ("tfl-journeys.jsonl", "tfl-state.json"):
        (tmp_path / name).write_text("untouched, and not even JSON")
    code, asked, naps, rows = later(tmp_path, "--limit", "20")
    assert code == 0 and len(asked) == 20 and len(rows) == 12 and len(naps) == 19
    assert all(u.startswith("https://api.tfl.gov.uk/Line/") for u in asked[:8])
    state = json.loads((tmp_path / "tfl-out-of-hours-state.json").read_text())
    assert state == {"requests": 20, "dates": {"friday": "20270115", "saturday": "20270109"}, "closures": {"friday": [], "saturday": []}}
    for u, r in zip(asked[8:], rows):
        assert ("date=20270115" in u and "time=1930" in u) if r["when"] == "friday" else ("date=20270109" in u and "time=1400" in u)
    _, again, _, rows = later(tmp_path, "--limit", "4", today=dt.date(2027, 1, 3))      # same days, no second look
    assert len(rows) == 16 and not any("/Status/" in u for u in again) and not set(again) & set(asked)
    assert len({(r["from"], r["to"], r["when"]) for r in rows}) == 16
    for name in ("tfl-journeys.jsonl", "tfl-state.json"):
        assert (tmp_path / name).read_text() == "untouched, and not even JSON"


def test_out_of_hours_goes_on_when_closures_are_unknown(tmp_path):
    for answer in ((500, None, 0), (200, {"odd": 1}, 0), (200, [{"id": "x"}], 0)):
        out = tmp_path / str(answer[0]) / type(answer[1]).__name__
        code, _, _, rows = later(out, "--limit", "10", status=lambda u: answer)
        state = json.loads((out / "tfl-out-of-hours-state.json").read_text())
        assert code == 0 and len(rows) == 2 and state["dates"] == {"friday": "20270108", "saturday": "20270109"}
        assert state["closures"] == {"friday": None, "saturday": None}


def test_never_faster_than_a_request_every_1_25_seconds(tmp_path, monkeypatch):
    now, times = [0.0], []
    monkeypatch.setattr(f.time, "monotonic", lambda: now[0])

    def nap(s):
        now[0] += s

    def fetch(url):
        times.append(now[0])
        now[0] += 0.2
        return (200, STATUS(), 0) if "/Status/" in url else ((200, BODY, 0) if len(times) % 3 else (500, None, 0))
    f.main(["--out-of-hours", "--gap", "0", "--limit", "60"], fetch=fetch, sleep=nap, out=tmp_path, today=dt.date(2026, 12, 31))
    assert len(times) == 60 and min(b - a for a, b in zip(times, times[1:])) >= 1.25 - 1e-9


def test_days_are_ordinary_ones():
    assert f.easter(2027) == dt.date(2027, 3, 28) and f.easter(2028) == dt.date(2028, 4, 16)
    for start in range(500):
        today = dt.date(2026, 12, 1) + dt.timedelta(days=start)
        for n in (4, 5):
            days = f.next_days(today, n)
            assert all(d.weekday() == n and (d - today).days >= 7 for d in days)
            assert not {dt.date(2027, 3, 26), dt.date(2027, 3, 27), dt.date(2027, 1, 1), dt.date(2026, 12, 25)} & set(days)


def test_the_out_of_hours_plan_keeps_its_test_secret():
    plan, first = (json.loads((f.HERE / n).read_text()) for n in ("tfl_plan_out_of_hours.json", "tfl_plan.json"))
    names = [s[0] for s in plan["stations"]]
    learned = {(names[a], names[b]) for p in (plan, first) for k, a, b, *_ in p["journeys"] if k == "train"}
    assert not (set(plan["homes"]) | set(plan["hidden"])) & {x for p in learned for x in p}
    for when in ("friday", "saturday"):
        mine = [j for j in plan["journeys"] if j[3] == when]
        assert {(names[a], names[b]) for k, a, b, _ in mine if k == "matrix"} == {(h, p) for h in plan["homes"] for p in plan["places"] + plan["hidden"]}
        assert sum(j[0] == "train" for j in mine) == 507
    assert len({tuple(j[1:]) for j in plan["journeys"]}) == len(plan["journeys"]) <= f.MOST_REQUESTS - 50
