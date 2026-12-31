// Build data/fairground.json, the journey network behind fairground.html.
//
//     npm install --no-save tfl-ts@2.19.0 h3-js@4
//     node build_fairground.mjs            # fit, check, write
//     node build_fairground.mjs --check    # fit and report, write nothing
//
// This repo holds real TfL journey times to four stations only. Meeting anywhere
// needs times between every pair, so this fits a small journey model to them:
//
//   * the stations are the ones in data/base.json;
//   * which station follows which on each line is TfL's own route sequence, from
//     the snapshot in the tfl-ts package (MIT; underlying data TfL, OGL v3.0);
//   * how long a hop, a change, a walk or a bus takes is not guessed. It is fitted
//     to the 580 district times in data/, which came from TfL's Journey Planner.
//
// It then hides one destination at a time, fits to the other three and predicts
// the hidden one. That error is stored in the file and printed on the page.

import { execFile } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { cellToLatLng, latLngToCell } from "h3-js";
import { LINE_STATION_SEQUENCES, STATION_SEQUENCES_GENERATED_AT, STATION_HUB_LIST } from "tfl-ts/meta";
import { buildGraph, travel, rank, slug, km } from "./fairground/core.js";

const CHECK = process.argv.includes("--check");
const HIDE = process.argv.indexOf("--hide") > 0 ? +process.argv[process.argv.indexOf("--hide") + 1] : -1;
const read = f => JSON.parse(readFileSync(f, "utf8"));
const base = read("data/base.json");
const dests = read("data/destinations.json");

// ---------- stations and hops ----------

// data/base.json lists some interchanges more than once. One name each here.
const SAME = {
  "London Euston": "Euston", "London Liverpool Street": "Liverpool Street",
  "London Paddington": "Paddington", "Paddington (H&C Line)-Underground": "Paddington",
  "Stratford (London)": "Stratford", "Queens Park (London)": "Queen's Park",
  "Shepherd's Bush (Central)": "Shepherd's Bush", "Shepherds Bush": "Shepherd's Bush",
  "Custom House (for ExCel)": "Custom House", "New Cross ELL": "New Cross",
  "Battersea Power": "Battersea Power Station", "Battersea Power Station": "Battersea Power Station",
  "Cutty Sark (for Maritime Greenwich)": "Cutty Sark", "King's Cross St. Pancras": "King's Cross St Pancras",
  "St James Street (London)": "St James Street", "Cambridge Heath (London)": "Cambridge Heath",
  "Edgware Road (Circle Line)": "Edgware Road (Circle)", "Monument": "Bank", "Kensington (Olympia)": "Kensington Olympia",
};
const AKA = { "Bank": ["Monument"], "King's Cross St Pancras": ["St Pancras", "KGX"], "Custom House": ["ExCeL"],
  "Cutty Sark": ["Maritime Greenwich"], "Elephant & Castle": ["Elephant and Castle"], "Tottenham Court Road": ["Soho"],
  "Kensington Olympia": ["Olympia"] };
const bare = n => n.replace(/ (Underground|Rail|DLR) Station$/, "").replace(/ Station$/, "");
const canon = n => SAME[n] || n;

const LINES = {};     // id -> { name, mode }
for (const [id, l] of Object.entries(LINE_STATION_SEQUENCES))
  if (["tube", "dlr", "overground", "elizabeth-line"].includes(l.modeName))
    LINES[id] = { name: l.lineName, mode: l.modeName === "elizabeth-line" ? "elizabeth" : l.modeName };

const byName = new Map();
for (const s of base.stations) {
  const name = canon(s.name);
  const got = byName.get(name);
  if (got) { got.zone ||= s.zone; continue; }
  byName.set(name, { name, lat: s.lat, lng: s.lng, zone: s.zone, lines: new Set() });
}

