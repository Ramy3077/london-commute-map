import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { classes, DEFAULT_WEIGHTS, formatValue, ordinal, parseWeights, scaler, seatShare, steadyText, weigh, weightsHash, whyText } from "../mix.js";

const low = id => ({ id, ask: id, better: "low", of: a => a[id] });
const high = id => ({ id, ask: id, better: "high", of: a => a[id] });
const place = (code, total, rent, park) => ({ code, total, rent, park });
const codes = xs => xs.map(a => a.code);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("scales run from the best place to the worst tenth, whichever way is better", () => {
  const vs = Array.from({ length: 11 }, (_, i) => i * 10);          // 0..100, worst tenth starts at 90
  const lo = scaler(vs, "low"), hi = scaler(vs, "high");
  assert.deepEqual([lo(0), lo(45), lo(90), lo(100)], [100, 50, 0, 0]);
  assert.deepEqual([hi(100), hi(55), hi(10), hi(0)], [100, 50, 0, 0]);
  assert.equal(scaler([7, 7, undefined], "low")(7), 100);           // nothing to choose between
});

test("one extreme place does not squeeze everyone else together", () => {
  const vs = [...Array.from({ length: 19 }, (_, i) => 1000 + i * 50), 50000];
  assert.ok(scaler(vs, "low")(1000) - scaler(vs, "low")(1450) > 40);
});

const PLACES = [place("Near", 100, 2000, 1), place("Mid", 200, 1500, 5), place("Far", 300, 1000, 9)];
const C = [low("total"), low("rent"), high("park")];

test("moving weight from time to rent turns the order round", () => {
  assert.deepEqual(codes(weigh(PLACES, PLACES, C, { total: 4, rent: 1 }).ranked), ["Near", "Mid", "Far"]);
  assert.deepEqual(codes(weigh(PLACES, PLACES, C, { total: 1, rent: 4 }).ranked), ["Far", "Mid", "Near"]);
});

test("the match is the weighted mean of its parts, and the reasons add up to it", () => {
  const w = { total: 3, rent: 1, park: 2 }, { ranked } = weigh(PLACES, PLACES, C, w);
  const mid = ranked.find(a => a.code === "Mid");
  for (const a of ranked) {
    near(a.match, (a.parts.total * 3 + a.parts.rent + a.parts.park * 2) / 6);
    // Mid is the typical place on all three here, so effects are the distance from it.
    near(a.effects.reduce((s, e) => s + e.points, 0), a.match - mid.match);
  }
});

test("a place with no figure for something you weigh is set aside, not guessed", () => {
  const gap = place("Gap", 1, undefined, 9), all = [...PLACES, gap];
  const r = weigh(all, all, C, { total: 3, rent: 1 });
  assert.deepEqual(r.unplaced.map(a => [a.code, a.lacks]), [["Gap", ["rent"]]]);
  assert.ok(!codes(r.ranked).includes("Gap"));
  assert.equal(weigh(all, all, C, { total: 3, rent: 0 }).ranked[0].code, "Gap");   // not weighed, not needed
});

test("zero is a real figure", () => {
  const all = [place("A", 10, 5, 0), place("B", 20, 5, 3)];
  assert.equal(weigh(all, all, C, { park: 1, total: 1 }).unplaced.length, 0);
});

test("leaving places out does not change anyone else's match", () => {
  const w = { total: 2, rent: 2 }, full = weigh(PLACES, PLACES, C, w), cut = weigh(PLACES, PLACES.slice(1), C, w);
  for (const a of cut.ranked) near(a.match, full.ranked.find(b => b.code === a.code).match);
});

test("the range covers the rank and widens when places are close", () => {
  const { ranked } = weigh(PLACES, PLACES, C, { total: 2, rent: 2 });
  for (const a of ranked) assert.ok(a.range[0] <= a.rank && a.rank <= a.range[1]);
  assert.deepEqual(ranked.find(a => a.code === "Near").range, [1, 3]);
  const clear = [place("Best", 1, 1, 9), place("Worst", 9, 9, 1)];
  assert.deepEqual(weigh(clear, clear, C, { total: 2, rent: 2 }).ranked.map(a => a.range), [[1, 1], [2, 2]]);
});

test("equal matches share a rank, and input order does not matter", () => {
  const all = [place("B", 10, 1), place("A", 10, 1), place("C", 20, 1)];
  for (const xs of [all, [...all].reverse()]) {
    const { ranked } = weigh(xs, xs, C, { total: 1 });
    assert.deepEqual(ranked.map(a => [a.code, a.rank, a.tied]), [["A", 1, true], ["B", 1, true], ["C", 3, false]]);
  }
});

test("nothing to rank", () => {
  assert.deepEqual(weigh([], [], C, { total: 1 }), { ranked: [], unplaced: [] });
});

