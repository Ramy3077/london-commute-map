// Decide which journeys fetch_tfl_times.py should ask TfL about, and write them
// to scripts/tfl_plan.json. The plan is committed, so what will be asked can be
// read before anything is. The same input always gives the same plan.
//
//   matrix  26 homes x 24 likely meeting places. This is the test. None of the 26
//           homes, and none of the 8 places marked hidden, appears in training.
//   pairs   100 journeys between random stations, to test ordinary journeys.
//   train   everything else, each chosen to cover track, changes and directions
//           that the journeys before it did not.
import { writeFileSync } from "node:fs";
import { buildGraph, travel, route, km } from "../fairground/core.js";
import { load, readBase } from "./stations.mjs";

const TOTAL = 1750;       // leaves 50 of 1,800 requests for retries
const PLACES = ["King's Cross St Pancras", "Oxford Circus", "Waterloo", "London Bridge", "Victoria", "Liverpool Street", "Bank", "Farringdon",
  "Green Park", "Paddington", "Camden Town", "Stratford", "Clapham Junction", "Highbury & Islington", "Hammersmith", "Canary Wharf"];
const HIDDEN = ["Tottenham Court Road", "Shoreditch High Street", "Brixton", "Earl's Court", "Canada Water", "Baker Street", "Embankment", "Finsbury Park"];
const TERMINALS = ["Waterloo", "Victoria", "London Bridge", "Charing Cross", "Cannon Street", "Blackfriars", "Liverpool Street", "Moorgate",
  "King's Cross St Pancras", "Euston", "Marylebone", "Paddington", "Fenchurch Street", "Clapham Junction", "Lewisham", "Vauxhall", "Elephant & Castle", "Farringdon"];

let seed = 20270104;
const random = n => { seed = (seed * 48271) % 2147483647; return seed % n; };
const shuffled = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = random(i + 1); [b[i], b[j]] = [b[j], b[i]]; } return b; };

const net = load(readBase());
const st = net.stations.filter(s => s.lines.size || s.railOnly), n = st.length;
const idx = new Map(st.map((s, i) => [s.name, i]));
const at = names => names.map(x => { if (!idx.has(x)) throw new Error(x); return idx.get(x); });
const places = at(PLACES), hidden = at(HIDDEN), centre = st[at(["Charing Cross"])[0]];
const sector = s => Math.floor(((Math.atan2(s.lat - centre.lat, (s.lng - centre.lng) * 0.623) / Math.PI + 1) * 4) % 8);

// Three or four homes in each eighth of the compass, away from the centre.
const homes = [];
const pool = shuffled(st.keys()).filter(i => km(st[i], centre) > 3.5 && !places.includes(i) && !hidden.includes(i));
for (let round = 0; homes.length < 26; round++) for (let k = 0; k < 8 && homes.length < 26; k++) {
  const i = pool.find(i => sector(st[i]) === k && homes.every(h => km(st[h], st[i]) > 1.5) && !homes.includes(i));
  if (i !== undefined) homes.push(i);
}
const pairs = [], key = (a, b) => `${a}>${b}`, used = new Set();
const ask = (set, a, b) => { used.add(key(a, b)).add(key(b, a)); pairs.push([set, a, b]); };
for (const h of homes) for (const p of shuffled([...places, ...hidden])) ask("matrix", h, p);
const secret = new Set([...homes, ...hidden]);
for (let k = 0; k < 100;) {
  const a = random(n), b = random(n);
  if (a === b || used.has(key(a, b)) || km(st[a], st[b]) < 2) continue;
  ask("pairs", a, b); k++;
}

// A rough network, only to guess which track a journey would use.
const ids = Object.keys(net.lines).filter(id => st.some(s => s.lines.has(id)));
const guess = { stations: st, lines: ids.map(id => net.lines[id]),
  cost: { first: 4, exit: 2, walk: 20, bus: 5.5, busFirst: 7.5, busWait: 10, walkMax: 2, busMax: 5, board: { tube: 4, dlr: 5, overground: 5, elizabeth: 6 } },
  hops: net.hops.filter(h => idx.has(h[1]) && idx.has(h[2])).map(([id, a, b]) => [ids.indexOf(id), idx.get(a), idx.get(b), 1 + 1.3 * km(st[idx.get(a)], st[idx.get(b)])]) };
const graph = buildGraph(guess), trips = new Map(), seen = new Map();
const trip = i => { if (!trips.has(i)) trips.set(i, travel(graph, i)); return trips.get(i); };
const facts = (a, b) => {
  const legs = route(guess, graph, trip(a), b), out = [`from ${a}`, `to ${b}`, `way ${sector(st[a])} ${sector(st[b])}`, `band ${Math.floor(km(st[a], st[b]) / 4)} ${sector(st[a])}`];
  legs.forEach((l, i) => { if (l.kind !== "ride") return; out.push(`ride ${l.line} ${l.from} ${l.to}`, `line ${l.line} ${sector(st[l.from])}`);
    if (i) out.push(`change ${l.from} ${legs[i - 1].line} ${l.line}`); });
  return out;
};
const gain = f => f.reduce((t, x) => t + (x.startsWith("change") ? 1.5 : 1) / (1 + (seen.get(x) || 0)), 0);

const open = [...st.keys()].filter(i => !secret.has(i));
const south = i => st[i].lat < 51.49 || st[i].railOnly;
const turns = [];
for (let r = 0; r < 4; r++) turns.push(...shuffled(r < 2 ? open : open.filter(south)));
const terminals = at(TERMINALS), hubs = [...new Set([...places, ...terminals])], asked = new Map();
for (const a of turns) {
  if (pairs.length >= TOTAL) break;
  const count = asked.get(a) || 0; asked.set(a, count + 1);
  // Rail-only places first go to a terminus; half of all journeys go to a likely
  // meeting place or terminus, and half to anywhere.
  const from = st[a].railOnly && count === 0 ? terminals : (pairs.length % 2 ? hubs : shuffled(open).slice(0, 60));
  let best = null;
  for (const b of from) {
    if (b === a || used.has(key(a, b)) || km(st[a], st[b]) < 1.5 || km(st[a], st[b]) > 22) continue;
    const f = facts(a, b), g = gain(f) / Math.sqrt(f.length);
    if (!best || g > best.g) best = { b, g, f };
  }
  if (!best) continue;
  best.f.forEach(x => seen.set(x, (seen.get(x) || 0) + 1));
  ask("train", a, best.b);
}

const named = i => st[i].name;
writeFileSync(new URL("./tfl_plan.json", import.meta.url), `{
"note": "Written by make_tfl_plan.mjs. Each journey is [set, from, to], as positions in stations.",
"homes": ${JSON.stringify(homes.map(named))},
"places": ${JSON.stringify(PLACES)},
"hidden": ${JSON.stringify(HIDDEN)},
"stations": [
${st.map(s => JSON.stringify([s.name, +s.lat.toFixed(5), +s.lng.toFixed(5)])).join(",\n")}
],
"journeys": [
${pairs.map(p => JSON.stringify(p)).join(",\n")}
]
}
`);
const c = {}; pairs.forEach(p => { c[p[0]] = (c[p[0]] || 0) + 1; });
const tr = pairs.filter(p => p[0] === "train");
console.log(pairs.length, c, "homes:", homes.map(named).join(", "));
console.log("training: destinations", new Set(tr.map(p => p[2])).size, "origins", new Set(tr.map(p => p[1])).size, "southern or rail-only origin", tr.filter(p => south(p[1])).length);
if (tr.some(p => secret.has(p[1]) || secret.has(p[2]))) throw new Error("the test leaked into training");
