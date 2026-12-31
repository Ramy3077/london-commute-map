// Run with: node --test tests/*.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { OPENING, PAPERS, REACH, Sheet, blend, boast, cover, describe, duel, ink, miles, mins, motion, passage, place, placeLabels, planLabels, progress, pull, search, stateWeights, tally, turnsBack, verdict, waveFor, weightsAt } from "../unfold/core.js";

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
      const out = Number(/draws it (\d+) minutes? too/.exec(text)?.[1] ?? 0);
      assert.ok(out <= Math.round(d.error.max), `${p.id} from ${d.id}: ${text}`);
      if (Math.abs(p.drawn[k] - p.t[k]) >= 1.5) assert.ok(out > 0, text);
    }
  });
  assert.equal(verdict(13, 13.4, 3.2), "The map draws it true to about a minute. The dot is the district’s centre, at 3 minutes.");
  assert.equal(verdict(20, 26, 26), "The map draws it 6 minutes too far out.");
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

// ---------- the travelling wave ----------

const time = (k) => stateWeights(k, 1), flat = stateWeights(0, 0);
function journey(from, to, k, extra = {}) {
  const d = data.dests[k];
  return motion({ from, to, k, refs: sheet.locate(d.x, d.y).pos, rim: REACH * sheet.K, colour: [1, 0, 0, 0], clock: 0, ...waveFor(from, to, k), ...extra });
}
// Everything on a grid of N x N, once; then the smallest patch at any moment,
// as a share of its size on the ground. Below zero the sheet has folded.
const N = 180, [X0, Y0, X1, Y1] = data.rect, grid = [];
for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) grid.push(sheet.locate(X0 + ((X1 - X0) * i) / N, Y0 + ((Y1 - Y0) * j) / N).pos);
function smallest(m) {
  const P = grid.map((p) => place(m, p)), cell = ((X1 - X0) / N) * ((Y1 - Y0) / N);
  let least = Infinity;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = P[j * (N + 1) + i], b = P[j * (N + 1) + i + 1], c = P[(j + 1) * (N + 1) + i];
    least = Math.min(least, ((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])) / cell);
  }
  return least;
}
const clocks = Array.from({ length: 13 }, (_, i) => 0.08 + i * 0.075);

for (let k = 0; k < 4; k++) {
  test(`the wave never folds the sheet: ${data.dests[k].name}, out, back and from every other station`, () => {
    const ways = [journey(flat, time(k), k), journey(time(k), flat, k)];
    for (let a = 0; a < 4; a++) if (a !== k) ways.push(journey(time(a), time(k), k));
    for (const m of ways) for (const clock of clocks) {
      const s = smallest({ ...m, clock });
      assert.ok(s > 0.02, `${m.from} to ${m.to} at ${clock.toFixed(2)}: ${s.toFixed(3)}`);
    }
  });
}

test("a journey broken off and sent elsewhere does not fold either", () => {
  // The two worst cases found by scanning 1,600 random ones.
  for (const [a, b, kb, clock, c, kc] of [[time(0), time(3), 3, 0.58, flat, 0], [flat, time(2), 2, 0.89, flat, 0], [flat, time(1), 1, 0.45, time(3), 3]]) {
    const first = journey(a, b, kb, { clock });
    for (const even of [0.5, 1]) assert.ok(smallest({ ...first, even }) > 0);
    const second = journey(weightsAt(first, 0.5), c, kc);
    for (const t of clocks) assert.ok(smallest({ ...second, clock: t }) > 0, `${b} then ${c} at ${t}`);
  }
});

test("the wave starts at the station, ends everywhere, and leaves the map as published", () => {
  const m = journey(flat, time(2), 2);
  assert.ok(progress({ ...m, clock: 0.3 }, 0) > progress({ ...m, clock: 0.3 }, 0.5) + 0.2);
  for (const p of data.places) {
    const { pos } = sheet.locate(p.x, p.y);
    const [x, y] = place({ ...m, clock: 1 }, pos), home = sheet.locate(data.dests[2].x, data.dests[2].y).pos;
    assert.ok(Math.hypot(x - (pos[6] - home[6]), y - (pos[7] - home[7])) < 1e-6);
  }
});

