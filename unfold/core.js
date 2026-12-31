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

// How one point of the cloth moves, 0 to 1: it is drawn back a little (`lead`),
// pulled, carried slightly too far (`over`) and swings back to rest.
export function pull(t, lead = 0, over = 0.02) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const g = Math.min(Math.max((t - 0.08) / 0.64, 0), 1), r = Math.max((t - 0.6) / 0.4, 0);
  const s = g * g * g * (g * (g * 6 - 15) + 10) + 1.3 * over * Math.sin(2 * Math.PI * r) * (1 - r);
  return t < 0.2 ? s - lead * Math.sin((Math.PI * t) / 0.2) ** 2 : s;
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

const timed = (w) => w.some((v, i) => i > 0 && v > 0.01);
const changes = (from, to) => timed(from) && timed(to) && from.some((v, i) => i > 0 && v > 0.01 && to[i] < 0.01);
export function passage(from, to, s, h = changes(from, to) ? BREATH : 0) {
  const a = (1 - s) * (1 - s), m = 2 * s * (1 - s), b = s * s;
  return from.map((v, i) => a * v + b * to[i] + m * ((1 - h) * (v + to[i]) / 2 + (i === 0 ? h : 0)));
}

// A motion is the whole sheet on its way from one set of weights to another.
// The pull starts at station `k` and travels outwards: a point `tau` of the way
// to the rim starts `lag` x tau late. Its `clock` runs from 0 to 1. `even`
// closes the wave up again when a journey is interrupted.
//
// The limits here are measured, not chosen by eye: a longer lag folds the
// sheet between two time maps. tests/unfold_core.test.mjs holds them.
export const REACH = 75; // minutes at which the wave counts as arrived
export const WAVES = {
  fold: { lag: 0.7, lead: 0.025, over: 0.02, breath: 0 },
  back: { lag: 0.7, lead: 0, over: 0.02, breath: 0 },
  travel: { lag: 0.2, lead: 0, over: 0.01, breath: BREATH },
  mixed: { lag: 0.2, lead: 0, over: 0.01, breath: 0 }, // some other station's map is still in the cloth
  recolour: { lag: 1, lead: 0, over: 0, breath: 0 },
};
export const waveFor = (from, to, k) => {
  if (from.every((v, i) => Math.abs(v - to[i]) < 0.001)) return WAVES.recolour;
  if (changes(from, to)) return WAVES.travel;
  if ([from, to].some((w) => w.some((v, i) => i > 0 && i !== k + 1 && v > 0.01))) return WAVES.mixed;
  return to[0] > from[0] ? WAVES.back : WAVES.fold;
};

// A change of mind runs a journey backwards, but only one that set out from
// rest: a journey launched mid-air started from a blend that is nobody's map.
export const turnsBack = (was, to) => !!was && was.whole && !was.closing && was.from.dest === to.dest && was.from.fold === to.fold;

// `refs` is where the station sits in each state; positions are taken from it,
// so the station is the still point the cloth moves around.
export const motion = (o) => ({ clock: 1, even: 0, lag: 0, lead: 0, over: 0, breath: 0, colourTo: o.colour, to: o.from, ...o });
export const reached = (m, pos, i = 0) => Math.min(Math.hypot(pos[i + 2 + 2 * m.k], pos[i + 3 + 2 * m.k]) / m.rim, 1);
export function progress(m, tau) {
  const late = tau + (0.5 - tau) * m.even;
  return pull(Math.min(Math.max(m.clock * (1 + m.lag) - m.lag * late, 0), 1), m.lead, m.over);
}
export const weightsAt = (m, tau) => passage(m.from, m.to, progress(m, tau), m.breath);
export function place(m, pos, i = 0) {
  const w = weightsAt(m, reached(m, pos, i));
  let x = 0, y = 0;
  for (let s = 0; s < STATES; s++) {
    x += w[s] * (pos[i + 2 * s] - m.refs[2 * s]);
    y += w[s] * (pos[i + 2 * s + 1] - m.refs[2 * s + 1]);
  }
  return [x, y];
}

// ---------- ink ----------

// A split fountain: two inks loaded side by side and allowed to run together
// on the roller. Minutes to the station decide where on the roller you are.
export const FOUNTAIN = [
  [0, 0xf2, 0x3a, 0x17],
  [16, 0xe8, 0x35, 0x1c],
  [30, 0xa5, 0x2b, 0x2f],
  [42, 0x4a, 0x2c, 0x45],
  [54, 0x0c, 0x50, 0x5c],
  [75, 0x0a, 0x7a, 0x74],
];


// The same plate on two papers. `glow` is how brightly the stations are lit.
export const PAPERS = {
  day: {
    paper: "#d9e1dc", sheet: "#f3f6f1", ink: "#10211f", river: "#10211f", wave: "#7fa39d", rail: "#10211f",
    ring: "#f3f6f1", ringInk: 0.95,
    shadow: "#1c3a36", dusk: "#6f938f", shade: 1.7, depth: 0.5, relief: 0.55, swell: 0.6, glow: 0, fountain: FOUNTAIN,
  },
  night: {
    paper: "#0a1013", sheet: "#121c21", ink: "#edf2ea", river: "#062a35", wave: "#6fd0cf", rail: "#dfe8e0", ring: "#ffe6c4", ringInk: 0.62,
    shadow: "#000000", dusk: "#101a24", shade: 1.5, depth: 0.85, relief: 0.5, swell: 1, glow: 0.5,
    fountain: [[0, 0xff, 0x62, 0x2e], [16, 0xff, 0x4c, 0x30], [30, 0xc9, 0x3d, 0x55], [42, 0x83, 0x4c, 0x86], [54, 0x2f, 0x7f, 0x98], [75, 0x23, 0xa3, 0x96]],
  },
};
export const PAPER = PAPERS.day.paper, SHEET = PAPERS.day.sheet, INK = PAPERS.day.ink;

