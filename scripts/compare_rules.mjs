// Does Fair Ground pick better meeting places than simple rules? Judged only by
// TfL's own times, on homes and places the network never learned from.
//
//     node scripts/compare_rules.mjs [--write]
//
// --write stores the result in data/fairground.json, for the page to print.
import { readFileSync, writeFileSync } from "node:fs";
import { buildGraph, travel, rank, good, km } from "../fairground/core.js";
import { load, readBase } from "./stations.mjs";
import { RAW, readRaw } from "./raw.mjs";

const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const FILE = arg("--net") || new URL("../data/fairground.json", import.meta.url);
const net = JSON.parse(readFileSync(FILE, "utf8")), plan = JSON.parse(readFileSync(new URL("./tfl_plan.json", import.meta.url), "utf8"));
const all = load(readBase()), raw = readRaw(all, arg("--raw") || RAW);
if (!raw) { console.log("No data/raw/tfl-journeys.jsonl yet: run scripts/fetch_tfl_times.py first."); process.exit(1); }

const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const quant = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))];
const pos = new Map(all.stations.map(s => [s.name, s])), idx = new Map(net.stations.map((s, i) => [s.name, i]));
const graph = buildGraph(net), trips = new Map();
const ours = (a, b) => { const o = idx.get(a), d = idx.get(b); if (o === undefined || d === undefined) return null;
  if (!trips.has(o)) trips.set(o, travel(graph, o)); return trips.get(o).minutes[d]; };

// The straight-line rule gets the same training journeys, and its best fit to them.
const train = raw.filter(r => r.set === "train" && r.min !== null).map(r => [km(pos.get(r.from), pos.get(r.to)), r.min]);
let line = null;
for (let a = 0; a <= 40; a += 0.5) for (let b = 0.5; b <= 8; b += 0.05) { const e = mean(train.map(([d, m]) => Math.abs(a + b * d - m))); if (!line || e < line.e) line = { a, b, e }; }
const straight = (a, b) => line.a + line.b * km(pos.get(a), pos.get(b));

const truth = new Map(raw.filter(r => r.set === "matrix" && r.min !== null).map(r => [`${r.from}>${r.to}`, r.min]));
const places = [...plan.places, ...plan.hidden];
const homes = plan.homes.filter(h => places.every(p => truth.has(`${h}>${p}`) && ours(h, p) !== null));
console.log(`${homes.length} of ${plan.homes.length} homes have a time to all ${places.length} places. Straight line: ${line.a} min + ${line.b.toFixed(2)} a km.`);
if (homes.length < 12) { console.log("Too few to judge."); process.exit(1); }

const real = homes.map(h => places.map(p => truth.get(`${h}>${p}`)));
const model = homes.map(h => places.map(p => ours(h, p))), flat = homes.map(h => places.map(p => straight(h, p)));
const away = homes.map(h => places.map(p => km(pos.get(h), pos.get(p))));

const spread = es => { const a = es.map(Math.abs); return { n: a.length, mean: +mean(a).toFixed(1), ninety: +quant(a, 0.9).toFixed(1) }; };
const over = (guess, keep) => spread(real.flatMap((r, i) => r.flatMap((m, j) => (keep(j) ? [guess[i][j] - m] : []))));
const pairs = raw.filter(r => r.set === "pairs" && r.min !== null && ours(r.from, r.to) !== null);
const minutes = { ours: over(model, () => true), oursHidden: over(model, j => j >= plan.places.length), line: over(flat, () => true),
  pairs: spread(pairs.map(r => ours(r.from, r.to) - r.min)), pairsLine: spread(pairs.map(r => straight(r.from, r.to) - r.min)) };
console.log("minutes out", minutes);

let seed = 5;
const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const cols = guess => who => rank(who.map(i => guess[i]))[0].station;
const middle = who => { const lat = mean(who.map(i => pos.get(homes[i]).lat)), lng = mean(who.map(i => pos.get(homes[i]).lng));
  return places.map((p, j) => [km(pos.get(p), { lat, lng }), j]).sort((a, b) => a[0] - b[0])[0][1]; };
const worst = (who, j) => Math.max(...who.map(i => real[i][j]));
function draw(size, from) { const s = new Set(); while (s.size < size) s.add(random(from.length)); return [...s].map(k => from[k]); }

