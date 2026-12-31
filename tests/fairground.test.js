import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as core from "../fairground/core.js";
import { CREW, SHAPES } from "../fairground/crew.js";

const net = JSON.parse(readFileSync(new URL("../data/fairground.json", import.meta.url)));
const graph = core.buildGraph(net);
const n = net.stations.length;
const trips = net.stations.map((_, i) => core.travel(graph, i));
const at = name => net.stations.findIndex(s => s.name === name);

let seed = 11;
const random = k => { seed = (seed * 48271) % 2147483647; return seed % k; };
const groups = Array.from({ length: 250 }, () => Array.from({ length: 2 + random(7) }, () => random(n)));

test("journey times match a separate, slower method", () => {
  // Bellman-Ford over the same costs, written without sharing code with travel().
  const c = net.cost, key = (l, s) => 2 * n + l * n + s, size = 2 * n + net.lines.length * n;
  const edges = [];
  const dist = (a, b) => Math.hypot((net.stations[a].lat - net.stations[b].lat) * 111.195, (net.stations[a].lng - net.stations[b].lng) * 69.29);
  const on = new Set();
  for (const [l, a, b, m] of net.hops) {
    edges.push([key(l, a), key(l, b), m], [key(l, b), key(l, a), m]);
    on.add(`${l},${a}`).add(`${l},${b}`);
  }
  for (const k of on) {
    const [l, s] = k.split(",").map(Number);
    const extra = net.access ? net.access[s] : 0;
    edges.push([s, key(l, s), Math.max(0, c.first + extra)], [n + s, key(l, s), net.lines[l].board ?? c.board[net.lines[l].mode]], [key(l, s), n + s, Math.max(0, c.exit + extra)]);
  }
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) if (a !== b) {
    const d = dist(a, b);
    if (d <= c.walkMax) edges.push([a, b, d * c.walk], [n + a, n + b, d * c.walk]);
    if (d <= c.busMax) edges.push([a, n + b, c.busFirst + d * c.bus], [n + a, n + b, c.busWait + d * c.bus]);
  }
  for (let i = 0; i < 12; i++) {
    const from = random(n), t = new Float64Array(size).fill(Infinity);
    t[from] = 0;
    for (let again = true; again;) {
      again = false;
      for (const [u, v, w] of edges) if (t[u] + w < t[v] - 1e-9) { t[v] = t[u] + w; again = true; }
    }
    for (let s = 0; s < n; s++) assert.ok(Math.abs(Math.min(t[s], t[n + s]) - trips[from].exact[s]) < 1e-6);
  }
});

test("every station can be reached from every other, and staying put takes no time", () => {
  trips.forEach((t, i) => { assert.equal(t.minutes[i], 0); assert.ok(t.minutes.every(m => m >= 0 && m < 180)); });
});

test("the legs of a journey join up", () => {
  for (let i = 0; i < 500; i++) {
    const a = random(n), b = random(n), legs = core.route(net, graph, trips[a], b);
    if (a === b) { assert.deepEqual(legs, []); continue; }
    assert.equal(legs[0].from, a); assert.equal(legs.at(-1).to, b);
    for (let j = 1; j < legs.length; j++) assert.equal(legs[j].from, legs[j - 1].to);
  }
});

test("fairest and least total match brute force for random groups", () => {
  for (const g of groups) {
    const rows = g.map(s => trips[s].minutes);
    let bestWorst = Infinity, bestTotal = Infinity;
    for (let s = 0; s < n; s++) {
      let worst = 0, total = 0;
      for (const r of rows) { if (r[s] > worst) worst = r[s]; total += r[s]; }
      bestWorst = Math.min(bestWorst, worst); bestTotal = Math.min(bestTotal, total);
    }
    let tieFair = Infinity, tieTotal = Infinity;
    for (let s = 0; s < n; s++) {
      const each = rows.map(r => r[s]), worst = Math.max(...each), total = each.reduce((a, b) => a + b);
      if (worst === bestWorst) tieFair = Math.min(tieFair, total);
      if (total === bestTotal) tieTotal = Math.min(tieTotal, worst);
    }
    const [fair] = core.rank(rows, "fair"), [least] = core.rank(rows, "total");
    assert.deepEqual([fair.worst, fair.total], [bestWorst, tieFair]);
    assert.deepEqual([least.total, least.worst], [bestTotal, tieTotal]);
    assert.ok(least.total <= fair.total && fair.worst <= least.worst);
  }
});

test("the order of the whole list holds, and who was added first doesn't matter", () => {
  for (const g of groups.slice(0, 40)) for (const mode of core.MODES) {
    const list = core.rank(g.map(s => trips[s].minutes), mode);
    assert.equal(list.length, n);
    const [first, second] = mode === "fair" ? ["worst", "total"] : ["total", "worst"];
    for (let i = 1; i < n; i++) assert.ok(list[i - 1][first] < list[i][first]
      || (list[i - 1][first] === list[i][first] && list[i - 1][second] <= list[i][second]));
    const back = core.rank([...g].reverse().map(s => trips[s].minutes), mode);
    assert.deepEqual(back.map(r => r.station), list.map(r => r.station));
  }
});

