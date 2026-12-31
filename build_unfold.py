# /// script
# requires-python = ">=3.10"
# dependencies = ["h3>=4.1", "numpy>=1.26", "scipy>=1.11", "shapely>=2.1", "contourpy>=1.2", "requests>=2.31"]
# ///
"""Build the data behind unfold.html.

    uv run build_unfold.py

Reads the JSON already shipped in data/ (no TfL calls, no key), fits one
fold-free time map per destination, and writes:

    data/unfold-warp.json   warps, times, measured error, places, surprises
    data/unfold-geo.json    river, borough edges, rail alignments, ruling

Two openly licensed geometry files are downloaded once into cache/unfold/ and
checked against the SHA-256 they had when this was written.
"""

import hashlib
import json
import os
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

os.environ.setdefault("OMP_NUM_THREADS", "1")  # one core per map, not four fighting

import contourpy
import numpy as np
import requests
from scipy.spatial import cKDTree
from shapely import constrained_delaunay_triangles, contains_xy, transform
from shapely.geometry import LineString, Polygon, box, shape
from shapely.ops import linemerge, unary_union

import unfold_warp as uw

DATA = Path("data")
CACHE = Path("cache/unfold")
RAW = "https://raw.githubusercontent.com/"
SOURCES = {
    # ONS local authority districts, December 2013, clipped to mean high water.
    "lad.json": (RAW + "martinjc/UK-GeoJSON/master/json/administrative/eng/lad.json",
                 "82ada8504aa7d60178dda8c831a9bb78d27561309c9b038b5adef7e80342544d"),
    # OpenStreetMap rail alignments, one line per running-tunnel pair.
    "tfl_lines.json": (RAW + "oobrien/vis/master/tubecreature/data/tfl_lines.json",
                       "b18b42d2a8b374ab18104c0ad70d2bbe09a6911c1e83828702681abab1262089"),
}

# The sheet: a rectangle of London, km on the local projection.
RECT = (-9.9, -10.0, 10.3, 11.0)
RULE = 0.2          # spacing of the engraved ruling, km
RINGS = range(10, 80, 10)
MIN_HEXES = 2       # districts smaller than this are too noisy for a claim

# Friendlier names than the geocoder's, for districts where it returned a
# borough, a duplicate or an obscure neighbour.
NAMES = {
    "E8": "Dalston", "E13": "Plaistow", "E17": "Walthamstow", "E20": "Olympic Park",
    "E49": "Chingford Hatch", "E7": "Forest Gate", "E70": "Forest Gate North", "NW1": "Camden Town",
    "NW10": "Kensal Green", "NW3": "Hampstead", "NW5": "Kentish Town", "NW6": "Kilburn",
    "N3": "Finchley Central", "N10": "Muswell Hill", "N6": "Highgate", "N15": "Seven Sisters",
    "N17": "Tottenham", "N22": "Wood Green", "SE6": "Catford", "SE9": "Eltham",
    "SE13": "Lewisham", "SE15": "Peckham", "SE19": "Crystal Palace", "SE26": "Sydenham",
    "SE91": "Eltham", "SE10": "Greenwich", "SE7": "Charlton", "SW17": "Tooting",
    "SW19": "Wimbledon", "SW1Y": "St James's", "SW1X": "Knightsbridge", "SW1P": "Westminster", "SW1V": "Pimlico",
    "SW8": "Nine Elms", "W2": "Paddington", "W9": "Maida Vale", "W1J": "Mayfair South",
    "E14": "Isle of Dogs", "SW7": "South Kensington", "SW10": "West Brompton",
}

# Names engraved on the map, most important first.
LABELS = """Stratford|Brixton|Hampstead|Greenwich|Clapham Junction|Wimbledon|Canary Wharf|Walthamstow|
Peckham Rye|Highgate|Lewisham|Finsbury Park|Liverpool Street|King's Cross|Paddington|
Waterloo|Tooting|Wood Green|Woolwich|Hendon|Hackney Central|Leytonstone|Putney|Crystal Palace|
Camden Town|Victoria|Beckton|Forest Hill|Tottenham Hale|East Finchley|Dalston Junction|South Woodford|
Notting Hill Gate|North Greenwich|Balham|Brent Cross|Bethnal Green|Forest Gate|Rotherhithe|Oval|Bow Road|
Fulham Broadway|Angel|Seven Sisters|London Bridge|Stoke Newington|Manor Park|
Streatham|Catford|Eltham|Muswell Hill|East Dulwich|Kidbrooke""".replace("\n", "").split("|")
# Label points for places with no station in the shipped list: district centres.
LABEL_DISTRICTS = {"Streatham": "SW16", "Catford": "SE6", "Eltham": "SE91", "Muswell Hill": "N10",
                   "East Dulwich": "SE22", "Kidbrooke": "SE3", "Tooting": "SW17", "Woolwich": "SE18", "Hendon": "NW4", "Crystal Palace": "SE19", "Wimbledon": "SW19", "Walthamstow": "E17"}


