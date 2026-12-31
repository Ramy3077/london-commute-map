import { OPENING, PAPERS, REACH, Sheet, boast, describe, duel, miles, mins, motion, place, progress, reached, search, stateWeights, tally, turnsBack, verdict, waveFor, weightsAt } from "./core.js";
import { buildScene, frames } from "./scene.js";
import { createRenderer } from "./gl.js";
import { drawPlate, face, forgetWidths, letter, rehearse, strikeAll } from "./plate.js";
import { clipFrames, sharing } from "./print.js";

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const [data, geo] = await Promise.all(["warp", "geo"].map(async (n) => {
  const inline = $(`data-${n}`); // the one-file build carries its data with it
  if (inline) return JSON.parse(inline.textContent);
  const r = await fetch(`data/unfold-${n}.json`);
  if (!r.ok) throw new Error(`data/unfold-${n}.json: ${r.status}`);
  return r.json();
})).catch((e) => {
  $("lede").textContent = "The map data did not load. Check your connection and reload the page.";
  throw e;
});
await document.fonts.load(face(16, 700)).catch(() => {});

const sheet = new Sheet(data);
const scene = buildScene(sheet, geo);
const frame = frames(scene);
const DUR = { fold: 4200, travel: 3000, recolour: 1500 };

// ---------- things that can be followed ----------

const at = (x, y) => sheet.locate(x, y);
const things = [
  ...data.places.map((p) => ({ ...p, kind: "district", ...pick(at(p.x, p.y)) })),
  ...data.stations.map((s) => ({ ...s, id: `@${s.name}`, kind: "station", ...pick(at(s.x, s.y)) })),
];
function pick({ pos, time }) { return { pos, est: time }; }
const districts = things.filter((t) => t.kind === "district");
const byId = new Map(things.map((t) => [t.id, t]));
const labels = data.labels.map(([text, x, y], rank) => ({ text, rank, alpha: 0, pos: at(x, y).pos }));
const homes = data.dests.map((d) => ({ name: d.name.replace(" St Pancras", ""), pos: at(d.x, d.y).pos }));

