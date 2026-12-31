// Interface for the shared ("Living together") mode. Fetched the first time it
// is opened, so a single-destination visit does not pay for it. All scoring and
// wording comes from shared.js; this file only draws.
import {
  BUDGET_MAX, coverage, duration, EXTRA, explain, HOMES, isTime, LIMIT, MAX_DAYS, MAX_PEOPLE, MAX_PINS, rankAreas,
  sharedHash, SOLD, splitText, strayText, tradeText, tripTime,
} from "./shared.js";
import { costNote, figure, justOver, justOverText, nearestText, outText, readBudget, shareText } from "./home.js";
import {
  classes, DEFAULT_WEIGHTS, formatValue, MAX_WEIGHT, minWeight, seatShare, steadyText, WEIGHT_WORDS, whyText,
} from "./mix.js";

const NAMES = ["A", "B", "C"];
const PAGE = 10;               // cards shown before "Show more"
const BADGES = 5;              // ranks drawn on the map
const BAR_MAX = 80;            // minutes at full bar width, the same on every card
const PATCHY = 0.5;            // below this share, a direct ride or a district outline is only partly covered
const SHADE = 0.68;            // matches .leaflet-shade-pane
const OUT = "#aab4c0";         // breaks the rule in force
// Viridis steps, as in the single view: lightness falls all the way, so order
// survives colour blindness and greyscale. Yellow is always the better end.
const VIRIDIS = ["#fde725", "#5ec962", "#21918c", "#3b528b", "#440154"];
const FIXED = {
  average: {
    title: "Average trip between you", steps: [30, 35, 40, 45, 55],
    colors: ["#fde725", "#7ad151", "#22a884", "#2a788e", "#414487", "#440154"],
    labels: ["<30 min", "30-35", "35-40", "40-45", "45-55", "55+"],
  },
  gap: {
    title: "Gap between your weekly travel", steps: [30, 60, 120, 180],
    colors: VIRIDIS, labels: ["<30 min", "30-60", "1-2 h", "2-3 h", "3 h+"],
  },
  trip: { steps: [20, 30, 40, 50], colors: VIRIDIS, labels: ["<20 min", "20-30", "30-40", "40-50", "50+"] },
  // Steps count down from 100, so the first class is 80% and over.
  percent: { steps: [20.5, 40.5, 60.5, 80.5], colors: VIRIDIS, labels: ["80-100%", "60-79", "40-59", "20-39", "0-19"] },
  match: { title: "Best match", steps: [11, 26, 51, 76], colors: VIRIDIS, labels: ["1st-10th", "11-25", "26-50", "51-75", "76+"] },
};
const range = (from, to, step) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);

