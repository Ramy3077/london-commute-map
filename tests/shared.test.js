import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  areaCode, coverage, duration, explain, FAIR_SLACK, isCentral, isTime, parseShared, rankAreas, score,
  sharedHash, splitText, strayText, tradeText, tripTime,
} from "../shared.js";
import { DEFAULT_WEIGHTS } from "../mix.js";

const area = (code, ...times) => ({ code, name: code, times });
const codes = xs => xs.map(a => a.code);

// ---------- score ----------

test("weekly figures count both directions and each person's days", () => {
  assert.deepEqual(score([20, 30], [5, 2]),
    { weekly: [200, 120], total: 320, gap: 80, longest: 30, average: 320 / 14 });
});

test("a missing time means no score, but zero minutes is a real time", () => {
  for (const bad of [null, undefined, NaN, 999, Infinity]) assert.equal(score([20, bad], [5, 5]), null);
  assert.equal(score([], []), null);
  assert.equal(score([0, 10], [1, 1]).total, 20);
});

test("days change which area has the shortest total", () => {
  const areas = [area("NearA", 10, 40), area("NearB", 35, 10)];
  assert.equal(rankAreas(areas, [5, 1]).ranked[0].code, "NearA");
  assert.equal(rankAreas(areas, [1, 5]).ranked[0].code, "NearB");
});

// ---------- ranking ----------

test("ties share a rank, the next rank is skipped, and order ignores input order", () => {
  const areas = [area("C", 30, 30), area("B", 10, 30), area("A", 30, 10), area("D", 20, 20)];
  for (const input of [areas, [...areas].reverse()]) {
    const { ranked } = rankAreas(input, [5, 5]);
    assert.deepEqual(codes(ranked), ["D", "A", "B", "C"]);   // smaller gap, then code
    assert.deepEqual(ranked.map(a => a.rank), [1, 1, 1, 4]);
    assert.deepEqual(ranked.map(a => a.tied), [true, true, true, false]);
  }
});

test("fairest ranks by gap, and equal misery does not win", () => {
  const { ranked, excluded } = rankAreas(
    [area("Even", 25, 27), area("Best", 10, 34), area("Far", 60, 60)], [5, 5], { rank: "fair" });
  assert.deepEqual(codes(ranked), ["Even", "Best"]);
  assert.deepEqual(codes(excluded), ["Far"]);
});

test("fairest keeps an area exactly on the slack limit", () => {
  const edge = 20 + FAIR_SLACK;
  const r = rankAreas([area("Best", 20, 20), area("Edge", edge, edge), area("Over", edge + 1, edge + 1)],
    [3, 3], { rank: "fair" });
  assert.deepEqual(codes(r.ranked), ["Best", "Edge"]);
  assert.equal(r.ranked[1].tied, true);
});

test("the limit is inclusive and applies to each person, whatever their days", () => {
  const r = rankAreas([area("On", 40, 10), area("Over", 5, 41)], [5, 1], { limits: [40, 40] });
  assert.deepEqual(codes(r.ranked), ["On"]);
  assert.deepEqual(r.excluded.map(a => [a.code, a.outs]), [["Over", [{ why: "limit", who: 1, by: 1 }]]]);
});

test("each person can have their own limit, and none means none", () => {
  const areas = [area("X", 50, 20), area("Y", 20, 50)];
  assert.deepEqual(codes(rankAreas(areas, [5, 5], { limits: [0, 30] }).ranked), ["X"]);
  assert.equal(rankAreas(areas, [5, 5], { limits: [0, 0] }).ranked.length, 2);
});

test("central postcodes can be left out, and Southwark or Paddington are not central", () => {
  const codesIn = ["EC2A", "WC1N", "W1T", "SW1A", "W2", "W10", "SW10", "SW11", "SE1", "E1W", "N1C"];
  assert.deepEqual(codesIn.filter(isCentral), ["EC2A", "WC1N", "W1T", "SW1A"]);
  const r = rankAreas([area("EC2A", 5, 5), area("E2", 20, 20)], [5, 5], { central: false });
  assert.deepEqual([codes(r.ranked), r.excluded[0].outs], [["E2"], [{ why: "central" }]]);
});

