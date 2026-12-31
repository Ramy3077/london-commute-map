// The one list of places Fair Ground knows: every Tube, DLR, Overground,
// Elizabeth line and National Rail station in a box round zones 1 to 4 or so.
//
//   TfL stations, order on each line:  tfl-ts (MIT), a snapshot of TfL data (OGL v3.0)
//   National Rail-only stations:       uk-railway-stations (ODbL 1.0)
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { LINE_STATION_SEQUENCES, STATION_HUB_LIST, STATION_SEQUENCES_GENERATED_AT } from "tfl-ts/meta";
import { STOP_INDEX } from "tfl-ts/meta/stops";
import { km } from "../fairground/core.js";

const require = createRequire(import.meta.url);
export const ORDER_DATE = STATION_SEQUENCES_GENERATED_AT;
export const BOX = { south: 51.37, north: 51.65, west: -0.34, east: 0.13 };
const inBox = (lat, lng) => lat >= BOX.south && lat <= BOX.north && lng >= BOX.west && lng <= BOX.east;

// One name for each place that the sources list more than once.
export const SAME = {
  "London Euston": "Euston", "London Liverpool Street": "Liverpool Street",
  "London Paddington": "Paddington", "Paddington (H&C Line)-Underground": "Paddington", "Paddington (H&C Line)": "Paddington",
  "Stratford (London)": "Stratford", "Queens Park (London)": "Queen's Park",
  "Shepherd's Bush (Central)": "Shepherd's Bush", "Shepherds Bush": "Shepherd's Bush",
  "Custom House (for ExCel)": "Custom House", "New Cross ELL": "New Cross", "Battersea Power": "Battersea Power Station",
  "Cutty Sark (for Maritime Greenwich)": "Cutty Sark", "King's Cross St. Pancras": "King's Cross St Pancras",
  "London King's Cross": "King's Cross St Pancras", "London St Pancras International": "King's Cross St Pancras",
  "London St Pancras": "King's Cross St Pancras", "London Kings Cross": "King's Cross St Pancras",
  "St James Street (London)": "St James Street", "St James Street (Walthamstow)": "St James Street", "Cambridge Heath (London)": "Cambridge Heath",
  "Edgware Road (Circle Line)": "Edgware Road (Circle)", "Monument": "Bank", "Kensington (Olympia)": "Kensington Olympia",
  "Hammersmith (Dist&Picc Line)": "Hammersmith", "Hammersmith (H&C Line)": "Hammersmith", "Hammersmith (Met.)": "Hammersmith",
  "West Hampstead Thameslink": "West Hampstead", "Hayes (Kent)": "Hayes", "Queenstown Road (Battersea)": "Queenstown Road",
  "Northumberland Park (London)": "Northumberland Park", "St Margarets (London)": "St Margarets", "Highbury & Islington (London)": "Highbury & Islington",
  "London Waterloo": "Waterloo", "London Waterloo East": "Waterloo", "Waterloo East": "Waterloo", "London Victoria": "Victoria", "London Bridge ": "London Bridge",
  "London Charing Cross": "Charing Cross", "London Cannon Street": "Cannon Street", "London Marylebone": "Marylebone", "London Blackfriars": "Blackfriars",
  "London Fenchurch Street": "Fenchurch Street", "St. Johns": "St Johns", "Harrow-on-the-Hill": "Harrow on the Hill", "Richmond (London)": "Richmond",
};
export const AKA = {
  "Bank": ["Monument"], "King's Cross St Pancras": ["St Pancras", "KGX"], "Custom House": ["ExCeL"], "Cutty Sark": ["Maritime Greenwich"],
  "Tottenham Court Road": ["Soho"], "Kensington Olympia": ["Olympia"], "Clapham Junction": ["CLJ"],
};
export const bare = n => n.replace(/ (Underground|Rail|DLR|ELL) Station$/, "").replace(/ Station$/, "").replace(/ Rail$/, "");
export const canon = n => SAME[n] || n;
const FAR = new Set(["Heathrow Terminal 4", "Heathrow Terminal 5", "Heathrow Terminals 2 & 3"]);   // outside the box
const RAIL = { tube: "tube", dlr: "dlr", overground: "overground", "elizabeth-line": "elizabeth" };

export function load(base) {
  const lines = {};
  for (const [id, l] of Object.entries(LINE_STATION_SEQUENCES)) if (RAIL[l.modeName]) lines[id] = { name: l.lineName, mode: RAIL[l.modeName] };

  // Coordinates of TfL stations come from the package's stop index: by id, or for
  // an interchange, which it lists once for all its parts, by name.
  const at = new Map();
  for (let i = 0; i < STOP_INDEX.stationCount; i++) {
    const s = STOP_INDEX.at(i), c = [s.lat, s.lon ?? s.lng];
    at.set(s.id, c);
    if (s.id.startsWith("HUB")) at.set(canon(bare(s.name)), c);
  }
  const byName = new Map(), idName = new Map();
  const put = (name, lat, lng, extra = {}) => {
    const got = byName.get(name);
    if (!got) byName.set(name, { name, lat, lng, zone: "", lines: new Set(), ...extra });
    else Object.assign(got, extra);
    return byName.get(name);
  };
  // Places the first version already had keep the coordinates they were fitted with.
  for (const s of base.stations) { const p = put(canon(s.name), byName.get(canon(s.name))?.lat ?? s.lat, byName.get(canon(s.name))?.lng ?? s.lng); p.zone ||= s.zone; }
  for (const id of Object.keys(lines)) for (const s of LINE_STATION_SEQUENCES[id].stations) {
    const name = canon(bare(s.name)), c = at.get(s.id) || at.get(name);
    idName.set(s.id, name);
    if (!c && !byName.has(name) && !FAR.has(name)) throw new Error(`no position for ${name} (${s.id})`);
    if (!byName.has(name) && c && inBox(...c)) put(name, ...c);
  }

  const hops = new Map();
  for (const id of Object.keys(lines)) for (const r of LINE_STATION_SEQUENCES[id].orderedRoutes) {
    const stops = r.stationIds.map(s => idName.get(s));
    for (let i = 0; i + 1 < stops.length; i++) {
      const [a, b] = [stops[i], stops[i + 1]].sort();
      if (a !== b && byName.has(a) && byName.has(b)) hops.set(`${id}|${a}|${b}`, [id, a, b]);
    }
  }
  for (const [id, a, b] of hops.values()) { byName.get(a).lines.add(id); byName.get(b).lines.add(id); }

  for (const h of STATION_HUB_LIST) if (h.members.some(m => m.modes.includes("national-rail")))
    for (const m of h.members) { idName.set(m.id, canon(bare(m.name))); const s = byName.get(canon(bare(m.name))); if (s) s.rail = true; }
  for (const s of require("uk-railway-stations")) {
    if (!inBox(s.lat, s.long)) continue;
    const name = canon(s.stationName);
    if (byName.has(name)) { byName.get(name).rail ??= true; continue; }
    // The same place under another name, not a neighbour.
    const twin = [...byName.values()].find(t => km(t, { lat: s.lat, lng: s.long }) < 0.12 && !t.railOnly);
    if (twin) { twin.rail = true; idName.set("CRS:" + s.crsCode, twin.name); continue; }
    put(name, s.lat, s.long, { rail: true, railOnly: true });
  }
  return { stations: [...byName.values()].sort((a, b) => (a.name < b.name ? -1 : 1)), hops: [...hops.values()], lines, idName };
}
export const readBase = () => JSON.parse(readFileSync(new URL("../data/base.json", import.meta.url)));
