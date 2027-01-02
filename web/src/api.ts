import binghamUrl from "../../harp/data/bingham.json?url";
import { onlineQuestion, usualAnswer } from "./usual";

// Talks to the HARP API. The types match what api/main.py sends.

export type Point = number[]; // x, y, height, then more columns

export interface Road {
  id: string;
  name: string | null;
  from: string;
  to: string;
  one_way: boolean;
  surface: string;
  blocked: string | null; // why nobody may use it
  points: Point[];
  speed_limit_kmh?: number | null;
  width?: number | null; // metres of driving surface. null: use the rule in width.ts
  design?: Corner[] | null; // how it was drawn, so it can be changed later. Trucks only use the points
}

/** A corner of a drawn road. The first and last are its ends. */
export interface Corner {
  x: number;
  y: number;
  radius: number; // metres, 0 for a sharp corner
  height: number | null; // null: on an even slope between the heights that are set
  slope?: number | null; // percent, used in place of a height while drawing
}

export interface Place {
  id: string;
  kind: "shovel" | "crusher" | "dump" | "parking" | "other";
  junction: string;
  certainty?: string;
  note?: string;
  crusher_t_per_h?: number | null; // a crusher's own limit
}

export interface MineMap {
  name: string;
  junctions: Record<string, { x: number; y: number; height: number }>;
  roads: Road[];
  places: Place[];
  speed_limit_kmh?: number;
  licence?: string;
  ground?: string; // "bingham" when the 3D view can show the ground there
  assumptions?: string[];
  point_columns?: string[];
}

export interface Warnings {
  warnings: string[];
  more_warnings: number;
}

export interface OpenedMap extends Warnings {
  map: MineMap;
}

export interface MapFile {
  name: string;
  text: string;
}

export interface RouteResult {
  metres: number;
  seconds: number;
  fuel_litres: { low: number; middle: number; high: number };
  roads: { id: string; forward: boolean }[];
  points: Point[]; // x, y, height, metres, seconds, kmh
}

/** Changes to harp/data/loading.json. Anything left out keeps its usual value. */
export interface LoadingSettings {
  solid_density?: number;
  swell_percent?: number;
  fill_percent?: number;
  bucket_m3?: number;
  passes?: number;
  pass_seconds?: number;
  load_seconds?: number;
  to_load_seconds?: number;
  to_dump_seconds?: number;
  dump_seconds?: number;
}

/** One loaded truck, as worked out by harp/loading.py. */
export interface Load {
  passes: number;
  payload_t: number;
  payload_percent: number;
  bucket_t: number;
  solid_m3: number;
  to_load_seconds: number;
  load_seconds: number;
  to_dump_seconds: number;
  dump_seconds: number;
  warnings: string[];
}

export interface Plan {
  loading?: Load; // missing from a server that is older than this page
  truck: string;
  load: "loaded" | "empty";
  same_route: boolean;
  shortest: RouteResult;
  fastest: RouteResult;
  note: string;
}

export interface TripSettings {
  start: string;
  end: string;
  driving: "safe" | "ultra-safe";
  speed_limit_kmh: number | null;
  max_grade_percent: number | null;
  closed: string[];
  loading?: LoadingSettings;
  map?: MineMap; // left out for Bingham Canyon, which the server already has
}

export interface FleetSettings extends Omit<TripSettings, "start" | "end"> {
  hauls: { shovel: string; dump: string; trucks: number }[];
  dump_spots: Record<string, number>;
  crushers: Record<string, { rate_t_per_h?: number; hopper_t?: number }>;
  blast?: { x: number; y: number; minute: number; clear_m?: number; close_before_min?: number; reopen_after_min?: number };
  rockfalls?: { picked: { road: string; minute: number }[]; number: number; clear_min: number };
  breakdowns?: BreakRates;
  dispatch?: { rule: DispatchRule; ratio?: number; margin_loads?: number };
  fuel_l_per_h?: number; // measured, for each hour a truck works
  prices?: Record<string, number>; // the names are in harp/cost.py
  hours?: number;
  availability_percent?: number;
  utilisation_percent?: number;
  shifts?: number; // random shifts to play. 0: every trip takes its planned time
  seed?: number;
  show?: ShownShift; // which of them to describe in full
  traffic?: boolean; // false: trucks pass each other freely
}

/** Average hours, and the minutes before trucks leave a broken shovel. */
export interface BreakRates {
  truck_between_h: number;
  truck_repair_h: number;
  shovel_between_h: number;
  shovel_repair_h: number;
  patience_min: number;
}

/** What broke in the shift shown, and what breakdowns cost on average. */
export interface BreakdownsResult extends BreakRates {
  events: { truck: number | null; shovel: string | null; seconds: number; until: number; where: "road" | "shovel" | "dump" }[];
  down_h: number; // hours that trucks stood broken, added up
  moved_trucks: number; // times a truck left a broken shovel
  average_trucks: number; // breakdowns in a shift
  average_shovels: number;
  tonnes_without: number;
}

