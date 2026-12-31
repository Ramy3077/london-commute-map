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


HEAD = ["1", "heading", "Time period", "Area name", "Rental price one bed", "Rental price  two bed",
        "Rental price three bed", "Rental price four or more bed"]


def test_rents_come_from_the_newest_month_and_gaps_stay_gaps():
    rents, month = places.latest_rents([
        ["1", "title", "Rents"], HEAD,
        ["1", "row", "46296", "Hackney", "1", "2", "3", "4"],
        ["1", "row", "46327", "Hackney", "2000.4", "2524", "[x]", ""]])
    assert (month.year, month.month) == (2026, 11)
    assert rents == {"HACKNEY": {"rentone": 2000, "renttwo": 2524}}
    layers = {x["id"]: x for x in places.rent_layers(rents, month, {"N4": [("HACKNEY", 50)], "EC3N": [("CITY OF LONDON", 90), ("HACKNEY", 10)]}, "2026-12-31")}
    assert layers["renttwo"]["values"] == {"N4": 2524} and layers["rentthree"]["values"] == {}
    assert layers["renttwo"]["boroughs"] == {"N4": [["Hackney", 100]]} and layers["renttwo"]["area"] == "borough"


def sale(price, type="F", category="A", outcode="E4", sector="9", borough="WALTHAM FOREST"):
    return {"price": str(price), "type": type, "category": category, "outcode": outcode, "sector": sector, "borough": borough}


def test_sales_are_counted_per_borough():
    rows = [sale(1, borough="HACKNEY")] * 3 + [sale(1, borough="CITY OF WESTMINSTER")]
    assert places.boroughs({"N4": rows, "X": []}) == {"N4": [("HACKNEY", 3), ("WESTMINSTER", 1)]}
    assert places.title("KENSINGTON AND CHELSEA") == "Kensington and Chelsea"


def test_a_split_district_gets_the_sales_weighted_rent():
    rents = {"NEWHAM": {"r": 1649}, "HACKNEY": {"r": 2025}, "WALTHAM FOREST": {"r": 1435}, "CITY OF LONDON": {}}
    # E20's real counts: 48 x 1649, 37 x 2025, 10 x 1435, over 95
    assert places.blend([("NEWHAM", 48), ("HACKNEY", 37), ("WALTHAM FOREST", 10)], rents, "r") == (
        1770, [["Newham", 51], ["Hackney", 39], ["Waltham Forest", 11]])
    # Under 5% is ignored, so the borough's own figure stands
    assert places.blend([("NEWHAM", 96), ("HACKNEY", 4)], rents, "r") == (1649, [["Newham", 96]])
    # A borough with no figure is left out, until it is over a quarter of the sales
    assert places.blend([("HACKNEY", 75), ("CITY OF LONDON", 25)], rents, "r") == (2025, [["Hackney", 75]])
    assert places.blend([("HACKNEY", 74), ("CITY OF LONDON", 26)], rents, "r") is None


def test_sector_codes_get_only_their_own_sales():
    base = {"districts": {"E49": {}, "E1": {}, "N9": {}}, "boundaries": {"E1": []}}
    got = places.by_district([sale(1), sale(2, sector="7"), sale(3, outcode="E1", sector="4")], base)
    assert {c: [r["price"] for r in rs] for c, rs in got.items()} == {"E49": ["1"], "E1": ["3"], "N9": []}


def test_few_sales_give_no_price_and_some_give_a_round_one():
    price = 412345
    layer = places.sale_layer("flat", "Flat", "F", {
        "None": [sale(price)] * 9 + [sale(price, "T")] * 50 + [sale(price, category="B")] * 50,
        "Thin": [sale(price)] * 10, "Edge": [sale(price)] * 29, "Good": [sale(price)] * 30}, "2026-12-31")
    assert layer["counts"] == {"None": 9, "Thin": 10, "Edge": 29, "Good": 30}
    assert layer["values"] == {"Thin": 410000, "Edge": 410000, "Good": 412000}
    assert "None" not in layer["middle"]


def square(x, y, size, clockwise=True):
    ring = [[x, y], [x, y + size], [x + size, y + size], [x + size, y], [x, y]]
    return ring if clockwise else ring[::-1]


def test_small_parks_and_holes_do_not_count():
    got = places.park_shapes({"sites": [
        {"name": "Big", "rings": [square(0, 0, 200), square(50, 50, 100, clockwise=False)]},
        {"name": "Small", "rings": [square(0, 0, 141)]},
        {"name": "Mostly hole", "rings": [square(0, 0, 200), square(5, 5, 190, clockwise=False)]}]})
    assert [(name, shape.area) for shape, name in got] == [("Big", 30000)]


def test_park_reach():
    from shapely.geometry import box
    parks = [(box(5000, 5000, 6000, 6000), "Green")]
    values, names = places.park_reach({
        "Beside": box(6010, 5000, 6490, 6000),
        "Far": box(8010, 5000, 8990, 6000),
        "Half": box(6010, 5010, 6990, 5990),
        "Around": box(4990, 4990, 6490, 6010),    # land inside the park is not counted
        "Edge": box(10, 5000, 400, 6000),         # a park just outside the data could be nearer
    }, parks, (0, 0, 10000, 10000))
    assert values["Beside"] == 100 and values["Around"] == 100 and values["Far"] == 0
    assert 45 <= values["Half"] <= 60
    assert "Edge" not in values and names["Beside"] == "Green" and "Far" not in names


def test_shipped_file_matches_the_code():
    root = Path(places.__file__).parent
    base = json.loads((root / "data/base.json").read_text())
    points = places.sample_points(base)
    assert len(points) == len(base["districts"]) and all(points.values())
    assert json.loads((root / "data/places.json").read_text())["layers"] == json.loads(
        json.dumps(places.official_layers(base) + places.station_layers(base, points)))
