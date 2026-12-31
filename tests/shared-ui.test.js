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
async function open(loadDest) {
  const els = {};
  globalThis.document = {
    getElementById: id => (els[id] ??= element()), head: element(), addEventListener() {}, querySelectorAll: () => [],
  };
  globalThis.location = { href: "" };
  globalThis.history = { replaceState() {} };
  const { createShared } = await import("../shared-ui.js");
  const state = { mode: "shared", route: "any", dest: null };
  const ui = createShared({
    L: anything(), map: anything(), state, loadDest, esc: String, geometry: () => [], areaOf: c => ({ label: c }),
    BASE: { boundaries: {}, districts: { X1: { code: "X1", name: "Place", rings: [] } } },
    MANIFEST: Object.keys(MINUTES).map(id => ({ id, name: id, lat: 0, lng: 0 })),
    highlight() {}, setLegend() {}, searchLinks: () => "", zoomTo() {}, ready() {},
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
