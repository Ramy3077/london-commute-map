// Build data/fairground.json from real TfL journeys.
//
//     npm install --no-save tfl-ts@2.19.0 uk-railway-stations@1.13.0
//     node scripts/build_network.mjs [--check]
//
// 1. Which trains exist. TfL lines come from TfL's route sequences. National Rail
//    trains are the ones TfL put in its answers: each is kept as the run of stops it
//    made, so nobody is given a through train that TfL didn't offer.
// 2. How long each hop takes: the timetabled minutes in those answers, shared
//    between the hops they cover.
// 3. What changing, waiting, walking and buses cost: fitted to the journey totals.
// 4. A few minutes either way for each station, held back towards none, for what a
//    network can't see, such as deep platforms and distant entrances.
//
// Journeys in the test (sets "matrix" and "pairs") are dropped before step 1.
import { readFileSync, writeFileSync } from "node:fs";
import { BOARD, BUS, EXIT, WALK, buildGraph, travel, km, slug } from "../fairground/core.js";
import { AKA, ORDER_DATE, load, readBase } from "./stations.mjs";
import { RAW, readRaw } from "./raw.mjs";

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const CHECK = process.argv.includes("--check"), OUT = arg("--out") || new URL("../data/fairground.json", import.meta.url);
const mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
const quant = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];

const all = load(readBase());
const raw = readRaw(all, arg("--raw") || RAW);
if (!raw) throw new Error("no data/raw/tfl-journeys.jsonl: run scripts/fetch_tfl_times.py");
const learn = raw.filter(r => r.set === "train");

// ---------- 1. trains ----------

const pos = new Map(all.stations.map(s => [s.name, s])), far = (a, b) => km(pos.get(a), pos.get(b));
const lines = Object.entries(all.lines).map(([id, l]) => ({ id, name: l.name, mode: l.mode, hops: all.hops.filter(h => h[0] === id).map(h => [h[1], h[2]]) })).filter(l => l.hops.length);
const isTfl = new Set(lines.map(l => l.id));
const title = id => ({ c2c: "c2c", "gatwick-express": "Gatwick Express" })[id] || id.replace(/-/g, " ").replace(/\b(\w)/g, c => c.toUpperCase());
let runs = learn.flatMap(r => r.trains).filter(t => !isTfl.has(t.line)).map(t => ({ line: t.line, calls: t.calls }));
const within = (a, b) => { const x = `|${a.join("|")}|`; return `|${b.join("|")}|`.includes(x) || `|${[...b].reverse().join("|")}|`.includes(x); };
runs.sort((a, b) => b.calls.length - a.calls.length);
runs = runs.filter((r, i) => !runs.slice(0, i).some(q => q.line === r.line && within(r.calls, q.calls)));
// Two runs that share four stops in a row at their ends are one train further on.
for (let again = true; again;) {
  again = false;
  outer: for (const a of runs) for (const b of runs) for (const c of [b.calls, [...b.calls].reverse()]) {
    if (a === b || a.line !== b.line) continue;
    for (let k = Math.min(a.calls.length, c.length) - 1; k >= 4; k--) {
      if (a.calls.slice(-k).join("|") !== c.slice(0, k).join("|")) continue;
      const calls = [...a.calls, ...c.slice(k)];
      if (new Set(calls).size !== calls.length) continue;
      runs = runs.filter(r => r !== a && r !== b); runs.push({ line: a.line, calls }); again = true;
      break outer;
    }
  }
}
for (const r of runs) lines.push({ id: r.line, name: title(r.line), mode: "rail", hops: r.calls.slice(1).map((c, i) => [r.calls[i], c]) });

// ---------- 2. minutes for each hop ----------

const PRIOR = { tube: [0.9, 1.2], dlr: [0.8, 1.4], overground: [1, 1.3], elizabeth: [1.2, 0.8], rail: [1.2, 1.1] };
const pace = new Map();       // line and pair -> { min, legs }
const hopKey = (id, a, b) => `${id}|${[a, b].sort().join("|")}`;
for (const l of lines) for (const [a, b] of l.hops) { const [s, k] = PRIOR[l.mode]; pace.set(hopKey(l.id, a, b), { min: s + k * far(a, b), start: 0, add: 0, n: 0 }); }
const legs = learn.flatMap(r => r.trains).map(t => ({ min: t.min, hops: t.calls.slice(1).map((c, i) => pace.get(hopKey(t.line, t.calls[i], c))) })).filter(l => l.hops.every(Boolean));
// First let each line run faster or slower as a whole, then each hop.
const ofLine = new Map(), lineIds = [...new Set(lines.map(l => l.id))];
for (const id of lineIds) {
  const mine = [...pace].filter(([k]) => k.startsWith(id + "|")).map(([, v]) => v), set = new Set(mine);
  const l = legs.filter(x => set.has(x.hops[0]));
  const f = (l.reduce((t, x) => t + x.min, 0) + 20) / (l.reduce((t, x) => t + x.hops.reduce((s, h) => s + h.min, 0), 0) + 20);
  mine.forEach(h => { h.min = Math.max(0.5, h.min * f); h.start = h.min; }); ofLine.set(id, f);
}
for (let i = 0; i < 300; i++) {
  for (const h of pace.values()) h.add = h.n = 0;
  for (const l of legs) { const sum = l.hops.reduce((t, h) => t + h.min, 0), k = l.min / sum; for (const h of l.hops) { h.add += h.min * (k - 1); h.n++; } }
  for (const h of pace.values()) h.min = Math.max(0.5, h.min + 0.5 * (h.add + 0.5 * (h.start - h.min)) / (h.n + 0.5));
}

