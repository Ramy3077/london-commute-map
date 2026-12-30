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
  return { ...mesh(sheet, verts, index), sure: new Float32Array(sure), nx, ny };
}

export function buildScene(sheet, geo) {
  const [x0, y0, x1, y1] = sheet.rect;
  const edge = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const stations = sheet.data.stations.map((s) => [s.x, s.y]);
  return {
    sheet,
    ground: cloth(sheet, geo, 101),
    fine: () => cloth(sheet, geo, 404), // for print
    river: mesh(sheet, geo.river.v, geo.river.i),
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
