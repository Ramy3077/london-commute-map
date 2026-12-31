// Does Fair Ground pick better meeting places than simple rules? Judged only by
// TfL's own times, on homes and places the network never learned from.
//
//     node scripts/compare_rules.mjs [--write]
//
// --write stores the result in data/fairground.json, for the page to print.
import { readFileSync, writeFileSync } from "node:fs";
import { buildGraph, travel, rank, good, km, CLOSE } from "../fairground/core.js";
import { plain } from "./plain.mjs";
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
const fiveNet = plain(net, net.about.five), fiveGraph = buildGraph(fiveNet);
const five = homes.map(h => { const t = travel(fiveGraph, idx.get(h)).minutes; return places.map(p => t[idx.get(p)]); });
const model = homes.map(h => places.map(p => ours(h, p))), flat = homes.map(h => places.map(p => straight(h, p)));
const away = homes.map(h => places.map(p => km(pos.get(h), pos.get(p))));

const spread = es => { const a = es.map(Math.abs); return { n: a.length, mean: +mean(a).toFixed(1), ninety: +quant(a, 0.9).toFixed(1) }; };
const over = (guess, keep) => spread(real.flatMap((r, i) => r.flatMap((m, j) => (keep(j) ? [guess[i][j] - m] : []))));
const pairs = raw.filter(r => r.set === "pairs" && r.min !== null && ours(r.from, r.to) !== null);
const minutes = { ours: over(model, () => true), oursHidden: over(model, j => j >= plan.places.length), line: over(flat, () => true), five: over(five, () => true),
  pairs: spread(pairs.map(r => ours(r.from, r.to) - r.min)), pairsLine: spread(pairs.map(r => straight(r.from, r.to) - r.min)) };
console.log("minutes out", minutes);

let seed = 5;
const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const everyone = homes.map((_, i) => i), SIZES = [["2 to 3", 2, 3], ["4 to 8", 4, 8], ["2 to 8", 2, 8]], GROUPS = 5000, WHAT = ["same", "near", "extra"];
const pc = x => Math.round(100 * x), r1 = x => +x.toFixed(1), unit = { same: pc, near: pc, extra: r1 };

