// Pure logic for the shared ("where can we both live?") mode: scoring, ranking,
// comparison text and URL state. No DOM, no network. Tested by tests/shared.test.js.

import { parseWeights, weigh, weightsHash } from "./mix.js";

export const MAX_PEOPLE = 3;
export const MAX_PINS = 3;
export const MAX_DAYS = 5;
export const RANKS = ["mix", "total", "fair"];
export const LIMIT = { min: 15, max: 75, step: 5 };   // a person's longest trip; 0 is no limit
// What a home costs: rent for a size of home, or the price of a flat or house.
export const SOLD = ["flat", "house"];
export const HOMES = ["rentone", "renttwo", "rentthree", "rentfour", ...SOLD];
export const BUDGET_MAX = 50_000_000;
export const EXTRA = { min: 0, max: 30, step: 5 };    // minutes from the station to their desk
// "Fairest" only considers areas whose average trip is within this many minutes
// of the best one. Without it, places equally awful for everyone would win.
export const FAIR_SLACK = 15;

// ---------- districts ----------

// Some codes in data/ are a district and sector run together ("E49" is E4 9).
// They are exactly the ones that end in two or more digits and have no outline.
export function areaCode(code, hasBoundary) {
  const m = !hasBoundary && /^([A-Z]{1,2}\d{1,2})(\d)$/.exec(code);
  return m ? { label: `${m[1]} ${m[2]}`, district: m[1] } : { label: code, district: code };
}

const ringArea = r => Math.abs(r.reduce((s, [x, y], i) => {
  const [x2, y2] = r[(i + 1) % r.length];
  return s + x * y2 - x2 * y;
}, 0) / 2);

// Share of a district's outline that its sample hexes cover (capped at 1).
export function coverage(rings, boundary) {
  if (!boundary) return 1;
  const outline = boundary.reduce((s, [outer, ...holes]) =>
    s + ringArea(outer) - holes.reduce((h, r) => h + ringArea(r), 0), 0);
  return outline > 0 ? Math.min(1, rings.reduce((s, r) => s + ringArea(r), 0) / outline) : 1;
}

// A district's postcode lookup and its outline come from different sources.
// build.py records [strays, total] where they disagree about many sample points.
export const strayText = stray =>
  (stray ? `Less certain: ${stray[0]} of ${stray[1]} sample points lie outside this outline` : "");

// ---------- scoring ----------

export const isTime = t => typeof t === "number" && Number.isFinite(t) && t >= 0 && t < 999;

export const tripTime = (t, extra = 0) => (isTime(t) ? t + extra : t);

// The City and West End, where few postcodes are residential.
export const isCentral = code => /^(EC\d|WC\d|W1[A-Z]|SW1[A-Z])/.test(code);

// times: one-way minutes per person; days: days a week per person. Weekly
// figures count two trips a day, the way home taken to equal the way in.
// Returns null if anyone has no time for this area.
export function score(times, days) {
  if (!times.length || times.length !== days.length || !times.every(isTime)) return null;
  const weekly = times.map((t, i) => t * days[i] * 2);
  const total = weekly.reduce((a, b) => a + b, 0);
  return {
    weekly,
    total,
    gap: Math.max(...weekly) - Math.min(...weekly),
    longest: Math.max(...times),
    average: total / (2 * days.reduce((a, b) => a + b, 0)),
  };
}

// a is at least as quick as b for everyone, and quicker for someone.
const beats = (a, b) => a.every((t, i) => t <= b[i]) && a.some((t, i) => t < b[i]);

const least = xs => (xs.length ? Math.min(...xs) : null);