const hopKeys = new Map();
const lineIds = Object.keys(LINES);
for (const id of lineIds) {
  const seq = LINE_STATION_SEQUENCES[id];
  const names = new Map(seq.stations.map(s => [s.id, canon(bare(s.name))]));
  for (const r of seq.orderedRoutes) {
    const stops = r.stationIds.map(s => names.get(s));
    for (let i = 0; i + 1 < stops.length; i++) {
      const [a, b] = [stops[i], stops[i + 1]].sort();
      if (a !== b && byName.has(a) && byName.has(b)) hopKeys.set(`${id}|${a}|${b}`, [id, a, b]);
    }
  }
}
for (const [id, a, b] of hopKeys.values()) { byName.get(a).lines.add(id); byName.get(b).lines.add(id); }
// National Rail trains are not in TfL's route sequences, so journeys that would
// use them come out too long. Mark the stations they call at, so the page can say so.
for (const h of STATION_HUB_LIST) if (h.members.some(m => m.modes.includes("national-rail")))
  for (const m of h.members) { const s = byName.get(canon(bare(m.name))); if (s) s.rail = true; }
const stranded = [...byName.values()].filter(s => !s.lines.size).map(s => s.name);
if (stranded.length) throw new Error(`No line serves: ${stranded.join(", ")}`);

const stations = [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1));
const idx = new Map(stations.map((s, i) => [s.name, i]));
const usedLines = lineIds.filter(id => stations.some(s => s.lines.has(id)));
const hops = [...hopKeys.values()].map(([id, a, b]) => {
  const [i, j] = [idx.get(a), idx.get(b)];
  return { line: usedLines.indexOf(id), a: i, b: j, km: km(stations[i], stations[j]) };
}).sort((p, q) => p.line - q.line || p.a - q.a || p.b - q.b);
const modeOf = usedLines.map(id => LINES[id].mode);

// ---------- what TfL said: district medians over the sampled hexagons ----------

