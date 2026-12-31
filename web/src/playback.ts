// Where every truck is at any moment of a simulated shift. harp/fleet.py has already worked out when
// each truck arrives, starts and leaves. This only looks those times up, so it can jump to any moment.
//
// Two things are for drawing only and change no result: queued trucks stand one behind the other on
// the road, and trucks keep to one side of a two-way road.

import truckData from "../../harp/data/cat_777.json";
import type { FleetResult, MineMap, Point, RockDeed } from "./api";
import type { Sites } from "./sites";
import { ruleWidth, widthOf } from "./width";

const QUEUE_GAP_M = truckData.size.length_m + 3; // assumed: from one truck's nose to the next one's
export const SPOT_GAP_M = truckData.size.operating_width_m + 2; // assumed: between trucks dumping side by side
const MOVE_UP_S = 8; // assumed: time to roll forward one place in a queue
const ASIDE_M = truckData.size.operating_width_m / 2; // assumed: how far to the side a broken truck stands. Near the edge of a two-way road
const REACH_M = 4; // the truck points from this far behind its middle to this far in front

/** Row numbers in a visit from the server. */
const [TRUCK, AT_SHOVEL, ARRIVE, START, LEAVE, GO, READY, DRIVE, TONNES, TO, STEERED, MOVED] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

/** A route moved to the driving side, with what is needed to look up a time or a distance. */
export interface Lane {
  points: number[][]; // x, y, height on the driving side
  metres: number[];
  seconds: number[];
  kmh: number[];
  length: number;
}

export interface Stop { // a shovel or a dump: all visits in the order they are served
  arrive: number[];
  start: number[];
  ready: number[]; // in place, so loading or dumping starts
  leave: number[];
  spots: number;
  trucks: number[];
  tip?: TipPlace; // where trucks tip when a plant or a waste pile is drawn. Set by planSites
}

export interface TipPlace { // the middle of the row of trucks, and which way their noses point
  x: number;
  y: number;
  east: number;
  north: number;
}

export interface Hopper {
  landed: number[]; // when each load starts to fall in
  emptyAt: number[]; // when it would run empty after each load, if no more came
  rate: number; // tonnes a second
  size: number;
}

interface Visit {
  atShovel: boolean;
  arrive: number;
  start: number;
  leave: number;
  ready: number; // when it is in place
  tonnes: number; // picked up or dumped here
  slow: number; // 1.1 when its next drive takes 10% longer than planned
  late: number[][] | null; // when other trucks hold that drive up: [planned seconds, real seconds since it set off]
  spot: number; // which of the stop's spots it uses
  go: number; // when it drives off. Later than "leave" while it waits for a blast
  lane: Lane; // the way it drives next
  blocks: number[][]; // [from, to] of its waits for rock
  parked: number; // metres along its next road where it waits until then
  stop: Stop;
  place: string;
  nextPlace: string; // where it drives to next
  next?: Stop;
  repairs: number[][]; // [from, to] of the times it stands broken on that drive
  moved: boolean; // it leaves a broken shovel, without a load
  steered: boolean; // dispatch chose that because ore or waste was behind
  order: number; // its place in the stop's lists
}

export interface Truck {
  id: string; // stays the same when other shovels get more or fewer trucks
  name: string;
  haul: number; // where it starts the shift. Dispatch may send it to others
  visits: Visit[];
  loaded: Lane;
  empty: Lane;
}

export interface Playback {
  trucks: Truck[];
  seconds: number;
  timing: Timing;
  stops: Map<string, Stop>; // by place
  hoppers: Map<string, Hopper>; // by crusher
  hauls: { shovel: string; dump: string }[];
  blast: BlastPlan | null;
  rockfalls: FallenRock[];
  broken: Breakdown[];
  dispatched: boolean;
}

export interface Breakdown {
  truck: number | null;
  shovel: string | null;
  from: number; // seconds
  until: number; // when it works again. It can be after the shift
}

