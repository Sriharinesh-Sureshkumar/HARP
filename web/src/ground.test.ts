// @ts-expect-error: the types of Node are not installed, and only this test needs them
import { readFileSync, statSync } from "node:fs";
// @ts-expect-error: as above
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import bingham from "../../harp/data/bingham.json";
import { detailFor, earthPicture, groundTile, heightAt, shapeGround, sightMeets, slowWatcher, stepFor, tileTriangles, unpack, type Ground } from "./ground";
import facts from "./ground/ground.json";
import { widthOf } from "./width";

/** 400 m by 400 m around 0, 0, with a height every 5 m. */
const land = (height: (x: number, y: number) => number, cell = 5): Ground => {
  const side = 400 / cell + 1;
  const heights = Float32Array.from({ length: side * side }, (_, k) => height(-200 + (k % side) * cell, 200 - Math.floor(k / side) * cell));
  return { west: -200, north: 200, cell, columns: side, rows: side, heights };
};
const shaped = (ground: Ground, roads: Parameters<typeof shapeGround>[1]): Ground => ({ ...ground, heights: shapeGround(ground, roads) });

it("unpacks heights stored as differences", () => {
  // Steps 5 7 / 4 300. Differences: 5, 7-5=2, 4-5=-1, 300-(4+7-5)=294. As two bytes: -1 is 255, 255 and 294 is 38, 1.
  const heights = unpack(Uint8Array.from([5, 2, 255, 38, 0, 0, 255, 1]), 2, 2, 100, 0.5);
  expect([...heights]).toEqual([102.5, 103.5, 102, 250]);
  expect(() => unpack(new Uint8Array(7), 2, 2, 0, 1)).toThrow("damaged");
});

it("reads heights between grid points, and nothing outside", () => {
  const slope = land((x, y) => 100 + 0.1 * x - 0.2 * y);
  expect(heightAt(slope, 12, 33)).toBeCloseTo(100 + 1.2 - 6.6, 4);
  expect(heightAt(slope, 200, -200)).toBeCloseTo(160, 4);
  expect(heightAt(slope, 201, 0)).toBeNull();
});

describe("shaping the ground to a road", () => {
  const road = { points: [[-150, 0, 110], [150, 0, 110]], width: 20 }; // 10 m above flat ground

  it("fills up to just below the road, and fades back to the real ground", () => {
    const made = shaped(land(() => 100), [road]);
    // The level part reaches 10 + 4.2 + 3.75 = 17.95 m out. The bank is 12 + 1.5 x 10 = 27 m long.
    for (const y of [0, 10, -15]) expect(heightAt(made, 0, y)).toBeCloseTo(110 - 0.55, 3);
    const outwards = [15, 20, 25, 30, 35, 40, 45].map((y) => heightAt(made, 0, y)!);
    for (let i = 1; i < outwards.length; i++) expect(outwards[i]!).toBeLessThanOrEqual(outwards[i - 1]!);
    expect(heightAt(made, 0, 45)).toBeCloseTo(100, 4);
  });

  it("digs down for a road below the ground", () => {
    const made = shaped(land(() => 130), [road]);
    expect(heightAt(made, 0, 10)).toBeCloseTo(110 - 0.55, 3);
    expect(heightAt(made, 0, 100)).toBeCloseTo(130, 4);
  });

  it("never buries the lower of two crossing roads", () => {
    const low = { points: [[0, -150, 90], [0, 150, 90]], width: 12 };
    for (const roads of [[road, low], [low, road]]) expect(heightAt(shaped(land(() => 100), roads), 0, 0)).toBeLessThan(90);
  });

  it("ignores roads outside the ground", () => {
    const ground = land(() => 100);
    expect(shapeGround(ground, [{ points: [[900, 0, 5], [950, 0, 5]], width: 20 }])).toEqual(ground.heights);
  });
});

it("finds where a line of sight meets the ground", () => {
  const flat = land(() => 100);
  // From 60 m up, looking down at 3 along for 4 down: 60 / 0.8 = 75 m away.
  expect(sightMeets(flat, [0, 0, 160], [0.6, 0, -0.8], 1000)).toBeCloseTo(75, 0);
  expect(sightMeets(flat, [0, 0, 160], [0.6, 0, 0.8], 1000)).toBeNull();
});

describe("detail for each device", () => {
  const computer = { touch: false, largestPicture: 16384 };
  it("is 5 m on a normal computer, even when the browser says little", () => {
    expect(detailFor(computer)).toBe(5);
    expect(detailFor({ ...computer, memoryGb: 8, cores: 12, network: "4g" })).toBe(5);
  });
  it("is 10 m on phones and small computers", () => {
    expect(detailFor({ ...computer, touch: true })).toBe(10);
    expect(detailFor({ ...computer, memoryGb: 4 })).toBe(10);
    expect(detailFor({ ...computer, largestPicture: 4096 })).toBe(10);
  });
  it("is 20 m on slow connections, data saving and very weak devices", () => {
    for (const weak of [{ network: "3g" }, { saveData: true }, { memoryGb: 2 }, { cores: 2 }, { largestPicture: 2048 }])
      expect(detailFor({ ...computer, ...weak })).toBe(20);
  });

  it("uses fewer triangles far away, and fewer still when drawing is slow", () => {
    // 1000 pixels for a metre at 1 m away. At 2,500 m, 10 m covers exactly 4 pixels.
    expect(stepFor(2499, 5, 8, 1000, 4)).toBe(1);
    expect(stepFor(2500, 5, 8, 1000, 4)).toBe(2);
    expect(stepFor(2499, 5, 8, 1000, 8)).toBe(2);
    expect(stepFor(1e6, 5, 8, 1000, 4)).toBe(8);
    expect(stepFor(0, 5, 8, 1000, 4)).toBe(1);
  });

  it("notices slow drawing, but not a pause", () => {
    const run = (gap: number, count: number) => {
      const slow = slowWatcher();
      return Array.from({ length: count }, (_, i) => slow(i * gap)).filter(Boolean).length;
    };
    expect([run(16, 100), run(60, 21), run(60, 20), run(1000, 100)]).toEqual([0, 1, 0, 0]);
  });
});

