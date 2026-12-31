import { describe, expect, it } from "vitest";

import type { MineMap, Place } from "./api";
import { EMPTY, normalCrusher, readFleet, SPOT, usualPrice } from "./fleet";
import { deedWords } from "./ControlRoom";
import { cheapestWords, fuelWords } from "./CostPanel";
import { compareWords } from "./FleetPanel";

const place = (id: string, kind: Place["kind"]): Place => ({ id, kind, junction: "j" });
const mine: MineMap = {
  name: "m", junctions: {}, roads: [],
  places: [place("crusher", "crusher"), place("a", "shovel"), place("b", "shovel"), place("tip", "dump")],
};

const luck = { shifts: 30, seed: 1, show: "typical" };

it("starts every shovel with example trucks. The last one digs waste", () =>
  expect(readFleet(EMPTY, mine)).toEqual({
    hauls: [{ shovel: "a", dump: "crusher", trucks: 10 }, { shovel: "b", dump: "tip", trucks: 10 }], dump_spots: {}, crushers: {}, ...luck }));

it("sends everything to the one dump there is, and a single shovel's rock to the crusher", () => {
  const without = (id: string) => ({ ...mine, places: mine.places.filter((p) => p.id !== id) });
  expect(readFleet(EMPTY, without("tip"))).toMatchObject({ hauls: [{ dump: "crusher" }, { dump: "crusher" }] });
  expect(readFleet(EMPTY, without("crusher"))).toMatchObject({ hauls: [{ dump: "tip" }, { dump: "tip" }] });
  expect(readFleet(EMPTY, without("b"))).toMatchObject({ hauls: [{ shovel: "a", dump: "crusher" }] });
});

it("asks for no random shifts when trips are all the same", () => {
  const read = (change: Partial<typeof EMPTY.luck>) => readFleet({ ...EMPTY, luck: { ...EMPTY.luck, ...change } }, mine);
  expect(read({ on: false, shifts: "x" })).toMatchObject({ shifts: 0 });
  expect(read({ shifts: "12", show: "lowest" })).toMatchObject({ shifts: 12, show: "lowest" });
  expect(read({ shifts: "0" })).toContain("above 0");
});

it("leaves out a shovel without trucks, and dump spots nobody uses", () =>
  expect(readFleet({
    ...EMPTY, hours: "10", hauls: { a: { dump: "tip", trucks: "4" }, b: { dump: "crusher", trucks: "0" } }, spots: { tip: "2", crusher: "x" },
  }, mine)).toEqual({ hauls: [{ shovel: "a", dump: "tip", trucks: 4 }], dump_spots: { tip: 2 }, crushers: {}, hours: 10, ...luck }));

it("sends only the crusher limits that were typed, for crushers in use", () => {
  const crushers = { crusher: { rate: "900", hopper: " " } };
  expect(readFleet({ ...EMPTY, crushers }, mine)).toMatchObject({ crushers: { crusher: { rate_t_per_h: 900 } } });
  const toTip = { a: { dump: "tip", trucks: "1" }, b: { dump: "tip", trucks: "1" } };
  expect(readFleet({ ...EMPTY, crushers, hauls: toTip }, mine)).toMatchObject({ crushers: {} });
});

it("shows the map's own crusher limit before the normal one", () => {
  expect(normalCrusher(mine, "crusher")).toEqual({ rate: 2354, hopper: 145 });
  expect(normalCrusher({ ...mine, places: [{ ...place("crusher", "crusher"), crusher_t_per_h: 4536 }] }, "crusher").rate).toBe(4536);
});

it("falls back to another dump when the chosen one was deleted", () =>
  expect(readFleet({ ...EMPTY, hauls: { a: { dump: "gone", trucks: "4" } } }, mine)).toMatchObject({ hauls: [{ dump: "crusher" }, {}] }));