const inRing = ([x, y], ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const cells = new Set();
const B = base.bbox;
for (let lat = B.south; lat <= B.north + 1e-9; lat += 0.0025)
  for (let lng = B.west; lng <= B.east + 1e-9; lng += 0.0025) cells.add(latLngToCell(lat, lng, 8));
const points = [...cells].map(c => { const [lat, lng] = cellToLatLng(c); return { lat, lng }; });
const districts = Object.values(base.districts).map(d => ({
  code: d.code, hexes: points.filter(p => d.rings.some(r => inRing([p.lng, p.lat], r))),
}));
if (districts.some(d => !d.hexes.length)) throw new Error("a district has no sample points");
const seen = dests.map(d => {
  const times = read(`data/${d.id}.json`).districts;
  return { ...d, station: stations.map((s, i) => [km(s, d), i]).sort((a, b) => a[0] - b[0])[0][1],
    obs: districts.map(x => (times[x.code]?.[0] ?? null)) };
});

// ---------- the model ----------

// Minutes. Rides cost a fixed stop time plus a rate per straight-line km.
const START = {
  tubeStop: 0.8, tubeKm: 1.1, overStop: 1, overKm: 1.4, dlrStop: 0.9, dlrKm: 1.5, elizStop: 1.2, elizKm: 0.9,
  boardTube: 5, boardOver: 8, boardDlr: 6, boardEliz: 6, first: 3, exit: 1.5, walk: 17, bus: 5, busFirst: 5, busWait: 10, door: 3,
};
// Physical limits, so that a good fit cannot be bought with nonsense such as a
// quarter of an hour to reach a platform.
const LIMITS = {
  tubeStop: [0.3, 1.5], overStop: [0.3, 1.5], dlrStop: [0.3, 1.5], elizStop: [0.3, 2],
  tubeKm: [0.8, 2.5], overKm: [0.8, 2.5], dlrKm: [0.8, 2.5], elizKm: [0.5, 2],
  boardTube: [2, 8], boardOver: [2, 12], boardDlr: [2, 8], boardEliz: [2, 8],
  first: [2, 4], exit: [1, 3], walk: [15, 20], bus: [3, 8], busFirst: [2, 8], busWait: [5, 12], door: [0, 10],
};
// How each tube line's speed compares with the average for the tube.
usedLines.forEach((id, i) => { if (modeOf[i] === "tube") { START["line:" + id] = 1; LIMITS["line:" + id] = [0.65, 1.4]; } });
const KEYS = Object.keys(START);
const WALK_MAX = 2.5, BUS_MAX = 7;

const costOf = p => ({
  first: p.first, exit: p.exit, walk: p.walk, bus: p.bus, busFirst: p.busFirst, busWait: p.busWait,
  walkMax: WALK_MAX, busMax: BUS_MAX,
  board: { tube: p.boardTube, overground: p.boardOver, dlr: p.boardDlr, elizabeth: p.boardEliz },
});
const RIDE = { tube: ["tubeStop", "tubeKm"], overground: ["overStop", "overKm"], dlr: ["dlrStop", "dlrKm"], elizabeth: ["elizStop", "elizKm"] };
const rideMin = (p, h) => (p["line:" + usedLines[h.line]] ?? 1) * (p[RIDE[modeOf[h.line]][0]] + p[RIDE[modeOf[h.line]][1]] * h.km);

const S = stations.length;
const platKey = new Map(), plats = [];
const plat = (l, s) => { const k = l * S + s; if (!platKey.has(k)) { platKey.set(k, plats.length); plats.push([l, s]); } return platKey.get(k); };
const near = stations.map((s, i) => stations.map((t, j) => [j, km(s, t)]).filter(([j, d]) => j !== i && d <= BUS_MAX));
const railAdj = [];
hops.forEach((h, i) => { h.i = i; const a = plat(h.line, h.a), b = plat(h.line, h.b); (railAdj[a] ??= []).push([b, h]); (railAdj[b] ??= []).push([a, h]); });
const platsAt = stations.map(() => []);
plats.forEach(([, s], i) => platsAt[s].push(i));
for (const d of districts) for (const h of d.hexes) h.near = stations.map((s, j) => [j, km(h, s)]).filter(x => x[1] <= BUS_MAX);

// Minutes still to go to the hub from every street and platform (backwards).
function backwards(p, hub) {
  const c = costOf(p), N = S + plats.length, R = new Float64Array(N).fill(Infinity), done = new Uint8Array(N);
  R[hub] = 0;
  const min = hops.map(h => rideMin(p, h));
  const heap = [[0, hub]];
  const relax = (v, t) => {
    if (t >= R[v]) return;
    R[v] = t;
    let i = heap.push(null) - 1;
    for (; i; ) { const q = (i - 1) >> 1; if (heap[q][0] <= t) break; heap[i] = heap[q]; i = q; }
    heap[i] = [t, v];
  };
  while (heap.length) {
    const [best, u] = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (let k = 1; k < heap.length; k = 2 * i + 1) {
        if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++;
        if (heap[k][0] >= last[0]) break;
        heap[i] = heap[k]; i = k;
      }
      heap[i] = last;
    }
    if (done[u]) continue;
    done[u] = 1;
    if (u < S) {
      for (const q of platsAt[u]) relax(S + q, best + c.exit);
      for (const [v, d] of near[u]) relax(v, best + Math.min(d <= WALK_MAX ? d * c.walk : Infinity, c.busWait + d * c.bus));
    } else {
      const [l, s] = plats[u - S];
      relax(s, best + c.board[modeOf[l]]);
      for (const [q, h] of railAdj[u - S]) relax(S + q, best + min[h.i]);
    }
  }
  return R;
}
function predict(p, hub) {
  const R = backwards(p, hub.station), c = costOf(p);
  const boardAt = platsAt.map(ps => c.first + Math.min(...ps.map(q => R[S + q])));
  return districts.map(d => {
    const t = d.hexes.map(h => {
      const direct = km(h, hub);
      let m = Math.min(direct * c.walk, c.busFirst + direct * c.bus);
      for (const [s, dist] of h.near) {
        if (dist <= WALK_MAX) m = Math.min(m, dist * c.walk + boardAt[s]);
        m = Math.min(m, c.busFirst + dist * c.bus + R[s]);
      }
      return m + p.door;   // from a doorstep to the nearest street, not part of a station-to-station trip
    }).sort((a, b) => a - b);
    return t[t.length >> 1];
  });
}
const errors = (p, hubs) => hubs.flatMap(h => { const q = predict(p, h); return h.obs.map((o, i) => (o === null ? null : q[i] - o)).filter(e => e !== null); });
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const quant = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];
const report = es => { const a = es.map(Math.abs); return { n: es.length, mean: +mean(a).toFixed(1), half: +quant(a, 0.5).toFixed(1), ninety: +quant(a, 0.9).toFixed(1), worst: +Math.max(...a).toFixed(1), bias: +mean(es).toFixed(1) }; };