def source(name):
    url, sha = SOURCES[name]
    f = CACHE / name
    if not f.exists():
        CACHE.mkdir(parents=True, exist_ok=True)
        r = requests.get(url, timeout=120)
        r.raise_for_status()
        f.write_bytes(r.content)
    got = hashlib.sha256(f.read_bytes()).hexdigest()
    if got != sha:
        raise SystemExit(f"{name} is not the file this was built with (sha256 {got})")
    return json.loads(f.read_text())


def km(geom):
    return transform(geom, lambda c: np.column_stack(uw.project(c[:, 1], c[:, 0])))


def pts(coords, nd=3):
    return [[round(float(x), nd), round(float(y), nd)] for x, y in coords]


def lines_of(g):
    return [x for x in getattr(g, "geoms", [g]) if x.geom_type == "LineString" and x.length > 0.15]


def rounded(coords, times=2):
    """Chaikin corner cutting. The centre of a time map is magnified about
    four times, where a surveyor's straight runs would look chiselled."""
    c = np.asarray(coords)[:, :2]
    closed = np.allclose(c[0], c[-1])
    for _ in range(times):
        a, b = c[:-1], c[1:]
        cut = np.stack([a * 0.75 + b * 0.25, a * 0.25 + b * 0.75], axis=1).reshape(-1, 2)
        c = np.vstack([cut, cut[:1]]) if closed else np.vstack([c[:1], cut, c[-1:]])
    return c


def postcode(code):
    """'N87' in the shipped data is the sector N8 7; 'E14' really is E14."""
    outward = {"E49", "E65", "E70", "E78", "E79", "IG26", "IG45", "IG50", "IG80", "IG87", "IG88", "IG89",
               "N31", "N32", "N80", "N87", "N90", "NW41", "NW71", "NW95", "SE37", "SE38", "SE78",
               "SE91", "SE92", "SE93", "SE94", "SE95"}
    return f"{code[:-1]} {code[-1]}" if code in outward else code


# ---------- geometry ----------

