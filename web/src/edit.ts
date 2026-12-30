// The rules for changing a map. Nothing here touches the screen, so it can all be tested.
// Every change returns a new map and leaves the old one alone, which makes undo simple.

import type { Corner, MineMap, Place, Point, Road } from "./api";
import { bearing, cutDesign, heightsOf, pointsOf, shapeOf } from "./curve";
import { readNumber } from "./format";

export const JOIN_M = 0.5; // the same as in harp/network.py: closer than this is the same point

/** A map, and the roads the user has closed on it. */
export interface Draft {
  map: MineMap;
  closed: string[];
}

/** Where the user clicked. "on" is what was there, and then the height is already known. */
export interface Spot {
  x: number;
  y: number;
  height: number | null;
  on: { junction: string } | { road: string } | null;
}

export type Tool = "select" | "road" | "place";

/** A clicked point of a road being drawn. */
export type SketchPoint = Spot & Corner;

/** What the user is in the middle of doing. The texts are what is typed in the boxes. */
export interface Editing {
  tool: Tool;
  sketch: SketchPoint[]; // the road being drawn
  sketchDone: boolean; // drawn, and waiting for its heights
  radiusText: string; // for the curves being drawn
  slopeText: string; // for the pieces being drawn. Blank: heights come later
  lengthText: string; // these two hold the next piece to an exact length or direction
  directionText: string;
  picked: Spot["on"];
  corner: number | null; // which corner of the picked road
  placeSpot: Spot | null;
  missed: boolean; // the last click needed a road and there was none
}

export interface NewRoad {
  id: string;
  sketch: SketchPoint[];
  surface: string;
  oneWay: boolean;
  width?: number | null;
}

export const NORMAL_RADIUS_M = 50; // assumed: a starting value to change, not a design standard
const MOST_RADIUS_M = 5000;
export const MOST_SLOPE = 50; // percent, only to catch typing mistakes

export const beginEditing = (tool: Tool, radiusText = String(NORMAL_RADIUS_M)): Editing => ({
  tool, sketch: [], sketchDone: false, radiusText, slopeText: "", lengthText: "", directionText: "",
  picked: null, corner: null, placeSpot: null, missed: false,
});

export const readRadius = (text: string) => readNumber(text, 0, MOST_RADIUS_M);
export const readSlope = (text: string) => readNumber(text, -MOST_SLOPE, MOST_SLOPE);
export const readLength = (text: string) => readNumber(text, 1, 20_000);
export const readDirection = (text: string) => readNumber(text, 0, 360);

export const emptyMap = (): MineMap => ({ name: "My mine", junctions: {}, roads: [], places: [] });

/** The map to save. Bingham's points also carry their survey height, which edited points do not have. */
export const plainMap = (map: MineMap): MineMap => ({
  ...map,
  point_columns: ["x", "y", "height"],
  roads: map.roads.map((road) => ({ ...road, points: road.points.map((p) => p.slice(0, 3)) })),
});

const round = (value: number) => Math.round(value * 100) / 100; // to the centimetre
const flat = (a: Point, b: Point) => Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);

function closestPoint(x: number, y: number, a: Point, b: Point): Point {
  const dx = b[0]! - a[0]!;
  const dy = b[1]! - a[1]!;
  const size = dx * dx + dy * dy;
  const t = size === 0 ? 0 : Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / size));
  return [a[0]! + dx * t, a[1]! + dy * t, a[2]! + (b[2]! - a[2]!) * t];
}

/** The closest spot on an open road, and which two points of the road it lies between. */
function closestOnRoads(map: MineMap, x: number, y: number, reach: number) {
  let best: { road: Road; after: number; point: Point; gap: number } | null = null;
  for (const road of map.roads) {
    if (road.blocked) continue; // the same rule as harp/network.py
    for (let i = 1; i < road.points.length; i++) {
      const point = closestPoint(x, y, road.points[i - 1]!, road.points[i]!);
      const gap = flat([x, y], point);
      if (gap <= reach && (!best || gap < best.gap)) best = { road, after: i, point, gap };
    }
  }
  return best;
}

function closestJunction(map: MineMap, x: number, y: number, reach: number): string | null {
  let best: string | null = null;
  for (const [id, j] of Object.entries(map.junctions)) {
    const gap = Math.hypot(j.x - x, j.y - y);
    if (gap <= reach) {
      best = id;
      reach = gap;
    }
  }
  return best;
}

