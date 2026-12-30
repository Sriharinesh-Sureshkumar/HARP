import { heightsOf, shapeOf, steepestOf } from "./curve";
import type { Place, Point, Road, RouteResult } from "./api";

/** "shovel_south_low" becomes "Shovel south low". */
export function placeName(id: string): string {
  const words = id.replaceAll("_", " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** The server writes place ids in quotes. Show them the way the page does. */
export function readableNames(message: string, ids: string[]): string {
  return ids.reduce((text, id) => text.replaceAll(`'${id}'`, placeName(id)), message);
}

/** A first trip to show: a shovel to a dump or crusher, or else any two different places. */
export function firstTrip(places: Place[]): { start: string; end: string } {
  const start = places.find((p) => p.kind === "shovel") ?? places[0];
  const others = places.filter((p) => p !== start);
  const end = others.find((p) => p.kind === "dump") ?? others.find((p) => p.kind === "crusher") ?? others[0];
  return { start: start?.id ?? "", end: end?.id ?? "" };
}

export function distance(metres: number): string {
  return metres < 1000 ? `${Math.round(metres)} m` : `${(metres / 1000).toFixed(2)} km`;
}

export function duration(seconds: number): string {
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (hours) return `${hours} h ${minutes} min`;
  return minutes ? `${minutes} min ${total % 60} s` : `${total} s`;
}

/** One plain sentence. Small differences are said to be small. */
export function compareRoutes(shortest: RouteResult, fastest: RouteResult, same: boolean): string {
  if (same) return "The shortest route is also the fastest.";
  const saved = shortest.seconds - fastest.seconds;
  const extra = fastest.metres - shortest.metres;
  const percent = (saved / shortest.seconds) * 100;
  return `The fastest route saves ${duration(saved)} (${percent.toFixed(1)}%) but is ${distance(extra)} longer.`;
}

export function roadFacts(road: Pick<Road, "points" | "design">): { metres: number; steepest: number } {
  let metres = 0;
  let steepest = 0;
  for (let i = 1; i < road.points.length; i++) {
    const [ax, ay, ah] = road.points[i - 1] as [number, number, number];
    const [bx, by, bh] = road.points[i] as [number, number, number];
    const flat = Math.hypot(bx - ax, by - ay);
    metres += Math.hypot(flat, bh - ah);
    if (flat > 0) steepest = Math.max(steepest, (Math.abs(bh - ah) / flat) * 100);
  }
  if (road.design) {
    // Points are rounded, which can turn a designed 12% into 12.1%. The design itself is exact.
    const shape = shapeOf(road.design);
    const heights = heightsOf(road.design, shape);
    if (heights) steepest = steepestOf(shape, heights);
  }
  return { metres, steepest };
}

/** A height in metres, or null when the text is not one. The range covers any mine on Earth. */
export function readHeight(text: string): number | null {
  const value = Number(text);
  return text.trim() && value >= -1000 && value <= 9000 ? value : null;
}

/** A number in a range. Blank is null, and undefined means the text cannot be used. */
export function readNumber(text: string, least: number, most: number): number | null | undefined {
  if (!text.trim()) return null;
  const value = Number(text);
  return value >= least && value <= most ? value : undefined;
}

/** Dark at the bottom of the pit, pale at the top. */
export const HEIGHT_COLOURS = ["#2f3e46", "#46606b", "#62808b", "#829da6", "#a3b7bd"];

export function heightRange(roads: Road[]): [number, number] {
  let low = Infinity;
  let high = -Infinity;
  for (const road of roads)
    for (const point of road.points) {
      low = Math.min(low, point[2]!);
      high = Math.max(high, point[2]!);
    }
  return [low, high];
}

export function heightColour(points: Point[], [low, high]: [number, number]): string {
  const mean = points.reduce((sum, p) => sum + p[2]!, 0) / points.length;
  const share = high > low ? (mean - low) / (high - low) : 0;
  return HEIGHT_COLOURS[Math.min(HEIGHT_COLOURS.length - 1, Math.floor(share * HEIGHT_COLOURS.length))]!;
}

/** A blank box means "use the normal limit". Undefined means the text cannot be used. */
export function readLimit(text: string, most: number): number | null | undefined {
  if (!text.trim()) return null;
  const value = Number(text);
  return Number.isFinite(value) && value > 0 && value <= most ? value : undefined;
}