it.each([
  [{ hauls: { a: { dump: "tip", trucks: "2.5" } } }, "Trucks at A must be"],
  [{ hauls: { a: { dump: "tip", trucks: "0" }, b: { dump: "tip", trucks: "0" } } }, "at least one shovel"],
  [{ spots: { crusher: "two" } }, "Dump spots at Crusher"],
  [{ crushers: { crusher: { rate: "fast", hopper: "" } } }, "Crusher limit at Crusher"],
  [{ availability: "most" }, "Availability must be a number"],
])("explains %j", (change, message) => expect(readFleet({ ...EMPTY, ...change }, mine)).toContain(message));

it("needs a shovel and somewhere to dump", () =>
  expect(readFleet(EMPTY, { ...mine, places: [place("a", "shovel")] })).toContain("needs a shovel, and a crusher or a dump"));

it("sends a blast only when it is wanted: at the first shovel, a place or a picked spot", () => {
  const at = { ...mine, junctions: { j: { x: 5, y: 6, height: 0 } } } as MineMap;
  const read = (blast: Partial<typeof EMPTY.blast>) => readFleet({ ...EMPTY, blast: { ...EMPTY.blast, on: true, ...blast } }, at);
  expect(readFleet(EMPTY, at)).not.toHaveProperty("blast");
  expect(read({})).toMatchObject({ blast: { x: 5, y: 6, minute: 240, clear_m: 500, close_before_min: 30, reopen_after_min: 30 } });
  expect(read({ place: SPOT, spot: [70, -8], minute: "90", clear: "300" })).toMatchObject({ blast: { x: 70, y: -8, minute: 90, clear_m: 300 } });
  expect(read({ minute: "soon" })).toMatch(/blast/);
});

it("asks for trucks that pass freely only when that was chosen", () => {
  expect(readFleet(EMPTY, mine)).not.toHaveProperty("traffic");
  expect(readFleet({ ...EMPTY, traffic: false }, mine)).toMatchObject({ traffic: false });
});

describe("rockfalls", () => {
  const road = { id: "r1", name: null, from: "a", to: "b", one_way: false, surface: "B", blocked: null, points: [[0, 0, 0], [9, 0, 0]] };
  const rocky = { ...mine, roads: [road] } as MineMap;
  const ask = (rocks: Partial<typeof EMPTY.rocks>, more = {}) => readFleet({ ...EMPTY, ...more, rocks: { ...EMPTY.rocks, ...rocks } }, rocky);
  it("are off until asked for", () => {
    expect(ask({})).not.toHaveProperty("rockfalls");
    expect(ask({ random: true })).toMatchObject({ rockfalls: { number: 1, clear_min: 60, picked: [] } });
  });
  it("can be on a picked road, and are dropped when that road is gone", () => {
    const picked = [{ road: "r1", minute: "" }, { road: "gone", minute: "5" }];
    expect(ask({ picked, clear: "30" })).toMatchObject({ rockfalls: { number: 0, clear_min: 30, picked: [{ road: "r1", minute: 240 }] } });
  });
  it("explain what to correct", () => {
    expect(ask({ random: true }, { blast: { ...EMPTY.blast, on: true } })).toMatch(/not both/);
    expect(ask({ random: true, number: "1.5" })).toMatch(/whole number/);
    expect(ask({ random: true, clear: "soon" })).toMatch(/must hold numbers/);
  });
});

describe("dispatch", () => {
  const ask = (change: Partial<typeof EMPTY.dispatch>, more = {}) => readFleet({ ...EMPTY, ...more, dispatch: { ...EMPTY.dispatch, on: true, ...change } }, mine);
  it("is off until asked for", () => {
    expect(readFleet(EMPTY, mine)).not.toHaveProperty("dispatch");
    expect(ask({})).toMatchObject({ dispatch: { rule: "soonest", margin_loads: 2 } });
    expect(ask({ rule: "idle", ratio: "0.5", margin: "0" })).toMatchObject({ dispatch: { rule: "idle", ratio: 0.5, margin_loads: 0 } });
  });
  it("explains what to correct", () => {
    expect(ask({ ratio: "lots" })).toMatch(/must hold numbers/);
    expect(ask({}, { blast: { ...EMPTY.blast, on: true } })).toMatch(/not both/);
    expect(ask({}, { hauls: { a: { dump: "crusher", trucks: "0" } } })).toMatch(/two shovels/);
  });
  it("says plainly when it loses", () => {
    expect(compareWords(23299, 23614, 0, 30)).toBe("Dispatch moved 315 t (1.3%) less than the best fixed split. It moved more in 0 of 30 shifts.");
    expect(compareWords(110, 100, 9, 10)).toMatch(/10 t \(10.0%\) more/);
    expect(compareWords(35461, 35480, 12, 30)).toMatch(/about the same/);
  });
});

