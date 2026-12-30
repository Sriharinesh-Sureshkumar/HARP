// The shape of a designed road: straights joined by circular curves, with heights along it.
// The road engineer's way: corners are set, each with a radius, and the curve is fitted inside.

import type { Corner, Point } from "./api";

const STEP_M = 5; // a point at least this often along a curve
// One curve cannot turn a road back on itself without cutting most of it off, so such a corner stays sharp.
const TURNS_BACK = (150 * Math.PI) / 180;
const STEP_ANGLE = Math.PI / 18; // and at least every 10 degrees

interface Bend {
  radius: number; // what fits, which may be less than was asked for
  from: number; // metres along the road where the curve starts and ends
  to: number;
  turn: number; // radians, positive to the left
  start: [number, number];
  end: [number, number];
  before: [number, number]; // direction of travel into and out of the curve
  after: [number, number];
}

export interface Shape {
  line: { x: number; y: number; along: number }[];
  corners: number[]; // metres along the road of each corner. For a curve, its middle
  bends: (Bend | null)[];
  metres: number;
}

/** Fits the curves. Neighbouring curves that need more room than their straight has are shrunk alike. */
export function shapeOf(corners: Corner[]): Shape {
  const last = corners.length - 1;
  const straights: { size: number; way: [number, number] }[] = [];
  for (let i = 0; i < last; i++) {
    const [dx, dy] = [corners[i + 1]!.x - corners[i]!.x, corners[i + 1]!.y - corners[i]!.y];
    const size = Math.hypot(dx, dy);
    straights.push({ size, way: size ? [dx / size, dy / size] : [1, 0] });
  }
  const turns = corners.map((_, i) => {
    if (i === 0 || i === last) return 0;
    const [a, b] = [straights[i - 1]!.way, straights[i]!.way];
    return Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);
  });
  // Length each curve takes from the straights beside it.
  const wanted = turns.map((turn, i) => (Math.abs(turn) < TURNS_BACK ? corners[i]!.radius * Math.tan(Math.abs(turn) / 2) : 0));
  const room = straights.map((s, i) => {
    const needed = wanted[i]! + wanted[i + 1]!;
    return needed > s.size ? s.size / needed : 1;
  });

  const line: Shape["line"] = [];
  const add = (x: number, y: number, along: number) => {
    const end = line.at(-1);
    if (!end || Math.hypot(end.x - x, end.y - y) > 1e-6) line.push({ x, y, along });
  };
  const at: number[] = [];
  const bends: (Bend | null)[] = [];
  let along = 0;
  let lastCutBack = 0;
  corners.forEach((c, i) => {
    const share = i === 0 || i === last ? 0 : Math.min(room[i - 1]!, room[i]!);
    const cutBack = wanted[i]! * share;
    if (i > 0) along += Math.max(0, straights[i - 1]!.size - cutBack - lastCutBack);
    lastCutBack = cutBack;
    if (cutBack < 1e-6) {
      add(c.x, c.y, along);
      at.push(along);
      bends.push(null);
      return;
    }
    const turn = turns[i]!;
    const radius = c.radius * share;
    const [before, after] = [straights[i - 1]!.way, straights[i]!.way];
    const start: [number, number] = [c.x - before[0] * cutBack, c.y - before[1] * cutBack];
    const end: [number, number] = [c.x + after[0] * cutBack, c.y + after[1] * cutBack];
    const arc = radius * Math.abs(turn);
    // An even number of steps, so there is a point exactly halfway, where the corner's height goes.
    const steps = 2 * Math.ceil(Math.max(arc / STEP_M, Math.abs(turn) / STEP_ANGLE) / 2);
    const side = Math.sign(turn);
    const centre = [start[0] - before[1] * radius * side, start[1] + before[0] * radius * side];
    const [rx, ry] = [start[0] - centre[0]!, start[1] - centre[1]!];
    for (let k = 0; k <= steps; k++) {
      const angle = (turn * k) / steps;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      if (k === steps) add(end[0], end[1], along + arc);
      else add(centre[0]! + rx * cos - ry * sin, centre[1]! + rx * sin + ry * cos, along + (arc * k) / steps);
    }
    at.push(along + arc / 2);
    bends.push({ radius, from: along, to: along + arc, turn, start, end, before, after });
    along += arc;
  });
  return { line, corners: at, bends, metres: along };
}

/** The height at every corner, or null when the start or the end is not known yet.
 *  A slope counts from the last corner whose height is known. Corners with neither lie on an even slope. */
