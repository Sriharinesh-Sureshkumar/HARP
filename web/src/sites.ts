// Where machines stand and what they do at any moment. Shovels follow the simulated loading.
// Drills, dozers, the grader and the water truck are only for show: they change no result.

import loadingData from "../../harp/data/loading.json";
import type { MineMap } from "./api";
import { placed, type Lane, type Playback, type State } from "./playback";
import { LOAD_AT } from "./truckmodel";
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

export interface Sites {
  shovels: ShovelSite[];
  drills: WorkSite[];
  dozers: WorkSite[];
  pads: Pad[];
}

export const TRUCK_REACH_M = 11.5; // assumed: from the shovel's middle to the truck's load
export const PILE_REACH_M = 13;
const PILE_ROOM_M = 9;
const SHOVEL_PAD_M = 20;
const DRILL_PAD_M = 27;
const DOZER_PAD_M = 26;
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

const RIGHT_ANGLE = Math.PI / 2;

export function planSites(mine: MineMap, playback: Playback): Sites {
  const sites: Sites = { shovels: [], drills: [], dozers: [], pads: [] };
  const free = (x: number, y: number) =>
    Math.min(clearOfRoads(mine, x, y), ...sites.pads.map((pad) => Math.hypot(x - pad.x, y - pad.y) - pad.radius));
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
    const { spot, room } = roomiest(around(at.x, at.y, [45, 60, 80, 110], 0), (s) => free(s.x, s.y), DOZER_PAD_M);
    if (room < DOZER_PAD_M) continue;
    const dozer = { x: spot.x, y: spot.y, height: at.height, radius: DOZER_PAD_M, east: Math.cos(spot.angle), north: Math.sin(spot.angle) };
    sites.dozers.push(dozer);
    sites.pads.push(dozer);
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

export const PUSH_M = 24;

/** A dozer pushes forward, then backs up, a little further across each time. */
export function dozerAt(time: number): { along: number; across: number; pushing: boolean } {
  const [push, back] = [30, 22];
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