test("a planned name is clear for as long as it shows, and never blinks", () => {
  const box = (x) => ({ x, y: 0, w: 40, h: 12 });
  // One name slides across another and off again; the lesser one gives way once.
  const boxes = Array.from({ length: 40 }, (_, j) => [box(100), box(j * 6)]);
  const [first, second] = planLabels(boxes, boxes.map(() => []), 7);
  assert.ok(first.every(Boolean));
  second.forEach((on, j) => { if (on) assert.ok(j * 6 + 40 <= 100 || j * 6 >= 140, String(j)); });
  assert.equal(second.reduce((n, on, j) => n + (j > 0 && on !== second[j - 1]), 0), 2);
  const brief = planLabels(Array.from({ length: 20 }, (_, j) => [j > 5 && j < 9 ? box(0) : null]), Array.from({ length: 20 }, () => []), 7);
  assert.ok(brief[0].every((on) => !on));
});

test("both papers keep their lettering readable", () => {
  const lum = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  for (const P of Object.values(PAPERS)) for (const under of [P.paper, P.sheet]) {
    const [a, b] = [lum(P.ink), lum(under)].sort((x, y) => y - x);
    assert.ok((a + 0.05) / (b + 0.05) > 7);
  }
});

test("the film's MP4 boxes add up and point at the first frame", async () => {
  const { mp4 } = await import("../unfold/clip.js");
  const samples = [{ data: new Uint8Array([9, 8, 7]), key: true }, { data: new Uint8Array([6, 5]), key: false }];
  const b = new Uint8Array(await mp4(samples, { width: 540, height: 676, fps: 30, codec: { type: "avc1", config: new Uint8Array(0), full: true } }).arrayBuffer());
  const v = new DataView(b.buffer), name = (i) => String.fromCharCode(...b.subarray(i + 4, i + 8)), top = [];
  for (let i = 0; i < b.length; i += v.getUint32(i)) top.push(name(i));
  assert.deepEqual(top, ["ftyp", "moov", "mdat"]);
  const stco = b.findIndex((_, i) => name(i) === "stco");
  assert.deepEqual([...b.subarray(v.getUint32(stco + 16))], [9, 8, 7, 6, 5]);
});

test("only a journey that set out from rest can be run backwards", () => {
  const out = { from: { dest: 0, fold: 1 }, to: { dest: 1, fold: 1 }, whole: true, closing: false };
  assert.ok(turnsBack(out, { dest: 0, fold: 1 }));
  // King's Cross to Canary Wharf, launched while still arriving at King's Cross:
  // it began as a blend, so running it back would end on a jump.
  assert.ok(!turnsBack({ ...out, from: { dest: 1, fold: 1 }, to: { dest: 2, fold: 1 }, whole: false }, { dest: 1, fold: 1 }));
  assert.ok(!turnsBack({ ...out, closing: true }, { dest: 0, fold: 1 }));
  assert.ok(!turnsBack(null, { dest: 0, fold: 1 }));
});

test("a film moves on to the next codec when an encoder reorders its frames", async () => {
  // Firefox does this for H.264 High and Main, but not for Baseline.
  const { film } = await import("../unfold/clip.js");
  const used = [], keep = [globalThis.VideoEncoder, globalThis.VideoFrame];
  globalThis.VideoFrame = class { constructor(_, o) { Object.assign(this, o); } close() {} };
  globalThis.VideoEncoder = class {
    static async isConfigSupported() { return { supported: true }; }
    constructor(o) { this.o = o; this.held = []; this.state = "unconfigured"; this.encodeQueueSize = 0; }
    configure(c) { this.codec = c.codec; this.state = "configured"; used.push(c.codec); }
    encode(f, { keyFrame }) {
      this.held.push([f.timestamp, keyFrame]);
      if (this.held.length < 3) return;
      const [a, b, c] = this.held.splice(0);
      for (const [timestamp, key] of this.codec.startsWith("avc1.42") ? [a, b, c] : [a, c, b]) {
        this.o.output({ timestamp, type: key ? "key" : "delta", byteLength: 1, copyTo: (d) => { d[0] = 7; } }, { decoderConfig: { description: new Uint8Array([1]) } });
      }
    }
    async flush() {}
    close() { this.state = "closed"; }
  };
  try {
    const blob = await film({ canvas: { width: 64, height: 64 }, frames: 9, fps: 30, draw() {}, tell() {} });
    assert.equal(blob.type, "video/mp4");
    assert.deepEqual(used, ["avc1.640028", "avc1.4d0028", "avc1.42e028"]);
  } finally { [globalThis.VideoEncoder, globalThis.VideoFrame] = keep; }
});