// Coordinate search with shrinking steps: slow, plain and repeatable. The small
// pull towards START keeps settings the data says little about from wandering.
function fit(hubs) {
  const p = { ...START };
  const loss = q => mean(errors(q, hubs).map(Math.abs)) + 0.01 * KEYS.reduce((n, k) => n + Math.abs(Math.log(Math.max(q[k], 0.1) / START[k])), 0);
  let best = loss(p), step = 0.25;
  while (step > 0.02) {
    let moved = false;
    for (const k of KEYS) for (const dir of [1, -1]) {
      const was = p[k];
      p[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], was * (1 + dir * step)));
      const l = loss(p);
      if (l < best - 1e-4) { best = l; moved = true; break; }
      p[k] = was;
    }
    if (!moved) step /= 2;
  }
  return p;
}

// Each hidden destination is fitted in its own process, side by side.
if (HIDE >= 0) {
  console.log(JSON.stringify(predict(fit(seen.filter((_, i) => i !== HIDE)), seen[HIDE])));
  process.exit();
}
const self = fileURLToPath(import.meta.url), run = promisify(execFile);
const hiding = seen.map((_, i) => run(process.execPath, [self, "--hide", String(i)]).then(r => JSON.parse(r.stdout)));
const p = fit(seen);
const blind = await Promise.all(hiding);

const fitted = report(errors(p, seen));
const off = seen.map((h, i) => h.obs.map((o, d) => (o === null ? null : blind[i][d] - o)));
const heldOut = report(off.flat().filter(e => e !== null));
console.log(`${stations.length} stations, ${hops.length} hops, ${districts.reduce((n, d) => n + d.hexes.length, 0)} sample points`);
console.log("fitted", Object.fromEntries(KEYS.map(k => [k, +p[k].toFixed(2)])));
console.log("fitted to all four", fitted);
seen.forEach((h, i) => console.log(`hidden: ${h.id.padEnd(17)}`, report(off[i].filter(e => e !== null))));
console.log("hidden, together  ", heldOut);

// Minutes are one thing; does it make the right choice? Random groups, choosing
// between the four stations with real times. Every estimate used here comes from
// the fit that had not seen that station.
let seed = 7;
const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
let same = 0;
const cost = [], GROUPS = 4000;
const always = seen.map(() => ({ same: 0, extra: 0 }));   // the same answer every time, for comparison
for (let g = 0; g < GROUPS; g++) {
  const who = Array.from({ length: 2 + random(7) }, () => random(districts.length));
  const real = who.map(d => seen.map(h => h.obs[d])), guess = who.map(d => blind.map(q => Math.round(q[d])));
  if (real.flat().includes(null)) { g--; continue; }
  const chosen = rank(guess)[0].station, best = rank(real)[0];
  const lost = Math.max(...real.map(r => r[chosen])) - best.worst;
  if (!lost) same++;
  cost.push(lost);
  always.forEach((a, h) => { const l = Math.max(...real.map(r => r[h])) - best.worst; if (!l) a.same++; a.extra += l; });
}
const choice = { groups: GROUPS, same: Math.round(100 * same / GROUPS), extra: +mean(cost).toFixed(1), ninety: quant(cost, 0.9) };
const plain = always.map((a, h) => ({ name: stations[seen[h].station].name, same: Math.round(100 * a.same / GROUPS), extra: +(a.extra / GROUPS).toFixed(1) }))
  .sort((a, b) => a.extra - b.extra)[0];
choice.always = plain;
console.log("choosing between the four", choice);

// ---------- write ----------

const round = (x, n) => +x.toFixed(n);
const SHORT = { "hammersmith-city": "Hammersmith & City", "waterloo-city": "Waterloo & City", elizabeth: "Elizabeth line", dlr: "DLR" };

