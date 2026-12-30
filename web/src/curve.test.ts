import { describe, expect, it } from "vitest";

import type { Corner } from "./api";
import { bearing, cutDesign, heightsOf, pointsOf, shapeOf, steepestOf, tightBends } from "./curve";

const at = (x: number, y: number, radius = 0, height: number | null = null, slope: number | null = null): Corner => ({ x, y, radius, height, slope });
// 100 m east, then 100 m north, joined by a 20 m curve.
const bent = [at(0, 0, 0, 0), at(100, 0, 20), at(100, 100, 0, 10)];

describe("curves", () => {
  it("has the length worked out by hand", () => {
    // Each straight loses 20 m x tan(45 deg) = 20 m. The curve is a quarter circle.
    expect(shapeOf(bent).metres).toBeCloseTo(80 + 20 * (Math.PI / 2) + 80);
  });

  it("keeps every curve point on the circle, turning left or right", () => {
    for (const side of [1, -1]) {
      const { line, bends } = shapeOf([at(0, 0), at(100, 0, 20), at(100, 100 * side)]);
      const curve = line.filter((p) => p.along >= bends[1]!.from && p.along <= bends[1]!.to);
      expect(curve.length).toBeGreaterThan(6);
      for (const p of curve) expect(Math.hypot(p.x - 80, p.y - 20 * side)).toBeCloseTo(20);
    }
  });

  it("shrinks curves that do not fit", () => {
    // Two 90 degree corners 60 m apart can share 30 m each, so 50 m becomes 30 m.
    const { bends } = shapeOf([at(0, 0), at(100, 0, 50), at(100, 60, 50), at(0, 60)]);
    expect(bends[1]!.radius).toBeCloseTo(30);
    expect(bends[2]!.radius).toBeCloseTo(30);
  });

  it("copes with turning straight back, repeated points and no bend at all", () => {
    for (const corners of [
      [at(0, 0), at(100, 0, 20), at(0, 0)],
      [at(0, 0), at(50, 0, 20), at(50, 0, 20), at(50, 90)],
      [at(0, 0), at(50, 0, 20), at(100, 0)],
    ]) {
      const { line, metres } = shapeOf(corners);
      expect(line.every((p) => Number.isFinite(p.x + p.y + p.along))).toBe(true);
      expect(line.every((p, i) => i === 0 || p.along >= line[i - 1]!.along)).toBe(true);
      expect(metres).toBeGreaterThan(50);
    }
  });

  it("does not cut a road short when it turns back", () => {
    const back = [at(0, 0), at(200, 0, 20), at(0, 20)];
    expect(shapeOf(back).metres).toBeCloseTo(200 + Math.hypot(200, 20));
    expect(tightBends(shapeOf(back), back, 12.65)).toBe(1);
  });

  it("finds corners a truck cannot follow", () => {
    expect(tightBends(shapeOf(bent), bent, 12.65)).toBe(0);
    const sharp = [bent[0]!, at(100, 0, 10), bent[2]!];
    expect(tightBends(shapeOf(sharp), sharp, 12.65)).toBe(1);
    const slight = [at(0, 0), at(100, 0), at(200, 20)]; // 11 degrees
    expect(tightBends(shapeOf(slight), slight, 12.65)).toBe(0);
  });
});

describe("heights", () => {
  it("gives an even slope when only the ends are set", () => {
    const heights = heightsOf(bent, shapeOf(bent))!;
    expect(heights[1]).toBeCloseTo(5); // the corner is halfway
    const points = pointsOf(bent, heights);
    let along = 0;
    points.forEach((p, i) => {
      if (i) along += Math.hypot(p[0]! - points[i - 1]![0]!, p[1]! - points[i - 1]![1]!);
      expect(p[2]).toBeCloseTo((along / shapeOf(bent).metres) * 10, 1);
    });
  });

  it("follows typed slopes, counting from the last known height", () => {
    const corners = [at(0, 0, 0, 100), at(100, 0, 0, null, 8), at(200, 0), at(300, 0, 0, null, -5)];
    const shape = shapeOf(corners);
    // Up 8 m, then down 5% over 200 m. The corner between is on the even slope.
    expect(heightsOf(corners, shape)).toEqual([100, 108, 103, 98]);
    expect(steepestOf(shape, [100, 108, 103, 98])).toBeCloseTo(8);
  });

  it("is unknown until both ends are known", () => {
    expect(heightsOf([at(0, 0, 0, 5), at(9, 0)], shapeOf([at(0, 0), at(9, 0)]))).toBeNull();
    expect(heightsOf([at(0, 0), at(9, 0, 0, 5)], shapeOf([at(0, 0), at(9, 0)]))).toBeNull();
  });
});

it("cuts a straight between two corners", () => {
  const [a, b] = cutDesign(bent, 40, 0, 2);
  expect(a).toHaveLength(2);
  expect(b).toHaveLength(3);
  expect(shapeOf(a).metres + shapeOf(b).metres).toBeCloseTo(shapeOf(bent).metres);
});

it("gives directions the way a surveyor does", () => {
  expect([bearing(0, 1), bearing(1, 0), bearing(0, -1), bearing(-1, 0)]).toEqual([0, 90, 180, 270]);
});
