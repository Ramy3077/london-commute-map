"""The mathematics behind unfold.html: a travel-time field, and a smooth,
fold-free map of London in which distance from the station is that time.

Two steps, both pure functions of the JSON already shipped in data/:

1. `fit_field`  rebuilds a continuous door-to-desk time surface from what the
   build publishes: the 20/30/40/50/70 minute isolines and each postcode
   district's median. (Raw per-hexagon times are not shipped.)
2. `fit_warp`   finds a bicubic B-spline map p(x) that puts every place at
   K * minutes from the station. A place may slide sideways to get out of the
   way, but the sheet may never fold: the Jacobian determinant is held above a
   floor everywhere. Where the two conflict, not folding wins and the leftover
   error is measured and published.

Units: kilometres on a flat local projection, x east, y north.
"""

import math

import h3
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spl
from scipy.optimize import minimize
from shapely import contains_xy
from shapely.geometry import Polygon
from shapely.ops import unary_union

LAT0, LNG0 = 51.515, -0.085
KX = 111.32 * math.cos(math.radians(LAT0))
KY = 111.195
RES = 8


def project(lat, lng):
    return (np.asarray(lng) - LNG0) * KX, (np.asarray(lat) - LAT0) * KY


# ---------- bicubic B-spline sheet ----------

class Sheet:
    """Uniform cubic B-spline over a rectangle. n control points per axis."""

    def __init__(self, x0=-14.0, y0=-14.0, step=1.0, nx=31, ny=31):
        self.x0, self.y0, self.step, self.nx, self.ny = x0, y0, step, nx, ny

    def bounds(self):
        """Rectangle where the spline is fully supported."""
        s = self.step
        return (self.x0 + s, self.y0 + s,
                self.x0 + (self.nx - 2) * s, self.y0 + (self.ny - 2) * s)

    @staticmethod
    def _basis(u, d):
        if d == 0:
            return [(1 - u) ** 3 / 6, (3 * u**3 - 6 * u**2 + 4) / 6,
                    (-3 * u**3 + 3 * u**2 + 3 * u + 1) / 6, u**3 / 6]
        if d == 1:
            return [-(1 - u) ** 2 / 2, (3 * u**2 - 4 * u) / 2,
                    (-3 * u**2 + 2 * u + 1) / 2, u**2 / 2]
        return [1 - u, 3 * u - 2, 1 - 3 * u, u]

    def matrix(self, x, y, dx=0, dy=0):
        """Sparse matrix taking control values to values (or derivatives)."""
        x, y = np.ravel(x).astype(float), np.ravel(y).astype(float)
        fx, fy = (x - self.x0) / self.step, (y - self.y0) / self.step
        ix = np.clip(np.floor(fx).astype(int), 1, self.nx - 3)
        iy = np.clip(np.floor(fy).astype(int), 1, self.ny - 3)
        bx, by = self._basis(fx - ix, dx), self._basis(fy - iy, dy)
        r = np.arange(len(x))
        rows, cols, vals = [], [], []
        k = self.step ** -(dx + dy)
        for a in range(4):
            for b in range(4):
                rows.append(r)
                cols.append((iy + b - 1) * self.nx + ix + a - 1)
                vals.append(bx[a] * by[b] * k)
        return sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))),
                             shape=(len(x), self.nx * self.ny))

    def controls(self):
        gx, gy = np.meshgrid(self.x0 + self.step * np.arange(self.nx),
                             self.y0 + self.step * np.arange(self.ny))
        return np.column_stack([gx.ravel(), gy.ravel()])

    def grid(self, step):
        a, b, c, d = self.bounds()
        gx, gy = np.meshgrid(np.arange(a, c + 1e-9, step), np.arange(b, d + 1e-9, step))
        return gx.ravel(), gy.ravel()


SHEET = Sheet()


# ---------- reading the shipped data ----------

def district_cells(base):
    """The sampled hexagons of each district. The shipped district rings are
    merged H3 cells, so the cells come back exactly."""
    out = {}
    for code, d in base["districts"].items():
        cells = set()
        for ring in d["rings"]:
            cells.update(h3.polygon_to_cells(h3.LatLngPoly([(la, lo) for lo, la in ring]), RES))
        out[code] = np.array([h3.cell_to_latlng(c) for c in sorted(cells)])
    return out


def cells_xy(base):
    return {c: np.column_stack(project(ll[:, 0], ll[:, 1])) for c, ll in district_cells(base).items()}