/** Pulls a click onto a junction or road within reach. Junctions win, so roads join at them. */
export function snap(map: MineMap, x: number, y: number, reach: number): Spot {
  const junction = closestJunction(map, x, y, reach);
  if (junction !== null) {
    const j = map.junctions[junction]!;
    return { x: j.x, y: j.y, height: j.height, on: { junction } };
  }
  const near = closestOnRoads(map, x, y, reach);
  if (near) {
    const [px, py, height] = near.point.map(round) as [number, number, number];
    return { x: px, y: py, height, on: { road: near.road.id } };
  }
  return { x: round(x), y: round(y), height: null, on: null };
}

/** Where the next click would land. Typed lengths and directions win over the mouse. */
export function aim(editing: Editing, map: MineMap, x: number, y: number, reach: number): { spot: Spot; reach: number } {
  const last = editing.tool === "road" && !editing.sketchDone ? editing.sketch.at(-1) : undefined;
  const length = readLength(editing.lengthText) ?? null;
  const direction = readDirection(editing.directionText) ?? null;
  if (!last || (length === null && direction === null)) return { spot: snap(map, x, y, reach), reach };
  const [dx, dy] = [x - last.x, y - last.y];
  const angle = ((direction ?? bearing(dx, dy)) * Math.PI) / 180;
  const [east, north] = [Math.sin(angle), Math.cos(angle)];
  const size = length ?? Math.max(0, dx * east + dy * north);
  return { spot: snap(map, last.x + east * size, last.y + north * size, JOIN_M), reach: JOIN_M };
}

/** The sketch with one more point. The point before it becomes a corner and gets the curve. */
export function withPoint(editing: Editing, spot: Spot): SketchPoint[] {
  const radius = readRadius(editing.radiusText) ?? NORMAL_RADIUS_M;
  const slope = spot.on || !editing.sketch.length ? null : (readSlope(editing.slopeText) ?? null);
  const before = editing.sketch.map((p, i, all) => (i > 0 && i === all.length - 1 ? { ...p, radius } : p));
  return [...before, { ...spot, radius: 0, slope }];
}

/** What a click does. "reach" is how many metres away still counts as the same spot. */
export function afterClick(editing: Editing, spot: Spot, reach: number): Editing {
  if (editing.tool === "select") return { ...editing, picked: spot.on, corner: null };
  if (editing.tool === "place") return spot.on ? { ...editing, placeSpot: spot, missed: false } : { ...editing, missed: true };
  if (editing.sketchDone) return editing;
  const { sketch } = editing;
  const last = sketch.at(-1);
  if (last && Math.hypot(spot.x - last.x, spot.y - last.y) <= Math.max(reach, JOIN_M))
    return sketch.length > 1 ? { ...editing, sketchDone: true } : editing; // clicking the last point again finishes
  return {
    ...editing, sketch: withPoint(editing, spot), sketchDone: sketch.length > 0 && spot.on !== null,
    lengthText: "", directionText: "",
  };
}

function unused(base: string, taken: (id: string) => boolean): string {
  let number = 1;
  while (taken(`${base}${number}`)) number++;
  return `${base}${number}`;
}

const hasRoad = (map: MineMap, id: string) => map.roads.some((road) => road.id === id);
export const newRoadName = (map: MineMap) => unused("new ", (id) => hasRoad(map, id));

/** The junction at a spot. Makes one if needed, cutting a road in two when the spot is on it. */
function junctionAt(draft: Draft, x: number, y: number, height: number): { draft: Draft; junction: string } {
  const { map, closed } = draft;
  const there = closestJunction(map, x, y, JOIN_M);
  if (there !== null) return { draft, junction: there };

  const junction = unused("new junction ", (id) => id in map.junctions);
  const near = closestOnRoads(map, x, y, JOIN_M);
  if (!near) return { draft: { closed, map: { ...map, junctions: { ...map.junctions, [junction]: { x, y, height } } } }, junction };

  const { road, after } = near;
  const cut: Point = [x, y, round(near.point[2]!)];
  const first = unused(`${road.id}.`, (id) => hasRoad(map, id));
  const second = unused(`${road.id}.`, (id) => id === first || hasRoad(map, id));
  const apart = (p: Point) => flat(p, cut) > 1e-6;
  const [designA, designB] = road.design ? cutDesign(road.design, x, y, cut[2]!) : [null, null];
  const parts: Road[] = [
    { ...road, id: first, to: junction, design: designA, points: [...road.points.slice(0, after).filter(apart), cut] },
    { ...road, id: second, from: junction, design: designB, points: [cut, ...road.points.slice(after).filter(apart)] },
  ];
  return {
    junction,
    draft: {
      map: {
        ...map,
        junctions: { ...map.junctions, [junction]: { x, y, height: cut[2]! } },
        roads: map.roads.flatMap((other) => (other === road ? parts : [other])),
      },
      closed: closed.flatMap((id) => (id === road.id ? [first, second] : [id])), // both halves stay closed
    },
  };
}

