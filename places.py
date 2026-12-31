"""Builds data/places.json: what is known about each district besides its
journey times. The page weighs and shows whatever layers this file holds.

Every layer says where it came from, under which licence, for which period, and
at what area level. A district with no figure is left out of the layer, never
filled in: the page shows it as "no figure".

    python3 places.py
"""

import json
import math
import re
from pathlib import Path

ROOT = Path(__file__).parent
OGL = "Open Government Licence v3.0"
WALK_KM = 1.0       # straight line, roughly a 15 minute walk by street
DOUBT_SHARE = 0.25  # above this share of doubtful points, a district has no figure

# TfL lists replacement and night buses at some stations. They are not lines.
BUS = re.compile(r"^(N|SL|[A-Z])?\d+$")


def km(a, b):
    """Distance between two (lat, lng) points. Flat-earth is fine at 1 km."""
    dy = (a[0] - b[0]) * 111.2
    dx = (a[1] - b[1]) * 111.2 * math.cos(math.radians(51.5))
    return math.hypot(dx, dy)


def median(xs):
    xs = sorted(xs)
    n = len(xs)
    return xs[n // 2] if n % 2 else (xs[n // 2 - 1] + xs[n // 2]) / 2


def edge_km(p, bbox):
    """How far a point is inside the box that stations were collected for."""
    lat, lng = p
    return min(km(p, (bbox["north"], lng)) if lat < bbox["north"] else 0,
               km(p, (bbox["south"], lng)) if lat > bbox["south"] else 0,
               km(p, (lat, bbox["east"])) if lng < bbox["east"] else 0,
               km(p, (lat, bbox["west"])) if lng > bbox["west"] else 0)


def rail_lines(station):
    return {line for line in station["lines"] if not BUS.match(line)}


def fare_zone(text):
    """TfL writes a station on a boundary as "2/3" or "2+3". It counts as
    whichever zone is cheaper for the trip, so towards the centre, the lower."""
    zones = [int(z) for z in re.findall(r"\d+", text or "")]
    return min(zones) if zones else None


def nearest_zone(points, stations, bbox):
    """Per district: the zone of the station nearest to a typical point. A
    point nearer to the edge of the box than to any station is in doubt."""
    zoned = [(s["lat"], s["lng"], fare_zone(s["zone"])) for s in stations if fare_zone(s["zone"])]
    out = {}
    for code, pts in points.items():
        zones = []
        for p in pts:
            d, zone = min((km(p, (lat, lng)), z) for lat, lng, z in zoned)
            if d <= edge_km(p, bbox):
                zones.append(zone)
        if zones and len(pts) - len(zones) <= DOUBT_SHARE * len(pts):
            out[code] = sorted(zones)[(len(zones) - 1) // 2]
    return out


def station_access(points, stations, bbox):
    """Per district: share of points with a station in walking distance, and
    the number of lines a typical point can walk to.

    points: {code: [(lat, lng)]}. Stations outside the box are unknown. A point
    near its edge with a station in reach still counts as a yes, but one without
    could be wrong, and its line count may be short. A district gets no figure
    when too many of its points are in doubt."""
    walk, lines = {}, {}
    for code, pts in points.items():
        near = [[s for s in stations if km(p, (s["lat"], s["lng"])) <= WALK_KM] for p in pts]
        inside = [edge_km(p, bbox) >= WALK_KM for p in pts]
        sure = [bool(n) for n, i in zip(near, inside) if n or i]
        if pts and len(pts) - len(sure) <= DOUBT_SHARE * len(pts):
            walk[code] = round(100 * sum(sure) / len(sure))
        counts = [len(set().union(*map(rail_lines, n))) for n, i in zip(near, inside) if i]
        if counts and len(pts) - len(counts) <= DOUBT_SHARE * len(pts):
            lines[code] = median(counts)
    return walk, lines


def sample_points(base):
    """The journey sample points of each district, recovered from its outline
    in base.json, so this needs no geocoding and no network."""
    import h3
    from shapely.geometry import Point, Polygon

    from build import cells_in_bbox

    shapes = {c: [Polygon(r) for r in d["rings"]] for c, d in base["districts"].items()}
    out = {c: [] for c in shapes}
    for cell in cells_in_bbox(base["bbox"]):
        lat, lng = h3.cell_to_latlng(cell)
        # A ring drawn round another district contains its points too: the
        # smallest shape that holds the point is the one it belongs to.
        held = [(p.area, c) for c, ps in shapes.items() for p in ps if p.contains(Point(lng, lat))]
        if held:
            out[min(held)[1]].append((lat, lng))
    return out


def station_layers(base, points):
    walk, lines = station_access(points, base["stations"], base["bbox"])
    source = {
        "area": "postcode district", "source": "TfL StopPoint API, as shipped in data/base.json",
        "publisher": "Transport for London", "url": "https://tfl.gov.uk/info-for/open-data-users/",
        "licence": OGL, "period": "Station list built October 2026", "fetched": "2026-10-15",
        "caveat": "Counts Tube, DLR, Overground and Elizabeth line stations. Stations served only by "
                  "National Rail are not in the list, which undersells much of south-east London.",
        "short": "Stations served only by National Rail are not counted, so much of south-east London looks worse served than it is.",
    }
    return [
        {"id": "walk", "label": "TfL station within a walk", "ask": "A TfL station within a walk", "unit": "%",
         "better": "high", **source, "values": walk,
         "method": "Share of the district's sample points with a station within 1 km in a straight line "
                   "(very roughly 15 minutes on foot)."},
        {"id": "lines", "label": "TfL lines nearby", "ask": "Lines to fall back on", "unit": "lines",
         "better": "high", **source, "values": lines,
         "method": "Number of different lines within 1 km of a typical sample point in the district (median)."},
        {"id": "zone", "label": "Zone of nearest TfL station", "ask": "A lower fare zone", "unit": "zone",
         "better": "low", **source, "values": nearest_zone(points, base["stations"], base["bbox"]),
         "method": "Zone of the nearest station for a typical sample point. A station on a boundary counts as the lower zone."},
    ]


def main():
    base = json.loads((ROOT / "data/base.json").read_text())
    points = sample_points(base)
    layers = station_layers(base, points)
    (ROOT / "data/places.json").write_text(
        json.dumps({"districts": len(base["districts"]), "layers": layers}, separators=(",", ":")))
    for layer in layers:
        vs = sorted(layer["values"].values())
        print(f"{layer['id']:8} {len(vs)}/{len(base['districts'])} districts, "
              f"low {vs[0]}, median {median(vs)}, high {vs[-1]}")


if __name__ == "__main__":
    main()
