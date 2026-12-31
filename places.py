"""Builds data/places.json: what is known about each district besides its
journey times. The page weighs and shows whatever layers this file holds.

Every layer says where it came from, under which licence, for which period, and
at what area level. A district with no figure is left out of the layer, never
filled in: the page shows it as "no figure".

    python3 places.py

The official figures come from data/raw/, which scripts/fetch_open_data.py fills.
"""

import csv
import json
import math
import re
from collections import Counter
from datetime import date, timedelta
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


# ---------- rents, by borough ----------

HOMES = [("rentone", "one bed", "1-bed rent"), ("renttwo", "two bed", "2-bed rent"),
         ("rentthree", "three bed", "3-bed rent"), ("rentfour", "four or more bed", "4-bed or larger rent")]


def raw(name):
    with open(ROOT / "data/raw" / name, encoding="utf-8", newline="") as f:
        return list(csv.reader(f))


def latest_rents(rows):
    """{borough: {layer id: pounds a month}} for the newest month, and the month."""
    head = next(r for r in rows if r[1] == "heading" and "Area name" in r)
    head = [" ".join(h.split()).lower() for h in head]
    when, name = head.index("time period"), head.index("area name")
    body = [r for r in rows if r[1] == "row"]
    newest = max(int(r[when]) for r in body)
    month = date(1899, 12, 30) + timedelta(days=newest)   # Excel day numbers
    out = {}
    for r in body:
        if int(r[when]) != newest:
            continue
        figures = {}
        for key, beds, _ in HOMES:
            text = r[head.index(f"rental price {beds}")].strip()
            if re.fullmatch(r"\d+(\.\d+)?", text):   # ONS marks a gap with a letter
                figures[key] = round(float(text))
        out[r[name].upper()] = figures
    return out, month


def boroughs(sales):
    """How many of a district's sales are in each borough, most first."""
    return {code: Counter(r["borough"].replace("CITY OF WESTMINSTER", "WESTMINSTER") for r in rows).most_common()
            for code, rows in sales.items() if rows}


SLIVER = 0.05   # a borough holding less of a district than this is left out of its rent


def blend(parts, rents, key):
    """The rent of a district, and [(borough, percent of its sales)] it rests
    on. A district in several boroughs gets their average, weighted by sales.
    None when too many of its sales are where there is no rent figure."""
    total = sum(n for _, n in parts)
    known = [(b, n) for b, n in parts if key in rents.get(b, {})]
    if sum(n for _, n in known) < (1 - DOUBT_SHARE) * total:
        return None
    used = [(b, n) for b, n in known if n >= SLIVER * total]
    value = round(sum(rents[b][key] * n for b, n in used) / sum(n for _, n in used))
    if len(used) > 1:
        value = int(value / 10 + 0.5) * 10   # an estimate, so no false precision
    return value, [[title(b), round(100 * n / total)] for b, n in used]


def title(name):
    return re.sub(r"\b(And|Of|Upon)\b", lambda m: m.group().lower(), name.title())


def rent_layers(rents, month, homes_in, fetched):
    layers = []
    for key, beds, label in HOMES:
        known = {c: got for c, parts in homes_in.items() if (got := blend(parts, rents, key))}
        layers.append({
            "id": key, "cost": "rent", "label": label, "ask": "Lower rent", "unit": "£", "better": "low",
            "area": "borough", "source": "ONS Price Index of Private Rents",
            "publisher": "Office for National Statistics",
            "url": "https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/priceindexofprivaterentsukmonthlypricestatistics",
            "licence": OGL, "period": f"{month:%B %Y}", "fetched": fetched,
            "method": "Average monthly rent of the borough. A district in several boroughs gets their average, weighted by "
                      "how many of its 2025 home sales were in each. Boroughs with under 5% of the sales are left out.",
            "caveat": "It covers people already renting as well as new lets, so a home on the market now may cost more. "
                      "Homes sold are a stand-in for homes rented. The City of London has no figure.",
            "short": "Rent is a borough average that includes existing tenancies, so homes on the market may cost more.",
            "values": {c: value for c, (value, _) in known.items()},
            "boroughs": {c: parts for c, (_, parts) in known.items()},
        })
    return layers