// Inside somebody else's frame a page may not start a download or open the
// share sheet, and its address is not the one in the address bar.
const framed = window.self !== window.top;
const asOf = new Date(`${data.built_from.toSorted()[0].slice(0, 10)}T12:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
document.querySelectorAll(".as-of").forEach((e) => { e.textContent = asOf; });

const minuteish = (v) => (v >= 0.95 && v < 1.05 ? "a minute" : `${v} minutes`);
const timeOf = (p, k) => (p.kind === "district" ? p.t[k] : p.est[k]);
const drawnAt = (p, k) => Math.hypot(p.pos[2 + 2 * k], p.pos[3 + 2 * k]) / sheet.K;
const away = (p, k) => Math.hypot((p.cx ?? p.x) - data.dests[k].x, (p.cy ?? p.y) - data.dests[k].y);

// ---------- state ----------

const h = new URLSearchParams(location.hash.slice(1));
const rest = (dest, fold) => {
  const colour = [0, 1, 2, 3].map((i) => +(i === dest));
  return motion({ k: dest, refs: homes[dest].pos, rim: REACH * sheet.K, from: stateWeights(dest, fold), colour, foldFrom: fold, foldTo: fold });
};
const S = {
  dest: 0,
  fold: 0,
  weights: stateWeights(0, 0),
  motion: rest(0, 0),
  follow: [],
  mine: null,    // the place somebody asked about; it is followed with its rival
  grow: {},      // how far a followed place's line has been drawn, 1 if absent
  say: null,     // words that stand in for the usual ones while something plays
  demo: [],      // places the opening points at; they are not "followed"
  anim: null,
  tour: 0,
  inked: 2,      // how far from the station the map has been printed; 2 is all of it
  paper: ["day", "night"].includes(h.get("paper")) ? h.get("paper") : matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day",
};

const canvas = $("ink"), over = $("lettering"), octx = over.getContext("2d");
let draw = null;
try { draw = createRenderer(canvas, scene); } catch (e) { console.warn("WebGL unavailable, using canvas", e); }
const flat = draw ? null : canvas.getContext("2d");
let view = null, queued = false;

const styleFor = (pxPerKm) => {
  const z = Math.min(1, Math.max(0, (pxPerKm - 16) / 24));
  return { edge: 0.9 + 0.5 * z, borough: 0.6 + 0.3 * z, ring: 1.5 + 1.3 * z, rail: 0.68 + 0.52 * z, station: 1.5 + z };
};

// A window onto the sheet: `area` is where it must fit, in css pixels.
function windowOn(width, height, dpr, area, extra) {
  const scales = frame.map((f) => Math.min((area[2] - area[0]) / f.w, (area[3] - area[1]) / f.h));
  return { width, height, dpr, area, scales, type: 11.5 + Math.min(2, Math.max(0, (Math.min(...scales) - 16) / 12)), offset: [(area[0] + area[2] - width) / 2, (area[1] + area[3] - height) / 2], ...extra };
}

function layout() {
  const el = $("map"), width = el.clientWidth, height = el.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, width < 900 ? 2.5 : 2);
  over.width = Math.round(width * dpr);
  over.height = Math.round(height * dpr);
  const wide = innerWidth > 900;
  const left = wide ? 360 : 0, pad = wide ? 34 : 13;
  view = windowOn(width, height, dpr, [left + pad, pad - 4, width - pad, height - pad - 6], { air: wide ? 3 : 5 });
  if (S.anim?.goals) S.anim.goals = plan(S.anim.motion);
  warm();
  invalidate();
}

// Names are struck before they are needed, so the first move does not stutter.
const idle = globalThis.requestIdleCallback ?? ((f) => setTimeout(f, 60));
let warming = 0;
function warm() {
  const mine = ++warming;
  idle(() => {
    if (mine !== warming) return;
    const f = shot(rest(S.dest, 0), view, { sprites: view.dpr });
    strikeAll(octx, f, [...labels, ...homes.map((p) => ({ ...p, text: p.name, big: true }))]);
  });
}

// Everything a picture of the sheet needs, for one motion seen through one
// window. The screen, the rehearsal, the poster and the film all come through here.
function shot(m, v, more = {}) {
  const who = more.who ?? v.who ?? S;
  const weights = weightsAt(m, 0.5), t = m.clock, flying = t > 0 && t < 1;
  const done = Math.min(Math.max(progress(m, 0.5), 0), 1), colour = m.colour.map((c, i) => c + (m.colourTo[i] - c) * done);
  const lift = flying ? Math.sin(Math.PI * t) ** 2 * (m.quiet ? 0.3 : 1) : 0;
  const centre = [0, 0];
  let scale = 0;
  weights.forEach((w, i) => {
    centre[0] += w * (frame[i].x - m.refs[2 * i]);
    centre[1] += w * (frame[i].y - m.refs[2 * i + 1]);
    scale += w * v.scales[i];
  });
  // It breathes in before it goes.
  if (flying && t < 0.24) scale *= 1 - (m.quiet ? 0 : 0.02) * Math.sin((Math.PI * t) / 0.24) ** 2;
  const at = (pos, i = 0) => place(m, pos, i), fold = m.foldFrom + (m.foldTo - m.foldFrom) * done;
  const cx = v.width / 2 + v.offset[0], cy = v.height / 2 + v.offset[1];
  const to = ([x, y]) => [cx + (x - centre[0]) * scale, cy - (y - centre[1]) * scale];
  // Minute numerals belong to a time map; each shows once its own ring has arrived.
  const numerals = data.dests.flatMap((_, k) => {
    if (m.from[k + 1] < 0.01 && m.to[k + 1] < 0.01) return [];
    const b = bearing(k, who), first = k === m.k ? 0.72 : 0.9;
    return b.on.map((n) => ({ m: n, angle: b.angle, origin: at(homes[k].pos), alpha: Math.min(Math.max((weightsAt(m, n / REACH)[k + 1] - first) / (0.98 - first), 0), 1) })).filter((n) => n.alpha > 0.01);
  });
  return {
    ...v, motion: m, weights, colour, fold, done, lift, centre, scale, at, to, numerals, sheet, labels, unit: 1, bounds: v.bounds ?? v.area,
    crest: { at: (1.7 * t - 0.25) / 0.7, high: flying ? (m.quiet ? 0.5 : 1) : 0 },
    style: { ...styleFor(scale), type: v.type }, theme: PAPERS[who.paper], inked: 2,
    station: homes.map((p, i) => ({ ...p, w: colour[i] })),
    follow: [...who.follow.map((id) => ({ ...byId.get(id), grow: who.grow?.[id] ?? 1 })), ...who.demo.map((d) => ({ ...byId.get(d.id), grow: d.grow, loud: true }))]
      .map((p) => ({ ...p, caption: progress(m, reached(m, p.pos)) * (m.foldTo - m.foldFrom) + m.foldFrom > 0.5 ? mins(timeOf(p, m.k)) : miles(away(p, m.k)) })),
    ...more,
  };
}

const STEPS = 41;
const plan = (m) => rehearse(octx, (j) => shot({ ...m, clock: j / (STEPS - 1) }, view, { hidden: S.demo.length ? quietly : null }), STEPS);
// A name starts to leave a little before it would be in the way.
const goalAt = (goals, t) => {
  const j = Math.min(Math.round(t * (STEPS - 1)), STEPS - 1);
  return goals.map((g) => g[j] && g[Math.min(j + 1, STEPS - 1)] && g[Math.min(j + 2, STEPS - 1)]);
};

// If a device cannot keep up, the moving map is printed coarser and sharpens
// again the moment it comes to rest. The lettering never drops.
const pace = { last: 0, slow: 0, coarse: 1 };
function resolution(now) {
  if (S.anim) {
    if (pace.last) pace.slow = pace.slow * 0.8 + (now - pace.last) * 0.2;
    pace.last = now;
    if (pace.slow > 22 && pace.coarse > 0.5) { pace.coarse *= 0.75; pace.slow = 14; }
  } else {
    pace.last = 0;
    pace.slow = 0;
  }
  const dpr = draw ? Math.max(1, view.dpr * (S.anim ? pace.coarse : 1)) : view.dpr;
  const w = Math.round(view.width * dpr), h = Math.round(view.height * dpr);
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return dpr;
}

// The minute numerals run along whichever bearing keeps most of them on the
// sheet and clear of the places being followed; due north when in doubt.
const edgePos = scene.edge.pos, edgeN = scene.edge.count;
function onSheet(k, x, y) {
  let inside = false;
  for (let i = 0, j = edgeN - 1; i < edgeN; j = i++) {
    const ax = edgePos[i * 10 + 2 + 2 * k], ay = edgePos[i * 10 + 3 + 2 * k];
    const bx = edgePos[j * 10 + 2 + 2 * k], by = edgePos[j * 10 + 3 + 2 * k];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}
const bearings = new Map();
function bearing(k, who) {
  const ids = [...who.follow, ...who.demo.map((d) => d.id)], key = `${k}/${ids}`;
  if (bearings.has(key)) return bearings.get(key);
  const busy = ids.map((id) => Math.atan2(byId.get(id).pos[2 + 2 * k], byId.get(id).pos[3 + 2 * k]));
  let best = -Infinity, angle = 0;
  for (let i = 0; i < 36; i++) {
    const a = ((i % 2 ? -1 : 1) * Math.ceil(i / 2) * Math.PI) / 18;
    let score = -Math.abs(a) * 0.9;
    for (const m of [10, 20, 30, 40, 50]) if (onSheet(k, Math.sin(a) * (m + 2) * sheet.K, Math.cos(a) * (m + 2) * sheet.K)) score += 1;
    for (const b of busy) if (Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.6) score -= 4;
    if (Math.abs(Math.abs(a) - Math.PI / 2) < 0.45) score -= 2; // the station's own name is there
    if (score > best) { best = score; angle = a; }
  }
  const b = { angle, on: [10, 20, 30, 40, 50, 60, 70].filter((m) => onSheet(k, Math.sin(angle) * m * sheet.K, Math.cos(angle) * m * sheet.K)) };
  bearings.set(key, b);
  return b;
}

function invalidate() {
  if (!queued) {
    queued = true;
    requestAnimationFrame(tick);
  }
}

// While the opening points at two places, the small names keep out of the way.
const quietly = (l) => l.rank >= 12;
const glide = new Map();
let last = 0, busy = false, first = true, scrub = 0;
function tick(now) {
  queued = false;
  const dt = busy ? Math.min(Math.max(now - last, 1), 50) : 16;
  last = now;
  const a = S.anim;
  if (a) {
    a.last ??= now;
    const gone = Math.min(now - a.last, 100);
    a.last = now;
    if (a.closing) {
      a.motion.even = Math.min(a.motion.even + gone / 220, 1);
      if (a.motion.even === 1) launch(a);
    } else {
      a.motion.clock = Math.min(Math.max(a.motion.clock + (a.dir * gone) / a.ms, 0), 1);
    }
    S.motion = a.motion;
    if (!a.closing && a.motion.clock === (a.dir > 0 ? 1 : 0)) {
      S.anim = null;
      S.motion = rest(a.to.dest, a.to.fold);
    }
  }
  const f = shot(S.motion, view, { dpr: resolution(now), inked: S.inked, sprites: view.dpr, glide, dt });
  S.weights = f.weights;
  S.colour = f.colour;
  S.fold = S.anim ? f.fold : S.motion.foldTo;
  if (a) reflect();
  if (draw) draw(f);
  else {
    flat.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    flat.clearRect(0, 0, view.width, view.height);
    drawPlate(flat, { ...f, scene });
  }
  octx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  octx.clearRect(0, 0, view.width, view.height);
  busy = letter(octx, {
    ...f, moving: !!S.anim || now < scrub, settle: calm.matches || first,
    goal: S.anim?.goals && !S.anim.closing ? goalAt(S.anim.goals, S.motion.clock) : null,
    hidden: S.inked < 1.5 ? (l) => S.inked < reached(S.motion, l.pos) + 0.25 : S.demo.length ? quietly : null,
  });
  first = false;
  if (S.anim || busy || now < scrub) { busy = true; invalidate(); }
  if (a && !S.anim) a.done?.();
  if (!S.anim) hang();
}

// Set a new motion going from wherever the sheet is now.
function launch(a) {
  const from = weightsAt(S.motion, 0.5), target = rest(a.to.dest, a.to.fold), wave = waveFor(from, target.from, a.to.dest);
  a.motion = motion({ ...target, ...wave, clock: 0, from, to: target.from, colour: S.colour, colourTo: target.colour, foldFrom: S.fold, foldTo: a.to.fold, quiet: wave.lag === 1 });
  a.ms ??= wave.lag === 1 ? DUR.recolour : wave.lag === 0.2 ? DUR.travel : DUR.fold;
  a.closing = false;
  a.goals = plan(a.motion);
}

function go({ dest = S.anim?.to.dest ?? S.dest, fold = S.anim?.to.fold ?? S.fold, ms, done } = {}) {
  const was = S.anim, to = { dest, fold };
  if (S.mine && dest !== S.dest) S.follow = pairOf(S.mine, dest);
  S.dest = dest;
  if (calm.matches || ms === 0) {
    S.anim = null;
    S.motion = rest(dest, fold);
    S.fold = fold;
    S.weights = S.motion.from;
    S.colour = S.motion.colour;
    reflect();
    done?.();
  } else if (turnsBack(was, to)) {
    // A change of mind: the cloth goes back the way it came.
    S.anim = { ...was, from: was.to, to, dir: -was.dir, done };
  } else {
    S.anim = { from: { dest: S.motion.k, fold: S.fold }, to, ms, done, dir: 1, closing: !!was, whole: !was, motion: { ...S.motion } };
    if (!was) launch(S.anim);
  }
  words();
  invalidate();
}

// ---------- words that follow the map ----------

const unit = $("unit"), title = document.querySelector("h1");
let lastStretch = -1;
function reflect() {
  const v = Math.min(Math.max(S.fold, 0), 1);
  if (Math.abs(v - lastStretch) > 0.004 || v === 0 || v === 1) {
    title.style.setProperty("--fold", v.toFixed(3));
    lastStretch = v;
  }
  const word = v > 0.5 ? "minutes" : "miles";
  if (unit.textContent !== word) unit.textContent = word;
  if (document.activeElement !== $("fold") || S.anim) $("fold").value = Math.round(v * 100);
}

const short = (k) => data.dests[k].name.replace(" St Pancras", "");
function words() {
  const target = S.anim?.to.fold ?? S.fold, k = S.dest, name = short(k);
  $("lede").textContent = S.say ?? (target > 0.5
    ? `Distance is now time. Each place sits as far from ${name} as the journey in takes, door to station, by TfL’s journey planner.`
    : `The map you know. Red ground is a short journey from ${name}, green a long one, whatever the distance.`);
  $("go").textContent = target > 0.5 ? "Put it back in miles" : "Redraw it in minutes";
  $("go").setAttribute("aria-pressed", target > 0.5);
  document.querySelector(`#dests input[value="${k}"]`).checked = true;
  $("map").setAttribute("aria-label", target > 0.5
    ? `Map of London in which distance from ${name} is journey time`
    : `Ordinary map of London, coloured by journey time from ${name}`);
  const e = data.dests[k].error, worst = byId.get(e.worst);
  $("error").textContent = `Measured from ${name}, half of all districts are drawn within ${minuteish(e.median)} of their TfL journey time, and nine in ten within ${e.p90}. The worst, ${worst.name} (${worst.code}), is ${Math.round(e.max)} minutes out.`;
  reading();
  table();
  const h = new URLSearchParams({ from: data.dests[k].id });
  if (target > 0.5) h.set("in", "minutes");
  if (S.mine) h.set("me", S.mine);
  else if (S.follow.length) h.set("follow", S.follow.join("~"));
  if (S.paper === "night") h.set("paper", "night");
  if (!S.quiet && !framed) try { history.replaceState(null, "", `#${h}`); } catch { /* no address to keep */ }
}

