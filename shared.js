// Pure logic for the shared ("where can we both live?") mode: scoring, ranking,
// comparison text and URL state. No DOM, no network. Tested by tests/shared.test.js.

export const MAX_PEOPLE = 3;
export const MAX_PINS = 3;
export const MAX_DAYS = 5;
export const RANKS = ["total", "fair", "cap"];
export const CAP = { min: 15, max: 75, step: 5, start: 40 };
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

// areas: [{code, times}]. Returns every area once, in one of three lists:
//   ranked       qualifies; carries rank, and tied when another area shares it
//   excluded     everyone can get there, but it breaks the rule in force
//   unreachable  someone has no time (missing data, or no direct ride)
// shortestMax is the lowest limit at which anywhere at all would qualify.
export function rankAreas(areas, days, { rank = "total", max = CAP.start } = {}) {
  const scored = [], unreachable = [];
  for (const a of areas) {
    const s = score(a.times, days);
    if (s) scored.push({ ...a, ...s });
    else unreachable.push({ ...a, missing: a.times.flatMap((t, i) => (isTime(t) ? [] : [i])) });
  }
  const best = Math.min(...scored.map(a => a.average));
  const ok = rank === "cap" ? a => a.longest <= max
    : rank === "fair" ? a => a.average <= best + FAIR_SLACK + 1e-9
    : () => true;
  const [first, second] = rank === "fair" ? ["gap", "total"] : ["total", "gap"];
  const order = (a, b) => a[first] - b[first] || a[second] - b[second]
    || a.longest - b.longest || (a.code < b.code ? -1 : a.code > b.code ? 1 : 0);

  const ranked = scored.filter(ok).sort(order);
  ranked.forEach((a, i) => {
    const prev = ranked[i - 1];
    a.tied = !!prev && prev[first] === a[first];
    a.rank = a.tied ? prev.rank : i + 1;
    if (a.tied) prev.tied = true;
    a.unbeaten = !scored.some(b => beats(b.times, a.times));
  });
  return {
    ranked,
    excluded: scored.filter(a => !ok(a)).sort(order),
    unreachable,
    shortestMax: scored.length ? Math.min(...scored.map(a => a.longest)) : null,
  };
}

// ---------- words ----------

export function duration(mins) {
  const m = Math.round(mins), h = Math.floor(m / 60);
  return h ? (m % 60 ? `${h} h ${m % 60} min` : `${h} h`) : `${m} min`;
}

export function explain(rank, max, people = 2) {
  const [your, each] = people > 2 ? ["all your", "all of you"] : ["both your", "both of you"];
  return {
    total: `Adds up ${your} travel for a whole week, there and back, and puts the lowest total first.`,
    fair: `Puts the smallest gap between your weekly travel times first, skipping anywhere that adds more than ${FAIR_SLACK} minutes to your best possible average trip.`,
    cap: `Keeps only areas where the trip is ${max} minutes or less for ${each}, then puts the lowest weekly total first.`,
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
// #shared=kings-cross:3,canary-wharf:5&rank=cap&max=40&route=direct&pin=E3,N1

const clampInt = (v, lo, hi, dflt) => {
  const n = /^\d+$/.test(v ?? "") ? Number(v) : dflt;
  return Math.min(hi, Math.max(lo, n));
};

export function parseShared(hash, knownDests, knownCodes) {
  const q = new URLSearchParams(String(hash).replace(/^#/, ""));
  if (!q.has("shared")) return null;
  const people = [];
  for (const part of q.get("shared").split(",")) {
    const [id, days] = part.split(":");
    if (people.length < MAX_PEOPLE && knownDests.includes(id) && !people.some(p => p.id === id)) {
      people.push({ id, days: clampInt(days, 1, MAX_DAYS, MAX_DAYS) });
    }
  }
  for (const id of knownDests) {   // a damaged link still opens something usable
    if (people.length >= 2) break;
    if (!people.some(p => p.id === id)) people.push({ id, days: MAX_DAYS });
  }
  const max = clampInt(q.get("max"), CAP.min, CAP.max, CAP.start);
  return {
    people,
    rank: RANKS.includes(q.get("rank")) ? q.get("rank") : "total",
    max: Math.round(max / CAP.step) * CAP.step,
    route: q.get("route") === "direct" ? "direct" : "any",
    pins: [...new Set((q.get("pin") || "").split(","))].filter(c => knownCodes.includes(c)).slice(0, MAX_PINS),
  };
}

export function sharedHash(s) {
  return "#shared=" + s.people.map(p => `${p.id}:${p.days}`).join(",")
    + `&rank=${s.rank}`
    + (s.rank === "cap" ? `&max=${s.max}` : "")
    + (s.route === "direct" ? "&route=direct" : "")
    + (s.pins.length ? `&pin=${s.pins.join(",")}` : "");
}
