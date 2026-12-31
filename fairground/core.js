// Pure logic for Fair Ground: journey times over the network, fairness ranking,
// the link format and search. No DOM, no network. Tested by tests/fairground.test.js.

export const MIN_PEOPLE = 2;
export const MAX_PEOPLE = 8;
export const MODES = ["fair", "total"];
// The shortlist skips a station this close to one already on it, so that it
// offers different places rather than three ends of the same street.
export const APART_KM = 1.2;

const KM_LAT = 111.195, KM_LNG = 69.29;   // at 51.515 N
export const km = (a, b) => Math.hypot((a.lat - b.lat) * KM_LAT, (a.lng - b.lng) * KM_LNG);

// ---------- journeys ----------

// The journey graph has three layers. Layer 0 is the street before boarding
// anything, layer 1 the street after a ride, and then one platform for each line
// at each station. The first boarding is cheap because you time your arrival for
// it, as TfL's planner does; every later one includes a wait.
export function buildGraph(net) {
  const n = net.stations.length, c = net.cost;
  const platform = new Map(), at = [];
  const plat = (line, s) => {
    const k = line * n + s;
    if (!platform.has(k)) { platform.set(k, 2 * n + at.length); at.push([line, s]); }
    return platform.get(k);
  };
  const rides = net.hops.map(([line, a, b, min]) => [plat(line, a), plat(line, b), min]);
  const out = Array.from({ length: 2 * n + at.length }, () => []);
  const link = (u, v, min, how) => out[u].push([v, min, how]);
  net.hops.forEach((h, i) => {
    link(rides[i][0], rides[i][1], rides[i][2], i);
    link(rides[i][1], rides[i][0], rides[i][2], i);
  });
  at.forEach(([line, s], i) => {
    link(s, 2 * n + i, c.first, "board");
    link(n + s, 2 * n + i, c.board[net.lines[line].mode], "board");
    link(2 * n + i, n + s, c.exit, "exit");
  });
  for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
    if (a === b) continue;
    const d = km(net.stations[a], net.stations[b]);
    if (d <= c.walkMax) {
      link(a, b, d * c.walk, "walk");
      link(n + a, n + b, d * c.walk, "walk");
    }
    if (d <= c.busMax) {
      link(a, n + b, c.busFirst + d * c.bus, "bus");
      link(n + a, n + b, c.busWait + d * c.bus, "bus");
    }
  }
  return { n, out, at };
}

// Shortest times from one station to every node, with how each was reached.
export function travel(graph, origin) {
  const size = graph.out.length;
  const time = new Float64Array(size).fill(Infinity);
  const from = new Int32Array(size).fill(-1), how = new Array(size).fill(null);
  const heap = [[0, origin]];
  time[origin] = 0;
  while (heap.length) {
    const [t, u] = heap[0], last = heap.pop();
    if (heap.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= heap.length) break;
        if (k + 1 < heap.length && heap[k + 1][0] < heap[k][0]) k++;
        if (heap[k][0] >= last[0]) break;
        heap[i] = heap[k]; i = k;
      }
      heap[i] = last;
    }
    if (t > time[u]) continue;
    for (const [v, w, h] of graph.out[u]) {
      const nt = t + w;
      if (nt >= time[v] - 1e-9) continue;
      time[v] = nt; from[v] = u; how[v] = h;
      let i = heap.length;
      heap.push([nt, v]);
      while (i) {
        const p = (i - 1) >> 1;
        if (heap[p][0] <= nt) break;
        heap[i] = heap[p]; heap[p] = [nt, v]; i = p;
      }
    }
  }
  const { n } = graph;
  const node = s => (time[s] <= time[n + s] ? s : n + s);
  const exact = Float64Array.from({ length: n }, (_, s) => time[node(s)]);
  return { origin, time, from, how, node, exact, minutes: Array.from(exact, t => Math.round(t)) };
}

// The journey to one station as legs: [{ kind: "ride"|"walk"|"bus", line, from, to, stops }].
export function route(net, graph, trip, to) {
  const legs = [], { n, at } = graph;
  const place = v => (v < n ? v : v < 2 * n ? v - n : at[v - 2 * n][1]);
  for (let v = trip.node(to); trip.from[v] >= 0; v = trip.from[v]) {
    const h = trip.how[v], u = trip.from[v];
    if (h === "board" || h === "exit") continue;
    const kind = typeof h === "number" ? "ride" : h;
    const line = kind === "ride" ? net.hops[h][0] : null;
    const next = legs[0];
    if (next && next.kind === kind && next.line === line && next.from === place(v) && kind !== "bus") {
      next.from = place(u); next.stops++;
    } else legs.unshift({ kind, line, from: place(u), to: place(v), stops: 1 });
  }
  return legs;
}

// ---------- fairness ----------

