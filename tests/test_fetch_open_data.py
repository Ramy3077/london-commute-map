"""Tests for scripts/fetch_open_data.py. No network: they use small made-up
files in each publisher's format, so they show the reading is right, not that
the live files still look like this."""

import csv
import importlib.util
import io
import json
import struct
import time
import zipfile
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "fetch_open_data", Path(__file__).parent.parent / "scripts/fetch_open_data.py")
f = importlib.util.module_from_spec(spec)
spec.loader.exec_module(f)


def read(text):
    return list(csv.reader(io.StringIO(text)))


def workbook(rows):
    """A minimal .xlsx with one sheet of inline and shared text."""
    ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"'
    rel = 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"'
    texts, body = [], ""
    for i, row in enumerate(rows, 1):
        cells = ""
        for j, v in enumerate(row):
            ref = f"{chr(65 + j)}{i}"
            if v is None:
                continue   # Excel leaves empty cells out, so columns must come from the reference
            if isinstance(v, str):
                texts.append(v)
                cells += f'<c r="{ref}" t="s"><v>{len(texts) - 1}</v></c>'
            else:
                cells += f'<c r="{ref}"><v>{v}</v></c>'
        body += f'<row r="{i}">{cells}</row>'
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("xl/workbook.xml", f'<workbook {ns} {rel}><sheets><sheet name="Table 1" sheetId="1" r:id="rId1"/></sheets></workbook>')
        z.writestr("xl/_rels/workbook.xml.rels", '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>')
        z.writestr("xl/sharedStrings.xml", f"<sst {ns}>{''.join(f'<si><t>{t}</t></si>' for t in texts)}</sst>")
        z.writestr("xl/worksheets/sheet1.xml", f"<worksheet {ns}><sheetData>{body}</sheetData></worksheet>")
    out.seek(0)
    return out


def test_only_listed_https_hosts():
    assert all(f.allowed(s["address"]) for s in f.SOURCES.values())
    assert f.allowed("https://omseprd1stdstordownload.blob.core.windows.net/x.zip")
    for bad in ("http://www.ons.gov.uk/x", "https://www.ons.gov.uk.evil.com/x", "https://evil.com/blob.core.windows.net", "file:///etc/passwd"):
        assert not f.allowed(bad)


def test_every_source_states_licence_area_and_credit():
    for s in f.SOURCES.values():
        assert all(s[k] for k in ("title", "publisher", "area", "licence", "licence_page", "credit", "period"))


def test_newest_workbook_is_the_first_link():
    page = '<a href="/file?uri=/a/16december2026/r.xlsx">x</a><a href="/file?uri=/a/18november2026/r.xlsx">'
    assert f.newest_workbook(page) == "https://www.ons.gov.uk/file?uri=/a/16december2026/r.xlsx"
    with pytest.raises(ValueError):
        f.newest_workbook("<p>Moved</p>")


def test_rents_keep_borough_rows_headings_and_gaps():
    out = io.StringIO()
    n = f.keep_rents(workbook([
        ["Title"], ["Time period", "Area code", "Area name", "Rent"],
        [45992, "K02000001", "United Kingdom", 1360],
        [45992, "E09000012", "Hackney", 2500],
        [45992, "E09000001", "City of London", None],
        [45992, "E08000003", "Manchester", 1300]]), out)
    rows = read(out.getvalue())
    assert n == 2
    assert [r[2:] for r in rows if r[1] == "heading"] == [["Title"], ["Time period", "Area code", "Area name", "Rent"]]
    assert [r[2:] for r in rows if r[1] == "row"] == [["45992", "E09000012", "Hackney", "2500"], ["45992", "E09000001", "City of London"]]
    with pytest.raises(ValueError):
        f.keep_rents(workbook([["Nothing here"]]), io.StringIO())


def sale(price, postcode, council="HACKNEY"):
    return ["{ID}", price, "2025-03-14 00:00", postcode, "F", "N", "L", "7", "FLAT 2", "SECRET STREET", "", "LONDON", council, "GREATER LONDON", "A", "A"]