function contest(offer) {
  const cut = rows => rows.map(r => offer.map(j => r[j])), real_ = cut(real), model_ = cut(model), flat_ = cut(flat), five_ = cut(five), away_ = cut(away);
  const worst = (who, j) => Math.max(...who.map(i => real_[i][j])), pickBy = guess => who => rank(who.map(i => guess[i]))[0].station;
  const middle = who => { const lat = mean(who.map(i => pos.get(homes[i]).lat)), lng = mean(who.map(i => pos.get(homes[i]).lng));
    return offer.map((p, j) => [km(pos.get(places[p]), { lat, lng }), j]).sort((a, b) => a[0] - b[0])[0][1]; };
  // The best single answer for everyone, chosen with hindsight on the test itself:
  // a harder rival than anyone could use in practice.
  const sample = Array.from({ length: 4000 }, () => draw(2 + random(7), everyone));
  const fixed = offer.map((_, j) => [mean(sample.map(w => worst(w, j))), j]).sort((a, b) => a[0] - b[0])[0][1], street = offer.indexOf(places.indexOf("Liverpool Street"));
  const rules = { "Fair Ground": pickBy(model_), "Same rail map, five averages": pickBy(five_), "Straight line, fitted": pickBy(flat_), "Nearest for the furthest person": pickBy(away_), "Nearest to the middle": middle,
    ...(street < 0 ? {} : { "Always Liverpool Street": () => street }), [`Always ${places[offer[fixed]]}`]: () => fixed }, names = Object.keys(rules);
  const judge = (from, groups) => SIZES.map(([, lo, hi]) => {
    const got = Object.fromEntries(names.map(k => [k, { same: 0, near: 0, extra: 0 }])), late = [];
    let group = 0, held = 0, size = 0;
    for (let g = 0; g < groups; g++) {
      const who = draw(lo + random(hi - lo + 1), from), best = Math.min(...offer.map((_, j) => worst(who, j)));
      for (const k of names) { const x = worst(who, rules[k](who)) - best; got[k].extra += x / groups; if (!x) got[k].same += 1 / groups; if (x <= CLOSE) got[k].near += 1 / groups; }
      const set = good(rank(who.map(i => model_[i])), "fair", who.length);
      late.push(worst(who, set[0].station) - set[0].worst);
      size += set.length / groups; group += mean(set.map(r => worst(who, r.station) - best)) / groups; if (set.some(r => worst(who, r.station) === best)) held += 1 / groups;
    }
    return { rules: got, group: { places: size, extra: group, held }, late };
  });
  const result = judge(everyone, GROUPS);
  // The homes are few, so ask how everything would move with a different set of them.
  const reps = Array.from({ length: 400 }, () => judge(everyone.map(() => random(homes.length)), 250));
  const range = f => { const a = reps.map(f); return [quant(a, 0.025), quant(a, 0.975)]; };
  // How far the longest journey really is from the one promised, 8 times in 10. The
  // check sets the range on half the homes and counts how often it holds on the rest.
  const holds = SIZES.map(() => []);
  for (let r = 0; r < 100; r++) {
    const mix = everyone.map(i => [random(1e6), i]).sort((a, b) => a[0] - b[0]).map(x => x[1]), h = mix.length >> 1, A = judge(mix.slice(0, h), 200), B = judge(mix.slice(h), 200);
    A.forEach((q, i) => { const lo = quant(q.late, 0.1), hi = quant(q.late, 0.9); holds[i].push(mean(B[i].late.map(x => +(x >= lo && x <= hi)))); });
  }
  const table = result.map((r, i) => ({ size: SIZES[i][0], late: [quant(r.late, 0.1), quant(r.late, 0.9)], usual: quant(r.late, 0.5), lateHolds: pc(mean(holds[i])),
    group: { places: r1(r.group.places), extra: r1(r.group.extra), held: pc(r.group.held) },
    rules: Object.fromEntries(names.map(k => [k, Object.fromEntries(WHAT.flatMap(w => { const u = unit[w];
      return [[w, u(r.rules[k][w])], [w + "Range", range(q => q[i].rules[k][w]).map(u)], ...(k === names[0] ? [] : [[w + "Lead", range(q => q[i].rules[names[0]][w] - q[i].rules[k][w]).map(u)]])]; }))])) }));
  for (const t of table) {
    console.log(`\nGroups of ${t.size}, choosing between ${offer.length} places. Lead: Fair Ground minus the rule, 95% range.`);
    for (const k of names) { const x = t.rules[k]; console.log(`  ${k.padEnd(33)} fairest ${x.same}% (${x.sameRange.join("-")})  within ${CLOSE} min ${x.near}% (${x.nearRange.join("-")})  regret ${x.extra} min (${x.extraRange.join("-")})${x.extraLead ? `  lead ${x.sameLead.join(" to ")} | ${x.nearLead.join(" to ")} | ${x.extraLead.join(" to ")}` : ""}`); }
    console.log(`  good group: ${t.group.places} places, ${t.group.extra} min worse on average, holds the fairest ${t.group.held}%. Longest journey is ${t.late.join(" to ")} min over the estimate 8 times in 10, usually ${t.usual}; on homes that didn't set it, ${t.lateHolds}%`);
  }
  // Judged on regret, for all sizes together.
  const verdict = Object.fromEntries(names.slice(1).map(k => { const [lo, hi] = range(q => q[2].rules[names[0]].extra - q[2].rules[k].extra); return [k, hi < 0 ? "better" : lo > 0 ? "worse" : "no clear difference"]; }));
  console.log("Verdict for 2 to 8 people:", verdict);
  return { groups: table, verdict };
}
function draw(size, from) { const s = new Set(); while (s.size < size) s.add(random(from.length)); return [...s].map(k => from[k]); }
const main = contest(places.map((_, j) => j));
console.log("\n===== The question the first version lost: only the four stations it had real times to =====");
const four = contest(["Liverpool Street", "King's Cross St Pancras", "Canary Wharf", "Paddington"].map(p => places.indexOf(p)));
console.log("\n===== Only the eight places it never learned a journey to =====");
const eight = contest(places.map((_, j) => j).slice(plan.places.length));

// The page chooses between every station, which nothing here can score. So, an
// estimate: suppose TfL's times differ from the model's as they did in the test.
// Each station borrows the errors of one of the 24 places, the same one for
// everyone in the group; then see how the page's pick would do.
function everywhere(groups) {
  const all_ = homes.map(h => trips.get(idx.get(h)).minutes), n = net.stations.length;
  const err = real.map((r, i) => r.map((m, j) => m - model[i][j]));
  let same = 0, near = 0, extra = 0;
  for (let g = 0; g < groups; g++) {
    const who = draw(2 + random(7), everyone), col = Array.from({ length: n }, () => random(places.length));
    const true_ = who.map(i => all_[i].map((m, s) => (m ? Math.max(1, m + err[i][col[s]]) : 0)));
    const at = s => Math.max(...true_.map(r => r[s])), pick = rank(who.map(i => all_[i]))[0].station;
    let best = Infinity; for (let s = 0; s < n; s++) best = Math.min(best, at(s));
    const x = at(pick) - best; extra += x / groups; if (!x) same += 1 / groups; if (x <= CLOSE) near += 1 / groups;
  }
  return { stations: n, same: pc(same), near: pc(near), extra: r1(extra) };
}
const wide = everywhere(3000);
console.log("\nestimate for choosing from every station:", wide);
const minutesInside = pc(mean(real.flatMap((r, i) => r.map((m, j) => +(Math.abs(model[i][j] - m) <= net.about.apart.give)))));
console.log(`\nsingle journeys within ${net.about.apart.give} minutes: ${minutesInside}%`);
if (process.argv.includes("--write")) {
  net.about.test = { homes: homes.length, places: places.length, hidden: plan.hidden.length, minutes, inside: minutesInside, fiveInside: pc(mean(real.flatMap((r, i) => r.map((m, j) => +(Math.abs(five[i][j] - m) <= net.about.apart.give))))), ...main, four, eight, wide };
  writeFileSync(FILE, JSON.stringify(net)); console.log("stored in", String(FILE));
}
