// Interface for the shared ("Living together") mode. Fetched the first time it
// is opened, so a single-destination visit does not pay for it. All scoring and
// wording comes from shared.js; this file only draws.
import {
  CAP, coverage, duration, explain, isTime, MAX_DAYS, MAX_PEOPLE, MAX_PINS, rankAreas,
  sharedHash, splitText, strayText, tradeText,
} from "./shared.js";

const NAMES = ["A", "B", "C"];
const PAGE = 10;               // cards shown before "Show more"
const BADGES = 5;              // ranks drawn on the map
const BAR_MAX = 80;            // minutes at full bar width, the same on every card
const PATCHY = 0.5;            // below this share, a direct ride or a district outline is only partly covered
const SHADE = 0.68;            // matches .leaflet-shade-pane
const OUT = "#aab4c0";         // breaks the rule in force
// Viridis steps, as in the single view: lightness falls all the way, so order
// survives colour blindness and greyscale.
const SCALES = {
  average: {
    title: "Average trip between you, minutes", steps: [30, 35, 40, 45, 55],
    colors: ["#fde725", "#7ad151", "#22a884", "#2a788e", "#414487", "#440154"],
    labels: ["<30", "30-35", "35-40", "40-45", "45-55", "55+"],
  },
  gap: {
    title: "Gap between your weekly travel", steps: [30, 60, 120, 180],
    colors: ["#fde725", "#5ec962", "#21918c", "#3b528b", "#440154"],
    labels: ["<30 min", "30-60", "1-2 h", "2-3 h", "3 h+"],
  },
};
const colorFor = (scale, v) => scale.colors[scale.steps.filter(s => v >= s).length];

const STYLES = `
.who { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; align-items: center; gap: 8px; margin-top: 10px; }
.who.three { grid-template-columns: 24px minmax(0, 1fr) auto auto; }
.chip { display: inline-grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: 50%; font-size: 11.5px; font-weight: 700; color: #fff; }
.c0 { background: var(--p0); } .c1 { background: var(--p1); } .c2 { background: var(--p2); }
.who select, .mini { height: 38px; font: inherit; font-size: 13.5px; color: var(--text); background: var(--panel); border: 1px solid var(--line); border-radius: 9px; padding: 0 8px; min-width: 0; }
.mini { cursor: pointer; }
.mini:hover { border-color: var(--accent); }
.text { background: none; border: 0; color: var(--accent); font: inherit; font-size: 13px; cursor: pointer; padding: 6px 0; text-decoration: underline; }
.why { font-size: 13px; background: var(--accent-soft); border-radius: 10px; padding: 9px 12px; margin-top: 8px; }
.cap { display: flex; align-items: center; gap: 10px; margin-top: 10px; font-size: 13px; }
.cap[hidden] { display: none; }
.cap input { flex: 1; min-width: 0; accent-color: var(--accent); height: 28px; }
.cap output { font-weight: 700; min-width: 48px; text-align: right; font-variant-numeric: tabular-nums; }
.row { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.s .name { all: unset; cursor: pointer; font-weight: 600; }
.s .name:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 3px; }
.s .rank { color: var(--dim); font-variant-numeric: tabular-nums; margin-right: 6px; }
.pin { height: 30px; padding: 0 12px; font: inherit; font-size: 12.5px; border: 1px solid var(--line); border-radius: 99px; background: none; color: var(--accent); cursor: pointer; }
.pin[aria-pressed="true"] { background: var(--accent); border-color: var(--accent); color: var(--accent-ink); font-weight: 600; }
.bars { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 5px 8px; align-items: center; margin-top: 8px; font-weight: 600; font-variant-numeric: tabular-nums; }
.bar { height: 8px; border-radius: 4px; background: var(--track); overflow: hidden; }
.bar i { display: block; height: 100%; border-radius: 4px; transition: width .3s ease; }
.s .meta { margin-top: 6px; }
.cmp { border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; margin-top: 16px; }
.cmp h2 { margin: 0 0 6px; }
.cmp table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 13px; }
.cmp th, .cmp td { text-align: left; vertical-align: top; padding: 5px 3px; border-top: 1px solid var(--line); font-weight: 400; overflow-wrap: break-word; }
.cmp thead > tr > * { border: 0; font-weight: 600; font-size: 12.5px; }
.cmp thead .code, .cmp thead small { display: block; margin: 0; color: var(--dim); font-weight: 400; font-size: 12px; }
.cmp thead button { display: block; font-weight: 400; font-size: 12px; }
.cmp tbody th { color: var(--dim); font-size: 12px; }
.cmp col:first-child { width: 76px; }
.cmp td { font-variant-numeric: tabular-nums; }
.cmp .best { font-weight: 700; }
.cmp .best::after { content: " ✓"; color: var(--accent); }
.cmp p { font-size: 13px; margin-top: 8px; }
.more { width: 100%; height: 44px; font-weight: 600; color: var(--accent); }
.place { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; border: 2px solid #fff; box-shadow: 0 1px 5px rgba(0,0,0,.45); color: #fff; font: 700 13px/1 -apple-system, "Segoe UI", sans-serif; }
.place.c0 { background: #1f6fd1; } .place.c1 { background: #d9480f; } .place.c2 { background: #0f8a5f; }
.num { width: 22px; height: 22px; border-radius: 6px; background: #0f172a; font-size: 12px; }
@media (max-width: 760px) {
  .who select, .mini { height: 44px; font-size: 16px; }
  .mini.x { min-width: 44px; }
  .pin { height: 40px; padding: 0 16px; }
  .s .name { padding: 6px 0; }
  .text { min-height: 44px; }
}`;

