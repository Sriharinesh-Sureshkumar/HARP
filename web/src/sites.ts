// Where machines stand and what they do at any moment. Shovels follow the simulated loading.
// Drills, dozers, the grader and the water truck are only for show: they change no result.

import loadingData from "../../harp/data/loading.json";
import type { MineMap } from "./api";
import { placed, SPOT_GAP_M, type Lane, type Playback, type State } from "./playback";
import { LENGTH_M, LOAD_AT } from "./trucksize";
import { widthOf } from "./width";

export interface Pad { // level ground for a machine
  x: number;
  y: number;
  height: number;
  radius: number;
}

export interface ShovelSite {
  place: string;
  x: number;
  y: number;
  height: number;
  truck: [number, number]; // the middle of the load of a truck being loaded
  pile: [number, number];
}

export interface WorkSite extends Pad {
  east: number; // which way its work runs. The length is 1
  north: number;
}

/** A crusher with its plant. "Along" runs from the hopper, away from the road. */
export interface PlantSite {
  place: string;
  x: number; // the middle of the hopper
  y: number;
  height: number;
  east: number;
  north: number;
  width: number; // of the hopper
  belt: number; // metres along to the stockpile, or to the tunnel when there is none
  mill: { x: number; y: number; east: number; north: number; away: number } | null; // the processing plant, and how far its middle is from the stockpile's
  tunnel: { x: number; y: number; east: number; north: number; far: number } | null; // from the end of the plant, or the stockpile: which way, and how far to its mouth
  leaves: Leaves;
}

export type Leaves = "belt" | "road"; // how crushed rock leaves the mine

export interface Sites {
  shovels: ShovelSite[];
  plants: PlantSite[];
  drills: WorkSite[];
  dozers: (WorkSite & { place: string })[];
  draglines: WorkSite[];
  pads: Pad[];
}

export const TRUCK_REACH_M = 11.5; // assumed: from the shovel's middle to the truck's load
export const PILE_REACH_M = 13;
const PILE_ROOM_M = 9;
const SHOVEL_PAD_M = 20;
const DRILL_PAD_M = 27;
const DUMP_PADS_M = [42, 26]; // a small one where there is no room
export const MILL_PAD_M = 47;
export const PRODUCT = { x: 15, z: 36 }; // where concentrate leaves the plant, across and along from its middle
export const HOPPER_M = 8; // along
const PLANT_PAD_M = 22;
const STOCK_PAD_M = 21;
const TUNNEL_PAD_M = 21;
export const TUNNEL_FAR_M = 46; // from the middle of the stockpile to the tunnel's mouth
const DRAGLINE_PAD_M = 50;
if (TRUCK_REACH_M > loadingData.loader.size.longest_reach_m) throw new Error("The shovel cannot reach the truck.");

/** Metres from the edge of the closest road that trucks use. Negative on a road. */
export function clearOfRoads(mine: MineMap, x: number, y: number): number {
  let least = Infinity;
  for (const road of mine.roads) {
    const half = road.blocked ? 3 : widthOf(road) / 2;
    for (let i = 1; i < road.points.length; i++) {
      const [a, b] = [road.points[i - 1]!, road.points[i]!];
      const [dx, dy] = [b[0]! - a[0]!, b[1]! - a[1]!];
      const square = dx * dx + dy * dy;
      const t = square ? Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / square)) : 0;
      least = Math.min(least, Math.hypot(x - a[0]! - dx * t, y - a[1]! - dy * t) - half);
    }
  }
  return least;
}

/** The first spot with enough room, or else the one with the most. */
function roomiest<T extends { x: number; y: number }>(spots: T[], room: (spot: T) => number, enough: number): { spot: T; room: number } {
  let best = { spot: spots[0]!, room: -Infinity };
  for (const spot of spots) {
    const found = room(spot);
    if (found > best.room) best = { spot, room: found };
    if (found >= enough) break;
  }
  return best;
}

