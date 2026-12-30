import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  areaCode, coverage, duration, explain, FAIR_SLACK, parseShared, rankAreas, score,
  sharedHash, splitText, strayText, tradeText,
} from "../shared.js";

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
  const r = rankAreas([area("On", 40, 10), area("Over", 5, 41)], [5, 1], { rank: "cap", max: 40 });
  assert.deepEqual(codes(r.ranked), ["On"]);
  assert.deepEqual(codes(r.excluded), ["Over"]);
});

test("when nothing qualifies, the lowest workable limit is reported", () => {
  const r = rankAreas([area("X", 40, 33), area("Y", 5, 52)], [5, 5], { rank: "cap", max: 20 });
  assert.equal(r.ranked.length, 0);
  assert.equal(r.shortestMax, 40);
});

test("unreachable areas are set aside and say who is stuck", () => {
  for (const rank of ["total", "fair", "cap"]) {
    const r = rankAreas([area("Ok", 20, 20), area("NoB", 1, null), area("None", 999, undefined)], [5, 5], { rank });
    assert.deepEqual(codes(r.ranked), ["Ok"]);
    assert.deepEqual(r.unreachable.map(a => a.missing), [[1], [0, 1]]);
  }
});

test("all areas unreachable, or no areas at all, gives empty lists", () => {
  for (const input of [[], [area("X", null, 5)]]) {
    const r = rankAreas(input, [5, 5], { rank: "fair" });
    assert.deepEqual([r.ranked, r.excluded, r.shortestMax], [[], [], null]);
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

test("each ranking is explained in exactly one sentence", () => {
  for (const r of ["total", "fair", "cap"]) assert.equal(explain(r, 40).match(/\./g).length, 1);
  assert.match(explain("cap", 35), /35 minutes/);
  assert.match(explain("cap", 35, 3), /all of you/);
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

test("state survives a round trip through the URL", () => {
  for (const s of [
    { people: [{ id: "kings-cross", days: 3 }, { id: "canary-wharf", days: 5 }], rank: "cap", max: 35, route: "direct", pins: ["E3", "N1"] },
    { people: DESTS.slice(0, 3).map((id, i) => ({ id, days: i + 1 })), rank: "fair", max: 40, route: "any", pins: [] },
  ]) assert.deepEqual(parseShared(sharedHash(s), DESTS, CODES), s);
});

test("a single-destination link is not shared state", () => {
  assert.equal(parseShared("#kings-cross", DESTS, CODES), null);
  assert.equal(parseShared("", DESTS, CODES), null);
});

test("damaged links fall back to something usable", () => {
  assert.deepEqual(parseShared("#shared=nope:9,kings-cross:9,kings-cross:2&rank=x&max=-4&pin=ZZ,E3,E3,<b>", DESTS, CODES), {
    people: [{ id: "kings-cross", days: 5 }, { id: "liverpool-street", days: 5 }],
    rank: "total", max: 40, route: "any", pins: ["E3"],
  });
  assert.equal(parseShared("#shared=&max=9999", DESTS, CODES).max, 75);
  assert.equal(parseShared("#shared=&max=0", DESTS, CODES).max, 15);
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

test("every pair of shipped destinations gives a shortlist, and nothing is lost", () => {
  const read = f => JSON.parse(readFileSync(new URL(`../data/${f}.json`, import.meta.url)));
  const base = read("base"), ids = read("destinations").map(d => d.id);
  const data = Object.fromEntries(ids.map(id => [id, read(id).districts]));
  const all = Object.keys(base.districts);
  for (const a of ids) for (const b of ids) if (a < b) for (const col of [0, 1]) for (const rank of ["total", "fair", "cap"]) {
    const r = rankAreas(all.map(c => area(c, data[a][c]?.[col], data[b][c]?.[col])), [5, 3], { rank, max: 45 });
    assert.ok(r.ranked.length >= 3, `${a} ${b} ${rank} ${col}: ${r.ranked.length}`);
    assert.equal(r.ranked.length + r.excluded.length + r.unreachable.length, all.length);
  }
});

test("the Docker image includes every script the page loads", () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  const used = ["index.html", "shared-ui.js"].flatMap(f => [...read(f).matchAll(/["']\.\/([\w-]+\.js)["']/g)].map(m => m[1]));
  assert.ok(used.includes("shared.js") && used.includes("shared-ui.js"));
  for (const f of used) assert.match(read("Dockerfile"), new RegExp(`COPY .*\\b${f.replace(".", "\\.")}\\b`));
});
