import * as core from "./core.js";
import { CREW, badge } from "./crew.js";
import { NightMap } from "./map.js";

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const still = matchMedia("(prefers-reduced-motion: reduce)");
const narrow = matchMedia("(max-width: 820px)");
const { LETTERS, MAX_PEOPLE } = core;

let net, graph, map;
const trips = new Map(), strands = new Map();
const S = { people: [], mode: "fair", pick: null, lost: 0, t: 0, settle: 1, race: 0 };
let result = null;      // { minutes, fair, total, list, place, now }

const nameOf = s => net.stations[s].name;
const tag = p => p.name || LETTERS[p.crew];
const listed = (a, word) => (a.length > 1 ? `${a.slice(0, -1).join(", ")} ${word} ${a.at(-1)}` : a[0]);
// One journey is usually within `give` minutes. The longest in a group runs over
// more often than under, because the best-looking place is partly a lucky guess.
// Both come from journeys kept out of the model.
const give = () => net.about.apart.give;
const span1 = m => (m ? `${Math.max(1, m - give())}–${m + give()}` : "0");
const late = () => net.about.test.groups[S.people.length < 4 ? 0 : 1].late;
const spanAll = m => { const [lo, hi] = late(); return m ? `${Math.max(1, m + lo)}–${m + hi}` : "0"; };
const inWords = r => r.replace("–", " to ") + " minutes";
const roughly = total => Math.round(total / 5) * 5;
const covers = "This covers the Tube, DLR, Overground, Elizabeth line and most National Rail, out to roughly zone 4 or 5. If yours is missing, try the next one along.";
const mins = n => `${n} ${n === 1 ? "minute" : "minutes"}`;
const tripFrom = s => { if (!trips.has(s)) trips.set(s, core.travel(graph, s)); return trips.get(s); };
const strandsFrom = s => { if (!strands.has(s)) strands.set(s, map.strands(graph, tripFrom(s))); return strands.get(s); };

// ---------- working it out ----------

function solve() {
  if (S.people.length < core.MIN_PEOPLE) { result = null; return; }
  const minutes = S.people.map(p => tripFrom(p.station).minutes);
  const fair = core.rank(minutes, "fair"), total = core.rank(minutes, "total");
  const ranked = S.mode === "fair" ? fair : total;
  const { group, more, count } = core.choices(ranked, net.stations, S.mode, S.people.length);
  if (S.pick === ranked[0].station) S.pick = null;
  const place = S.pick ?? ranked[0].station;
  result = { minutes, fair: fair[0], total: total[0], best: ranked[0], group, more, count, now: core.score(minutes, place), place };
  // A lamp is as bright as a place is good: full for the best, out at ten
  // minutes worse, by whichever measure is chosen.
  const n = S.people.length;
  result.lamps = net.stations.map((_, s) => {
    const r = core.score(minutes, s);
    const worse = S.mode === "fair" ? r.worst - fair[0].worst : (r.total - total[0].total) / n;
    return Math.max(0, 1 - worse / 10) ** 1.6;
  });
  result.reach = net.stations.map((_, s) => Math.max(...minutes.map(m => m[s])));
}

// ---------- drawing ----------

let queued = false;
const redraw = () => { if (!queued) { queued = true; requestAnimationFrame(() => { queued = false; paint(); }); } };

