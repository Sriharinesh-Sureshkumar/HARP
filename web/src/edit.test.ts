import { describe, expect, it } from "vitest";

import type { MineMap } from "./api";
import { shapeOf } from "./curve";
import {
  addPlace, addRoad, afterClick, aim, beginEditing, crossings, designOf, dragCorner, emptyMap, moveJunction, newRoadName, removePlace, removeRoad,
  reverseRoad, setCorners, setHeight, setWidth, slopeInto, snap, withPoint, type Draft, type SketchPoint,
} from "./edit";

const free = (x: number, y: number, radius = 0): SketchPoint => ({ x, y, height: null, on: null, radius, slope: null });
const joins = (map: MineMap, x: number, y: number, reach: number): SketchPoint => ({ ...snap(map, x, y, reach), radius: 0, slope: null });
const start = (): Draft => ({ map: emptyMap(), closed: [] });
const draw = (draft: Draft, id: string, sketch: SketchPoint[], startHeight = 0, endHeight = 0) =>
  addRoad(draft, {
    id, surface: "B", oneWay: false,
    sketch: sketch.map((p, i) => ({ ...p, height: i === 0 ? startHeight : i === sketch.length - 1 ? endHeight : p.height })),
  });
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
    const spot = joins(main().map, 50, 3, 5);
    expect(spot).toMatchObject({ x: 50, y: 0, height: 105, on: { road: "main" } });
    const draft = draw(main(), "side", [spot, free(50, 80)], spot.height!, 109);
    expect(draft.map.roads.map((r) => r.id)).toEqual(["main.1", "main.2", "side"]);
    expect(road(draft, "main.1").points).toEqual([[0, 0, 100], [50, 0, 105]]);
    expect(road(draft, "main.2").points).toEqual([[50, 0, 105], [200, 0, 120]]);
    expect(road(draft, "main.1").to).toBe(road(draft, "side").from);
    expectJoined(draft.map);
  });

  it("can start and end on the same road", () => {
    const [a, b] = [joins(main().map, 50, 0, 5), joins(main().map, 150, 0, 5)];
    const draft = draw(main(), "loop", [a, free(100, 60), b], a.height!, b.height!);
    expect(draft.map.roads).toHaveLength(4);
    expect(Object.keys(draft.map.junctions)).toHaveLength(4);
    expectJoined(draft.map);
  });

  it("joins an existing junction without cutting anything", () => {
    const end = joins(main().map, 196, 3, 6);
    expect(end.on).toHaveProperty("junction");
    expect(draw(main(), "on", [end, free(300, 0)], end.height!, 125).map.roads).toHaveLength(2);
  });

  it("keeps both halves closed when a closed road is cut", () => {
    const closed = { ...main(), closed: ["main"] };
    expect(draw(closed, "side", [joins(closed.map, 50, 0, 5), free(50, 80)], 105, 109).closed).toEqual(["main.1", "main.2"]);
  });

  it("never reuses a road name", () => {
    let draft = draw(main(), "main.1", [free(0, 500), free(90, 500)]);
    draft = draw(draft, "side", [joins(draft.map, 50, 0, 5), free(50, 80)], 105, 109);
    expect(new Set(draft.map.roads.map((r) => r.id)).size).toBe(4);
    expect(newRoadName(draw(start(), "new 1", [free(0, 0), free(9, 0)]).map)).toBe("new 2");
  });

  it("leaves the old map alone, so undo works", () => {
    const before = main();
    const copy = structuredClone(before);
    const id = Object.keys(before.map.junctions)[0]!;
    draw(before, "side", [joins(before.map, 50, 0, 5), free(50, 80)], 105, 109);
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
  const { map } = main();
  expect(crossings(map, [free(50, -50), free(50, 50)])).toEqual(["main"]);
  expect(crossings(map, [joins(map, 50, 0, 5), free(50, 50)])).toEqual([]);
  expect(crossings(map, [free(300, -50), free(300, 50)])).toEqual([]);
});

describe("drawing to exact numbers", () => {
  const from = afterClick(beginEditing("road"), free(10, 20), 5);
  it("places a typed length and direction exactly, however far out the view is", () => {
    const { spot, reach } = aim({ ...from, lengthText: "120", directionText: "90" }, emptyMap(), 0, 0, 500);
    expect(spot).toMatchObject({ x: 130, y: 20 });
    expect(afterClick(from, spot, reach).sketch).toHaveLength(2);
  });
  it("lets the mouse choose the direction for a typed length", () => {
    const { spot } = aim({ ...from, lengthText: "50" }, emptyMap(), 10, 300, 5);
    expect(spot).toMatchObject({ x: 10, y: 70 });
  });
  it("lets the mouse choose the length for a typed direction", () => {
    const { spot } = aim({ ...from, directionText: "0" }, emptyMap(), 45, 80, 5);
    expect(spot).toMatchObject({ x: 10, y: 80 });
  });
  it("forgets the typed piece after using it, but keeps the radius and slope", () => {
    const next = afterClick({ ...from, lengthText: "50", slopeText: "8", radiusText: "30" }, free(60, 20), 1);
    expect(next).toMatchObject({ lengthText: "", slopeText: "8", radiusText: "30" });
    expect(withPoint(next, free(60, 90)).map((p) => [p.radius, p.slope])).toEqual([[0, null], [30, 8], [0, 8]]);
  });
});

it("keeps a road's width when it is cut, reshaped or turned round", () => {
  let draft = setWidth(main(), "main", 30);
  draft = draw(draft, "side", [joins(draft.map, 50, 0, 5), free(50, 80)]);
  const parts = draft.map.roads.filter((r) => r.id.startsWith("main"));
  expect(parts.map((r) => r.width)).toEqual([30, 30]);
  expect(road(draft, "side").width).toBeNull();
  const { id } = parts[0]!;
  expect(road(reverseRoad(setCorners(draft, id, designOf(parts[0]!)), id), id).width).toBe(30);
  expect(road(setWidth(draft, id, null), id).width).toBeNull();
});