export const isBroken = (one: Breakdown, time: number) => time >= one.from && time < one.until;

/** The breakdown of this shovel now, if it is broken. */
export const shovelBroken = (playback: Playback, place: string, time: number) =>
  playback.broken.find((one) => one.shovel === place && isBroken(one, time));

export type Deed = RockDeed;

export interface FallenRock {
  road: string;
  x: number;
  y: number;
  height: number;
  east: number; // along the road. Its length is 1
  north: number;
  closes: number; // seconds
  opens: number;
  line: number[][]; // the closed road
  deeds: Deed[]; // what each truck did about it, in order of time
}

export const isClosed = (fall: { closes: number; opens: number }, time: number) => time >= fall.closes && time < fall.opens;

export interface BlastPlan {
  x: number;
  y: number;
  clear: number; // metres
  closes: number; // seconds
  at: number;
  opens: number;
}

export const DUST_S = 150; // assumed: how long the dust is drawn. Longer than real life, so that it can be seen at 60 times speed

/** True while nobody may be at this spot. */
export const closedOff = (blast: BlastPlan | null, x: number, y: number, time: number): boolean =>
  blast !== null && time > blast.closes && time < blast.opens && Math.hypot(x - blast.x, y - blast.y) < blast.clear;

export interface Timing {
  passes: number;
  payload: number; // tonnes, on average
}

export type Doing = "waiting to load" | "getting in place to load" | "loading" | "driving loaded" | "waiting to dump" | "getting in place to dump" | "dumping" | "driving empty" | "waiting for the blast" | "broken down" | "waiting for a blocked road" | "held up by another truck";

export interface State {
  x: number;
  y: number;
  height: number;
  east: number; // which way the nose points. Its length is 1
  north: number;
  climb: number; // metres up for each metre ahead
  kmh: number;
  fill: number; // 0 empty, 1 full
  tip: number; // 0 body down, 1 fully raised
  doing: Doing;
  trips: number; // loads dumped so far
  tonnes: number; // of a full load, this time
}

/** How many numbers in a sorted list are at or below a value. */
export function countUpTo(list: number[], value: number): number {
  let [low, high] = [0, list.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (list[middle]! <= value) low = middle + 1;
    else high = middle;
  }
  return low;
}

const clamp = (value: number, low = 0, high = 1) => Math.max(low, Math.min(high, value));

/** The letter for a shovel: A to Z, then AA. */
export const letter = (index: number): string => (index < 26 ? "" : letter(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + (index % 26));

type RouteOnMap = FleetResult["routes"][number]["loaded"];

/** Moves a route to the right-hand lane on two-way roads. One-way roads are driven in the middle. */
export function laneOf(route: RouteOnMap, mine: MineMap): Lane {
  const line = route.points.filter((p, i) => i === 0 || Math.hypot(p[0]! - route.points[i - 1]![0]!, p[1]! - route.points[i - 1]![1]!) > 1e-6);
  const roads = new Map(mine.roads.map((road) => [road.id, road]));
  const ends: number[] = []; // metres along the route where each road ends
  const sides: number[] = [];
  let sum = 0;
  for (const { id } of route.roads) {
    const road = roads.get(id);
    if (!road) continue;
    for (let i = 1; i < road.points.length; i++) {
      const [a, b] = [road.points[i - 1]!, road.points[i]!];
      sum += Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!);
    }
    ends.push(sum);
    sides.push(road.one_way ? 0 : Math.max(0, Math.min(widthOf(road) / 4, ruleWidth(false) / 4)));
  }
  const length = line.at(-1)?.[3] ?? 0;
  const points = line.map((p, i): number[] => {
    const [a, b] = [line[Math.max(0, i - 1)]!, line[Math.min(line.length - 1, i + 1)]!];
    const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
    const size = Math.hypot(dx, dy);
    const side = sides[Math.min(sides.length - 1, countUpTo(ends, (p[3]! / (length || 1)) * sum))] ?? 0;
    return size ? [p[0]! + (dy / size) * side, p[1]! - (dx / size) * side, p[2]!] : [p[0]!, p[1]!, p[2]!];
  });
  const column = (k: number) => line.map((p: Point) => p[k]!);
  return { points, metres: column(3), seconds: column(4), kmh: column(5), length };
}

