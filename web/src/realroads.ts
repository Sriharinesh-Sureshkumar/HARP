// Roads at their true width, as plain numbers: a gravel surface, a safety berm on each side and a
// short earth slope below it. Axes are the same as in roads3d.ts.

import { edgeSteps, filled, spread, type Spot3 } from "./roads3d";

/** Triangles with fixed corners. "uv" says which part of the gravel picture goes where. */
export interface Mesh3 {
  at: number[];
  colour: number[];
  uv: number[];
  index: number[];
}

export const emptyMesh = (): Mesh3 => ({ at: [], colour: [], uv: [], index: [] });

export interface RealRoad {
  id: string;
  line: Spot3[];
  width: number;
  steps: [number, number][]; // from edgeSteps, one for each point of the line
}

export interface Berm {
  height: number;
  sideRun: number; // metres sideways for each metre up
  crest: number;
}

const POINT_GAP_M = 5; // berms open and close at points, so points must not be far apart
const EDGE_SLACK_M = 0.5; // surveyed roads wobble a little, which must not break their own berms
const SAME_LEVEL_M = 4; // assumed: a road this close in height is met, not passed over or under
const SLOPE_DROP_M = 4; // assumed, for drawing: how far the earth below a road goes down
const SLOPE_RUN = 1.5; // assumed: metres sideways for each metre down
export const GRAVEL_REPEAT_M = 24;

/**
 * Edge directions for a road, turned at its ends to meet the road it continues into. "before" and
 * "after" are the next points along those roads. Without this, two roads meeting at a slight angle
 * leave a thin gap between them.
 */
export function joinedSteps(line: Spot3[], before?: Spot3, after?: Spot3): [number, number][] {
  const apart = (a: Spot3, b: Spot3) => Math.hypot(a[0] - b[0], a[2] - b[2]) > 1e-6;
  const [first, last] = [before && apart(before, line[0]!), after && apart(after, line.at(-1)!)];
  const steps = edgeSteps([...(first ? [before!] : []), ...line, ...(last ? [after!] : [])]);
  return steps.slice(first ? 1 : 0, last ? -1 : undefined);
}

/** The line of a road, ready for its berms. */
export const roadLine = (points: Spot3[]): Spot3[] => filled(spread(points), POINT_GAP_M);

/**
 * Answers "is this spot on the driving surface of any road?". It keeps road pieces in a grid of
 * squares, so only the few pieces near a spot are measured.
 */
export function surfaceFinder(roads: Pick<RealRoad, "line" | "width">[]): (x: number, height: number, z: number) => boolean {
  const square = 30;
  const squares = new Map<string, [Spot3, Spot3, number][]>();
  for (const { line, width } of roads)
    for (let i = 1; i < line.length; i++) {
      const [a, b] = [line[i - 1]!, line[i]!];
      const near = (v: number, w: number, side: number) => Math.floor((side < 0 ? Math.min(v, w) - width / 2 : Math.max(v, w) + width / 2) / square);
      for (let p = near(a[0], b[0], -1); p <= near(a[0], b[0], 1); p++)
        for (let q = near(a[2], b[2], -1); q <= near(a[2], b[2], 1); q++) {
          const key = `${p} ${q}`;
          const there = squares.get(key);
          if (there) there.push([a, b, width / 2]);
          else squares.set(key, [[a, b, width / 2]]);
        }
    }
  return (x, height, z) =>
    (squares.get(`${Math.floor(x / square)} ${Math.floor(z / square)}`) ?? []).some(([a, b, half]) => {
      const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
      const size = dx * dx + dz * dz;
      const t = size ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[2]) * dz) / size)) : 0;
      return Math.abs(a[1] + (b[1] - a[1]) * t - height) < SAME_LEVEL_M && Math.hypot(a[0] + dx * t - x, a[2] + dz * t - z) < half - EDGE_SLACK_M;
    });
}

type Edge = [right: number, up: number]; // metres from the middle of the road