test("leaving out the centre applies to every ranking, and fairness is judged without it", () => {
  const areas = [area("EC2A", 5, 5), area("E2", 27, 30), area("E8", 25, 35)];
  for (const rank of ["total", "fair"]) {   // against EC2A, both would be too far to count as fair
    assert.deepEqual(codes(rankAreas(areas, [5, 5], { rank, central: false }).ranked), ["E2", "E8"]);
  }
});

// ---------- budget ----------

const COST = { Cheap: 1500, Edge: 2000, Dear: 2300 };
const priced = { budget: 2000, cost: a => COST[a.code] };
test("a place over the budget drops out and says by how much, and exactly on it stays", () => {
  const areas = [area("Cheap", 40, 40), area("Edge", 30, 30), area("Dear", 5, 5)];
  for (const rank of ["total", "fair"]) {
    const r = rankAreas(areas, [5, 5], { rank, ...priced });
    assert.deepEqual(codes(r.ranked), ["Edge", "Cheap"]);   // fairness is judged among what you can afford
    assert.deepEqual(r.excluded.map(a => [a.code, a.outs]), [["Dear", [{ why: "budget", by: 300 }]]]);
  }
  assert.equal(rankAreas(areas, [5, 5], { ...priced, budget: 0 }).excluded.length, 0);
});

test("a place with no known cost is set aside while there is a budget, not called too dear or affordable", () => {
  const areas = [area("Cheap", 40, 40), area("Unknown", 5, 5)];
  const r = rankAreas(areas, [5, 5], priced);
  assert.deepEqual([codes(r.ranked), r.excluded, r.unplaced.map(a => [a.code, a.lacks])], [["Cheap"], [], [["Unknown", ["cost"]]]]);
  assert.equal(rankAreas(areas, [5, 5], { ...priced, budget: 0 }).ranked[0].code, "Unknown");
  const over = rankAreas(areas, [5, 5], { ...priced, limits: [3, 3] });   // a rule it does break still counts
  assert.equal(over.unplaced.length, 0);
});

test("every broken rule is given, and the nearest way in is the smallest change", () => {
  const r = rankAreas([area("Dear", 50, 20), area("Cheap", 48, 20)], [5, 5], { ...priced, limits: [40, 0], budget: 1400 });
  assert.deepEqual(r.excluded.find(a => a.code === "Dear").outs, [{ why: "limit", who: 0, by: 10 }, { why: "budget", by: 900 }]);
  assert.deepEqual(r.closest, { mins: null, cost: null });   // neither change is enough alone
  assert.deepEqual(rankAreas([area("Dear", 30, 20), area("Cheap", 48, 20)], [5, 5], { ...priced, limits: [40, 0] }).closest, { mins: 8, cost: 300 });
});

test("a link keeps the home and budget, and limits a silly one", () => {
  const s = parseShared("#shared=kings-cross:3,canary-wharf:5&rank=mix&w=total.3,cost.4&home=flat&budget=450000&by=house", DESTS, CODES, ["cost", "park"]);
  assert.deepEqual([s.home, s.budget, s.weights, s.by], ["flat", 450000, { total: 3, cost: 4 }, "house"]);
  assert.equal(parseShared(sharedHash(s), DESTS, CODES, ["cost", "park"]).budget, 450000);
  assert.equal(parseShared("#shared=&budget=999999999", DESTS, CODES).budget, 50_000_000);
  assert.equal(parseShared("#shared=&budget=1e9", DESTS, CODES).budget, 0);
});