/** Only the roads close to a spot, so that many places can be tried quickly. */
function roadsNear(mine: MineMap, x: number, y: number, metres: number): MineMap {
  const roads = mine.roads.flatMap((road) => road.points.slice(1).flatMap((b, i) => {
    const a = road.points[i]!;
    const [left, right, low, high] = [Math.min(a[0]!, b[0]!), Math.max(a[0]!, b[0]!), Math.min(a[1]!, b[1]!), Math.max(a[1]!, b[1]!)];
    return left > x + metres || right < x - metres || low > y + metres || high < y - metres ? [] : [{ ...road, points: [a, b] }];
  }));
  return { ...mine, roads };
}

const RIGHT_ANGLE = Math.PI / 2;

const dumpReach = (radius: number) => [radius + 13, radius + 19, radius + 34, radius + 60];

/** Room for the crusher, the stockpile, the processing plant and the tunnel, one after the other. */
function wholePlant(mine: MineMap, free: (x: number, y: number) => number, along: (angle: number, metres: number) => { x: number; y: number }, turns: number[]) {
  let withoutTunnel = null;
  const open = (a: { x: number; y: number }, b: { x: number; y: number }) => // no belt crosses a road
    Array.from({ length: 11 }, (_, n) => n / 10).every((t) => clearOfRoads(mine, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t) > 2);
  for (const belt of [58, 80, 110])
    for (const angle of turns) {
      const [tower, stock] = [along(angle, 20), along(angle, belt)];
      if (free(tower.x, tower.y) < 9 || free(stock.x, stock.y) < STOCK_PAD_M || !open(tower, stock)) continue;
      for (const away of [72, 95, 125])
        for (const bend of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5]) {
          const way = angle + (bend * Math.PI) / 12;
          const [east, north] = [Math.cos(way), Math.sin(way)];
          const mill = { x: stock.x + away * east, y: stock.y + away * north, east, north, away };
          if (free(mill.x, mill.y) < MILL_PAD_M || Math.hypot(mill.x - tower.x, mill.y - tower.y) < MILL_PAD_M + PLANT_PAD_M || !open(stock, mill)) continue;
          const product = { x: mill.x + east * PRODUCT.z - north * PRODUCT.x, y: mill.y + north * PRODUCT.z + east * PRODUCT.x };
          for (const turn of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5]) {
            const out = way + (turn * Math.PI) / 12;
            const [e, n] = [Math.cos(out), Math.sin(out)];
            const hill = { x: product.x + (TUNNEL_FAR_M + 9) * e, y: product.y + (TUNNEL_FAR_M + 9) * n };
            if (free(hill.x, hill.y) < TUNNEL_PAD_M || clearOfRoads(mine, product.x + 22 * e, product.y + 22 * n) < 8 || !open(product, hill)) continue;
            return { angle, belt, mill, exit: { ...product, east: e, north: n, far: TUNNEL_FAR_M } };
          }
          withoutTunnel ??= { angle, belt, mill, exit: null };
        }
    }
  return withoutTunnel;
}