// ---------- 3 and 4. changes, waits, walking, buses, stations ----------

const served = new Set(lines.flatMap(l => l.hops.flat()));
const stations = all.stations.filter(s => served.has(s.name)), idx = new Map(stations.map((s, i) => [s.name, i])), S = stations.length;
const journeys = learn.filter(r => r.min !== null && idx.has(r.from) && idx.has(r.to));
const hops = lines.flatMap((l, i) => l.hops.map(([a, b]) => [i, idx.get(a), idx.get(b), pace.get(hopKey(l.id, a, b)).min]));

// Each journey's cost is a sum of a few prices times counts, once its route is
// known. So: find routes, solve for prices, and repeat until routes settle.
const LEAVE = 2;
const PRICE = { first: [3.5, 1, 9], walk: [18, 13, 24], bus: [5.5, 3, 9], busFirst: [6, 2, 12], busWait: [9, 5, 15] };
for (const id of lineIds) PRICE["board:" + id] = [{ tube: 4, dlr: 5, overground: 6, elizabeth: 5, rail: 8 }[lines.find(l => l.id === id).mode], 1.5, 14];
const NAMES = Object.keys(PRICE), HELD = 6;         // how strongly prices are held to the starting guess
const network = (p, access) => ({ stations, hops, lines, access,
  cost: { first: p.first, exit: LEAVE, walk: p.walk, bus: p.bus, busFirst: p.busFirst, busWait: p.busWait, walkMax: 2, busMax: 6 } });
const withBoards = (net, p) => { net.lines = lines.map(l => ({ name: l.name, mode: l.mode, board: p["board:" + l.id] })); return net; };

function counts(net, graph, trip, to) {
  const c = Object.fromEntries(NAMES.map(n => [n, 0])), { n, at } = graph;
  let fixed = 0;
  for (let v = trip.node(to); trip.from[v] >= 0; v = trip.from[v]) {
    const u = trip.from[v], how = trip.how[v], s = x => (x < n ? x : x < 2 * n ? x - n : at[x - 2 * n][1]);
    if (how === WALK) c.walk += km(stations[s(u)], stations[s(v)]);
    else if (how === BUS) { c.bus += km(stations[s(u)], stations[s(v)]); c[u < n ? "busFirst" : "busWait"]++; }
    else if (how === BOARD) { if (u < n) { c.first++; fixed += net.access[s(u)]; } else c["board:" + lines[at[v - 2 * n][0]].id]++; }
    else if (how === EXIT) fixed += LEAVE + net.access[s(v)];
    else fixed += hops[how][3];
  }
  return { c, fixed };
}
function solve(rows, held, access, p0) {
  // Least absolute error by reweighting, one price at a time, inside its limits.
  const p = { ...p0 }, w = rows.map(() => 1);
  for (let round = 0; round < 40; round++) {
    const left = rows.map(r => r.y - r.fixed - NAMES.reduce((t, n) => t + r.c[n] * p[n], 0));
    left.forEach((e, i) => { w[i] = 1 / Math.max(1, Math.abs(e)); });
    for (const n of NAMES) {
      let a = held / PRICE[n][0], b = 0;
      rows.forEach((r, i) => { const x = r.c[n]; if (x) { a += w[i] * x * x; b += w[i] * x * left[i]; } });
      const next = Math.min(PRICE[n][2], Math.max(PRICE[n][1], p[n] + (b + (held / PRICE[n][0]) * (PRICE[n][0] - p[n])) / a)), d = next - p[n];
      if (d) { p[n] = next; rows.forEach((r, i) => { left[i] -= r.c[n] * d; }); }
    }
  }
  return p;
}
function fit(rows, pull) {
  let p = Object.fromEntries(NAMES.map(n => [n, PRICE[n][0]])), access = new Array(S).fill(0);
  const byOrigin = new Map();
  for (const r of rows) { const k = idx.get(r.from); byOrigin.set(k, [...(byOrigin.get(k) || []), r]); }
  for (let round = 0; round < 7; round++) {
    const net = withBoards(network(p, access), p), graph = buildGraph(net), out = [];
    for (const [o, list] of byOrigin) { const t = travel(graph, o); for (const r of list) out.push({ y: r.min, a: o, b: idx.get(r.to), ...counts(net, graph, t, idx.get(r.to)) }); }
    p = solve(out, HELD, access, p);
    if (round < 2) continue;
    // What is still unexplained is shared between the two ends.
    const sum = new Array(S).fill(0), n = new Array(S).fill(pull);
    for (const r of out) { const e = Math.max(-12, Math.min(12, r.y - r.fixed - NAMES.reduce((t, k) => t + r.c[k] * p[k], 0))) + access[r.a] + access[r.b];
      for (const [me, you] of [[r.a, r.b], [r.b, r.a]]) { sum[me] += e - access[you]; n[me]++; } }
    access = access.map((x, s) => Math.max(-3, Math.min(8, 0.5 * x + 0.5 * sum[s] / n[s])));
  }
  return withBoards(network(p, access), p);
}
const miss = (net, rows) => { const g = buildGraph(net), t = new Map(); return rows.map(r => { const o = idx.get(r.from); if (!t.has(o)) t.set(o, travel(g, o)); return t.get(o).minutes[idx.get(r.to)] - r.min; }); };
const report = es => { const a = es.map(Math.abs); return { n: es.length, mean: +mean(a).toFixed(1), half: +quant(a, 0.5).toFixed(1), ninety: +quant(a, 0.9).toFixed(1), worst: Math.max(...a), bias: +mean(es).toFixed(1) }; };