def build_geo(base, sampled):
    sheet = box(*RECT)
    wide = sheet.buffer(2)
    boroughs = {}
    for f in source("lad.json")["features"]:
        g = km(shape(f["geometry"]))
        if g.intersects(wide):
            boroughs[f["properties"]["LAD13NM"]] = g.buffer(0).intersection(wide)
    land = unary_union(list(boroughs.values()))
    water = wide.difference(land.buffer(0.004).buffer(-0.004))
    water = water.buffer(-0.03).buffer(0.03)
    water = max(getattr(water, "geoms", [water]), key=lambda g: g.area)
    # Piers and dock mouths turn into burrs where the map is magnified.
    water = water.buffer(0.05).buffer(-0.1).buffer(0.05)
    water = max(getattr(water, "geoms", [water]), key=lambda g: g.area)
    water = Polygon(rounded(water.exterior.simplify(0.03).coords, 3)).buffer(0)
    river = water.intersection(sheet).simplify(0.002)
    river = max(getattr(river, "geoms", [river]), key=lambda g: g.area).segmentize(0.12)

    tri = constrained_delaunay_triangles(river)
    verts, index = {}, []
    for t in tri.geoms:
        for p in t.exterior.coords[:3]:
            index.append(verts.setdefault((round(p[0], 4), round(p[1], 4)), len(verts)))

    # Borough edges on land only: the bank is already drawn by the river.
    edges = unary_union([b.boundary for b in boroughs.values()]).intersection(sheet)
    edges = edges.difference(water.buffer(0.06)).difference(wide.boundary.buffer(0.1))
    edges = linemerge(edges) if edges.geom_type != "LineString" else edges
    edges = [e.simplify(0.03) for e in lines_of(edges)]

    rail = []
    for f in source("tfl_lines.json")["features"]:
        if {x["name"] for x in f["properties"]["lines"]} <= {"Crossrail 2", "IFS Cloud Cable Car", "Tramlink"}:
            continue
        rail.append(km(shape(f["geometry"])))
    rail = unary_union(rail).intersection(sheet)
    rail = [LineString(rounded(r.simplify(0.015).coords)).simplify(0.003) for r in lines_of(linemerge(rail))]

    # The ruling: horizontal lines, broken at the river, faint where the
    # build has no hexagon (large parks and water).
    ruling = []
    for y in np.arange(RECT[1], RECT[3] + 1e-9, RULE):
        row = LineString([(RECT[0], y), (RECT[2], y)]).difference(river)
        known, unknown = row.intersection(sampled), row.difference(sampled)
        ruling.append({"y": round(float(y), 3),
                       "k": [pts([a.coords[0], a.coords[-1]]) and [round(a.coords[0][0], 3), round(a.coords[-1][0], 3)]
                             for a in getattr(known, "geoms", [known]) if a.length > 0.03],
                       "u": [[round(a.coords[0][0], 3), round(a.coords[-1][0], 3)]
                             for a in getattr(unknown, "geoms", [unknown]) if a.length > 0.03]})
    return {
        "credit": "River and borough edges: Office for National Statistics boundaries (Dec 2013), OGL v3.0, contains "
                  "OS data (c) Crown copyright and database right; via martinjc/UK-GeoJSON. Rail alignments: (c) "
                  "OpenStreetMap contributors, ODbL 1.0; prepared by Oliver O'Brien (oobrien/vis).",
        "river": {"ring": pts(river.exterior.coords), "v": pts(verts), "i": index},
        "boroughs": [pts(e.coords) for e in edges],
        "rail": [pts(r.coords) for r in rail],
        "ruling": ruling,
    }


# ---------- places and surprises ----------

def build_places(base, dest_data, cells, controls):
    out = []
    stations = {}
    for s in base["stations"]:
        name = s["name"].split(" (")[0].replace("St.", "St").replace("St John", "St. John")
        if name.startswith("London ") and any(o["name"] == name[7:] for o in base["stations"]):
            continue  # the main-line half of a station already listed
        stations.setdefault(name, dict(s, name=name))
    for code, d in sorted(base["districts"].items()):
        xy = cells[code]
        mid = xy.mean(axis=0)
        p = xy[np.argmin(((xy - mid) ** 2).sum(1))]
        drawn = [float(np.median(np.hypot(*(uw.SHEET.matrix(*xy.T) @ c).T)) / controls["K"]) for c in controls["warp"]]
        out.append({"id": code, "code": postcode(code), "name": NAMES.get(code, d["name"]),
                    "x": round(float(p[0]), 3), "y": round(float(p[1]), 3),
                    "cx": round(float(mid[0]), 3), "cy": round(float(mid[1]), 3), "n": len(xy),
                    "t": [D["districts"][code][0] for D in dest_data],
                    "via": [D["districts"][code][3][:2] for D in dest_data],
                    "drawn": [round(v, 1) for v in drawn]})
    st = []
    for s in stations.values():
        x, y = (float(v) for v in uw.project(s["lat"], s["lng"]))
        if RECT[0] < x < RECT[2] and RECT[1] < y < RECT[3]:
            st.append({"name": s["name"], "x": round(x, 3), "y": round(y, 3)})
    return out, st


def neighbours(places, cells):
    """Districts whose hexagons touch (centres of adjacent cells < 1.15 km)."""
    ids = [p["id"] for p in places]
    trees = {i: cKDTree(cells[i]) for i in ids}
    return [(a, b) for k, a in enumerate(ids) for b in ids[k + 1:]
            if trees[a].query(cells[b])[0].min() < 1.15]