// The best single answer for everyone, chosen with hindsight on the test itself:
// a harder rival than anyone could use in practice.
const everyone = homes.map((_, i) => i), sample = Array.from({ length: 4000 }, () => draw(2 + random(7), everyone));
const fixed = places.map((_, j) => [mean(sample.map(w => worst(w, j))), j]).sort((a, b) => a[0] - b[0])[0][1];
const rules = { "Fair Ground": cols(model), "Straight line, fitted": cols(flat), "Nearest for the furthest person": cols(away), "Nearest to the middle": middle, [`Always ${places[fixed]}`]: () => fixed };
const SIZES = [["2 to 3", 2, 3], ["4 to 8", 4, 8], ["2 to 8", 2, 8]], GROUPS = 5000;
const judge = (from, groups) => SIZES.map(([name, lo, hi]) => {
  const got = Object.fromEntries(Object.keys(rules).map(k => [k, { same: 0, extra: 0 }]));
  let group = 0, held = 0, size = 0;
  for (let g = 0; g < groups; g++) {
    const who = draw(lo + random(hi - lo + 1), from), best = Math.min(...places.map((_, j) => worst(who, j)));
    for (const [k, f] of Object.entries(rules)) { const x = worst(who, f(who)) - best; got[k].extra += x; if (!x) got[k].same++; }
    const set = good(rank(who.map(i => model[i])), "fair", who.length);
    size += set.length; group += mean(set.map(r => worst(who, r.station) - best)); if (set.some(r => worst(who, r.station) === best)) held++;
  }
  return { name, rules: Object.fromEntries(Object.entries(got).map(([k, v]) => [k, { same: v.same / groups, extra: v.extra / groups }])), group: { places: size / groups, extra: group / groups, held: held / groups } };
});
const result = judge(everyone, GROUPS);

// 26 homes are few, so ask how the lead would move with a different 26.
const names = Object.keys(rules), leads = SIZES.map(() => Object.fromEntries(names.slice(1).map(k => [k, []])));
for (let b = 0; b < 200; b++) {
  const from = Array.from({ length: homes.length }, () => random(homes.length));
  judge([...new Set(from)], 250).forEach((r, i) => names.slice(1).forEach(k => leads[i][k].push(r.rules[k].extra - r.rules["Fair Ground"].extra)));
}
result.forEach((r, i) => {
  console.log(`\nGroups of ${r.name}: longest journey, minutes worse than the true best of ${places.length} (same pick)`);
  for (const k of names) { const x = r.rules[k], l = leads[i][k];
    console.log(`  ${k.padEnd(34)} ${x.extra.toFixed(1).padStart(4)}  (${Math.round(100 * x.same)}%)${l ? `   Fair Ground better by ${(x.extra - r.rules["Fair Ground"].extra).toFixed(1)}, 95% range ${quant(l, 0.025).toFixed(1)} to ${quant(l, 0.975).toFixed(1)}` : ""}`); }
  console.log(`  Its good group: ${r.group.places.toFixed(1)} places, ${r.group.extra.toFixed(1)} worse on average, holds the true best ${Math.round(100 * r.group.held)}% of the time`);
});
const last = result.at(-1), verdict = Object.fromEntries(names.slice(1).map(k => { const l = leads.at(-1)[k]; return [k, quant(l, 0.025) > 0 ? "better" : quant(l, 0.975) < 0 ? "worse" : "no clear difference"]; }));
console.log("\nVerdict for 2 to 8 people:", verdict);
if (process.argv.includes("--write")) {
  net.about.test = { homes: homes.length, places: places.length, hidden: plan.hidden.length, minutes,
    groups: result.map(r => ({ size: r.name, group: { places: +r.group.places.toFixed(1), extra: +r.group.extra.toFixed(1), held: Math.round(100 * r.group.held) },
      rules: Object.fromEntries(Object.entries(r.rules).map(([k, v]) => [k, { same: Math.round(100 * v.same), extra: +v.extra.toFixed(1) }])) })), verdict };
  writeFileSync(FILE, JSON.stringify(net)); console.log("stored in", String(FILE));
}
