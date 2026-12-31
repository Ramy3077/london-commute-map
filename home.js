// What a home costs and what is around it, in words. Pure functions, no DOM.
// Tested by tests/home.test.js.

const pounds = v => `£${Math.round(v).toLocaleString("en-GB")}`;
export const THIN_SALES = 30;    // the same cut-offs as places.py
export const SPLIT = 75;         // a borough holding less of a district than this is only part of the story

export const homeName = id => ({
  rentone: "a 1-bed", renttwo: "a 2-bed", rentthree: "a 3-bed", rentfour: "a 4-bed or larger home",
  flat: "a flat", house: "a house",
}[id]);

// "£2,000", "2k", "0.55m" or "2000 pcm" as typed. Anything else is no budget.
export function readBudget(text, max) {
  const plain = String(text).replace(/[£,\s]/g, "");
  const m = /^(\d+(?:\.\d+)?)(k|m)?(?:pcm|pm|amonth|permonth)?$/i.exec(plain);
  const n = m ? m[1] * ({ k: 1e3, m: 1e6 }[m[2]?.toLowerCase()] ?? 1) : Number(plain);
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
    const [[name, percent], ...others] = borough, rest = others.map(([b]) => b);
    if (!rest.length) return { value, thin: false, text: `${pounds(value)} a month`, note: `${name} average`, where: ` across ${name}` };
    const mix = `${percent}% ${name}, the rest ${[rest.slice(0, -1).join(", "), rest.at(-1)].filter(Boolean).join(" and ")}`;
    return { value, thin: percent < SPLIT, text: `about ${pounds(value)} a month`, note: `Weighted average: ${mix}`, where: "", mix };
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
        ? `${homeName(cost.home)[0].toUpperCase()}${homeName(cost.home).slice(1)} averages ${f.text}${f.where}, ${pounds(by)} over your budget.${f.mix ? ` That is a weighted average: ${f.mix}.` : ""}`
        : `The typical ${cost.home} sold for ${f.text}, ${pounds(by)} over your budget.${f.thin ? ` That rests on ${f.note}.` : ""}`;
    }
    if (why === "far") return `Adds ${Math.round(by)} min to your best possible average trip.`;
    return "City or West End, which you left out.";
  }).join(" ");
}

// The budget is compared with an average, so a near miss is hardly a miss.
export const justOver = (a, budget) => a.outs.length === 1 && a.outs[0].why === "budget" && a.outs[0].by <= budget * 0.05;
export const justOverText = n => (n ? `${n} more ${n === 1 ? "is" : "are"} within 5% of your budget, first under \u201cdropped out\u201d.` : "");

// When nothing qualifies: the smallest change that would let somewhere in.
export function nearestText({ mins, cost }) {
  const ways = [mins > 0 && `${mins} more minute${mins === 1 ? "" : "s"} on the time limit`, cost > 0 && `${pounds(cost)} more on the budget`].filter(Boolean);
  return ways.length ? `Nowhere fits everything you set. The smallest change that would let somewhere in is ${ways.join(", or ")}.`
    : "Nowhere fits everything you set. Relax more than one of your limits.";
}

// The sentence above the list: what cost does and does not do here.
export function costNote(rank, weights, budget, layer) {
  const counts = (rank === "mix" && weights.cost > 0) || budget > 0;
  return counts && layer ? layer.short : "Cost is not part of this order. Set a budget, or weigh it, to include it.";
}
