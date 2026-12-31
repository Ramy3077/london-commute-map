// shared-ui.js against a stand-in page: just enough DOM and Leaflet to drive the
// controls, so failed and slow downloads can be tested without a browser.
import test from "node:test";
import assert from "node:assert/strict";

const anything = () => new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => "" : k === Symbol.iterator ? [][Symbol.iterator] : anything()),
  apply: () => anything(), set: () => true,
});
function element() {
  const on = {}, attrs = {};
  return {
    dataset: {}, style: {}, attrs, innerHTML: "", textContent: "", hidden: false,
    addEventListener: (type, f) => { on[type] = f; },
    fire: (type, dataset, value) => on[type]({ target: { dataset, value } }),
    setAttribute: (k, v) => { attrs[k] = v; },
    insertAdjacentHTML(_, html) { this.innerHTML += html; },
    querySelector: () => null, querySelectorAll: () => [], focus() {}, remove() {},
  };
}

// One district, whose time to each destination is unmistakable.
const MINUTES = { alpha: 10, beta: 20, gamma: 30 };
async function open(loadDest, places, codes = ["X1"]) {
  const els = {};
  globalThis.document = {
    getElementById: id => (els[id] ??= element()), head: element(), addEventListener() {}, querySelectorAll: () => [],
  };
  globalThis.location = { href: "" };
  globalThis.history = { replaceState() {} };
  const { createShared } = await import("../shared-ui.js");
  const state = { mode: "shared", route: "any", dest: null };
  const ui = createShared({
    L: anything(), map: anything(), state, places, loadDest, esc: String, geometry: () => [], areaOf: c => ({ label: c }),
    BASE: { boundaries: {}, districts: Object.fromEntries(codes.map(code => [code, { code, name: "Place", rings: [] }])) },
    MANIFEST: Object.keys(MINUTES).map(id => ({ id, name: id, lat: 0, lng: 0 })),
    highlight() {}, setLegend(l) { els.legend = l; }, searchLinks: () => "", zoomTo() {}, ready() {},
  });
  await ui.load();
  ui.enter();
  ui.update();
  return { ui, els };
}
const times = id => ({ districts: { X1: [MINUTES[id], null, 0, []] } });
const settle = () => new Promise(r => setTimeout(r, 5));
const shows = (ui, ...ids) => ids.forEach((id, i) =>
  assert.match(ui.view.info("X1"), new RegExp(`${"AB"[i]}, ${id}: <b>${MINUTES[id]} min`)));

test("a destination that fails to load is undone, and can be picked again", async () => {
  let online = false;
  const { ui, els } = await open(async id => {
    if (id === "gamma" && !online) throw new Error("offline");
    return times(id);
  });
  els.shared.fire("change", { dest: "0" }, "gamma");
  await settle();
  assert.deepEqual(ui.state.people.map(p => p.id), ["alpha", "beta"]);
  assert.match(els.people.innerHTML, /Could not load gamma/);
  shows(ui, "alpha", "beta");
  els.shared.fire("click", { rank: "fair" });   // used to throw from here on
  els.shared.fire("change", { days: "0" }, "2");
  assert.equal(ui.state.people[0].days, 2);
  online = true;
  els.shared.fire("change", { dest: "0" }, "gamma");
  await settle();
  shows(ui, "gamma", "beta");
});

test("controls work while a destination loads, and names never sit beside another's minutes", async () => {
  let arrive;
  const { ui, els } = await open(id => (id === "gamma" ? new Promise(r => { arrive = () => r(times(id)); }) : times(id)));
  els.shared.fire("change", { dest: "0" }, "gamma");
  shows(ui, "alpha", "beta");
  els.shared.fire("click", { rank: "fair" });
  ui.update();   // what the route buttons call
  arrive();
  await settle();
  shows(ui, "gamma", "beta");
  assert.equal(ui.state.rank, "fair");
  assert.match(els.listTitle.textContent, /fairest first/);
});

test("the list says cost is missing, and a biased measure says so wherever it is used", async () => {
  const layer = { id: "walk", label: "TfL station within a walk", ask: "A TfL station within a walk", unit: "%", better: "high",
    area: "postcode district", short: "Rail-only stations are not counted.", method: "", url: "", publisher: "", licence: "", period: "", values: { X1: 0 } };
  const { ui, els } = await open(times, { layers: [layer] });
  for (const rank of ["mix", "total", "fair"]) {
    els.shared.fire("click", { rank });
    assert.match(els.heed.textContent, /Cost is not part of this order/);
    assert.doesNotMatch(els.heed.textContent, /Rail-only/);
  }
  els.shared.fire("click", { rank: "mix" });
  els.weights.fire("input", { weight: "walk" }, "2");
  assert.match(els.heed.textContent, /Rail-only/);
  assert.match(els.weighNote.textContent, /Rail-only/);
  els.weights.fire("input", { weight: "walk" }, "0");
  assert.equal(els.weighNote.textContent, "");
  assert.doesNotMatch(els.legend.note, /Rail-only/);
  ui.state.by = "walk";   // colouring by it, without weighing it
  ui.update();
  assert.match(els.legend.note, /Rail-only/);
  assert.match(els.heed.textContent, /Rail-only/);
  ui.state.pins = ["X1"];
  ui.update();
  assert.match(els.compare.innerHTML, /Rail-only/);
  assert.match(els.by.innerHTML, />TfL station within a walk</);   // not "tfl"
});

test("the City and West End start left out, until someone asks for them", async () => {
  const { ui, els } = await open(times);
  assert.equal(ui.state.central, false);
  els.central.onchange({ target: { checked: true } });
  assert.equal(ui.state.central, true);
});

const costed = codes => {
  const layer = (id, cost, extra) => ({ id, cost, label: id === "flat" ? "Flat sold for" : "2-bed rent", ask: "Lower", unit: "£", better: "low",
    area: "x", short: "", method: "", url: "", publisher: "", licence: "", period: "", values: Object.fromEntries(codes.map(c => [c, 2000])), ...extra });
  return { layers: [layer("renttwo", "rent", { boroughs: Object.fromEntries(codes.map(c => [c, [["Camden", 100]]])) }),
    layer("flat", "buy", { counts: Object.fromEntries(codes.map(c => [c, 50])), middle: Object.fromEntries(codes.map(c => [c, [1000, 3000]])) })] };
};

test("ten places that dropped out are listed, and the rest wait behind a button", async () => {
  const run = async n => {
    const codes = Array.from({ length: n }, (_, i) => `N${i + 1}`);
    const { ui, els } = await open(async id => ({ districts: Object.fromEntries(codes.map(c => [c, [MINUTES[id], null, 0, []]])) }), costed(codes), codes);
    ui.state.budget = 1500;
    ui.update();
    return els.after.innerHTML;
  };
  const [seen, rest] = (await run(13)).split('id="moreGone"');
  const count = html => html.match(/over your budget/g).length;
  assert.deepEqual([count(seen), count(rest)], [10, 3]);
  assert.match(rest, /Show the other 3</);
  assert.doesNotMatch(await run(10), /moreGone/);
});

test("a card shows the cost of the home you picked, and no other", async () => {
  const { ui, els } = await open(times, costed(["X1"]));
  assert.match(els.cards.innerHTML, /2-bed rent/);
  assert.doesNotMatch(els.cards.innerHTML, /Flat sold for/);
  ui.state.home = "flat";
  ui.update();
  assert.match(els.cards.innerHTML, /Flat sold for/);
});