/** Also tells the dumps where trucks should tip, so that they back up to the hopper or the waste pile. */
export function planSites(mine: MineMap, playback: Playback, more: { leaves: Leaves; dragline: boolean } = { leaves: "belt", dragline: false }): Sites {
  const sites: Sites = { shovels: [], plants: [], drills: [], dozers: [], draglines: [], pads: [] };
  const bingham = mine.ground === "bingham"; // its ore goes straight from the crusher into a tunnel, on a belt
  const free = (x: number, y: number, map = mine) =>
    Math.min(clearOfRoads(map, x, y), ...sites.pads.map((pad) => Math.hypot(x - pad.x, y - pad.y) - pad.radius));
  const around = (x: number, y: number, metres: number[], first: number) =>
    metres.flatMap((away) => [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6, -6, 7, -7, 8, -8, 9].map((turn) => {
      const angle = first + (turn * Math.PI) / 9;
      return { x: x + away * Math.cos(angle), y: y + away * Math.sin(angle), angle };
    }));

  const seen = new Set<string>();
  for (const haul of playback.hauls) {
    if (seen.has(haul.shovel)) continue;
    const truck = playback.trucks.find((t) => playback.hauls[t.haul] === haul);
    if (!truck || truck.loaded.points.length < 2) continue;
    seen.add(haul.shovel);
    // A truck leaves forwards, so its tail points away from its route.
    const at = placed(truck.loaded, 0);
    const load: [number, number] = [at.x + at.east * LOAD_AT, at.y + at.north * LOAD_AT];
    const behind = Math.atan2(-at.north, -at.east);
    // Never in front of the cab: only up to 110 degrees each side of the tail.
    const spots = [0, 20, -20, 40, -40, 60, -60, 90, -90, 110, -110].map((degrees) => {
      const angle = behind + (degrees * Math.PI) / 180;
      return { x: load[0] + TRUCK_REACH_M * Math.cos(angle), y: load[1] + TRUCK_REACH_M * Math.sin(angle), angle };
    });
    const { spot } = roomiest(spots, (s) => clearOfRoads(mine, s.x, s.y), 2);
    const piles = [1, -1, 1.35, -1.35, 0].map((side) => {
      const angle = spot.angle + side * RIGHT_ANGLE;
      return { x: spot.x + PILE_REACH_M * Math.cos(angle), y: spot.y + PILE_REACH_M * Math.sin(angle) };
    });
    const pile = roomiest(piles, (s) => clearOfRoads(mine, s.x, s.y), PILE_ROOM_M).spot;
    sites.shovels.push({ place: haul.shovel, x: spot.x, y: spot.y, height: at.height, truck: load, pile: [pile.x, pile.y] });
    sites.pads.push({ x: (spot.x + pile.x) / 2, y: (spot.y + pile.y) / 2, height: at.height, radius: SHOVEL_PAD_M });
  }
  const turns = Array.from({ length: 24 }, (_, n) => (n * Math.PI) / 12);
  for (const place of mine.places) {
    const at = mine.junctions[place.junction];
    const stop = playback.stops.get(place.id);
    if (stop) stop.tip = undefined;
    if (place.kind !== "crusher" || !at || !stop) continue;
    const away = Math.max(0, -clearOfRoads(mine, at.x, at.y)) + HOPPER_M / 2 + 1; // the hopper stands beside the road
    const along = (angle: number, metres: number) => ({ x: at.x + (away + metres) * Math.cos(angle), y: at.y + (away + metres) * Math.sin(angle) });
    const nearby = roadsNear(mine, at.x, at.y, 520);
    const whole = wholePlant(nearby, (x, y) => free(x, y, nearby), along, turns);
    if (whole) {
      const { angle, belt, mill, exit } = whole;
      const [hopper, middle, stock] = [along(angle, 0), along(angle, 15), along(angle, belt)];
      const pad = (x: number, y: number, radius: number) => sites.pads.push({ x, y, height: at.height, radius });
      pad(middle.x, middle.y, PLANT_PAD_M);
      pad(stock.x, stock.y, STOCK_PAD_M);
      pad(mill.x, mill.y, MILL_PAD_M);
      pad((stock.x + mill.x) / 2, (stock.y + mill.y) / 2, 12);
      if (exit) {
        pad(exit.x + exit.east * (exit.far + 9), exit.y + exit.north * (exit.far + 9), TUNNEL_PAD_M);
        pad(exit.x + exit.east * 22, exit.y + exit.north * 22, 13);
      }
      const [east, north] = [Math.cos(angle), Math.sin(angle)];
      sites.plants.push({ place: place.id, x: hopper.x, y: hopper.y, height: at.height, east, north, width: 9 + (stop.spots - 1) * SPOT_GAP_M,
        belt, mill, tunnel: exit, leaves: bingham ? "belt" : more.leaves });
      const back = HOPPER_M / 2 + LENGTH_M / 2 - 0.6;
      stop.tip = { x: hopper.x - east * back, y: hopper.y - north * back, east: -east, north: -north };
      continue;
    }
    // No room for the whole plant: only the crusher, its belt and the tunnel.
    const ways = (bingham ? [62, 80, 110] : [58, 80, 110, 150]).flatMap((belt) => turns.map((angle) => ({ ...along(angle, 0), angle, belt })));
    const { spot, room } = roomiest(ways, ({ angle, belt }) => {
      const [tower, end] = [along(angle, 20), along(angle, bingham ? belt + 9 : belt)];
      return Math.min(free(tower.x, tower.y) - 9, free(end.x, end.y) - (bingham ? TUNNEL_PAD_M : STOCK_PAD_M));
    }, 0);
    if (room < 0) continue; // no space: trucks still tip, but no plant is drawn
    const [east, north] = [Math.cos(spot.angle), Math.sin(spot.angle)];
    const pad = (x: number, y: number, radius: number) => sites.pads.push({ x, y, height: at.height, radius });
    const [middle, end] = [along(spot.angle, 15), along(spot.angle, spot.belt)];
    let tunnel: PlantSite["tunnel"] = null;
    if (bingham) {
      const hill = along(spot.angle, spot.belt + 9);
      pad(hill.x, hill.y, TUNNEL_PAD_M);
    } else {
      pad(end.x, end.y, STOCK_PAD_M);
      // Never back towards the plant.
      const exits = turns.map((_, n) => spot.angle + (n % 2 ? -1 : 1) * Math.ceil(n / 2) * (Math.PI / 12)).slice(0, 15).map((angle) => (
        { x: end.x + (TUNNEL_FAR_M + 9) * Math.cos(angle), y: end.y + (TUNNEL_FAR_M + 9) * Math.sin(angle), angle }));
      const exit = roomiest(exits, (s) => free(s.x, s.y), TUNNEL_PAD_M);
      if (exit.room >= TUNNEL_PAD_M) {
        tunnel = { x: end.x, y: end.y, east: Math.cos(exit.spot.angle), north: Math.sin(exit.spot.angle), far: TUNNEL_FAR_M };
        pad(exit.spot.x, exit.spot.y, TUNNEL_PAD_M);
      }
    }
    pad(middle.x, middle.y, PLANT_PAD_M);
    sites.plants.push({
      place: place.id, x: spot.x, y: spot.y, height: at.height, east, north, width: 9 + (stop.spots - 1) * SPOT_GAP_M,
      belt: spot.belt, mill: null, tunnel, leaves: bingham ? "belt" : more.leaves,
    });
    const back = HOPPER_M / 2 + LENGTH_M / 2 - 0.6; // the tail hangs just over the edge
    stop.tip = { x: spot.x - east * back, y: spot.y - north * back, east: -east, north: -north };
  }
  for (const shovel of [...sites.shovels]) {
    const first = Math.atan2(shovel.y - shovel.truck[1], shovel.x - shovel.truck[0]);
    const { spot, room } = roomiest(around(shovel.x, shovel.y, [50, 65, 85, 110], first), (s) => free(s.x, s.y), DRILL_PAD_M + 3);
    if (room < DRILL_PAD_M + 3) continue;
    const drill = { x: spot.x, y: spot.y, height: shovel.height, radius: DRILL_PAD_M, east: Math.cos(first), north: Math.sin(first) };
    sites.drills.push(drill);
    sites.pads.push(drill);
  }
  for (const place of mine.places) {
    const at = mine.junctions[place.junction];
    if (place.kind !== "dump" || !at) continue;
    const nearby = roadsNear(mine, at.x, at.y, 200);
    const radius = DUMP_PADS_M.find((wanted) => roomiest(around(at.x, at.y, dumpReach(wanted), 0), (s) => free(s.x, s.y, nearby), wanted).room >= wanted);
    if (!radius) continue;
    const { spot } = roomiest(around(at.x, at.y, dumpReach(radius), 0), (s) => free(s.x, s.y, nearby), radius);
    const dozer = { place: place.id, x: spot.x, y: spot.y, height: at.height, radius, east: Math.cos(spot.angle), north: Math.sin(spot.angle) };
    sites.dozers.push(dozer);
    sites.pads.push(dozer);
    const stop = playback.stops.get(place.id);
    const reach = Math.hypot(spot.x - at.x, spot.y - at.y);
    if (stop && reach <= radius + 36) { // trucks back up onto the dump, a short way off the road
      const back = tipLine(radius) + LENGTH_M / 2;
      stop.tip = { x: spot.x - dozer.east * back, y: spot.y - dozer.north * back, east: -dozer.east, north: -dozer.north };
    }
  }
  const first = sites.shovels[0];
  if (more.dragline && !bingham && first) {
    const { spot, room } = roomiest(around(first.x, first.y, [80, 110, 150, 200, 260, 340], 0), (s) => free(s.x, s.y), DRAGLINE_PAD_M);
    if (room >= DRAGLINE_PAD_M) {
      const dragline = { x: spot.x, y: spot.y, height: first.height, radius: DRAGLINE_PAD_M, east: Math.cos(spot.angle), north: Math.sin(spot.angle) };
      sites.draglines.push(dragline);
      sites.pads.push(dragline);
    }
  }
  return sites;
}