function reading() {
  const el = $("reading"), k = S.dest;
  $("after").hidden = !S.mine || !!S.say;
  if (S.mine) {
    const p = byId.get(S.mine), d = duelOf(p, k), b = document.createElement("b"), s = document.createElement("span");
    b.textContent = S.say ? p.name : `${p.name}, ${p.kind === "station" ? "about " : ""}${mins(d.mine)}`;
    s.textContent = S.say ?? `${boast(p, d, short(k))}`;
    el.replaceChildren(b, s);
    const spot = drawnAt(p, k);
    $("detail").textContent = [d.other && `${miles(d.km)} on the ground.`, p.kind === "station" && "Time read from the surface around it.", tally(p, d), verdict(timeOf(p, k), p.drawn?.[k] ?? spot, spot)].filter(Boolean).join(" ");
    $("plate").classList.add("following");
    return;
  }
  el.replaceChildren();
  $("plate").classList.toggle("following", S.follow.length > 0);
  if (!S.follow.length) return;
  for (const id of S.follow) {
    const p = byId.get(id), b = document.createElement("b"), s = document.createElement("span");
    b.textContent = p.code ? `${p.name}, ${p.code}` : p.name;
    const t = timeOf(p, k), spot = drawnAt(p, k);
    const how = p.kind === "district" ? "" : ", read from the surface around it";
    const err = verdict(t, p.drawn?.[k] ?? spot, spot);
    s.textContent = `${miles(away(p, k))} from ${short(k)}, ${mins(t)} door to station${how}. ${err}`;
    s.style.cssText = "display:block;margin-bottom:10px";
    el.append(b, s);
  }
  const x = document.createElement("button");
  x.type = "button";
  x.textContent = "Let go";
  x.onclick = () => { follow([]); $("map").focus({ preventScroll: true }); };
  el.append(x);
}