def find_surprises(places, dests, cells):
    """Four claims, each the single most extreme case under a stated rule."""
    P = {p["id"]: p for p in places if p["n"] >= MIN_HEXES}
    D = [uw.project(d["lat"], d["lng"]) for d in dests]
    c = {i: np.array([p["cx"], p["cy"]]) for i, p in P.items()}
    dist = {(i, k): float(np.hypot(*(c[i] - np.array(D[k])))) for i in P for k in range(len(dests))}
    K = range(len(dests))

    pairs = [(a, b) for a, b in neighbours(places, cells)
             if a in P and b in P and np.hypot(*(c[a] - c[b])) <= 2.5]
    # A find has to be visible: the sheet must draw it the way the words say.
    gap, a, b, k1 = max((abs(P[a]["t"][k] - P[b]["t"][k]), a, b, k) for a, b in pairs for k in K
                        if (P[a]["t"][k] - P[b]["t"][k]) * (P[a]["drawn"][k] - P[b]["drawn"][k]) > 0)
    if P[a]["t"][k1] > P[b]["t"][k1]:
        a, b = b, a

    ratio, far, near, k2 = max((dist[f, k] / dist[n, k], f, n, k) for k in K for f in P for n in P
                               if dist[n, k] > 2 and P[f]["t"][k] <= P[n]["t"][k] - 5
                               and P[f]["drawn"][k] < P[n]["drawn"][k] - 2)

    pace, slow, k3 = min((dist[i, k] / P[i]["t"][k] * 60, i, k) for i in P for k in K if dist[i, k] > 2)
    spread, even = min((max(p["t"]) - min(p["t"]), i) for i, p in P.items())
    return [
        {"kind": "neighbours", "dest": k1, "places": [a, b], "gap": gap,
         "km": round(float(np.hypot(*(c[a] - c[b]))), 1)},
        {"kind": "farther-faster", "dest": k2, "places": [far, near], "ratio": round(ratio, 1),
         "km": [round(dist[far, k2], 1), round(dist[near, k2], 1)]},
        {"kind": "slowest", "dest": k3, "places": [slow], "kmh": round(pace, 1), "km": round(dist[slow, k3], 1)},
        {"kind": "even", "dest": 0, "places": [even], "spread": spread},
    ]


# ---------- warps ----------

def _warp(args):
    return uw.fit_warp(*args[0], **args[1])


def ring_curves(warp, K):
    """Where each minute ring lies on the ordinary map: the curves the warp
    turns into circles."""
    xs, ys = np.arange(RECT[0], RECT[2] + 1e-9, 0.05), np.arange(RECT[1], RECT[3] + 1e-9, 0.05)
    X, Y = np.meshgrid(xs, ys)
    r = np.hypot(*(uw.SHEET.matrix(X, Y) @ warp).T).reshape(X.shape) / K
    gen = contourpy.contour_generator(xs, ys, r)
    return [[m, [pts(LineString(l).simplify(0.002).coords) for l in gen.lines(m) if len(l) > 6]] for m in RINGS
            if r.max() > m]


def errors(places, k, warp, field, K, sampled):
    e = np.abs([p["drawn"][k] - p["t"][k] for p in places])
    gx, gy = np.meshgrid(np.arange(RECT[0], RECT[2], 0.25), np.arange(RECT[1], RECT[3], 0.25))
    inside = contains_xy(sampled, gx.ravel(), gy.ravel())
    x, y = gx.ravel()[inside], gy.ravel()[inside]
    B = uw.SHEET.matrix(x, y)
    g = np.abs(np.hypot(*(B @ warp).T) / K - B @ field)
    det = uw.determinant(warp, uw.SHEET, *np.meshgrid(np.arange(RECT[0], RECT[2], 0.05), np.arange(RECT[1], RECT[3], 0.05)))
    worst = int(np.argmax(e))
    return {"mean": round(float(e.mean()), 2), "median": round(float(np.median(e)), 2),
            "p90": round(float(np.quantile(e, 0.9)), 1), "max": round(float(e.max()), 1),
            "worst": places[worst]["id"], "within5": round(float((e <= 5).mean()), 3),
            "ground_mean": round(float(g.mean()), 2), "min_det": round(float(det.min()), 3)}


