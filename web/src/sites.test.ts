import { describe, expect, it } from "vitest";

import loadingData from "../../harp/data/loading.json";
import type { FleetResult, MineMap } from "./api";
import { reachTo } from "./machines3d";
import { BOOM_M, STICK_M } from "./machinemodel";
import { buildPlayback, diggingAt, hopperAt, stateAt } from "./playback";
import { clearOfRoads, dozerAt, draglineAt, dumpDozerAt, drillAt, HOLES, HOPPER_M, MILL_PAD_M, patrolAt, planSites, ROAD_TRUCKS, roadTruckAt, TUNNEL_FAR_M, wasteAt } from "./sites";
import { LENGTH_M } from "./trucksize";

// A two-way road 1,000 m east, with the shovel at its west end and a waste dump at the east end.
const points = [[0, 0, 0], [1000, 0, 0]];
const mine = {
  name: "m", junctions: { a: { x: 0, y: 0, height: 0 }, b: { x: 1000, y: 0, height: 0 } },
  places: [{ id: "s", kind: "shovel", junction: "a" }, { id: "d", kind: "dump", junction: "b" }],
  roads: [{ id: "r", name: null, from: "a", to: "b", one_way: false, surface: "B", blocked: null, points }],
} as unknown as MineMap;
const roads = [{ id: "r", forward: true }];
const there = [[0, 0, 0, 0, 0, 36], [1000, 0, 0, 1000, 100, 36]];
const back = [[1000, 0, 0, 0, 0, 36], [0, 0, 0, 1000, 100, 36]];
const show = buildPlayback({
  loading: { passes: 4, payload_t: 80, to_load_seconds: 10, load_seconds: 40, to_dump_seconds: 10, dump_seconds: 20 },
  worked_hours: 1, hauls: [{ shovel: "s", dump: "d", working: 1 }],
  routes: [{ loaded: { roads, points: there }, empty: { roads, points: back } }],
  visits: [[0, 1, 0, 0, 50], [0, 0, 150, 150, 180], [0, 1, 280, 280, 330]],
} as unknown as FleetResult, mine, {});

describe("where machines stand", () => {
  const sites = planSites(mine, show);
  it("puts the shovel behind the truck, off the road and within reach", () => {
    const [shovel] = sites.shovels;
    expect(shovel!.x).toBeLessThan(-10); // the truck will drive away east
    expect(clearOfRoads(mine, shovel!.x, shovel!.y)).toBeGreaterThan(0);
    expect(Math.hypot(shovel!.x - shovel!.truck[0], shovel!.y - shovel!.truck[1])).toBeLessThan(loadingData.loader.size.longest_reach_m);
  });
  it("keeps drills and dozers off the roads and apart", () => {
    expect([sites.drills.length, sites.dozers.length]).toEqual([1, 1]);
    for (const pad of [...sites.drills, ...sites.dozers]) expect(clearOfRoads(mine, pad.x, pad.y)).toBeGreaterThanOrEqual(pad.radius);
    const pads = sites.pads;
    pads.forEach((a, i) => pads.slice(i + 1).forEach((b) => expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThanOrEqual(a.radius + b.radius)));
  });
});

describe("the shovel", () => {
  const stop = show.stops.get("s")!;
  it("empties a bucket exactly when the truck's load grows", () => {
    for (let time = 0; time < 50; time += 0.1) {
      const [now, next] = [stateAt(show.trucks[0]!, time, show.timing).fill, stateAt(show.trucks[0]!, time + 0.1, show.timing).fill];
      if (next > now + 1e-9) expect(diggingAt(stop, time + 0.1, show.timing).swing, `at ${time}`).toBe(1);
    }
  });
  it("waits at the rock pile while no truck is being loaded", () => {
    expect(diggingAt(stop, 5, show.timing)).toMatchObject({ truck: null, swing: 0 });
    expect(diggingAt(stop, 200, show.timing)).toMatchObject({ truck: null, swing: 0 });
    expect(diggingAt(stop, 30, show.timing).truck).toBe(0);
  });
  it("never jumps", () => {
    for (let time = 0; time < 400; time += 0.05)
      expect(Math.abs(diggingAt(stop, time, show.timing).swing - diggingAt(stop, time + 0.05, show.timing).swing)).toBeLessThan(0.05);
  });
  it("puts the end of the stick where it is asked", () => {
    const { stick, elbow } = reachTo(9, 4);
    expect(Math.hypot(...elbow)).toBeCloseTo(BOOM_M);
    expect(elbow[0] + STICK_M * Math.cos(stick)).toBeCloseTo(9);
    expect(elbow[1] + STICK_M * Math.sin(stick)).toBeCloseTo(4);
    expect(reachTo(100, 0).boom).not.toBeNaN(); // too far: as far as it goes
  });
});

describe("machines for show", () => {
  it("drills every hole once before starting again", () => {
    const spots = new Set(Array.from({ length: HOLES.across * HOLES.along }, (_, n) => {
      const { across, along } = drillAt(n * 900 + 500);
      return `${across} ${along}`;
    }));
    expect(spots.size).toBe(25);
  });
  it("moves dozers and patrols without jumps", () => {
    const { loaded, empty } = show.trucks[0]!;
    const steps = (at: (time: number) => [number, number]) => {
      for (let time = 0; time < 900; time += 0.5) expect(Math.hypot(at(time)[0] - at(time + 0.5)[0], at(time)[1] - at(time + 0.5)[1])).toBeLessThan(4);
    };
    steps((time) => [dozerAt(time).along, dozerAt(time).across]);
    steps((time) => {
      const s = patrolAt(loaded, empty, time, 20)!;
      return [s.x, s.y];
    });
  });
});

