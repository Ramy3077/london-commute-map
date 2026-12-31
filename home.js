// What a home costs and what is around it, in words. Pure functions, no DOM.
// Tested by tests/home.test.js.

const pounds = v => `£${Math.round(v).toLocaleString("en-GB")}`;
export const THIN_SALES = 30;    // the same cut-offs as places.py
export const SPLIT = 75;         // a borough holding less of a district than this is only part of the story

export const homeName = id => ({
  rentone: "a 1-bed", renttwo: "a 2-bed", rentthree: "a 3-bed", rentfour: "a 4-bed or larger home",
  flat: "a flat", house: "a house",
}[id]);

// "£2,000" or "2000 " as typed. Anything else is no budget.
export function readBudget(text, max) {
  const n = Number(String(text).replace(/[£,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.min(max, Math.round(n)) : 0;
}

export function shareText(budget, people, renting) {
  return renting && budget ? `${pounds(budget / people)} each a month if you split it evenly.` : "";
}

// What is known about one figure: { value, text, note, thin }.
// thin means it should look unsure wherever it is shown.
export function figure(layer, code) {
  const value = layer.values[code], n = layer.counts?.[code], borough = layer.boroughs?.[code];
  if (layer.cost === "buy") {
    const sales = n === 1 ? "1 sale" : `${n ?? 0} sales`;
    if (value === undefined) return { text: "no figure", note: n ? `only ${sales}` : "no sales", thin: true };
    const [lo, hi] = layer.middle[code], thin = n < THIN_SALES;
    return { value, thin, text: `${thin ? "about " : ""}${pounds(value)}`, note: thin ? `only ${sales}` : sales,
      detail: `Half sold for between ${pounds(lo)} and ${pounds(hi)}.` };
  }
  if (layer.cost === "rent") {
    if (value === undefined) return { text: "no figure", note: "", thin: true };
    const [name, percent] = borough, split = percent < SPLIT;
    return { value, thin: split, borough: name, percent, text: `${pounds(value)} a month`, note: split ? `${name} average, but only ${percent}% of homes sold here are in it` : `${name} average` };
  }
  if (value === undefined) return { text: "no figure", note: "", thin: true };
  return { value, thin: false, text: null, note: layer.names?.[code] ?? "" };
}

// Why an area dropped out, one sentence per rule it breaks.
// people: [{ name, limit }]. cost: { home, budget, figure } for this area.
export function outText(outs, people, cost) {
  return outs.map(({ why, who, by }) => {
    if (why === "limit") return `${people[who].name}'s trip is ${people[who].limit + by} min, ${by} over their limit.`;
    if (why === "budget") {
      const f = cost.figure;
      return cost.home.startsWith("rent")
        ? `${homeName(cost.home)[0].toUpperCase()}${homeName(cost.home).slice(1)} averages ${f.text} across ${f.borough}, ${pounds(by)} over your budget.${f.thin ? ` Only ${f.percent}% of homes sold here are in ${f.borough}, so it is worth a check.` : ""}`
        : `The typical ${cost.home} sold for ${f.text}, ${pounds(by)} over your budget.${f.thin ? ` That rests on ${f.note}.` : ""}`;
    }
    if (why === "far") return `Adds ${Math.round(by)} min to your best possible average trip.`;
    return "City or West End, which you left out.";
  }).join(" ");
}

// When nothing qualifies: the smallest change that would let somewhere in.
export function nearestText({ mins, cost }) {
  const ways = [mins > 0 && `${mins} more minutes on the time limit`, cost > 0 && `${pounds(cost)} more on the budget`].filter(Boolean);
  return ways.length ? `Nowhere fits everything you set. The smallest change that would let somewhere in is ${ways.join(", or ")}.`
    : "Nowhere fits everything you set. Relax more than one of your limits.";
}

// The sentence above the list: what cost does and does not do here.
export function costNote(rank, weights, budget, layer) {
  const counts = (rank === "mix" && weights.cost > 0) || budget > 0;
  return counts && layer ? layer.short : "Cost is not part of this order. Set a budget, or weigh it, to include it.";
}