/** The spot a distance along a lane. */
function spotAt(lane: Lane, metres: number): [number, number, number] {
  const { points } = lane;
  if (points.length < 2) return (points[0] ?? [0, 0, 0]) as [number, number, number];
  const i = clamp(countUpTo(lane.metres, metres), 1, points.length - 1);
  const [a, b] = [points[i - 1]!, points[i]!];
  const t = clamp((metres - lane.metres[i - 1]!) / (lane.metres[i]! - lane.metres[i - 1]! || 1));
  return [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];
}

/** Metres driven and speed after some seconds. Between points the truck speeds up or slows down smoothly. */
export function drivenAt(lane: Lane, seconds: number): { metres: number; kmh: number } {
  const last = lane.metres.length - 1;
  if (last < 1) return { metres: 0, kmh: 0 };
  const i = clamp(countUpTo(lane.seconds, seconds), 1, last);
  const time = lane.seconds[i]! - lane.seconds[i - 1]!;
  const t = clamp((seconds - lane.seconds[i - 1]!) / (time || 1));
  const [m0, m1, v0, v1] = [lane.metres[i - 1]!, lane.metres[i]!, lane.kmh[i - 1]!, lane.kmh[i]!];
  const metres = (2 * t ** 3 - 3 * t ** 2 + 1) * m0 + (t ** 3 - 2 * t ** 2 + t) * time * (v0 / 3.6)
    + (3 * t ** 2 - 2 * t ** 3) * m1 + (t ** 3 - t ** 2) * time * (v1 / 3.6);
  return { metres: clamp(metres, m0, m1), kmh: v0 + (v1 - v0) * t };
}