describe("the crushing plant", () => {
  const withCrusher = { ...mine, places: [mine.places[0]!, { id: "c", kind: "crusher", junction: "b" }] } as MineMap;
  // Loads of 80 t land at 160 and 200 s. The crusher takes 100 s for each.
  const build = () => buildPlayback({
    loading: { passes: 4, payload_t: 80, to_load_seconds: 10, load_seconds: 40, to_dump_seconds: 10, dump_seconds: 20 },
    worked_hours: 1, hauls: [{ shovel: "s", dump: "c", working: 2 }],
    crushers: { c: { rate_t_per_h: 2880, hopper_t: 160 } },
    routes: [{ loaded: { roads, points: there }, empty: { roads, points: back } }],
    visits: [[0, 1, 0, 0, 50], [1, 1, 0, 50, 100], [0, 0, 150, 150, 180], [1, 0, 200, 200, 230], [0, 1, 280, 280, 330]],
  } as unknown as FleetResult, withCrusher, {});
  it("fills and empties the hopper as the simulation does", () => {
    const hopper = build().hoppers.get("c")!;
    expect([159, 160, 210, 260, 310, 360, 400].map((time) => Math.round(hopperAt(hopper, time)))).toEqual([0, 80, 120, 80, 40, 0, 0]);
  });
  it("keeps the plant off the roads and backs trucks up to the hopper", () => {
    const playback = build();
    const [plant] = planSites(withCrusher, playback).plants;
    for (const along of [0, 20, plant!.belt])
      expect(clearOfRoads(withCrusher, plant!.x + plant!.east * along, plant!.y + plant!.north * along)).toBeGreaterThan(0);
    const { x, y, east, north, tip } = stateAt(playback.trucks[0]!, 166, playback.timing); // tipping
    expect(tip).toBeGreaterThan(0.9);
    const tail = [x - (east * LENGTH_M) / 2, y - (north * LENGTH_M) / 2];
    expect(Math.hypot(tail[0]! - plant!.x, tail[1]! - plant!.y)).toBeLessThan(HOPPER_M / 2 + 0.1);
  });
  it("never makes a truck jump while it tips", () => {
    const playback = build();
    planSites(withCrusher, playback);
    for (let time = 140; time < 200; time += 0.1) {
      const [a, b] = [stateAt(playback.trucks[0]!, time, playback.timing), stateAt(playback.trucks[0]!, time + 0.1, playback.timing)];
      expect(Math.hypot(a.x - b.x, a.y - b.y), `at ${time}`).toBeLessThan(1.6);
      expect(Math.abs(a.fill - b.fill)).toBeLessThan(0.1);
    }
  });
  it("draws the whole plant where there is room, with a belt on Bingham and no dragline there", () => {
    expect(planSites(withCrusher, build(), { leaves: "road", dragline: true })).toMatchObject({ plants: [{ leaves: "road", mill: {}, tunnel: {} }], draglines: [{}] });
    const bingham = { ...withCrusher, ground: "bingham" };
    expect(planSites(bingham, build(), { leaves: "road", dragline: true })).toMatchObject({ plants: [{ leaves: "belt", mill: {}, tunnel: {} }], draglines: [] });
  });
  it("keeps the processing plant off the roads", () => {
    const { mill } = planSites(withCrusher, build()).plants[0]!;
    expect(clearOfRoads(withCrusher, mill!.x, mill!.y)).toBeGreaterThanOrEqual(MILL_PAD_M);
  });
  it("draws only the crusher and the tunnel where the whole plant does not fit", () => {
    // Roads all round, 130 m away.
    const ring = [[870, -130, 0], [1130, -130, 0], [1130, 130, 0], [870, 130, 0], [870, -130, 0]];
    const tight = { ...withCrusher, roads: [...withCrusher.roads, { ...withCrusher.roads[0]!, id: "ring", points: ring }] };
    const [plant] = planSites(tight, build()).plants;
    expect(plant?.mill ?? null).toBeNull();
  });
  it("tips well short of the crest, and only rolls rock down when the dozer is there", () => {
    for (let time = 0; time < 600; time += 0.5) {
      const now = dumpDozerAt(time, 42);
      expect(now.along).toBeLessThan(42 - 8);
      if (now.tumble) expect(now.along).toBeGreaterThan(0);
    }
  });
  it("leaves room between road trucks", () => {
    for (let time = 0; time < 600; time += 0.5) {
      const seen = Array.from({ length: ROAD_TRUCKS }, (_, n) => roadTruckAt(time, n, TUNNEL_FAR_M)).filter((truck) => truck !== null);
      seen.forEach((a, i) => seen.slice(i + 1).forEach((b) =>
        expect(Math.hypot(a.along - b.along, (a.across - b.across) * 2.6), `at ${time}`).toBeGreaterThan(5)));
    }
  });
  it("grows the waste pile with each load, then stops", () => {
    expect([0, 1, 6, 7].map((loads) => wasteAt(loads).heaps)).toEqual([0, 1, 6, 1]);
    expect([0, 60, 500].map((loads) => wasteAt(loads).pile)).toEqual([0, 1, 1]);
  });
  it("swings the dragline without jumps", () => {
    for (let time = 0; time < 120; time += 0.1)
      for (const part of ["swing", "out", "up"] as const) expect(Math.abs(draglineAt(time)[part] - draglineAt(time + 0.1)[part])).toBeLessThan(0.02);
  });
});
