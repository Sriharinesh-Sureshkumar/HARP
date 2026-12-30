// What a user types about a shift with several trucks. The limits are in harp/fleet.py.

import crusherData from "../../harp/data/crusher.json";
import type { FleetSettings, MineMap } from "./api";
import { placeName } from "./format";

export interface FleetText {
  hauls: Record<string, { dump: string; trucks: string }>; // for each shovel
  spots: Record<string, string>; // for each dump
  crushers: Record<string, { rate: string; hopper: string }>; // for each crusher
  hours: string;
  availability: string;
  utilisation: string;
}

export const TRUCKS = "10"; // an example, not any mine's real number

export const shovels = (mine: MineMap) => mine.places.filter((place) => place.kind === "shovel").map((place) => place.id);
export const dumps = (mine: MineMap) =>
  mine.places.filter((place) => place.kind === "crusher" || place.kind === "dump").map((place) => place.id);

export const EMPTY: FleetText = { hauls: {}, spots: {}, crushers: {}, hours: "", availability: "", utilisation: "" };

/** The limits a crusher has when nothing is typed: the map's own, or else harp/data/crusher.json. */
export const normalCrusher = (mine: MineMap, id: string) => ({
  rate: mine.places.find((place) => place.id === id)?.crusher_t_per_h ?? crusherData.rate.t_per_h,
  hopper: crusherData.hopper.tonnes,
});

/** What a shovel's boxes hold: what was typed, or else the first dump on the map. */
export function haulOf(text: FleetText, mine: MineMap, shovel: string) {
  const typed = text.hauls[shovel];
  const there = dumps(mine);
  return { dump: typed && there.includes(typed.dump) ? typed.dump : there[0] ?? "", trucks: typed?.trucks ?? TRUCKS };
}

type FleetPart = Pick<FleetSettings, "hauls" | "dump_spots" | "crushers" | "hours" | "availability_percent" | "utilisation_percent">;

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
  const crushers: FleetPart["crushers"] = {};
  for (const place of mine.places) {
    const typed = text.crushers[place.id];
    if (place.kind !== "crusher" || !typed || !hauls.some((haul) => haul.dump === place.id)) continue;
    const limits: FleetPart["crushers"][string] = {};
    for (const [name, value, what] of [["rate_t_per_h", typed.rate, "Crusher limit"], ["hopper_t", typed.hopper, "Hopper size"]] as const) {
      if (!value.trim()) continue;
      if (!Number.isFinite(Number(value))) return `${what} at ${placeName(place.id)} must be a number.`;
      limits[name] = Number(value);
    }
    if (Object.keys(limits).length) crushers[place.id] = limits;
  }
  const part: FleetPart = { hauls, dump_spots, crushers };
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
