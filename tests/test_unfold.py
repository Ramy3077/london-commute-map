"""Checks on the published unfold data: that the warp is real, that it never
folds, that the stated error is the actual error, and that every surprise can
be found again from the original commute data by a separate route."""

import itertools
import json
import math
from pathlib import Path

import numpy as np
import pytest

import unfold_warp as uw

DATA = Path(__file__).parent.parent / "data"
load = lambda n: json.loads((DATA / f"{n}.json").read_text())
W, BASE, DESTS = load("unfold-warp"), load("base"), load("destinations")
TIMES = [load(d["id"])["districts"] for d in DESTS]
PLACES = {p["id"]: p for p in W["places"]}
CELLS = uw.cells_xy(BASE)
SHEET = uw.Sheet(**W["sheet"])
C = [np.array(d["warp"]).reshape(-1, 2) for d in W["dests"]]
K = W["km_per_min"]
X, Y = (g.ravel() for g in np.meshgrid(np.arange(W["rect"][0], W["rect"][2], 0.1),
                                       np.arange(W["rect"][1], W["rect"][3], 0.1)))
GRAD = [np.stack([SHEET.matrix(X, Y, 1, 0) @ c, SHEET.matrix(X, Y, 0, 1) @ c]) for c in C]
IDENT = np.stack([np.tile([1.0, 0.0], (len(X), 1)), np.tile([0.0, 1.0], (len(X), 1))])
STATES = [IDENT] + GRAD


def least_area(weights):
    """Smallest local area factor of a blend. Zero or less means a fold."""
    a, b = sum(w * s for w, s in zip(weights, STATES))
    return (a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]).min()


def drawn(code, k):
    return float(np.median(np.hypot(*(SHEET.matrix(*CELLS[code].T) @ C[k]).T)) / K)


# ---------- the warp ----------

def test_times_are_the_shipped_ones():
    assert set(PLACES) == set(BASE["districts"])
    for code, p in PLACES.items():
        assert p["t"] == [t[code][0] for t in TIMES]


@pytest.mark.parametrize("k", range(4))
def test_station_is_the_origin(k):
    d = W["dests"][k]
    assert d["id"] == DESTS[k]["id"]
    assert np.hypot(*(SHEET.matrix([d["x"]], [d["y"]]) @ C[k])[0]) < 0.005


@pytest.mark.parametrize("k", range(4))
def test_published_error_is_the_actual_error(k):
    e = np.array([abs(drawn(c, k) - TIMES[k][c][0]) for c in PLACES])
    said = W["dests"][k]["error"]
    assert said["median"] == pytest.approx(np.median(e), abs=0.06)
    assert said["p90"] == pytest.approx(np.quantile(e, 0.9), abs=0.11)
    assert said["max"] == pytest.approx(e.max(), abs=0.11)
    assert np.median(e) < 1.5 and np.quantile(e, 0.9) < 4


@pytest.mark.parametrize("k", range(4))
def test_time_map_beats_geography(k):
    """The point of the exercise: distance on the sheet tracks time far better
    than distance on the ground does."""
    d = W["dests"][k]
    t = np.array([TIMES[k][c][0] for c in PLACES], float)
    ground = np.array([math.hypot(p["cx"] - d["x"], p["cy"] - d["y"]) for p in PLACES.values()])
    ground *= (ground * t).sum() / (ground**2).sum()  # best possible single scale
    on_sheet = np.array([drawn(c, k) for c in PLACES])
    assert np.abs(on_sheet - t).mean() < 0.35 * np.abs(ground - t).mean()


@pytest.mark.parametrize("k", range(4))
def test_no_fold_from_geography_to_time(k):
    for s in (*np.linspace(0, 1, 21), 1.01, 1.02):  # 1.02 is the overshoot
        w = [1 - s, 0, 0, 0, 0]
        w[k + 1] = s
        assert least_area(w) > 0.03


@pytest.mark.parametrize("a,b", list(itertools.permutations(range(1, 5), 2)))
def test_no_fold_between_destinations(a, b):
    """The same path core.js takes: `passage` with BREATH = 0.6."""
    h = 0.6
    for s in (*np.linspace(0, 1, 21), 1.02):
        w = np.zeros(5)
        m = 2 * s * (1 - s)
        w[a] += (1 - s) ** 2 + m * (1 - h) / 2
        w[b] += s**2 + m * (1 - h) / 2
        w[0] += m * h
        assert w.sum() == pytest.approx(1)
        assert least_area(w) > 0.03


@pytest.mark.parametrize("k", range(4))
def test_rings_become_circles(k):
    for minutes, lines in W["dests"][k]["rings"]:
        for line in lines:
            q = np.array(line)
            r = np.hypot(*(SHEET.matrix(*q.T) @ C[k]).T) / K
            assert np.abs(r - minutes).max() < 0.25


def test_held_out_districts_are_predicted():
    """The surface, fitted without a fifth of the districts, still knows them."""
    codes = sorted(CELLS)[::5]
    c = uw.fit_field(BASE, DESTS[0], load(DESTS[0]["id"]), skip=codes)
    e = [abs(np.median(SHEET.matrix(*CELLS[q].T) @ c) - TIMES[0][q][0]) for q in codes]
    assert np.mean(e) < 4


# ---------- the surprises, from the original data and nothing else ----------

BIG = [c for c in PLACES if len(CELLS[c]) >= 2]
MID = {c: CELLS[c].mean(axis=0) for c in BIG}
HOME = [np.array([float(v) for v in uw.project(d["lat"], d["lng"])]) for d in DESTS]
S = {s["kind"]: s for s in W["surprises"]}
time = lambda c, k: TIMES[k][c][0]
far = lambda c, k: float(np.hypot(*(MID[c] - HOME[k])))
touching = lambda a, b: min(np.hypot(*(p - q)) for p in CELLS[a] for q in CELLS[b]) < 1.15


def test_neighbours_differ_most():
    s = S["neighbours"]
    a, b = s["places"]
    assert time(b, s["dest"]) - time(a, s["dest"]) == s["gap"]
    assert touching(a, b)
    assert drawn(b, s["dest"]) > drawn(a, s["dest"]) + 5
    for p, q in itertools.combinations(BIG, 2):
        if np.hypot(*(MID[p] - MID[q])) <= 2.5 and touching(p, q):
            for k in range(4):
                if (time(p, k) - time(q, k)) * (drawn(p, k) - drawn(q, k)) > 0:
                    assert abs(time(p, k) - time(q, k)) <= s["gap"]


def test_farther_but_faster():
    s = S["farther-faster"]
    (f, n), k = s["places"], s["dest"]
    assert time(f, k) <= time(n, k) - 5
    assert drawn(f, k) < drawn(n, k)
    assert far(f, k) / far(n, k) == pytest.approx(s["ratio"], abs=0.051)
    assert far(f, k) / far(n, k) > 1.95  # the page says twice


def test_slowest_ground():
    s = S["slowest"]
    c, k = s["places"][0], s["dest"]
    pace = lambda c, k: far(c, k) / time(c, k) * 60
    assert pace(c, k) == pytest.approx(s["kmh"], abs=0.051)
    assert pace(c, k) == min(pace(q, j) for q in BIG for j in range(4) if far(q, j) > 2)


def test_most_even_place():
    s = S["even"]
    spread = {c: max(time(c, k) for k in range(4)) - min(time(c, k) for k in range(4)) for c in BIG}
    assert spread[s["places"][0]] == s["spread"] == min(spread.values())
    assert sorted(spread.values())[1] > s["spread"]  # no tie
