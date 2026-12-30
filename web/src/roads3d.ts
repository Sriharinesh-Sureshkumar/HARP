// The shapes in the 3D view, worked out as plain numbers so they can be tested without a screen.
// In 3D, x is east, y is up and z is south, all in metres from a chosen centre.

import type { Point, Road } from "./api";

export type Spot3 = [number, number, number];
export type Paint = (height: number) => Spot3; // red, green, blue from 0 to 1

/** The point of the mine that sits at 0, 0, 0. Large map coordinates would lose accuracy on a graphics card. */
export interface Centre {
  x: number;
  y: number;
  height: number;
}

/**
 * Triangles whose corners are "centre + offset x width". Roads keep the same width on the screen,
 * so zooming only changes the width and the rest is kept.
 */
export interface Shape3 {
  centre: number[];
  offset: number[];
  colour: number[];
  index: number[];
}

export const emptyShape = (): Shape3 => ({ centre: [], offset: [], colour: [], index: [] });

export const toWorld = (point: Point, from: Centre): Spot3 => [point[0]! - from.x, point[2]! - from.height, from.y - point[1]!];

function addCorner(shape: Shape3, at: Spot3, offset: Spot3, colour: Spot3): number {
  shape.centre.push(...at);
  shape.offset.push(...offset);
  shape.colour.push(...colour);
  return shape.centre.length / 3 - 1;
}

/** Leaves out points directly above or on top of the one before, which have no direction. */
export const spread = (line: Spot3[]) => line.filter((p, i) => i === 0 || Math.hypot(p[0] - line[i - 1]![0], p[2] - line[i - 1]![2]) > 1e-6);

/**
 * For each point, how to reach the right edge of a road two metres wide: [east, south]. At a corner
 * the edge is further out, so that both pieces stay equally wide. Sharp corners are held to twice.
 */
export function edgeSteps(line: Spot3[]): [number, number][] {
  // The direction to the right of each piece, seen from above.
  const rights = line.slice(1).map((b, i) => {
    const a = line[i]!;
    const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
    const size = Math.hypot(dx, dz);
    return [-dz / size, dx / size] as const;
  });
  return line.map((_, i) => {
    const [before, after] = [rights[Math.max(0, i - 1)]!, rights[Math.min(rights.length - 1, i)]!];
    const [x, z] = [before[0] + after[0], before[1] + after[1]];
    const square = x * x + z * z;
    const reach = square > 1e-9 ? Math.min(2 / square, 2 / Math.sqrt(square)) : 0;
    return reach ? [x * reach, z * reach] : [after[0], after[1]];
  });
}

/** A flat strip along a road, one width wide. "lift" raises it, so a route sits on top of its road. */
export function addRibbon(shape: Shape3, points: Spot3[], paint: Paint, wide = 1, lift = 0): void {
  const line = spread(points);
  if (line.length < 2) return;
  const steps = edgeSteps(line);
  line.forEach((p, i) => {
    const [x, z] = steps[i]!;
    const colour = paint(p[1]);
    const left = addCorner(shape, p, [(-x * wide) / 2, lift, (-z * wide) / 2], colour);
    addCorner(shape, p, [(x * wide) / 2, lift, (z * wide) / 2], colour);
    if (i > 0) shape.index.push(left - 2, left - 1, left, left - 1, left + 1, left);
  });
}

const DISC_SIDES = 12;

/** A round patch, which fills the gap where roads meet at an angle. */
export function addDisc(shape: Shape3, at: Spot3, paint: Paint, wide = 1, lift = 0): void {
  const colour = paint(at[1]);
  const middle = addCorner(shape, at, [0, lift, 0], colour);
  for (let k = 0; k < DISC_SIDES; k++) {
    const angle = (k / DISC_SIDES) * 2 * Math.PI;
    addCorner(shape, at, [(Math.cos(angle) * wide) / 2, lift, (Math.sin(angle) * wide) / 2], colour);
    shape.index.push(middle, middle + 1 + k, middle + 1 + ((k + 1) % DISC_SIDES));
  }
}

