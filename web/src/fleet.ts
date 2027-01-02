// What a user types about a shift with several trucks. The limits are in harp/fleet.py.

import blastData from "../../harp/data/blast.json";
import breakData from "../../harp/data/breakdown.json";
import costData from "../../harp/data/cost.json";
import crusherData from "../../harp/data/crusher.json";
import dispatchData from "../../harp/data/dispatch.json";
import rockfallData from "../../harp/data/rockfall.json";
import variationData from "../../harp/data/variation.json";
import type { BreakRates, DispatchRule, FleetSettings, MineMap, ShownShift } from "./api";
import { placeName } from "./format";

export interface FleetText {
  hauls: Record<string, { dump: string; trucks: string }>; // for each shovel
  spots: Record<string, string>; // for each dump
  crushers: Record<string, { rate: string; hopper: string }>; // for each crusher
  hours: string;
  availability: string;
  utilisation: string;
  blast: BlastText;
  rocks: RocksText;
  dispatch: DispatchText;
  breaks: BreakText;
  costs: CostText;
  fuel: string; // measured litres an hour
  luck: LuckText;
  traffic: boolean; // false: trucks pass each other freely
}

export interface RocksText {
  random: boolean;
  number: string;
  clear: string;
  picked: { road: string; minute: string }[]; // on roads the user chose
}

export type BreakText = { on: boolean } & Record<keyof BreakRates, string>;

/** The usual hours. Their source is in harp/data/breakdown.json. */
export const BREAKS: BreakRates = {
  truck_between_h: breakData.truck.between_h, truck_repair_h: breakData.truck.repair_h,
  shovel_between_h: breakData.shovel.between_h, shovel_repair_h: breakData.shovel.repair_h, patience_min: breakData.patience_min.value,
};

export type CostText = Record<string, string>; // price -> what was typed

/** The prices with a box. The others can only be changed in the API and the command. */
export const PRICES = [
  { name: "fuel_per_l", label: "Diesel ($ a litre)" }, { name: "driver_per_h", label: "Driver ($ an hour)" },
  { name: "tyre_price", label: "One tyre ($)" }, { name: "tyre_life_h", label: "Tyre life (h)" },
  { name: "repairs_per_h", label: "Repairs ($ an hour)" }, { name: "shovel_per_h", label: "One shovel ($ an hour)" },
  { name: "truck_price", label: "New truck ($)" }, { name: "truck_resale", label: "Worth after 20,000 h ($)" },
];

/** The usual price, or its range. */
export function usualPrice(name: string): string {
  const price = (costData as unknown as Record<string, { value: number; low?: number; high?: number }>)[name]!;
  return price.low === undefined ? String(price.value) : `${price.low} to ${price.high}`;
}

export interface DispatchText {
  on: boolean; // false: every truck keeps its shovel
  rule: DispatchRule;
  ratio: string; // tonnes of waste for each tonne of ore. "": what the fixed trucks move
  margin: string; // truckloads
}

export const MARGIN = String(dispatchData.margin_loads.value);

export const ROCKS = { number: rockfallData.number.value, clear: rockfallData.clear_min.value, minute: 240, most: 5 };

export interface LuckText {
  on: boolean; // trips differ
  shifts: string;
  seed: number;
  show: ShownShift;
}

export const SHIFTS = String(variationData.shifts);
export const ONLINE_SHIFTS = variationData.online_shifts;

export interface BlastText {
  on: boolean;
  place: string; // "" for the first shovel, or SPOT
  spot: [number, number] | null; // picked on the map
  minute: string;
  clear: string;
  before: string;
  after: string;
}

export const SPOT = "a spot on the map";
export const BLAST = { minute: 240, clear: blastData.clear_m.value, before: blastData.close_before_min.value, after: blastData.reopen_after_min.value };

export const TRUCKS = "10"; // an example, not any mine's real number

export const shovels = (mine: MineMap) => mine.places.filter((place) => place.kind === "shovel").map((place) => place.id);
export const dumps = (mine: MineMap) =>
  mine.places.filter((place) => place.kind === "crusher" || place.kind === "dump").map((place) => place.id);

export const EMPTY: FleetText = { hauls: {}, spots: {}, crushers: {}, hours: "", availability: "", utilisation: "",
  blast: { on: false, place: "", spot: null, minute: "", clear: "", before: "", after: "" },
  rocks: { random: false, number: "", clear: "", picked: [] },
  dispatch: { on: false, rule: "soonest", ratio: "", margin: "" },
  breaks: { on: false, truck_between_h: "", truck_repair_h: "", shovel_between_h: "", shovel_repair_h: "", patience_min: "" },
  costs: {}, fuel: "",
  luck: { on: true, shifts: "", seed: 1, show: "typical" }, traffic: true };

/** Where the blast is: a spot, a place, or else the first shovel. */
export const blastPlace = (text: FleetText, mine: MineMap): string => {
  const { place, spot } = text.blast;
  if (place === SPOT && spot) return SPOT;
  return mine.places.some((p) => p.id === place) ? place : shovels(mine)[0] ?? "";
};

/** The limits a crusher has when nothing is typed: the map's own, or else harp/data/crusher.json. */
export const normalCrusher = (mine: MineMap, id: string) => ({
  rate: mine.places.find((place) => place.id === id)?.crusher_t_per_h ?? crusherData.rate.t_per_h,
  hopper: crusherData.hopper.tonnes,
});