def test_sales_keep_the_district_and_drop_the_address():
    src, out = io.StringIO(), io.StringIO()
    csv.writer(src, quoting=csv.QUOTE_ALL).writerows(
        [sale("500000", "E8 1EA"), sale("1", "M1 1AA"), sale("2", ""), sale("650000", "E4 9AB", "WALTHAM FOREST")])
    assert f.keep_sales(io.BytesIO(src.getvalue().encode()), out, {"E8", "E4"}) == 2
    assert read(out.getvalue()) == [f.SALE_FIELDS,
        ["E8", "1", "500000", "2025-03", "F", "N", "L", "HACKNEY", "A"],
        ["E4", "9", "650000", "2025-03", "F", "N", "L", "WALTHAM FOREST", "A"]]
    assert "SECRET" not in out.getvalue() and "1EA" not in out.getvalue()


def test_sales_stop_if_the_layout_changes():
    with pytest.raises(ValueError, match="columns"):
        f.keep_sales(io.BytesIO(b"a,b,c\n"), io.StringIO(), {"E8"})


def test_map_outcodes_split_sector_codes():
    base = json.loads((f.ROOT / "data/base.json").read_text())
    codes = f.map_outcodes(base)
    assert {"E4", "E8", "N1C", "SW1A"} <= codes and not {"E49", "SE78"} & codes


def polygon(rings):
    pts = [p for r in rings for p in r]
    starts, n = [], 0
    for r in rings:
        starts.append(n)
        n += len(r)
    body = struct.pack("<I4dII", 5, 0, 0, 0, 0, len(rings), len(pts))
    body += struct.pack(f"<{len(starts)}I", *starts) + b"".join(struct.pack("<2d", *p) for p in pts)
    return body


def greenspace(sites):
    shp = b"\0" * 100
    fields, dbf = [("id", 4), ("function", 24), ("distName1", 12)], b""
    for i, (kind, name, rings) in enumerate(sites):
        body = polygon(rings)
        shp += struct.pack(">II", i + 1, len(body) // 2) + body
        dbf += b" " + b"".join(str(v).encode().ljust(w) for v, (_, w) in zip((i, kind, name), fields))
    size = 1 + sum(w for _, w in fields)
    head = struct.pack("<4BIHH20x", 3, 126, 1, 1, len(sites), 32 + 32 * len(fields) + 1, size)
    head += b"".join(n.encode().ljust(11, b"\0") + b"C" + b"\0" * 4 + bytes([w]) + b"\0" * 15 for n, w in fields) + b"\r"
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w") as z:
        z.writestr("data/TQ_GreenspaceSite.shp", shp)
        z.writestr("data/TQ_GreenspaceSite.dbf", head + dbf)
    out.seek(0)
    return out


def square(x, y, d=100):
    return [(x, y), (x, y + d), (x + d, y + d), (x + d, y), (x, y)]


def test_green_space_keeps_public_parks_near_the_map():
    out = io.StringIO()
    n = f.keep_green(greenspace([
        ("Public Park Or Garden", "Victoria Pk", [square(536000, 184000, 900), square(536200, 184200, 50)]),
        ("Golf Course", "Private", [square(536000, 180000)]),
        ("Public Park Or Garden", "Far away", [square(560000, 110000)])]), out)
    data = json.loads(out.getvalue())
    assert n == 1 and data["sites"][0]["name"] == "Victoria Pk"
    assert [len(r) for r in data["sites"][0]["rings"]] == [5, 5] and data["sites"][0]["rings"][0][1] == [536000, 184900]


def test_limits_cover_the_whole_run(monkeypatch):
    b = f.Budget()
    b.bytes = f.MAX_BYTES + 1
    with pytest.raises(ValueError, match="MB"):
        b.check()
    b = f.Budget()
    b.start = time.monotonic() - f.MAX_SECONDS - 1
    with pytest.raises(ValueError, match="minute"):
        b.check()


def test_a_failed_source_is_recorded_and_leaves_no_file(monkeypatch, tmp_path):
    monkeypatch.setattr(f, "OUT", tmp_path)
    (tmp_path / "rents_ons.csv").write_text("old")

    def fetch(key, *_):
        if key == "rents":
            raise ValueError("moved")
        return {"kept": 1, "download_bytes": 1}
    monkeypatch.setattr(f, "fetch", fetch)
    assert f.main([]) == 1
    notes = json.loads((tmp_path / "sources.json").read_text())
    assert notes["rents"]["status"] == "failed" and notes["sales"]["status"] == "ok"
    assert not (tmp_path / "rents_ons.csv").exists()