test("a film far over its bitrate is refused, not offered", async () => {
  // WebKitGTK ignores the bitrate: 111 MB for ten seconds, which it cannot play.
  const { film } = await import("../unfold/clip.js");
  const keep = [globalThis.VideoEncoder, globalThis.VideoFrame];
  globalThis.VideoFrame = class { constructor(_, o) { Object.assign(this, o); } close() {} };
  globalThis.VideoEncoder = class {
    static async isConfigSupported() { return { supported: true }; }
    constructor(o) { this.o = o; this.state = "unconfigured"; this.encodeQueueSize = 0; }
    configure() { this.state = "configured"; }
    encode(f) { this.o.output({ timestamp: f.timestamp, type: "key", byteLength: 400000, copyTo() {} }, { decoderConfig: { description: new Uint8Array([1]) } }); }
    async flush() {}
    close() { this.state = "closed"; }
  };
  try {
    await assert.rejects(film({ canvas: { width: 64, height: 64 }, frames: 30, fps: 30, draw() {}, tell() {} }), /no recorder/);
  } finally { [globalThis.VideoEncoder, globalThis.VideoFrame] = keep; }
});

test("a full postcode finds its district, or its sector where that is listed", () => {
  const code = (q) => search(data.places, q).map((p) => p.code);
  assert.deepEqual(code("SE15 4AB"), ["SE15"]);
  assert.deepEqual(code("se154ab"), ["SE15"]);
  assert.deepEqual(code("SW9 8"), ["SW9"]);
  assert.ok(data.places.some((p) => p.code === "N8 7"));
  assert.deepEqual(code("N8 7QT"), ["N8 7"]);
  assert.deepEqual(code("CR0 1AA"), []);
});

test("everything said about a looked-up place is true in the original data", () => {
  let told = 0;
  data.dests.forEach((home, k) => {
    const source = JSON.parse(readFileSync(new URL(`../data/${home.id}.json`, import.meta.url))).districts;
    const km = (p) => Math.hypot(p.cx - home.x, p.cy - home.y), t = (p) => source[p.id][0];
    for (const p of data.places) {
      const d = duel(p, data.places, { km, t: (q) => q.t[k], drawn: (q) => q.drawn[k] });
      const others = data.places.filter((q) => q !== p && q.n >= 2);
      assert.equal(d.mine, t(p));
      assert.equal(d.quicker, others.filter((q) => km(q) > km(p) && t(p) - t(q) >= 3).length);
      assert.equal(d.slower, others.filter((q) => km(q) < km(p) && t(q) - t(p) >= 3).length);
      if (!d.other) { assert.match(boast(p, d, "X"), /the journey takes \d+ minutes/); continue; }
      told++;
      const [far, near] = d.beaten ? [d.other, p] : [p, d.other];
      assert.ok(km(far) > km(near) * 1.1 && t(near) - t(far) === d.gap && d.gap >= 3);
      assert.notEqual(far.name, near.name);
      assert.ok(far.drawn[k] < near.drawn[k]);
      assert.ok(boast(p, d, "X").startsWith(`${far.name} is `) && boast(p, d, "X").endsWith(`gets to X ${d.gap} minutes sooner.`));
      assert.match(tally(p, d), /\d+ (closer )?district/);
    }
  });
  assert.ok(told > 400, `only ${told} of ${data.places.length * 4} have a rival`);
});

test("a postcode never answers for a different district", () => {
  const code = (q) => search(data.places, q).map((p) => p.code);
  assert.deepEqual(code("SE2 9AB"), []); // Abbey Wood is off the sheet; SE21 is Dulwich
  assert.deepEqual(code("SE1 9"), ["SE1"]);
  assert.deepEqual(code("E1 7"), ["E1"]);
  assert.deepEqual(code("EC2M 7PY"), []);
  assert.deepEqual(code("E4 1AB"), ["E4 9"]);
});

test("the opening's pair is nearly twice as far and sooner, from more than a couple of samples", () => {
  const k = OPENING.dest, home = data.dests[k], [far, near] = OPENING.places.map((id) => data.places.find((p) => p.id === id));
  const source = JSON.parse(readFileSync(new URL(`../data/${home.id}.json`, import.meta.url))).districts;
  const km = (p) => Math.hypot(p.cx - home.x, p.cy - home.y), ratio = km(far) / km(near);
  assert.ok(ratio > 1.8 && ratio < 1.95, `${ratio}`);
  assert.equal(source[near.id][0] - source[far.id][0], 7);
  assert.ok(far.n >= 5 && near.n >= 5 && far.drawn[k] < near.drawn[k] - 5);
});

test("the page owns up to the night buses in the data", () => {
  let n = 0;
  for (const d of data.dests) for (const r of Object.values(JSON.parse(readFileSync(new URL(`../data/${d.id}.json`, import.meta.url))).districts)) n += r[3].some((v) => /^Bus N\d/.test(v));
  assert.match(readFileSync(new URL("../unfold.html", import.meta.url), "utf8"), new RegExp(`in ${n} of the ${data.places.length * 4} district times`));
});