function paint() {
  const people = S.people.map(p => ({ crew: p.crew, station: p.station, strands: strandsFrom(p.station) }));
  let lamps = null;
  if (result) lamps = result.lamps.map((g, s) => {
    const lit = S.t >= result.reach[s] ? Math.max(0, 1 - (S.t - result.reach[s]) / 14) * 0.75 + 0.15 : 0;
    return lit * (1 - S.settle) + g * S.settle;
  });
  const avoid = S.people.map(p => { const [x, y] = map.at(p.station); return [x - 19, y - 19, x + 19, y + 19]; });
  avoid.push([0, 0, 190, 46], [map.w - (narrow.matches ? 160 : 250), map.h - 76, map.w, map.h]);
  const place = result ? result.place : null;
  if (place !== null && S.settle > 0.02) {
    // The sign hangs above, below or to one side, wherever it covers least of anybody.
    $("sign").hidden = false;
    const [px, y] = map.at(place), half = $("signName").offsetWidth / 2, tall = $("signName").offsetHeight;
    const others = S.people.filter(p => p.station !== place).map(p => map.at(p.station));
    let best = null;
    for (const lean of [0, 0.5, -0.5, 1, -1]) for (const under of [false, true]) {
      // Keep it on the map, with its point still on the place.
      const most = half - 18, inside = Math.max(half + 6 - px, Math.min(map.w - half - 6 - px, lean * most));
      const shift = Math.max(-most, Math.min(most, inside)), x = px + shift, top = under ? y + 16 : y - 16 - tall;
      const hidden = others.reduce((n, [a, b]) => n + Math.max(0, Math.min(x + half, a + 16) - Math.max(x - half, a - 16))
        * Math.max(0, Math.min(top + tall, b + 16) - Math.max(top, b - 16)), 0);
      if (!best || hidden < best.hidden - 1) best = { hidden, shift, under, x };
    }
    const { x, shift, under } = best;
    avoid.push(under ? [x - half, y - 10, x + half, y + 58] : [x - half, y - 58, x + half, y + 10]);
    $("sign").classList.toggle("under", under);
    $("sign").style.setProperty("--shift", `${shift}px`);
  }
  map.draw({ people, t: S.t, settle: result ? S.settle : 0.35, lamps, place, avoid, group: result ? result.group.map(r => r.station) : [],
    first: [...new Set([...S.people.map(p => p.station), ...(result ? result.group.map(r => r.station) : [])])].filter(s => s !== place) });
  placeTokens();
  const sign = $("sign");
  sign.hidden = !(result && S.settle > 0.02);
  if (!sign.hidden) {
    const [x, y] = map.at(place);
    sign.style.transform = `translate(${x}px, ${y}px)`;
  }
}

function placeTokens() {
  const at = new Map();
  S.people.forEach(p => {
    const same = at.get(p.station) || [];
    same.push(p); at.set(p.station, same);
  });
  for (const [s, group] of at) group.forEach((p, i) => {
    const [x, y] = map.at(s), spread = (i - (group.length - 1) / 2) * 30;
    if (p.el) p.el.style.transform = `translate(${x + spread}px, ${y}px)`;
  });
}

function pads(low = false) {
  return narrow.matches ? { left: 40, right: 40, top: 66, bottom: low ? 94 : 46 } : { left: 90, right: 90, top: 110, bottom: 90 };
}
function frameAll(glide = true) {
  const list = S.people.map(p => p.station);
  if (result) list.push(result.place);
  const to = map.frame(list.length > 1 ? list : [], list.length > 1 ? pads() : { left: 10, right: 10, top: 40, bottom: 20 });
  if (!list.length || list.length === 1) to.k = Math.max(to.k, Math.min(map.w / 15, map.h / 15));
  // On a phone the buttons sit over the corner: move up if anyone lands there.
  if (narrow.matches && list.length > 1 && list.some(s => (map.pos[s][0] - to.x) * to.k > map.w / 2 - 175 && (map.pos[s][1] - to.y) * to.k > map.h / 2 - 98))
    Object.assign(to, map.frame(list, pads(true)));
  if (!glide || still.matches) { cancelAnimationFrame(frameAll.id); map.clamp(to); redraw(); return; }
  const from = { ...map.view }, t0 = performance.now();
  cancelAnimationFrame(frameAll.id);
  const step = now => {
    const p = Math.min(1, (now - t0) / 500), e = 1 - (1 - p) ** 3;
    map.clamp({ k: from.k * (to.k / from.k) ** e, x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e });
    redraw();
    if (p < 1) frameAll.id = requestAnimationFrame(step);
  };
  frameAll.id = requestAnimationFrame(step);
}

// ---------- the race ----------

function stopRace() {
  if (S.race) map.resize();
  cancelAnimationFrame(S.race); S.race = 0;
  document.body.classList.remove("racing");
  $("clock").hidden = true;
  S.settle = 1; S.t = result ? result.now.worst : 30;
}
function settleNow() { stopRace(); showBulbs(Infinity); redraw(); }

function race() {
  stopRace();
  if (!result) return settleNow();
  if (still.matches) return settleNow();
  const end = result.now.worst, run = 1500 + end * 40, bloom = 900, t0 = performance.now();
  document.body.classList.add("racing");
  $("clock").hidden = false;
  S.settle = 0; S.t = 0;
  let there = false, frames = 0;
  const step = now => {
    const ms = now - t0;
    // A device that can't keep up gets a softer picture until the lights stop.
    if (++frames === 12 && ms > 12 * 30) map.resize(1);
    S.t = Math.min(1, ms / run) * end;
    $("clockN").textContent = Math.floor(S.t);
    showBulbs(S.t);
    if (ms >= run) {
      if (!there) { there = true; $("sign").classList.remove("pop"); void $("sign").offsetWidth; $("sign").classList.add("pop"); }
      S.settle = Math.min(1, (ms - run) / bloom);
    }
    redraw();
    if (S.settle < 1) S.race = requestAnimationFrame(step);
    else setTimeout(() => { if (!S.race || S.settle === 1) $("clock").hidden = true; }, 700);
    if (S.settle === 1) { S.race = 0; map.resize(); document.body.classList.remove("racing"); showBulbs(Infinity); }
  };
  S.race = requestAnimationFrame(step);
}

