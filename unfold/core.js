// The parts of unfold.html that are pure arithmetic: evaluating the baked
// warps, blending between them, ink colours and label placement. No DOM, so
// tests/unfold_core.test.mjs can check them in Node.
//
// The page has five "states" of London: 0 is the ordinary map and 1..4 are the
// time maps, one per destination. Every drawn thing carries its position in
// all five, and a frame is nothing but five weights that add up to one.

export const STATES = 5;

// ---------- the baked bicubic B-spline sheet ----------

const basis = (u) => [
  (1 - u) ** 3 / 6,
  (3 * u ** 3 - 6 * u ** 2 + 4) / 6,
  (-3 * u ** 3 + 3 * u ** 2 + 3 * u + 1) / 6,
  u ** 3 / 6,
];

export class Sheet {
  constructor(data) {
    this.data = data;
    this.K = data.km_per_min;
    this.dests = data.dests;
    this.rect = data.rect;
    this.centre = [(data.rect[0] + data.rect[2]) / 2, (data.rect[1] + data.rect[3]) / 2];
  }

  // Positions in all five states, km, y up: [gx, gy, ax, ay, bx, by, ...].
  // State 0 is relative to the sheet's middle, 1..4 to their own station.
  // Also the travel time to each destination.
  locate(x, y, pos = new Float32Array(10), po = 0, time = new Float32Array(4), to = 0) {
    const s = this.data.sheet;
    const fx = (x - s.x0) / s.step, fy = (y - s.y0) / s.step;
    const ix = Math.min(Math.max(Math.floor(fx), 1), s.nx - 3);
    const iy = Math.min(Math.max(Math.floor(fy), 1), s.ny - 3);
    const bx = basis(fx - ix), by = basis(fy - iy);
    pos[po] = x - this.centre[0];
    pos[po + 1] = y - this.centre[1];
    for (let d = 0; d < 4; d++) {
      const { warp, time: field } = this.dests[d];
      let px = 0, py = 0, t = 0;
      for (let b = 0; b < 4; b++) {
        for (let a = 0; a < 4; a++) {
          const w = bx[a] * by[b], i = (iy + b - 1) * s.nx + ix + a - 1;
          px += w * warp[2 * i];
          py += w * warp[2 * i + 1];
          t += w * field[i];
        }
      }
      pos[po + 2 + 2 * d] = px;
      pos[po + 3 + 2 * d] = py;
      time[to + d] = Math.max(t, 0);
    }
    return { pos, time };
  }
}

export const blend = (pos, w, i = 0) => {
  let x = 0, y = 0;
  for (let s = 0; s < STATES; s++) {
    x += w[s] * pos[i + 2 * s];
    y += w[s] * pos[i + 2 * s + 1];
  }
  return [x, y];
};

// ---------- choreography ----------

// A slow lift, a long pull, then two per cent too far and back: paper, not
// rubber. The overshoot is inside the range the build checks for folds.
export function pull(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const g = Math.min(t / 0.8, 1);
  const s = g * g * g * (g * (g * 6 - 15) + 10);
  const tail = Math.max((t - 0.62) / 0.38, 0);
  return s + 0.02 * Math.sin(Math.PI * tail) * Math.sin(Math.PI * tail);
}

export const stateWeights = (dest, fold) => {
  const w = [1 - fold, 0, 0, 0, 0];
  w[dest + 1] = fold;
  return w;
};

// Going straight from one time map to another can fold the sheet (King's Cross
// to Paddington does). Relaxing part of the way back towards geography in the
// middle does not. BREATH is how far.
export const BREATH = 0.6;

export function passage(from, to, s) {
  const both = from.some((v, i) => i > 0 && v > 0.01 && to[i] < 0.01) && to.some((v, i) => i > 0 && v > 0.01);
  const h = both ? BREATH : 0;
  const a = (1 - s) * (1 - s), m = 2 * s * (1 - s), b = s * s;
  return from.map((v, i) => a * v + b * to[i] + m * ((1 - h) * (v + to[i]) / 2 + (i === 0 ? h : 0)));
}

// ---------- ink ----------

// A split fountain: two inks loaded side by side and allowed to run together
// on the roller. Minutes to the station decide where on the roller you are.
export const PAPER = "#dfe6e1";
export const SHEET = "#eef2ee";
export const INK = "#10211f";
export const FOUNTAIN = [
  [0, 0xf2, 0x3a, 0x17],
  [16, 0xe8, 0x35, 0x1c],
  [30, 0xa5, 0x2b, 0x2f],
  [42, 0x4a, 0x2c, 0x45],
  [54, 0x0c, 0x50, 0x5c],
  [75, 0x0a, 0x7a, 0x74],
];

