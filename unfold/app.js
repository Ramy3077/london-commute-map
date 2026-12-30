import { INK, PAPER, SHEET, Sheet, blend, km, mins, passage, pull, search, stateWeights } from "./core.js";
import { buildScene, frames } from "./scene.js";
import { createRenderer } from "./gl.js";
import { drawPlate, face, forgetWidths, letter } from "./plate.js";

const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const [data, geo] = await Promise.all(["warp", "geo"].map(async (n) => {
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
const DUR = { fold: 2600, travel: 2800 };

// ---------- things that can be followed ----------

const at = (x, y) => sheet.locate(x, y);
const things = [
  ...data.places.map((p) => ({ ...p, kind: "district", ...pick(at(p.x, p.y)) })),
  ...data.stations.map((s) => ({ ...s, id: `@${s.name}`, kind: "station", ...pick(at(s.x, s.y)) })),
];
function pick({ pos, time }) { return { pos, est: time }; }
const byId = new Map(things.map((t) => [t.id, t]));
const labels = data.labels.map(([text, x, y], rank) => ({ text, rank, alpha: 0, pos: at(x, y).pos }));
const homes = data.dests.map((d) => ({ name: d.name.replace(" St Pancras", ""), pos: at(d.x, d.y).pos }));

const timeOf = (p, k) => (p.kind === "district" ? p.t[k] : p.est[k]);
const drawnAt = (p, k) => Math.hypot(p.pos[2 + 2 * k], p.pos[3 + 2 * k]) / sheet.K;
const away = (p, k) => Math.hypot(p.x - data.dests[k].x, p.y - data.dests[k].y);

// ---------- state ----------

const S = {
  dest: 0,
  fold: 0,
  weights: stateWeights(0, 0),
  colour: [1, 0, 0, 0],
  follow: [],
  anim: null,
  tour: 0,
};

const canvas = $("ink"), over = $("lettering"), octx = over.getContext("2d");
let draw = null;
try { draw = createRenderer(canvas, scene); } catch (e) { console.warn("WebGL unavailable, using canvas", e); }
const flat = draw ? null : canvas.getContext("2d");
let view = null, queued = false;

const styleFor = (pxPerKm) => {
  const z = Math.min(1, Math.max(0, (pxPerKm - 16) / 24));
  return { rule: 0.75 + 0.75 * z, borough: 1.8 + 1.6 * z, ring: 0.75 + 0.35 * z, rail: 0.8 + 0.6 * z, station: 1.7 + 1.1 * z, type: 11.5 + 2 * z, riverInk: PAPER };
};

function layout() {
  const el = $("map"), width = el.clientWidth, height = el.clientHeight;
  const dpr = Math.min(devicePixelRatio || 1, width < 900 ? 2.5 : 2);
  for (const c of [canvas, over]) {
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
  }
  const wide = innerWidth > 900;
  const left = wide ? 340 : 0, pad = wide ? 30 : 12;
  const area = [left + pad, pad, width - pad, height - pad];
  view = { width, height, dpr, area, offset: [(area[0] + area[2] - width) / 2, 0] };
  view.scales = frame.map((f) => Math.min((area[2] - area[0]) / f.w, (area[3] - area[1]) / f.h));
  invalidate();
}

function camera(weights) {
  let x = 0, y = 0, s = 0;
  weights.forEach((w, i) => { x += w * frame[i].x; y += w * frame[i].y; s += w * view.scales[i]; });
  return { centre: [x, y], scale: s };
}

function captionFor(p) {
  const k = S.dest;
  return S.fold > 0.5 ? mins(timeOf(p, k)) : `${km(away(p, k))} km`;
}

function invalidate() {
  if (!queued) {
    queued = true;
    requestAnimationFrame(tick);
  }
}

function tick(now) {
  queued = false;
  const a = S.anim;
  if (a) {
    a.start ??= now;
    const t = Math.min((now - a.start) / a.ms, 1), s = pull(t);
    S.weights = passage(a.from.weights, a.to.weights, s);
    S.fold = a.from.fold + (a.to.fold - a.from.fold) * s;
    const c = Math.min(Math.max(s, 0), 1);
    S.colour = a.from.colour.map((v, i) => v + (a.to.colour[i] - v) * c);
    if (t === 1) {
      S.anim = null;
      Object.assign(S, a.to);
      a.done?.();
    }
    reflect();
  }
  const { centre, scale } = camera(S.weights);
  const st = styleFor(scale);
  const f = { ...view, weights: S.weights, colour: S.colour, centre, scale, style: st };
  const cx = view.width / 2 + view.offset[0], cy = view.height / 2 + view.offset[1];
  const to = ([x, y]) => [cx + (x - centre[0]) * scale, cy - (y - centre[1]) * scale];
  if (draw) draw(f);
  else {
    flat.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    flat.clearRect(0, 0, view.width, view.height);
    drawPlate(flat, { ...f, scene, to, unit: 1 });
  }
  octx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  octx.clearRect(0, 0, view.width, view.height);
  const fading = letter(octx, {
    ...f, sheet, to, unit: 1, fold: S.fold, labels, bounds: view.area,
    station: homes.map((h, i) => ({ ...h, w: S.colour[i] })),
    follow: S.follow.map((id) => ({ ...byId.get(id), caption: captionFor(byId.get(id)) })),
    travelling: S.colour.every((c) => c < 0.98), settle: calm.matches || !S.anim && !tick.fading && tick.first,
  });
  tick.first = false;
  tick.fading = fading;
  if (S.anim || fading) invalidate();
}
tick.first = true;

function go({ dest = S.anim?.to.dest ?? S.dest, fold = S.anim?.to.fold ?? S.fold, ms, done } = {}) {
  const to = { dest, fold, weights: stateWeights(dest, fold), colour: [0, 1, 2, 3].map((i) => +(i === dest)) };
  const travel = dest !== S.dest && fold > 0;
  S.dest = dest;
  if (calm.matches || ms === 0) {
    S.anim = null;
    Object.assign(S, to);
    reflect();
    done?.();
  } else {
    S.anim = { from: { weights: S.weights, fold: S.fold, colour: S.colour }, to, ms: ms ?? (travel ? DUR.travel : DUR.fold), done };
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
  $("lede").textContent = target > 0.5
    ? `Distance is now time. Each place sits as far from ${name} as it takes to get there, door to desk, for nine on a Monday.`
    : `The map you know. Red ground is a short journey from ${name}, green a long one, whatever the distance.`;
  $("go").textContent = target > 0.5 ? "Put it back in miles" : "Redraw it in minutes";
  $("go").setAttribute("aria-pressed", target > 0.5);
  document.querySelector(`#dests input[value="${k}"]`).checked = true;
  $("map").setAttribute("aria-label", target > 0.5
    ? `Map of London in which distance from ${name} is journey time`
    : `Ordinary map of London, coloured by journey time from ${name}`);
  const e = data.dests[k].error, worst = byId.get(e.worst);
  $("error").textContent = `Measured from ${name}, the typical district is drawn within ${e.median} minutes of its real journey time, and nine in ten are within ${e.p90}. The worst, ${worst.name} (${worst.code}), is ${Math.round(e.max)} minutes out.`;
  reading();
  table();
  const h = new URLSearchParams({ from: data.dests[k].id });
  if (target > 0.5) h.set("in", "minutes");
  if (S.follow.length) h.set("follow", S.follow.join("~"));
  history.replaceState(null, "", `#${h}`);
}

function reading() {
  const el = $("reading"), k = S.dest;
  el.replaceChildren();
  if (!S.follow.length) {
    el.textContent = "Tap anywhere on the map to follow that place as it moves.";
    return;
  }
  for (const id of S.follow) {
    const p = byId.get(id), b = document.createElement("b"), s = document.createElement("span");
    b.textContent = p.code ? `${p.name}, ${p.code}` : p.name;
    const t = timeOf(p, k), off = drawnAt(p, k) - t;
    const how = p.kind === "district" ? "" : ", read from the surface around it";
    const err = Math.abs(off) < 1.5 ? "Drawn within about a minute of that." : `Drawn ${mins(Math.abs(off))} too ${off > 0 ? "far out" : "close in"}.`;
    s.textContent = `${km(away(p, k))} km from ${short(k)}, ${mins(t)} door to desk${how}. ${err}`;
    s.style.cssText = "display:block;margin-bottom:10px";
    el.append(b, s);
  }
  const x = document.createElement("button");
  x.type = "button";
  x.textContent = "Let go";
  x.onclick = () => { follow([]); $("map").focus({ preventScroll: true }); };
  el.append(x);
}

function follow(ids) {
  S.follow = ids;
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
    b.onclick = () => { follow([p.id]); show(); };
    name.append(b);
    const cells = [`${km(away(byId.get(p.id), k))} km`, `${p.t[k]} min`, `${Math.round(p.drawn[k])} min`].map((t) => {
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

const stopTour = () => { S.tour++; };
$("go").onclick = () => { stopTour(); go({ fold: (S.anim?.to.fold ?? S.fold) > 0.5 ? 0 : 1 }); };
$("controls").onsubmit = (e) => e.preventDefault();
$("fold").oninput = (e) => {
  stopTour();
  S.anim = null;
  S.fold = e.target.value / 100;
  S.weights = stateWeights(S.dest, S.fold);
  S.colour = [0, 1, 2, 3].map((i) => +(i === S.dest));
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
    li.textContent = "No place by that name on this sheet";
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
  follow([p.id]);
  if (innerWidth <= 900) { q.blur(); show(); }
}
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
const screenOf = (p) => {
  const { centre, scale } = camera(S.weights), [x, y] = blend(p.pos, S.weights);
  return [view.width / 2 + view.offset[0] + (x - centre[0]) * scale, view.height / 2 - (y - centre[1]) * scale];
};
$("map").onclick = (e) => {
  const r = $("map").getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top;
  let best = null, bd = 46;
  for (const p of things) {
    const [x, y] = screenOf(p), d = Math.hypot(x - mx, y - my) + (p.kind === "station" ? 0 : 5);
    if (d < bd) { bd = d; best = p; }
  }
  stopTour();
  follow(best ? [best.id] : []);
};
$("map").onkeydown = (e) => {
  const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
  if (dir) {
    e.preventDefault();
    stopTour();
    const here = S.follow.length ? byId.get(S.follow[0]) : null;
    const [hx, hy] = here ? screenOf(here) : screenOf(homes[S.dest]);
    let best = null, bd = Infinity;
    for (const p of things) {
      if (p === here || p.kind !== "district") continue;
      const [x, y] = screenOf(p), along = (x - hx) * dir[0] + (y - hy) * dir[1];
      const across = Math.abs((x - hx) * dir[1]) + Math.abs((y - hy) * dir[0]);
      if (along > 3 && across < along * 1.5 && along + 2 * across < bd) { bd = along + 2 * across; best = p; }
    }
    if (best) follow([best.id]);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    $("go").click();
  } else if (e.key === "Escape") follow([]);
};

// ---------- the four finds ----------

function describe(f) {
  const [a, b] = f.places.map((id) => byId.get(id)), k = f.dest, name = short(k);
  switch (f.kind) {
    case "neighbours": return {
      n: f.gap, u: "min", t: "Next door, and a world away",
      d: `${a.name} and ${b.name} are neighbours, ${f.km} km apart. To ${name} one takes ${a.t[k]} minutes and the other ${b.t[k]}. No pair of neighbours on the sheet differs more.`,
    };
    case "farther-faster": return {
      n: `${f.ratio}×`, u: "", t: "Twice as far, and there first",
      d: `${a.name} is ${f.km[0]} km from ${name} and ${b.name} only ${f.km[1]} km. ${a.name} still wins, ${a.t[k]} minutes to ${b.t[k]}.`,
    };
    case "slowest": return {
      n: f.kmh, u: "km/h", t: "So close you could wade it",
      d: `${a.name} faces ${name} across the Thames, ${f.km} km away. Door to desk it takes ${a.t[k]} minutes, which is walking pace: the slowest ground on any of the four maps.`,
    };
    default: return {
      n: f.spread, u: "min", t: "The fairest place to meet",
      d: `${a.name} is ${a.t.slice(0, 3).join(", ")} and ${a.t[3]} minutes from the four stations. Whichever one you measure from, it barely moves, and nowhere else is as even.`,
    };
  }
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function play(f) {
  const run = ++S.tour;
  show();
  follow([]);
  go({ dest: f.dest, fold: 0, ms: S.fold < 0.05 && S.dest === f.dest ? 1 : 900 });
  await wait(calm.matches ? 0 : 1100);
  if (S.tour !== run) return;
  follow(f.places);
  await wait(calm.matches ? 0 : 900);
  if (S.tour !== run) return;
  go({ fold: 1 });
  if (f.kind !== "even" || calm.matches) return;
  for (const k of [1, 2, 3]) {
    await wait(DUR.travel + 900);
    if (S.tour !== run) return;
    go({ dest: k, fold: 1 });
  }
}

data.surprises.forEach((f) => {
  const { n, u, t, d } = describe(f);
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

// ---------- the poster ----------

// A3 at 290 dpi, kept under the 16.7 megapixels that phones allow a canvas.
export function poster(width = 3400) {
  const c = document.createElement("canvas"), W = 1000, H = 1414;
  c.width = width;
  c.height = Math.round((width * H) / W);
  const x = c.getContext("2d"), z = width / W;
  x.scale(z, z);
  x.fillStyle = PAPER;
  x.fillRect(0, 0, W, H);
  const weights = S.weights, k = S.dest, m = 56, minutes = S.fold > 0.5;
  let fx = 0, fy = 0, s = 0;
  const top = 262, bottom = H - 150;
  weights.forEach((w, i) => {
    fx += w * frame[i].x;
    fy += w * frame[i].y;
    s += w * Math.min((W - 2 * m) / frame[i].w, (bottom - top) / frame[i].h);
  });
  const cy = (top + bottom) / 2, to = ([a, b]) => [W / 2 + (a - fx) * s, cy - (b - fy) * s];
  const st = { ...styleFor(40), type: 12.5 };
  drawPlate(x, { scene, weights, colour: S.colour, to, unit: 1, style: st });
  letter(x, {
    sheet, weights, colour: S.colour, fold: S.fold, to, unit: 1, style: st, scale: s, settle: true,
    labels: labels.map((l) => ({ ...l, alpha: 0 })), bounds: [m / 2, top - 10, W - m / 2, bottom + 10],
    station: homes.map((h, i) => ({ ...h, w: S.colour[i] })),
    follow: S.follow.map((id) => ({ ...byId.get(id), caption: captionFor(byId.get(id)) })),
  });
  x.fillStyle = INK;
  x.textAlign = "left";
  x.textBaseline = "alphabetic";
  x.letterSpacing = "-4px";
  x.font = face(118, 800, "condensed");
  x.fillText("London in", m - 5, 140);
  x.font = face(118, 800, minutes ? "expanded" : "extra-condensed");
  x.fillText(minutes ? "minutes" : "miles", m - 5, 236);
  x.letterSpacing = "0px";
  x.font = face(17, 500, "normal");
  const e = data.dests[k].error;
  const say = minutes
    ? [`Every place sits as far from ${short(k)}`, "as it takes to get there, door to desk,", "for nine on a Monday. Rings are ten minutes", `apart. Typical error ${e.median} minutes.`]
    : [`Red ground is a short journey from`, `${short(k)}, green a long one,`, "whatever the distance.", ""];
  say.forEach((t, i) => x.fillText(t, 610, 72 + i * 23));
  x.font = face(10.5, 400, "normal");
  ["Powered by TfL Open Data. Contains OS data © Crown copyright and database rights. River and borough edges: Office for National Statistics, Open Government Licence v3.0.",
    "Rail alignments © OpenStreetMap contributors, ODbL, prepared by Oliver O’Brien. National Rail lines other than Thameslink are not drawn."]
    .forEach((t, i) => x.fillText(t, m, H - 66 + i * 16));
  return c;
}

$("poster").onclick = async () => {
  const b = $("poster"), note = $("poster-note");
  b.disabled = true;
  note.textContent = "Printing…";
  await wait(30);
  const blob = await new Promise((r) => poster().toBlob(r, "image/png"));
  b.disabled = false;
  if (!blob) {
    note.textContent = "This browser could not make an image that large.";
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `london-in-${S.fold > 0.5 ? "minutes" : "miles"}-${data.dests[S.dest].id}.png`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  note.textContent = `Saved, ${(blob.size / 1e6).toFixed(1)} MB.`;
};

// ---------- start ----------

const h = new URLSearchParams(location.hash.slice(1));
const start = Math.max(0, data.dests.findIndex((d) => d.id === h.get("from")));
S.follow = (h.get("follow") ?? "").split("~").filter((id) => byId.has(id)).slice(0, 2);
layout();
go({ dest: start, fold: h.get("in") === "minutes" ? 1 : 0, ms: 0 });
new ResizeObserver(() => { layout(); }).observe($("map"));
document.fonts.ready.then(() => { forgetWidths(); invalidate(); });
canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); location.reload(); });
window.unfold = { S, go, follow, poster, view: () => view, SHEET };
