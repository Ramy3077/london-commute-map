import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { costNote, figure, justOver, justOverText, nearestText, outText, readBudget, shareText, THIN_SALES } from "../home.js";

const FLAT = { id: "flat", cost: "buy", unit: "£", values: { A: 450000, B: 770000 }, counts: { A: 365, B: 11, C: 4, D: 0, E: 1 }, middle: { A: [370000, 570000], B: [590000, 1180000] }, short: "Sale prices are for 2025." };
const RENT = { id: "renttwo", cost: "rent", unit: "£", values: { A: 2443, N4: 2410, E2: 2460 }, boroughs: { A: [["Tower Hamlets", 99]], N4: [["Hackney", 50], ["Haringey", 33], ["Islington", 17]], E2: [["Tower Hamlets", 79], ["Hackney", 21]] }, short: "Rent is a borough average." };

test("a sale price always comes with its number of sales", () => {
  assert.deepEqual(figure(FLAT, "A"), { value: 450000, thin: false, text: "£450,000", note: "365 sales", detail: "Half sold for between £370,000 and £570,000." });
});

test("a price from few sales looks unsure, and too few gives none", () => {
  const b = figure(FLAT, "B");
  assert.deepEqual([b.thin, b.text, b.note], [true, "about £770,000", "only 11 sales"]);
  assert.deepEqual(["C", "D", "E"].map(c => [figure(FLAT, c).value, figure(FLAT, c).note]), [[undefined, "only 4 sales"], [undefined, "no sales"], [undefined, "only 1 sale"]]);
});

test("rent names its borough, and says when the district is split between several", () => {
  assert.equal(figure(RENT, "A").note, "Tower Hamlets average");
  assert.equal(figure(RENT, "A").thin, false);
  const n4 = figure(RENT, "N4"), e2 = figure(RENT, "E2");
  assert.deepEqual([n4.thin, n4.text, n4.note], [true, "about £2,410 a month", "Weighted average: 50% Hackney, the rest Haringey and Islington"]);
  assert.deepEqual([e2.thin, e2.note], [false, "Weighted average: 79% Tower Hamlets, the rest Hackney"]);   // mostly in one
  assert.equal(figure(RENT, "EC3N").text, "no figure");
});

test("a place that drops out says why, in numbers, for every rule it breaks", () => {
  const people = [{ name: "A", limit: 40 }, { name: "B", limit: 45 }];
  const cost = { home: "renttwo", figure: figure(RENT, "A") };
  assert.equal(outText([{ why: "limit", who: 1, by: 7 }], people, cost), "B's trip is 52 min, 7 over their limit.");
  assert.equal(outText([{ why: "budget", by: 143 }], people, cost), "A 2-bed averages £2,443 a month across Tower Hamlets, £143 over your budget.");
  assert.match(outText([{ why: "limit", who: 0, by: 1 }, { why: "budget", by: 143 }], people, cost), /A's trip.*A 2-bed/);
  assert.equal(outText([{ why: "budget", by: 20000 }], people, { home: "flat", figure: figure(FLAT, "B") }),
    "The typical flat sold for about £770,000, £20,000 over your budget. That rests on only 11 sales.");
  assert.equal(outText([{ why: "budget", by: 24 }], people, { home: "renttwo", figure: figure(RENT, "N4") }),
    "A 2-bed averages about £2,410 a month, £24 over your budget. That is a weighted average: 50% Hackney, the rest Haringey and Islington.");
  assert.match(outText([{ why: "central" }], people, cost), /left out/);
});

test("budgets are read as people type them", () => {
  assert.deepEqual(["£2,400", "2400 ", "2 400", "", "abc", "-5", "0", "9e99"].map(t => readBudget(t, 5e7)), [2400, 2400, 2400, 0, 0, 0, 0, 5e7]);
  assert.equal(shareText(2400, 2, true), "£1,200 each a month if you split it evenly.");
  assert.equal(shareText(2400, 2, false), "");
});

test("when nothing fits, the smallest way in is offered", () => {
  assert.match(nearestText({ mins: 5, cost: 120 }), /5 more minutes on the time limit, or £120 more on the budget/);
  assert.match(nearestText({ mins: null, cost: null }), /more than one/);
});

test("the list says whether cost counts", () => {
  assert.match(costNote("mix", { cost: 0 }, 0, RENT), /not part/);
  assert.match(costNote("total", { cost: 3 }, 0, RENT), /not part/);   // weights do nothing there
  assert.equal(costNote("total", {}, 2000, RENT), RENT.short);
  assert.equal(costNote("mix", { cost: 2 }, 0, RENT), RENT.short);
});

test("the page and the data agree on what thin means", () => {
  const py = readFileSync(new URL("../places.py", import.meta.url), "utf8");
  assert.match(py, new RegExp(`THIN_SALES = ${THIN_SALES}\\b`));
});

test("budgets with k, m or a monthly suffix count, instead of quietly meaning no limit", () => {
  assert.deepEqual(["2k", "£550k", "0.55m", "1.2M", "2,000 pcm", "£2000 a month", "1800pm"].map(t => readBudget(t, 5e7)),
    [2000, 550000, 550000, 1200000, 2000, 2000, 1800]);
  assert.deepEqual(["2,000 a week", "k", "2kk"].map(t => readBudget(t, 5e7)), [0, 0, 0]);   // unclear, so shown as no limit
});

test("places only just over budget are pointed out, since the budget is compared with an average", () => {
  const out = (...outs) => ({ outs });
  const gone = [out({ why: "budget", by: 9 }), out({ why: "budget", by: 100 }), out({ why: "budget", by: 101 }), out({ why: "limit", who: 0, by: 2 }, { why: "budget", by: 9 })];
  assert.deepEqual(gone.map(a => justOver(a, 2000)), [true, true, false, false]);
  assert.equal(justOver(gone[0], 0), false);
  assert.equal(justOverText(0), "");
  assert.equal(justOverText(1), "1 more is within 5% of your budget, first under \u201cdropped out\u201d.");
  assert.match(justOverText(7), /^7 more are within 5%/);
});

test("one minute is not one minutes", () => {
  assert.match(nearestText({ mins: 1, cost: null }), /1 more minute on/);
});

test("the notes shown with a cost say which way it misleads", () => {
  const { layers } = JSON.parse(readFileSync(new URL("../data/places.json", import.meta.url), "utf8"));
  const short = id => layers.find(l => l.id === id).short;
  assert.match(short("renttwo"), /may cost more/);
  assert.match(short("flat"), /every size.*leasehold.*service charges/i);
  assert.match(short("house"), /every size/);
});