// ---------- What the machines for show do. All of these times and distances are made up. ----------

export const HOLES = { across: 5, along: 5, apart: 6 };
const HOLE_S = 900;
const MOVE_S = 60;

/** The drill works along rows of holes: how many are finished, where it stands and how deep its rod is. */
export function drillAt(time: number): { done: number; across: number; along: number; depth: number } {
  const count = HOLES.across * HOLES.along;
  const turn = Math.floor(time / HOLE_S);
  const done = turn % count;
  const since = time - turn * HOLE_S;
  const spot = (n: number): [number, number] => {
    const row = Math.floor(n / HOLES.across);
    const column = n % HOLES.across;
    const across = row % 2 ? HOLES.across - 1 - column : column; // back and forth
    return [(across - (HOLES.across - 1) / 2) * HOLES.apart, (row - (HOLES.along - 1) / 2) * HOLES.apart];
  };
  const [from, to] = [spot(Math.max(0, done - 1)), spot(done)];
  const t = Math.min(1, since / MOVE_S);
  return { done, across: from[0] + (to[0] - from[0]) * t, along: from[1] + (to[1] - from[1]) * t, depth: t < 1 ? 0 : (since - MOVE_S) / (HOLE_S - MOVE_S) };
}

/** From the middle of a dump's top back to where trucks tip. Far more than a truck's length from the crest. */
export const tipLine = (radius: number) => 0.65 * radius;

