import { describe, expect, it } from "vitest";

import type { FleetResult, MineMap } from "./api";
import { buildPlayback, Clock, clockText, closedOff, countUpTo, drivenAt, headingTo, hopperAt, isClosed, laneOf, letter, lookOf, movedBy, queues, shovelBroken, stateAt } from "./playback";
import { ruleWidth } from "./width";

// A straight road 1,000 m east. Loaded trucks take 100 s and empty trucks 50 s.
const there = [[0, 0, 0, 0, 0, 36], [500, 0, 50, 500, 50, 36], [1000, 0, 100, 1000, 100, 36]];
const back = [[1000, 0, 100, 0, 0, 72], [0, 0, 0, 1000, 50, 72]];
const mine: MineMap = {
  name: "m", junctions: {}, places: [{ id: "s", kind: "shovel", junction: "a" }, { id: "d", kind: "dump", junction: "b" }],
  roads: [{ id: "r", name: null, from: "a", to: "b", one_way: true, surface: "B", blocked: null, points: [[0, 0, 0], [1000, 0, 100]] }],
};
const roads = [{ id: "r", forward: true }];
// Two trucks. 10 s in place + 40 s loading in 4 passes, then 10 s in place + 20 s dumping.
const result = {
  loading: { passes: 4, payload_t: 80, to_load_seconds: 10, load_seconds: 40, to_dump_seconds: 10, dump_seconds: 20 },
  worked_hours: 0.1, hauls: [{ shovel: "s", dump: "d", working: 2 }],
  routes: [{ loaded: { roads, points: there }, empty: { roads, points: back } }],
  visits: [[0, 1, 0, 0, 50], [1, 1, 0, 50, 100], [0, 0, 150, 150, 180], [1, 0, 200, 200, 230], [0, 1, 230, 230, 280], [1, 1, 280, 280, 330]],
} as unknown as FleetResult;
const show = buildPlayback(result, mine, {});
const at = (truck: number, time: number) => stateAt(show.trucks[truck]!, time, show.timing);