const duelOf = (p, k) => duel(p, districts, { km: (q) => away(q, k), t: (q) => timeOf(q, k), drawn: (q) => q.drawn?.[k] ?? drawnAt(q, k) });
const pairOf = (id, k) => [id, duelOf(byId.get(id), k).other?.id].filter(Boolean);
const ask = (id) => follow(pairOf(id, S.dest), id);

function follow(ids, mine = null) {
  S.follow = ids;
  S.mine = mine;
  if (S.anim?.goals && !S.anim.closing) S.anim.goals = plan(S.anim.motion);
  words();
  invalidate();
}

function table() {
  const k = S.dest;
  $("table-s").textContent = `All ${data.places.length} districts and their journey times from ${short(k)}`;
  if (!document.querySelector(".table details").open) return;
  $("rows").replaceChildren(...[...data.places].sort((a, b) => a.t[k] - b.t[k]).map((p) => {
    const tr = document.createElement("tr"), name = document.createElement("td"), b = document.createElement("button");
    b.type = "button";
    b.textContent = `${p.name}, ${p.code}`;
    b.onclick = () => yours(byId.get(p.id));
    name.append(b);
    const cells = [`${miles(away(byId.get(p.id), k))}`, `${p.t[k]} min`, `${Math.round(p.drawn[k])} min`].map((t) => {
      const td = document.createElement("td");
      td.textContent = t;
      return td;
    });
    tr.append(name, ...cells);
    return tr;
  }));
}
document.querySelector(".table details").addEventListener("toggle", table);