test("minutes on to the desk are added to real times only", () => {
  assert.equal(tripTime(20, 10), 30);
  assert.equal(tripTime(null, 10), null);
  assert.equal(isTime(tripTime(999, 10)), false);
});

test("when nothing qualifies, the smallest stretch that would work is reported", () => {
  const r = rankAreas([area("X", 40, 33), area("Y", 5, 52)], [5, 5], { limits: [20, 20] });
  assert.equal(r.ranked.length, 0);
  assert.equal(r.closest.mins, 20);
});

test("unreachable areas are set aside and say who is stuck", () => {
  for (const rank of ["total", "fair", "mix"]) {
    const r = rankAreas([area("Ok", 20, 20), area("NoB", 1, null), area("None", 999, undefined)], [5, 5], { rank, criteria: [{ id: "total", better: "low", of: a => a.total }], weights: { total: 1 } });
    assert.deepEqual(codes(r.ranked), ["Ok"]);
    assert.deepEqual(r.unreachable.map(a => a.missing), [[1], [0, 1]]);
  }
});

test("all areas unreachable, or no areas at all, gives empty lists", () => {
  for (const input of [[], [area("X", null, 5)]]) {
    const r = rankAreas(input, [5, 5], { rank: "fair" });
    assert.deepEqual([r.ranked, r.excluded, r.closest], [[], [], { mins: null, cost: null }]);
  }
});

test("unbeaten means nowhere is as quick for all and quicker for one", () => {
  const { ranked } = rankAreas([area("P", 10, 30), area("Q", 30, 10), area("Bad", 11, 30), area("P2", 10, 30)], [5, 5]);
  const u = Object.fromEntries(ranked.map(a => [a.code, a.unbeaten]));
  assert.deepEqual(u, { P: true, P2: true, Q: true, Bad: false });
});

test("three people work the same way", () => {
  const { ranked } = rankAreas([area("X", 10, 20, 40), area("Y", 24, 24, 24)], [5, 5, 5], { rank: "fair" });
  assert.deepEqual(codes(ranked), ["Y", "X"]);
  assert.equal(ranked[1].gap, 300);
});

test("ranking does not change its input", () => {
  const input = [area("X", 10, 20)];
  rankAreas(input, [5, 5]);
  assert.deepEqual(input, [area("X", 10, 20)]);
});

// ---------- words ----------

test("durations", () => {
  assert.deepEqual([0, 59, 60, 61, 385].map(duration), ["0 min", "59 min", "1 h", "1 h 1 min", "6 h 25 min"]);
});

test("each ranking is explained briefly, in one sentence", () => {
  for (const r of ["total", "fair", "mix"]) assert.equal(explain(r).match(/\./g).length, 1);
  assert.match(explain("total", 3), /all your/);
});

test("split text", () => {
  assert.equal(splitText([20, 32], ["A", "B"]), "B travels 12 min longer each way than A.");
  assert.equal(splitText([20, 20], ["A", "B"]), "The same trip for both.");
  assert.equal(splitText([20, 30, 30], ["A", "B", "C"]), "B and C travel 10 min longer each way than A.");
});

test("trade-off text", () => {
  const N = ["A", "B"];
  assert.equal(tradeText(area("Bow", 30, 20), area("Hoxton", 22, 25), N),
    "Hoxton instead of Bow: A saves 8 min, B loses 5 min each way.");
  assert.equal(tradeText(area("Bow", 30, 20), area("Hoxton", 30, 25), N),
    "Hoxton instead of Bow: B loses 5 min each way, no change for A.");
  assert.match(tradeText(area("Bow", 30, 20), area("Hoxton", 30, 20), N), /no difference/);
  assert.match(tradeText(area("Bow", 30, null), area("Hoxton", 30, 20), N), /cannot be compared/);
});

// ---------- URL ----------

const DESTS = ["liverpool-street", "kings-cross", "canary-wharf", "paddington"];
const CODES = ["E3", "N1", "SE1", "E49"];