const showBulbs = t => S.people.forEach((p, i) => {
  const on = p.row?.querySelector(".on");
  if (on && result) on.style.setProperty("--m", Math.min(result.now.each[i], Math.floor(t)));
});

// ---------- the panel ----------

const LEG = l => (l.kind === "ride" ? net.lines[l.line].name.replace(/ line$/, "") : l.kind === "bus" ? "bus" : "walk");
function routeText(p) {
  const legs = core.route(net, graph, tripFrom(p.station), result.place);
  if (!legs.length) return "Already there";
  return legs.map(LEG).join(" then ").replace(/^./, c => c.toUpperCase());
}

function rowFor(p) {
  const li = document.createElement("li");
  li.className = "row";
  li.innerHTML = `${badge(p.crew, LETTERS[p.crew], "shape")}<button class="who"><b></b><small></small></button><div class="min"></div><button class="x">&times;</button><div class="bulbs" aria-hidden="true"><i class="off"></i><i class="on" style="--c:${CREW[p.crew].color};--m:0"></i></div>`;
  li.querySelector(".who").onclick = () => openAdder(p);
  li.querySelector(".x").onclick = () => {
    const i = S.people.indexOf(p);
    remove(p);
    (S.people[Math.min(i, S.people.length - 1)]?.row.querySelector(".x") || $("panel")).focus();
  };
  return li;
}