/** An arrow halfway along a one-way road. */
export function addArrow(shape: Shape3, points: Spot3[], paint: Paint, wide = 1, lift = 0): void {
  const line = spread(points);
  const middle = along(line, flatLength(line) / 2);
  if (!middle) return;
  const { at, east, south } = middle;
  const colour = paint(at[1]);
  const corner = (ahead: number, right: number) =>
    addCorner(shape, at, [(east * ahead - south * right) * wide, lift, (south * ahead + east * right) * wide], colour);
  shape.index.push(corner(1, 0), corner(-0.7, -0.8), corner(-0.7, 0.8));
}

const flatLength = (line: Spot3[]) => line.slice(1).reduce((sum, b, i) => sum + Math.hypot(b[0] - line[i]![0], b[2] - line[i]![2]), 0);

/** The spot a distance along a line, and the direction there. */
function along(line: Spot3[], metres: number): { at: Spot3; east: number; south: number } | null {
  let left = metres;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!];
    const size = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (left <= size || i === line.length - 1) {
      const t = Math.min(1, left / size);
      const at: Spot3 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
      return { at, east: (b[0] - a[0]) / size, south: (b[2] - a[2]) / size };
    }
    left -= size;
  }
  return null;
}

/** The line with extra points, so that none are more than "gap" metres apart. */
export function filled(line: Spot3[], gap: number): Spot3[] {
  return line.flatMap((b, i) => {
    if (i === 0) return [b];
    const a = line[i - 1]!;
    const pieces = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[2] - a[2]) / gap - 1e-9));
    return Array.from({ length: pieces }, (_, k): Spot3 => {
      const t = (k + 1) / pieces;
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    });
  });
}

/** Tops of the posts that hold a road up: both ends, and evenly between them, at most "gap" metres apart. */
export function postTops(points: Spot3[], gap: number): Spot3[] {
  const line = spread(points);
  const metres = flatLength(line);
  const pieces = Math.max(1, Math.ceil(metres / gap - 1e-9));
  const tops: Spot3[] = [];
  for (let k = 0; k <= pieces; k++) {
    const spot = along(line, (metres * k) / pieces);
    if (spot) tops.push(spot.at);
  }
  return tops;
}

export function cornersAt(shape: Shape3, width: number): Float32Array {
  const out = new Float32Array(shape.centre.length);
  for (let i = 0; i < out.length; i++) out[i] = shape.centre[i]! + shape.offset[i]! * width;
  return out;
}

export interface Bounds {
  low: Spot3;
  high: Spot3;
}

export function boundsOf(lines: Spot3[][]): Bounds {
  const low: Spot3 = [Infinity, Infinity, Infinity];
  const high: Spot3 = [-Infinity, -Infinity, -Infinity];
  for (const line of lines)
    for (const p of line)
      for (let k = 0; k < 3; k++) {
        low[k] = Math.min(low[k]!, p[k]!);
        high[k] = Math.max(high[k]!, p[k]!);
      }
  return { low, high };
}

export function centreOf(roads: Road[]): Centre {
  const { low, high } = boundsOf(roads.map((road) => road.points.map((p) => toWorld(p, { x: 0, y: 0, height: 0 }))));
  if (!Number.isFinite(low[0])) return { x: 0, y: 0, height: 0 };
  return { x: (low[0] + high[0]) / 2, y: -(low[2] + high[2]) / 2, height: low[1] };
}

/** The largest of 1, 2, 5, 10, 20, 50 and so on that gives at least 8 squares across. */
export function gridStep(size: number): number {
  const most = Math.max(size, 8) / 8;
  const ten = 10 ** Math.floor(Math.log10(most) + 1e-9);
  return (most >= 5 * ten ? 5 : most >= 2 * ten ? 2 : 1) * ten;
}

/**
 * How far back the camera must be to see every point. "towards" points from the target to the camera,
 * "right" and "up" are the screen's directions, and the tangents are half the width and height of view.
 */
export function fitDistance(points: Iterable<Spot3>, target: Spot3, towards: Spot3, right: Spot3, up: Spot3, tanX: number, tanY: number): number {
  const dot = (a: Spot3, b: Spot3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  let distance = 0;
  for (const p of points) {
    const from: Spot3 = [p[0] - target[0], p[1] - target[1], p[2] - target[2]];
    distance = Math.max(distance, dot(from, towards) + Math.max(Math.abs(dot(from, right)) / tanX, Math.abs(dot(from, up)) / tanY));
  }
  return distance;
}
