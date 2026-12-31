// Decide which journeys "fetch_tfl_times.py --out-of-hours" asks TfL about, and
// write them to scripts/tfl_plan_out_of_hours.json. The same input always gives
// the same plan. Needs nothing installed.
//
//   matrix  the 23 morning test homes the page has a train for, to 16 of the 24
//           test places, on Friday evening and again on Saturday afternoon. This
//           is the test. All 8 hidden places are in it. No journey, morning or
//           later, that the model learns from touches these homes or hidden places.
//   train   morning learning journeys asked again, half on each day. The same
//           journey at two times shows what the time changes and nothing else.
import { readFileSync, writeFileSync } from "node:fs";

const read = p => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const plan = read("./tfl_plan.json"), names = plan.stations.map(s => s[0]);
const onPage = new Set(read("../data/fairground.json").stations.map(s => s.name));
const EACH = 507;       // learning journeys a day: 1,750 in all, leaving 50 of 1,800 requests
const PLACES = ["King's Cross St Pancras", "Oxford Circus", "Waterloo", "London Bridge", "Liverpool Street", "Camden Town", "Stratford", "Clapham Junction"];

const homes = plan.homes.filter(h => onPage.has(h)), journeys = [];
for (const h of homes) for (const p of [...PLACES, ...plan.hidden]) for (const when of ["friday", "saturday"]) journeys.push(["matrix", names.indexOf(h), names.indexOf(p), when]);
// The morning plan took turns between busy destinations and any destination, so
// take them two at a time to give both days some of each.
const count = { friday: 0, saturday: 0 };
plan.journeys.filter(j => j[0] === "train").forEach(([, a, b], i) => {
  const when = (i >> 1) % 2 ? "saturday" : "friday";
  if (count[when]++ < EACH) journeys.push(["train", a, b, when]);
});

const secret = new Set([...homes, ...plan.hidden]);
if (journeys.some(([set, a, b]) => a < 0 || b < 0 || (set === "train" && (secret.has(names[a]) || secret.has(names[b]))))) throw new Error("the test leaked into training");
writeFileSync(new URL("./tfl_plan_out_of_hours.json", import.meta.url), `{
"note": "Written by make_out_of_hours_plan.mjs. Each journey is [set, from, to, when], as positions in stations.",
"homes": ${JSON.stringify(homes)},
"places": ${JSON.stringify(PLACES)},
"hidden": ${JSON.stringify(plan.hidden)},
"stations": [
${plan.stations.map(s => JSON.stringify(s)).join(",\n")}
],
"journeys": [
${journeys.map(j => JSON.stringify(j)).join(",\n")}
]
}
`);
console.log(journeys.length, "journeys:", homes.length, "homes to", PLACES.length + plan.hidden.length, "places on 2 days, and", EACH, "learning journeys a day");
