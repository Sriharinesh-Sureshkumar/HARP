import { describe, expect, it } from "vitest";

import {
  addArrow, addDisc, addRibbon, boundsOf, centreOf, cornersAt, emptyShape, fitDistance, gridStep, postTops, toWorld, type Spot3,
} from "./roads3d";

const grey = (): Spot3 => [0.5, 0.5, 0.5];
const corners = (points: Spot3[], width: number, wide = 1, lift = 0) => {
  const shape = emptyShape();
  addRibbon(shape, points, grey, wide, lift);
  const flat = [...cornersAt(shape, width)].map((v) => Math.round(v * 1000) / 1000 + 0);
  return { shape, at: Array.from({ length: flat.length / 3 }, (_, i) => flat.slice(i * 3, i * 3 + 3)) };
};

it("turns map metres into 3D: east is x, up is y, north is away from the viewer", () => {
  const from = { x: 1000, y: 2000, height: 50 };
  expect(toWorld([1010, 2030, 57], from)).toEqual([10, 7, -30]);
});

it("puts the lowest road at zero, in the middle of the mine", () => {
  const road = (points: number[][]) => ({ points }) as never;
  expect(centreOf([road([[0, 0, 90], [100, 40, 70]]), road([[300, 200, 120]])])).toEqual({ x: 150, y: 100, height: 70 });
  expect(centreOf([])).toEqual({ x: 0, y: 0, height: 0 });
});

describe("ribbons", () => {
  it("are one width wide on a straight road, and keep the heights", () => {
    // East along x. Left is north (-z) and right is south (+z).
    expect(corners([[0, 0, 0], [100, 8, 0]], 20).at).toEqual([[0, 0, -10], [0, 0, 10], [100, 8, -10], [100, 8, 10]]);
  });

  it("keep their width round a square corner", () => {
    // East, then north. The outside corner is 10 m further each way, the inside one 10 m less.
    const { at } = corners([[0, 0, 0], [100, 0, 0], [100, 0, -100]], 20);
    expect(at[2]).toEqual([90, 0, -10]);
    expect(at[3]).toEqual([110, 0, 10]);
  });

  it("do not make long spikes where a road turns back", () => {
    for (const end of [[0, 0, 1], [0, 0, 0], [0, 0, -0.001]] as Spot3[]) {
      const { at } = corners([[0, 0, 0], [100, 0, 0], end], 20);
      for (const [x, , z] of at) {
        expect(Number.isFinite(x! + z!)).toBe(true);
        expect(Math.hypot(x! - 100, z!)).toBeLessThan(121);
      }
      expect(Math.hypot(at[2]![0]! - 100, at[2]![2]!)).toBeLessThanOrEqual(20.01);
    }
  });

  it("cope with repeated points, vertical steps and roads with no length", () => {
    expect(corners([[0, 0, 0], [0, 0, 0], [0, 5, 0], [100, 5, 0]], 20).at).toHaveLength(4);
    expect(corners([[0, 0, 0], [0, 9, 0]], 20).at).toHaveLength(0);
  });

  it("use only corners that exist, two triangles for each piece", () => {
    const shape = emptyShape();
    addRibbon(shape, [[0, 0, 0], [10, 0, 0], [20, 0, 5]], grey);
    addDisc(shape, [20, 0, 5], grey);
    addArrow(shape, [[0, 0, 0], [10, 0, 0], [20, 0, 5]], grey);
    expect(shape.index).toHaveLength((2 * 2 + 12 + 1) * 3);
    expect(Math.max(...shape.index)).toBe(shape.centre.length / 3 - 1);
    expect(shape.colour).toHaveLength(shape.centre.length);
  });
});

it("points a one-way arrow along the road, from its middle", () => {
  const shape = emptyShape();
  addArrow(shape, [[0, 0, 0], [0, 10, -100]], grey); // north, climbing
  const [x, y, z] = cornersAt(shape, 10); // the tip
  expect([x, y, z].map((v) => Math.round(v!))).toEqual([0, 5, -60]);
});

it("spaces posts evenly and always at both ends", () => {
  // 100 m of road with posts at most 30 m apart needs 4 gaps of 25 m.
  const tops = postTops([[0, 0, 0], [40, 0, 0], [100, 6, 0]], 30);
  expect(tops.map((t) => t[0])).toEqual([0, 25, 50, 75, 100]);
  expect(tops.map((t) => t[1])).toEqual([0, 0, 1, 3.5, 6]); // on the road, not on a straight line between its ends
});

it("picks round grid squares, at least 8 across", () => {
  expect([80, 159, 160, 600, 5000, 9000].map(gridStep)).toEqual([10, 10, 20, 50, 500, 1000]);
});

it("moves the camera back just far enough", () => {
  const see = (points: Spot3[]) => fitDistance(points, [0, 0, 0], [0, 0, 1], [1, 0, 0], [0, 1, 0], 1, 0.5);
  expect(see([[100, 0, 0]])).toBe(100); // half the width of view is 45 degrees
  expect(see([[0, 100, 0]])).toBe(200); // half the height is about 27 degrees
  expect(see([[100, 0, 30]])).toBe(130); // 30 m nearer to the camera
});

it("finds the box around some roads", () => {
  expect(boundsOf([[[1, 2, 3]], [[-4, 9, 0]]])).toEqual({ low: [-4, 2, 0], high: [1, 9, 3] });
});