export function ink(t) {
  const F = FOUNTAIN;
  if (t <= F[0][0]) return F[0].slice(1);
  for (let i = 1; i < F.length; i++) {
    if (t <= F[i][0]) {
      const k = (t - F[i - 1][0]) / (F[i][0] - F[i - 1][0]);
      return [1, 2, 3].map((c) => Math.round(F[i - 1][c] + k * (F[i][c] - F[i - 1][c])));
    }
  }
  return F[F.length - 1].slice(1);
}

// How much of each ruled line's pitch is ink. An engraver presses harder
// where there is more to say: near the station.
export const COVER = { near: 0.66, far: 0.3, from: 4, to: 64, unsure: 0.2 };
export function cover(t, sure = 1) {
  const g = Math.min(Math.max((t - COVER.from) / (COVER.to - COVER.from), 0), 1);
  const c = COVER.near + (COVER.far - COVER.near) * g * g * (3 - 2 * g);
  return COVER.unsure + (c - COVER.unsure) * sure;
}

// ---------- labels ----------

// Greedy, in order of importance: a label is shown if its box is clear of
// every box already shown. `held` labels (already visible) get a little slack
// so names do not flicker while the map is moving.
export function placeLabels(items, bounds, slack = 3) {
  const taken = [];
  return items.map((it) => {
    if (it.skip) return false;
    const g = it.held ? -slack : slack;
    const box = [it.x - g, it.y - g, it.x + it.w + g, it.y + it.h + g];
    const inside = it.x >= bounds[0] && it.y >= bounds[1] && it.x + it.w <= bounds[2] && it.y + it.h <= bounds[3];
    const clear = inside && !taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1]);
    if (clear) taken.push([it.x, it.y, it.x + it.w, it.y + it.h]);
    return clear;
  });
}

// ---------- words ----------

// The data is metric; the page is about London, so it speaks in miles.
export const MILE = 1.609344;
export const miles = (km) => {
  const n = (km / MILE).toFixed(1);
  return `${n} mile${n === "1.0" ? "" : "s"}`;
};
export const mins = (v) => {
  const n = Math.round(v);
  return `${n} minute${n === 1 ? "" : "s"}`;
};

// How far out a followed place is drawn. A district is judged as the page's
// published error judges it, by the median of its samples; `spot` is where its
// marker lands, which for a district round the station can be much closer in.
export function verdict(t, drawn, spot) {
  const off = drawn - t;
  const say = Math.abs(off) < 1.5 ? "Drawn within about a minute of that." : `Drawn ${mins(Math.abs(off))} too ${off > 0 ? "far out" : "close in"}.`;
  return Math.abs(spot - drawn) < 1.5 ? say : `${say} Its middle, marked here, sits at ${mins(spot)}.`;
}

// The words for a find. A superlative must carry the limits it was judged under.
export function describe(f, [a, b], name) {
  const k = f.dest;
  switch (f.kind) {
    case "neighbours": return {
      n: f.gap, u: "min", t: "Neighbours, until you leave the house",
      d: `${a.name} and ${b.name} are neighbours, ${miles(f.km)} apart. To ${name} one takes ${a.t[k]} minutes and the other ${b.t[k]}. No pair this close differs more, among districts with at least two samples.`,
    };
    case "farther-faster": return {
      n: `${f.ratio}×`, u: "", t: "Twice as far, and there first",
      d: `${a.name} is ${miles(f.km[0])} from ${name} and ${b.name} only ${miles(f.km[1])}. ${a.name} still wins, ${a.t[k]} minutes to ${b.t[k]}.`,
    };
    case "slowest": return {
      n: (f.kmh / MILE).toFixed(1), u: "mph", t: "Across the water, at walking pace",
      d: `${a.name} faces ${name} across the Thames, ${miles(f.km)} away. It takes ${a.t[k]} minutes door to desk, the slowest going of any district with at least two samples and more than a mile and a quarter from its station.`,
    };
    default: return {
      n: f.spread, u: "min", t: "The fairest place to meet",
      d: `${a.name} is ${a.t.slice(0, 3).join(", ")} and ${a.t[3]} minutes from the four stations. Whichever one you measure from, it barely moves, and nowhere else is as even.`,
    };
  }
}

export function normalise(s) {
  return s.toLowerCase().normalize("NFD").replace(/['’\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Rank search hits: whole-name start, then word start, then anywhere.
export function search(index, query, limit = 7) {
  const q = normalise(query);
  if (!q) return [];
  const tight = q.replace(/ /g, "");
  const out = [];
  for (const it of index) {
    const code = it.code ? normalise(it.code).replace(/ /g, "") : "";
    const name = normalise(it.name);
    let rank = -1;
    if (code === tight) rank = 0;
    else if (name.startsWith(q)) rank = 1;
    else if (code.startsWith(tight)) rank = 2;
    else if (name.includes(" " + q)) rank = 3;
    else if (name.includes(q)) rank = 4;
    if (rank >= 0) out.push([rank, name.length, it]);
  }
  return out.sort((a, b) => a[0] - b[0] || a[1] - b[1]).slice(0, limit).map((r) => r[2]);
}
