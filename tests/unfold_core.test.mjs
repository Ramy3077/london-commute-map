// Run with: node --test tests/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Sheet, blend, cover, describe, ink, miles, mins, passage, placeLabels, pull, search, stateWeights, verdict } from "../unfold/core.js";

const data = JSON.parse(readFileSync(new URL("../data/unfold-warp.json", import.meta.url)));
const sheet = new Sheet(data);
const sum = (w) => w.reduce((a, b) => a + b, 0);

test("the browser's spline agrees with the build", () => {
  for (const p of data.places) {
    if (p.n !== 1) continue; // one hexagon: the point is the district
    const { pos } = sheet.locate(p.x, p.y);
    p.drawn.forEach((d, k) => assert.ok(Math.abs(Math.hypot(pos[2 + 2 * k], pos[3 + 2 * k]) / sheet.K - d) < 0.1, p.id));
  }
});

test("each station sits at zero on its own map", () => {
  data.dests.forEach((d, k) => {
    const { pos, time } = sheet.locate(d.x, d.y);
    assert.ok(Math.hypot(pos[2 + 2 * k], pos[3 + 2 * k]) < 0.005);
    assert.ok(time[k] < 5);
  });
});

test("the first state is the ordinary map", () => {
  const a = sheet.locate(1, 2).pos, b = sheet.locate(4, 6).pos, w = stateWeights(0, 0);
  const [p, q] = [blend(a, w), blend(b, w)];
  assert.ok(Math.abs(Math.hypot(q[0] - p[0], q[1] - p[1]) - 5) < 1e-5);
});

test("weights always add up to one, and passages start and end where they should", () => {
  const all = [stateWeights(0, 0), ...[0, 1, 2, 3].map((k) => stateWeights(k, 1))];
  for (const a of all) for (const b of all) {
    for (let s = 0; s <= 1.02; s += 0.02) assert.ok(Math.abs(sum(passage(a, b, s)) - 1) < 1e-9);
    assert.deepEqual(passage(a, b, 0), a);
    assert.deepEqual(passage(a, b, 1), b);
  }
});

test("a change of station breathes out towards geography", () => {
  assert.ok(passage(stateWeights(1, 1), stateWeights(3, 1), 0.5)[0] > 0.25);
});

test("the pull is smooth, ends exactly, and overshoots by no more than two per cent", () => {
  let last = 0, top = 0;
  for (let t = 0; t <= 1; t += 1 / 240) {
    const v = pull(t);
    assert.ok(Math.abs(v - last) < 0.02);
    top = Math.max(top, v);
    last = v;
  }
  assert.equal(pull(1), 1);
  assert.ok(top > 1.01 && top <= 1.0201);
});

test("ink runs from red to green and thins with time", () => {
  assert.ok(ink(0)[0] > 200 && ink(75)[1] > ink(75)[0]);
  assert.ok(cover(5) > cover(30) && cover(30) > cover(60) && cover(30, 0) < cover(60));
});

test("labels never overlap and keep their order of importance", () => {
  const box = (x, y) => ({ x, y, w: 50, h: 12 });
  assert.deepEqual(placeLabels([box(0, 0), box(20, 5), box(80, 0), box(990, 0)], [0, 0, 1000, 1000]), [true, false, true, false]);
});

test("search finds names, postcodes and stations", () => {
  const index = [...data.places, ...data.stations];
  assert.equal(search(index, "n16")[0].name, "Stoke Newington");
  assert.equal(search(index, "peck")[0].name, "Peckham");
  assert.ok(search(index, "kings cross").length > 0);
  assert.deepEqual(search(index, "   "), []);
  assert.deepEqual(search(index, "zzz"), []);
});

test("words", () => {
  assert.equal(miles(1.609344), "1.0 mile");
  assert.equal(miles(9.9), "6.2 miles");
  assert.equal(mins(1.2), "1 minute");
});

test("names that touch do not both stay once the map is at rest", async () => {
  const { letter } = await import("../unfold/plate.js");
  const ctx = new Proxy({}, { get: (o, k) => k in o ? o[k] : k === "measureText" ? (t) => ({ width: t.length * 6 }) : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  const at = (text, x, rank) => ({ text, rank, alpha: 1, pos: [x, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
  const run = (moving) => {
    const labels = [at("Wimbledon", 0, 0), at("Balham", 53, 1)]; // boxes overlap by one pixel
    for (let i = 0; i < 60; i++) letter(ctx, { sheet: { K: 1 }, weights: [1, 0, 0, 0, 0], colour: [1, 0, 0, 0], fold: 0, to: ([x, y]) => [x, y], unit: 1, style: { type: 12 }, labels, station: [{ name: "Far", w: 1, pos: [500, 500, 0, 0, 0, 0, 0, 0, 0, 0] }], follow: [], bounds: [-900, -900, 900, 900], scale: 1, moving });
    return labels.map((l) => l.alpha);
  };
  assert.deepEqual(run(true), [1, 1]); // slack while moving, so names do not flicker
  assert.deepEqual(run(false), [1, 0]);
});

test("the reading panel never contradicts the published worst case", () => {
  data.dests.forEach((d, k) => {
    for (const p of data.places) {
      const { pos } = sheet.locate(p.x, p.y);
      const text = verdict(p.t[k], p.drawn[k], Math.hypot(pos[2 + 2 * k], pos[3 + 2 * k]) / sheet.K);
      const out = Number(/Drawn (\d+) minutes? too/.exec(text)?.[1] ?? 0);
      assert.ok(out <= Math.round(d.error.max), `${p.id} from ${d.id}: ${text}`);
    }
  });
  assert.equal(verdict(13, 13.4, 3.2), "Drawn within about a minute of that. Its middle, marked here, sits at 3 minutes.");
  assert.equal(verdict(20, 26, 26), "Drawn 6 minutes too far out.");
});

test("a find claims no more than its rule allows", () => {
  const P = new Map(data.places.map((p) => [p.id, p])), gap = (a, b, k) => Math.abs(P.get(a).t[k] - P.get(b).t[k]);
  const say = Object.fromEntries(data.surprises.map((f) => [f.kind, describe(f, f.places.map((id) => P.get(id)), data.dests[f.dest].name).d]));
  // Touching districts a little farther apart, or with one sample, differ by more ...
  assert.ok(gap("SW11", "SW1W", 3) > data.surprises[0].gap && gap("EC2A", "N1", 0) > data.surprises[0].gap);
  // ... so the superlative has to carry its limits.
  assert.match(say.neighbours, /this close.*at least two samples/);
  // Blackfriars, one sample, is slower going than the slowest find.
  const b = P.get("EC4Y"), d = data.dests[0];
  assert.ok((Math.hypot(b.cx - d.x, b.cy - d.y) / b.t[0]) * 60 < data.surprises[2].kmh);
  assert.match(say.slowest, /at least two samples.*mile and a quarter/);
});