/** One strip along a road, between two edges given from left to right. "keep" leaves out some points. */
function addStrip(mesh: Mesh3, line: Spot3[], steps: [number, number][], left: Edge, right: Edge, colour: Spot3, keep?: boolean[]): void {
  let metres = 0;
  line.forEach((p, i) => {
    if (i > 0) metres += Math.hypot(p[0] - line[i - 1]![0], p[2] - line[i - 1]![2]);
    const first = mesh.at.length / 3;
    [left, right].forEach(([out, up], side) => {
      mesh.at.push(p[0] + steps[i]![0] * out, p[1] + up, p[2] + steps[i]![1] * out);
      mesh.colour.push(...colour);
      mesh.uv.push(side, metres / GRAVEL_REPEAT_M);
    });
    // In this order the triangles face up, so that light falls on them correctly.
    if (i > 0 && (!keep || (keep[i] && keep[i - 1]))) mesh.index.push(first - 2, first - 1, first, first - 1, first + 1, first);
  });
}

export function addSurface(mesh: Mesh3, { line, width, steps }: RealRoad, colour: Spot3): void {
  if (line.length > 1) addStrip(mesh, line, steps, [-width / 2, 0], [width / 2, 0], colour);
}

/** The berms and the earth below them, left open wherever another road needs the space. */
export function addSides(mesh: Mesh3, { line, width, steps }: RealRoad, berm: Berm, colour: Spot3, onRoad: (x: number, height: number, z: number) => boolean): void {
  if (line.length < 2) return;
  const inner = width / 2;
  const slope = berm.height * berm.sideRun;
  const [rise, fall, outer] = [inner + slope, inner + slope + berm.crest, inner + 2 * slope + berm.crest];
  const foot = outer + SLOPE_DROP_M * SLOPE_RUN;
  for (const side of [-1, 1]) {
    const clear = (out: number, down: number) =>
      line.map((p, i) => !onRoad(p[0] + steps[i]![0] * out * side, p[1] - down, p[2] + steps[i]![1] * out * side));
    const [near, middle, far] = [clear(inner, 0), clear((rise + fall) / 2, 0), clear(outer, 0)];
    const bank = near.map((ok, i) => ok && middle[i]! && far[i]!);
    const ground = clear(foot, SLOPE_DROP_M).map((ok, i) => ok && bank[i]!);
    const strip = (a: Edge, b: Edge, keep: boolean[]) =>
      side > 0 ? addStrip(mesh, line, steps, a, b, colour, keep) : addStrip(mesh, line, steps, [-b[0], b[1]], [-a[0], a[1]], colour, keep);
    strip([inner, 0], [rise, berm.height], bank);
    strip([rise, berm.height], [fall, berm.height], bank);
    strip([fall, berm.height], [outer, 0], bank);
    strip([outer, 0], [foot, -SLOPE_DROP_M], ground);
  }
}

/** Gravel where roads meet. */
export function addPatch(mesh: Mesh3, [x, y, z]: Spot3, width: number, colour: Spot3, lift = 0): void {
  const sides = 20;
  const middle = mesh.at.length / 3;
  const corner = (dx: number, dz: number) => {
    mesh.at.push(x + dx, y + lift, z + dz);
    mesh.colour.push(...colour);
    mesh.uv.push(0.5, (dx + dz) / GRAVEL_REPEAT_M); // the plain strip between the wheel tracks
  };
  corner(0, 0);
  for (let k = 0; k < sides; k++) {
    const angle = (k / sides) * 2 * Math.PI;
    corner((Math.cos(angle) * width) / 2, (Math.sin(angle) * width) / 2);
    mesh.index.push(middle, middle + 1 + ((k + 1) % sides), middle + 1 + k);
  }
}

/**
 * A picture of gravel, one road wide and 24 m long, made here instead of downloaded. Grey levels from
 * 0 to 255. "tracks" are the middles of the wheel paths, as a part of the width.
 */
export function gravel(tracks: number[], trackWidth: number, across = 128, along = 128): Uint8Array {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647; // the same picture every time
  const level = new Uint8Array(across * along);
  for (let j = 0; j < along; j++)
    for (let i = 0; i < across; i++) {
      const u = (i + 0.5) / across;
      const near = Math.min(...tracks.map((t) => Math.abs(u - t) / trackWidth));
      const worn = near < 1 ? 26 * (1 - near * near) : 0; // darker where wheels pack the gravel
      const stone = random() < 0.04 ? 28 * (random() - 0.3) : 0;
      level[j * across + i] = Math.max(0, Math.min(255, 226 - worn + 20 * (random() - 0.5) + stone));
    }
  return level;
}