export function buildPlayback(result: FleetResult, mine: MineMap, spots: Record<string, number>): Playback {
  const lanes = result.routes.map((route) => ({ loaded: laneOf(route.loaded, mine), empty: laneOf(route.empty, mine) }));
  const detours = (result.detours ?? []).map((route) => laneOf(route, mine));
  const stops = new Map<string, Stop>();
  const trucks: Truck[] = [];
  // Letters follow the shovels on the map, so A stays A when another shovel gets no trucks.
  const shovels = mine.places.filter((place) => place.kind === "shovel").map((place) => place.id);
  result.hauls.forEach((haul, h) => {
    for (let k = 1; k <= haul.working; k++)
      trucks.push({ id: `${haul.shovel}:${k}`, name: `${letter(Math.max(0, shovels.indexOf(haul.shovel)))}${k}`, haul: h, visits: [], ...lanes[h]! });
  });
  const { to_load_seconds: toLoad, to_dump_seconds: toDump, passes, payload_t: payload } = result.loading;
  const haulNow = trucks.map((truck) => truck.haul);
  const busyUntil = new Map<Stop, number[]>(); // for each spot
  for (const [number, row] of result.visits.entries()) {
    const truck = trucks[row[TRUCK]!]!;
    const h = haulNow[row[TRUCK]!]!;
    const haul = result.hauls[h]!;
    const to = row[TO] ?? h;
    haulNow[row[TRUCK]!] = to;
    const atShovel = row[AT_SHOVEL] === 1;
    const place = atShovel ? haul.shovel : haul.dump;
    let stop = stops.get(place);
    if (!stop) stops.set(place, (stop = { arrive: [], start: [], ready: [], leave: [], trucks: [], spots: atShovel ? 1 : spots[place] ?? 1 }));
    const [arrive, start, leave] = [row[ARRIVE]!, row[START]!, row[LEAVE]!];
    const ready = row[READY] ?? start + (atShovel ? toLoad : toDump);
    const lane = detours[result.by_detour?.[number] ?? -1] ?? (atShovel ? lanes[h]!.loaded : lanes[h]!.empty);
    const planned = lane.seconds.at(-1);
    const repairs = result.repairs?.[number] ?? [];
    const moving = (row[DRIVE] ?? 0) - repairs.reduce((sum, [from, to]) => sum + to! - from!, 0);
    const slow = moving > 0 && planned ? moving / planned : 1;
    const moved = row[MOVED] === 1;
    const spotsHere = busyUntil.get(stop) ?? Array<number>(stop.spots).fill(-Infinity);
    busyUntil.set(stop, spotsHere);
    const spot = spotsHere.reduce((best, until, n) => (until < spotsHere[best]! ? n : best), 0); // the one that is free first
    spotsHere[spot] = leave;
    truck.visits.push({ atShovel, arrive, start, ready, leave, go: row[GO] ?? leave, tonnes: row[TONNES] ?? payload, slow, late: result.late?.[number] ?? null, spot, lane, blocks: result.blocks?.[number] ?? [], parked: 0, stop, place, repairs, moved, nextPlace: atShovel && !moved ? haul.dump : result.hauls[to]!.shovel, steered: row[STEERED] === 1, order: stop.arrive.length });
    stop.arrive.push(arrive);
    stop.start.push(start);
    stop.ready.push(ready);
    stop.leave.push(leave);
    stop.trucks.push(row[TRUCK]!);
  }
  for (const truck of trucks) for (const visit of truck.visits) visit.next = stops.get(visit.nextPlace);
  // Trucks side by side do not always leave in the order they came. The lists are searched, so they must be sorted.
  const rising = (list: number[]) => list.sort((a, b) => a - b);
  for (const stop of stops.values()) if (stop.spots > 1) [stop.start, stop.leave].forEach(rising);
  const hoppers = new Map<string, Hopper>();
  for (const [place, limits] of Object.entries(result.crushers ?? {})) {
    const loads = trucks.flatMap((truck) => truck.visits.filter((v) => !v.atShovel && v.place === place))
      .sort((a, b) => a.ready - b.ready);
    const landed = loads.map((v) => v.ready);
    const rate = limits.rate_t_per_h / 3600;
    let empty = 0;
    const emptyAt = loads.map((v) => (empty = Math.max(empty, v.ready) + v.tonnes / rate));
    hoppers.set(place, { landed, emptyAt, rate, size: limits.hopper_t });
  }
  const { blast: planned } = result;
  const blast = planned
    ? { x: planned.x, y: planned.y, clear: planned.clear_m, closes: planned.closes_seconds, at: planned.minute * 60, opens: planned.opens_seconds } : null;
  const rockfalls = (result.rockfalls?.falls ?? []).map((fall): FallenRock => {
    const line = mine.roads.find((road) => road.id === fall.road)?.points ?? [];
    let [east, north, least] = [1, 0, Infinity];
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const away = Math.hypot((a[0]! + b[0]!) / 2 - fall.x, (a[1]! + b[1]!) / 2 - fall.y);
      const long = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
      if (long && away < least) [east, north, least] = [(b[0]! - a[0]!) / long, (b[1]! - a[1]!) / long, away];
    }
    return { road: fall.road, x: fall.x, y: fall.y, height: fall.height, east, north, closes: fall.closes_seconds, opens: fall.opens_seconds, line, deeds: fall.trucks ?? [] };
  });
  if (blast || rockfalls.length) parkBeside(trucks, blast);
  const broken = (result.breakdowns?.events ?? []).map(({ truck, shovel, seconds, until }): Breakdown => ({ truck, shovel, from: seconds, until }));
  return { broken, dispatched: Boolean(result.dispatch), blast, rockfalls, trucks, seconds: result.worked_hours * 3600, timing: { passes, payload }, stops, hoppers, hauls: result.hauls };
}

const PARKED_CLEAR_M = 10;