test("reasons name what helps and what holds back", () => {
  const ask = id => ({ total: "short trips", rent: "lower rent" }[id]);
  assert.equal(whyText({ effects: [{ id: "total", points: 20 }, { id: "rent", points: -9 }] }, ask),
    "Helped by short trips. Held back by lower rent.");
  assert.match(whyText({ effects: [{ id: "total", points: 0.4 }] }, ask), /typical/);
});

test("words and figures", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 112].map(ordinal), ["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "112th"]);
  assert.match(steadyText([1, 1]), /Stays 1st/);
  assert.match(steadyText([1, 6]), /1st and 6th/);
  // The range only tries priorities that are on, so the words must not promise more.
  for (const r of [[1, 1], [1, 6]]) assert.match(steadyText(r), /already weigh/);
  assert.deepEqual([formatValue(1850, "£"), formatValue(0, "%"), formatValue(1, "lines"), formatValue(2.5, "lines"), formatValue(undefined, "£"), formatValue(null, "%")],
    ["£1,850", "0%", "1 line", "2.5 lines", "no figure", "no figure"]);
});

test("weights in a link survive, and ones this map has no data for are reported", () => {
  const w = { total: 3, gap: 1, walk: 4 };
  assert.deepEqual(parseWeights(weightsHash(w), ["total", "gap", "walk"]), { weights: w, lost: [] });
  assert.deepEqual(parseWeights("total.2,rent.4,pubs.0", ["total", "gap"]), { weights: { total: 2 }, lost: ["rent"] });
  assert.deepEqual(parseWeights("junk,gap.7,<b>.1", ["total", "gap"]).weights, DEFAULT_WEIGHTS);
  assert.equal(parseWeights("total.0,gap.4", ["total", "gap"]).weights.total, 1);   // time always counts
});

// ---------- the shipped file ----------

test("every layer in places.json says what it is, where it came from and how fine it is", () => {
  const read = f => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
  const known = Object.keys(read("base").districts), { layers } = read("places");
  assert.ok(layers.length);
  for (const l of layers) {
    for (const k of ["id", "label", "ask", "unit", "area", "source", "publisher", "url", "licence", "period", "fetched", "method"]) assert.ok(l[k], `${l.id} has no ${k}`);
    assert.match(l.id, /^[a-z]{2,12}$/);
    assert.ok(["low", "high"].includes(l.better));
    // Shown beside the slider, the map colours and the comparison.
    if (l.caveat) assert.ok(l.short && l.short.length < 120, `${l.id} has a caveat but no short one`);
    assert.match(l.fetched, /^\d{4}-\d{2}-\d{2}$/);
    if (l.cost === "buy") for (const c of known) {   // no figure from a handful of sales, and a count behind every one
      assert.equal(c in l.values, l.counts[c] >= 10, `${l.id} ${c}: ${l.counts[c]}`);
      if (c in l.values) assert.ok(l.middle[c][0] <= l.middle[c][1]);
    }
    if (l.cost === "rent") for (const c in l.values) {
      const share = l.boroughs[c].reduce((sum, [, percent]) => sum + percent, 0);
      assert.ok(share >= 74 && share <= 102, `${l.id} ${c}: ${share}%`);   // each part is rounded
    }
    for (const [code, v] of Object.entries(l.values)) {
      assert.ok(known.includes(code), `${l.id}: ${code}`);
      assert.ok(Number.isFinite(v) && v >= 0, `${l.id} ${code} ${v}`);
      if (l.unit === "%") assert.ok(v <= 100);
    }
  }
});

test("trips with no change count days, and ignore direct rides nobody would take", () => {
  assert.equal(seatShare([[30, 30, 1], [40, 45, 0.5]], [3, 1]), 88);        // (3 + 0.5) / 4
  assert.equal(seatShare([[43, 79, 0.78], [40, 40, 1]], [5, 5]), 50);        // 36 min slower is no help
  assert.equal(seatShare([[43, null, 0], [40, 50, 1]], [5, 5]), 50);         // none, and exactly 10 slower
  assert.equal(seatShare([[null, null, 0], [40, 50, 1]], [5, 5]), undefined);
});

test("map classes hold every figure, keep order, and cope with ties", () => {
  const vs = [0, 0, 0, 10, 20, 30, 40, 50, 60, 100, undefined];
  const { groups, groupOf } = classes(vs);
  assert.ok(groups.length <= 5);
  for (const v of vs.filter(Number.isFinite)) { const [lo, hi] = groups[groupOf(v)]; assert.ok(lo <= v && v <= hi); }
  assert.deepEqual(classes([1, 2, 2, 3]).groups, [[1, 1], [2, 2], [3, 3]]);
  assert.deepEqual(classes([]).groups, []);
  assert.equal(classes([...Array(20).fill(100), 1, 2, 3, 4, 5, 6]).groups.at(-1)[1], 100);
});
