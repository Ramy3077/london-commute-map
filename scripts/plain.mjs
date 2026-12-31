import { km } from "../fairground/core.js";

// A network that knows the map and its trains, but only five averages of time.
export function plain(net, { stop, km: perKm, change, walk, first }) {
  return { stations: net.stations, lines: net.lines.map(l => ({ ...l, board: change })), access: null,
    hops: net.hops.map(([l, a, b]) => [l, a, b, stop + perKm * km(net.stations[a], net.stations[b])]),
    cost: { first, exit: 0, walk, walkMax: 2, busMax: 0, bus: 0, busFirst: 0, busWait: 0 } };
}
