// Read data/raw/tfl-journeys.jsonl (written by fetch_tfl_times.py) in terms of
// the stations in stations.mjs.
import { existsSync, readFileSync } from "node:fs";
import { km } from "../fairground/core.js";
import { bare, canon } from "./stations.mjs";

export const RAW = new URL("../data/raw/tfl-journeys.jsonl", import.meta.url);
export const LATER = new URL("../data/raw/tfl-out-of-hours.jsonl", import.meta.url);   // Friday evening, Saturday afternoon

export function readRaw(net, file = RAW) {
  if (!existsSync(file)) return null;
  const rows = readFileSync(file, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l));
  const byName = new Map(net.stations.map(s => [s.name, s])), stops = new Map();
  for (const r of rows) for (const [id, [name, lat, lng]] of Object.entries(r.stops || {})) {
    if (stops.get(id)) continue;
    const plain = canon(bare(name));
    let place = net.idName.get(id) ?? (byName.has(plain) ? plain : null);
    // A stop with a familiar name but far away is somewhere else.
    if (place && lat !== undefined && byName.has(place) && km(byName.get(place), { lat, lng }) > 0.6) place = null;
    if (!place && lat !== undefined) {
      const [d, s] = net.stations.map(s => [km(s, { lat, lng }), s]).sort((a, b) => a[0] - b[0])[0];
      if (d < 0.2) place = s.name;
    }
    stops.set(id, byName.has(place) ? place : null);
  }
  return rows.map(r => {
    const best = [...r.journeys].filter(j => j.min > 0).sort((a, b) => a.min - b.min)[0];
    return { set: r.set, when: r.when ?? "monday", from: r.from, to: r.to, min: best ? best.min : null, trains: r.journeys.flatMap(j => j.legs)
      .filter(l => l.via && l.min > 0).map(l => {
        const calls = [l.from, ...l.via, l.to].map(id => stops.get(id) ?? null).filter((x, i, a) => x && x !== a[i - 1]);
        return { mode: l.mode, line: l.line, min: l.min, calls, whole: !!stops.get(l.from) && !!stops.get(l.to) };
      }).filter(l => l.whole && l.calls.length > 1 && new Set(l.calls).size === l.calls.length) };
  });
}
