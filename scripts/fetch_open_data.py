#!/usr/bin/env python3
"""Fetches official open data about London homes into data/raw/.

    python3 scripts/fetch_open_data.py            # everything
    python3 scripts/fetch_open_data.py --list     # show the addresses, fetch nothing

Needs Python 3.9 or later and nothing else. It makes four requests, one at a
time with a pause between them, and stops at 200 MB or 10 minutes. It sends no
key, cookie or personal detail. It writes only to data/raw/ and runs nothing it
downloads.

What it keeps is much smaller than what it downloads:

    rents_ons.csv        rows for London boroughs from the ONS workbook, as they are
    sales_hmlr_2025.csv  one row per sale in the map's postcode districts. No
                         address and no full postcode: the licence limits how
                         addresses can be reused, and the map does not need them
    greenspace_os.json   outlines of public parks and gardens around the map
    sources.json         address, licence, date, size and checksum of each

If one source fails, the others are still fetched and sources.json says so.

The addresses and licences were written from knowledge of these publishers.
They could not be opened from where this was written, so check the licence page
beside each one before the data is published.
"""

import argparse
import csv
import hashlib
import io
import json
import re
import struct
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "raw"
OGL = "Open Government Licence v3.0"
MAX_BYTES = 200_000_000
MAX_SECONDS = 600
PAUSE = 3
AGENT = "open-data-fetch/1.0"

SOURCES = {
    "rents": {
        "file": "rents_ons.csv",
        "title": "Price Index of Private Rents, UK: monthly price statistics",
        "publisher": "Office for National Statistics",
        # The page lists dated workbooks, newest first. The newest is the second request.
        "address": "https://www.ons.gov.uk/economy/inflationandpriceindices/datasets/"
                   "priceindexofprivaterentsukmonthlypricestatistics",
        "area": "London borough (not a neighbourhood)",
        "licence": OGL,
        "licence_page": "https://www.ons.gov.uk/help/termsandconditions",
        "credit": "Source: Office for National Statistics licensed under the Open Government Licence v.3.0",
        "period": "Monthly. Each row carries its month",
    },
    "sales": {
        "file": "sales_hmlr_2025.csv",
        "title": "Price Paid Data, 2025",
        "publisher": "HM Land Registry",
        "address": "https://price-paid-data.publicdata.landregistry.gov.uk/pp-2025.csv",
        "area": "Postcode sector of each sale, so postcode district when grouped",
        "licence": OGL,
        "licence_page": "https://www.gov.uk/guidance/about-the-price-paid-data",
        "credit": "Contains HM Land Registry data \u00a9 Crown copyright and database right. "
                  "This data is licensed under the Open Government Licence v3.0.",
        "period": "Sales completed in 2025, in England and Wales",
    },
    "green": {
        "file": "greenspace_os.json",
        "title": "OS Open Greenspace, grid square TQ",
        "publisher": "Ordnance Survey",
        "address": "https://api.os.uk/downloads/v1/products/OpenGreenspace/downloads"
                   "?area=TQ&format=ESRI%C2%AE+Shapefile&redirect",
        "area": "Outline of each park or garden",
        "licence": OGL,
        "licence_page": "https://www.ordnancesurvey.co.uk/products/os-open-greenspace",
        "credit": "Contains OS data \u00a9 Crown copyright and database rights",
        "period": "Current release at the date fetched",
    },
}

# A redirect may only lead to one of these. OS serves its files from Azure storage.
HOSTS = {"www.ons.gov.uk", "price-paid-data.publicdata.landregistry.gov.uk", "api.os.uk"}
STORAGE = re.compile(r"^[a-z0-9]+\.blob\.core\.windows\.net$")


def allowed(url):
    u = urllib.parse.urlsplit(url)
    return u.scheme == "https" and (u.hostname in HOSTS or bool(STORAGE.match(u.hostname or "")))


