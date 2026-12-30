// What a user types about a shift with several trucks. The limits are in harp/fleet.py.

import type { FleetSettings, MineMap } from "./api";
import { placeName } from "./format";

export interface FleetText {
  hauls: Record<string, { dump: string; trucks: string }>; // for each shovel
  spots: Record<string, string>; // for each dump
  hours: string;
  availability: string;
  utilisation: string;
}

export const TRUCKS = "10"; // an example, not any mine's real number

export const shovels = (mine: MineMap) => mine.places.filter((place) => place.kind === "shovel").map((place) => place.id);
export const dumps = (mine: MineMap) =>
  mine.places.filter((place) => place.kind === "crusher" || place.kind === "dump").map((place) => place.id);

export const EMPTY: FleetText = { hauls: {}, spots: {}, hours: "", availability: "", utilisation: "" };

/** What a shovel's boxes hold: what was typed, or else the first dump on the map. */
export function haulOf(text: FleetText, mine: MineMap, shovel: string) {
  const typed = text.hauls[shovel];
  const there = dumps(mine);
  return { dump: typed && there.includes(typed.dump) ? typed.dump : there[0] ?? "", trucks: typed?.trucks ?? TRUCKS };
}

type FleetPart = Pick<FleetSettings, "hauls" | "dump_spots" | "hours" | "availability_percent" | "utilisation_percent">;

/** What to send, or a sentence that says what to correct. A shovel with 0 trucks is left out. */
export function readFleet(text: FleetText, mine: MineMap): FleetPart | string {
  if (!shovels(mine).length || !dumps(mine).length) return "This map needs a shovel, and a crusher or a dump, to simulate a shift.";
  const wrong = (what: string) => `${what} must be a whole number.`;
  const hauls: FleetPart["hauls"] = [];
  for (const shovel of shovels(mine)) {
    const { dump, trucks } = haulOf(text, mine, shovel);
    if (!/^\d+$/.test(trucks.trim())) return wrong(`Trucks at ${placeName(shovel)}`);
    if (Number(trucks)) hauls.push({ shovel, dump, trucks: Number(trucks) });
  }
  if (!hauls.length) return "Give at least one shovel some trucks.";
  const dump_spots: Record<string, number> = {};
  for (const dump of new Set(hauls.map((haul) => haul.dump))) {
    const spots = text.spots[dump]?.trim();
    if (!spots) continue;
    if (!/^\d+$/.test(spots)) return wrong(`Dump spots at ${placeName(dump)}`);
    dump_spots[dump] = Number(spots);
  }
  const part: FleetPart = { hauls, dump_spots };
  for (const [name, typed, what] of [
    ["hours", text.hours, "Shift length"],
    ["availability_percent", text.availability, "Availability"],
    ["utilisation_percent", text.utilisation, "Utilisation"],
  ] as const) {
    if (!typed.trim()) continue;
    if (!Number.isFinite(Number(typed))) return `${what} must be a number.`;
    part[name] = Number(typed);
  }
  return part;
}
