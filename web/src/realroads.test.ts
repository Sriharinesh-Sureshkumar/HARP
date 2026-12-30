import { describe, expect, it } from "vitest";

import { addPatch, addSides, addSurface, emptyMesh, gravel, joinedSteps, roadLine, surfaceFinder, type Mesh3 } from "./realroads";
import type { Spot3 } from "./roads3d";
import { BERM, isNarrow, readWidth, ruleWidth, widthOf } from "./width";

const grey: Spot3 = [0.5, 0.5, 0.5];
const roadOf = (line: Spot3[], width: number) => ({ id: "r", line, width, steps: joinedSteps(line) });
const berm = { height: 2, sideRun: 1, crest: 1 };
const never = () => false;
const corner = (mesh: Mesh3, i: number) => mesh.at.slice(i * 3, i * 3 + 3).map((v) => Math.round(v * 100) / 100 + 0);
const used = (mesh: Mesh3) => [...new Set(mesh.index)].map((i) => corner(mesh, i));

/** Which way each triangle faces. A positive number is up. */
const upward = (mesh: Mesh3) => {
  const out: number[] = [];
  for (let i = 0; i < mesh.index.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => corner(mesh, mesh.index[i + k]!)) as [number[], number[], number[]];
    out.push((b[2]! - a[2]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[2]! - a[2]!));
  }
  return out;
};

it("uses the published width rule, unless the map gives a width", () => {
  expect(ruleWidth(true)).toBeCloseTo(2 * 6.687);
  expect(ruleWidth(false)).toBeCloseTo(3.5 * 6.687);
  expect(widthOf({ one_way: false, width: null })).toBeCloseTo(23.4, 1);
  expect(widthOf({ one_way: false, width: 31 })).toBe(31);
  expect([isNarrow(20, false), isNarrow(23.4, false), isNarrow(20, true), isNarrow(null, false)]).toEqual([true, false, false, false]);
  expect([readWidth(""), readWidth("18.5"), readWidth("2"), readWidth("wide")]).toEqual([null, 18.5, undefined, undefined]);
  expect(BERM.height).toBeCloseTo(1.8, 2); // two thirds of a 2.7 m tyre
});

describe("a road's shape", () => {
  const line = roadLine([[0, 0, 0], [100, 10, 0]]); // east, climbing 10 m

  it("is exactly as wide as asked, and faces up", () => {
    const mesh = emptyMesh();
    addSurface(mesh, roadOf(line, 20), grey);
    expect(line).toHaveLength(21); // a point every 5 m
    expect([corner(mesh, 0), corner(mesh, 1)]).toEqual([[0, 0, -10], [0, 0, 10]]);
    expect(corner(mesh, 41)).toEqual([100, 10, 10]);
    expect(Math.min(...upward(mesh))).toBeGreaterThan(0);
  });

  it("has berms outside the driving surface, of the right height", () => {
    const mesh = emptyMesh();
    addSides(mesh, roadOf(line, 20), berm, grey, never);
    const atStart = used(mesh).filter(([x]) => x === 0);
    // From 10 m out: up 2 m by 12, level to 13, down by 15, then the earth goes 4 m down over 6 m.
    for (const spot of [[0, 0, 10], [0, 2, 12], [0, 2, 13], [0, 0, 15], [0, -4, 21]]) {
      expect(atStart).toContainEqual(spot);
      expect(atStart).toContainEqual([0, spot[1], -spot[2]!]);
    }
    expect(Math.min(...upward(mesh))).toBeGreaterThan(0);
  });

  it("leaves the berm open where another road joins, only on that side", () => {
    const side = roadLine([[50, 5, 0], [50, 5, 80]]); // leaves to the south, 10 m wide
    const onRoad = surfaceFinder([{ line, width: 20 }, { line: side, width: 10 }]);
    const mesh = emptyMesh();
    addSides(mesh, roadOf(line, 20), berm, grey, onRoad);
    const crest = used(mesh).filter(([x, y, z]) => Math.abs(y! - x! / 10 - 2) < 0.01 && Math.abs(Math.abs(z!) - 12) < 0.01);
    expect(crest.some(([x, , z]) => x === 50 && z! > 0)).toBe(false);
    expect(crest.some(([x, , z]) => x === 50 && z! < 0)).toBe(true);
    expect(crest.some(([x, , z]) => x === 65 && z! > 0)).toBe(true);
  });

  it("meets the next road edge to edge, even at an angle", () => {
    const [a, b] = [roadLine([[0, 0, 0], [50, 0, 0]]), roadLine([[50, 0, 0], [90, 0, 30]])];
    const [end, start] = [joinedSteps(a, undefined, b[1]).at(-1)!, joinedSteps(b, a.at(-2)!)[0]!];
    expect(end[0]).toBeCloseTo(start[0]);
    expect(end[1]).toBeCloseTo(start[1]);
    expect(joinedSteps(a, a[0], undefined)).toHaveLength(a.length); // a repeated point is ignored
  });

  it("keeps the berm where a road passes far above", () => {
    const bridge = roadLine([[50, 25, -80], [50, 25, 80]]);
    const onRoad = surfaceFinder([{ line: bridge, width: 10 }]);
    expect(onRoad(50, 25, 3)).toBe(true);
    expect(onRoad(50, 5, 3)).toBe(false);
  });

  it("does not put a tight bend's berm on its own road", () => {
    // A hairpin with 8 m between its two sides, on a road 20 m wide.
    const bend = roadLine([[0, 0, 0], [60, 0, 0], [60, 0, 8], [0, 0, 8]]);
    const onRoad = surfaceFinder([{ line: bend, width: 20 }]);
    const mesh = emptyMesh();
    addSides(mesh, roadOf(bend, 20), berm, grey, onRoad);
    for (const [x, y, z] of used(mesh)) if (y! > 1.9) expect(onRoad(x!, 0, z!)).toBe(false);
  });
});

it("finds the same surface as measuring every road", () => {
  let seed = 5;
  const random = (size: number) => ((seed = (seed * 16807) % 2147483647) / 2147483647) * size;
  const roads = Array.from({ length: 30 }, (_, id) => ({
    id: String(id), width: 5 + random(40),
    line: [[random(400) - 200, 0, random(400) - 200], [random(400) - 200, 0, random(400) - 200]] as Spot3[],
  }));
  const all = surfaceFinder(roads);
  for (let k = 0; k < 500; k++) {
    const [x, z] = [random(440) - 220, random(440) - 220];
    const slow = roads.some(({ line: [a, b], width }) => {
      const [dx, dz] = [b![0] - a![0], b![2] - a![2]];
      const t = Math.max(0, Math.min(1, ((x - a![0]) * dx + (z - a![2]) * dz) / (dx * dx + dz * dz)));
      return Math.hypot(a![0] + dx * t - x, a![2] + dz * t - z) < width / 2 - 0.5;
    });
    expect(all(x, 0, z)).toBe(slow);
  }
});

it("fills a junction with a round patch that faces up", () => {
  const mesh = emptyMesh();
  addPatch(mesh, [5, 1, 5], 20, grey);
  expect(corner(mesh, 1)).toEqual([15, 1, 5]);
  expect(Math.min(...upward(mesh))).toBeGreaterThan(0);
});

it("makes the same gravel each time, darker under the wheels", () => {
  const picture = gravel([0.25], 0.1);
  expect(picture).toEqual(gravel([0.25], 0.1));
  const mean = (column: number) => Array.from({ length: 128 }, (_, j) => picture[j * 128 + column]!).reduce((a, b) => a + b) / 128;
  expect(mean(32)).toBeLessThan(mean(100) - 15);
});