export type ShownShift = "typical" | "lowest" | "highest" | number; // a number keeps the same random shift, from 0
export type DispatchRule = "soonest" | "queue" | "idle";

/** US dollars. */
export interface Money {
  low: number;
  middle: number;
  high: number;
}

/** Litres for each hour a truck works, beside what Caterpillar saw in use. */
export interface FuelRate {
  l_per_h: number;
  seen_l_per_h: [number, number];
  measured: boolean;
}

/** Haulage only, on average over the random shifts. */
export interface CostResult {
  total: Money;
  parts: Record<string, Money>;
  per_tonne: Money | null;
  running_per_tonne: Money | null;
  per_ore_tonne: Money | null;
  tonnes: number;
}

export interface FleetOption {
  trucks: number[]; // to own, at each shovel
  tonnes: number;
  ratio: number | null;
  cost_per_tonne: Money | null;
  total: Money;
}

export interface Cheapest {
  shovels: string[];
  target_t: number | null;
  most_t: number;
  close: [number, number]; // these numbers of trucks cost about the same
  close_percent: number;
  now: FleetOption;
  best: FleetOption | null; // null: no fleet moves the target
  rows: FleetOption[];
}

export interface CrusherResult {
  rate_t_per_h: number;
  hopper_t: number;
  crushed_t: number;
  left_t: number; // in the hopper at the end
  busy_percent: number;
}

/** The trucks of one shovel, after a shift worked out by harp/fleet.py. */
export interface HaulResult {
  shovel: string;
  dump: string;
  trucks: number;
  working: number; // not broken down
  metres: number;
  trips: number;
  tonnes: number;
  match_factor: number;
  balanced_trucks: number;
  round_trip_seconds: number;
  shovel_busy_percent: number;
  shovel_wait_seconds: number;
  dump_wait_seconds: number;
  average_trucks?: number; // with dispatch
  behind_seconds?: number; // lost behind other trucks on the road, for each round trip
}

/** The same shift with other numbers of trucks at one shovel. */
export interface OtherNumbers {
  shovel: string;
  shifts: number; // random shifts behind each row
  rows: { working: number; tonnes: number; shovel_busy_percent: number; waiting_percent: number }[];
}

export interface DrivenRoute {
  roads: { id: string; forward: boolean }[];
  points: Point[]; // x, y, height, metres, seconds, kmh
}

export interface FleetResult {
  loading: Load;
  worked_hours: number;
  tonnes: number;
  solid_m3: number;
  trips: number;
  fuel_litres: RouteResult["fuel_litres"];
  fuel_rate?: FuelRate;
  cost?: CostResult;
  dump_busy_percent: Record<string, number>;
  crushers: Record<string, CrusherResult>;
  notes: string[];
  hauls: HaulResult[];
  routes: { loaded: DrivenRoute; empty: DrivenRoute }[]; // for each haul
  visits: number[][]; // truck, 1 at its shovel or 0 at its dump, arrive, start, leave, go, ready, drive, tonnes, the haul it goes to next, 1 if ore or waste was behind, 1 if it left a broken shovel
  random?: RandomShifts | null; // null when every trip takes its planned time
  moved_to?: Record<string, number>; // tonnes to each dump, on average over the random shifts
  late?: Record<string, number[][]>; // drives held up by others: visit number -> [planned, real seconds since it set off]
  tonnes_without_traffic?: number | null;
  blast?: BlastResult | null;
  rockfalls?: RockfallsResult | null;
  dispatch?: DispatchResult | null;
  breakdowns?: BreakdownsResult | null;
  repairs?: Record<string, number[][]>; // times a truck stood broken: visit number -> [from, to]
  detours?: DrivenRoute[]; // ways round a closed road, or to another shovel
  by_detour?: Record<string, number>; // visit number -> its place in detours
  blocks?: Record<string, number[][]>; // waits for rock: visit number -> [from, to]
}

/** Tonnes moved in each of the random shifts. 8 in 10 are between low and high. */
export interface RandomShifts {
  shifts: number;
  seed: number;
  show: ShownShift;
  number?: number; // the shift described, from 0
  tonnes: number[];
  mean: number;
  low: number;
  high: number;
}

/** What dispatch did, on average over the random shifts. */
export interface DispatchResult {
  rule: DispatchRule;
  margin_loads: number;
  ratio: number | null; // target: tonnes of waste for each tonne of ore
  moved_ratio: number | null;
  changed: number; // drives to another shovel than the last one, in the shift shown
  tonnes_fixed: number | null; // the same trucks, each fixed to its shovel
}

/** Dispatch against the best fixed split of the same trucks. */
export interface Comparison {
  shifts: number;
  practice: number;
  splits: number;
  shovels: string[];
  rows: { name: "now" | "best" | DispatchRule; trucks: number[]; tonnes: number; ratio: number | null; better: number; cost_per_tonne: Money | null }[];
}

/** What a truck did about a rockfall. */
export interface RockDeed {
  truck: number;
  seconds: number;
  what: "another way" | "waits at stop" | "waits at junction" | "stops on road" | "already past";
  until: number | null;
  extra_seconds: number;
}