class SameHosts(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not allowed(newurl):
            raise ValueError(f"redirected to a host that is not on the list: {urllib.parse.urlsplit(newurl).hostname}")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class Budget:
    """Shared by all downloads, so the limits hold for the whole run."""

    def __init__(self):
        self.bytes, self.start, self.last = 0, time.monotonic(), None
        self.opener = urllib.request.build_opener(SameHosts)

    def check(self):
        if self.bytes > MAX_BYTES:
            raise ValueError(f"stopped at the {MAX_BYTES // 10**6} MB limit for the whole run")
        if time.monotonic() - self.start > MAX_SECONDS:
            raise ValueError(f"stopped at the {MAX_SECONDS // 60} minute limit for the whole run")

    def download(self, url, into):
        """Streams url into a file object. Returns (checksum, size, last-modified)."""
        if not allowed(url):
            raise ValueError(f"not on the list of hosts: {url}")
        if self.last is not None:
            time.sleep(max(0, PAUSE - (time.monotonic() - self.last)))
        self.check()
        digest, size = hashlib.sha256(), 0
        try:
            with self.opener.open(urllib.request.Request(url, headers={"User-Agent": AGENT}), timeout=60) as r:
                expected = r.headers.get("Content-Length")
                while chunk := r.read(1 << 18):
                    into.write(chunk)
                    digest.update(chunk)
                    size += len(chunk)
                    self.bytes += len(chunk)
                    self.check()
                if expected and int(expected) != size:
                    raise ValueError(f"cut short: {size} of {expected} bytes")
                modified = r.headers.get("Last-Modified", "")
        finally:
            self.last = time.monotonic()
        into.seek(0)
        return digest.hexdigest(), size, modified


# ---------- what is kept: rents ----------

BOROUGH = re.compile(r"^E09\d{6}$")
XLSX_LINK = re.compile(r'href="((?:https://www\.ons\.gov\.uk)?/file\?uri=[^"]+?\.xlsx)"')


def newest_workbook(page):
    links = XLSX_LINK.findall(page)
    if not links:
        raise ValueError("no .xlsx link on the ONS page: its layout may have changed")
    return urllib.parse.urljoin("https://www.ons.gov.uk/", links[0].replace("&amp;", "&"))


def tag(el):
    return el.tag.rsplit("}", 1)[-1]


def column(ref):
    n = 0
    for ch in re.match(r"[A-Z]+", ref).group():
        n = n * 26 + ord(ch) - 64
    return n - 1


def sheets(file):
    """Yields (name, rows) for each sheet of an .xlsx, rows as lists of text."""
    with zipfile.ZipFile(file) as z:
        shared = []
        if "xl/sharedStrings.xml" in z.namelist():
            with z.open("xl/sharedStrings.xml") as f:
                for _, el in ET.iterparse(f):
                    if tag(el) == "si":
                        shared.append("".join(t.text or "" for t in el.iter() if tag(t) == "t"))
                        el.clear()
        rels = {r.get("Id"): r.get("Target") for r in ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))}
        for s in (e for e in ET.fromstring(z.read("xl/workbook.xml")).iter() if tag(e) == "sheet"):
            target = rels[next(v for k, v in s.attrib.items() if k.endswith("}id"))].lstrip("/")
            path = target if target.startswith("xl/") else f"xl/{target}"
            if "worksheets/" in path:
                yield s.get("name"), rows_of(z, path, shared)


def rows_of(z, path, shared):
    with z.open(path) as f:
        for _, el in ET.iterparse(f):
            if tag(el) != "row":
                continue
            row = []
            for i, c in enumerate(e for e in el if tag(e) == "c"):
                at = column(c.get("r")) if c.get("r") else i
                if c.get("t") == "inlineStr":
                    text = "".join(t.text or "" for t in c.iter() if tag(t) == "t")
                else:
                    text = next((v.text or "" for v in c if tag(v) == "v"), "")
                    if c.get("t") == "s" and text:
                        text = shared[int(text)]
                row += [""] * (at - len(row)) + [text]
            el.clear()
            yield row