test("the fairest place is the first one all the light reaches", () => {
  for (const g of groups) {
    const rows = g.map(s => trips[s].minutes), [fair] = core.rank(rows);
    for (let t = 0; t <= fair.worst; t++) {
      const lit = rows[0].map((_, s) => rows.every(r => r[s] <= t));
      assert.equal(lit.some(Boolean), t === fair.worst);
      if (t === fair.worst) assert.ok(lit[fair.station]);
    }
  }
});

test("the shortlist keeps the best place and spreads the rest out", () => {
  for (const g of groups.slice(0, 60)) {
    const ranked = core.rank(g.map(s => trips[s].minutes)), list = core.shortlist(ranked, net.stations);
    assert.equal(list.length, 4); assert.equal(list[0], ranked[0]);
    list.forEach((a, i) => list.slice(0, i).forEach(b => assert.ok(core.km(net.stations[a.station], net.stations[b.station]) >= core.APART_KM)));
    // Nothing better was left out unless it was close to something already chosen.
    for (const r of ranked.slice(0, ranked.indexOf(list[3]))) assert.ok(list.some(o => core.km(net.stations[o.station], net.stations[r.station]) < core.APART_KM));
  }
});

test("every good place is within a few minutes of the best, and none is left out", () => {
  for (const g of groups) for (const mode of core.MODES) {
    const rows = g.map(s => trips[s].minutes), ranked = core.rank(rows, mode);
    const cost = s => { const each = rows.map(r => r[s]); return mode === "fair" ? Math.max(...each) : each.reduce((a, b) => a + b) / g.length; };
    const best = Math.min(...rows[0].map((_, s) => cost(s))), near = rows[0].map((_, s) => s).filter(s => cost(s) <= best + core.CLOSE + 1e-9);
    assert.deepEqual(core.good(ranked, mode, g.length).map(r => r.station).sort((a, b) => a - b), near);
    const { group, more, count } = core.choices(ranked, net.stations, mode, g.length), all = [...group, ...more].map(r => r.station);
    assert.equal(count, near.length); assert.equal(group[0], ranked[0]); assert.ok(group.length <= 4 && more.length <= 3);
    assert.ok(group.every(r => near.includes(r.station)) && more.every(r => !near.includes(r.station)));
    all.forEach((a, i) => all.slice(0, i).forEach(b => assert.ok(core.km(net.stations[a], net.stations[b]) >= core.APART_KM)));
  }
});

test("links carry stations, and names only when asked", () => {
  const S = { people: [{ station: at("Brixton"), name: "Zoë, & Co" }, { station: at("Earl's Court"), name: "" }], mode: "total" };
  assert.equal(core.writeLink(S, net.stations), "#at=brixton,earls-court&by=total");
  const back = core.readLink(core.writeLink(S, net.stations, true), net.stations);
  assert.deepEqual(back, { people: [{ station: at("Brixton"), name: "Zoë, & Co" }, { station: at("Earl's Court"), name: "" }], mode: "total", pick: null, dropped: 0 });
  net.stations.forEach((s, i) => assert.equal(core.readLink("#at=" + core.slug(s.name), net.stations).people[0].station, i));
});

test("a link keeps the place someone picked, and survives escaped commas", () => {
  const S = { people: [{ station: at("Brixton"), name: "" }, { station: at("Stratford"), name: "" }], mode: "fair" };
  for (const pick of [0, at("Bank"), null]) assert.equal(core.readLink(core.writeLink({ ...S, pick }, net.stations), net.stations).pick, pick);
  assert.equal(core.readLink("#at=brixton,stratford&meet=nowhere", net.stations).pick, null);
  assert.equal(core.readLink("#at=brixton&meet=bank", net.stations).pick, null);
  assert.deepEqual(core.readLink("#at=brixton%2Cstratford", net.stations).people, S.people);
});

test("damaged links are survived", () => {
  for (const h of ["", "#", "#at=", "#at=nowhere", "#names=%E0%A4%A", "#at=bank&names=%", "#by=total", "#at=__proto__"]) core.readLink(h, net.stations);
  const many = core.readLink("#at=" + Array(12).fill("bank").join(), net.stations);
  assert.equal(many.people.length, 8); assert.equal(many.dropped, 4);
  assert.equal(core.readLink("#at=nowhere,bank&names=x,y", net.stations).people[0].name, "y");
});

test("two or three letters find a station", () => {
  const top = q => net.stations[core.search(net.stations, q)[0]]?.name;
  for (const [q, name] of [["brix", "Brixton"], ["kings cross", "King's Cross St Pancras"], ["kgx", "King's Cross St Pancras"], ["earls", "Earl's Court"],
    ["monument", "Bank"], ["tcr", "Tottenham Court Road"], ["st pauls", "St. Paul's"], ["elephant and", "Elephant & Castle"]]) assert.equal(top(q), name, q);
  assert.deepEqual(core.search(net.stations, "zzz"), []); assert.deepEqual(core.search(net.stations, " "), []);
});

