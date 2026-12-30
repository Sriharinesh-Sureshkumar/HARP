import { describe, expect, it } from "vitest";

import type { Place, Road, RouteResult } from "./api";
import { compareRoutes, distance, duration, firstTrip, HEIGHT_COLOURS, heightColour, heightRange, placeName, readableNames, readHeight, readLimit, roadFacts } from "./format";

const road = (points: number[][]): Road =>
  ({ id: "r", name: null, from: "a", to: "b", one_way: false, surface: "B", blocked: null, points });
const route = (metres: number, seconds: number): RouteResult =>
  ({ metres, seconds, fuel_litres: { low: 1, middle: 2, high: 3 }, roads: [], points: [] });

describe("words and numbers", () => {
  it("makes place names readable", () => expect(placeName("shovel_south_low")).toBe("Shovel south low"));
  it("tidies place names inside messages", () =>
    expect(readableNames("No route from 'shovel_east' to 'crusher'.", ["shovel_east", "crusher"])).toBe(
      "No route from Shovel east to Crusher."));
  it("shows metres, then kilometres", () => {
    expect(distance(245)).toBe("245 m");
    expect(distance(15734)).toBe("15.73 km");
  });
  it("shows time without 60 s or 60 min", () => {
    expect(duration(59.6)).toBe("1 min 0 s");
    expect(duration(43)).toBe("43 s");
    expect(duration(3061)).toBe("51 min 1 s");
    expect(duration(3599.7)).toBe("1 h 0 min");
  });
});

describe("comparing routes", () => {
  it("says when they are the same", () =>
    expect(compareRoutes(route(1, 1), route(1, 1), true)).toBe("The shortest route is also the fastest."));
  it("gives both sides of the trade", () =>
    expect(compareRoutes(route(15490, 3104), route(15735, 3061), false)).toBe(
      "The fastest route saves 43 s (1.4%) but is 245 m longer."));
});

describe("roads", () => {
  it("finds length and steepest slope", () => {
    const facts = roadFacts(road([[0, 0, 0], [100, 0, 10], [200, 0, 5]]));
    expect(facts.metres).toBeCloseTo(Math.hypot(100, 10) + Math.hypot(100, 5));
    expect(facts.steepest).toBeCloseTo(10);
  });
  it("shades the pit bottom darkest and the top palest", () => {
    const roads = [road([[0, 0, 100], [1, 0, 100]]), road([[0, 0, 600], [1, 0, 600]])];
    const range = heightRange(roads);
    expect(range).toEqual([100, 600]);
    expect(heightColour(roads[0]!.points, range)).toBe(HEIGHT_COLOURS[0]);
    expect(heightColour(roads[1]!.points, range)).toBe(HEIGHT_COLOURS.at(-1));
  });
});

describe("limit boxes", () => {
  it("treats blank as the normal limit", () => expect(readLimit("  ", 100)).toBeNull());
  it("accepts a number in range", () => expect(readLimit("35.5", 100)).toBe(35.5));
  it.each(["0", "-5", "abc", "101", "Infinity"])("refuses %s", (text) => expect(readLimit(text, 100)).toBeUndefined());
});

describe("the first trip shown", () => {
  const place = (id: string, kind: Place["kind"]): Place => ({ id, kind, junction: "j" });
  it("goes from a shovel to a dump", () =>
    expect(firstTrip([place("c", "crusher"), place("s", "shovel"), place("d", "dump")])).toEqual({ start: "s", end: "d" }));
  it("never starts and ends at the same place", () =>
    expect(firstTrip([place("d", "dump"), place("p", "parking")])).toEqual({ start: "d", end: "p" }));
  it("copes with no places", () => expect(firstTrip([])).toEqual({ start: "", end: "" }));
});

it("reads heights, including below sea level", () => {
  expect(readHeight("-35.5")).toBe(-35.5);
  expect(readHeight("0")).toBe(0);
  for (const text of ["", " ", "abc", "9001", "Infinity"]) expect(readHeight(text)).toBeNull();
});