// A line runs through a station rather than turning a corner at it, so each hop
// is drawn as a curve that leaves along the direction of the line. Look only.
const tangent = (h, at, to) => {
  const out = [stations[to].lng - stations[at].lng, stations[to].lat - stations[at].lat];
  let best = null, cos = -0.35;
  for (const g of hops) {
    if (g.line !== h.line || g === h || (g.a !== at && g.b !== at)) continue;
    const w = g.a === at ? g.b : g.a, back = [stations[w].lng - stations[at].lng, stations[w].lat - stations[at].lat];
    const k = 0.62, dot = (out[0] * back[0] * k * k + out[1] * back[1]) / (Math.hypot(out[0] * k, out[1]) * Math.hypot(back[0] * k, back[1]));
    if (dot < cos) { cos = dot; best = back; }
  }
  if (!best) return out;
  const len = Math.hypot(...out), u = out.map(v => v / len), w = best.map(v => -v / Math.hypot(...best));
  const m = [u[0] + w[0], u[1] + w[1]], l = Math.hypot(...m);
  return m.map(v => v / l * len);
};

const net = {
  river: read("data/river.json").ring,
  about: {
    period: "a weekday journey arriving at 09:00",
    order: `TfL route sequences fetched ${STATION_SEQUENCES_GENERATED_AT}, via tfl-ts (MIT)`,
    fitted, hidden: heldOut, choice,
  },
  cost: Object.fromEntries(Object.entries(costOf(p)).map(([k, v]) =>
    [k, typeof v === "number" ? round(v, 2) : Object.fromEntries(Object.entries(v).map(([m, x]) => [m, round(x, 2)]))])),
  lines: usedLines.map(id => ({ name: SHORT[id] || LINES[id].name, mode: LINES[id].mode })),
  stations: stations.map(s => ({
    name: s.name, lat: round(s.lat, 5), lng: round(s.lng, 5), zone: s.zone.replace(/\+/g, "/"),
    lines: [...s.lines].map(id => usedLines.indexOf(id)).sort((a, b) => a - b),
    ...(s.rail ? { rail: 1 } : {}),
    ...(AKA[s.name] ? { aka: AKA[s.name] } : {}),
  })),
  hops: hops.map(h => [h.line, h.a, h.b, round(rideMin(p, h), 2)]),
  bends: hops.map(h => [...tangent(h, h.a, h.b), ...tangent(h, h.b, h.a)].map(v => round(v, 4))),
};
if (new Set(net.stations.map(s => slug(s.name))).size !== S) throw new Error("two stations share a link name");

// The page's own journey code must agree with the code that did the fitting.
const graph = buildGraph(net), trips = stations.map((_, i) => travel(graph, i));
const c = costOf(p);
for (const h of seen) {
  const R = backwards(p, h.station);
  stations.forEach((s, i) => {
    let best = i === h.station ? 0 : Infinity;
    stations.forEach((t, j) => {
      const d = km(s, t);
      if (d <= WALK_MAX) {
        if (j === h.station) best = Math.min(best, d * c.walk);
        best = Math.min(best, d * c.walk + c.first + Math.min(...platsAt[j].map(q => R[S + q])));
      }
      if (d <= BUS_MAX) best = Math.min(best, c.busFirst + d * c.bus + R[j]);
    });
    if (Math.abs(best - trips[i].exact[h.station]) > 0.35) throw new Error(`${s.name} to ${h.id}: ${best} against ${trips[i].exact[h.station]}`);
  });
}
const show = (a, b) => `${a} to ${b} ${trips[idx.get(a)].minutes[idx.get(b)]}`;
console.log([["Brixton", "Victoria"], ["Stratford", "Liverpool Street"], ["Walthamstow Central", "Oxford Circus"], ["Canary Wharf", "Paddington"],
  ["Clapham Junction", "Victoria"], ["Lewisham", "London Bridge"], ["Peckham Rye", "Dalston Junction"], ["Hampstead", "Waterloo"], ["Wimbledon Park", "Earl's Court"], ["Stratford", "Canary Wharf"], ["Bank", "Moorgate"], ["Angel", "Old Street"]].map(x => show(...x)).join("; "));

if (!CHECK) {
  writeFileSync("data/fairground.json", JSON.stringify(net));
  console.log("wrote data/fairground.json", Math.round(JSON.stringify(net).length / 1024), "KB");
}