def survey_region(base):
    """Ground within the sampled hexagons, in km, with rivers and parks up to
    about 2 km across closed over and the corners rounded off."""
    polys = []
    for d in base["districts"].values():
        for ring in d["rings"]:
            r = np.array(ring)
            polys.append(Polygon(np.column_stack(project(r[:, 1], r[:, 0]))).buffer(0.02))
    u = unary_union(polys)
    sampled = u
    solid = u.buffer(1.1).buffer(-1.9).buffer(0.8)
    solid = max(getattr(solid, "geoms", [solid]), key=lambda g: g.area)
    return sampled, Polygon(solid.exterior)


def isolines(dest_data, spacing=0.25):
    """Points lying on the published 20, 30, 40, 50 and 70 minute lines.
    A band's ring also runs along the clip edge, so only points shared by the
    bands on both sides of a level count."""
    rings = {}
    for band in dest_data["contours"]["any"]:
        for tier in ("polys", "mid", "outer"):
            for poly in band[tier]:
                for ring in poly:
                    r = np.array(ring)
                    x, y = project(r[:, 0], r[:, 1])
                    rings.setdefault((band["lo"], band["hi"]), []).append(np.column_stack([x, y]))

    def dense(rs):
        pts = []
        for r in rs:
            for a, b in zip(r[:-1], r[1:]):
                n = max(1, int(np.hypot(*(b - a)) / 0.1))
                pts.append(a + (b - a) * np.linspace(0, 1, n, endpoint=False)[:, None])
        return np.concatenate(pts) if pts else np.zeros((0, 2))

    from scipy.spatial import cKDTree
    out = []
    keys = sorted(rings)
    for lo, hi in zip(keys[:-1], keys[1:]):
        a, b = dense(rings[lo]), dense(rings[hi])
        if not len(a) or not len(b):
            continue
        near = cKDTree(b).query(a)[0] < 0.06
        seen = set()
        for p in a[near]:
            q = tuple(np.round(p / spacing).astype(int))
            if q not in seen:
                seen.add(q)
                out.append((p[0], p[1], lo[1]))
    return np.array(out)


def band_polygons(dest_data):
    out = []
    for band in dest_data["contours"]["any"]:
        ps = []
        for tier in ("polys", "mid", "outer"):
            for poly in band[tier]:
                rs = [np.column_stack(project(np.array(r)[:, 0], np.array(r)[:, 1])) for r in poly]
                ps.append(Polygon(rs[0], rs[1:]).buffer(0))
        out.append((band["lo"], band["hi"], unary_union(ps)))
    return out


# ---------- 1. the travel-time field ----------

def _bending(sheet, step=0.5):
    x, y = sheet.grid(step)
    m = [sheet.matrix(x, y, 2, 0), sheet.matrix(x, y, 0, 2), sheet.matrix(x, y, 1, 1)]
    return (m[0].T @ m[0] + m[1].T @ m[1] + 2 * m[2].T @ m[2]) * step**2


def fit_field(base, dest, dest_data, sheet=SHEET, skip=()):
    """Spline control values for minutes. `skip` leaves districts out so the
    fit can be tested against medians it has not seen."""
    cells = cells_xy(base)
    iso = isolines(dest_data)
    x0, y0 = project(dest["lat"], dest["lng"])
    A = [sheet.matrix(iso[:, 0], iso[:, 1]) * 1.0]
    b = [iso[:, 2] * 1.0]
    for code, xy in cells.items():
        if code in skip or not len(xy):
            continue
        t = dest_data["districts"][code][0]
        w = 1.6 * math.sqrt(len(xy))
        A.append(sp.csr_matrix(sheet.matrix(xy[:, 0], xy[:, 1]).mean(axis=0)) * w)
        b.append([t * w])
    # You are already there: zero minutes at the station door.
    A.append(sheet.matrix([x0], [y0]) * 6)
    b.append([0.0])
    A = sp.vstack(A).tocsr()
    b = np.concatenate([np.ravel(v) for v in b])
    R = _bending(sheet) * 0.012
    allxy = np.concatenate(list(cells.values()))
    M = sheet.matrix(allxy[:, 0], allxy[:, 1])
    lo, hi = np.full(len(allxy), 2.0), np.full(len(allxy), 95.0)
    for l, h, g in band_polygons(dest_data):
        inside = contains_xy(g, allxy[:, 0], allxy[:, 1])
        lo[inside], hi[inside] = max(l, 2.0), h
    c = spl.spsolve((A.T @ A + R).tocsc(), A.T @ b)
    # Each hexagon must stay inside the band it was published in.
    for _ in range(12):
        v = M @ c
        bad = (v < lo) | (v > hi)
        if not bad.any():
            break
        W = sp.diags(bad * 2.0)
        N = (A.T @ A + R + M.T @ W @ M).tocsc()
        c = spl.spsolve(N, A.T @ b + M.T @ (W @ np.clip(v, lo, hi)))
    return c


