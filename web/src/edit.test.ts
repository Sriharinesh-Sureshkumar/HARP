import { describe, expect, it } from "vitest";

import type { MineMap } from "./api";
import {
  addPlace, addRoad, afterClick, beginEditing, crossings, emptyMap, newRoadName, removePlace, removeRoad, reverseRoad,
  setHeight, sketchFacts, snap, type Draft, type Spot,
} from "./edit";

const free = (x: number, y: number): Spot => ({ x, y, height: null, on: null });
const start = (): Draft => ({ map: emptyMap(), closed: [] });
const draw = (draft: Draft, id: string, sketch: Spot[], startHeight = 0, endHeight = 0) =>
  addRoad(draft, { id, sketch, startHeight, endHeight, surface: "B", oneWay: false });
const road = (draft: Draft, id: string) => draft.map.roads.find((r) => r.id === id)!;

// A 200 m road along x, climbing from 100 m to 120 m.
const main = () => draw(start(), "main", [free(0, 0), free(200, 0)], 100, 120);

/** The rules harp/loader.py checks: every road end sits exactly on its junction, at its height. */
function expectJoined(map: MineMap) {
  for (const r of map.roads)
    for (const [id, p] of [[r.from, r.points[0]!], [r.to, r.points.at(-1)!]] as const) {
      const j = map.junctions[id]!;
      expect(Math.hypot(j.x - p[0]!, j.y - p[1]!)).toBeLessThan(0.5);
      expect(Math.abs(j.height - p[2]!)).toBeLessThan(0.02);
    }
}

describe("drawing a road", () => {
  it("gives bends heights on an even slope", () => {
    // 30 m, then 40 m, then 30 m: 10 m of climb over 100 m.
    const draft = draw(start(), "r", [free(0, 0), free(30, 0), free(30, 40), free(60, 40)], 50, 60);
    expect(road(draft, "r").points.map((p) => p[2])).toEqual([50, 53, 57, 60]);
    expectJoined(draft.map);
  });

  it("cuts a road in two where a new one joins, at the right height", () => {
    const spot = snap(main().map, 50, 3, 5);
    expect(spot).toEqual({ x: 50, y: 0, height: 105, on: { road: "main" } });
    const draft = draw(main(), "side", [spot, free(50, 80)], spot.height!, 109);
    expect(draft.map.roads.map((r) => r.id)).toEqual(["main.1", "main.2", "side"]);
    expect(road(draft, "main.1").points).toEqual([[0, 0, 100], [50, 0, 105]]);
    expect(road(draft, "main.2").points).toEqual([[50, 0, 105], [200, 0, 120]]);
    expect(road(draft, "main.1").to).toBe(road(draft, "side").from);
    expectJoined(draft.map);
  });

  it("can start and end on the same road", () => {
    const [a, b] = [snap(main().map, 50, 0, 5), snap(main().map, 150, 0, 5)];
    const draft = draw(main(), "loop", [a, free(100, 60), b], a.height!, b.height!);
    expect(draft.map.roads).toHaveLength(4);
    expect(Object.keys(draft.map.junctions)).toHaveLength(4);
    expectJoined(draft.map);
  });

  it("joins an existing junction without cutting anything", () => {
    const end = snap(main().map, 196, 3, 6);
    expect(end.on).toHaveProperty("junction");
    expect(draw(main(), "on", [end, free(300, 0)], end.height!, 125).map.roads).toHaveLength(2);
  });

  it("keeps both halves closed when a closed road is cut", () => {
    const closed = { ...main(), closed: ["main"] };
    expect(draw(closed, "side", [snap(closed.map, 50, 0, 5), free(50, 80)], 105, 109).closed).toEqual(["main.1", "main.2"]);
  });

  it("never reuses a road name", () => {
    let draft = draw(main(), "main.1", [free(0, 500), free(90, 500)]);
    draft = draw(draft, "side", [snap(draft.map, 50, 0, 5), free(50, 80)], 105, 109);
    expect(new Set(draft.map.roads.map((r) => r.id)).size).toBe(4);
    expect(newRoadName(draw(start(), "new 1", [free(0, 0), free(9, 0)]).map)).toBe("new 2");
  });

  it("leaves the old map alone, so undo works", () => {
    const before = main();
    const copy = structuredClone(before);
    const id = Object.keys(before.map.junctions)[0]!;
    draw(before, "side", [snap(before.map, 50, 0, 5), free(50, 80)], 105, 109);
    setHeight(before, id, 90);
    removeRoad(before, "main");
    reverseRoad(before, "main");
    expect(before).toEqual(copy);
  });
});