const LAYERS = ["walk", "lines"];
const person = (id, days = 5, extra = 0, limit = 0) => ({ id, days, extra, limit });
test("state survives a round trip through the URL", () => {
  for (const s of [
    { people: [person("kings-cross", 3, 10, 45), person("canary-wharf", 5, 0, 30)], rank: "mix", weights: { total: 3, gap: 1, walk: 4 }, lost: [], home: "rentone", budget: 2100, central: false, by: "walk", route: "direct", pins: ["E3", "N1"] },
    { people: DESTS.slice(0, 3).map((id, i) => person(id, i + 1)), rank: "fair", weights: DEFAULT_WEIGHTS, lost: [], home: "renttwo", budget: 0, central: true, by: "c", route: "any", pins: [] },
  ]) assert.deepEqual(parseShared(sharedHash(s), DESTS, CODES, LAYERS), s);
});

test("a link holds listed stations only, whatever is typed into it", () => {
  const s = parseShared("#shared=12-high-street-e8-1aa:5,51.54321:3,kings-cross:2&rank=mix", DESTS, CODES, LAYERS);
  assert.doesNotMatch(sharedHash(s), /high|51\.|1aa/);
  assert.deepEqual(s.people.map(p => p.id), ["kings-cross", "liverpool-street"]);
});

test("links made before each person had a limit still mean the same", () => {
  const s = parseShared("#shared=kings-cross:3,canary-wharf:5&rank=cap&max=35&route=direct&pin=E3,N1", DESTS, CODES);
  assert.deepEqual([s.rank, s.people.map(p => p.limit), s.route, s.pins], ["total", [35, 35], "direct", ["E3", "N1"]]);
  assert.equal(parseShared("#shared=&rank=cap", DESTS, CODES).people[0].limit, 40);
  // A damaged limit fell back to 40, or to the lowest on offer. It never meant "no limit".
  for (const [max, limit] of [["abc", 40], ["-3", 40], ["0", 15], ["999", 75]]) {
    assert.equal(parseShared(`#shared=kings-cross&rank=cap&max=${max}`, DESTS, CODES).people[0].limit, limit, max);
  }
});

test("a single-destination link is not shared state", () => {
  assert.equal(parseShared("#kings-cross", DESTS, CODES), null);
  assert.equal(parseShared("", DESTS, CODES), null);
});

test("damaged links fall back to something usable", () => {
  assert.deepEqual(parseShared("#shared=nope:9,kings-cross:9:x:-4,kings-cross:2&rank=x&home=castle&budget=-5&w=total,gap.9&by=<b>&pin=ZZ,E3,E3,<b>", DESTS, CODES), {
    people: [person("kings-cross"), person("liverpool-street")],
    rank: "total", weights: DEFAULT_WEIGHTS, lost: [], home: "renttwo", budget: 0, central: true, by: "", route: "any", pins: ["E3"],
  });
  const p = parseShared("#shared=paddington:0:999:999,kings-cross:2:7:3", DESTS, CODES).people;
  assert.deepEqual(p, [person("paddington", 1, 30, 75), person("kings-cross", 2, 5, 15)]);
  assert.equal(parseShared("#shared=" + DESTS.join(","), DESTS, CODES).people.length, 3);
});

// ---------- districts ----------

test("run-together sector codes are split, real districts are left alone", () => {
  assert.deepEqual(areaCode("E49", false), { label: "E4 9", district: "E4" });
  assert.deepEqual(areaCode("SE91", false), { label: "SE9 1", district: "SE9" });
  assert.equal(areaCode("E16", true).label, "E16");
  assert.equal(areaCode("EC1A", false).label, "EC1A");
  assert.equal(areaCode("E3", false).label, "E3");
});