# ---------- 2. the warp ----------

class _WarpProblem:
    def __init__(self, sheet, xy, minutes, weight, dest_xy, K, bend, floor, step=0.4):
        self.sheet, self.K, self.floor = sheet, K, floor
        self.r, self.w = K * minutes, weight / weight.sum()
        self.P = sheet.matrix(xy[:, 0], xy[:, 1])
        self.O = sheet.matrix([dest_xy[0]], [dest_xy[1]])
        gx, gy = sheet.grid(step)
        self.Dx, self.Dy = sheet.matrix(gx, gy, 1, 0), sheet.matrix(gx, gy, 0, 1)
        self.n = len(gx)
        self.R = _bending(sheet) * bend
        rel = xy - dest_xy
        self.u = rel / np.maximum(np.hypot(*rel.T), 1e-9)[:, None]
        self.PT, self.DxT, self.DyT = self.P.T.tocsr(), self.Dx.T.tocsr(), self.Dy.T.tocsr()

    def __call__(self, v, turn=0.03, conf=0.004):
        c = v.reshape(-1, 2)
        p = self.P @ c
        rad = np.sqrt((p**2).sum(1) + 1e-6)
        e = rad - self.r
        # squared error in minutes
        k2 = 1 / self.K**2
        f = k2 * (self.w * e**2).sum()
        g = self.PT @ ((2 * k2 * self.w * e / rad)[:, None] * p)
        # stay near the true compass bearing unless there is a reason not to
        perp = p[:, 0] * -self.u[:, 1] + p[:, 1] * self.u[:, 0]
        f += turn * k2 * (self.w * perp**2).sum()
        g += self.PT @ ((2 * turn * k2 * self.w * perp)[:, None]
                        * np.column_stack([-self.u[:, 1], self.u[:, 0]]))
        # the station is the origin
        o = self.O @ c
        f += 400 * (o**2).sum()
        g += 800 * (self.O.T @ o)
        # stiffness of the sheet
        Rc = self.R @ c
        f += (c * Rc).sum()
        g += 2 * Rc
        # no folding, and no needless shearing
        a, b = self.Dx @ c, self.Dy @ c
        det = a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
        q = det / self.floor
        eps = 0.05
        s = np.maximum(q, eps)
        phi = np.where(q < 1, -np.log(s) + s - 1, 0) + np.where(q < eps, (1 - 1 / eps) * (q - eps), 0)
        dphi = np.where(q < 1, 1 - 1 / s, 0) / self.floor
        W = 30.0 / self.n * 20
        f += W * phi.sum()
        dd = W * dphi
        # Dirichlet-over-area: 2 for a similarity, large when sheared
        num = (a**2).sum(1) + (b**2).sum(1)
        sd = np.maximum(det, eps * self.floor)
        C = conf * 100 / self.n
        f += C * (num / sd).sum()
        ga = 2 * C * a / sd[:, None]
        gb = 2 * C * b / sd[:, None]
        dd = dd - C * np.where(det > eps * self.floor, num / sd**2, 0)
        ga += dd[:, None] * np.column_stack([b[:, 1], -b[:, 0]])
        gb += dd[:, None] * np.column_stack([-a[:, 1], a[:, 0]])
        g += self.DxT @ ga + self.DyT @ gb
        return f, g.ravel()


def fit_warp(xy, minutes, weight, dest_xy, K, sheet=SHEET, bend=0.004, floor=0.08, iters=1500):
    """Control points (km, station at the origin) of the time map."""
    dest_xy = np.asarray(dest_xy, float)
    c = (sheet.controls() - dest_xy) * 1.0
    for b, fl, n in ((bend * 30, floor * 3, iters // 4), (bend * 5, floor * 2, iters // 4), (bend, floor * 1.5, iters)):
        prob = _WarpProblem(sheet, xy, minutes, weight, dest_xy, K, b, fl)
        c = minimize(prob, c.ravel(), jac=True, method="L-BFGS-B",
                     options={"maxiter": n, "maxcor": 30, "maxfun": n * 2}).x.reshape(-1, 2)
    return c - sheet.matrix([dest_xy[0]], [dest_xy[1]]) @ c


def determinant(c, sheet, x, y):
    a, b = sheet.matrix(x, y, 1, 0) @ c, sheet.matrix(x, y, 0, 1) @ c
    return a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0]