/** The dozer pushes from the heaps to the crest and backs up. Metres along from the middle, for a dump of this size. */
export function dumpDozerAt(time: number, radius: number): { along: number; across: number; pushing: boolean; tumble: number } {
  const now = dozerAt(time);
  const [from, to] = [9 - tipLine(radius), radius - 11];
  const since = time % (PUSH_S + BACK_S);
  // Rock rolls down the slope from just before the blade stops until a few seconds after.
  const rolling = (since - PUSH_S + 3) / 12;
  return { ...now, along: from + (to - from) * (now.along / PUSH_M + 0.5), tumble: rolling > 0 && rolling < 1 ? rolling : 0 };
}

/** A waste dump after some loads: the newest heaps, and how much of the big pile is there. */
export function wasteAt(loads: number): { heaps: number; pile: number } {
  const [row, full] = [6, 60]; // the dozer clears a row of 6. The pile is drawn at full size after 60
  return { heaps: loads ? ((loads - 1) % row) + 1 : 0, pile: Math.cbrt(Math.min(1, loads / full)) };
}

const ROAD_TRUCK = { load: 38, turn: 14, away: 110, kmh: 15 };
export const ROAD_TRUCKS = 3;

/** A long-distance truck between the loading bin and the tunnel. along: metres from the bin. null inside the tunnel. */
export function roadTruckAt(time: number, number: number, far: number): { along: number; across: number; turn: number; full: number } | null {
  const { load, turn, away, kmh } = ROAD_TRUCK;
  const drive = far / (kmh / 3.6);
  const whole = load + 2 * drive + turn + away;
  let since = (time + (number * whole) / ROAD_TRUCKS) % whole;
  if (since < load) return { along: 0, across: 1, turn: 0, full: since / load };
  since -= load;
  if (since < drive) return { along: (far * since) / drive, across: 1, turn: 0, full: 1 };
  since -= drive;
  if (since < away) return null;
  since -= away;
  if (since < drive) return { along: far * (1 - since / drive), across: -1, turn: 1, full: 0 };
  const t = (since - drive) / turn; // round the end of the road and under the bin
  return { along: -9 * Math.sin(Math.PI * t), across: -Math.cos(Math.PI * t), turn: 1 - t, full: 0 };
}

