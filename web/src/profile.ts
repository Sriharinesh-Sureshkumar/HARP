import type { Point } from "./api";

/** One spot along a route. */
export interface Spot {
  x: number;
  y: number;
  height: number;
  metres: number;
  seconds: number;
  kmh: number;
}

/** A spot to mark on the map, in its route's colour. */
export interface Mark extends Spot {
  kind: "fastest" | "shortest";
}

export const markColour = { fastest: "#f7bd16", shortest: "#0f766e" }; // the routes' colours on the map

const SLOPE_M = 10; // the slope is measured this far to each side, so that one uneven point does not decide it

/** Where a truck is after this many metres. Between two points of the route, everything changes evenly. */
export function spotAt(points: Point[], metres: number): Spot | null {
  const end = points.at(-1);
  if (!end || metres < 0 || metres > end[3]!) return null;
  let [low, high] = [0, points.length - 1]; // the points on each side, found by halving
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (points[middle]![3]! <= metres) low = middle;
    else high = middle;
  }
  const [a, b] = [points[low]!, points[high]!];
  const share = b[3]! > a[3]! ? (metres - a[3]!) / (b[3]! - a[3]!) : 0;
  const [x, y, height, along, seconds, kmh] = a.map((value, i) => value + (b[i]! - value) * share) as [number, number, number, number, number, number];
  return { x, y, height, metres: along, seconds, kmh };
}

/** Slope in percent at a spot: above 0 is uphill. */
export function slopeAt(points: Point[], metres: number): number {
  const before = spotAt(points, Math.max(0, metres - SLOPE_M));
  const after = spotAt(points, Math.min(points.at(-1)?.[3] ?? 0, metres + SLOPE_M));
  if (!before || !after) return 0;
  const rise = after.height - before.height;
  const flat = Math.sqrt(Math.max(0, (after.metres - before.metres) ** 2 - rise ** 2));
  return flat > 0 ? (rise / flat) * 100 : 0;
}

/** The lowest and highest value in one column of the points. */
export function rangeOf(points: Point[], column: number): [number, number] {
  let [low, high] = [Infinity, -Infinity];
  for (const point of points) {
    low = Math.min(low, point[column]!);
    high = Math.max(high, point[column]!);
  }
  return [low, high];
}

/** About this many round numbers that lie inside a range. */
export function ticks(low: number, high: number, about: number): number[] {
  if (!(high > low)) return [low];
  const rough = (high - low) / about;
  const ten = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * ten).find((n) => n >= rough * 0.999)!;
  const made = [];
  for (let n = Math.ceil(low / step - 1e-9); n * step <= high + step * 1e-9; n++) made.push(Number((n * step).toPrecision(12)));
  return made;
}
