"""Tests for the pure parts of build.py: no network, no TfL key."""

import json
from pathlib import Path

import h3
from shapely.geometry import Point, Polygon

import build

SMALL_BBOX = {"north": 51.53, "south": 51.50, "west": -0.10, "east": -0.06}
DEST = {"id": "x", "name": "Somewhere", "lat": 51.5178, "lng": -0.0823}


# ---------- hex generation ----------

def test_cells_cover_every_corner_and_centre():
    cells = set(build.cells_in_bbox(SMALL_BBOX, 8))
    for lat, lng in [(51.50, -0.10), (51.53, -0.06), (51.515, -0.08), (51.50, -0.06)]:
        assert h3.latlng_to_cell(lat, lng, 8) in cells


def test_cells_are_unique_sorted_valid_and_near_the_box():
    cells = build.cells_in_bbox(SMALL_BBOX, 8)
    assert cells == sorted(set(cells))
    assert all(h3.is_valid_cell(c) and h3.get_resolution(c) == 8 for c in cells)
    for c in cells:
        lat, lng = h3.cell_to_latlng(c)
        assert SMALL_BBOX["south"] - 0.02 <= lat <= SMALL_BBOX["north"] + 0.02
        assert SMALL_BBOX["west"] - 0.02 <= lng <= SMALL_BBOX["east"] + 0.02


def test_bigger_box_gives_more_cells():
    wide = dict(SMALL_BBOX, east=0.0)
    assert len(build.cells_in_bbox(wide, 8)) > len(build.cells_in_bbox(SMALL_BBOX, 8))


# ---------- direct-route classification ----------

def test_no_journeys_is_unreachable():
    assert build.classify_journeys([]) == {"any": 999, "direct": None, "via": []}


def test_single_leg_is_direct():
    r = build.classify_journeys([(25, ["Central"])])
    assert r == {"any": 25, "direct": 25, "via": ["Central"]}


def test_changes_are_not_direct():
    r = build.classify_journeys([(20, ["Northern", "Central"])])
    assert r == {"any": 20, "direct": None, "via": []}


def test_fastest_overall_can_differ_from_fastest_direct():
    r = build.classify_journeys([(20, ["Northern", "Central"]), (35, ["Bus 55"])])
    assert r["any"] == 20 and r["direct"] == 35 and r["via"] == ["Bus 55"]


def test_via_keeps_lines_within_ten_minutes_of_best_direct():
    r = build.classify_journeys([(30, ["Central"]), (40, ["Elizabeth line"]), (41, ["Bus 8"])])
    assert r["direct"] == 30
    assert r["via"] == ["Central", "Elizabeth line"]


def test_walk_only_journey_counts_as_direct_walk():
    r = build.classify_journeys([(12, [])])
    assert r["direct"] == 12 and r["via"] == ["Walk"]


def test_parse_journeys_skips_walking_and_names_buses():
    payload = {"journeys": [{"duration": 31, "legs": [
        {"mode": {"id": "walking"}},
        {"mode": {"id": "bus"}, "routeOptions": [{"name": "55"}]},
        {"mode": {"id": "tube"}, "routeOptions": [{"name": "Central"}]},
    ]}]}
    assert build._parse_journeys(payload) == [(31, ["Bus 55", "Central"])]


# ---------- cache-key invalidation ----------

def test_key_changes_with_destination_date_and_time():
    base = build.cache_key(DEST, "20261019", "0900")
    assert build.cache_key(dict(DEST, lat=51.53), "20261019", "0900") != base
    assert build.cache_key(dict(DEST, lng=-0.12), "20261019", "0900") != base
    assert build.cache_key(DEST, "20261026", "0900") != base
    assert build.cache_key(DEST, "20261019", "0830") != base


def test_key_ignores_label_and_id():
    base = build.cache_key(DEST, "20261019", "0900")
    assert build.cache_key(dict(DEST, name="Renamed", id="y"), "20261019", "0900") == base


def test_reset_keeps_cache_when_key_matches(tmp_path):
    d = tmp_path / "t"
    key = build.cache_key(DEST, "20261019", "0900")
    assert build.reset_if_stale(d, key) is False
    (d / "abc.json").write_text("{}")
    assert build.reset_if_stale(d, key) is False
    assert (d / "abc.json").exists()


def test_reset_clears_journeys_when_key_changes(tmp_path):
    d = tmp_path / "t"
    build.reset_if_stale(d, build.cache_key(DEST, "20261019", "0900"))
    (d / "abc.json").write_text("{}")
    new = build.cache_key(DEST, "20261026", "0900")
    assert build.reset_if_stale(d, new) is True
    assert not (d / "abc.json").exists()
    assert (d / ".key").read_text() == new


# ---------- postcode districts ----------

def test_outcode_does_not_swallow_the_sector_digit():
    # "E4 9AB" used to become "E49", and "E1 6AN" became Canning Town's "E16".
    cases = {"E4 9AB": "E4", "E1 6AN": "E1", "E16 1AA": "E16", "SE9 2BH": "SE9", "N1 5AA": "N1",
             "EC1A 1BB": "EC1A", "SW1V 2QQ": "SW1V", "N1C 4AG": "N1C", "E1W 3AA": "E1W"}
    assert {pc: build.outcode(pc) for pc in cases} == cases


def test_outcode_accepts_bare_districts_and_rejects_junk():
    assert [build.outcode(p) for p in ("E4", "EC1A", "nw10", "", "London", "E4 9", "E49AB")] == \
        ["E4", "EC1A", "NW10", "", "", "E4", "E4"]


# ---------- sample points outside their district ----------

SQUARE = [[[[51.50, -0.10], [51.52, -0.10], [51.52, -0.07], [51.50, -0.07]]]]


def test_stray_points_ignores_edges_and_small_shares():
    inside, edge, far = (51.51, -0.08), (51.51, -0.067), (51.55, -0.08)
    assert build.stray_points([inside, edge], SQUARE) is None
    assert build.stray_points([inside] * 4 + [far], SQUARE) is None
    assert build.stray_points([inside] * 3 + [far], SQUARE) == [1, 4]


def test_shipped_data_flags_every_district_with_many_strays():
    base = json.loads((Path(build.__file__).parent / "data/base.json").read_text())
    centres = [h3.cell_to_latlng(c) for c in build.cells_in_bbox(base["bbox"])]
    flags = {}
    for code, d in base["districts"].items():
        rings = [Polygon(r) for r in d["rings"]]
        points = [p for p in centres if any(r.contains(Point(p[1], p[0])) for r in rings)]
        if code in base["boundaries"]:
            flags[code] = build.stray_points(points, base["boundaries"][code])
    assert {c: f for c, f in flags.items() if f} == \
        {c: d["stray"] for c, d in base["districts"].items() if "stray" in d}