test("coverage compares sampled hexes with the outline, minus holes", () => {
  const sq = n => [[0, 0], [n, 0], [n, n], [0, n]];
  assert.equal(coverage([sq(1)], [[sq(2)]]), 0.25);
  assert.equal(coverage([sq(1)], [[sq(2), sq(1)]]), 1 / 3);
  assert.equal(coverage([sq(3)], [[sq(2)]]), 1);
  assert.equal(coverage([sq(1)], undefined), 1);
});

test("a district whose sample points are in doubt says how many", () => {
  assert.equal(strayText([3, 8]), "Less certain: 3 of 8 sample points lie outside this outline");
  assert.equal(strayText(undefined), "");
});

// ---------- the data that ships ----------

const PLAIN = ["total", "gap"].map(id => ({ id, better: "low", of: a => a[id] }));
test("every pair of shipped destinations gives a shortlist, and nothing is lost", () => {
  const read = f => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
  const base = read("base"), ids = read("destinations").map(d => d.id);
  const data = Object.fromEntries(ids.map(id => [id, read(id).districts]));
  const all = Object.keys(base.districts);
  for (const a of ids) for (const b of ids) if (a < b) for (const col of [0, 1]) for (const rank of ["total", "fair", "mix"]) {
    const r = rankAreas(all.map(c => area(c, data[a][c]?.[col], data[b][c]?.[col])), [5, 3], { rank, limits: [60, 60], criteria: PLAIN, weights: DEFAULT_WEIGHTS });
    assert.ok(r.ranked.length >= 3, `${a} ${b} ${rank} ${col}: ${r.ranked.length}`);
    assert.equal(r.ranked.length + r.excluded.length + r.unplaced.length + r.unreachable.length, all.length);
  }
});

test("the Docker image includes every script the page loads", () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const used = ["index.html", "shared-ui.js", "shared.js"].flatMap(f => [...read(f).matchAll(/["']\.\/([\w-]+\.js)["']/g)].map(m => m[1]));
  assert.ok(used.includes("shared.js") && used.includes("shared-ui.js") && used.includes("mix.js"));
  assert.match(read("Dockerfile"), /COPY .*shared\.css/);
  assert.match(read("Dockerfile"), /COPY fonts \/srv\/fonts/);
  for (const f of used) assert.match(read("Dockerfile"), new RegExp(`COPY .*\\b${f.replace(".", "\\.")}\\b`));
});

test("the smallest change never points at somewhere that would still not be placed", () => {
  const area = (code, t, cost, park) => ({ code, times: [t, 20], cost, park });
  const criteria = [{ id: "total", better: "low", of: a => a.total }, { id: "park", better: "high", of: a => a.park }];
  const opts = { rank: "mix", criteria, weights: { total: 3, park: 2 }, limits: [30, 0], budget: 1000, cost: a => a.cost };
  // NoPark is nearest on both counts, but has no park figure and parks count.
  const areas = [area("NoPark", 32, 900), area("Late", 38, 900, 50), area("NoParkDear", 25, 1010), area("Dear", 25, 1200, 50)];
  const { ranked, closest } = rankAreas(areas, [5, 5], opts);
  assert.equal(ranked.length, 0);
  assert.deepEqual(closest, { mins: 8, cost: 200 });
  assert.deepEqual(rankAreas(areas, [5, 5], { ...opts, limits: [38, 0] }).ranked.map(a => a.code), ["Late"]);
  assert.deepEqual(rankAreas(areas, [5, 5], { ...opts, weights: { total: 3, park: 0 } }).closest, { mins: 2, cost: 10 });
});

test("a place of unknown cost does not set the best trip that others are judged by", () => {
  const areas = [{ code: "Unknown", times: [5, 5] }, { code: "Known", times: [30, 30], cost: 900 }];
  const r = rankAreas(areas, [5, 5], { rank: "fair", budget: 1000, cost: a => a.cost });
  assert.deepEqual(r.ranked.map(a => a.code), ["Known"]);
  assert.deepEqual(r.unplaced.map(a => a.code), ["Unknown"]);
});