test("arrow keys go the way they point and can always come away", () => {
  for (let i = 0; i < n; i++) {
    const right = core.neighbour(net.stations, i, 1, 0), up = core.neighbour(net.stations, i, 0, 1);
    assert.ok(right === i || net.stations[right].lng > net.stations[i].lng);
    assert.ok(up === i || net.stations[up].lat > net.stations[i].lat);
    assert.ok([[1, 0], [-1, 0], [0, 1], [0, -1]].some(d => core.neighbour(net.stations, i, ...d) !== i));
  }
});

test("eight people differ in shape and stay apart in colour for colour-blind eyes", () => {
  assert.equal(new Set(CREW.map(c => c.shape)).size, core.MAX_PEOPLE);
  CREW.forEach(c => assert.ok(SHAPES[c.shape]));
  // Machado et al. (2009), full strength; distance in OKLab.
  const eyes = [[1, 0, 0, 0, 1, 0, 0, 0, 1],
    [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
    [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
    [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039]];
  const mul = (m, v) => [0, 3, 6].map(i => m[i] * v[0] + m[i + 1] * v[1] + m[i + 2] * v[2]);
  const lab = v => mul([0.2104542553, 0.793617785, -0.0040720468, 1.9779984951, -2.428592205, 0.4505937099, 0.0259040371, 0.7827717662, -0.808675766],
    mul([0.4122214708, 0.5363325363, 0.0514459929, 0.2119034982, 0.6806995451, 0.1073969566, 0.0883024619, 0.2817188376, 0.6299787005], v.map(x => Math.min(1, Math.max(0, x)))).map(Math.cbrt));
  const lin = CREW.map(c => [1, 3, 5].map(i => parseInt(c.color.slice(i, i + 2), 16) / 255).map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)));
  let least = Infinity;
  for (const e of eyes) { const p = lin.map(v => lab(mul(e, v))); p.forEach((a, i) => p.slice(0, i).forEach(b => { least = Math.min(least, Math.hypot(...a.map((x, j) => x - b[j]))); })); }
  assert.ok(least > 0.1, `closest pair ${least}`);
});

test("what the page says about its accuracy is what the test found", () => {
  const { apart, learned, fitted, test: judged } = net.about;
  assert.equal(fitted.n, learned);
  assert.ok(apart.mean > fitted.mean, "journeys set aside should be the harder ones");
  assert.ok(judged.homes >= 20 && judged.minutes.ours.n >= 400 && judged.places === 24);
  assert.ok(judged.minutes.ours.mean < judged.minutes.line.mean && judged.inside >= 80);
  // The page's table claims a win. If a new build loses to a simple rule, the page has to change.
  const { "Same rail map, five averages": five, ...simple } = judged.verdict;
  assert.ok(Object.keys(simple).length >= 5);
  for (const [k, v] of Object.entries(simple)) assert.equal(v, "better", k);
  // It also says the detailed fit chooses no better than five averages, but times better.
  assert.equal(five, "no clear difference");
  assert.ok(judged.minutes.ours.mean < judged.minutes.five.mean && judged.inside > judged.fiveInside);
  assert.ok(judged.wide.same < judged.groups.at(-1).rules["Fair Ground"].same);
  judged.groups.forEach(g => assert.ok(g.late[0] <= g.usual && g.usual <= g.late[1]));
});

test("what the page says about Friday and Saturday is what was found", () => {
  const { friday, saturday, monday } = net.about.test.later, us = d => d.groups.at(-1).rules["Fair Ground"];
  assert.deepEqual([friday.date, saturday.date], ["20270115", "20270130"]);
  // Friday: as good as Monday, and clearly better than the simple rules.
  assert.ok(us(friday).near >= us(monday).near - 3 && us(friday).extra <= us(monday).extra + 0.5);
  const { "Same rail map, five averages": five, ...simple } = friday.verdict;
  for (const [k, v] of Object.entries(simple)) assert.equal(v, "better", k);
  assert.ok(five);
  // Saturday: worse, no clear lead over the place nearest the middle, and disrupted.
  assert.ok(us(saturday).near < us(friday).near && saturday.verdict["Nearest to the middle"] === "no clear difference");
  assert.deepEqual(saturday.closures, ["central", "mildmay", "piccadilly", "waterloo-city"]); assert.deepEqual(friday.closures, []);
});

test("fast trains are drawn along joined-up track", () => {
  for (const [i, path] of Object.entries(net.along)) {
    let [, here, end] = net.hops[i];
    for (const j of path) { const [, a, b] = net.hops[j]; assert.ok(a === here || b === here); here = a === here ? b : a; assert.notEqual(j, +i); }
    assert.equal(here, end);
  }
});

test("National Rail is there, and Clapham Junction to Victoria is quick", () => {
  assert.ok(net.lines.filter(l => l.mode === "rail").length > 5);
  for (const name of ["Clapham Junction", "Lewisham", "Peckham Rye", "East Croydon", "Surbiton", "Bromley South", "Ealing Broadway", "Wimbledon"]) assert.ok(at(name) >= 0, name);
  assert.ok(trips[at("Clapham Junction")].minutes[at("Victoria")] <= 22);
});