describe("clicking", () => {
  const road1 = beginEditing("road");
  it("ends at a road, but does not end where it starts", () => {
    const joined = snap(main().map, 50, 0, 5);
    const first = afterClick(road1, joined, 5);
    expect(first.sketchDone).toBe(false);
    expect(afterClick(afterClick(first, free(50, 80), 5), snap(main().map, 150, 0, 5), 5).sketchDone).toBe(true);
  });
  it("ends when the last point is clicked again, but one point is not a road", () => {
    const one = afterClick(road1, free(0, 0), 5);
    expect(afterClick(one, free(1, 1), 5)).toEqual(one);
    const two = afterClick(one, free(100, 0), 5);
    const done = afterClick(two, free(101, 0), 5);
    expect(done.sketch).toHaveLength(2);
    expect(done.sketchDone).toBe(true);
  });
  it("only puts places on roads", () => {
    expect(afterClick(beginEditing("place"), free(0, 0), 5)).toMatchObject({ placeSpot: null, missed: true });
  });
  it("does not join blocked roads", () => {
    const map = main().map;
    map.roads[0]!.blocked = "mountain track";
    expect(snap(map, 100, 0, 5).on).toBeNull();
  });
});

describe("changing", () => {
  it("spreads a height change along the road and keeps its hills", () => {
    const draft = main();
    draft.map.roads[0]!.points = [[0, 0, 100], [100, 0, 118], [200, 0, 120]];
    const raised = setHeight(draft, road(draft, "main").to, 130);
    expect(road(raised, "main").points.map((p) => p[2])).toEqual([100, 123, 130]);
    expectJoined(raised.map);
  });

  it("puts a place on a road, and takes it off again", () => {
    const placed = addPlace(main(), snap(main().map, 60, 1, 5), "Shovel 1", "shovel");
    expect(placed.map.places[0]).toMatchObject({ id: "Shovel 1", kind: "shovel", junction: road(placed, "main.1").to });
    const removed = removePlace(placed, "Shovel 1");
    expect(removed.map.places).toEqual([]);
    expectJoined(removed.map);
  });

  it("removes unused junctions with a road, but keeps those with a place", () => {
    const end = snap(main().map, 200, 0, 1);
    const draft = { ...addPlace(main(), end, "Dump", "dump"), closed: ["main"] };
    const removed = removeRoad(draft, "main");
    expect(Object.keys(removed.map.junctions)).toHaveLength(1);
    expect(removed.closed).toEqual([]);
  });

  it("reverses a road", () => {
    const draft = reverseRoad(main(), "main");
    expect(road(draft, "main").points[0]).toEqual([200, 0, 120]);
    expectJoined(draft.map);
  });
});

it("warns about crossing a road without joining, but not about joining it", () => {
  expect(crossings(main().map, [free(50, -50), free(50, 50)])).toEqual(["main"]);
  expect(crossings(main().map, [snap(main().map, 50, 0, 5), free(50, 50)])).toEqual([]);
  expect(crossings(main().map, [free(300, -50), free(300, 50)])).toEqual([]);
});

it("works out length and slope", () => {
  expect(sketchFacts([free(0, 0), free(30, 40), free(80, 40)], 10, 18)).toEqual({ metres: 100, slope: 8 });
  expect(sketchFacts([free(0, 0), free(30, 40)], null, 18).slope).toBeNull();
});

it("stays joined up through 300 random changes", () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  let draft = start();
  for (let i = 0; i < 300; i++) {
    const spots = [0, 1, 2].map(() => snap(draft.map, random(1000), random(1000), 30));
    const roads = draft.map.roads;
    const pick = random(10);
    if (pick < 6 || roads.length < 3) {
      if (Math.hypot(spots[0]!.x - spots[2]!.x, spots[0]!.y - spots[2]!.y) < 1) continue;
      draft = draw(draft, newRoadName(draft.map), spots, spots[0]!.height ?? random(100), spots[2]!.height ?? random(100));
    } else if (pick < 8) draft = removeRoad(draft, roads[random(roads.length)]!.id);
    else {
      const ids = Object.keys(draft.map.junctions);
      draft = setHeight(draft, ids[random(ids.length)]!, random(100));
    }
    expectJoined(draft.map);
    expect(new Set(draft.map.roads.map((r) => r.id)).size).toBe(draft.map.roads.length);
  }
  expect(draft.map.roads.length).toBeGreaterThan(50);
});