def keep_rents(file, out):
    """London borough rows of every sheet, with the rows above the first area
    row, which hold the headings. Figures and gaps are left exactly as they are.
    Months may be Excel day numbers, counted from 1899-12-30."""
    w, kept, seen = csv.writer(out), 0, []
    for name, rows in sheets(file):
        seen.append(name)
        head, started = [], False
        for row in rows:
            is_area = any(re.match(r"^[A-Z]\d{8}$", c.strip()) for c in row)
            if not is_area and not started:
                head = (head + [row])[-8:]
            started = started or is_area
            if any(BOROUGH.match(c.strip()) for c in row):
                for h in head:
                    w.writerow([name, "heading", *h])
                head = []
                w.writerow([name, "row", *row])
                kept += 1
    if not kept:
        raise ValueError(f"no London borough rows found in sheets {seen}")
    return kept


# ---------- what is kept: sales ----------

SALE_FIELDS = ["outcode", "sector", "price", "month", "type", "new_build", "tenure", "borough", "category"]


def map_outcodes(base):
    """Postcode districts on the map. Codes such as E49 are really sector E4 9."""
    out = set()
    for code in base["districts"]:
        m = None if code in base["boundaries"] else re.match(r"^([A-Z]{1,2}\d{1,2})\d$", code)
        out.add(m.group(1) if m else code)
    return out


def keep_sales(file, out, outcodes):
    """Price Paid rows have 16 columns and no heading: id, price, date,
    postcode, type (D S T F O), new build (Y N), tenure (F L U), eight address
    columns of which the thirteenth is the local authority, category (A standard,
    B other) and record status."""
    w, kept, read = csv.writer(out), 0, 0
    w.writerow(SALE_FIELDS)
    for row in csv.reader(io.TextIOWrapper(file, "utf-8", newline="")):
        if len(row) != 16:
            raise ValueError(f"row {read + 1} has {len(row)} columns, not 16: the layout may have changed")
        read += 1
        outcode, _, incode = row[3].strip().upper().partition(" ")
        if outcode in outcodes and incode[:1].isdigit():
            w.writerow([outcode, incode[0], int(row[1]), row[2][:7], row[4], row[5], row[6], row[12], row[14]])
            kept += 1
    if not kept:
        raise ValueError(f"none of {read} sales were in the map's districts")
    return kept


# ---------- what is kept: green space ----------

# National Grid metres around the map, with over 1 km to spare for parks just outside it.
GRID = (522000, 170000, 545000, 194000)
PARK = "Public Park Or Garden"


def records(dbf):
    """Rows of a .dbf table, as dictionaries of text."""
    count, head, size = struct.unpack("<IHH", dbf[4:12])
    fields, at = [], 32
    while dbf[at] != 0x0D:
        fields.append((dbf[at:at + 11].split(b"\0")[0].decode("ascii").lower(), dbf[at + 16]))
        at += 32
    for i in range(count):
        pos, row = head + i * size + 1, {}
        for name, width in fields:
            row[name] = dbf[pos:pos + width].decode("utf-8", "replace").strip(" \0")
            pos += width
        yield row


def shapes(shp):
    """Rings of each polygon in a .shp file, or None for an empty shape."""
    at = 100
    while at + 8 <= len(shp):
        at, end = at + 8, at + 8 + 2 * struct.unpack(">I", shp[at + 4:at + 8])[0]
        kind = struct.unpack("<I", shp[at:at + 4])[0]
        if kind == 0:
            yield None
        elif kind in (5, 15, 25):
            parts, points = struct.unpack("<II", shp[at + 36:at + 44])
            starts = [*struct.unpack(f"<{parts}I", shp[at + 44:at + 44 + 4 * parts]), points]
            xy = struct.unpack(f"<{2 * points}d", shp[at + 44 + 4 * parts:at + 44 + 4 * parts + 16 * points])
            yield [[(xy[2 * i], xy[2 * i + 1]) for i in range(a, b)] for a, b in zip(starts, starts[1:])]
        else:
            raise ValueError(f"shape type {kind} is not a polygon")
        at = end