// minutes: one row per person, one column per station, whole minutes as shown.
export function score(minutes, s) {
  const each = minutes.map(row => row[s]);
  const worst = Math.max(...each), best = Math.min(...each);
  return { station: s, each, worst, gap: worst - best, total: each.reduce((a, b) => a + b, 0) };
}

// "fair" puts the shortest worst journey first, then the lowest total.
// "total" puts the lowest total first, then the shortest worst journey.
export const compare = mode => (a, b) => (mode === "total"
  ? a.total - b.total || a.worst - b.worst
  : a.worst - b.worst || a.total - b.total) || a.gap - b.gap || a.station - b.station;

export function rank(minutes, mode = "fair") {
  if (!minutes.length) return [];
  return minutes[0].map((_, s) => score(minutes, s)).sort(compare(mode));
}

export function shortlist(ranked, stations, count = 4, apart = APART_KM) {
  const out = [];
  for (const r of ranked) {
    if (out.length === count) break;
    if (out.every(o => km(stations[o.station], stations[r.station]) >= apart)) out.push(r);
  }
  return out;
}

// ---------- the link ----------

// #at=brixton,stratford&by=total&meet=bank&names=Ana,Bo — stations always, meet
// only when someone picked a place other than the best, names only when typed.
export const slug = name => name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .replace(/&/g, " and ").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const cleanName = s => String(s ?? "").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim().slice(0, 16);

export function writeLink({ people, mode, pick = null }, stations, withNames = false) {
  if (!people.length) return "";
  let out = "#at=" + people.map(p => slug(stations[p.station].name)).join(",");
  if (mode === "total") out += "&by=total";
  if (pick !== null) out += "&meet=" + slug(stations[pick].name);
  if (withNames && people.some(p => cleanName(p.name)))
    out += "&names=" + people.map(p => encodeURIComponent(cleanName(p.name))).join(",");
  return out;
}

export function readLink(hash, stations) {
  const bySlug = new Map(stations.map((s, i) => [slug(s.name), i]));
  const get = {};
  for (const part of String(hash).replace(/^#/, "").split("&")) {
    const i = part.indexOf("=");
    if (i > 0) get[part.slice(0, i)] ??= part.slice(i + 1);
  }
  // Some messaging apps escape the commas.
  const at = (get.at ?? "").replace(/%2C/gi, ",");
  const names = (get.names ?? "").split(",").map(s => {
    try { return cleanName(decodeURIComponent(s)); } catch { return ""; }
  });
  const people = [];
  let dropped = 0;
  (at ? at.split(",") : []).forEach((s, i) => {
    const station = bySlug.get(s.toLowerCase());
    if (station === undefined || people.length === MAX_PEOPLE) dropped++;
    else people.push({ station, name: names[i] || "" });
  });
  const pick = people.length >= MIN_PEOPLE ? bySlug.get(get.meet) ?? null : null;
  return { people, mode: get.by === "total" ? "total" : "fair", pick, dropped };
}

// ---------- search ----------

const fold = s => slug(s).replace(/-/g, " ");
export function search(stations, query, limit = 6) {
  const q = fold(query);
  if (!q) return [];
  const hits = [];
  stations.forEach((s, i) => {
    let best = Infinity;
    for (const [k, raw] of [s.name, ...(s.aka || [])].entries()) {
      const name = fold(raw), words = name.split(" ");
      const initials = words.map(w => w[0]).join("");
      const r = name === q ? 0 : name.startsWith(q) ? 1
        : name.includes(" " + q) ? 2
        : q.length > 1 && initials.startsWith(q.replace(/ /g, "")) ? 3
        : q.length > 2 && name.replace(/ /g, "").includes(q.replace(/ /g, "")) ? 4 : Infinity;
      best = Math.min(best, r + (k ? 0.5 : 0));
    }
    if (best < Infinity) hits.push([best, -s.lines.length, s.name, i]);
  });
  return hits.sort((a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : 1))
    .slice(0, limit).map(h => h[3]);
}

// The nearest station in a direction, for moving someone with the arrow keys.
export function neighbour(stations, from, dx, dy) {
  let best = from, bestCost = Infinity;
  const a = stations[from];
  stations.forEach((b, i) => {
    if (i === from) return;
    const x = (b.lng - a.lng) * KM_LNG, y = (b.lat - a.lat) * KM_LAT;
    const along = x * dx + y * dy, across = Math.abs(x * dy - y * dx);
    if (along <= 0 || across > along * 1.2) return;
    const cost = along + across * 2;
    if (cost < bestCost) { bestCost = cost; best = i; }
  });
  return best;
}

// Tell people apart in words: their name, or the letter on their marker.
export const LETTERS = "ABCDEFGH";
export const label = (p, i) => p.name || LETTERS[i];
