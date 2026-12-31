import { BOARD, EXIT } from "./core.js";
import { CREW } from "./crew.js";

// Draws the night map: rail, river, everyone's light, lamps. No state of its
// own beyond the view; app.js tells it what moment to draw.

const LAT0 = 51.515, LNG0 = -0.085, KX = 69.29, KY = 111.195;
export const world = s => [(s.lng - LNG0) * KX, -(s.lat - LAT0) * KY];

const STEPS = 10;
export class NightMap {
  constructor(canvas, net) {
    this.canvas = canvas; this.ctx = canvas.getContext("2d"); this.net = net;
    this.pos = net.stations.map(world);
    this.river = net.river.map(([lng, lat]) => world({ lng, lat }));
    this.view = { x: 0, y: 0, k: 40 };
    this.curves = net.hops.map(([, a, b], i) => {
      const A = this.pos[a], B = this.pos[b], [ax, ay, bx, by] = net.bends[i];
      const C = [A[0] + ax * KX / 3, A[1] - ay * KY / 3], D = [B[0] + bx * KX / 3, B[1] - by * KY / 3];
      return this.sample(A, C, D, B);
    });
    // Fast trains run along the track of slower ones, which may do the same.
    const full = i => {
      if (!net.along?.[i]) return this.curves[i];
      let here = net.hops[i][1];
      return net.along[i].flatMap((j, k) => {
        const line = full(j), back = net.hops[j][1] !== here;
        here = net.hops[j][back ? 1 : 2];
        return (back ? [...line].reverse().map(([x, y, a, b]) => [x, y, -a, -b]) : line).slice(k ? 1 : 0);
      });
    };
    const drawn = net.hops.map((_, i) => full(i));
    this.track = this.curves.filter((_, i) => !net.along?.[i]);
    this.curves = drawn;
    this.lamp = this.glow("255,190,70", 128);
    this.sparks = CREW.map(c => this.glow([1, 3, 5].map(i => parseInt(c.color.slice(i, i + 2), 16)).join(), 48));
    const degree = net.stations.map(s => s.lines.length);
    this.lengths = {};
    this.byWeight = net.stations.map((_, i) => i).sort((a, b) => degree[b] - degree[a]);
    this.resize();
  }
  sample(A, C, D, B) {
    const p = [];
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, u = 1 - t;
      const at = j => u * u * u * A[j] + 3 * u * u * t * C[j] + 3 * u * t * t * D[j] + t * t * t * B[j];
      p.push([at(0), at(1)]);
    }
    return this.normals(p);
  }
  // Points with unit normals, so that people's light can run side by side.
  normals(p) {
    return p.map(([x, y], i) => {
      const a = p[Math.max(0, i - 1)], b = p[Math.min(p.length - 1, i + 1)];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      return [x, y, -(b[1] - a[1]) / l, (b[0] - a[0]) / l];
    });
  }
  glow(rgb, size) {
    const c = document.createElement("canvas"); c.width = c.height = size;
    const g = c.getContext("2d"), r = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    [[0, 1], [0.12, 0.7], [0.35, 0.25], [0.65, 0.07], [1, 0]].forEach(([o, a]) => r.addColorStop(o, `rgba(${rgb},${a})`));
    g.fillStyle = r; g.fillRect(0, 0, size, size);
    return c;
  }
  resize(most = 2) {
    const r = this.canvas.getBoundingClientRect();
    this.w = r.width; this.h = r.height;
    this.dpr = Math.min(most, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(r.width * this.dpr); this.canvas.height = Math.round(r.height * this.dpr);
  }
  xy([x, y]) { const v = this.view; return [(x - v.x) * v.k + this.w / 2, (y - v.y) * v.k + this.h / 2]; }
  at(s) { return this.xy(this.pos[s]); }
  nearest(px, py) {
    let best = 0, d = Infinity;
    this.pos.forEach((p, i) => { const [x, y] = this.xy(p), q = (x - px) ** 2 + (y - py) ** 2; if (q < d) { d = q; best = i; } });
    return { station: best, px: Math.sqrt(d) };
  }
  // The view that shows these stations with room for signs and tokens.
  frame(list, pad) {
    const p = (list.length ? list : [...this.pos.keys()]).map(i => this.pos[i]);
    const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min((this.w - pad.left - pad.right) / Math.max(x1 - x0, 3), (this.h - pad.top - pad.bottom) / Math.max(y1 - y0, 3));
    const z = Math.min(150, Math.max(8, k));
    return { k: z, x: (x0 + x1) / 2 - (pad.left - pad.right) / 2 / z, y: (y0 + y1) / 2 - (pad.top - pad.bottom) / 2 / z };
  }
  zoom(f, px = this.w / 2, py = this.h / 2) {
    const v = this.view, k = Math.min(260, Math.max(8, v.k * f));
    const wx = (px - this.w / 2) / v.k + v.x, wy = (py - this.h / 2) / v.k + v.y;
    this.clamp({ k, x: wx - (px - this.w / 2) / k, y: wy - (py - this.h / 2) / k });
  }
  clamp(v) { this.view = { k: v.k, x: Math.max(-11, Math.min(11, v.x)), y: Math.max(-11, Math.min(11, v.y)) }; }

  // Every stretch of track or street that a person's light runs along, with the
  // minute it enters and leaves. Reused until they move.
  strands(graph, trip) {
    const n = graph.n, seen = new Map();
    const place = v => (v < n ? v : v < 2 * n ? v - n : graph.at[v - 2 * n][1]);
    const paths = [];
    for (let s = 0; s < n; s++) {
      const path = [];
      for (let v = trip.node(s); trip.from[v] >= 0; v = trip.from[v]) {
        const how = trip.how[v], u = trip.from[v];
        if (how === BOARD || how === EXIT) continue;
        if (!seen.has(v)) {
          const ride = how >= 0, a = place(u), b = place(v);
          const line = ride ? this.curves[how] : this.normals([0, 0.5, 1].map(t => [0, 1].map(j => this.pos[Math.min(a, b)][j] * (1 - t) + this.pos[Math.max(a, b)][j] * t)));
          seen.set(v, { line, back: ride ? this.net.hops[how][1] !== a : a > b, ride, t0: trip.time[u], t1: trip.time[v] });
        }
        path.push(seen.get(v));
      }
      paths.push(path.reverse());
    }
    return { all: [...seen.values()], paths };
  }
  // off is measured to one side of the direction of travel, so a strand stays on
  // its own side through every station. on carries straight on from the last one.
  trace(e, f, off, on = false) {
    const { ctx, view: v } = this, p = e.line, n = p.length - 1, hx = this.w / 2, hy = this.h / 2, end = f * n;
    if (e.back) off = -off;
    let x, y;
    for (let i = 0; ; i++) {
      const j = Math.min(i, end), lo = Math.floor(j), r = j - lo;
      const A = p[e.back ? n - lo : lo], B = p[e.back ? n - Math.min(n, lo + 1) : Math.min(n, lo + 1)];
      x = (A[0] + (B[0] - A[0]) * r - v.x) * v.k + hx + (A[2] + (B[2] - A[2]) * r) * off;
      y = (A[1] + (B[1] - A[1]) * r - v.y) * v.k + hy + (A[3] + (B[3] - A[3]) * r) * off;
      if (i || on) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      if (i >= end) return [x, y];
    }
  }

  // River and track only change when the view does, so they are kept as a picture.
  ground() {
    const { w, h, view: v, canvas } = this, key = [v.x, v.y, v.k, canvas.width, canvas.height].join();
    const c = (this.still ??= document.createElement("canvas"));
    if (c.key === key) return c;
    c.key = key; c.width = canvas.width; c.height = canvas.height;
    const live = this.ctx, ctx = (this.ctx = c.getContext("2d"));
    ctx.scale(c.width / w, c.height / h);
    ctx.fillStyle = "#0d2b28"; ctx.fillRect(0, 0, w, h);
    ctx.lineCap = ctx.lineJoin = "round";
    ctx.beginPath();
    this.river.forEach((p, i) => { const [x, y] = this.xy(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.closePath(); ctx.fillStyle = "#061a1c"; ctx.fill();
    ctx.beginPath();
    for (const line of this.track) this.trace({ line }, 1, 0);
    ctx.strokeStyle = "#285a51"; ctx.lineWidth = Math.min(2, 0.9 + v.k / 120); ctx.stroke();

    this.ctx = live;
    return c;
  }

  // scene: { people:[{crew, strands}], t, settle 0..1, lamps: per-station 0..1, place, names }
  draw(scene) {
    const { ctx, w, h, view: v } = this, { people, t, settle, lamps, place, group = [] } = scene;
    ctx.setTransform(this.canvas.width / w, 0, 0, this.canvas.height / h, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(this.ground(), 0, 0, w, h);
    ctx.lineCap = ctx.lineJoin = "round";

    const n = people.length, gap = Math.min(3.4, 1.7 + v.k / 60);
    // The quarter step keeps people apart when they pass in opposite directions.
    const off = i => (i - (n - 1) / 2 + (n > 1 ? 0.25 : 0)) * gap;
    ctx.globalCompositeOperation = "lighter";
    if (lamps) lamps.forEach((g, s) => {
      if (g < 0.02) return;
      const [x, y] = this.at(s), r = Math.max(30, v.k * 1.25) * (0.7 + 0.5 * g);
      ctx.globalAlpha = 0.62 * g;
      ctx.drawImage(this.lamp, x - r, y - r, 2 * r, 2 * r);
    });
    ctx.globalCompositeOperation = "source-over";

    people.forEach((p, i) => {
      const { color } = CREW[p.crew], heads = [];
      for (const ride of [true, false]) {
        ctx.beginPath();
        for (const e of p.strands.all) {
          if (e.ride !== ride || t <= e.t0) continue;
          const f = Math.min(1, (t - e.t0) / (e.t1 - e.t0 || 1)), end = this.trace(e, f, off(i));
          if (f < 1) heads.push(end);
        }
        ctx.setLineDash(ride ? [] : [1, 6]);
        ctx.strokeStyle = color; ctx.lineWidth = ride ? gap * 0.8 : 1.8;
        ctx.globalAlpha = (ride ? 0.95 : 0.6) * (1 - 0.78 * settle);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      if (settle < 1) {
        ctx.globalCompositeOperation = "lighter"; ctx.globalAlpha = 1 - settle;
        for (const [x, y] of heads) ctx.drawImage(this.sparks[p.crew], x - 15, y - 15, 30, 30);
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#fff";
        for (const [x, y] of heads) { ctx.beginPath(); ctx.arc(x, y, 1.7, 0, 7); ctx.fill(); }
      }
    });

    if (settle > 0 && place !== null) {
      // Everyone is heading the same way here, so sides never cross.
      // The dark casing goes down for everyone first, so strands sit side by side.
      const wide = Math.max(3.4, gap * 1.25), side = i => (i - (n - 1) / 2) * wide;
      for (const casing of [true, false]) people.forEach((p, i) => {
        const path = p.strands.paths[place];
        for (const ride of [true, false]) {
          ctx.beginPath();
          let last = null;
          for (const e of path) { if (e.ride === ride) this.trace(e, 1, side(i), last?.ride === ride); last = e; }
          ctx.setLineDash(ride || casing ? [] : [1, 7]);
          ctx.globalAlpha = settle * (casing ? 0.75 : 1);
          ctx.strokeStyle = casing ? "#0a2220" : CREW[p.crew].color;
          ctx.lineWidth = casing ? wide + 3 : ride ? wide * 0.92 : 2.8;
          ctx.stroke();
        }
      });
      ctx.setLineDash([]);
    }

    ctx.globalAlpha = 1;
    this.pos.forEach((p, s) => {
      const [x, y] = this.xy(p);
      if (x < -9 || y < -9 || x > w + 9 || y > h + 9) return;
      const g = lamps ? lamps[s] : 0, big = s === place && settle > 0.05;
      ctx.beginPath(); ctx.arc(x, y, big ? 7.5 : 1.7 + Math.min(1.4, v.k / 80) + g * 2, 0, 7);
      ctx.fillStyle = big ? "#fff6dc" : g > 0.05 ? `rgba(255,${Math.round(205 + 35 * g)},${Math.round(120 + 90 * g)},${0.55 + 0.45 * g})` : "#7fa596";
      ctx.fill();
      if (big) { ctx.lineWidth = 3; ctx.strokeStyle = "#ffc64a"; ctx.stroke(); }
      else if (settle > 0.05 && group.includes(s)) { ctx.beginPath(); ctx.arc(x, y, 8, 0, 7); ctx.lineWidth = 2.5; ctx.strokeStyle = "#ffc64a"; ctx.stroke(); }
    });
    this.labels(scene);
  }

  labels({ people, avoid = [], first = [] }) {
    const { ctx } = this, boxes = [...avoid];
    const limit = first.length + Math.round(Math.min(120, (this.w * this.h) / 26000 * Math.max(1, this.view.k / 42)));
    ctx.font = "600 12px Figtree, system-ui, sans-serif"; ctx.textBaseline = "middle"; ctx.lineJoin = "round";
    let drawn = 0;
    for (const s of new Set([...first, ...this.byWeight])) {
      if (drawn >= limit) break;
      const [x, y] = this.at(s);
      if (x < 4 || y < 4 || x > this.w - 4 || y > this.h - 4) continue;
      const own = people.some(p => p.station === s), gap = own ? 21 : 8;
      const name = this.net.stations[s].name, len = (this.lengths[name] ??= ctx.measureText(name).width);
      const spots = [[x + gap, y], [x - gap - len, y], [x - len / 2, y + gap + 7], [x - len / 2, y - gap - 7]];
      const spot = spots.find(([a, b]) => a > 4 && a + len < this.w - 4 && b > 8 && b < this.h - 8
        && boxes.every(q => a > q[2] || a + len < q[0] || b - 8 > q[3] || b + 8 < q[1]));
      if (!spot) continue;
      boxes.push([spot[0] - 5, spot[1] - 9, spot[0] + len + 5, spot[1] + 9]);
      drawn++;
      ctx.strokeStyle = "rgba(10,34,32,.85)"; ctx.lineWidth = 3.5; ctx.strokeText(name, spot[0], spot[1]);
      ctx.fillStyle = first.includes(s) ? "#fff1cf" : "#a9c4b5"; ctx.fillText(name, spot[0], spot[1]);
    }
  }
}
