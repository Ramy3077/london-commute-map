// Weighing several things at once: scoring, the reasons behind a rank, and how
// steady that rank is. Pure functions, no DOM. Tested by tests/mix.test.js.
//
// A criterion is { id, ask, better: "low" | "high", of: area => number | undefined }.

export const MAX_WEIGHT = 4;
export const WEIGHT_WORDS = ["Off", "A little", "Some", "A lot", "Most"];
export const DEFAULT_WEIGHTS = { total: 3, gap: 2 };   // for a link that gives none
// Short trips can be turned down but not off. Otherwise a place an hour from
// both of you wins on being equally far.
export const minWeight = id => (id === "total" ? 1 : 0);

const has = v => typeof v === "number" && Number.isFinite(v);
const sorted = xs => [...xs].sort((a, b) => a - b);
const middle = xs => {
  const s = sorted(xs), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

// 100 is the best place on the map for this criterion, 0 is the worst tenth.
// Stopping at the worst tenth keeps one extreme place from squeezing the rest.
export function scaler(values, better) {
  const s = sorted(values.filter(has));
  if (better === "high") s.reverse();
  const best = s[0], worst = s[Math.min(s.length - 1, Math.floor(s.length * 0.9))];
  return v => (best === worst ? 100 : Math.max(0, Math.min(100, (100 * (worst - v)) / (worst - best))));
}

const byMatch = (a, b) => b.match - a.match || a.total - b.total || (a.code < b.code ? -1 : 1);
const same = (a, b) => Math.abs(a - b) < 1e-9;

// all: every area that can be scored, which sets the scales.
// field: the ones allowed into the ranking.
// Returns { ranked, unplaced }. An area with no figure for something that
// counts is unplaced and says what it lacks. Nothing is guessed for it.
export function weigh(all, field, criteria, weights) {
  const live = criteria.filter(c => weights[c.id] > 0);
  const scale = Object.fromEntries(live.map(c => [c.id, scaler(all.map(c.of), c.better)]));
  const ranked = [], unplaced = [];
  for (const a of field) {
    const lacks = live.filter(c => !has(c.of(a))).map(c => c.id);
    if (lacks.length) unplaced.push({ ...a, lacks });
    else ranked.push({ ...a, parts: Object.fromEntries(live.map(c => [c.id, scale[c.id](c.of(a))])) });
  }
  if (!ranked.length) return { ranked, unplaced };

  const matchOf = w => {
    const sum = live.reduce((s, c) => s + w[c.id], 0);
    return a => live.reduce((s, c) => s + a.parts[c.id] * w[c.id], 0) / sum;
  };
  const match = matchOf(weights), sum = live.reduce((s, c) => s + weights[c.id], 0);
  const typical = Object.fromEntries(live.map(c => [c.id, middle(ranked.map(a => a.parts[c.id]))]));
  for (const a of ranked) {
    a.match = match(a);
    // Points gained or lost against a typical place, by criterion.
    a.effects = live.map(c => ({ id: c.id, points: ((a.parts[c.id] - typical[c.id]) * weights[c.id]) / sum }))
      .sort((x, y) => Math.abs(y.points) - Math.abs(x.points));
  }
  ranked.sort(byMatch);
  ranked.forEach((a, i) => {
    const prev = ranked[i - 1];
    a.tied = !!prev && same(prev.match, a.match);
    a.rank = a.tied ? prev.rank : i + 1;
    if (a.tied) prev.tied = true;
    a.range = [a.rank, a.rank];
  });

  // Move each priority that is on one step either way and see where everything lands.
  for (const c of live) for (const step of [-1, 1]) {
    const w = { ...weights, [c.id]: weights[c.id] + step };
    if (w[c.id] < minWeight(c.id) || w[c.id] > MAX_WEIGHT || !live.some(x => w[x.id] > 0)) continue;
    const m = new Map(ranked.map((a, i) => [i, matchOf(w)(a)]));
    ranked.forEach((a, i) => {
      let rank = 1;
      for (const v of m.values()) if (v > m.get(i) + 1e-9) rank++;
      a.range = [Math.min(a.range[0], rank), Math.max(a.range[1], rank)];
    });
  }
  return { ranked, unplaced };
}

// Percent of a week's trips that need no change. rows: [fastest, direct, share]
// per person, where share is how much of the district has a direct ride. A
// direct ride much slower than changing is not one people would take, so it
// only counts within DIRECT_SLACK minutes of the fastest.
export const DIRECT_SLACK = 10;
export function seatShare(rows, days) {
  if (!rows.length || !rows.every(([any, , share]) => has(any) && has(share))) return undefined;
  const usable = ([any, direct, share]) => (has(direct) && direct - any <= DIRECT_SLACK ? share : 0);
  return Math.round((100 * rows.reduce((s, r, i) => s + usable(r) * days[i], 0)) / days.reduce((a, b) => a + b, 0));
}

// ---------- words ----------

const list = xs => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
export const ordinal = n => {
  const t = n % 100;
  return n + (t > 10 && t < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th");
};

export function whyText(area, ask) {
  const up = area.effects.filter(e => e.points >= 1), down = area.effects.filter(e => e.points <= -1);
  const say = es => list(es.slice(0, 2).map(e => ask(e.id)));
  if (!up.length && !down.length) return "Close to a typical place on everything you weigh.";
  return [up.length && `Helped by ${say(up)}.`, down.length && `Held back by ${say(down)}.`].filter(Boolean).join(" ");
}

export function steadyText([lo, hi]) {
  if (lo === hi) return `Stays ${ordinal(lo)} if you move anything you already weigh by one step.`;
  return `Between ${ordinal(lo)} and ${ordinal(hi)} if you move anything you already weigh by one step.`;
}

export function formatValue(v, unit) {
  if (!has(v)) return "no figure";
  if (unit === "£") return `£${Math.round(v).toLocaleString("en-GB")}`;
  if (unit === "%") return `${v}%`;
  if (unit === "zone") return `${v}`;
  return unit === "lines" ? `${v} ${v === 1 ? "line" : "lines"}` : `${v} ${unit}`;
}

// ---------- link ----------

export const weightsHash = w => Object.entries(w).filter(([, n]) => n > 0).map(([id, n]) => `${id}.${n}`).join(",");

// lost: things the link weighs that this map has no data for, so the page can
// say the ranking differs instead of quietly dropping them.
export function parseWeights(text, known) {
  const weights = {}, lost = [];
  for (const part of String(text ?? "").split(",")) {
    const m = /^([a-z]{2,12})\.([0-4])$/.exec(part);
    if (!m) continue;
    if (known.includes(m[1])) weights[m[1]] = Number(m[2]);
    else if (Number(m[2]) > 0 && lost.length < 5) lost.push(m[1]);
  }
  if (!Object.keys(weights).length) Object.assign(weights, DEFAULT_WEIGHTS);
  weights.total = Math.max(minWeight("total"), weights.total ?? 0);
  return { weights, lost };
}

// ---------- map classes ----------

// Splits figures into up to five groups of similar size for colouring. Returns
// the groups from the lowest figure up, and which group a figure is in.
export function classes(values, max = 5) {
  const s = sorted(values.filter(has)), starts = [];
  if (!s.length) return { groups: [], groupOf: () => -1 };
  const uniq = [...new Set(s)];
  if (uniq.length <= max) starts.push(...uniq);
  else for (let i = 0; i < max; i++) starts.push(s[Math.floor((i * s.length) / max)]);
  const cuts = [...new Set(starts)];
  const groupOf = v => cuts.filter(c => v >= c).length - 1;
  return { groups: cuts.map((lo, i) => [lo, s.filter(v => groupOf(v) === i).at(-1)]), groupOf };
}
