// Turns the baked geometry into flat arrays that know where every vertex sits
// in all five states. Both renderers (WebGL on screen, Canvas for the poster)
// read these.

const RULE_STEP = 0.14; // km between points along long straight edges

function densify(line, step) {
  const out = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = line[i - 1], [bx, by] = line[i];
    const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push([ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n]);
  }
  return out;
}

// A layer of polylines. `starts` marks where each line begins in `pos`.
function polylines(sheet, lines, step) {
  const dense = lines.map((l) => densify(l, step));
  const n = dense.reduce((s, l) => s + l.length, 0);
  const pos = new Float32Array(n * 10), time = new Float32Array(n * 4), starts = [];
  let i = 0;
  for (const l of dense) {
    starts.push(i);
    for (const [x, y] of l) sheet.locate(x, y, pos, i * 10, time, i++ * 4);
  }
  starts.push(n);
  return { pos, time, starts, count: n };
}

function mesh(sheet, verts, index) {
  const pos = new Float32Array(verts.length * 10), time = new Float32Array(verts.length * 4);
  verts.forEach(([x, y], i) => sheet.locate(x, y, pos, i * 10, time, i * 4));
  return { pos, time, index: new Uint16Array(index), count: verts.length };
}

// The cloth: one row of vertices per ruled line, each knowing how surely the
// ground beneath it was sampled.
function cloth(sheet, geo, nx) {
  const [x0, , x1] = sheet.rect, rows = geo.ruling, ny = rows.length - 1, verts = [], index = [], sure = [];
  rows.forEach((r, j) => {
    for (let i = 0; i <= nx; i++) {
      const x = x0 + ((x1 - x0) * i) / nx;
      verts.push([x, r.y]);
      sure.push(r.u.some(([a, b]) => x >= a && x <= b) ? 0 : 1);
      if (i < nx && j < ny) {
        const a = j * (nx + 1) + i, b = a + nx + 1;
        index.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  });
  return { ...mesh(sheet, verts, index), sure: new Float32Array(sure), nx, ny, x0, x1, ys: rows.map((r) => r.y) };
}

// Slack cloth stands up in ridges and stretched cloth lies flat. Height is how
// tightly each patch is gathered; what is kept is its slope towards a light at
// the top left, once per time map, so a frame only has to blend four numbers.
export function relief(g) {
  const row = g.nx + 1, out = new Float32Array(g.count * 4);
  for (let d = 0; d < 4; d++) {
    const X = (v) => g.pos[v * 10 + 2 + 2 * d], Y = (v) => g.pos[v * 10 + 3 + 2 * d];
    const J = [], high = new Float32Array(g.count);
    const around = (v) => {
      const j = Math.floor(v / row), i = v % row, a = i ? v - 1 : v, b = i < g.nx ? v + 1 : v, c = j ? v - row : v, e = j < g.ny ? v + row : v;
      return [a, b, c, e, (g.x1 - g.x0) / g.nx * (b - a), g.ys[Math.floor(e / row)] - g.ys[Math.floor(c / row)]];
    };
    for (let v = 0; v < g.count; v++) {
      const [a, b, c, e, dx, dy] = around(v);
      const j = [(X(b) - X(a)) / dx, (Y(b) - Y(a)) / dx, (X(e) - X(c)) / dy, (Y(e) - Y(c)) / dy];
      J.push(j);
      high[v] = -Math.log(Math.max(j[0] * j[3] - j[1] * j[2], 0.05));
    }
    for (let v = 0; v < g.count; v++) {
      const [a, b, c, e, dx, dy] = around(v), [xx, xy, yx, yy] = J[v];
      const hx = (high[b] - high[a]) / dx, hy = (high[e] - high[c]) / dy, det = Math.max(xx * yy - xy * yx, 0.25);
      const gx = (hx * yy - hy * xy) / det, gy = (hy * xx - hx * yx) / det;
      out[v * 4 + d] = Math.tanh((gx * 0.6 - gy * 0.8) * 0.55);
    }
  }
  return out;
}

// Distance to the nearest bank, km, positive in the water, on a grid over the
// unwarped sheet. The banks and the engraver's water lines are cut from it, so
// they stretch with the cloth. Where the river leaves the sheet is not a bank.
export function water(sheet, ring, step = 0.02, reach = 0.24) {
  const [x0, y0, x1, y1] = sheet.rect, w = Math.round((x1 - x0) / step), h = Math.round((y1 - y0) / step);
  const far = new Float32Array(w * h).fill(reach), out = new Float32Array(w * h);
  const rim = (a, b, i, v) => Math.abs(a[i] - v) < 0.02 && Math.abs(b[i] - v) < 0.02;
  const n = ring.length, cross = Array.from({ length: h }, () => []);
  for (let s = 0; s < n; s++) {
    const a = ring[s], b = ring[(s + 1) % n], dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy;
    if (L === 0) continue;
    const lo = Math.max(0, Math.ceil((Math.min(a[1], b[1]) - y0) / step - 0.5)), hi = Math.min(h - 1, Math.floor((Math.max(a[1], b[1]) - y0) / step - 0.5));
    for (let j = lo; j <= hi; j++) {
      const y = y0 + (j + 0.5) * step;
      if (a[1] <= y !== b[1] <= y) cross[j].push(a[0] + (dx * (y - a[1])) / dy);
    }
    if (rim(a, b, 0, x0) || rim(a, b, 0, x1) || rim(a, b, 1, y0) || rim(a, b, 1, y1)) continue;
    const cell = (v, o) => Math.floor((v - o) / step);
    for (let j = Math.max(0, cell(Math.min(a[1], b[1]) - reach, y0)); j <= Math.min(h - 1, cell(Math.max(a[1], b[1]) + reach, y0)); j++) {
      for (let i = Math.max(0, cell(Math.min(a[0], b[0]) - reach, x0)); i <= Math.min(w - 1, cell(Math.max(a[0], b[0]) + reach, x0)); i++) {
        const px = x0 + (i + 0.5) * step - a[0], py = y0 + (j + 0.5) * step - a[1];
        const k = Math.min(Math.max((px * dx + py * dy) / L, 0), 1), d = Math.hypot(px - k * dx, py - k * dy);
        if (d < far[j * w + i]) far[j * w + i] = d;
      }
    }
  }
  for (let j = 0; j < h; j++) {
    cross[j].sort((a, b) => a - b);
    for (let i = 0, c = 0; i < w; i++) {
      while (c < cross[j].length && cross[j][c] < x0 + (i + 0.5) * step) c++;
      out[j * w + i] = c % 2 ? far[j * w + i] : -far[j * w + i];
    }
  }
  return { data: out, w, h };
}

export function buildScene(sheet, geo) {
  const [x0, y0, x1, y1] = sheet.rect;
  const edge = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const stations = sheet.data.stations.map((s) => [s.x, s.y]);
  return {
    sheet,
    ground: cloth(sheet, geo, 151),
    water: () => water(sheet, geo.river.ring),
    fine: () => cloth(sheet, geo, 404), // for print
    riverRing: polylines(sheet, [geo.river.ring], 0.12),
    edge: polylines(sheet, [edge], RULE_STEP),
    boroughs: polylines(sheet, geo.boroughs, 0.12),
    rail: polylines(sheet, geo.rail, 0.12),
    rings: sheet.dests.map((d) => d.rings.map(([minutes, lines]) => ({ minutes, ...polylines(sheet, lines, 0.12) }))),
    stations: mesh(sheet, stations, []),
  };
}

// Half-extents and middle of the sheet in each state, so the camera can frame
// all five the same way.
export function frames(scene) {
  const { pos, count } = scene.edge;
  return [0, 1, 2, 3, 4].map((s) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = pos[i * 10 + 2 * s], y = pos[i * 10 + 2 * s + 1];
      a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y);
    }
    return { x: (a + c) / 2, y: (b + d) / 2, w: c - a, h: d - b };
  });
}