def main():
    base = json.loads((DATA / "base.json").read_text())
    dests = json.loads((DATA / "destinations.json").read_text())
    data = [json.loads((DATA / f"{d['id']}.json").read_text()) for d in dests]
    cells = uw.cells_xy(base)
    sampled, solid = uw.survey_region(base)
    sampled = sampled.buffer(0.15).buffer(-0.15)  # hairline seams between hexagons are not gaps
    allxy = np.concatenate(list(cells.values()))

    fields = [uw.fit_field(base, d, D) for d, D in zip(dests, data)]
    here = [np.array([float(v) for v in uw.project(d["lat"], d["lng"])]) for d in dests]

    # One scale for all four maps, so they can be compared: the kilometres per
    # minute that best relates real distance to time over every sample.
    B = uw.SHEET.matrix(*allxy.T)
    t = [np.maximum(B @ f, 0) for f in fields]
    d_ = [np.hypot(*(allxy - h).T) for h in here]
    K = sum((a * b).sum() for a, b in zip(d_, t)) / sum((b * b).sum() for b in t)

    gx, gy = uw.SHEET.grid(0.5)
    on = contains_xy(box(*RECT).buffer(0.3), gx, gy)
    S = np.column_stack([gx[on], gy[on]])
    w = np.where(contains_xy(sampled, *S.T), 1.0, 0.15)
    BS = uw.SHEET.matrix(*S.T)
    # The map aims at the ground everywhere, and again at each district's own
    # published median, so a small district is not outvoted by its neighbours.
    order = sorted(cells)
    HX = np.concatenate([cells[c] for c in order])
    BH = uw.SHEET.matrix(*HX.T)
    share = np.concatenate([np.full(len(cells[c]), 6 / len(cells[c]) ** 0.6) for c in order])
    jobs = []
    for D, f, h in zip(data, fields, here):
        t = BH @ f
        at = 0
        for c in order:
            n = len(cells[c])
            t[at:at + n] += D["districts"][c][0] - np.median(t[at:at + n])
            at += n
        jobs.append(((np.vstack([S, HX]), np.maximum(np.concatenate([BS @ f, t]), 0),
                      np.concatenate([w, share]), h, K), {}))
    with ProcessPoolExecutor() as ex:
        warps = list(ex.map(_warp, jobs))
    warps = [np.round(c, 4) for c in warps]
    fields = [np.round(f, 2) for f in fields]

    places, stations = build_places(base, data, cells, {"warp": warps, "K": K})
    by_station = {s["name"]: s for s in stations}
    by_code = {p["id"]: p for p in places}
    labels = []
    for name in LABELS:
        name = name.strip()
        hit = by_station.get(name) or next((s for n, s in by_station.items() if n.startswith(name)), None)
        if name in LABEL_DISTRICTS:
            hit = by_code[LABEL_DISTRICTS[name]]
        if hit is None:
            print("  no point for label", name)
            continue
        labels.append([name.replace(" St Pancras", "").replace(" Central", "").replace("Dalston Junction", "Dalston")
                       .replace("Hill Gate", "Hill").replace(" Broadway", "").replace(" Rye", ""), hit["x"], hit["y"]])

    s = uw.SHEET
    out = {
        "built_from": [D["built_at"] for D in data],
        "proj": {"lat0": uw.LAT0, "lng0": uw.LNG0, "kx": round(uw.KX, 5), "ky": uw.KY},
        "sheet": {"x0": s.x0, "y0": s.y0, "step": s.step, "nx": s.nx, "ny": s.ny},
        "rect": RECT, "km_per_min": round(float(K), 5),
        "dests": [{"id": d["id"], "name": d["name"].replace(" station", ""),
                   "x": round(float(h[0]), 4), "y": round(float(h[1]), 4),
                   "warp": c.ravel().tolist(), "time": f.tolist(), "rings": ring_curves(c, K),
                   "error": errors(places, k, c, f, K, sampled)}
                  for k, (d, h, c, f) in enumerate(zip(dests, here, warps, fields))],
        "places": places, "stations": stations, "labels": labels,
        "surprises": find_surprises(places, dests, cells),
    }
    geo = build_geo(base, sampled)
    for name, o in (("unfold-warp.json", out), ("unfold-geo.json", geo)):
        (DATA / name).write_text(json.dumps(o, separators=(",", ":"), ensure_ascii=False))
        print(name, (DATA / name).stat().st_size)
    print("sheet inside surveyed ground:", round(box(*RECT).intersection(solid).area / box(*RECT).area, 4))
    for d in out["dests"]:
        print(d["id"], d["error"])
    for x in out["surprises"]:
        print(x, [(by_code[i]["code"], by_code[i]["name"], by_code[i]["t"]) for i in x["places"]])


if __name__ == "__main__":
    main()