# ---------- sale prices, by postcode district ----------

MIN_SALES = 10    # fewer than this is too few to give a figure
THIN_SALES = 30   # fewer than this is shown as thin


def by_district(rows, base):
    """Sales grouped to the map's districts. Codes such as E49 are sector E4 9."""
    whole, part = {}, {}
    for r in rows:
        whole.setdefault(r["outcode"], []).append(r)
        part.setdefault(r["outcode"] + r["sector"], []).append(r)
    return {c: (whole if c in base["boundaries"] or c in whole else part).get(c, []) for c in base["districts"]}


def quantile(xs, q):
    xs = sorted(xs)
    at = (len(xs) - 1) * q
    lo = int(at)
    return xs[lo] + (xs[min(lo + 1, len(xs) - 1)] - xs[lo]) * (at - lo)


SHORT_SOLD = {
    "flat": "Prices are 2025 medians for flats of every size, nearly all leasehold. Service charges are extra.",
    "house": "Prices are 2025 medians for houses of every size.",
}


def sale_layer(key, label, kinds, sales, fetched):
    values, counts, middle = {}, {}, {}
    for code, rows in sales.items():
        # Category A is a standard sale. B covers repossessions, transfers and bulk buys.
        prices = [int(r["price"]) for r in rows if r["category"] == "A" and r["type"] in kinds]
        counts[code] = len(prices)
        if len(prices) < MIN_SALES:
            continue
        step = 10000 if len(prices) < THIN_SALES else 1000   # no false precision from a few sales
        values[code] = int(quantile(prices, 0.5) / step + 0.5) * step
        middle[code] = [int(quantile(prices, q) / 10000 + 0.5) * 10000 for q in (0.25, 0.75)]
    return {
        "id": key, "cost": "buy", "label": label, "ask": "Lower price", "unit": "£", "better": "low",
        "area": "postcode district", "source": "HM Land Registry Price Paid Data",
        "publisher": "HM Land Registry", "url": "https://www.gov.uk/guidance/about-the-price-paid-data",
        "licence": OGL, "period": "Sales completed in 2025", "fetched": fetched,
        "method": f"Median of standard sales, old and new homes of every size. Under {MIN_SALES} sales there is no figure, "
                  f"and under {THIN_SALES} it is marked as thin.",
        "caveat": "Some late 2025 sales may not be registered yet, so counts and prices can still move.",
        "short": SHORT_SOLD[key],
        "values": values, "counts": counts, "middle": middle,
    }


# ---------- parks ----------

PARK_KM = 0.5
PARK_HECTARES = 2
GRID_M = 100


def park_shapes(green):
    """[(shape, name)] for public parks big enough to count, in National Grid metres."""
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    out = []
    for site in green["sites"]:
        outer, holes = [], []
        for ring in site["rings"]:
            twice = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(ring, ring[1:]))
            (outer if twice < 0 else holes).append(Polygon(ring).buffer(0))   # shapefiles wind outlines clockwise
        shape = unary_union(outer).difference(unary_union(holes))
        if shape.area >= PARK_HECTARES * 10000:
            out.append((shape, site["name"]))
    return out