function render() {
  const n = S.people.length, r = result;
  document.body.dataset.n = n;
  $("intro").hidden = n >= 1;
  $("crew").hidden = n < 1;
  for (const id of ["answer", "modes", "others", "share"]) $(id).hidden = !r;
  $("replay").hidden = !r || still.matches; $("zoomFit").hidden = !n;
  $("addMore").hidden = n >= MAX_PEOPLE;
  $("addMore").textContent = n === 1 ? "Add the next person" : "Add someone";
  $("lost").hidden = !S.lost;
  $("lost").textContent = lostText();
  $("crewTitle").textContent = n === 1 ? "One so far" : "Everyone's journey";

  // People keep their row between renders, so bulbs move rather than blink.
  const rows = $("rows");
  for (const li of [...rows.children]) if (!S.people.some(p => p.row === li)) li.remove();
  const span = r ? Math.max(30, r.now.worst, r.fair.worst, r.total.worst) : 30;
  S.people.forEach((p, i) => {
    p.row ??= rowFor(p);
    if (rows.children[i] !== p.row) rows.insertBefore(p.row, rows.children[i] || null);
    const who = p.name ? `${p.name}, ${nameOf(p.station)}` : nameOf(p.station);
    p.row.querySelector(".who b").textContent = who;
    p.row.querySelector(".who small").textContent = r ? routeText(p) : "Tap to change";
    p.row.querySelector(".who").setAttribute("aria-label", `${LETTERS[p.crew]}, ${who}. ${r ? `About ${mins(r.now.each[i])}. ` : ""}Change station`);
    p.row.querySelector(".x").setAttribute("aria-label", `Remove ${tag(p)}, from ${nameOf(p.station)}`);
    p.row.classList.toggle("far", !!r && r.now.gap > 0 && r.now.each[i] === r.now.worst);
    const longest = r && r.now.gap > 0 && r.now.each[i] === r.now.worst;
    p.row.querySelector(".min").innerHTML = r ? `${r.now.each[i]}<small> min</small><em>${longest ? `longest, ${spanAll(r.now.worst)}` : span1(r.now.each[i])}</em>` : "";
    p.row.querySelector(".bulbs").style.setProperty("--span", span);
    p.row.querySelector(".bulbs").hidden = !r;
  });
  if (!S.race) showBulbs(Infinity);

  if (!r) return;
  // Places these estimates can't tell apart are offered as equals.
  const inGroup = r.group.some(g => g.station === r.place), several = inGroup && r.group.length > 1;
  $("kicker").textContent = !inGroup ? "If you met at" : several ? (S.mode === "fair" ? "Good places to meet" : "Least travel, at any of these")
    : S.mode === "fair" ? "The fairest place to meet is" : "The least travel overall is at";
  $("place").hidden = several; $("group").hidden = !several;
  $("place").textContent = $("signName").textContent = nameOf(r.place);
  const held = document.activeElement?.closest?.("#group") && document.activeElement.dataset.station;
  $("group").innerHTML = r.group.map(g => `<li><button data-station="${g.station}" aria-pressed="${g.station === r.place}"><b>${esc(nameOf(g.station))}</b><span>${S.mode === "fair" ? `longest ${spanAll(g.worst)}` : `total about ${roughly(g.total)}`}</span></button></li>`).join("");
  if (held) ($("group").querySelector(`[data-station="${held}"]`) || $("panel")).focus();
  $("promise").innerHTML = r.now.worst === 0 ? "You're all there already."
    : `${several ? `At ${esc(nameOf(r.place))}, the` : "The"} longest journey should be <b>${inWords(spanAll(r.now.worst))}</b>.`;
  const left = r.count - r.group.length;
  $("close").hidden = !several;
  $("close").textContent = `Too close to call: these are within ${core.CLOSE} minutes${S.mode === "fair" ? "" : " a person"} of each other, less than the estimates can be out by.${left ? ` Another ${left === 1 ? "station" : `${left} stations`}${r.group.length < 4 ? " close by" : ""} ${left === 1 ? "looks" : "look"} as good.` : ""}`;
  $("back").hidden = inGroup;
  $("back").textContent = r.group.length > 1 ? "Back to the good places" : `Back to ${nameOf(r.best.station)}`;
  $("period").innerHTML = `<b>These are weekday-morning times.</b> They held up on a Friday evening, but not on a Saturday with engineering works, so <a target="_blank" rel="noopener" href="https://tfl.gov.uk/plan-a-journey/">check with TfL</a> for your day, and for the last train home.`;

  for (const b of $("modes").children) {
    const m = b.dataset.mode;
    b.setAttribute("aria-pressed", String(S.mode === m));
    b.querySelector("small").textContent = m === "fair" ? `longest ${spanAll(r.fair.worst)} min` : `about ${roughly(r.total.total)} min in all`;
  }
  const key = document.activeElement?.closest?.("#otherList") && document.activeElement.dataset.station;
  $("otherList").innerHTML = r.more.map(o => {
    const marks = o.each.map((m, i) => ({ m, crew: S.people[i].crew })).sort((a, b) => a.m - b.m);
    let last = -9;
    const dots = marks.map(({ m, crew }) => {
      const x = Math.max(last + 5.6, 4 + 92 * Math.min(1, m / span)); last = x;
      return [x, crew];
    });
    const over = Math.max(0, last - 96);
    return `<button class="other" data-station="${o.station}" aria-pressed="${o.station === r.place}"><b>${esc(nameOf(o.station))}</b><span>longest ${spanAll(o.worst)}</span><svg viewBox="0 0 330 26" preserveAspectRatio="xMidYMid meet" aria-hidden="true"><path d="M4 13H326" stroke="#2b5a52" stroke-width="2"/>${dots.map(([x, c]) => badge(c, LETTERS[c]).replace("<svg ", `<svg x="${((x - over) * 3.3 - 11).toFixed(1)}" y="2" width="22" height="22" `)).join("")}</svg></button>`;
  }).join("");
  if (key) $("otherList").querySelector(`[data-station="${key}"]`)?.focus();
  // With three or four good places to choose from, more would only be in the way.
  $("others").hidden = !r.more.length || r.group.length > 2;

  const fields = $("nameFields");
  if (fields.dataset.crew !== S.people.map(p => p.crew).join()) {
    fields.dataset.crew = S.people.map(p => p.crew).join();
    fields.innerHTML = S.people.map((p, i) => `<label>${badge(p.crew, LETTERS[p.crew])}<input maxlength="16" autocomplete="off" data-i="${i}" aria-label="Name for ${LETTERS[p.crew]}, from ${esc(nameOf(p.station))}" placeholder="${esc(nameOf(p.station))}" value="${esc(p.name)}"></label>`).join("");
  }
}

const lostText = () => (S.lost ? `${S.lost === 1 ? "One person" : `${S.lost} people`} in that link had to be left out. This takes up to ${MAX_PEOPLE} people, from the stations it knows.` : "");