describe("where a truck is", () => {
  it("follows the simulation's own times", () => {
    expect([5, 30, 100, 155, 170, 200, 235].map((time) => at(0, time).doing)).toEqual([
      "getting in place to load", "loading", "driving loaded", "getting in place to dump", "dumping", "driving empty", "getting in place to load"]);
    expect(at(1, 20).doing).toBe("waiting to load");
  });
  it("drives along the route at the right moment", () => {
    expect(at(0, 100)).toMatchObject({ kmh: 36, fill: 1, east: 1 });
    expect(at(0, 100).x).toBeCloseTo(500);
    expect(at(0, 100).height).toBeCloseTo(50);
    expect(at(0, 205).east).toBe(-1);
    expect(at(0, 205).x).toBeCloseTo(500);
  });
  it("fills one bucket at a time, and tips while dumping", () => {
    expect([12, 21, 31, 41, 48.9].map((time) => at(0, time).fill)).toEqual([0, 0.25, 0.5, 0.75, 0.75]);
    expect(at(0, 169)).toMatchObject({ tip: 1 });
    expect(at(0, 179.9).tip).toBeLessThan(0.1);
    expect(at(0, 179.9).fill).toBe(0);
  });
  it("counts a trip only when the dumping has ended", () => {
    expect([at(0, 179).trips, at(0, 180).trips]).toEqual([0, 1]);
  });
  it("lines queued trucks up on the road they came by, then rolls them forward", () => {
    const waiting = at(1, 20);
    expect(waiting.x).toBeCloseTo(13.758); // one truck length and a gap behind the shovel, at x = 0
    expect(at(1, 54).x).toBeGreaterThan(0);
    expect(at(1, 54).x).toBeLessThan(waiting.x);
    expect(at(1, 59).x).toBeCloseTo(0);
  });
  it("never jumps, not even at the ends of a drive or a queue", () => {
    for (const truck of [0, 1])
      for (let time = 0; time < 360; time += 0.1) {
        const [a, b] = [at(truck, time), at(truck, time + 0.1)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(4); // 72 km/h is 2 m in 0.1 s
      }
  });
  it("counts the trucks waiting", () => {
    expect(queues(show, 20)).toEqual(new Map([["s", 1], ["d", 0]]));
    expect(queues(show, 60).get("s")).toBe(0);
  });
  it("copes with a shovel and a dump at the same spot", () => {
    const none = { roads: [], points: [] };
    const still = buildPlayback({ ...result, routes: [{ loaded: none, empty: none }] }, mine, {});
    expect(Number.isFinite(stateAt(still.trucks[0]!, 100, still.timing).x)).toBe(true);
  });
});

describe("lanes", () => {
  const route = { roads, points: there };
  it("keeps right on a two-way road and in the middle of a one-way road", () => {
    const twoWay = { ...mine, roads: [{ ...mine.roads[0]!, one_way: false }] };
    expect(laneOf(route, twoWay).points[1]![1]).toBeCloseTo(-ruleWidth(false) / 4); // going east, right is south
    expect(laneOf({ roads, points: back }, twoWay).points[0]![1]).toBeCloseTo(ruleWidth(false) / 4);
    expect(laneOf(route, mine).points[1]![1]).toBeCloseTo(0);
  });
  it("speeds up smoothly between points that are far apart", () => {
    // From rest to 36 km/h over 100 m takes 20 s. After 10 s it has driven 25 m, not half of the way.
    const lane = laneOf({ roads, points: [[0, 0, 0, 0, 0, 0], [100, 0, 0, 100, 20, 36]] }, mine);
    expect(drivenAt(lane, 10)).toEqual({ metres: 25, kmh: 18 });
  });
});

describe("the clock", () => {
  it("runs at the chosen speed and stops at the end", () => {
    const clock = new Clock();
    clock.setEnd(100);
    clock.playing = true;
    clock.advance(0.05);
    expect(clock.time).toBeCloseTo(3);
    clock.advance(50); // a tab that was hidden
    expect(clock.time).toBeCloseTo(9);
    clock.goTo(98);
    clock.advance(0.1);
    expect([clock.time, clock.playing]).toEqual([100, false]);
  });
  it("stays inside a shorter shift", () => {
    const clock = new Clock();
    clock.setEnd(100);
    clock.goTo(90);
    clock.setEnd(50);
    expect(clock.time).toBe(50);
  });
  it("writes the time", () => expect(clockText(7509)).toBe("02:05:09"));
});

describe("names and colours", () => {
  it("counts sorted numbers", () => expect([0, 1, 1.5, 9].map((v) => countUpTo([1, 1, 2], v))).toEqual([0, 2, 2, 3]));
  it("gives each shovel a letter", () => expect([0, 25, 26].map(letter)).toEqual(["A", "Z", "AA"]));
  it("uses the shovel's colour and number until the user picks others", () => {
    const truck = show.trucks[1]!;
    expect(lookOf(truck, {}, show.hauls, ["s"])).toEqual({ name: "A2", colour: "#f7bd16" });
    expect(lookOf(truck, { "s:2": { name: " Big Joe ", colour: "#ff0000" } }, show.hauls, ["s"])).toEqual({ name: "Big Joe", colour: "#ff0000" });
    expect(lookOf(truck, { "s:2": { name: "  " } }, show.hauls, ["s"]).name).toBe("A2");
  });
});

describe("a planned blast", () => {
  // 100 m round x = 600. Both loaded trucks wait at the shovel from 50 and 100 s until 300 s.
  const waiting = buildPlayback({
    ...result, blast: { x: 600, y: 0, minute: 4, clear_m: 100, closes_seconds: 100, opens_seconds: 340 },
    visits: [[0, 1, 0, 0, 50, 300], [1, 1, 0, 50, 100, 320], [0, 0, 400, 400, 430, 430], [1, 0, 420, 430, 460, 460]],
  } as unknown as FleetResult, mine, {});
  const spot = (truck: number, time: number) => stateAt(waiting.trucks[truck]!, time, waiting.timing);
  it("parks waiting trucks in a line, the first one ahead, and says why", () => {
    expect(spot(0, 200)).toMatchObject({ doing: "waiting for the blast", kmh: 0, fill: 1 });
    expect(spot(0, 200).x - spot(1, 200).x).toBeCloseTo(13.758);
    expect(spot(1, 200).x).toBeGreaterThan(0);
    expect(spot(0, 350).doing).toBe("driving loaded");
  });
  it("never shows a truck inside while it is closed, and never makes one jump", () => {
    for (const truck of [0, 1])
      for (let time = 50; time < 400; time += 0.1) {
        const [a, b] = [spot(truck, time), spot(truck, time + 0.1)];
        expect(closedOff(waiting.blast, a.x, a.y, time)).toBe(false);
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(4);
      }
  });
});

describe("a shift where trips differ", () => {
  // In place in 20 s, loading 60 s, driving 1.5 times slower. Then 5 s and 30 s at the dump, and two spots there.
  const varied = buildPlayback({
    ...result, crushers: { d: { rate_t_per_h: 3600, hopper_t: 200 } },
    visits: [[0, 1, 0, 0, 80, 80, 20, 150, 84], [1, 1, 0, 80, 130, 130, 90, 100, 76], [0, 0, 230, 230, 275, 275, 245, 75, 84],
      [1, 0, 230, 230, 255, 255, 235, 50, 76], [1, 1, 305, 305, 355, 355, 315, 100, 80]],
  } as unknown as FleetResult, mine, { d: 2 });
  const spot = (truck: number, time: number) => stateAt(varied.trucks[truck]!, time, varied.timing);
  it("uses each visit's own times, load and speed", () => {
    expect([19, 21, 79, 81].map((time) => spot(0, time).doing)).toEqual(["getting in place to load", "loading", "loading", "driving loaded"]);
    expect(spot(0, 155).x).toBeCloseTo(500); // half way after 75 of 150 s
    expect(spot(0, 155).kmh).toBeCloseTo(24);
    expect([spot(0, 155).tonnes, spot(1, 180).tonnes]).toEqual([84, 76]);
  });
  it("puts trucks that dump together on different spots, even when the later one leaves first", () => {
    const [a, b] = [spot(0, 246), spot(1, 246)];
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(5);
    const { leave } = varied.stops.get("d")!;
    expect(leave).toEqual([255, 275]);
  });
  it("fills the hopper with each load's own tonnes", () => {
    const hopper = varied.hoppers.get("d")!; // 1 t/s
    expect(hopperAt(hopper, 235)).toBeCloseTo(76);
    expect(hopperAt(hopper, 245)).toBeCloseTo(76 - 10 + 84);
  });
});

describe("traffic", () => {
  // The first loaded drive (100 s) is held up: planned second 50 is reached only after 90 s, and it ends after 140 s.
  const visits = [[0, 1, 0, 0, 50, 50, 10, 140, 80], [1, 1, 0, 50, 100, 100, 60, 100, 80], [0, 0, 190, 190, 220, 220, 200, 50, 80]];
  const busy = buildPlayback({ ...result, visits, late: { 0: [[0, 0], [30, 30], [50, 90], [100, 140]] } } as unknown as FleetResult, mine, {});
  const spot = (time: number) => stateAt(busy.trucks[0]!, time, busy.timing);
  it("shows a held up truck where it really is, and says so", () => {
    expect(spot(70)).toMatchObject({ doing: "driving loaded", kmh: 36 });
    expect(spot(70).x).toBeCloseTo(200);
    expect(spot(110).doing).toBe("held up by another truck");
    expect(spot(110).x).toBeCloseTo(400); // half way from planned second 30 to 50
    expect(spot(110).kmh).toBeCloseTo(12);
    expect(spot(160)).toMatchObject({ doing: "driving loaded" });
    expect(spot(160).x).toBeCloseTo(700);
  });
});

describe("rockfalls", () => {
  // The first loaded drive waits for rock from 70 to 130 s. The first empty one goes by another way, 100 m north.
  const around = { roads: [{ id: "r", forward: false }], points: [[1000, 0, 100, 0, 0, 72], [500, 100, 50, 500, 25, 72], [0, 0, 0, 1000, 50, 72]] };
  const visits = [[0, 1, 0, 0, 50, 50, 10, 160, 80], [0, 0, 210, 210, 240, 300, 220, 50, 80], [0, 1, 350, 350, 400, 400, 360, 100, 80]];
  const rocky = buildPlayback({
    ...result, visits, hauls: [{ shovel: "s", dump: "d", working: 1 }], late: { 0: [[0, 0], [20, 20], [20, 80], [100, 160]] },
    detours: [around], by_detour: { 1: 0 }, blocks: { 0: [[70, 130]], 1: [[240, 300]] },
    rockfalls: { falls: [{ road: "r", minute: 1, closes_seconds: 60, opens_seconds: 130, x: 500, y: 0, height: 50 }] },
  } as unknown as FleetResult, mine, {});
  const spot = (time: number) => stateAt(rocky.trucks[0]!, time, rocky.timing);
  it("stops before the rock and says why", () => {
    expect(spot(60).doing).toBe("driving loaded");
    expect(spot(100)).toMatchObject({ doing: "waiting for a blocked road", kmh: 0 });
    expect(spot(100).x).toBeCloseTo(200);
    expect(spot(170).x).toBeCloseTo(600);
  });
  it("waits at its stop, then drives the other way", () => {
    expect(spot(280)).toMatchObject({ doing: "waiting for a blocked road", kmh: 0 });
    expect(spot(325).y).toBeCloseTo(100);
    expect(spot(325).doing).toBe("driving empty");
  });
  it("knows when the road is closed and which way it runs", () => {
    expect(rocky.rockfalls[0]).toMatchObject({ east: 1, north: 0 });
    expect([59, 60, 129, 130].map((time) => isClosed(rocky.rockfalls[0]!, time))).toEqual([false, true, true, false]);
  });
});

describe("dispatch", () => {
  // Two shovels at the ends of the road. Truck 0 starts at s, tips at d and is sent to t, which is at x = 300.
  const mine2 = { ...mine, places: [...mine.places, { id: "t", kind: "shovel", junction: "c" }] } as MineMap;
  const toT = { roads: [{ id: "r", forward: false }], points: [[1000, 0, 100, 0, 0, 72], [300, 0, 30, 700, 35, 72]] };
  const fromT = { roads, points: [[300, 0, 30, 0, 0, 36], [1000, 0, 100, 700, 70, 36]] };
  const sent = buildPlayback({
    ...result, hauls: [{ shovel: "s", dump: "d", working: 1 }, { shovel: "t", dump: "d", working: 1 }], dispatch: { rule: "soonest" },
    routes: [result.routes[0], { loaded: fromT, empty: toT }],
    visits: [[0, 1, 0, 0, 50, 50, 10, 100, 80, 0, 0], [0, 0, 150, 150, 180, 180, 160, 35, 80, 1, 1], [0, 1, 215, 215, 265, 265, 225, 70, 80, 1, 0]],
    detours: [toT], by_detour: { 1: 0 },
  } as unknown as FleetResult, mine2, {});
  const truck = sent.trucks[0]!;
  it("drives to the shovel it was sent to, and is loaded there", () => {
    expect(stateAt(truck, 214.9, sent.timing).x).toBeCloseTo(302, 0);
    expect(stateAt(truck, 240, sent.timing)).toMatchObject({ doing: "loading" });
    expect(stateAt(truck, 240, sent.timing).x).toBeCloseTo(300);
    expect(stateAt(truck, 300, sent.timing).x).toBeCloseTo(650);
    expect(sent.stops.get("t")!.arrive).toEqual([215]);
  });
  it("says where it is going and what was moved", () => {
    expect([10, 100, 170, 190, 300].map((time) => headingTo(truck, time))).toEqual(["s", "d", "d", "t", "d"]);
    expect([179, 180].map((time) => movedBy(sent, time).get("d"))).toEqual([0, 80]);
    expect(truck.visits.map((visit) => visit.steered)).toEqual([false, true, false]);
  });
});

describe("breakdowns", () => {
  // The truck breaks down half way, from 60 to 100. Later it leaves the broken shovel s for the shovel t, 1,000 m east.
  const visits = [[0, 1, 0, 0, 50, 50, 10, 140, 80, 0, 0, 0], [0, 0, 190, 190, 220, 220, 200, 50, 80, 0, 0, 0], [0, 1, 270, 300, 300, 300, 300, 50, 0, 1, 0, 1], [0, 1, 350, 350, 400, 400, 360, 100, 80, 1, 0, 0]];
  const broken = buildPlayback({
    ...result, visits, hauls: [{ shovel: "s", dump: "d", working: 1 }, { shovel: "t", dump: "d", working: 0 }], routes: [result.routes[0], result.routes[0]],
    late: { 0: [[0, 0], [50, 50], [50, 90], [100, 140]] }, repairs: { 0: [[100, 140]] },
    detours: [{ roads, points: [[0, 0, 0, 0, 0, 36], [1000, 0, 100, 1000, 50, 36]] }], by_detour: { 2: 0 },
    breakdowns: { events: [{ truck: 0, shovel: null, seconds: 100, until: 140 }, { truck: null, shovel: "s", seconds: 230, until: 900 }] },
  } as unknown as FleetResult, { ...mine, places: [...mine.places, { id: "t", kind: "shovel", junction: "b" }] } as MineMap, {});
  const truck = broken.trucks[0]!;
  const seen = (time: number) => stateAt(truck, time, broken.timing);
  it("stop a truck at the side of the road with its load, and let it go on", () => {
    expect([99, 101, 139, 141].map((time) => seen(time).doing)).toEqual(["driving loaded", "broken down", "broken down", "driving loaded"]);
    expect(seen(120)).toMatchObject({ kmh: 0, fill: 1 });
    expect(seen(120).x).toBeCloseTo(500);
    expect(seen(120).y).toBeLessThan(-2); // it drives east, so its right side is south
    expect(seen(165).x).toBeCloseTo(750);
  });
  it("send an empty truck from a broken shovel to another one", () => {
    expect(seen(280).doing).toBe("waiting to load");
    expect(seen(325)).toMatchObject({ doing: "driving empty", fill: 0, trips: 1 });
    expect([headingTo(truck, 325), seen(360).doing]).toEqual(["t", "loading"]);
    expect([229, 230, 899, 900].map((time) => Boolean(shovelBroken(broken, "s", time)))).toEqual([false, true, true, false]);
  });
});