export function createShared(ctx) {
  const { L, map, BASE, MANIFEST, esc, areaOf } = ctx;
  const $ = id => document.getElementById(id);
  document.head.insertAdjacentHTML("beforeend", `<style>${STYLES}</style>`);

  const dest = id => MANIFEST.find(m => m.id === id);
  const shortName = id => dest(id).name.replace(/ station$/, "");
  const data = {};             // destination id -> district times
  const shade = {};            // district code -> shaded polygon
  const marks = L.layerGroup(), badges = L.layerGroup(), shading = L.layerGroup();
  let result = null, byCode = {}, shown = PAGE;

  const first = ctx.state.dest?.id || MANIFEST[0].id;
  const self = {
    state: {
      people: [first, MANIFEST.find(m => m.id !== first).id].map(id => ({ id, days: MAX_DAYS })),
      rank: "total", max: CAP.start, pins: [],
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
    <div class="row"><button class="text" id="addPerson">Add a third person</button><button class="text" id="copyLink">Copy link</button></div>
    <div class="cap" id="linkBox" hidden><input id="linkText" readonly aria-label="Link to this view" class="mini"></div>
    <div class="seg" role="group" aria-label="Rank areas by" style="margin-top:6px">
      <button data-rank="total">Shortest total</button><button data-rank="fair">Fairest split</button><button data-rank="cap">Time limit</button>
    </div>
    <div class="cap" id="capRow" hidden><label for="cap">Nobody over</label>
      <input type="range" id="cap" min="${CAP.min}" max="${CAP.max}" step="${CAP.step}"><output for="cap" id="capOut"></output></div>
    <p class="why" id="why"></p>`;

  function drawPeople() {
    const people = self.state.people;
    $("people").innerHTML = people.map((p, i) => `<div class="who${people.length > 2 ? " three" : ""}">
      <span class="chip c${i}" aria-hidden="true">${NAMES[i]}</span>
      <select data-dest="${i}" aria-label="Person ${NAMES[i]} commutes to">${MANIFEST.map(m =>
        `<option value="${esc(m.id)}"${m.id === p.id ? " selected" : ""}>${esc(shortName(m.id))}</option>`).join("")}</select>
      <select data-days="${i}" aria-label="Days a week person ${NAMES[i]} goes in">${Array.from({ length: MAX_DAYS }, (_, d) =>
        `<option value="${d + 1}"${d + 1 === p.days ? " selected" : ""}>${d + 1} day${d ? "s" : ""}</option>`).join("")}</select>
      ${people.length > 2 ? `<button class="mini x" data-drop="${i}" aria-label="Remove person ${NAMES[i]}">&times;</button>` : ""}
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
    const people = self.state.people, { dest: d, days } = ev.target.dataset;
    if (days !== undefined) { people[days].days = Number(ev.target.value); self.update(); }
    if (d !== undefined) {
      // Picking someone else's destination swaps the two.
      const other = people.find((p, i) => i !== Number(d) && p.id === ev.target.value);
      if (other) other.id = people[d].id;
      people[d].id = ev.target.value;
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
    people.push({ id: MANIFEST.find(m => !people.some(p => p.id === m.id)).id, days: MAX_DAYS });
    peopleChanged(`[data-dest="${people.length - 1}"]`);
  };
  $("cap").oninput = ev => { self.state.max = Number(ev.target.value); self.update(); };
  $("copyLink").onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.href);
      $("copyLink").textContent = "Link copied";
      say("Link copied");
      setTimeout(() => { $("copyLink").textContent = "Copy link"; }, 2000);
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
      L.marker([m.lat, m.lng], { icon: icon(`c${i}`, NAMES[i], 26), keyboard: false, zIndexOffset: 1000 })
        .bindTooltip(`${NAMES[i]}: ${esc(m.name)}`, { className: "tip" }).addTo(marks);
    });
  }
  // Rank numbers for the leading areas. One that would cover a better one, or a
  // destination, is left out until there is room.
  function drawBadges() {
    badges.clearLayers();
    if (!result) return;
    const taken = self.state.people.map(p => map.latLngToLayerPoint([dest(p.id).lat, dest(p.id).lng]));
    for (const a of result.ranked.slice(0, BADGES)) {
      const at = shade[a.code].getBounds().getCenter(), pt = map.latLngToLayerPoint(at);
      if (taken.some(t => t.distanceTo(pt) < 24)) continue;
      taken.push(pt);
      L.marker(at, { icon: icon("num", a.rank, 22), interactive: false, keyboard: false }).addTo(badges);
    }
  }

  const scale = () => SCALES[self.state.rank === "fair" ? "gap" : "average"];
  function paint() {
    const s = scale(), key = self.state.rank === "fair" ? "gap" : "average";
    const ranked = new Set(result.ranked.map(a => a.code)), out = new Set(result.excluded.map(a => a.code));
    for (const code in shade) {
      const a = byCode[code];
      shade[code].setStyle(ranked.has(code) ? { fillColor: colorFor(s, a[key]), fillOpacity: 1, opacity: 1 }
        : out.has(code) ? { fillColor: OUT, fillOpacity: 0.55, opacity: 1 } : { fillColor: OUT, fillOpacity: 0, opacity: 0 });
      ctx.highlight(code, false);
    }
    const grey = { total: "", fair: "Grey: adds too much to your average trip. ", cap: "Grey: over the limit for someone. " }[self.state.rank];
    ctx.setLegend({
      title: s.title, colors: s.colors, labels: s.labels, opacity: SHADE,
      note: `${grey}Clear: not sampled${ctx.state.route === "direct" ? ", or no direct ride" : ""}. One colour per district.`,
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
    popup: code => `${self.view.info(code)}<div class="links" style="align-items:center">${pinButton(code)}${ctx.searchLinks({ code })}</div>`,
  };

  // ---------- list ----------
  function notes(a) {
    const out = [];
    if (a.unbeaten) out.push(drawn.length > 2 ? "Nowhere is quicker for all of you" : "Nowhere is quicker for both of you");
    if (BASE.districts[a.code].stray) out.push(strayText(BASE.districts[a.code].stray));
    if (partial[a.code]) out.push("Only part of this district is on the map");
    a.shares.forEach((s, i) => { if (ctx.state.route === "direct" && s < PATCHY) out.push(`Direct for ${NAMES[i]} from only ${Math.round(s * 100)}% of the area`); });
    return out.length ? `<div class="badges">${out.map(t => `<span class="badge">${t}</span>`).join("")}</div>` : "";
  }
  function card(a) {
    return `<div class="card s" data-code="${esc(a.code)}">
      <div class="row"><button class="name" data-stop><span class="rank">${a.tied ? "=" : ""}${a.rank}</span>${label(a)}</button>${pinButton(a.code)}</div>
      <div class="bars">${a.times.map((t, i) => `<span class="chip c${i}" role="img" aria-label="${NAMES[i]}, ${esc(shortName(drawn[i].id))}">${NAMES[i]}</span>
        <span class="bar"><i class="c${i}" style="width:${Math.min(100, t / BAR_MAX * 100)}%"></i></span><span>${t} min</span>`).join("")}</div>
      <div class="meta">${splitText(a.times, names())} ${duration(a.total)} a week between you, with a gap of ${duration(a.gap)}.</div>
      ${notes(a)}<div class="links">${ctx.searchLinks(a)}</div></div>`;
  }
  function drawCards() {
    const { ranked, unreachable, shortestMax } = result, box = $("cards"), n = ranked.length;
    $("listTitle").textContent = n ? `${n} district${n > 1 ? "s" : ""}${{ total: ", shortest total first", fair: ", fairest first", cap: ` within ${self.state.max} min` }[self.state.rank]}` : "No district works";
    if (!n) {
      box.innerHTML = `<p class="loading-msg">${shortestMax === null
        ? "Nowhere on the map has a direct ride for everyone. Try All routes."
        : `Nowhere is within ${self.state.max} minutes for everyone. The lowest limit that works anywhere is ${shortestMax} minutes.`}</p>`;
      return;
    }
    const left = n - shown;
    box.innerHTML = ranked.slice(0, shown).map(card).join("")
      + (left > 0 ? `<button class="mini more" id="more">Show ${Math.min(PAGE, left)} more</button>` : "")
      + (left <= 0 && unreachable.length ? `<p class="loading-msg">${unreachable.length} more left out: someone has ${ctx.state.route === "direct" ? "no direct ride" : "no route"}.</p>` : "");
  }

  // ---------- comparison ----------
  function drawCompare() {
    const pins = self.state.pins.map(c => byCode[c]), people = drawn;
    if (!pins.length) { $("compare").innerHTML = ""; return; }
    const out = new Set(result.excluded.map(a => a.code));
    // text(area) for each cell; the lowest value(area) in a row is ticked.
    const row = (head, value, text) => {
      const vs = pins.map(value), ok = vs.filter(isFinite), low = Math.min(...ok);
      const mark = ok.length > 1 && ok.some(v => v !== low);
      return `<tr><th scope="row">${head}</th>${pins.map((a, i) =>
        `<td${mark && vs[i] === low ? ' class="best"' : ""}>${text(a)}</td>`).join("")}</tr>`;
    };
    const num = v => (v === undefined ? Infinity : v), dur = v => (v === undefined ? "n/a" : duration(v).replace(" h", "h").replace(" min", "m"));
    $("compare").innerHTML = `<section class="cmp" aria-labelledby="cmpTitle"><h2 id="cmpTitle" tabindex="-1">Side by side</h2>
      <table><colgroup><col>${"<col>".repeat(pins.length)}</colgroup>
      <thead><tr><td></td>${pins.map(a => `<th scope="col">${label(a)}${out.has(a.code) ? `<small>${self.state.rank === "cap" ? "Over your limit" : "Too long on average"}</small>` : ""}<button class="text" data-pin="${esc(a.code)}" aria-label="Unpin ${esc(a.name)} ${esc(areaOf(a.code).label)}">Unpin</button></th>`).join("")}</tr></thead>
      <tbody>${people.map((p, i) => row(`<span class="chip c${i}" aria-hidden="true">${NAMES[i]}</span> ${esc(shortName(p.id))}`,
        a => (isTime(a.times[i]) ? a.times[i] : Infinity), a => mins(a.times[i]))).join("")}
      ${row("Total a week", a => num(a.total), a => dur(a.total))}${row("Gap a week", a => num(a.gap), a => dur(a.gap))}</tbody></table>
      ${pins.length < 2 ? "<p>Pin another area to compare it with this one.</p>"
        : pins.slice(1).map(a => `<p>${esc(tradeText({ ...pins[0], name: pinName(pins[0], pins) }, { ...a, name: pinName(a, pins) }, names()))}</p>`).join("")}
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
    const el = ev.target.closest("#cards .card.s");
    if (el && !ev.target.closest("a")) ctx.zoomTo(el.dataset.code);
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
    const { people, rank, max } = self.state, col = ctx.state.route === "direct" ? 1 : 0;
    panel.querySelectorAll("[data-rank]").forEach(b => b.setAttribute("aria-pressed", b.dataset.rank === rank));
    $("capRow").hidden = rank !== "cap";
    $("cap").value = max;
    $("cap").setAttribute("aria-valuetext", `${max} minutes`);
    $("capOut").textContent = `${max} min`;
    $("why").textContent = explain(rank, max, people.length);
    $("linkBox").hidden = true;
    if (!people.every(p => data[p.id])) return refresh();   // comes back here once loaded
    $("people").querySelector(".err")?.remove();
    drawn = people.map(p => ({ ...p }));
    const areas = Object.values(BASE.districts).map(d => {
      const rows = people.map(p => data[p.id][d.code] || [null, null, 0, []]);
      return { code: d.code, name: d.name, times: rows.map(r => r[col]), shares: rows.map(r => r[2]) };
    });
    result = rankAreas(areas, people.map(p => p.days), { rank, max });
    byCode = Object.fromEntries([...result.ranked, ...result.excluded, ...result.unreachable].map(a => [a.code, a]));
    shown = PAGE;
    paint(); drawBadges(); drawCompare(); drawCards(); saveURL();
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
  };
  return self;
}