// ---------- controls ----------

const stopTour = () => {
  S.tour++;
  S.grow = {};
  if (S.say) { S.say = null; words(); }
  endOpening();
};
$("let-go").onclick = () => { stopTour(); follow([]); $("map").focus({ preventScroll: true }); };
$("go").onclick = () => { stopTour(); go({ fold: (S.anim?.to.fold ?? S.fold) > 0.5 ? 0 : 1 }); };
$("controls").onsubmit = (e) => e.preventDefault();
$("fold").oninput = (e) => {
  stopTour();
  S.anim = null;
  S.fold = e.target.value / 100;
  S.motion = rest(S.dest, S.fold);
  scrub = performance.now() + 250;
  reflect();
  invalidate();
};
$("fold").onchange = words;

data.dests.forEach((d, i) => {
  const l = document.createElement("label"), r = document.createElement("input"), s = document.createElement("span");
  Object.assign(r, { type: "radio", name: "dest", value: i, checked: i === 0 });
  r.onchange = () => { stopTour(); go({ dest: i }); };
  s.textContent = short(i);
  l.append(r, s);
  $("dests").append(l);
});

function show() {
  $("plate").scrollIntoView({ behavior: calm.matches ? "auto" : "smooth", block: "start" });
}

// Search: a plain combobox.
const q = $("q"), hits = $("hits");
let found = [], active = -1;
function list() {
  found = search(things, q.value);
  active = found.length ? 0 : -1;
  hits.replaceChildren(...found.map((p, i) => {
    const li = document.createElement("li"), n = document.createElement("span"), c = document.createElement("small");
    li.id = `hit-${i}`;
    li.role = "option";
    n.textContent = p.name;
    c.textContent = p.code ?? "station";
    li.append(n, c);
    li.onpointerdown = (e) => { e.preventDefault(); choose(p); };
    return li;
  }));
  if (!found.length && q.value.trim()) {
    const li = document.createElement("li");
    li.textContent = "Nothing measured under that name. The sheet runs from Hendon to Eltham; try a station nearby";
    hits.append(li);
  }
  hits.hidden = !q.value.trim();
  mark();
}
function mark() {
  q.setAttribute("aria-expanded", !hits.hidden);
  [...hits.children].forEach((li, i) => li.setAttribute("aria-selected", i === active));
  if (active >= 0 && !hits.hidden) q.setAttribute("aria-activedescendant", `hit-${active}`);
  else q.removeAttribute("aria-activedescendant");
}
function choose(p) {
  stopTour();
  q.value = "";
  hits.hidden = true;
  mark();
  if (innerWidth <= 900) q.blur();
  yours(p);
}

// Somebody's own place, told the way the opening tells it: where it is, then
// who beats it once the sheet is pulled.
async function yours(p) {
  stopTour();
  const run = S.tour, k = S.dest, d = duelOf(p, k), over = () => S.tour !== run;
  show();
  if (calm.matches) { ask(p.id); go({ fold: 1 }); return; }
  follow([]);
  if (S.fold > 0.01 || S.anim) await arrive({ fold: 0, ms: 1100 });
  if (over()) return;
  S.grow = Object.fromEntries(pairOf(p.id, k).map((id) => [id, 0]));
  const near = d.other && (d.beaten ? p : d.other), far = d.other && (d.beaten ? d.other : p);
  S.say = d.other ? `On the ground ${near.name} is closer: ${miles(away(near, k))} from ${short(k)}, against ${miles(away(far, k))} from ${far.name}. Now in minutes…` : `${miles(d.km)} from ${short(k)} on the ground. Now in minutes…`;
  ask(p.id);
  await ease(1000, (t) => {
    if (over()) return false;
    S.follow.forEach((id, i) => { S.grow[id] = smooth(Math.min(Math.max(t * 1.35 - i * 0.35, 0), 1)); });
  });
  await wait(1500);
  if (over()) return;
  S.grow = {};
  await arrive({ fold: 1 });
  if (over()) return;
  S.say = null;
  words();
}
const smooth = (t) => t * t * (3 - 2 * t);
q.oninput = list;
q.onblur = () => { hits.hidden = true; mark(); };
q.onkeydown = (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (found.length) active = (active + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length;
    mark();
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (found[active] && !hits.hidden) choose(found[active]);
  } else if (e.key === "Escape") {
    hits.hidden = true;
    mark();
  }
};