/** Where a shovel's trucks go when nothing was chosen: the last of several shovels digs waste, the others dig ore. */
export function normalDump(mine: MineMap, shovel: string): string {
  const all = shovels(mine);
  const [ore, waste] = (["crusher", "dump"] as const).map((kind) => mine.places.find((place) => place.kind === kind)?.id);
  if (ore && waste) return all.length > 1 && shovel === all.at(-1) ? waste : ore;
  return dumps(mine)[0] ?? "";
}

/** What a shovel's boxes hold: what was typed, or else the normal dump and an example number of trucks. */
export function haulOf(text: FleetText, mine: MineMap, shovel: string) {
  const typed = text.hauls[shovel];
  return { dump: typed && dumps(mine).includes(typed.dump) ? typed.dump : normalDump(mine, shovel), trucks: typed?.trucks ?? TRUCKS };
}

type FleetPart = Pick<FleetSettings, "hauls" | "dump_spots" | "crushers" | "blast" | "rockfalls" | "breakdowns" | "dispatch" | "prices" | "fuel_l_per_h" | "hours" | "availability_percent" | "utilisation_percent" | "shifts" | "seed" | "show" | "traffic">;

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
  const { luck } = text;
  if (luck.on && luck.shifts.trim() && !/^[1-9]\d*$/.test(luck.shifts.trim())) return "Random shifts must be a whole number above 0.";
  const part: FleetPart = { hauls, dump_spots, crushers, shifts: luck.on ? undefined : 0 };
  // Left out when nothing is typed: the server then plays its usual number, and online the website says how many (usual.ts).
  if (luck.on && luck.shifts.trim()) part.shifts = Number(luck.shifts.trim());
  if (!text.traffic) part.traffic = false;
  if (luck.on) Object.assign(part, { seed: luck.seed, show: luck.show });
  for (const [name, typed, what] of [
    ["hours", text.hours, "Shift length"],
    ["availability_percent", text.availability, "Availability"],
    ["utilisation_percent", text.utilisation, "Utilisation"],
    ["fuel_l_per_h", text.fuel, "Fuel for each truck"],
  ] as const) {
    if (!typed.trim()) continue;
    if (!Number.isFinite(Number(typed))) return `${what} must be a number.`;
    part[name] = Number(typed);
  }
  const { blast } = text;
  if (blast.on) {
    const place = blastPlace(text, mine);
    const at = mine.junctions[mine.places.find((p) => p.id === place)?.junction ?? ""];
    const [x, y] = place === SPOT ? blast.spot! : [at?.x ?? 0, at?.y ?? 0];
    const read = (typed: string, normal: number) => (typed.trim() ? Number(typed) : normal);
    const wanted = {
      x, y, minute: read(blast.minute, BLAST.minute), clear_m: read(blast.clear, BLAST.clear),
      close_before_min: read(blast.before, BLAST.before), reopen_after_min: read(blast.after, BLAST.after),
    };
    if (!Object.values(wanted).every(Number.isFinite)) return "The blast's boxes must hold numbers.";
    part.blast = wanted;
  }
  const { rocks } = text;
  const picked = rocks.picked.filter(({ road }) => mine.roads.some((r) => r.id === road && !r.blocked));
  if (rocks.random || picked.length) {
    if (blast.on) return "Choose a blast or rockfalls, not both in one shift. Switch one of them off.";
    const number = rocks.random ? Number(rocks.number.trim() || ROCKS.number) : 0;
    if (!Number.isInteger(number) || number < 0) return "Random rockfalls must be a whole number.";
    const wanted = { number, clear_min: Number(rocks.clear.trim() || ROCKS.clear),
      picked: picked.map(({ road, minute }) => ({ road, minute: Number(minute.trim() || ROCKS.minute) })) };
    if (![wanted.clear_min, ...wanted.picked.map((fall) => fall.minute)].every(Number.isFinite)) return "The rockfall boxes must hold numbers.";
    part.rockfalls = wanted;
  }
  const { breaks } = text;
  if (breaks.on) {
    if (blast.on || part.rockfalls) return `Choose breakdowns or ${blast.on ? "a blast" : "rockfalls"}, not both in one shift. Switch one of them off.`;
    const rates = { ...BREAKS };
    for (const name of Object.keys(BREAKS) as (keyof BreakRates)[]) if (breaks[name].trim()) rates[name] = Number(breaks[name]);
    if (!Object.values(rates).every(Number.isFinite)) return "The breakdown boxes must hold numbers.";
    part.breakdowns = rates;
  }
  const prices: Record<string, number> = {};
  for (const { name, label } of PRICES) {
    const typed = text.costs[name]?.trim();
    if (!typed) continue;
    if (!Number.isFinite(Number(typed))) return `${label.split(" (")[0]} must be a number.`;
    prices[name] = Number(typed);
  }
  if (Object.keys(prices).length) part.prices = prices;
  const { dispatch } = text;
  if (dispatch.on) {
    if (blast.on) return "Choose a blast or dispatch, not both in one shift. Switch one of them off.";
    if (hauls.length < 2) return "Dispatch needs trucks at two shovels or more. With one there is nothing to choose.";
    const wanted: FleetSettings["dispatch"] = { rule: dispatch.rule, margin_loads: Number(dispatch.margin.trim() || MARGIN) };
    if (dispatch.ratio.trim()) wanted.ratio = Number(dispatch.ratio);
    if (![wanted.margin_loads, wanted.ratio ?? 0].every(Number.isFinite)) return "The dispatch boxes must hold numbers.";
    part.dispatch = wanted;
  }
  return part;
}