def park_reach(areas, parks, box):
    """Per district: percent of it within reach of a park, and the park that
    most of it can reach. Points are every 100 m, leaving out those inside a
    park, where nobody lives. areas: {code: shape}, in metres."""
    from shapely import contains_xy, points, prepare
    from shapely.strtree import STRtree

    import numpy as np

    shapes_ = [p for p, _ in parks]
    tree, values, main_park = STRtree(shapes_), {}, {}
    west, south, east, north = box
    edge = PARK_KM * 1000
    for code, area in areas.items():
        x0, y0, x1, y1 = area.bounds
        xs, ys = np.meshgrid(np.arange(x0 // GRID_M * GRID_M, x1 + GRID_M, GRID_M),
                             np.arange(y0 // GRID_M * GRID_M, y1 + GRID_M, GRID_M))
        xs, ys = xs.ravel(), ys.ravel()
        prepare(area)
        inside = contains_xy(area, xs, ys)
        xs, ys = xs[inside], ys[inside]
        if not len(xs):
            continue
        known = (xs >= west + edge) & (xs <= east - edge) & (ys >= south + edge) & (ys <= north - edge)
        if known.mean() < 1 - DOUBT_SHARE:
            continue
        pts = points(xs[known], ys[known])
        in_park = np.zeros(len(pts), bool)
        in_park[tree.query(pts, predicate="within")[0]] = True
        pts = pts[~in_park]
        if not len(pts):
            continue
        hit, which = tree.query(pts, predicate="dwithin", distance=edge)
        values[code] = round(100 * len(set(hit.tolist())) / len(pts))
        reach = Counter(parks[i][1] for i in which.tolist() if parks[i][1])
        if reach:
            main_park[code] = min(reach, key=lambda n: (-reach[n], n))
    return values, main_park


def district_shapes(base):
    """Each district's outline, or its sampled cells where it has none, in metres."""
    from pyproj import Transformer
    from shapely import transform
    from shapely.geometry import Polygon
    from shapely.ops import unary_union

    to_grid = Transformer.from_crs(4326, 27700, always_xy=True).transform
    out = {}
    for code, d in base["districts"].items():
        if code in base["boundaries"]:
            polys = [Polygon([(x, y) for y, x in p[0]], [[(x, y) for y, x in h] for h in p[1:]])
                     for p in base["boundaries"][code]]
        else:
            polys = [Polygon(r) for r in d["rings"]]
        out[code] = transform(unary_union([p.buffer(0) for p in polys]), to_grid, interleaved=False)
    return out


def park_layer(base, green, fetched):
    values, main_park = park_reach(district_shapes(base), park_shapes(green), green["box"])
    return {
        "id": "park", "label": "Park within a walk", "ask": "A park within a walk", "unit": "%", "better": "high",
        "area": "postcode district", "source": "OS Open Greenspace", "publisher": "Ordnance Survey",
        "url": "https://www.ordnancesurvey.co.uk/products/os-open-greenspace", "licence": OGL,
        "period": "Release current on 31 December 2026", "fetched": fetched,
        "method": f"Share of the district within {PARK_KM * 1000:.0f} m, in a straight line, of a public park or garden of at "
                  f"least {PARK_HECTARES} hectares. Land inside parks is not counted.",
        "caveat": "Only what OS calls a public park or garden. Playing fields, woods and some marshes and commons are not "
                  "included, and a railway or river can make the real walk longer.",
        "short": "Parks are public ones of 2 hectares or more, measured in a straight line.",
        "values": values, "names": main_park,
    }


def official_layers(base):
    notes = json.loads((ROOT / "data/raw/sources.json").read_text(encoding="utf-8"))
    on = {k: v["fetched_at"][:10] for k, v in notes.items()}
    rows = raw("sales_hmlr_2025.csv")
    sales = by_district([dict(zip(rows[0], r)) for r in rows[1:]], base)
    rents, month = latest_rents(raw("rents_ons.csv"))
    green = json.loads((ROOT / "data/raw/greenspace_os.json").read_text(encoding="utf-8"))
    return [
        *rent_layers(rents, month, boroughs(sales), on["rents"]),
        sale_layer("flat", "Flat sold for", "F", sales, on["sales"]),
        sale_layer("house", "House sold for", "DST", sales, on["sales"]),
        park_layer(base, green, on["green"]),
    ]


def main():
    base = json.loads((ROOT / "data/base.json").read_text())
    points = sample_points(base)
    layers = official_layers(base) + station_layers(base, points)
    (ROOT / "data/places.json").write_text(
        json.dumps({"districts": len(base["districts"]), "layers": layers}, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    for layer in layers:
        vs = sorted(layer["values"].values())
        print(f"{layer['id']:9} {len(vs)}/{len(base['districts'])} districts, "
              f"low {vs[0]}, median {median(vs)}, high {vs[-1]}")


if __name__ == "__main__":
    main()