describe("earth colours", () => {
  const white: [number, number, number] = [1, 1, 1];
  const black: [number, number, number] = [0, 0, 0];
  const fromWest = { from: [-1, 1, 0] as [number, number, number], sun: white, sky: black, soil: black };

  it("lights slopes that face the sun, and puts south first", () => {
    // A ridge from north to south. Its west side faces the sun squarely, its east side gets none.
    const ridge = land((x) => 100 - Math.abs(x), 50); // 9 heights each way
    const dots = earthPicture(ridge, white, white, fromWest);
    expect([dots[2 * 4], dots[6 * 4], dots[2 * 4 + 3]]).toEqual([255, 0, 255]);
    // Level in the south and steep in the north: the first row is the southern one.
    const step = earthPicture(land((_, y) => Math.max(0, y) * 2, 50), white, black, fromWest);
    expect(step[0]).toBeGreaterThan(200);
    expect(step[8 * 9 * 4]).toBe(0);
  });
  it("stores brightness the way pictures do", () => {
    const half = { ...fromWest, from: [0, 1, 0] as [number, number, number], sun: [0.5, 0.5, 0.5] as [number, number, number] };
    expect(earthPicture(land(() => 5, 50), white, white, half)[0]).toBe(188);
  });
});

describe("tiles", () => {
  const ground = land((x, y) => 100 + 0.3 * x + 0.1 * y, 50); // 8 squares each way
  const tile = groundTile(ground, 4, 1, 0, { x: 10, y: 20, height: 50 });

  it("puts points in the right place", () => {
    // The second tile starts at x 0, y 200, where the height is 120.
    expect([...tile.at.slice(0, 3)]).toEqual([-10, 70, -180]);
    expect([tile.uv[0], tile.uv[1]]).toEqual([32767, 65535]); // half way across the photo, at its top
  });

  it("covers the whole tile at every step, facing up", () => {
    for (const step of [1, 2, 4]) {
      const index = tileTriangles(4, step);
      let area = 0;
      for (let n = 0; n < index.length; n += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => [tile.at[index[n + k]! * 3]!, tile.at[index[n + k]! * 3 + 2]!]) as [number[], number[], number[]];
        const twice = (b[1]! - a[1]!) * (c[0]! - a[0]!) - (b[0]! - a[0]!) * (c[1]! - a[1]!);
        expect(twice).toBeGreaterThanOrEqual(0); // 0 for the upright skirts
        area += twice / 2;
      }
      expect(area).toBeCloseTo(200 * 200);
    }
  });
});

describe("Bingham's ground files", () => {
  const load = (cell: number): Ground => {
    const cells = facts.tile_m / cell;
    const [columns, rows] = [facts.across * cells + 1, facts.down * cells + 1];
    const bytes = gunzipSync(readFileSync(`src/ground/heights_${cell}m.bin`));
    return { west: facts.west, north: facts.north, cell, columns, rows, heights: unpack(bytes, columns, rows, facts.lowest_m, facts.step_m) };
  };
  const roads = bingham.roads as unknown as { points: number[][]; blocked: string | null; one_way: boolean }[];

  it("agree with the survey heights kept beside the roads", () => {
    const ground = load(5);
    const gaps = roads.flatMap((r) => r.points.map((p) => Math.abs(heightAt(ground, p[0]!, p[1]!)! - p[3]!))).sort((a, b) => a - b);
    expect(gaps[Math.floor(gaps.length / 2)]!).toBeLessThan(0.3);
    expect(gaps[Math.floor(gaps.length * 0.95)]!).toBeLessThan(2);
  });

  it.each([5, 10, 20])("never cover the open roads after shaping, at %i m", (cell) => {
    const made = shaped(load(cell), roads.map((r) => ({ points: r.points, width: r.blocked ? 4 : widthOf(r) })));
    let [spots, covered] = [0, 0];
    for (const road of roads.filter((r) => !r.blocked)) {
      const half = widthOf(road) / 2;
      road.points.slice(1).forEach((b, i) => {
        const a = road.points[i]!;
        const size = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
        if (!size) return;
        const [east, north] = [(b[1]! - a[1]!) / size, -(b[0]! - a[0]!) / size];
        for (const side of [-1, 0, 1]) {
          spots++;
          if (heightAt(made, a[0]! + east * half * side, a[1]! + north * half * side)! > a[2]! + 0.05) covered++;
        }
      });
    }
    expect(covered / spots).toBeLessThan(0.01);
  }, 30000);

  it("stay small enough to download", () => {
    expect(statSync("src/ground/heights_20m.bin").size).toBeLessThan(250e3);
    expect(statSync("src/ground/heights_5m.bin").size).toBeLessThan(2.5e6);
  });
});