// areas: [{code, times}]. Returns every area once, in one of four lists:
//   ranked       qualifies; carries rank, and tied when another area shares it
//   excluded     everyone can get there, but it breaks a rule. outs lists every
//                one: { why: "limit", who, by }, { why: "budget", by },
//                { why: "central" } or { why: "far", by }
//   unplaced     no figure for something being weighed; lacks says what
//   unreachable  someone has no time (missing data, or no direct ride)
// limits: each person's longest acceptable trip, 0 for none. budget: the most
// that cost(area) may be, 0 for none. An area with no known cost is unplaced
// while there is a budget: it might fit and it might not.
// closest: the least you would have to stretch for somewhere to qualify, in
// minutes with the budget kept, and in pounds with the time limits kept.
export function rankAreas(areas, days, { rank = "total", limits = [], central = true, criteria = [], weights = {}, budget = 0, cost = () => undefined } = {}) {
  const scored = [], unreachable = [];
  for (const a of areas) {
    const s = score(a.times, days);
    if (s) scored.push({ ...a, ...s });
    else unreachable.push({ ...a, missing: a.times.flatMap((t, i) => (isTime(t) ? [] : [i])) });
  }
  const over = a => Math.max(0, ...a.times.map((t, i) => (limits[i] ? t - limits[i] : 0)));
  const above = a => (budget ? Math.max(0, cost(a) - budget) : 0);   // NaN when the cost is unknown
  const own = a => [
    ...a.times.flatMap((t, who) => (limits[who] && t > limits[who] ? [{ why: "limit", who, by: t - limits[who] }] : [])),
    ...(above(a) > 0 ? [{ why: "budget", by: above(a) }] : []),
    ...(!central && isCentral(a.code) ? [{ why: "central" }] : []),
  ];
  // The best possible trip is judged among places you could actually choose.
  const best = Math.min(...scored.filter(a => !own(a).length && !Number.isNaN(above(a))).map(a => a.average));
  const outs = a => {
    const rules = own(a);
    return !rules.length && rank === "fair" && a.average > best + FAIR_SLACK + 1e-9 ? [{ why: "far", by: a.average - best }] : rules;
  };
  const [first, second] = rank === "fair" ? ["gap", "total"] : ["total", "gap"];
  const order = (a, b) => a[first] - b[first] || a[second] - b[second]
    || a.longest - b.longest || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

  const inside = scored.filter(a => !outs(a).length);
  const field = inside.filter(a => !Number.isNaN(above(a)));
  let ranked, unplaced = [];
  if (rank === "mix") ({ ranked, unplaced } = weigh(scored, field, criteria, weights));
  else {
    ranked = field.sort(order);
    ranked.forEach((a, i) => {
      const prev = ranked[i - 1];
      a.tied = !!prev && prev[first] === a[first];
      a.rank = a.tied ? prev.rank : i + 1;
      if (a.tied) prev.tied = true;
    });
  }
  unplaced.push(...inside.filter(a => Number.isNaN(above(a))).map(a => ({ ...a, lacks: ["cost"] })));
  for (const a of ranked) a.unbeaten = !scored.some(b => beats(b.times, a.times));
  // A place with no figure for something that counts would still not be placed.
  const lacking = a => rank === "mix" && criteria.some(c => weights[c.id] > 0 && !Number.isFinite(c.of(a)));
  const able = scored.filter(a => (central || !isCentral(a.code)) && !Number.isNaN(above(a)) && !lacking(a));
  return {
    ranked, unplaced, unreachable,
    excluded: scored.map(a => ({ ...a, outs: outs(a) })).filter(a => a.outs.length).sort(order),
    closest: {
      mins: least(able.filter(a => above(a) === 0).map(over)),
      cost: least(able.filter(a => over(a) === 0).map(above)),
    },
  };
}

// ---------- words ----------