/** A dragline drags its bucket in, lifts and swings it, empties it and swings back. All made up. */
export function draglineAt(time: number): { swing: number; out: number; up: number; full: boolean } {
  const smooth = (t: number) => t * t * (3 - 2 * t);
  const since = time % 60;
  if (since < 20) return { swing: 0, out: 1 - 0.45 * smooth(since / 20), up: 0, full: since > 10 };
  if (since < 36) {
    const t = smooth((since - 20) / 16);
    return { swing: t, out: 0.55 + 0.45 * t, up: t, full: true };
  }
  if (since < 41) return { swing: 1, out: 1, up: 1, full: since < 38 };
  const t = smooth((since - 41) / 19);
  return { swing: 1 - t, out: 1, up: 1 - t, full: false };
}

export const PUSH_M = 24;
const [PUSH_S, BACK_S] = [30, 22];

/** A dozer pushes forward, then backs up, a little further across each time. */
export function dozerAt(time: number): { along: number; across: number; pushing: boolean } {
  const [push, back] = [PUSH_S, BACK_S];
  const turn = Math.floor(time / (push + back));
  const since = time - turn * (push + back);
  const lanes = [-8, -4, 0, 4, 8, 4, 0, -4];
  const [now, next] = [lanes[turn % lanes.length]!, lanes[(turn + 1) % lanes.length]!];
  if (since < push) return { along: (since / push - 0.5) * PUSH_M, across: now, pushing: true };
  const t = (since - push) / back;
  return { along: (0.5 - t) * PUSH_M, across: now + (next - now) * t, pushing: false };
}

export const [WATER_KMH, GRADER_KMH] = [20, 10]; // assumed
const TURN_S = 25;

/** A machine that goes up and down the middle part of a haul road, away from the queues. null on a short road. */
export function patrolAt(out: Lane, back: Lane, time: number, kmh: number): Pick<State, "x" | "y" | "height" | "east" | "north" | "climb"> | null {
  const [from, to] = [0.25, 0.75];
  const [first, second] = [out, back].map((lane) => ((to - from) * lane.length) / (kmh / 3.6)) as [number, number];
  if (Math.min(out.length, back.length) < 400) return null;
  const whole = first + second + 2 * TURN_S;
  let since = time % whole;
  const ends = (a: Lane, b: Lane, t: number) => { // turning round between the two lanes
    const [p, q] = [placed(a, to * a.length), placed(b, from * b.length)];
    const angle = Math.atan2(p.north, p.east) + Math.PI * t;
    return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, height: p.height + (q.height - p.height) * t, east: Math.cos(angle), north: Math.sin(angle), climb: 0 };
  };
  if (since < first) return placed(out, (from + ((to - from) * since) / first) * out.length);
  since -= first;
  if (since < TURN_S) return ends(out, back, since / TURN_S);
  since -= TURN_S;
  if (since < second) return placed(back, (from + ((to - from) * since) / second) * back.length);
  return ends(back, out, (since - second) / TURN_S);
}