/** Points with an even slope from one height to the other, measured along the ground. */
function evenSlope(line: Point[], startHeight: number, endHeight: number): Point[] {
  const along = [0];
  for (let i = 1; i < line.length; i++) along.push(along[i - 1]! + flat(line[i - 1]!, line[i]!));
  const total = along.at(-1)!;
  return line.map((p, i) => [p[0]!, p[1]!, total ? startHeight + ((endHeight - startHeight) * along[i]!) / total : startHeight]);
}

/** Works out the points of a design. Typed slopes are turned into heights here, and kept as heights. */
function build(corners: Corner[]): { design: Corner[]; points: Point[] } {
  const heights = heightsOf(corners, shapeOf(corners));
  if (!heights) throw new Error("A road needs a height at both ends.");
  const design = corners.map(({ x, y, radius, height, slope }, i) => ({
    x, y, radius, height: height === null && slope == null ? null : heights[i]!,
  }));
  return { design, points: pointsOf(design, heights) };
}

export function addRoad(draft: Draft, road: NewRoad): Draft {
  const { design } = build(road.sketch);
  const [first, last] = [design[0]!, design.at(-1)!];
  const from = junctionAt(draft, first.x, first.y, first.height!);
  const to = junctionAt(from.draft, last.x, last.y, last.height!);
  const { map, closed } = to.draft;
  const made: Road = {
    id: road.id, name: null, from: from.junction, to: to.junction, one_way: road.oneWay, surface: road.surface, blocked: null, width: road.width ?? null,
    ...build([{ ...map.junctions[from.junction]!, radius: 0 }, ...design.slice(1, -1), { ...map.junctions[to.junction]!, radius: 0 }]),
  };
  return { closed, map: { ...map, roads: [...map.roads, made] } };
}

/** The corners of any road. A road that was not drawn here has a sharp corner at every point. */
export const designOf = (road: Road): Corner[] =>
  road.design ?? road.points.map((p) => ({ x: p[0]!, y: p[1]!, radius: 0, height: p[2]! }));

function reshape(road: Road, corners: Corner[]): Road {
  const { design, points } = build(corners);
  // A surveyed road that is still only points does not need its corners stored as well.
  const plain = !road.design && design.every((c) => c.radius === 0 && c.height !== null);
  return { ...road, points, design: plain ? null : design };
}

/**
 * Moves a corner. "before" and "after" are the nearest corners that stay still. Those between
 * them, too close together to show on the map, move part of the way so the road bends smoothly.
 */
export function dragCorner(corners: Corner[], index: number, x: number, y: number, before: number, after: number): Corner[] {
  const [dx, dy] = [x - corners[index]!.x, y - corners[index]!.y];
  return corners.map((c, i) => {
    if (i <= before || i >= after) return c;
    const share = i <= index ? (i - before) / (index - before) : (after - i) / (after - index);
    return { ...c, x: round(c.x + dx * share), y: round(c.y + dy * share) };
  });
}

/** Gives a road new corners. Its ends stay on their junctions. */
export const setCorners = (draft: Draft, id: string, corners: Corner[]) =>
  changeRoads(draft, (road) => (road.id === id ? reshape(road, corners) : road));

/** Moves a junction and the ends of its roads. */
export function moveJunction(draft: Draft, junction: string, x: number, y: number): Draft {
  const moved = { x: round(x), y: round(y), height: draft.map.junctions[junction]!.height };
  const { map, closed } = changeRoads(draft, (road) => {
    if (road.from !== junction && road.to !== junction) return road;
    const corners = [...designOf(road)];
    if (road.from === junction) corners[0] = { ...moved, radius: 0 };
    if (road.to === junction) corners[corners.length - 1] = { ...moved, radius: 0 };
    return reshape(road, corners);
  });
  return { closed, map: { ...map, junctions: { ...map.junctions, [junction]: moved } } };
}

/** The slope into a corner, in percent, from the last corner whose height or slope was set. */
export function slopeInto(corners: Corner[], index: number): number | null {
  const shape = shapeOf(corners);
  const heights = heightsOf(corners, shape);
  let before = index - 1;
  while (before > 0 && corners[before]!.height === null && corners[before]!.slope == null) before--;
  const metres = shape.corners[index]! - shape.corners[before]!;
  return heights && metres > 0 ? ((heights[index]! - heights[before]!) / metres) * 100 : null;
}