// How hard to hold the station minutes back is chosen on training journeys only.
const PULLS = [2, 4, 8, 1e6];
const folds = [0, 1, 2, 3].map(k => [journeys.filter((_, i) => i % 4 !== k), journeys.filter((_, i) => i % 4 === k)]);
const tried = PULLS.map(pull => [pull, mean(folds.flatMap(([a, b]) => miss(fit(a, pull), b).map(Math.abs)))]);
const pull = tried.sort((a, b) => a[1] - b[1])[0][0];
const net = fit(journeys, pull);
console.log(`${S} stations, ${lines.length} lines and train runs, ${hops.length} hops, ${legs.length} timetabled rides, ${journeys.length} journeys`);
console.log("station pull tried on training folds", tried.map(([k, e]) => `${k}: ${e.toFixed(2)}`).join(", "));
console.log("prices", Object.fromEntries(Object.entries({ ...net.cost }).map(([k, v]) => [k, +v.toFixed(1)])), lineIds.map(id => `${id} ${net.lines[lines.findIndex(l => l.id === id)].board.toFixed(1)}`).join(", "));
console.log("fitted to", report(miss(net, journeys)));

// ---------- write ----------

const round = (x, n) => +x.toFixed(n);
const SHORT = { "hammersmith-city": "Hammersmith & City", "waterloo-city": "Waterloo & City", elizabeth: "Elizabeth line", dlr: "DLR" };
const tangent = (h, at, to) => {      // a line runs through a station rather than turning a corner at it. Look only.
  const v = (a, b) => [stations[b].lng - stations[a].lng, stations[b].lat - stations[a].lat], k = 0.62, out = v(at, to);
  let best = null, cos = -0.35;
  for (const g of hops) {
    if (g[0] !== h[0] || g === h || (g[1] !== at && g[2] !== at)) continue;
    const back = v(at, g[1] === at ? g[2] : g[1]), dot = (out[0] * back[0] * k * k + out[1] * back[1]) / (Math.hypot(out[0] * k, out[1]) * Math.hypot(back[0] * k, back[1]));
    if (dot < cos) { cos = dot; best = back; }
  }
  if (!best) return out;
  const len = Math.hypot(...out), bl = Math.hypot(...best), m = out.map((x, i) => x / len - best[i] / bl), l = Math.hypot(...m);
  return m.map(x => x / l * len);
};
const onRail = new Set(runs.flatMap(r => r.calls));
const data = {
  river: JSON.parse(readFileSync(new URL("../data/river.json", import.meta.url))).ring,
  about: { period: "a weekday journey arriving at 09:00", order: `TfL route sequences fetched ${ORDER_DATE}, via tfl-ts (MIT)`, learned: journeys.length, fitted: report(miss(net, journeys)) },
  cost: Object.fromEntries(Object.entries(net.cost).map(([k, v]) => [k, round(v, 2)])),
  lines: lines.map((l, i) => ({ name: SHORT[l.id] || l.name, mode: l.mode, board: round(net.lines[i].board, 2) })),
  access: net.access.map(x => round(x, 1)),
  stations: stations.map(s => ({ name: s.name, lat: round(s.lat, 5), lng: round(s.lng, 5),
    lines: [...new Map(lines.map((l, i) => [l.id, i, l]).filter(([, , l]) => l.hops.some(h => h.includes(s.name)))).values()],
    ...(s.rail && !onRail.has(s.name) ? { rail: 1 } : {}), ...(AKA[s.name] ? { aka: AKA[s.name] } : {}) })),
  hops: hops.map(([l, a, b, m]) => [l, a, b, round(m, 2)]),
  bends: hops.map(h => [...tangent(h, h[1], h[2]), ...tangent(h, h[2], h[1])].map(v => round(v, 4))),
};
if (new Set(data.stations.map(s => slug(s.name))).size !== S) throw new Error("two stations share a link name");
const lost = all.stations.filter(s => !served.has(s.name)).map(s => s.name);
if (lost.length) console.log("no train seen, left out:", lost.join(", "));
if (!CHECK) { writeFileSync(OUT, JSON.stringify(data)); console.log("wrote", String(OUT), Math.round(JSON.stringify(data).length / 1024), "KB"); }
