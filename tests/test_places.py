"""Tests for places.py: what is known about each district, and what is not."""

import json
from pathlib import Path

import places

BOX = {"north": 51.6, "south": 51.4, "west": -0.2, "east": 0.1}
MID = (51.5, -0.05)


def station(lat, lng, lines=("Jubilee",), zone="2"):
    return {"name": "S", "lat": lat, "lng": lng, "zone": zone, "lines": list(lines)}


def test_distance_is_right_at_walking_scale():
    assert abs(places.km((51.5, 0), (51.509, 0)) - 1.0) < 0.01
    assert abs(places.km((51.5, 0), (51.5, 0.01444)) - 1.0) < 0.01


def test_walk_and_lines():
    here, far = MID, (51.52, -0.05)
    walk, lines = places.station_access(
        {"X": [here, far]}, [station(51.501, -0.05, ["Jubilee", "DLR"]), station(51.499, -0.05, ["DLR"])], BOX)
    assert walk == {"X": 50}
    assert lines == {"X": 1}   # median of 2 and 0


def test_replacement_buses_are_not_lines():
    assert places.rail_lines(station(0, 0, ["DLR", "N550", "SL4", "D3", "129", "c2c", "Elizabeth line"])) == {
        "DLR", "c2c", "Elizabeth line"}


def test_no_station_near_the_edge_is_unknown_not_zero():
    edge = (51.4005, -0.05)
    walk, lines = places.station_access({"X": [edge]}, [station(*MID)], BOX)
    assert walk == {} and lines == {}
    # One that is known to be close is still a yes. Its line count may be short.
    walk, lines = places.station_access({"X": [edge]}, [station(51.403, -0.05)], BOX)
    assert walk == {"X": 100} and lines == {}


def test_a_district_with_no_points_has_no_figure():
    assert places.station_access({"X": []}, [station(*MID)], BOX) == ({}, {})
    assert places.nearest_zone({"X": []}, [station(*MID)], BOX) == {}


def test_boundary_stations_count_as_the_lower_zone():
    assert [places.fare_zone(z) for z in ("1", "2/3", "2+3", "", None)] == [1, 2, 2, None, None]
    assert places.nearest_zone({"X": [MID]}, [station(*MID, zone="3+4"), station(51.51, -0.05, zone="1")], BOX) == {"X": 3}


def test_shipped_file_matches_the_code():
    root = Path(places.__file__).parent
    base = json.loads((root / "data/base.json").read_text())
    points = places.sample_points(base)
    assert len(points) == len(base["districts"]) and all(points.values())
    assert json.loads((root / "data/places.json").read_text())["layers"] == json.loads(
        json.dumps(places.station_layers(base, points)))
