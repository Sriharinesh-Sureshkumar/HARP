import { expect, it } from "vitest";

import mine from "../../harp/data/bingham.json";
import type { MineMap } from "./api";
import { EMPTY, ONLINE_SHIFTS, readFleet, type FleetText } from "./fleet";
import { firstTrip } from "./format";
import { onlineQuestion, usualAnswer } from "./usual";

const map = mine as unknown as MineMap;
const drive = { driving: "safe" as const, speed_limit_kmh: null, max_grade_percent: null, closed: [], map: undefined };
// As the website writes it, and as it is sent.
const ask = (change: Partial<FleetText> = {}) => JSON.parse(JSON.stringify({ ...drive, ...(readFleet({ ...EMPTY, ...change }, map) as object) }));
const dispatched = { dispatch: { ...EMPTY.dispatch, on: true } };

it("has a saved answer for what the website asks first", () => {
  expect(usualAnswer("/api/plan", { ...drive, ...firstTrip(map.places) })).toContain("route");
  expect(usualAnswer("/api/fleet", ask())).toContain("shift");
  for (const show of ["lowest", "highest"] as const)
    expect(usualAnswer("/api/fleet", ask({ luck: { ...EMPTY.luck, show } }))).toContain(`shift-${show}`);
  expect(usualAnswer("/api/fleet", ask(dispatched))).toContain("shift-dispatch");
  expect(usualAnswer("/api/fleet/compare", ask(dispatched))).toContain("comparison");
  expect(usualAnswer("/api/fleet/cheapest", { ...ask(), target_t: null })).toContain("cheapest");
});

it("asks the server about anything else", () => {
  expect(usualAnswer("/api/fleet", ask({ hours: "10" }))).toBeUndefined();
  expect(usualAnswer("/api/fleet", ask({ luck: { ...EMPTY.luck, shifts: "30" } }))).toBeUndefined();
  expect(usualAnswer("/api/fleet", { ...ask(), map })).toBeUndefined();
});

it("plays fewer random shifts online, unless a number is typed", () => {
  expect(onlineQuestion(ask({ hours: "10" })).shifts).toBe(ONLINE_SHIFTS);
  expect(onlineQuestion(ask({ luck: { ...EMPTY.luck, shifts: "30" } })).shifts).toBe(30);
  expect(onlineQuestion(ask({ luck: { ...EMPTY.luck, on: false } })).shifts).toBe(0);
  expect(onlineQuestion(ask({ luck: { ...EMPTY.luck, show: 17 } })).shifts).toBe(18); // shift number 18 stays the same shift
});
