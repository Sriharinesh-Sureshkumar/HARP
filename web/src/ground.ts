// The ground around the roads, as plain numbers. Positions are map metres: x east, y north.

import type { Point } from "./api";
import type { Spot3 } from "./roads3d";
import { BERM } from "./width";

/** Heights on a square grid. The first is the north-west corner, then along each row to the east. */
export interface Ground {
  west: number;
  north: number;
  cell: number; // metres between heights
  columns: number;
  rows: number;
  heights: Float32Array;
}

/** The reverse of pack() in tools/build_ground.py, after unzipping. */
export function unpack(bytes: Uint8Array, columns: number, rows: number, lowest: number, step: number): Float32Array {
  const count = columns * rows;
  if (bytes.length !== count * 2) throw new Error("The ground file is damaged.");
  const steps = new Uint16Array(count);
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < columns; i++, k++) {
      const guess = i && j ? steps[k - 1]! + steps[k - columns]! - steps[k - columns - 1]! : i ? steps[k - 1]! : j ? steps[k - columns]! : 0;
      steps[k] = guess + bytes[k]! + 256 * bytes[k + count]!; // wraps round at 65,536, as it did when packed
    }
  return Float32Array.from(steps, (s) => lowest + s * step);
}

/** The height at any spot, on straight lines between the grid's heights. null outside the grid. */
export function heightAt({ west, north, cell, columns, rows, heights }: Ground, x: number, y: number): number | null {
  const [u, v] = [(x - west) / cell, (north - y) / cell];
  if (!(u >= 0 && v >= 0 && u <= columns - 1 && v <= rows - 1)) return null;
  const [i, j] = [Math.min(columns - 2, Math.floor(u)), Math.min(rows - 2, Math.floor(v))];
  const [f, g] = [u - i, v - j];
  const k = j * columns + i;
  const [top, bottom] = [heights[k]! * (1 - f) + heights[k + 1]! * f, heights[k + columns]! * (1 - f) + heights[k + columns + 1]! * f];
  return top * (1 - g) + bottom * g;
}

const PIECE_M = 10; // roads are followed in pieces no longer than this
const BANK_RUN = 1.5; // assumed: metres sideways for each metre that the ground must rise or fall
const LEAST_BANK_M = 12;
const MOST_BANK_M = 80;
const BERM_FOOT_M = 2 * BERM.height * BERM.sideRun + BERM.crest;

export interface GroundRoad {
  points: Point[];
  width: number;
}

/**
 * The ground dug away or filled up to meet the roads. Under a road it is just below the road's
 * surface. Beside it, the change fades out over a bank, which is longer where the change is bigger.
 * Where two roads are close together, the ground between them is a mix of both.
 */