def keep_green(file, out):
    west, south, east, north = GRID
    with zipfile.ZipFile(file) as z:
        found = [n for n in z.namelist() if re.search(r"GreenspaceSite\.shp$", n)]
        if len(found) != 1:
            raise ValueError(f"expected one GreenspaceSite.shp, found {found}")
        shp, dbf = z.read(found[0]), z.read(found[0][:-3] + "dbf")
    sites, kinds = [], set()
    for row, rings in zip(records(dbf), shapes(shp)):
        kinds.add(row.get("function", ""))
        if not rings or row.get("function", "").lower() != PARK.lower():
            continue
        xs, ys = [x for r in rings for x, _ in r], [y for r in rings for _, y in r]
        if max(xs) < west or min(xs) > east or max(ys) < south or min(ys) > north:
            continue
        sites.append({"name": row.get("distname1", ""), "rings": [[[round(x), round(y)] for x, y in r] for r in rings]})
    if not sites:
        raise ValueError(f"no '{PARK}' sites near London. Kinds in the file: {sorted(kinds)[:20]}")
    json.dump({"grid": "EPSG:27700", "function": PARK, "box": GRID, "sites": sites}, out, separators=(",", ":"))
    return len(sites)


# ---------- run ----------

def fetch(key, budget, outcodes):
    source = SOURCES[key]
    url, tmp = source["address"], OUT / (source["file"] + ".part")
    if key == "rents":
        page = io.BytesIO()
        budget.download(url, page)
        url = newest_workbook(page.read().decode("utf-8", "replace"))
    with tempfile.TemporaryFile() as file:
        digest, size, modified = budget.download(url, file)
        try:
            with open(tmp, "w", encoding="utf-8", newline="") as out:
                rows = {"rents": lambda: keep_rents(file, out), "green": lambda: keep_green(file, out),
                        "sales": lambda: keep_sales(file, out, outcodes)}[key]()
            tmp.replace(OUT / source["file"])
        finally:
            tmp.unlink(missing_ok=True)
    return {"fetched_from": url, "download_bytes": size, "download_sha256": digest,
            "last_modified": modified, "kept": rows}


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--list", action="store_true", help="show addresses and licences, and fetch nothing")
    if ap.parse_args(argv).list:
        for s in SOURCES.values():
            print(f"{s['title']} ({s['publisher']})\n  {s['address']}\n  {s['licence']}: {s['licence_page']}\n  Area: {s['area']}")
        return 0
    OUT.mkdir(parents=True, exist_ok=True)
    outcodes = map_outcodes(json.loads((ROOT / "data" / "base.json").read_text(encoding="utf-8")))
    budget, notes, failed = Budget(), {}, 0
    for key, source in SOURCES.items():
        print(f"{source['title']} ...", flush=True)
        note = {**source, "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        try:
            note.update(status="ok", **fetch(key, budget, outcodes))
            print(f"  kept {note['kept']} from {note['download_bytes'] / 1e6:.1f} MB")
        except Exception as e:   # one bad source must not cost the others
            failed += 1
            note.update(status="failed", error=f"{type(e).__name__}: {e}")
            (OUT / source["file"]).unlink(missing_ok=True)   # never leave an old file beside a new failure
            print(f"  FAILED: {note['error']}")
            if "CERTIFICATE_VERIFY_FAILED" in str(e):
                print("  Python has no certificates. On a Mac, run 'Install Certificates.command' from the Python folder in Applications.")
        notes[key] = note
    (OUT / "sources.json").write_text(json.dumps(notes, indent=1, ensure_ascii=False), encoding="utf-8")
    print(f"{len(SOURCES) - failed} of {len(SOURCES)} saved in {OUT}. {budget.bytes / 1e6:.0f} MB downloaded.")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