// Tapping and stepping about on the map.
const projector = () => {
  const f = shot(S.motion, view);
  return (q) => f.to(f.at(q.pos));
};
$("map").onclick = (e) => {
  const r = $("map").getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bd = 46;
  const screenOf = projector();
  for (const p of things) {
    const [x, y] = screenOf(p), d = Math.hypot(x - mx, y - my) + (p.kind === "station" ? 0 : 5);
    if (d < bd) { bd = d; best = p; }
  }
  stopTour();
  if (best) ask(best.id);
  else follow([]);
};
$("map").onkeydown = (e) => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (dir) {
    e.preventDefault();
    stopTour();
    const screenOf = projector(), here = S.follow.length ? byId.get(S.follow[0]) : null;
    const [hx, hy] = here ? screenOf(here) : screenOf(homes[S.dest]);
    let best = null, bd = Infinity;
    for (const p of things) {
      if (p === here || p.kind !== "district") continue;
      const [x, y] = screenOf(p), along = (x - hx) * dir[0] + (y - hy) * dir[1];
      const across = Math.abs((x - hx) * dir[1]) + Math.abs((y - hy) * dir[0]);
      if (along > 3 && across < along * 1.5 && along + 2 * across < bd) { bd = along + 2 * across; best = p; }
    }
    if (best) ask(best.id);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    $("go").click();
  } else if (e.key === "Escape") { stopTour(); follow([]); }
};

// ---------- the four finds ----------

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Resolves when the sheet lands, however slowly this device draws; never if the
// journey is broken off.
const arrive = (o) => new Promise((done) => go({ ...o, done }));
async function play(f) {
  stopTour();
  const run = S.tour;
  show();
  follow([]);
  go({ dest: f.dest, fold: 0, ms: S.fold < 0.05 && S.dest === f.dest ? 1 : 900 });
  await wait(calm.matches ? 0 : 1100);
  if (S.tour !== run) return;
  follow(f.places);
  await wait(calm.matches ? 0 : 900);
  if (S.tour !== run) return;
  let landed = arrive({ fold: 1 });
  if (f.kind !== "even" || calm.matches) return;
  for (const k of [1, 2, 3]) {
    await landed;
    await wait(900);
    if (S.tour !== run) return;
    landed = arrive({ dest: k, fold: 1 });
  }
}

data.surprises.forEach((f) => {
  const { n, u, t, d } = describe(f, f.places.map((id) => byId.get(id)), short(f.dest));
  const li = document.createElement("li"), b = document.createElement("button");
  b.type = "button";
  const part = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls, textContent: text });
  const num = part("span", "n", n);
  if (u) num.append(Object.assign(document.createElement("small"), { textContent: u }));
  const body = part("span", "d", `${d} `);
  body.append(Object.assign(document.createElement("u"), { textContent: "Watch it happen" }));
  b.append(num, part("span", "t", t), body);
  b.onclick = () => play(f);
  li.append(b);
  $("finds").append(li);
});

// ---------- paper ----------

function setPaper(name) {
  S.paper = name;
  document.documentElement.dataset.paper = name;
  document.querySelector('meta[name="theme-color"]').content = PAPERS[name].paper;
  document.querySelector(`#papers input[value="${name}"]`).checked = true;
  words();
  warm();
  invalidate();
}
$("papers").onchange = (e) => { stopTour(); setPaper(e.target.value); };

// ---------- things to keep ----------

// One extra printing press for pictures that are not the screen: the preview,
// the poster and the film. It is made the first time it is wanted.
let press = null;
function print(v, m, more) {
  if (!press) {
    const c = document.createElement("canvas");
    let d = null;
    try { d = draw && createRenderer(c, scene, false); } catch { /* fall through to canvas */ }
    press = { c, d, x: d ? null : c.getContext("2d") };
  }
  const w = Math.round(v.width * v.dpr), h = Math.round(v.height * v.dpr), f = shot(m, v, more);
  if (press.c.width !== w || press.c.height !== h) { press.c.width = w; press.c.height = h; }
  if (press.d) press.d(f);
  else {
    press.x.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    press.x.clearRect(0, 0, v.width, v.height);
    drawPlate(press.x, { ...f, scene, fine: v.dpr > 2 });
  }
  return { picture: press.c, f };
}
const { poster, clip, card } = sharing({ data, asOf, S, print, windowOn, rest, short, minuteish, labels, plan: (m, v) => rehearse(octx, (j) => shot({ ...m, clock: j / (STEPS - 1) }, v), STEPS), goalAt });

// A poster-sized picture is a lot for a phone to hold on to.
const release = () => { if (press) press.c.width = press.c.height = 1; };