/** Trucks waiting for a blast or a blocked road stand in a line at the start of their next road. The first one is the furthest along. */
function parkBeside(trucks: Truck[], blast: BlastPlan | null): void {
  const lines = new Map<Lane, Visit[]>();
  for (const truck of trucks)
    for (const visit of truck.visits) {
      if (visit.go <= visit.leave) continue;
      const { lane } = visit;
      lines.set(lane, [...(lines.get(lane) ?? []), visit]);
    }
  for (const [lane, line] of lines) {
    const most = Math.min(lane.length, line.length * QUEUE_GAP_M);
    let room = 0;
    while (room < most) {
      const [x, y] = spotAt(lane, room + 1);
      if (blast && Math.hypot(x - blast.x, y - blast.y) < blast.clear + PARKED_CLEAR_M) break;
      room++;
    }
    const gap = Math.min(QUEUE_GAP_M, room / line.length); // squeezed together when the road is short
    line.sort((a, b) => a.leave - b.leave).forEach((visit, n) => { visit.parked = (line.length - n) * gap; });
  }
}

/** Tonnes in a hopper. The crusher runs while there are any. The same rule as simulate() in harp/fleet.py. */
export function hopperAt(hopper: Hopper, time: number): number {
  const loads = countUpTo(hopper.landed, time);
  return loads ? Math.max(0, (hopper.emptyAt[loads - 1]! - time) * hopper.rate) : 0;
}

/** Trucks waiting at a stop, not counting those being served. */
const waitingAt = (stop: Stop, time: number) => countUpTo(stop.arrive, time) - countUpTo(stop.start, time);

/** Just after a truck leaves, the ones behind are still rolling forward. This many metres are left. */
function rollingUp(stop: Stop, time: number): number {
  const left = countUpTo(stop.leave, time);
  const last = left ? stop.leave[left - 1]! : -Infinity;
  return QUEUE_GAP_M * clamp(1 - (time - last) / MOVE_UP_S);
}

/** Real seconds since a truck set off, turned into seconds of its planned drive. rate: planned seconds for each real one. */
function progress({ late, slow }: Visit, since: number): { planned: number; rate: number; blocked: boolean } {
  if (!late || late.length < 2) return { planned: since / slow, rate: 1 / slow, blocked: false };
  const i = clamp(countUpTo(late.map((point) => point[1]!), since), 1, late.length - 1);
  const [[p0, r0], [p1, r1]] = [late[i - 1]!, late[i]!] as [[number, number], [number, number]];
  const rate = r1 > r0 ? (p1 - p0) / (r1 - r0) : 1;
  const freest = Math.max(...late.slice(1).map((point, k) => (point[1]! > late[k]![1]! ? (point[0]! - late[k]![0]!) / (point[1]! - late[k]![1]!) : 0)));
  return { planned: p0 + (since - r0) * rate, rate, blocked: rate < 0.9 * freest };
}

/** Which visit a truck is at, or has just left. */
function visitAt({ visits }: Truck, time: number): number {
  let [low, high] = [0, visits.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (visits[middle]!.arrive <= time) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 1);
}

/** The place where a truck is, or that it drives to. */
export function headingTo(truck: Truck, time: number): string {
  const visit = truck.visits[visitAt(truck, time)];
  return visit ? (time < visit.leave ? visit.place : visit.nextPlace) : "";
}

/** Tonnes tipped at each dump by now. */
export function movedBy(playback: Playback, time: number): Map<string, number> {
  const moved = new Map(playback.hauls.map((haul) => [haul.dump, 0]));
  for (const truck of playback.trucks)
    for (const { atShovel, leave, place, tonnes } of truck.visits)
      if (!atShovel && leave <= time) moved.set(place, moved.get(place)! + tonnes);
  return moved;
}