/** Drops junctions that no road or place uses. */
function tidy(map: MineMap): MineMap {
  const used = new Set([...map.roads.flatMap((r) => [r.from, r.to]), ...map.places.map((p) => p.junction)]);
  return { ...map, junctions: Object.fromEntries(Object.entries(map.junctions).filter(([id]) => used.has(id))) };
}

export const removeRoad = ({ map, closed }: Draft, id: string): Draft => ({
  map: tidy({ ...map, roads: map.roads.filter((road) => road.id !== id) }),
  closed: closed.filter((other) => other !== id),
});

const changeRoads = ({ map, closed }: Draft, change: (road: Road) => Road): Draft => ({
  closed,
  map: { ...map, roads: map.roads.map(change) },
});

export const setSurface = (draft: Draft, id: string, surface: string) =>
  changeRoads(draft, (road) => (road.id === id ? { ...road, surface } : road));

export const setWidth = (draft: Draft, id: string, width: number | null) =>
  changeRoads(draft, (road) => (road.id === id ? { ...road, width } : road));

export const setOneWay = (draft: Draft, id: string, one_way: boolean) =>
  changeRoads(draft, (road) => (road.id === id ? { ...road, one_way } : road));

export const reverseRoad = (draft: Draft, id: string) =>
  changeRoads(draft, (road) =>
    road.id === id ? { ...road, from: road.to, to: road.from, points: [...road.points].reverse(), design: road.design ? [...road.design].reverse() : null } : road,
  );

/** Moves a junction up or down. Each road there takes up the change evenly along its length,
 *  so an even slope stays even and a surveyed road keeps its small hills. */
export function setHeight(draft: Draft, junction: string, height: number): Draft {
  const { map, closed } = draft;
  const roads = map.roads.map((road) => {
    if (road.from !== junction && road.to !== junction) return road;
    const startChange = road.from === junction ? height - road.points[0]![2]! : 0;
    const endChange = road.to === junction ? height - road.points.at(-1)![2]! : 0;
    const changes = evenSlope(road.points, startChange, endChange);
    const points = road.points.map((p, i) => [p[0]!, p[1]!, p[2]! + changes[i]![2]!]);
    if (!road.design) return { ...road, points };
    const { corners, metres } = shapeOf(road.design);
    const design = road.design.map((c, i) => ({
      ...c, height: c.height === null ? null : c.height + startChange + ((endChange - startChange) * corners[i]!) / metres,
    }));
    return { ...road, points, design };
  });
  return { closed, map: { ...map, roads, junctions: { ...map.junctions, [junction]: { ...map.junctions[junction]!, height } } } };
}

export function addPlace(draft: Draft, spot: Spot, id: string, kind: Place["kind"]): Draft {
  const { draft: next, junction } = junctionAt(draft, spot.x, spot.y, spot.height!);
  return { ...next, map: { ...next.map, places: [...next.map.places, { id, kind, junction }] } };
}

export const removePlace = ({ map, closed }: Draft, id: string): Draft => ({
  closed,
  map: tidy({ ...map, places: map.places.filter((place) => place.id !== id) }),
});

/** Open roads that a drawn line crosses without joining. HARP treats these as bridges. */
export function crossings(map: MineMap, corners: Corner[]): string[] {
  const line: Point[] = shapeOf(corners).line.map((p) => [p.x, p.y]);
  const ends = [line[0], line.at(-1)];
  const side = (a: Point, b: Point, p: Point) => (b[0]! - a[0]!) * (p[1]! - a[1]!) - (b[1]! - a[1]!) * (p[0]! - a[0]!);
  const found = new Set<string>();
  for (const road of map.roads) {
    if (road.blocked) continue;
    for (let i = 1; i < line.length; i++)
      for (let k = 1; k < road.points.length; k++) {
        const [a, b, c, d] = [line[i - 1]!, line[i]!, road.points[k - 1]!, road.points[k]!];
        const [sa, sb] = [side(c, d, a), side(c, d, b)];
        if (sa >= 0 === sb >= 0 || side(a, b, c) >= 0 === side(a, b, d) >= 0) continue;
        const t = sa / (sa - sb);
        const at: Point = [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t];
        if (ends.every((end) => flat(end!, at) > JOIN_M)) found.add(road.id);
      }
  }
  return [...found];
}