// The poster hangs on the page as it would print, and follows the map above.
const proof = $("proof");
let hung = "", near = false, hanging = 0;
function hang() {
  clearTimeout(hanging);
  if (!near || S.anim) return;
  hanging = setTimeout(() => {
    const key = `${S.dest}/${S.fold}/${S.follow}/${S.paper}`;
    if (S.anim || key === hung) return;
    hung = key;
    const c = poster(Math.min(Math.round(proof.clientWidth * Math.min(devicePixelRatio || 1, 2)), 1400));
    proof.width = c.width;
    proof.height = c.height;
    proof.getContext("2d").drawImage(c, 0, 0);
    proof.setAttribute("aria-label", `The poster as it will print: London in ${S.fold > 0.5 ? "minutes" : "miles"} from ${short(S.dest)}, ${S.paper} paper`);
  }, 120);
}
new IntersectionObserver((e) => { near = e.some((x) => x.isIntersecting); hang(); }, { rootMargin: "300px" }).observe(proof);

const named = (ext) => `london-in-${S.fold > 0.5 ? "minutes" : "miles"}-${data.dests[S.dest].id}${S.paper === "night" ? "-night" : ""}.${ext}`;

// Three ways to save. A viewer that offers `downloads` is asked to do it, and
// may say no; a page of its own starts an ordinary download; anywhere else
// there is no Save button, only the picture itself to hold or right-click.
const viewer = typeof window.claude?.use === "function";
let downloads = null, ordinary = !framed && !viewer;
if (viewer) {
  Promise.resolve().then(() => window.claude.use("downloads")).catch(() => null).then((d) => {
    if (d) downloads = d;
    else ordinary = !framed;
    offer();
  });
}
const touch = matchMedia("(pointer: coarse)").matches;
const canSave = () => !!downloads || ordinary;
const canShare = (file) => !framed && !viewer && !!file && !!navigator.canShare?.({ files: [file] });
const byHand = (what) => `${touch ? "Press and hold" : "Right-click"} the ${what} to save it.`;

// The picture and the film are each something on offer: a file, its buttons,
// and a line to say what happened. `rest` takes the focus if a button goes.
const offers = {
  picture: { save: $("keep-save"), share: $("keep-share"), note: $("keep-note"), rest: $("keep-close"), file: null, url: null },
  film: { save: $("film-save"), share: $("film-share"), note: $("clip-note"), rest: $("clip"), file: null, url: null },
};
function hide(o, button, yes) {
  const held = yes && document.activeElement === button;
  button.hidden = yes;
  if (held) o.rest.focus({ preventScroll: true });
}
function offer() {
  for (const o of Object.values(offers)) {
    hide(o, o.save, !canSave());
    hide(o, o.share, !canShare(o.file));
  }
}
function putOut(o, blob, name, words) {
  if (o.url) URL.revokeObjectURL(o.url);
  Object.assign(o, { url: URL.createObjectURL(blob), words, file: new File([blob], name, { type: blob.type.split(";")[0] }) });
  offer();
}
for (const [what, o] of Object.entries(offers)) {
  // Asked for within the click itself, while the browser still counts it as one.
  o.save.onclick = async () => {
    const { file, url } = o, say = (t) => { if (o.file === file) o.note.textContent = t; };
    if (!downloads) {
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      a.click();
      return;
    }
    try {
      await downloads.save({ filename: file.name, data: file });
      say("Saved.");
    } catch (e) {
      if (e?.code === "declined") say("Not saved. Press Save to try again.");
      else if (e?.code === "rate_limited") say("A save is already waiting for an answer. Try again in a moment.");
      else if (e?.code === "too_large") say(`That file is too large to save here. ${byHand(what)}`);
      else { // it will not work in this view, so stop offering it
        downloads = null;
        offer();
        say(e?.code === "host_unavailable" ? "This app cannot save files. Open the page in a browser to save it." : `Saving is not available here. ${byHand(what)}`);
      }
    }
  };
  o.share.onclick = () => navigator.share({ files: [o.file], ...(what === "film" ? { title: o.words } : { text: o.words }) }).catch((e) => {
    if (e.name === "AbortError") return; // they closed the sheet
    hide(o, o.share, true);
    o.note.textContent = `Sharing did not work here. Save the ${what} instead.`;
  });
}

// A finished picture is shown, not just saved: where a page may not start a
// download, press and hold (or right-click) still works on a picture.
const box = $("keep");
async function keep(b, make, name, words) {
  b.disabled = true;
  await wait(30);
  const blob = await new Promise((r) => make().toBlob(r, "image/png")).catch(() => null);
  release();
  b.disabled = false;
  b.focus({ preventScroll: true }); // switched off, it lost the focus the dialog hands back
  if (!blob) return false;
  putOut(offers.picture, blob, name, words);
  $("keep-img").src = offers.picture.url;
  $("keep-img").alt = words;
  $("keep-copy").hidden = !globalThis.ClipboardItem || !navigator.clipboard?.write;
  $("keep-note").textContent = touch ? "Press and hold the picture to save or send it." : "Right-click the picture to save or copy it.";
  box.showModal();
  return true;
}
$("keep-copy").onclick = async () => {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": offers.picture.file })]);
    $("keep-note").textContent = "Copied. Paste it into a message.";
  } catch {
    $("keep-note").textContent = `Copying is not allowed here. ${touch ? "Press and hold" : "Right-click"} the picture instead.`;
  }
};
$("keep-close").onclick = () => box.close();
box.onclick = (e) => { if (e.target === box) box.close(); };