export function heightsOf(corners: Corner[], shape: Shape): number[] | null {
  const heights: (number | null)[] = [];
  let known = -1;
  corners.forEach((c, i) => {
    let height = c.height;
    if (height === null && c.slope != null && known >= 0)
      height = heights[known]! + ((shape.corners[i]! - shape.corners[known]!) * c.slope) / 100;
    heights.push(height);
    if (height !== null) known = i;
  });
  if (heights[0] == null || heights.at(-1) == null) return null;
  return heights.map((height, i) => {
    if (height !== null) return height;
    let a = i;
    let b = i;
    while (heights[a] === null) a--;
    while (heights[b] === null) b++;
    const [from, to] = [shape.corners[a]!, shape.corners[b]!];
    const share = to > from ? (shape.corners[i]! - from) / (to - from) : 0;
    return heights[a]! + (heights[b]! - heights[a]!) * share;
  });
}

/** The height at a distance along the road. */
export function heightAlong(along: number, shape: Shape, heights: number[]): number {
  let i = 1;
  while (i < heights.length - 1 && shape.corners[i]! < along) i++;
  const [from, to] = [shape.corners[i - 1]!, shape.corners[i]!];
  const share = to > from ? Math.max(0, Math.min(1, (along - from) / (to - from))) : 0;
  return heights[i - 1]! + (heights[i]! - heights[i - 1]!) * share;
}

const round = (value: number) => Math.round(value * 1000) / 1000; // to the millimetre

/** The road as HARP plans on it: points with x, y and height. */
export function pointsOf(corners: Corner[], heights: number[]): Point[] {
  const shape = shapeOf(corners);
  const points = shape.line.map((p): Point => [round(p.x), round(p.y), round(heightAlong(p.along, shape, heights))]);
  // The ends sit exactly on their junctions.
  points[0] = [corners[0]!.x, corners[0]!.y, heights[0]!];
  points[points.length - 1] = [corners.at(-1)!.x, corners.at(-1)!.y, heights.at(-1)!];
  return points;
}

/** Cuts a design in two at a spot on it. A curve cut partway becomes two curves of the same radius. */
export function cutDesign(corners: Corner[], x: number, y: number, height: number): [Corner[], Corner[]] {
  const shape = shapeOf(corners);
  const heights = heightsOf(corners, shape)!;
  let best = { gap: Infinity, along: 0 };
  for (let i = 1; i < shape.line.length; i++) {
    const [a, b] = [shape.line[i - 1]!, shape.line[i]!];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy)));
    const gap = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
    if (gap < best.gap) best = { gap, along: a.along + (b.along - a.along) * t };
  }
  const { along } = best;
  const cut: Corner = { x, y, radius: 0, height };
  const inside = shape.bends.findIndex((bend) => bend !== null && bend.from < along && along < bend.to);
  if (inside < 0) {
    const next = shape.corners.findIndex((at) => at > along);
    const first = next < 0 ? corners.length - 1 : next;
    const apart = (c: Corner) => Math.hypot(c.x - x, c.y - y) > 1e-3; // a corner exactly at the cut
    return [[...corners.slice(0, first).filter(apart), cut], [cut, ...corners.slice(first).filter(apart)]];
  }
  const bend = shape.bends[inside]!;
  const whole = corners[inside]!;
  const part = (from: number, to: number, spot: [number, number], way: [number, number]): Corner => {
    const reach = bend.radius * Math.tan((to - from) / bend.radius / 2);
    const middle = whole.height === null ? null : heightAlong((from + to) / 2, shape, heights);
    return { x: spot[0] + way[0] * reach, y: spot[1] + way[1] * reach, radius: bend.radius, height: middle };
  };
  return [
    [...corners.slice(0, inside), part(bend.from, along, bend.start, bend.before), cut],
    [cut, part(along, bend.to, bend.end, [-bend.after[0], -bend.after[1]]), ...corners.slice(inside + 1)],
  ];
}

/** The steepest slope of a design, up or down, in percent. */
export function steepestOf(shape: Shape, heights: number[]): number {
  let steepest = 0;
  for (let i = 1; i < heights.length; i++) {
    const metres = shape.corners[i]! - shape.corners[i - 1]!;
    if (metres > 0) steepest = Math.max(steepest, (Math.abs(heights[i]! - heights[i - 1]!) / metres) * 100);
  }
  return steepest;
}

/** How many corners turn more tightly than a truck can. Slight changes of direction do not count. */
export function tightBends(shape: Shape, corners: Corner[], tightest: number): number {
  const slight = Math.PI / 9; // 20 degrees, assumed
  let count = 0;
  for (let i = 1; i < corners.length - 1; i++) {
    const [a, b, c] = [corners[i - 1]!, corners[i]!, corners[i + 1]!];
    const [ax, ay, bx, by] = [b.x - a.x, b.y - a.y, c.x - b.x, c.y - b.y];
    const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
    if (turn > slight && (shape.bends[i]?.radius ?? 0) < tightest - 0.01) count++;
  }
  return count;
}

/** Direction the way surveyors give it: 0 is north, 90 is east. */
export const bearing = (dx: number, dy: number) => ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