let sayId;
function say(text) { clearTimeout(sayId); sayId = setTimeout(() => { $("live").textContent = text; }, 250); }
function sayAnswer(lead = "") {
  if (!result) return lead && say(lead);
  const r = result, who = S.people.filter((_, i) => r.now.each[i] === r.now.worst).map(p => p.name || nameOf(p.station));
  const names = r.group.map(g => nameOf(g.station));
  say(`${lead} ${$("kicker").textContent}${$("group").hidden ? ` ${nameOf(r.place)}` : `: ${listed(names, "and")}. Showing ${nameOf(r.place)}`}. Longest journey about ${inWords(spanAll(r.now.worst))}, from ${who.join(" and ")}.`);
}

// ---------- changing things ----------

const keepLink = () => history.replaceState(null, "", core.writeLink(S, net.stations) || location.pathname + location.search);

function changed({ run = false, frame = true, lead } = {}) {
  solve(); stopRace(); syncTokens(); render(); keepLink();
  if (frame) frameAll();
  if (run) race(); else redraw();
  sayAnswer(lead);
}
const freeCrew = () => LETTERS.split("").findIndex((_, i) => !S.people.some(p => p.crew === i));
function add(station, name = "") {
  if (S.people.length >= MAX_PEOPLE) return;
  S.people.push({ station, name, crew: freeCrew() });
  S.pick = null; S.lost = 0;
}
function remove(p) {
  p.el?.remove(); p.row?.remove();
  S.people = S.people.filter(q => q !== p); S.pick = null; S.lost = 0;
  changed();
}
function move(p, station, opts) { p.station = station; S.pick = null; changed(opts); }

function syncTokens() {
  const box = $("tokens");
  for (const el of [...box.children]) if (!S.people.some(p => p.el === el)) el.remove();
  for (const p of S.people) {
    if (!p.el) {
      p.el = document.createElement("button");
      p.el.className = "token";
      p.el.innerHTML = badge(p.crew, LETTERS[p.crew]) + `<span class="tip"></span>`;
      wireToken(p);
      box.append(p.el);
    }
    p.el.querySelector(".tip").textContent = nameOf(p.station);
    p.el.setAttribute("aria-label", `${tag(p)}, from ${nameOf(p.station)}. Arrow keys move to the next station, Delete removes.`);
  }
}

function wireToken(p) {
  let start = null;
  const point = e => { const b = $("stage").getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  p.el.addEventListener("pointerdown", e => {
    if (e.button) return;
    e.stopPropagation();
    p.el.setPointerCapture(e.pointerId);
    const [x, y] = point(e), [sx, sy] = map.at(p.station);
    start = { x, y, dx: sx - x, dy: sy - y, moved: false, was: p.station };
  });
  p.el.addEventListener("pointermove", e => {
    if (!start) return;
    const [x, y] = point(e);
    if (!start.moved && Math.hypot(x - start.x, y - start.y) < 6) return;
    if (!start.moved) { start.moved = true; p.el.classList.add("drag"); }
    const { station } = map.nearest(x + start.dx, y + start.dy);
    if (station !== p.station) move(p, station, { frame: false });
  });
  const done = cancel => () => {
    if (!start) return;
    const s = start; start = null;
    p.el.classList.remove("drag");
    if (cancel && s.moved) return move(p, s.was, { frame: false });
    if (s.moved) { frameAll(); if (narrow.matches) $("panel").scrollTo({ top: 0 }); } else openAdder(p);
  };
  p.el.addEventListener("pointerup", done(false));
  p.el.addEventListener("pointercancel", done(true));
  p.el.addEventListener("click", e => { if (e.detail === 0) openAdder(p); });   // keyboard
  p.el.addEventListener("keydown", e => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
    if (d) { e.preventDefault(); move(p, core.neighbour(net.stations, p.station, ...d)); }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); remove(p); (S.people[0]?.el || $("panel")).focus(); }
  });
}

// Tapping a station adds someone there, or once there is an answer, tries it.
function tap(x, y) {
  const { station, px } = map.nearest(x, y);
  if (px > 28) return;
  if (S.people.length < core.MIN_PEOPLE) { add(station); return changed({ run: S.people.length === core.MIN_PEOPLE }); }
  S.pick = station === result.best.station ? null : station;
  changed({ frame: false });
}