export function duration(mins) {
  const m = Math.round(mins), h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`;
}

export function explain(rank, people = 2) {
  const your = people > 2 ? "all your" : "both your";
  return {
    mix: "Scores every district on what you say matters, from 0 to 100, and puts the best match first.",
    total: `Adds up ${your} travel for a whole week, there and back, and puts the lowest total first.`,
    fair: `Puts the smallest gap between your weekly travel times first, skipping anywhere that adds more than ${FAIR_SLACK} minutes to your best possible average trip.`,
  }[rank];
}

const list = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);

// Who has the longer trip in one area. names: ["A", "B"].
export function splitText(times, names) {
  const hi = Math.max(...times), lo = Math.min(...times);
  if (hi === lo) return times.length > 2 ? "The same trip for everyone." : "The same trip for both.";
  const who = v => names.filter((_, i) => times[i] === v);
  const slow = who(hi), quick = who(lo);
  return `${list(slow)} ${slow.length > 1 ? "travel" : "travels"} ${hi - lo} min longer each way than ${list(quick)}.`;
}

// What moving from one area to another does to each person's trip.
export function tradeText(from, to, names) {
  if (!from.times.every(isTime) || !to.times.every(isTime)) {
    return `${from.name} and ${to.name} cannot be compared: someone has no route.`;
  }
  const diffs = to.times.map((t, i) => t - from.times[i]);
  const part = (sign, verb) => list(diffs.flatMap((d, i) =>
    Math.sign(d) === sign ? [`${names[i]} ${verb} ${Math.abs(d)} min`] : []));
  const saves = part(-1, "saves"), loses = part(1, "loses");
  const head = `${to.name} instead of ${from.name}: `;
  if (!saves && !loses) return `${head}no difference for anyone.`;
  const same = names.filter((_, i) => diffs[i] === 0);
  const tail = same.length ? `, no change for ${list(same)}` : "";
  return `${head}${[saves, loses].filter(Boolean).join(", ")} each way${tail}.`;
}

// ---------- URL state ----------
// #shared=kings-cross:3:10:45,canary-wharf:5&rank=mix&w=total.3,gap.2&pin=E3,N1
// A person is station:days:minutes on to the desk:longest trip. The link only
// ever holds a listed station, never an address.

const clampInt = (v, lo, hi, dflt) => {
  const n = /^\d+$/.test(v ?? "") ? Number(v) : dflt;
  return Math.min(hi, Math.max(lo, n));
};
const snap = (v, r, dflt) => Math.round(clampInt(v, r.min, r.max, dflt) / r.step) * r.step;
const limitOf = v => (Number(v) > 0 ? snap(v, LIMIT, LIMIT.max) : 0);

// layers: ids of the place data that is loaded.
export function parseShared(hash, knownDests, knownCodes, layers = []) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ""));
  if (!q.has("shared")) return null;
  // Links from before each person had a limit: one limit for everyone.
  const shared = q.get("rank") === "cap" ? snap(q.get("max"), LIMIT, 40) : 0;
  const people = [];
  for (const part of q.get("shared").split(",")) {
    const [id, days, extra, limit] = part.split(":");
    if (people.length < MAX_PEOPLE && knownDests.includes(id) && !people.some(p => p.id === id)) {
      people.push({ id, days: clampInt(days, 1, MAX_DAYS, MAX_DAYS), extra: snap(extra, EXTRA, 0), limit: limitOf(limit) || shared });
    }
  }
  for (const id of knownDests) {   // a damaged link still opens something usable
    if (people.length >= 2) break;
    if (!people.some(p => p.id === id)) people.push({ id, days: MAX_DAYS, extra: 0, limit: shared });
  }
  const known = ["total", "gap", "seat", ...layers], by = q.get("by");
  return {
    people,
    rank: RANKS.includes(q.get("rank")) ? q.get("rank") : "total",
    ...parseWeights(q.get("w"), known),
    home: HOMES.includes(q.get("home")) ? q.get("home") : HOMES[1],
    budget: Math.min(BUDGET_MAX, /^\d{1,9}$/.test(q.get("budget") ?? "") ? Number(q.get("budget")) : 0),
    central: q.get("central") !== "0",
    by: known.includes(by) || (known.includes("cost") && SOLD.includes(by)) || people.some((_, i) => by === "abc"[i]) ? by : "",
    route: q.get("route") === "direct" ? "direct" : "any",
    pins: [...new Set((q.get("pin") || "").split(","))].filter(c => knownCodes.includes(c)).slice(0, MAX_PINS),
  };
}

const personHash = p => [p.id, p.days, p.extra || 0, p.limit || 0].join(":").replace(/(:0)+$/, "");

export function sharedHash(s) {
  return "#shared=" + s.people.map(personHash).join(",")
    + `&rank=${s.rank}`
    + (s.rank === "mix" ? `&w=${weightsHash(s.weights)}` : "")
    + (s.home && (s.budget || s.home !== HOMES[1]) ? `&home=${s.home}` : "")
    + (s.budget ? `&budget=${s.budget}` : "")
    + (s.central === false ? "&central=0" : "")
    + (s.by ? `&by=${s.by}` : "")
    + (s.route === "direct" ? "&route=direct" : "")
    + (s.pins.length ? `&pin=${s.pins.join(",")}` : "");
}