export function ink(t, F = FOUNTAIN) {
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

// Which names to show through a whole move, decided before it starts. `boxes[j]`
// is every name's box at step j in order of importance (null: not wanted), and
// `busy[j]` the space already taken. A name keeps only stretches in which it is
// clear for at least `least` steps, so none blinks and none is ever run over.
export function planLabels(boxes, busy, least = 6, slack = 2) {
  const steps = boxes.length, n = boxes[0].length, taken = busy.map((b) => [...b]);
  return Array.from({ length: n }, (_, i) => {
    const clear = boxes.map((row, j) => {
      const b = row[i];
      return !!b && !taken[j].some((t) => b.x - slack < t.x + t.w && b.x + b.w + slack > t.x && b.y - slack < t.y + t.h && b.y + b.h + slack > t.y);
    });
    for (let j = 0; j < steps;) {
      if (!clear[j]) { j++; continue; }
      let e = j;
      while (e < steps && clear[e]) e++;
      if (e - j < least && e < steps) clear.fill(false, j, e);
      j = e;
    }
    clear.forEach((ok, j) => { if (ok) taken[j].push(boxes[j][i]); });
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
  const say = Math.abs(off) < 1.5 ? "The map draws it true to about a minute." : `The map draws it ${mins(Math.abs(off))} too ${off > 0 ? "far out" : "close in"}.`;
  return Math.abs(spot - drawn) < 1.5 ? say : `${say} The dot is the district’s centre, at ${mins(spot)}.`;
}

// The comparison that says most about one place: a district farther out that
// gets in sooner, or a nearer one that it beats itself. `km` and `t` read a
// place's distance and time. Three minutes is the least that counts, because
// that is roughly how well the surface knows a time; one-sample districts are
// left out; and the sheet must draw the pair the way the words tell it.
// The opening's own pair. The find with the largest ratio rests on two samples
// near Pimlico; these districts have five and eleven.
export const OPENING = { dest: 0, places: ["E12", "SE15"] };
export const MARGIN = 3;
export function duel(p, all, { km, t, drawn }) {
  const d = km(p), mine = Math.round(t(p));
  const rest = all.filter((q) => q.id !== p.id && q.n >= 2);
  const quicker = rest.filter((q) => km(q) > d && t(q) <= mine - MARGIN);
  const slower = rest.filter((q) => km(q) < d && t(q) >= mine + MARGIN);
  const best = (list, ratio, seen) => list.filter((q) => q.name !== p.name && seen(q)).map((q) => ({ other: q, ratio: ratio(q) })).filter((c) => c.ratio >= 1.1).sort((a, b) => b.ratio - a.ratio)[0];
  // Next to the station every ratio is huge and means nothing.
  const lost = d > 0.8 && best(quicker, (q) => km(q) / d, (q) => drawn(q) < drawn(p) - 1.5);
  const won = best(slower.filter((q) => km(q) > 0.8), (q) => d / km(q), (q) => drawn(q) > drawn(p) + 1.5);
  const beaten = !!lost && (!won || lost.ratio >= won.ratio), pick = beaten ? lost : won;
  return { mine, km: d, quicker: quicker.length, slower: slower.length, beaten, gap: pick ? Math.abs(t(pick.other) - mine) : 0, ...pick };
}
const times = (r) => (r < 1.3 ? "farther out than" : r >= 1.95 && r < 2.05 ? "twice as far as" : `${r.toFixed(1)} times as far as`);
// One sentence that can be sent to somebody who has not seen the map.
export function boast(p, d, name) {
  if (!d.other) return `${p.name} is ${miles(d.km)} from ${name}, and the journey takes ${mins(d.mine)}.`;
  const [far, near] = d.beaten ? [d.other, p] : [p, d.other];
  return `${far.name} is ${times(d.ratio)} ${near.name}, and gets to ${name} ${mins(d.gap)} sooner.`;
}
export function tally(p, d) {
  const n = d.beaten ? d.quicker : d.slower;
  if (!d.other) return "";
  const s = n === 1 ? "" : "s";
  return d.beaten ? `${n} district${s} farther out get${n === 1 ? "s" : ""} in at least ${MARGIN} minutes sooner.` : `It beats ${n} closer district${s} by at least ${MARGIN} minutes.`;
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
      d: `${a.name} faces ${name} across the Thames, ${miles(f.km)} away. It takes ${a.t[k]} minutes door to station, the slowest going of any district with at least two samples and more than a mile and a quarter from its station.`,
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
// A postcode with its second half begun ("SW9 1", "N87AB") means that district
// and no other: its sector if we have it, then the district, then its other
// sectors. "SE2 9AB" is never SE21, and "SE1 9" is never SE19.
export function search(index, query, limit = 7) {
  const code = /^([a-z]{1,2}\d[a-z\d]?)(?: (\d)[a-z]{0,2}|(\d)[a-z]{2})$/.exec(normalise(query));
  if (!code) return match(index, query, limit);
  const like = (test) => index.filter((it) => it.code && test(normalise(it.code)));
  for (const test of [(c) => c === `${code[1]} ${code[2] ?? code[3]}`, (c) => c === code[1], (c) => c.startsWith(`${code[1]} `)]) {
    const found = like(test);
    if (found.length) return found.slice(0, limit);
  }
  return [];
}
function match(index, query, limit) {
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