/** What rockfalls did in the shift shown, and cost on average. */
export interface RockfallsResult {
  falls: { road: string; minute: number; closes_seconds: number; opens_seconds: number; x: number; y: number; height: number; trucks?: RockDeed[] }[];
  clear_min: number;
  rerouted: number; // drives
  waited_trucks: number;
  waited_seconds: number; // for all trucks together
  tonnes_without: number; // on average, if there are random shifts
}

export interface BlastResult {
  x: number;
  y: number;
  minute: number;
  clear_m: number;
  closes_seconds: number;
  opens_seconds: number;
  held_trucks: number;
  held_seconds: number; // for all trucks together
  tonnes_without: number; // on average, if there are random shifts
}

/** The API answered, but could not do what was asked. */
export class Problem extends Error {
  problems: string[];

  constructor(problems: string[]) {
    super(problems.join(" "));
    this.problems = problems;
  }
}

const BASE: string = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

/** The website is on one host and the planning server, which sleeps when unused, on another. */
export const ONLINE = BASE !== "";

const RETRY_MS = 3000;
const GIVE_UP_MS = 120_000;
const QUICK_MS = 60_000; // a failure after longer than this was not the server waking, so the work is not asked for again
const pause = () => new Promise((resolve) => setTimeout(resolve, RETRY_MS));

/** fetch, but online it asks again while the server is waking. */
async function reach(url: string, init?: RequestInit): Promise<Response> {
  const started = Date.now();
  for (;;) {
    const tried = Date.now();
    const again = () => ONLINE && !init?.signal?.aborted && Date.now() - tried < QUICK_MS && Date.now() - started < GIVE_UP_MS;
    try {
      const response = await fetch(url, init);
      // The host answers 502 to 504 while it wakes. The server's own "busy" is a 503 that says what is wrong.
      const waking = [502, 503, 504].includes(response.status) && !(await response.clone().json().catch(() => null))?.problems;
      if (!waking || !again()) return response;
    } catch (error) {
      if (!again()) throw error;
    }
    await pause();
    if (init?.signal?.aborted) throw new DOMException("The question was changed.", "AbortError");
  }
}

async function ask<T>(path: string, init?: RequestInit, url = BASE + path): Promise<T> {
  const response = await reach(url, init);
  const body = await response.json().catch(() => null);
  if (response.ok && body) return body as T;
  if (body && Array.isArray(body.problems)) throw new Problem(body.problems);
  if (response.status === 404)
    throw new Problem(["The planning server is running an older version of HARP than this page. Restart the server, then try again."]);
  throw new Problem([`The planning server is not working right now (error ${response.status}). Try again in a moment.`]);
}

/** Online the website brings the map itself, so the page opens while the server is still waking. */
export function getMap(signal: AbortSignal) {
  if (!ONLINE) return ask<MineMap>("/api/map", { signal });
  void fetch(BASE + "/api/health").catch(() => {}); // wake it now, before the first real question
  return ask<MineMap>("/api/map", { signal }, binghamUrl);
}

function send<T>(path: string, body: unknown, signal?: AbortSignal) {
  let question = typeof body === "string" ? JSON.parse(body) : body;
  if (ONLINE) {
    const saved = usualAnswer(path, question);
    if (saved) return ask<T>(path, { signal }, saved);
    question = onlineQuestion(question);
  }
  return ask<T>(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(question), signal });
}

export const getPlan = (settings: TripSettings, signal: AbortSignal) => send<Plan>("/api/plan", settings, signal);

/** settings: a FleetSettings, already written as JSON. */
export const getFleet = (settings: string, signal: AbortSignal) => send<FleetResult>("/api/fleet", settings, signal);

/** question: what was sent to getFleet. */
export const getOtherNumbers = (question: string, shovel: string, signal: AbortSignal) =>
  send<OtherNumbers>("/api/fleet/numbers", { ...JSON.parse(question), shovel }, signal);

export const getComparison = (question: string, signal: AbortSignal) => send<Comparison>("/api/fleet/compare", question, signal);

export const getCheapest = (question: string, target_t: number | null, signal: AbortSignal) =>
  send<Cheapest>("/api/fleet/cheapest", { ...JSON.parse(question), target_t }, signal);

export const checkMap = (map: MineMap, signal: AbortSignal) => send<Warnings>("/api/check", { map }, signal);

/** The server reads the files, so the rules for a map live in one place. */
export const openMap = (files: MapFile[]) => send<OpenedMap>("/api/open", { files });

/** A free server sleeps when unused and takes about a minute to wake, so keep trying. */
export async function getMapWhenAwake(signal: AbortSignal): Promise<MineMap> {
  const started = Date.now();
  for (;;) {
    try {
      return await getMap(signal);
    } catch (error) {
      if (signal.aborted || Date.now() - started > GIVE_UP_MS) throw error;
      await pause();
      if (signal.aborted) throw error;
    }
  }
}