function wireStage() {
  const stage = $("stage"), touches = new Map();
  let moved = 0, before = null;
  const spot = e => { const b = stage.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  map.canvas.addEventListener("pointerdown", e => {
    map.canvas.setPointerCapture(e.pointerId);
    cancelAnimationFrame(frameAll.id);
    if (!touches.size) moved = 0; else moved = 99;
    touches.set(e.pointerId, spot(e)); before = null;
  });
  map.canvas.addEventListener("pointermove", e => {
    if (!touches.has(e.pointerId)) return;
    const [ox, oy] = touches.get(e.pointerId), [x, y] = spot(e);
    touches.set(e.pointerId, [x, y]);
    moved += Math.hypot(x - ox, y - oy);
    if (touches.size === 1) { if (moved > 6) map.clamp({ ...map.view, x: map.view.x - (x - ox) / map.view.k, y: map.view.y - (y - oy) / map.view.k }); }
    else {
      const [a, b] = [...touches.values()], now = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 };
      if (before) {
        map.clamp({ ...map.view, x: map.view.x - (now.x - before.x) / map.view.k, y: map.view.y - (now.y - before.y) / map.view.k });
        map.zoom(now.d / before.d, now.x, now.y);
      }
      before = now;
    }
    redraw();
  });
  const up = e => { if (!touches.delete(e.pointerId)) return; before = null; if (e.type === "pointerup" && moved < 7) tap(...spot(e)); };
  map.canvas.addEventListener("pointerup", up);
  map.canvas.addEventListener("pointercancel", up);
  stage.addEventListener("wheel", e => { e.preventDefault(); cancelAnimationFrame(frameAll.id); map.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0016)), ...spot(e)); redraw(); }, { passive: false });
  $("zoomIn").onclick = () => { map.zoom(1.5); redraw(); };
  $("zoomOut").onclick = () => { map.zoom(1 / 1.5); redraw(); };
  $("zoomFit").onclick = () => frameAll();
  $("replay").onclick = () => { frameAll(); race(); };
  let size = "";
  new ResizeObserver(() => {
    const now = [stage.clientWidth, stage.clientHeight].join();
    if (now === size) return;
    size = now; map.resize(); frameAll(false); paint();
  }).observe(stage);
}

// ---------- adding people ----------

let moving = null, hits = [], cursor = 0, added = 0;
const recent = {
  get() { try { return JSON.parse(localStorage.getItem("fairground-recent") || "[]").filter(n => typeof n === "string"); } catch { return []; } },
  add(name) { try { localStorage.setItem("fairground-recent", JSON.stringify([name, ...this.get().filter(n => n !== name)].slice(0, 6))); } catch { /* private window */ } },
};

function openAdder(p = null) {
  moving = p; added = 0;
  $("adderTitle").textContent = p ? `Where is ${tag(p)} coming from?` : "Where is everyone coming from?";
  $("q").value = "";
  chips(); find();
  $("adder").showModal(); $("q").focus();
}
function closeAdder() { if ($("adder").open) $("adder").close(); }

function chips() {
  const n = S.people.length;
  $("chips").innerHTML = moving ? "" : S.people.map((p, i) => `<li><button type="button" data-i="${i}" aria-label="Remove ${esc(tag(p))}, ${esc(nameOf(p.station))}">${badge(p.crew, LETTERS[p.crew])}${esc(p.name || nameOf(p.station))} <span aria-hidden="true">&times;</span></button></li>`).join("");
  const done = $("adderDone");
  done.textContent = moving || n < core.MIN_PEOPLE ? "Close" : "Find our place";
  done.dataset.ready = String(!moving && n >= core.MIN_PEOPLE);
  const full = !moving && n >= MAX_PEOPLE;
  $("q").disabled = full;
  $("q").placeholder = moving ? `Now ${nameOf(moving.station)}` : n ? "Type the next station" : "Type a station";
  if (full) { $("adderNote").textContent = `That's all ${MAX_PEOPLE} places taken.`; done.focus(); }
}
function find() {
  const q = $("q").value.trim();
  const slugs = new Map(net.stations.map((s, i) => [s.name, i]));
  hits = q ? core.search(net.stations, q) : recent.get().map(n => slugs.get(n)).filter(i => i !== undefined);
  cursor = 0;
  if (S.people.length < MAX_PEOPLE || moving) $("adderNote").textContent = q && !hits.length
    ? `No station here matches “${q}”. ${covers}`
    : q ? "" : hits.length ? "Used before on this device." : "Two or three letters are enough.";
  showHits();
}
function showHits() {
  const q = $("q").value.trim();
  $("hits").innerHTML = hits.map((s, i) => {
    const x = net.stations[s], lines = x.lines.map(l => net.lines[l].name.replace(/ line$/, ""));
    return `<li role="option" id="hit${i}" data-s="${s}" aria-selected="${!!q && i === cursor}">${esc(x.name)}<small>${esc(lines.join(", "))}</small></li>`;
  }).join("");
  $("q").setAttribute("aria-expanded", String(hits.length > 0));
  if (q && hits.length) $("q").setAttribute("aria-activedescendant", "hit" + cursor); else $("q").removeAttribute("aria-activedescendant");
}
function choose(s) {
  recent.add(nameOf(s));
  if (moving) { const p = moving; closeAdder(); return move(p, s, { run: true }); }
  add(s); added++;
  $("q").value = "";
  solve(); syncTokens(); render(); stopRace(); keepLink(); redraw();
  chips(); find();
  say(`Added ${nameOf(s)}. ${S.people.length} so far.`);
}