export function stateAt(truck: Truck, time: number, timing: Timing): State {
  const { visits } = truck;
  const index = visitAt(truck, time);
  const visit = visits[index];
  const trips = visits.reduce((sum, v, i) => sum + (i <= index && !v.atShovel && v.leave <= time ? 1 : 0), 0);
  if (!visit) return { x: 0, y: 0, height: 0, east: 1, north: 0, climb: 0, kmh: 0, fill: 0, tip: 0, doing: "waiting to load", trips, tonnes: timing.payload };
  const { atShovel, stop, tonnes } = visit;

  if (time >= visit.leave) {
    const { lane } = visit;
    const full = atShovel && !visit.moved;
    const broken = visit.repairs.some(([from, to]) => time >= from! && time < to!);
    const rock = visit.blocks.some(([from, to]) => time >= from! && time < to!);
    const waits = visit.go > visit.leave;
    const { planned, rate, blocked } = progress(visit, time - (time < visit.go ? visit.leave : visit.go));
    const { metres, kmh: plannedKmh } = drivenAt(lane, planned);
    const kmh = plannedKmh * rate;
    if (waits && (time < visit.go ? metres >= visit.parked : metres <= visit.parked)) {
      const doing = time < visit.go ? (visit.blocks.length ? "waiting for a blocked road" : "waiting for the blast") : atShovel ? "driving loaded" : "driving empty";
      return { ...placed(lane, visit.parked), kmh: 0, fill: atShovel ? 1 : 0, tip: 0, doing, trips, tonnes };
    }
    // Stop behind the trucks that are already waiting at the other end.
    const { next } = visit;
    let free = lane.length;
    if (next && lane.length - metres < QUEUE_GAP_M * 60) {
      const served = countUpTo(next.start, time) - countUpTo(next.leave, time);
      const places = waitingAt(next, time) + (served >= next.spots ? 1 : 0);
      free = Math.max(0, lane.length - places * QUEUE_GAP_M - rollingUp(next, time));
    }
    const held = metres > free;
    if (broken) {
      const at = placed(lane, Math.min(metres, free)); // it pulls aside, away from the middle of the road
      return { ...at, x: at.x + at.north * ASIDE_M, y: at.y - at.east * ASIDE_M, kmh: 0, fill: full ? 1 : 0, tip: 0, doing: "broken down", trips, tonnes };
    }
    return { ...placed(lane, Math.min(metres, free)), kmh: held ? 0 : kmh, fill: full ? 1 : 0, tip: 0,
      doing: rock ? "waiting for a blocked road" : blocked ? "held up by another truck" : full ? "driving loaded" : "driving empty", trips, tonnes };
  }

  const inbound = visits[index - 1]?.lane ?? (atShovel ? truck.empty : truck.loaded);
  const full = atShovel ? 0 : 1;
  if (time < visit.start) {
    const place = visit.order - countUpTo(stop.start, time) + 1;
    const back = place * QUEUE_GAP_M + rollingUp(stop, time);
    return { ...placed(inbound, Math.max(0, inbound.length - back)), kmh: 0, fill: full, tip: 0, doing: atShovel ? "waiting to load" : "waiting to dump", trips, tonnes };
  }

  // Being served. It turns round while getting in place, so that it can drive away forwards.
  const [inPlace, work] = [visit.ready - visit.start, visit.leave - visit.ready];
  const since = time - visit.start;
  const here = placed(inbound, Math.max(0, inbound.length - rollingUp(stop, time)));
  const away = placed(visit.lane, 0);
  const turn = inPlace ? clamp(since / inPlace) : 1;
  const [from, to] = [Math.atan2(here.north, here.east), Math.atan2(away.north, away.east)];
  const angle = from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * turn;
  if (stop.tip && !atShovel) {
    // Reverse to the hopper or the waste pile, tip, then turn to drive away.
    const { x, y, east, north } = stop.tip;
    const across = (visit.spot - (stop.spots - 1) / 2) * SPOT_GAP_M;
    const tipping = { x: x + north * across, y: y - east * across, height: away.height, angle: Math.atan2(north, east) };
    const done = work ? clamp((since - inPlace) / work) : 1;
    const [a, b, t] = since < inPlace ? [{ ...here, angle: from }, tipping, turn] : [tipping, { ...away, angle: to }, clamp((done - 0.8) / 0.2)];
    const way = a.angle + Math.atan2(Math.sin(b.angle - a.angle), Math.cos(b.angle - a.angle)) * t;
    return {
      x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, height: a.height + (b.height - a.height) * t,
      east: Math.cos(way), north: Math.sin(way), climb: 0, kmh: 0, trips, tonnes,
      ...(since < inPlace ? { fill: 1, tip: 0, doing: "getting in place to dump" as const } : tippedAt(done)),
    };
  }
  const beside = visit.spot * SPOT_GAP_M;
  const spot = {
    x: here.x + (away.x - here.x) * turn + here.north * beside, y: here.y + (away.y - here.y) * turn - here.east * beside,
    height: here.height + (away.height - here.height) * turn, east: Math.cos(angle), north: Math.sin(angle), climb: 0, kmh: 0, trips, tonnes,
  };
  if (since < inPlace) return { ...spot, fill: full, tip: 0, doing: atShovel ? "getting in place to load" : "getting in place to dump" };
  const done = work ? clamp((since - inPlace) / work) : 1;
  if (atShovel) return { ...spot, fill: Math.min(1, bucketsIn(done * timing.passes) / timing.passes), tip: 0, doing: "loading" };
  return { ...spot, ...tippedAt(done) };
}