export function shapeGround(ground: Ground, roads: GroundRoad[]): Float32Array {
  const { west, north, cell, columns, rows, heights } = ground;
  const count = columns * rows;
  const under = new Float32Array(count).fill(Infinity); // the lowest road above each spot
  const [sum, weight] = [new Float32Array(count), new Float32Array(count)];
  // For the road being worked on: how strongly it pulls each spot, and to what height.
  const [pull, level] = [new Float32Array(count), new Float32Array(count)];
  const sink = 0.4 + 0.03 * cell; // so that flat triangles between grid points stay below the road

  for (const { points, width } of roads) {
    const core = width / 2 + BERM_FOOT_M + 0.75 * cell;
    const touched: number[] = [];
    for (let n = 1; n < points.length; n++) {
      const [start, stop] = [points[n - 1]!, points[n]!];
      const pieces = Math.max(1, Math.ceil(Math.hypot(stop[0]! - start[0]!, stop[1]! - start[1]!) / PIECE_M));
      for (let piece = 0; piece < pieces; piece++) {
        const along = (t: number) => [0, 1, 2].map((c) => start[c]! + (stop[c]! - start[c]!) * t) as Spot3;
        const [a, b] = [along(piece / pieces), along((piece + 1) / pieces)];
        const real = heightAt(ground, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        if (real === null) continue;
        const bank = Math.min(MOST_BANK_M, LEAST_BANK_M + BANK_RUN * Math.abs((a[2] + b[2]) / 2 - real));
        const reach = core + bank;
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const square = dx * dx + dy * dy;
        const first = Math.max(0, Math.ceil((Math.min(a[0], b[0]) - reach - west) / cell));
        const last = Math.min(columns - 1, Math.floor((Math.max(a[0], b[0]) + reach - west) / cell));
        const bottom = Math.min(rows - 1, Math.floor((north - Math.min(a[1], b[1]) + reach) / cell));
        for (let j = Math.max(0, Math.ceil((north - Math.max(a[1], b[1]) - reach) / cell)); j <= bottom; j++)
          for (let i = first; i <= last; i++) {
            const [x, y] = [west + i * cell - a[0], north - j * cell - a[1]];
            const t = square ? Math.max(0, Math.min(1, (x * dx + y * dy) / square)) : 0;
            const away = Math.hypot(x - dx * t, y - dy * t);
            if (away >= reach) continue;
            const fade = 1 - (away - core) / bank;
            const strength = away <= core ? 1 + core - away : fade * fade * (3 - 2 * fade);
            const k = j * columns + i;
            if (strength <= pull[k]!) continue;
            if (pull[k] === 0) touched.push(k);
            pull[k] = strength;
            level[k] = a[2] + (b[2] - a[2]) * t - sink;
          }
      }
    }
    for (const k of touched) {
      const strength = pull[k]!;
      if (strength >= 1) under[k] = Math.min(under[k]!, level[k]!);
      else {
        const share = strength / (1 - strength);
        sum[k]! += share * level[k]!;
        weight[k]! += share;
      }
      pull[k] = 0;
    }
  }
  return heights.map((real, k) => (under[k]! < Infinity ? under[k]! : (real + sum[k]!) / (1 + weight[k]!)));
}

/** Where a line of sight first meets the ground, in metres from its start. null when it never does. */
export function sightMeets(ground: Ground, from: Spot3, towards: Spot3, farthest: number): number | null {
  const step = Math.max(4, ground.cell);
  const above = (d: number) => {
    const height = heightAt(ground, from[0] + towards[0] * d, from[1] + towards[1] * d);
    return height === null ? null : from[2] + towards[2] * d - height;
  };
  for (let d = step; d <= farthest; d += step) {
    const gap = above(d);
    if (gap === null || gap > 0) continue;
    let [near, far] = [d - step, d];
    for (let k = 0; k < 8; k++) {
      const middle = (near + far) / 2;
      if ((above(middle) ?? 1) > 0) near = middle;
      else far = middle;
    }
    return far;
  }
  return null;
}

// ---------- How much detail ----------

export type Detail = 5 | 10 | 20; // metres between heights

export interface Device {
  memoryGb?: number; // only some browsers say
  cores?: number;
  touch: boolean; // a phone or tablet
  saveData?: boolean;
  network?: string; // "4g", "3g", "2g" or "slow-2g", where the browser says
  largestPicture: number; // pixels across, that the graphics chip accepts
}

/** The finest ground worth downloading for this device. Everyone starts with 20 m. */
export function detailFor({ memoryGb = 8, cores = 8, touch, saveData, network = "4g", largestPicture }: Device): Detail {
  if (saveData || network !== "4g" || memoryGb <= 2 || cores <= 2 || largestPicture < 4096) return 20;
  if (touch || memoryGb <= 4 || cores <= 4 || largestPicture < 8192) return 10;
  return 5;
}

/** Use every 1st, 2nd, 4th or 8th height, so that a triangle covers at most "pixels" on the screen. */
export function stepFor(away: number, cell: number, most: number, pixelsPerMetre: number, pixels: number): number {
  let step = 1;
  while (step * 2 <= most && (cell * step * 2 * pixelsPerMetre) / Math.max(1, away) <= pixels) step *= 2;
  return step;
}

const SLOW_MS = 45; // under about 22 pictures a second, turning feels jerky
const PAUSE_MS = 250; // longer than this, nothing was moving
const FRAMES = 20;

/** Give it the time of each picture. It answers true when the last 20 in a row were mostly slow. */
export function slowWatcher(): (now: number) => boolean {
  let last = -Infinity;
  let gaps: number[] = [];
  return (now) => {
    const gap = now - last;
    last = now;
    if (gap > PAUSE_MS) {
      gaps = [];
      return false;
    }
    gaps.push(gap);
    if (gaps.length < FRAMES) return false;
    const middle = gaps.sort((a, b) => a - b)[FRAMES / 2]!;
    gaps = [];
    return middle > SLOW_MS;
  };
}

// ---------- Earth colours ----------

type Colour = [number, number, number];

/** Where the light comes from (x east, y up, z south), and how bright each part of it is. */
export interface Light {
  from: Spot3;
  sun: Colour;
  sky: Colour; // on ground facing up
  soil: Colour; // light bounced from the ground, on slopes
}

/** Brightness as it adds up in real light, to the numbers a picture stores. */
const stored = (light: number) => Math.round(255 * (light <= 0.0031308 ? light * 12.92 : 1.055 * Math.min(1, light) ** (1 / 2.4) - 0.055));

/**
 * A picture of the bare ground from above, one dot per height: "flat" to "steep" colours, lit by the sun.
 * The graphics chip averages a picture far away, so the pit's steps do not turn into false patterns.
 * Its first row is the southern edge, as in every picture for the graphics chip.
 */
export function earthPicture({ cell, columns, rows, heights }: Ground, flat: Colour, steep: Colour, light: Light): Uint8Array {
  const dots = new Uint8Array(columns * rows * 4);
  const far = Math.hypot(...light.from);
  const [fromEast, fromAbove, fromSouth] = light.from.map((part) => part / far) as Spot3;
  for (let j = 0, k = 0; j < rows; j++)
    for (let i = 0; i < columns; i++, k++) {
      // How fast the ground rises to the east and to the south.
      const [w, e] = [i > 0 ? k - 1 : k, i < columns - 1 ? k + 1 : k];
      const [up, down] = [j > 0 ? k - columns : k, j < rows - 1 ? k + columns : k];
      const east = (heights[e]! - heights[w]!) / ((e - w) * cell);
      const south = (heights[down]! - heights[up]!) / (((down - up) / columns) * cell);
      const size = Math.hypot(east, 1, south);
      const sunlit = Math.max(0, (fromAbove - east * fromEast - south * fromSouth) / size);
      const open = 0.5 + 0.5 / size; // 1 on level ground
      const steepness = Math.min(1, Math.hypot(east, south) / 0.9);
      const n = ((rows - 1 - j) * columns + i) * 4;
      for (let c = 0; c < 3; c++) {
        const paint = flat[c]! + (steep[c]! - flat[c]!) * steepness;
        dots[n + c] = stored(paint * (light.sun[c]! * sunlit + light.sky[c]! * open + light.soil[c]! * (1 - open)));
      }
      dots[n + 3] = 255;
    }
  return dots;
}

// ---------- Tiles ----------

export interface Tile {
  at: Float32Array;
  uv: Uint16Array; // the spot in a picture of the whole ground
  low: Spot3; // corners of the box around it, in the picture's axes
  high: Spot3;
}

/**
 * One square of ground, "cells" wide, ready to draw. Axes are x east, y up and z south from "centre".
 * After its own points comes a copy of its edge, further down. That skirt hides the thin cracks
 * between a detailed tile and a simpler one beside it.
 */
export function groundTile(ground: Ground, cells: number, column: number, row: number, centre: { x: number; y: number; height: number }): Tile {
  const { west, north, cell, columns, rows, heights } = ground;
  const side = cells + 1;
  const count = side * side + 4 * side;
  const [at, uv] = [new Float32Array(count * 3), new Uint16Array(count * 2)];
  let [low, high] = [Infinity, -Infinity];
  const put = (n: number, i: number, j: number, drop: number) => {
    const [I, J] = [column * cells + i, row * cells + j];
    const height = heights[J * columns + I]!;
    at.set([west + I * cell - centre.x, height - drop - centre.height, centre.y - (north - J * cell)], n * 3);
    uv.set([(I / (columns - 1)) * 65535, (1 - J / (rows - 1)) * 65535], n * 2);
    low = Math.min(low, height - drop);
    high = Math.max(high, height);
  };
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) put(j * side + i, i, j, 0);
  const drop = Math.max(20, cell * 4);
  for (let i = 0; i < side; i++) {
    const first = side * side + i;
    put(first, i, 0, drop);
    put(first + side, i, cells, drop);
    put(first + 2 * side, 0, i, drop);
    put(first + 3 * side, cells, i, drop);
  }
  const corner = (i: number, j: number, height: number): Spot3 =>
    [west + (column + i) * cells * cell - centre.x, height - centre.height, centre.y - north + (row + j) * cells * cell];
  return { at, uv, low: corner(0, 0, low), high: corner(1, 1, high) };
}

/** Which points of a tile make its triangles when only every "step"th point is used. */
export function tileTriangles(cells: number, step: number): number[] {
  const side = cells + 1;
  const index: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => index.push(a, c, b, b, c, d); // faces up
  for (let j = 0; j < cells; j += step)
    for (let i = 0; i < cells; i += step) {
      const k = j * side + i;
      quad(k, k + step, k + step * side, k + step * side + step);
    }
  const skirt = side * side;
  for (let i = 0; i < cells; i += step) {
    quad(skirt + i, skirt + i + step, i, i + step);
    quad(cells * side + i, cells * side + i + step, skirt + side + i, skirt + side + i + step);
    quad(skirt + 2 * side + i, i * side, skirt + 2 * side + i + step, (i + step) * side);
    quad(i * side + cells, skirt + 3 * side + i, (i + step) * side + cells, skirt + 3 * side + i + step);
  }
  return index;
}