function wireAdder() {
  document.querySelectorAll("[data-add]").forEach(b => { b.onclick = () => openAdder(); });
  $("q").addEventListener("input", find);
  $("q").addEventListener("keydown", e => {
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && hits.length) {
      e.preventDefault();
      cursor = (cursor + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % hits.length;
      showHits();
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if ($("q").value.trim()) { if (hits.length) choose(hits[cursor]); } else closeAdder();
    }
    if (e.key === "Backspace" && !$("q").value && !moving && S.people.length) { dropLast(); }
  });
  const dropLast = () => { remove(S.people.at(-1)); chips(); find(); };
  // Keep the keyboard up on a phone between one person and the next.
  $("hits").addEventListener("pointerdown", e => e.preventDefault());
  $("hits").addEventListener("click", e => { const li = e.target.closest("li"); if (li) { choose(+li.dataset.s); if ($("adder").open) $("q").focus(); } });
  $("chips").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    remove(S.people[+b.dataset.i]); chips(); find(); $("q").disabled = false; $("q").focus();
  });
  $("adderForm").addEventListener("submit", e => e.preventDefault());
  $("adderDone").onclick = closeAdder;
  $("adder").addEventListener("click", e => { if (e.target === $("adder")) { const b = $("adder").getBoundingClientRect(); if (e.clientX > b.right) closeAdder(); } });
  $("adder").addEventListener("close", () => {
    if (added) { added = 0; changed({ run: true }); if (result) { $("panel").scrollTo({ top: 0 }); $("panel").focus({ preventScroll: true }); } }
  });
}

// ---------- sharing ----------

async function share() {
  const url = location.origin + location.pathname + core.writeLink(S, net.stations, true);
  const several = S.pick === null && result.group.length > 1;
  const text = several ? `Good places to meet: ${listed(result.group.map(g => nameOf(g.station)), "or")}. The longest journey should be about ${inWords(spanAll(Math.max(...result.group.map(g => g.worst))))} on a weekday morning.`
    : `${nameOf(result.place)}: the longest journey should be about ${inWords(spanAll(result.now.worst))} on a weekday morning.`;
  const button = $("shareBtn"), flash = m => { button.textContent = m; say(m); setTimeout(() => { button.textContent = "Share this"; }, 2500); };
  if (navigator.share && matchMedia("(pointer: coarse)").matches) {
    try { await navigator.share({ title: "Fair Ground", text, url }); return; } catch (e) { if (e.name === "AbortError") return; }
  }
  try { await navigator.clipboard.writeText(url); flash("Link copied"); }
  catch { prompt("Copy this link", url); }
}