/** The body goes up, the rock slides out and the body comes down again. */
const tippedAt = (done: number) =>
  ({ fill: clamp(1 - (done - 0.1) / 0.4), tip: Math.min(clamp(done / 0.3), clamp((0.85 - done) / 0.25)), doing: "dumping" as const });

const DUMPS_AT = 0.9; // assumed: the bucket opens for the last tenth of each pass

/** Buckets in the truck after some passes, such as 2.95. Each one falls in at the end of its pass. */
const bucketsIn = (passes: number) => {
  const whole = Math.floor(passes + 1e-9);
  return whole + clamp((passes - whole - DUMPS_AT) / (1 - DUMPS_AT));
};

/** What a shovel is doing. */
export interface Digging {
  truck: number | null; // the one being loaded
  swing: number; // 0 over the rock pile, 1 over the truck
  dig: number; // 0 bucket reaching out, 1 pulled in and full
  full: boolean;
  open: number; // 1 while the rock falls out
}

/** Assumed shares of each pass: swing back 25%, dig 40%, swing to the truck 25%, empty the bucket 10%. */
export function diggingAt(stop: Stop, time: number, timing: Timing): Digging {
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const last = countUpTo(stop.start, time) - 1;
  const [ready, leave] = [stop.ready[last] ?? -Infinity, stop.leave[last] ?? -Infinity];
  const since = time - ready;
  if (time < leave && since >= 0) {
    const passes = Math.min(timing.passes - 1e-9, (since / (leave - ready)) * timing.passes);
    const part = passes % 1;
    const at = { truck: stop.trucks[last]!, dig: 0, full: false, open: 0 };
    if (part < 0.25) return { ...at, swing: passes < 1 ? 0 : 1 - smooth(part / 0.25) }; // the first pass starts at the pile
    if (part < 0.65) return { ...at, swing: 0, dig: (part - 0.25) / 0.4, full: part > 0.5 };
    if (part < DUMPS_AT) return { ...at, swing: smooth((part - 0.65) / 0.25), dig: 1, full: true };
    const falling = (part - DUMPS_AT) / (1 - DUMPS_AT);
    return { ...at, swing: 1, dig: 1, full: falling < 0.5, open: falling };
  }
  return { truck: null, swing: time >= leave ? 1 - smooth(clamp((time - leave) / 8)) : 0, dig: 0, full: false, open: 0 };
}