it("says what a truck did about a rockfall", () => {
  const deed = { truck: 0, seconds: 0, until: null, extra_seconds: 0 };
  expect(deedWords({ ...deed, what: "another way", extra_seconds: 190 })).toBe("takes another way, 3 min longer");
  expect(deedWords({ ...deed, what: "stops on road", until: 18000 })).toBe("stops on the road at a safe distance until 05:00");
});

describe("prices", () => {
  it("sends only what was typed", () => {
    expect(readFleet(EMPTY, mine)).not.toHaveProperty("prices");
    expect(readFleet({ ...EMPTY, costs: { driver_per_h: "60", tyre_price: " " } }, mine)).toMatchObject({ prices: { driver_per_h: 60 } });
    expect(readFleet({ ...EMPTY, costs: { driver_per_h: "lots" } }, mine)).toBe("Driver must be a number.");
    expect([usualPrice("driver_per_h"), usualPrice("repairs_per_h")]).toEqual(["74.58", "42 to 55"]);
  });
  it("sends measured fuel, and warns only about its own estimate", () => {
    expect(readFleet({ ...EMPTY, fuel: "60" }, mine)).toMatchObject({ fuel_l_per_h: 60 });
    expect(readFleet({ ...EMPTY, fuel: "much" }, mine)).toBe("Fuel for each truck must be a number.");
    const rate = { l_per_h: 101.4, seen_l_per_h: [45, 73] as [number, number], measured: false };
    expect(fuelWords(rate)).toMatch(/101 L an hour for each truck. Caterpillar saw 45 to 73/);
    expect([fuelWords({ ...rate, measured: true }), fuelWords({ ...rate, l_per_h: 70 })]).toEqual([null, null]);
  });
  it("says how sure the cheapest fleet is", () => {
    const option = (trucks: number[], middle: number) => ({ trucks, tonnes: 1, ratio: null, total: { low: 0, middle: 0, high: 0 }, cost_per_tonne: { low: 0, middle, high: 0 } });
    const found = { shovels: [], target_t: null, most_t: 35503, close: [19, 27] as [number, number], close_percent: 1, now: option([10, 10, 10], 3.326), best: option([12, 1, 7], 3.201), rows: [] };
    expect(cheapestWords(found)).toBe("A tonne is cheapest with 20 trucks: $3.20. Yours: 30 trucks, $3.33. But 19 to 27 trucks cost about the same (within 1%), so choose by how much you must move.");
    expect(cheapestWords({ ...found, target_t: 20000 })).toMatch(/moves 20,000 t needs 20 trucks/);
    expect(cheapestWords({ ...found, target_t: 60000, best: null })).toBe("No fleet moved 60,000 t. The most was 35,503 t.");
  });
});

describe("breakdowns", () => {
  const ask = (change: Partial<typeof EMPTY.breaks>, more = {}) => readFleet({ ...EMPTY, ...more, breaks: { ...EMPTY.breaks, on: true, ...change } }, mine);
  it("are off until asked for, and use the published hours", () => {
    expect(readFleet(EMPTY, mine)).not.toHaveProperty("breakdowns");
    expect(ask({ patience_min: "0" })).toMatchObject({ breakdowns: { truck_between_h: 83, truck_repair_h: 22.5, shovel_between_h: 43.7, shovel_repair_h: 4.7, patience_min: 0 } });
  });
  it("explain what to correct", () => {
    expect(ask({ truck_repair_h: "long" })).toMatch(/must hold numbers/);
    expect(ask({}, { blast: { ...EMPTY.blast, on: true } })).toMatch(/breakdowns or a blast, not both/);
    expect(ask({}, { rocks: { ...EMPTY.rocks, random: true } })).toMatch(/breakdowns or rockfalls, not both/);
  });
});