export function createShared(ctx) {
  const { L, map, BASE, MANIFEST, esc, areaOf } = ctx;
  const PLACES = ctx.places || { layers: [] }, COSTS = PLACES.layers.filter(l => l.cost), LAYERS = PLACES.layers.filter(l => !l.cost);
  // The one cost you are weighing: rent for a size of home, or a sale price.
  const costLayer = () => COSTS.find(l => l.id === self.state.home);
  const FOLDED = ["walk", "lines", "zone"];   // sliders kept under "More"
  const $ = id => document.getElementById(id);
  document.head.insertAdjacentHTML("beforeend", '<link rel="stylesheet" href="shared.css">');

  const dest = id => MANIFEST.find(m => m.id === id);
  const shortName = id => dest(id).name.replace(/ station$/, "");
  const data = {};             // destination id -> district times
  const shade = {};            // district code -> shaded polygon
  const marks = L.layerGroup(), badges = L.layerGroup(), shading = L.layerGroup();
  let result = null, byCode = {}, shown = PAGE;
  const opened = new Set();    // cards whose reasons are unfolded

  // Everything that can be weighed. "of" reads it from a scored area.
  const showFigure = (l, a) => { const f = figure(l, a.code); return f.text ?? formatValue(f.value, l.unit); };
  const CRITERIA = [
    { id: "total", ask: "Short trips", better: "low", of: a => a.total, show: a => (isTime(a.average) ? `${duration(a.total)} a week` : "no route") },
    { id: "gap", ask: "An even split", better: "low", of: a => a.gap, show: a => (isTime(a.average) ? `${duration(a.gap)} apart` : "no route") },
    { id: "seat", ask: "No changes needed", label: "Trips with no change", unit: "%", better: "high", of: a => a.seat, show: a => formatValue(a.seat, "%") },
    ...(COSTS.length ? [{
      id: "cost", better: "low", unit: "£",
      get layer() { return costLayer(); }, get ask() { return costLayer().ask; }, get label() { return costLayer().label; },
      of: a => a.place[self.state.home], show: a => showFigure(costLayer(), a),
    }] : []),
    ...LAYERS.map(l => ({ ...l, layer: l, of: a => a.place[l.id], show: a => showFigure(l, a) })),
  ].sort((a, b) => FOLDED.includes(a.id) - FOLDED.includes(b.id));
  const FACTS = CRITERIA.filter(c => c.unit);   // what is known about a place, beyond the trips
  const criterion = id => CRITERIA.find(c => c.id === id);
  const asked = id => { const t = criterion(id).ask; return t[0].toLowerCase() + t.slice(1); };
  const areaTag = l => (l.area === "postcode district" ? "" : l.area);

  const first = ctx.state.dest?.id || MANIFEST[0].id;
  const self = {
    state: {
      people: [first, MANIFEST.find(m => m.id !== first).id].map(id => ({ id, days: MAX_DAYS, extra: 0, limit: 0 })),
      rank: "mix", weights: { ...DEFAULT_WEIGHTS, ...(COSTS.length ? { cost: 2 } : {}) }, home: HOMES[1], budget: 0, lost: [], central: false, by: "", pins: [],
    },
  };
  // The people behind the result on screen. While a new destination loads, or if
  // it fails to, this differs from self.state.people, which the controls show.
  let drawn = self.state.people;
  const names = () => NAMES.slice(0, drawn.length);

  const partial = {};
  for (const [code, d] of Object.entries(BASE.districts)) {
    partial[code] = coverage(d.rings, BASE.boundaries[code]?.map(p => p.map(r => r.map(([lat, lng]) => [lng, lat])))) < PATCHY;
    // Only shade what was sampled: a district cut off by the edge of the map
    // would otherwise be painted whole on the strength of one or two points.
    const shape = partial[code] ? d.rings.map(r => [r.map(([lng, lat]) => [lat, lng])]) : ctx.geometry(d);
    shade[code] = L.polygon(shape, { pane: "shade", interactive: false, weight: 1, color: "#fff", opacity: 1, fillOpacity: 0 }).addTo(shading);
  }

  // ---------- controls ----------
  const panel = $("shared");
  panel.innerHTML = `
    <div id="people" role="group" aria-label="Who goes where, and how often"></div>
    <div class="who home" id="home"${COSTS.length ? "" : " hidden"}><span class="chip" aria-hidden="true">£</span>
      <select id="homeType" aria-label="The home you would share">${[["rent", "Rent"], ["buy", "Buy"]].map(([kind, verb]) => `<optgroup label="${verb}">${COSTS.filter(l => l.cost === kind).map(l =>
        `<option value="${l.id}">${verb} ${{ rentone: "a 1-bed", renttwo: "a 2-bed", rentthree: "a 3-bed", rentfour: "a 4-bed+", flat: "a flat", house: "a house" }[l.id]}</option>`).join("")}</optgroup>`).join("")}</select>
      <div class="also"><label>up to £ <input id="budget" inputmode="numeric" autocomplete="off" placeholder="no limit"></label><span id="budgetNote"></span></div></div>
    <div class="row" style="margin-top:8px"><button class="text" id="addPerson">Add a third person</button><button class="share" id="copyLink">Share this</button></div>
    <div class="link" id="linkBox" hidden><input id="linkText" readonly aria-label="Link to this view" class="mini"></div>
    <div id="lost"></div>
    <div class="seg" role="group" aria-label="Rank districts by">
      <button data-rank="mix">Weigh it up</button><button data-rank="total">Shortest total</button><button data-rank="fair">Fairest split</button>
    </div>
    <div id="dockSlot"></div>
    <label class="check"><input type="checkbox" id="central"> Include the City and West End</label>`;
  const narrow = globalThis.matchMedia?.("(max-width: 760px)");
  $("map").insertAdjacentHTML("afterend", `<section class="dock" id="dock" aria-label="What matters to you"><details${narrow?.matches ? "" : " open"}><summary><span>What matters to you<small id="weighed"></small></span></summary>
    <div id="weights"></div><p class="heed" id="weighNote"></p></details></section>`);
  $("legendTitle").insertAdjacentHTML("beforebegin", '<label class="by">Colour by <select id="by"></select></label>');
  $("cards").insertAdjacentHTML("beforebegin", '<p class="heed" id="heed"></p>');
  $("cards").insertAdjacentHTML("afterend", '<div id="after"></div>');

  // The priorities sit on the map where there is room, and right under it on a phone.
  const placeDock = () => (narrow.matches ? $("dockSlot").append($("dock")) : $("map").after($("dock")));
  if (narrow) { placeDock(); narrow.addEventListener("change", () => { placeDock(); if (result && ctx.state.mode === "shared") paint(); }); }

  const slider = c => `<div class="weight" data-w="${c.id}">
    <label for="w-${c.id}">${c.id === "cost" ? "" : esc(c.ask)}</label>
    <input type="range" id="w-${c.id}" data-weight="${c.id}" min="${minWeight(c.id)}" max="${MAX_WEIGHT}" step="1">
    <output for="w-${c.id}"></output></div>`;
  const folded = CRITERIA.filter(c => FOLDED.includes(c.id));
  $("weights").innerHTML = CRITERIA.filter(c => !FOLDED.includes(c.id)).map(slider).join("")
    + (folded.length ? `<details class="more-weights" id="moreWeights"><summary>Stations and fares</summary>${folded.map(slider).join("")}</details>` : "");
  function drawWeights() {
    const w = self.state.weights;
    document.querySelectorAll("[data-w]").forEach(row => {
      const n = w[row.dataset.w] || 0, input = row.querySelector("input");
      input.value = n;
      input.setAttribute("aria-valuetext", WEIGHT_WORDS[n]);
      row.querySelector("output").textContent = WEIGHT_WORDS[n];
      row.classList.toggle("off", !n);
    });
    if (COSTS.length) {
      const l = costLayer(), renting = l.cost === "rent";
      document.querySelectorAll('label[for="w-cost"]').forEach(el => { el.innerHTML = `${esc(l.ask)}<small>${renting ? "borough average" : "district median"}</small>`; });
      $("homeType").value = l.id;
      if (document.activeElement !== $("budget")) $("budget").value = self.state.budget ? self.state.budget.toLocaleString("en-GB") : "";
      $("budget").setAttribute("aria-label", renting ? "Most you would pay in rent a month, together, in pounds" : "Most you would pay for the home, in pounds");
      $("budgetNote").textContent = shareText(self.state.budget, self.state.people.length, renting) || (renting ? "a month, together" : "");
    }
    if (folded.some(c => w[c.id] > 0)) $("moreWeights").open = true;   // nothing that counts stays hidden
    $("central").checked = self.state.central;
    $("weighed").textContent = CRITERIA.filter(c => w[c.id] > 0).map((c, i) => (i ? asked(c.id) : c.ask)).join(", ");   // read while folded
    $("dock").hidden = self.state.rank !== "mix";
  }
  $("weights").addEventListener("input", ev => {
    const id = ev.target.dataset.weight;
    if (id) { self.state.weights[id] = Number(ev.target.value); self.update(); }
  });
  $("homeType").onchange = ev => {
    const was = costLayer().cost;
    self.state.home = ev.target.value;
    if (costLayer().cost !== was) self.state.budget = 0;   // a monthly rent is no price limit
    self.update();
  };
  $("budget").onchange = ev => { self.state.budget = readBudget(ev.target.value, BUDGET_MAX); ev.target.value = self.state.budget ? self.state.budget.toLocaleString("en-GB") : ""; self.update(); };
  $("central").onchange = ev => { self.state.central = ev.target.checked; self.update(); };
  $("by").onchange = ev => { self.state.by = ev.target.value; paint(); saveURL(); };

  function drawPeople() {
    const people = self.state.people;
    $("people").innerHTML = people.map((p, i) => `<div class="who${people.length > 2 ? " three" : ""}">
      <span class="chip c${i}" aria-hidden="true">${NAMES[i]}</span>
      <select data-dest="${i}" aria-label="Person ${NAMES[i]} commutes to">${MANIFEST.map(m =>
        `<option value="${esc(m.id)}"${m.id === p.id ? " selected" : ""}>${esc(shortName(m.id))}</option>`).join("")}</select>
      <select data-days="${i}" aria-label="Days a week person ${NAMES[i]} goes in">${Array.from({ length: MAX_DAYS }, (_, d) =>
        `<option value="${d + 1}"${d + 1 === p.days ? " selected" : ""}>${d + 1} day${d ? "s" : ""}</option>`).join("")}</select>
      ${people.length > 2 ? `<button class="mini x" data-drop="${i}" aria-label="Remove person ${NAMES[i]}">&times;</button>` : ""}
      <div class="also"><label>+ <select data-extra="${i}" aria-label="Minutes person ${NAMES[i]} travels on from the station to their desk">${range(EXTRA.min, EXTRA.max, EXTRA.step).map(m =>
        `<option value="${m}"${m === (p.extra || 0) ? " selected" : ""}>${m} min</option>`).join("")}</select> to the desk</label>
      <label>max <select data-limit="${i}" aria-label="Longest trip person ${NAMES[i]} would accept">${[0, ...range(LIMIT.min, LIMIT.max, LIMIT.step)].map(m =>
        `<option value="${m}"${m === (p.limit || 0) ? " selected" : ""}>${m ? `${m} min` : "any"}</option>`).join("")}</select></label></div>
    </div>`).join("");
    $("addPerson").hidden = people.length >= Math.min(MAX_PEOPLE, MANIFEST.length);
  }

  function peopleChanged(refocus) {
    drawPeople();
    panel.querySelector(refocus)?.focus();
    return refresh();
  }
  // Load anything new, then redraw. A newer change cancels an older one, and a
  // failed download goes back to the people on screen.
  let turn = 0;
  async function refresh() {
    const mine = ++turn;
    let failed;
    try {
      await load();
    } catch (e) {
      if (mine !== turn) return;
      failed = self.state.people.filter(p => !data[p.id]).map(p => shortName(p.id)).join(" and ");
      self.state.people = drawn.map(p => ({ ...p }));
      drawPeople();
    }
    if (mine !== turn || ctx.state.mode !== "shared") return;
    drawMarks(); self.update();
    if (failed) $("people").insertAdjacentHTML("beforeend", `<p class="err" role="alert">Could not load ${esc(failed)}, so nothing has changed. Pick it again to retry.</p>`);
  }
  const load = (people = self.state.people) => Promise.all(people.map(async p => { data[p.id] = (await ctx.loadDest(p.id)).districts; }));

  panel.addEventListener("change", ev => {
    const people = self.state.people, { dest: d, days, extra, limit } = ev.target.dataset;
    if (extra !== undefined) { people[extra].extra = Number(ev.target.value); self.update(); }
    if (limit !== undefined) { people[limit].limit = Number(ev.target.value); self.update(); }
    if (days !== undefined) { people[days].days = Number(ev.target.value); self.update(); }
    if (d !== undefined) {
      // Picking someone else's destination swaps the two. The minutes on to the
      // desk belong to the old workplace, so they go back to none.
      const other = people.find((p, i) => i !== Number(d) && p.id === ev.target.value);
      if (other) other.id = people[d].id;
      people[d].id = ev.target.value;
      people[d].extra = 0;
      if (other) other.extra = 0;
      peopleChanged(`[data-dest="${d}"]`);
    }
  });
  panel.addEventListener("click", ev => {
    const { drop, rank } = ev.target.dataset;
    if (rank) { self.state.rank = rank; self.update(); }
    if (drop !== undefined) { self.state.people.splice(drop, 1); peopleChanged("#addPerson"); }
  });
  $("addPerson").onclick = () => {
    const people = self.state.people;
    people.push({ id: MANIFEST.find(m => !people.some(p => p.id === m.id)).id, days: MAX_DAYS, extra: 0, limit: 0 });
    peopleChanged(`[data-dest="${people.length - 1}"]`);
  };
  $("copyLink").onclick = async () => {
    // A phone has a share sheet; elsewhere the link goes to the clipboard.
    if (narrow?.matches && navigator.share) {
      try { return await navigator.share({ title: document.title, url: location.href }); } catch (e) { if (e.name === "AbortError") return; }
    }
    try {
      await navigator.clipboard.writeText(location.href);
      $("copyLink").textContent = "Link copied";
      say("Link copied");
      setTimeout(() => { $("copyLink").textContent = "Share this"; }, 2000);
    } catch (e) {   // clipboard blocked: show the link, selected, to copy by hand
      $("linkBox").hidden = false;
      $("linkText").value = location.href;
      $("linkText").select();
    }
  };

  let sayTimer;
  function say(text) {   // one message, after things settle
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => { $("live").textContent = text; }, 400);
  }

  // ---------- map ----------
  const icon = (cls, text, size) => L.divIcon({ className: "", html: `<div class="place ${cls}">${text}</div>`, iconSize: [size, size] });
  function drawMarks() {
    const where = self.state.people.map(p => shortName(p.id)).join(" and ");
    document.title = `London Commute Map: ${where}`;
    map.getContainer().setAttribute("aria-label", `Map of areas for commutes to ${where}`);
    marks.clearLayers();
    self.state.people.forEach((p, i) => {
      const m = dest(p.id);
      L.marker([m.lat, m.lng], { icon: icon(`c${i}`, NAMES[i], 28), keyboard: false, zIndexOffset: 1000 })
        .bindTooltip(`${NAMES[i]}: ${esc(m.name)}`, { className: "tip" }).addTo(marks);
    });
  }
  // Rank numbers for the leading areas. One that would cover a better one, or a
  // destination, is left out until there is room.
  function drawBadges() {
    badges.clearLayers();
    if (!result) return;
    const taken = self.state.people.map(p => map.latLngToLayerPoint([dest(p.id).lat, dest(p.id).lng]));
    for (const code of self.state.pins) {   // pinned places carry their name
      const at = shade[code].getBounds().getCenter();
      taken.push(map.latLngToLayerPoint(at));
      L.marker(at, { icon: L.divIcon({ className: "", html: `<div class="flag">${esc(byCode[code].name)}</div>`, iconSize: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: 500 }).addTo(badges);
    }
    for (const a of result.ranked.slice(0, BADGES)) {
      const at = shade[a.code].getBounds().getCenter(), pt = map.latLngToLayerPoint(at);
      if (taken.some(t => t.distanceTo(pt) < 26)) continue;
      taken.push(pt);
      L.marker(at, { icon: icon("num", a.rank, 24), interactive: false, keyboard: false }).addTo(badges);
    }
  }

  // What the map is coloured by: { title, colors, labels, of(area) -> colour index or -1 }.
  function scale() {
    const by = self.state.by || { mix: "match", total: "total", fair: "gap" }[self.state.rank];
    const step = (s, of) => ({ ...s, of: a => { const v = of(a); return Number.isFinite(v) ? s.steps.filter(x => v >= x).length : -1; } });
    if (by === "match") return step(FIXED.match, a => a.rank);
    if (by === "total") return step(FIXED.average, a => a.average);
    if (by === "gap") return step(FIXED.gap, a => a.gap);
    const who = "abc".indexOf(by);
    if (who >= 0 && who < drawn.length) return step({ ...FIXED.trip, title: `${NAMES[who]}'s trip` }, a => (isTime(a.times[who]) ? a.times[who] : NaN));
    const sold = SOLD.includes(by) && layerOf(by);
    const c = sold ? { ...sold, layer: sold, of: a => a.place[by] } : criterion(by);
    if (!c?.unit) return step(FIXED.average, a => a.average);
    if (c.unit === "%") return { ...step(FIXED.percent, a => (Number.isFinite(c.of(a)) ? 100 - c.of(a) : NaN)), title: c.label };
    const { groups, groupOf } = classes(Object.values(byCode).map(c.of)), n = groups.length;
    const at = i => Math.round((c.better === "high" ? n - 1 - i : i) * (VIRIDIS.length - 1) / Math.max(1, n - 1));
    const order = groups.map((_, i) => (c.better === "high" ? n - 1 - i : i));
    const short = v => (c.unit === "£" ? (v >= 1e6 ? `£${(v / 1e6).toFixed(1)}m` : v >= 10000 ? `£${Math.round(v / 1000)}k` : `£${(v / 1000).toFixed(1)}k`) : `${v}`);
    return {
      thin: c.layer && (code => figure(c.layer, code).thin),
      title: c.label, colors: order.map(i => VIRIDIS[at(i)]),
      labels: order.map((i, k) => { const [lo, hi] = groups[i]; return (lo === hi ? short(lo) : `${short(lo)}-${short(hi).replace("£", "")}`.replace(/k(?=-.*k)/, "")) + (k === 0 && c.unit !== "£" ? (c.unit === "zone" ? "" : ` ${c.unit}`) : ""); }),
      of: a => { const v = c.of(a); return Number.isFinite(v) ? order.indexOf(groupOf(v)) : -1; },
    };
  }
  // A measure that is known to lean says so wherever it is being used, not only
  // in the source notes.
  const shorts = layers => [...new Set(layers.map(l => l?.short).filter(Boolean))].join(" ");
  const byLayer = () => (self.state.by === "cost" ? costLayer() : layerOf(self.state.by));
  function drawHeed() {
    const { rank, weights, budget } = self.state, weighed = LAYERS.filter(l => rank === "mix" && weights[l.id] > 0);
    $("weighNote").textContent = shorts(weighed.filter(l => FOLDED.includes(l.id)));
    $("heed").textContent = [...new Set([costNote(rank, weights, budget, costLayer()), ...[...weighed, byLayer()].map(l => l?.short), result.ranked.length ? justOverText(result.excluded.filter(a => justOver(a, budget)).length) : ""])].filter(Boolean).join(" ");
  }
  const lowerFirst = t => t.replace(/^[A-Z](?=[a-z]+\b)/, c => c.toLowerCase());   // but not "TfL"
  function drawBy() {
    const main = { mix: "your best match", total: "average trip", fair: "weekly gap" }[self.state.rank];
    const options = [["", main], ...(self.state.rank === "mix" ? [["total", "average trip"], ["gap", "weekly gap"]] : []),
      ...drawn.map((p, i) => ["abc"[i], `${NAMES[i]}'s trip to ${shortName(p.id)}`]), ...FACTS.map(l => [l.id, lowerFirst(l.label)]),
      ...SOLD.filter(id => layerOf(id) && id !== self.state.home).map(id => [id, `what a ${id} sold for`])];
    if (!options.some(([id]) => id === self.state.by)) self.state.by = "";
    $("by").innerHTML = options.map(([id, text]) => `<option value="${id}"${id === self.state.by ? " selected" : ""}>${esc(text)}</option>`).join("");
  }
  function paint() {
    drawBy(); drawHeed();
    const s = scale(), out = new Set(result.excluded.map(a => a.code));
    for (const code in shade) {
      const i = s.of(byCode[code]), grey = out.has(code);
      shade[code].setStyle(grey ? { fillColor: OUT, fillOpacity: 0.28, opacity: 1 }
        : i >= 0 && s.thin?.(code) ? { fillColor: s.colors[i], fillOpacity: 0.4, opacity: 1 }   // pale: rests on little
        : i >= 0 ? { fillColor: s.colors[i], fillOpacity: 1, opacity: 1 } : { fillColor: OUT, fillOpacity: 0, opacity: 0 });
      ctx.highlight(code, false);
    }
    const pale = s.thin && Object.keys(shade).some(c => !out.has(c) && s.of(byCode[c]) >= 0 && s.thin(c)) ? "Pale: thin data. " : "";
    const why = new Set(result.excluded.flatMap(a => a.outs.map(o => o.why))), grey = [];
    if (why.has("limit")) grey.push("over someone's limit");
    if (why.has("budget")) grey.push("over your budget");
    if (why.has("far")) grey.push("adds too much to your average trip");
    if (why.has("central")) grey.push("City and West End left out");
    ctx.setLegend({
      title: s.title, colors: s.colors, labels: s.labels, opacity: SHADE,
      // A phone has room for what the plain areas mean, and no more.
      note: narrow?.matches ? `${grey.length ? `Grey: ${grey.join("; ")}. ` : ""}${pale}Clear: no figure.` : `${grey.length ? `Grey: ${grey.join("; ")}. ` : ""}${pale}Clear: not sampled, or no figure${ctx.state.route === "direct" ? " or direct ride" : ""}. One colour per district. ${shorts([byLayer()])}`.trim(),
    });
  }

  const mins = t => (isTime(t) ? `${t} min` : ctx.state.route === "direct" ? "no direct ride" : "no route");
  const label = a => `${esc(a.name)} <span class="code">${esc(areaOf(a.code).label)}</span>`;
  const isPinned = code => self.state.pins.includes(code);
  const pinButton = code => `<button class="pin" data-pin="${esc(code)}" aria-pressed="${isPinned(code)}"
    aria-label="Compare ${esc(byCode[code].name)} ${esc(areaOf(code).label)}">${isPinned(code) ? "Pinned" : "Pin"}</button>`;
  self.view = {
    style: code => isPinned(code) ? { color: "#0f172a", weight: 3, fillOpacity: 0 } : { color: "#33415566", weight: 1, fillOpacity: 0 },
    info: code => {
      const a = byCode[code];
      return `<b>${label(a)}</b><br>` + drawn.map((p, i) => `${NAMES[i]}, ${esc(shortName(p.id))}: <b>${mins(a.times[i])}</b>`).join("<br>");
    },
    popup: code => `${self.view.info(code)}${verdict(byCode[code])}${facts(byCode[code])}<div class="links" style="align-items:center">${pinButton(code)}${ctx.searchLinks({ code })}</div>`,
  };

  // ---------- list ----------
  function lacksText(a) { return `No figure for ${a.lacks.map(asked).join(" or ")}`; }
  const why = a => outText(a.outs, drawn.map((p, i) => ({ name: NAMES[i], limit: self.state.people[i]?.limit })),
    { home: self.state.home, figure: costLayer() && figure(costLayer(), a.code) });
  function verdict(a) {
    const text = a.lacks ? `Not placed. ${lacksText(a)}.`
      : a.outs ? `<b>Dropped out.</b> ${esc(why(a))}`
      : a.effects ? `<b>${a.rank}${a.tied ? "=" : ""} of ${result.ranked.length}.</b> ${esc(whyText(a, asked))}` : "";
    return text && `<p style="margin:6px 0 0">${text}</p>`;
  }
  // One fact: the figure, then what it rests on. Unsure ones look unsure.
  function fact(l, a, label = l.label) {
    const f = figure(l, a.code);
    return `<div class="fact${f.thin ? " thin" : ""}"><span>${esc(label)}</span> <b${f.value === undefined ? ' class="none"' : ""}>${f.text ?? formatValue(f.value, l.unit)}</b>${f.note ? ` <small>${esc(f.note)}</small>` : ""}</div>`;
  }
  const layerOf = id => PLACES.layers.find(l => l.id === id);
  function facts(a) {
    const home = costLayer(), { weights, rank, by } = self.state;
    const rest = LAYERS.filter(l => !FOLDED.includes(l.id) || (rank === "mix" && weights[l.id] > 0) || by === l.id);
    return `<div class="facts">${home ? fact(home, a) : ""}<div class="fact"><span>Trips with no change</span> <b>${formatValue(a.seat, "%")}</b></div>${rest.map(l => fact(l, a)).join("")}</div>`;
  }
  // Why it ranks here: points gained or lost against a typical district.
  function reasons(a) {
    if (!a.effects) return "";
    const top = Math.max(10, ...result.ranked.slice(0, shown).flatMap(x => x.effects.map(e => Math.abs(e.points))));
    return `<details class="reason"${opened.has(a.code) ? " open" : ""}><summary>${esc(whyText(a, asked))}</summary>
      ${a.effects.map(e => { const n = Math.round(e.points), c = criterion(e.id);
        return `<div class="r"><span>${esc(c.ask)}<br><b>${c.show(a)}</b></span><span class="axis"><i class="${n < 0 ? "down" : "up"}" style="width:${Math.abs(e.points) / top * 48}%"></i></span><span>${n > 0 ? "+" : n < 0 ? "\u2212" : ""}${Math.abs(n)}</span></div>`; }).join("")}
      <p>Match ${Math.round(a.match)} of 100. Bars show points gained or lost against a typical district. ${steadyText(a.range)}</p></details>`;
  }
  function notes(a) {
    const out = [];
    if (a.unbeaten) out.push(drawn.length > 2 ? "Nowhere is quicker for all of you" : "Nowhere is quicker for both of you");
    if (partial[a.code]) out.push("Only part of this district is on the map");
    if (BASE.districts[a.code].stray) out.push(strayText(BASE.districts[a.code].stray));
    else if (self.state.rank === "mix" && self.state.weights.cost > 0 && costLayer() && figure(costLayer(), a.code).thin) out.push("Its place rests on a thin cost figure");
    a.shares.forEach((s, i) => { if (ctx.state.route === "direct" && s < PATCHY) out.push(`Direct for ${NAMES[i]} from only ${Math.round(s * 100)}% of the area`); });
    return out.length ? `<div class="badges">${out.map(t => `<span class="badge">${t}</span>`).join("")}</div>` : "";
  }
  function card(a) {
    return `<div class="card s" data-code="${esc(a.code)}">
      <div class="head"><span class="rank">${a.rank}${a.tied ? "<small>=</small>" : ""}</span><button class="name" data-stop>${label(a)}</button>${pinButton(a.code)}</div>
      <div class="bars">${a.times.map((t, i) => `<span class="chip c${i}" role="img" aria-label="${NAMES[i]}, ${esc(shortName(drawn[i].id))}">${NAMES[i]}</span>
        <span class="bar"><i class="c${i}" style="width:${Math.min(100, t / BAR_MAX * 100)}%"></i></span><span>${t} min</span>`).join("")}</div>
      <div class="meta">${splitText(a.times, names())} ${duration(a.total)} a week between you, with a gap of ${duration(a.gap)}.</div>
      ${facts(a)}${notes(a)}${reasons(a)}<div class="links">${ctx.searchLinks(a)}</div></div>`;
  }
  // When the order changes, cards that stay slide from where they were.
  const still = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
  function moving(redraw) {
    const at = () => new Map([...$("cards").querySelectorAll(".card.s")].map(el => [el.dataset.code, el]));
    if (!still || still.matches) return redraw();
    const was = new Map([...at()].map(([code, el]) => [code, el.offsetTop]));
    redraw();
    if (!was.size) return;
    for (const [code, el] of at()) {
      const dy = was.has(code) ? was.get(code) - el.offsetTop : null;
      if (dy === 0) continue;
      el.animate(dy === null ? { opacity: [0, 1] } : { transform: [`translateY(${dy}px)`, "none"] },
        { duration: 320, easing: "cubic-bezier(.2,.8,.2,1)" });
    }
  }
  function drawCards() {
    const { ranked, unreachable, unplaced, closest } = result, box = $("cards"), n = ranked.length;
    $("listTitle").textContent = n ? `${n} district${n > 1 ? "s" : ""}, ${{ mix: "best match", total: "shortest total", fair: "fairest" }[self.state.rank]} first` : "No district works";
    const names_ = as => as.map(a => `${esc(a.name)} ${esc(areaOf(a.code).label)}`).join(", ");
    const left = n - shown;
    box.innerHTML = n ? ranked.slice(0, shown).map(card).join("") + (left > 0 ? `<button class="mini more" id="more">Show ${Math.min(PAGE, left)} more</button>` : "")
      : `<p class="loading-msg">${!result.excluded.length && !unplaced.length ? "Nowhere on the map has a direct ride for everyone. Try All routes."
        : result.excluded.length ? nearestText(closest) : "Nowhere has figures for everything you set."}</p>`;
    const line = a => `<p><b>${esc(a.name)} ${esc(areaOf(a.code).label)}.</b> ${esc(why(a))}</p>`;
    const near = a => justOver(a, self.state.budget);
    const gone = result.excluded.filter(a => !a.outs.some(o => o.why === "central")).sort((a, b) => near(b) - near(a)), central = result.excluded.length - gone.length;
    $("after").innerHTML = (gone.length ? `<details class="aside"><summary>${gone.length} dropped out, and why</summary>
        ${gone.slice(0, PAGE).map(line).join("")}${gone.length > PAGE ? `<button class="mini more" id="moreGone">Show the other ${gone.length - PAGE}</button><div id="goneRest" tabindex="-1" hidden>${gone.slice(PAGE).map(line).join("")}</div>` : ""}${central ? `<p>The ${central} City and West End districts you left out are not listed here.</p>` : ""}</details>` : "")
      + (unplaced.length ? `<details class="aside"><summary>${unplaced.length} not placed: no figure for something you set</summary>
        <p>We leave these out of the order instead of guessing. ${names_(unplaced)}.</p></details>` : "")
      + (unreachable.length ? `<details class="aside"><summary>${unreachable.length} left out: someone has ${ctx.state.route === "direct" ? "no direct ride" : "no route"}</summary><p>${names_(unreachable)}.</p></details>` : "")
      + sources;
  }
  const total = Object.keys(BASE.districts).length;
  const sources = `<details class="aside"><summary>Where the figures come from</summary>
    <p><b>Trips.</b> TfL Journey Planner, arriving 09:00 on a Monday, median per postcode district, plus any minutes you add to the desk. Open Government Licence v3.0.</p>
    <p><b>Trips with no change.</b> Share of your week's trips that have a single-seat ride within 10 minutes of the fastest route. Same source.</p>
    ${PLACES.failed ? "<p>The figures about each place could not be loaded. Reload to try again.</p>" : ""}
    ${PLACES.layers.map(l => `<p><b>${esc(l.label)}.</b> ${esc(l.method)} One figure per ${esc(l.area)}. ${Object.keys(l.values).length} of ${total} districts have one.${l.caveat ? ` ${esc(l.caveat)}` : ""}
      <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.publisher)}</a>, ${esc(l.licence)}. ${esc(l.period)}.</p>`).join("")}
    <p>Contains HM Land Registry data © Crown copyright and database right 2026. Contains OS data © Crown copyright and database rights 2026. Source: Office for National Statistics. All licensed under the Open Government Licence v3.0.</p>
    <p><b>Not here.</b> Night and step-free travel, bills, council tax, schools and crime. Nothing on this page takes them into account.</p></details>`;
  document.addEventListener("toggle", ev => {   // remember what is unfolded across redraws
    const code = ev.target.closest?.(".reason") && ev.target.closest(".card")?.dataset.code;
    if (code) ev.target.open ? opened.add(code) : opened.delete(code);
  }, true);

  // ---------- comparison ----------
  function drawCompare() {
    const pins = self.state.pins.map(c => byCode[c]), people = drawn;
    if (!pins.length) { $("compare").innerHTML = ""; return; }
    const out = new Set(result.excluded.map(a => a.code));
    // text(area) for each cell; the lowest value(area) in a row is ticked.
    const row = (head, value, text, better = "low") => {
      const vs = pins.map(value), ok = vs.filter(isFinite), low = better === "low" ? Math.min(...ok) : Math.max(...ok);
      const mark = ok.length > 1 && ok.some(v => v !== low);
      return `<tr><th scope="row">${head}</th>${pins.map((a, i) =>
        `<td${mark && vs[i] === low ? ' class="best"' : isFinite(vs[i]) ? "" : ' class="none"'}>${text(a)}</td>`).join("")}</tr>`;
    };
    const home = costLayer();
    const fig = l => row(`${esc(l.label)}${areaTag(l) ? `<small>${esc(areaTag(l))} figure</small>` : ""}`, a => num(a.place[l.id]), a => {
      const f = figure(l, a.code);
      return `<span class="${f.thin ? "thin" : ""}">${f.text ?? formatValue(f.value, l.unit)}${f.note ? `<small>${esc(f.note)}</small>` : ""}</span>`;
    }, l.better);
    const num = v => (v === undefined ? Infinity : v), dur = v => (v === undefined ? "n/a" : duration(v).replace(" h", "h").replace(" min", "m"));
    $("compare").innerHTML = `<section class="cmp" aria-labelledby="cmpTitle"><h2 id="cmpTitle" tabindex="-1">Side by side</h2>
      <table><colgroup><col>${"<col>".repeat(pins.length)}</colgroup>
      <thead><tr><td></td>${pins.map(a => `<th scope="col">${label(a)}${out.has(a.code) ? `<small>${"Dropped out"}</small>` : a.lacks ? "<small>Not placed</small>" : a.rank ? `<small>Ranked ${a.rank}${a.tied ? "=" : ""}</small>` : ""}<button class="text" data-pin="${esc(a.code)}" aria-label="Unpin ${esc(a.name)} ${esc(areaOf(a.code).label)}">Unpin</button></th>`).join("")}</tr></thead>
      <tbody>${people.map((p, i) => row(`<span class="chip c${i}" aria-hidden="true">${NAMES[i]}</span> ${esc(shortName(p.id))}`,
        a => (isTime(a.times[i]) ? a.times[i] : Infinity), a => mins(a.times[i]))).join("")}
      ${row("Total a week", a => num(a.total), a => dur(a.total))}${row("Gap a week", a => num(a.gap), a => dur(a.gap))}
      ${self.state.rank === "mix" ? row("Match of 100", a => num(a.match), a => (a.match === undefined ? "n/a" : Math.round(a.match)), "high") : ""}
      ${[home?.cost === "rent" && home, layerOf("flat"), layerOf("house"), ...LAYERS.filter(l => l.id === "park")].filter(Boolean).map(fig).join("")}
      ${row("Trips with no change", a => num(a.seat), a => formatValue(a.seat, "%"), "high")}</tbody>
      <tbody>${LAYERS.filter(l => FOLDED.includes(l.id)).map(fig).join("")}</tbody></table>
      ${pins.filter(a => a.outs).map(a => `<p><b>${esc(pinName(a, pins))} dropped out.</b> ${esc(why(a))}</p>`).join("")}
      ${pins.length < 2 ? "<p>Pin another area to compare it with this one.</p>"
        : pins.slice(1).map(a => `<p>${esc(tradeText({ ...pins[0], name: pinName(pins[0], pins) }, { ...a, name: pinName(a, pins) }, names()))}</p>`).join("")}
      <p class="heed">${esc(shorts([costLayer(), layerOf("flat"), ...LAYERS]))}</p>
    </section>`;
  }
  const pinName = (a, pins) => (pins.filter(p => p.name === a.name).length > 1 ? `${a.name} ${areaOf(a.code).label}` : a.name);

  function togglePin(code) {
    const pins = self.state.pins, a = byCode[code], name = `${a.name} ${areaOf(code).label}`;
    if (isPinned(code)) { pins.splice(pins.indexOf(code), 1); say(`${name} unpinned`); }
    else if (pins.length >= MAX_PINS) {
      const text = `Only ${MAX_PINS} areas can be pinned. Unpin one first.`;
      document.querySelectorAll(`.pin[data-pin="${CSS.escape(code)}"]`).forEach(b => {
        b.textContent = `Unpin one first`; setTimeout(() => { b.textContent = isPinned(code) ? "Pinned" : "Pin"; }, 1800);
      });
      return say(text);
    } else { pins.push(code); say(`${name} pinned, ${pins.length} of ${MAX_PINS}`); }
    drawCompare();
    document.querySelectorAll(".pin[data-pin]").forEach(b => {
      const on = isPinned(b.dataset.pin);
      b.setAttribute("aria-pressed", on);
      b.textContent = on ? "Pinned" : "Pin";
    });
    ctx.highlight(code, false);
    drawBadges();
    saveURL();
  }

  document.addEventListener("click", ev => {
    if (ctx.state.mode !== "shared") return;
    const pin = ev.target.closest("[data-pin]");
    if (pin) {
      const inTable = !!pin.closest(".cmp"), scroller = document.querySelector(".side"), before = $("cards").offsetTop;
      togglePin(pin.dataset.pin);
      if (inTable) ($("cmpTitle") || $("listTitle")).focus();
      // The table above the list grows and shrinks; keep the card under the finger still.
      else if (pin.closest("#cards")) scroller.scrollTop += $("cards").offsetTop - before;
      return;
    }
    if (ev.target.id === "more") {
      const from = shown;
      shown += PAGE;
      drawCards();
      $("cards").querySelectorAll("[data-stop]")[from]?.focus();
      return;
    }
    if (ev.target.id === "moreGone") {
      ev.target.hidden = true; $("goneRest").hidden = false; $("goneRest").focus();
      return;
    }
    const el = ev.target.closest("#cards .card.s");
    if (ev.target.closest(".name") && el) ctx.zoomTo(el.dataset.code);
  }, true);   // capture: Leaflet stops clicks inside popups from bubbling
  // Hovering or focusing a card outlines its district.
  for (const [on, off] of [["mouseover", "mouseout"], ["focusin", "focusout"]]) {
    for (const type of [on, off]) $("cards").addEventListener(type, ev => {
      const code = ev.target.closest(".card.s")?.dataset.code;
      if (code) ctx.highlight(code, type === on);
    });
  }

  // ---------- lifecycle ----------
  function saveURL() {
    try { history.replaceState(null, "", sharedHash({ ...self.state, route: ctx.state.route })); } catch (e) {}
  }
  self.update = () => {
    const { people, rank, lost } = self.state, col = ctx.state.route === "direct" ? 1 : 0;
    panel.querySelectorAll("[data-rank]").forEach(b => { b.setAttribute("aria-pressed", b.dataset.rank === rank); b.title = explain(b.dataset.rank, people.length); });
    drawWeights();
    $("lost").innerHTML = lost?.length ? `<p class="notice" role="note">This link also weighs something this map has no data for (${esc(lost.join(", "))}), so the order here may differ from the one you were sent.</p>` : "";
    if (!COSTS.length && self.state.budget) $("lost").innerHTML += `<p class="notice" role="note">Rents and prices could not be loaded, so your budget is not applied. Reload to try again.</p>`;
    $("linkBox").hidden = true;
    if (!people.every(p => data[p.id])) return refresh();   // comes back here once loaded
    $("people").querySelector(".err")?.remove();
    drawn = people.map(p => ({ ...p }));
    const areas = Object.values(BASE.districts).map(d => {
      const rows = people.map(p => data[p.id][d.code] || [null, null, 0, []]);
      return { code: d.code, name: d.name, times: rows.map((r, i) => tripTime(r[col], people[i].extra)), place: Object.fromEntries(PLACES.layers.flatMap(l => (d.code in l.values ? [[l.id, l.values[d.code]]] : []))), shares: rows.map(r => r[2]), seat: seatShare(rows, people.map(p => p.days)) };
    });
    result = rankAreas(areas, people.map(p => p.days), {
      rank, limits: people.map(p => p.limit), central: self.state.central, criteria: CRITERIA, weights: self.state.weights,
      budget: COSTS.length ? self.state.budget : 0, cost: a => a.place[self.state.home],
    });
    byCode = Object.fromEntries([...result.ranked, ...result.excluded, ...result.unplaced, ...result.unreachable].map(a => [a.code, a]));
    shown = PAGE;
    paint(); drawBadges(); drawCompare(); moving(drawCards); saveURL();
    say(`${$("listTitle").textContent}.${result.ranked.length ? ` First is ${result.ranked[0].name}, ${areaOf(result.ranked[0].code).label}.` : ""}`);
  };
  self.enter = () => {
    turn++;
    drawPeople();
    marks.addTo(map); badges.addTo(map); shading.addTo(map);
    drawMarks();
    map.on("zoomend", drawBadges);
    ctx.ready();
  };
  self.load = load;
  self.leave = () => {
    turn++;
    for (const g of [marks, badges, shading]) map.removeLayer(g);
    map.off("zoomend", drawBadges);
    $("compare").innerHTML = "";
    $("after").innerHTML = "";
  };
  return self;
}