describe("reshaping a finished road", () => {
  // 100 m east, a 90 degree corner, 100 m north. Height 0 to 10.
  const bent = () => draw(start(), "bent", [free(0, 0), free(100, 0, 20), free(100, 100)], 0, 10);

  it("moves a corner and keeps the ends", () => {
    const corners = designOf(road(bent(), "bent")).map((c, i) => (i === 1 ? { ...c, x: 140 } : c));
    const moved = setCorners(bent(), "bent", corners);
    expect(Math.max(...road(moved, "bent").points.map((p) => p[0]!))).toBeGreaterThan(110);
    expectJoined(moved.map);
  });

  it("turns a typed slope into a height", () => {
    const corners = designOf(road(bent(), "bent")).map((c, i) => (i === 1 ? { ...c, height: null, slope: 8 } : c));
    // The corner is the middle of the curve: 100 - 20 + half of 20 x pi / 2 = 95.71 m from the start.
    const height = designOf(road(setCorners(bent(), "bent", corners), "bent"))[1]!.height!;
    expect(height).toBeCloseTo(95.708 * 0.08, 3);
    expect(slopeInto(corners, 1)).toBeCloseTo(8);
  });

  it("bends the hidden points of a surveyed road along with a dragged one", () => {
    const corners = [0, 10, 20, 30, 40, 50].map((x) => ({ x, y: 0, radius: 0, height: x }));
    // Handles at 0, 20 and 50. The one at 20 is moved 12 m up.
    const moved = dragCorner(corners, 2, 20, 12, 0, 5);
    expect(moved.map((c) => [c.x, c.y])).toEqual([[0, 0], [10, 6], [20, 12], [30, 8], [40, 4], [50, 0]]);
  });

  it("moves a junction with all its roads", () => {
    const joint = road(bent(), "bent").to;
    const two = draw(bent(), "on", [joins(bent().map, 100, 100, 1), free(300, 100)], 10, 10);
    const moved = moveJunction(two, joint, 120, 130);
    expect(moved.map.junctions[joint]).toEqual({ x: 120, y: 130, height: 10 });
    expect(road(moved, "on").points[0]).toEqual([120, 130, 10]);
    expectJoined(moved.map);
  });

  it("keeps the curve when it is cut partway, in either half", () => {
    const { x, y } = shapeOf(designOf(road(bent(), "bent"))).line[2]!; // a point on the curve
    const spot = joins(bent().map, x, y, 1);
    const cut = draw(bent(), "side", [spot, free(200, -80)], spot.height!, 5);
    const lengths = ["bent.1", "bent.2"].map((id) => shapeOf(designOf(road(cut, id))).metres);
    expect(lengths[0]! + lengths[1]!).toBeCloseTo(shapeOf(designOf(road(bent(), "bent"))).metres, 1);
    for (const id of ["bent.1", "bent.2"]) {
      const design = designOf(road(cut, id));
      expect(Math.abs(shapeOf(design).bends[1]!.radius - 20)).toBeLessThan(0.5); // the cut is rounded to 1 cm
      expectJoined(setCorners(cut, id, design).map);
    }
  });

  it("raises a designed road the same way whether by its points or its corners", () => {
    const raised = setHeight(bent(), road(bent(), "bent").to, 30);
    const rebuilt = setCorners(raised, "bent", designOf(road(raised, "bent")));
    road(raised, "bent").points.forEach((p, i) => expect(p[2]).toBeCloseTo(road(rebuilt, "bent").points[i]![2]!, 1));
  });

  it("does not store corners for a surveyed road until it gets a curve", () => {
    const draft = main();
    draft.map.roads[0]!.design = null;
    draft.map.roads[0]!.points = [[0, 0, 100], [100, 50, 110], [200, 0, 120]];
    const corners = designOf(road(draft, "main"));
    expect(road(setCorners(draft, "main", corners), "main").design).toBeNull();
    corners[1] = { ...corners[1]!, radius: 40 };
    expect(road(setCorners(draft, "main", corners), "main").design).toHaveLength(3);
  });
});

it("stays joined up through 300 random changes", () => {
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  let draft = start();
  for (let i = 0; i < 300; i++) {
    const spots = [0, 1, 2].map(() => ({ ...joins(draft.map, random(1000), random(1000), 30), radius: random(80) }));
    const roads = draft.map.roads;
    const pick = random(10);
    if (pick < 6 || roads.length < 3) {
      if (Math.hypot(spots[0]!.x - spots[2]!.x, spots[0]!.y - spots[2]!.y) < 1) continue;
      draft = draw(draft, newRoadName(draft.map), spots, spots[0]!.height ?? random(100), spots[2]!.height ?? random(100));
    } else if (pick < 7) {
      const { id } = roads[random(roads.length)]!;
      const corners = [...designOf(road(draft, id))];
      corners.splice(1, 0, { x: random(1000), y: random(1000), radius: random(80), height: null });
      draft = setCorners(draft, id, corners);
    } else if (pick < 8) draft = removeRoad(draft, roads[random(roads.length)]!.id);
    else {
      const ids = Object.keys(draft.map.junctions);
      draft = setHeight(draft, ids[random(ids.length)]!, random(100));
      draft = moveJunction(draft, ids[random(ids.length)]!, random(1000), random(1000));
    }
    expectJoined(draft.map);
    expect(new Set(draft.map.roads.map((r) => r.id)).size).toBe(draft.map.roads.length);
  }
  expect(draft.map.roads.length).toBeGreaterThan(50);
});
