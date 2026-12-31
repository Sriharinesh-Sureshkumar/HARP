import { describe, expect, it } from "vitest";

import { rangeOf, slopeAt, spotAt, ticks } from "./profile";

// x, y, height, metres, seconds, km/h: 100 m level, then a 300-400-500 triangle up (75%).
const points = [
  [0, 0, 10, 0, 0, 0],
  [100, 0, 10, 100, 20, 30],
  [500, 0, 310, 600, 120, 10],
];

describe("a spot along a route", () => {
  it("is halfway between two points at half the distance", () =>
    expect(spotAt(points, 350)).toEqual({ x: 300, y: 0, height: 160, metres: 350, seconds: 70, kmh: 20 }));
  it("is exact at the start, at a point and at the end", () => {
    expect(spotAt(points, 0)!.kmh).toBe(0);
    expect(spotAt(points, 100)!.kmh).toBe(30);
    expect(spotAt(points, 600)!.height).toBe(310);
  });
  it("is nothing beyond the route, or without one", () => {
    expect(spotAt(points, 601)).toBeNull();
    expect(spotAt([], 0)).toBeNull();
  });
});

it("gives slope as rise over flat distance, with a sign", () => {
  expect(slopeAt(points, 50)).toBe(0);
  expect(slopeAt(points, 350)).toBeCloseTo(75);
  expect(slopeAt(points, 600)).toBeCloseTo(75);
  const back = [...points].reverse().map(([x, y, h, m, s, v]) => [x!, y!, h!, 600 - m!, 120 - s!, v!]);
  expect(slopeAt(back, 250)).toBeCloseTo(-75);
});

it("finds the lowest and highest value", () => expect(rangeOf(points, 5)).toEqual([0, 30]));

it("puts round numbers on an axis", () => {
  expect(ticks(0, 15.7, 6)).toEqual([0, 5, 10, 15]);
  expect(ticks(1126, 2326, 3)).toEqual([1500, 2000]);
  expect(ticks(0, 0.6, 3)).toEqual([0, 0.2, 0.4, 0.6]);
  expect(ticks(7, 7, 3)).toEqual([7]);
});