$("picture").onclick = () => {
  const p = byId.get(S.mine), words = boast(p, duelOf(p, S.dest), short(S.dest));
  keep($("picture"), () => card(words), `london-in-minutes-${p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.png`, words);
};
$("poster").onclick = async () => {
  $("poster-note").textContent = "Printing…";
  const ok = await keep($("poster"), poster, named("png"), `London in ${S.fold > 0.5 ? "minutes" : "miles"}, measured from ${short(S.dest)}`);
  $("poster-note").textContent = ok ? "" : "This browser could not make an image that large.";
};

function showFilm(blob, name) {
  const out = $("film");
  putOut(offers.film, blob, `${name}.${blob.type.includes("mp4") ? "mp4" : "webm"}`, "London in minutes");
  out.querySelector("video").src = offers.film.url;
  out.hidden = false;
  $("clip-note").textContent = `Ready, ${(clipFrames / 30).toFixed(0)} seconds, ${(blob.size / 1e6).toFixed(1)} MB. It loops.${canSave() ? "" : ` ${byHand("film")}`}`;
  if (canSave()) $("film-save").focus({ preventScroll: true });
}
$("clip").onclick = async () => {
  const b = $("clip"), note = $("clip-note");
  b.disabled = true;
  try {
    const name = `london-unfolds-${data.dests[S.dest].id}${S.paper === "night" ? "-night" : ""}`;
    const blob = await clip((p) => {
      const n = Math.round(p * 100);
      if (n % 5 === 0) note.textContent = `Filming, ${n}%`;
    });
    showFilm(blob, name);
  } catch (e) {
    console.warn(e);
    note.textContent = "This browser cannot make a film. The poster still works.";
  }
  release();
  b.disabled = false;
};

// ---------- the first ten seconds ----------

// The ink runs out from the station; two places are pointed at, one twice as
// far as the other; then the sheet is pulled, and the far one lands nearer.
// Any touch, key or click hands over at once.
let handOver = null;
function endOpening() { handOver?.(); }
function ease(ms, step) {
  return new Promise((r) => {
    let t0 = null;
    const f = (now) => {
      t0 ??= now;
      const t = Math.min((now - t0) / ms, 1);
      if (step(t) === false) return r();
      invalidate();
      if (t < 1) requestAnimationFrame(f);
      else r();
    };
    requestAnimationFrame(f);
  });
}
async function opening() {
  const body = document.body, pair = OPENING;
  let live = true;
  S.quiet = true;
  S.inked = 0;
  const [far, near] = pair.places.map((id) => byId.get(id)), name = short(pair.dest);
  const say = (t) => { if (live) { S.say = t; $("lede").textContent = t; } };
  say("This is the London you know.");
  body.classList.add("opening");
  const stop = () => {
    if (!live) return;
    live = false;
    handOver = null;
    S.inked = 2;
    S.demo = [];
    S.say = null;
    S.quiet = false;
    body.classList.remove("opening");
    for (const e of ["pointerdown", "keydown", "wheel"]) removeEventListener(e, stop, true);
    words();
    invalidate();
  };
  handOver = stop;
  for (const e of ["pointerdown", "keydown", "wheel"]) addEventListener(e, stop, { capture: true, passive: true });
  await ease(1500, (t) => { if (!live) return false; S.inked = 1.5 * smooth(t); });
  if (!live) return;
  S.inked = 2;
  say(`${far.name} is nearly twice as far from ${name} as ${near.name} is.`);
  S.demo = pair.places.map((id) => ({ id, grow: 0 }));
  await ease(900, (t) => { if (!live) return false; S.demo.forEach((d, i) => { d.grow = smooth(Math.min(Math.max(t * 1.35 - i * 0.35, 0), 1)); }); });
  await wait(1500);
  if (!live) return;
  say(`But the journey from ${far.name} is ${mins(near.t[pair.dest] - far.t[pair.dest])} shorter. So pull the map until distance is time.`);
  const landed = arrive({ dest: pair.dest, fold: 1 });
  body.classList.remove("opening");
  await landed;
  await wait(2600);
  if (!live) return;
  await ease(500, (t) => { if (!live) return false; S.demo.forEach((d) => { d.grow = 1 - smooth(t); }); });
  if (!live) return;
  stop();
  document.querySelector(".find").classList.add("yours");
}

// ---------- start ----------

const start = Math.max(0, data.dests.findIndex((d) => d.id === h.get("from")));
S.follow = (h.get("follow") ?? "").split("~").filter((id) => byId.has(id)).slice(0, 2);
if (byId.has(h.get("me"))) { S.mine = h.get("me"); S.follow = pairOf(S.mine, start); }
const curtain = !location.hash && !calm.matches;
S.quiet = curtain;
layout();
setPaper(S.paper);
go({ dest: start, fold: h.get("in") === "minutes" ? 1 : 0, ms: 0 });
if (curtain) opening();
new ResizeObserver(() => { layout(); }).observe($("map"));
document.fonts.ready.then(() => { forgetWidths(); warm(); invalidate(); });
// A phone may take the graphics chip away from a page in the background.
canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); draw = () => {}; press = null; });
canvas.addEventListener("webglcontextrestored", () => { draw = createRenderer(canvas, scene); invalidate(); });
window.unfold = { S, go, ask, places: districts, follow, poster, clip, card, yours, showFilm, setPaper, view: () => view };
