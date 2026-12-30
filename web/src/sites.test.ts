import { describe, expect, it } from "vitest";

import loadingData from "../../harp/data/loading.json";
import type { FleetResult, MineMap } from "./api";
import { reachTo } from "./machines3d";
import { BOOM_M, STICK_M } from "./machinemodel";
import { buildPlayback, diggingAt, stateAt } from "./playback";
import { clearOfRoads, dozerAt, drillAt, HOLES, patrolAt, planSites } from "./sites";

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