function about() {
  const { apart, learned, test } = net.about, all = test.groups.at(-1), ours = all.rules["Fair Ground"], [small, big] = test.groups;
  const row = ([k, name]) => { const x = all.rules[k]; return x ? `<tr><th scope="row">${name}</th><td>${x.same}%</td><td>${x.near}%</td><td>${x.extra}</td></tr>` : ""; };
  const fixed = Object.keys(all.rules).at(-1), rows = [["Fair Ground", "Fair Ground"], ["Nearest for the furthest person", "Nearest to whoever is furthest away"], ["Nearest to the middle", "Nearest the middle"], ["Always Liverpool Street", "Always Liverpool Street"], [fixed, `${fixed}, the best fixed answer`]];
  const { friday, saturday, monday } = test.later, on = d => d.groups.at(-1).rules, us = "Fair Ground";
  $("about").innerHTML = `<p>They are estimates. A model of the network learned from ${learned.toLocaleString("en-GB")} journeys in TfL's journey planner, for a weekday arrival at 9am.</p>
<p>It was tested on journeys it had never seen, from ${test.homes} stations to ${test.places} meeting places. One journey was out by ${test.minutes.ours.mean} minutes on average, and within ${give()} minutes ${test.inside}% of the time.</p>
<p>Then random groups of two to eight chose between those places. This is how often each way of choosing found the fairest by TfL's own times, how often it came within ${core.CLOSE} minutes, and how many minutes it added to the longest journey on average.</p>
<table><thead><tr><th scope="col">Way of choosing</th><th scope="col">Fairest</th><th scope="col">Within ${core.CLOSE}</th><th scope="col">Added</th></tr></thead><tbody>${rows.map(row).join("")}</tbody></table>
<p>Bigger groups are harder: ${small.rules["Fair Ground"].near}% within ${core.CLOSE} minutes for two or three people, ${big.rules["Fair Ground"].near}% for four or more. The good places listed included the real fairest ${all.group.held}% of the time.</p>
<p><b>This page chooses from all ${test.wide.stations} stations, not ${test.places}, which is harder.</b> There it probably finds the very fairest roughly ${Math.round(test.wide.same / 5) * 5}% of the time and adds about ${Math.round(test.wide.extra)} minutes. That is an estimate from the test's errors, not a measurement.</p>
<p>Five averages on the same rail map pick as well as this model does. Its detail is only there for closer times: out by ${test.minutes.ours.mean} minutes, against ${test.minutes.five.mean}.</p>
<p>The longest journey usually ran ${big.usual} minutes over the estimate in groups of four or more, so its range leans late. Checked on other stations, that range held ${big.lateHolds}% of the time.</p>
<p><b>Friday evening works as well as Monday morning.</b> The times are learned from Monday mornings only, then tested on TfL's times for arriving at 7:30pm on Friday 15 January 2027. Choosing between 16 places, it came within ${core.CLOSE} minutes of the fairest ${on(friday)[us].near}% of the time, against ${on(monday)[us].near}% on the Monday. The place nearest the middle managed ${on(friday)["Nearest to the middle"].near}%.</p>
<p><b>A disrupted Saturday doesn't.</b> For 2pm on Saturday 30 January 2027 it managed ${on(saturday)[us].near}% and added ${on(saturday)[us].extra} minutes, no clear improvement on the place nearest the middle. The Central, Piccadilly, Mildmay and Waterloo &amp; City lines had planned work, and this page doesn't know about closures. Ordinary Saturdays, Sundays, late nights and last trains weren't tested.</p>
<p><b>Fairest</b> means the shortest longest journey, then the least total. <b>Least total</b> adds everyone's minutes together. Suggestions are at least ${core.APART_KM} km apart. Brighter lamps on the map are better places by whichever you've picked. A journey runs from the street at one station to the street at the other.</p>`;
}

// ---------- start ----------

async function start() {
  try {
    const r = await fetch("data/fairground.json");
    if (!r.ok) throw new Error(r.status);
    net = await r.json();
  } catch {
    $("intro").querySelector("p").textContent = "The journey times didn't load. Check your connection and reload the page.";
    document.querySelectorAll("#intro button").forEach(b => { b.hidden = true; });
    return;
  }
  graph = core.buildGraph(net);
  map = new NightMap($("map"), net);
  wireStage(); wireAdder(); about();
  for (const b of $("modes").children) b.onclick = () => { S.mode = b.dataset.mode; S.pick = null; changed(); };
  $("group").onclick = $("otherList").onclick = e => { const b = e.target.closest("button"); if (b) { S.pick = +b.dataset.station === result.best.station ? null : +b.dataset.station; changed(); if (e.currentTarget.id === "otherList") $("panel").scrollTo({ top: 0 }); } };
  $("back").onclick = () => { S.pick = null; changed(); $("panel").focus({ preventScroll: true }); };
  $("nameFields").addEventListener("input", e => {
    S.people[+e.target.dataset.i].name = core.cleanName(e.target.value); syncTokens(); render();
  });
  $("shareBtn").onclick = share;
  $("example").onclick = () => {
    for (const n of ["Brixton", "Walthamstow Central", "Hampstead", "Greenwich"]) add(net.stations.findIndex(s => s.name === n));
    changed({ run: true }); $("panel").focus({ preventScroll: true });
  };
  const open = () => {
    const link = core.readLink(location.hash, net.stations);
    S.people.forEach(p => { p.el?.remove(); p.row?.remove(); });
    S.people = []; S.mode = link.mode; S.pick = null;
    link.people.forEach(p => add(p.station, p.name));
    S.pick = link.pick; S.lost = link.dropped;
    changed({ run: true, lead: lostText() });
  };
  addEventListener("hashchange", open);
  still.addEventListener("change", settleNow);
  document.fonts?.ready.then(() => { map.lengths = {}; redraw(); });
  open();
}
start();