export function placed(lane: Lane, metres: number): Pick<State, "x" | "y" | "height" | "east" | "north" | "climb"> {
  const [back, front] = [spotAt(lane, Math.max(0, metres - REACH_M)), spotAt(lane, Math.min(lane.length, metres + REACH_M))];
  const [dx, dy] = [front[0] - back[0], front[1] - back[1]];
  const size = Math.hypot(dx, dy);
  const [x, y, height] = spotAt(lane, metres);
  return size ? { x, y, height, east: dx / size, north: dy / size, climb: (front[2] - back[2]) / size } : { x, y, height, east: 1, north: 0, climb: 0 };
}

/** Trucks waiting at each shovel and dump. */
export function queues(playback: Playback, time: number): Map<string, number> {
  return new Map([...playback.stops].map(([place, stop]) => [place, waitingAt(stop, time)]));
}

export const SPEEDS = [1, 10, 60, 300];
const LONGEST_FRAME_S = 0.1; // after a pause, such as a hidden tab, time does not leap ahead

/** The time shown. It lives outside React, because it changes with every picture. */
export class Clock {
  time = 0;
  end = 0;
  speed = 60;
  playing = false;
  private listeners = new Set<() => void>();
  private frame = 0;
  private last = 0;

  /** Calls back whenever the time, speed or play state changes. Returns how to stop. */
  listen(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  /** Moves on by real seconds. Stops at the end. */
  advance(realSeconds: number): void {
    this.time = Math.min(this.end, this.time + Math.min(LONGEST_FRAME_S, realSeconds) * this.speed);
    if (this.time >= this.end) this.playing = false;
    this.tell();
  }

  play(): void {
    if (this.playing || !this.end) return;
    if (this.time >= this.end) this.time = 0;
    this.playing = true;
    this.last = performance.now();
    const step = (now: number) => {
      if (!this.playing) return;
      this.advance(Math.max(0, now - this.last) / 1000);
      this.last = now;
      if (this.playing) this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
    this.tell();
  }

  pause(): void {
    this.playing = false;
    cancelAnimationFrame(this.frame);
    this.tell();
  }

  goTo(time: number): void {
    this.time = clamp(time, 0, this.end);
    this.tell();
  }

  setSpeed(speed: number): void {
    this.speed = speed;
    this.tell();
  }

  setEnd(end: number): void {
    this.end = end;
    this.goTo(this.time);
  }

  private tell(): void {
    this.listeners.forEach((listener) => listener());
  }
}

/** 02:05:09 */
export const clockText = (seconds: number): string =>
  [seconds / 3600, (seconds / 60) % 60, seconds % 60].map((part) => String(Math.floor(part)).padStart(2, "0")).join(":");

/** Colours that stand out from the roads. One for each shovel until the user picks others. */
export const COLOURS = ["#f7bd16", "#2b7de9", "#d6408f", "#2a9d5c", "#e8702a", "#7a52cc", "#12a5a5", "#8a5a3c"];

/** What the user changed about a truck. */
export interface Look {
  name?: string;
  colour?: string;
}
export type Looks = Record<string, Look>; // by truck id

export const lookOf = (truck: Truck, looks: Looks, hauls: Playback["hauls"], shovels: string[]): Required<Look> => ({
  name: looks[truck.id]?.name?.trim() || truck.name,
  colour: looks[truck.id]?.colour ?? colourOf(hauls[truck.haul]!.shovel, shovels),
});

export const colourOf = (shovel: string, shovels: string[]) => COLOURS[Math.max(0, shovels.indexOf(shovel)) % COLOURS.length]!;

/** Everything the two maps need to show a shift. Lists are in the order of playback.trucks. */
export interface FleetShow {
  playback: Playback;
  clock: Clock;
  names: string[];
  colours: string[];
  routes: { lines: Point[][]; colour: string }[]; // for each shovel
  picked: number; // the truck being followed, or -1
  showNames: boolean;
  sites: Sites | null; // null when machines are switched off
  onPick: (truck: number) => void;
  choosingRoad: boolean; // clicks go to roads, not to trucks
}
