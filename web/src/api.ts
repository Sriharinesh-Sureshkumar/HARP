// Talks to the HARP API. The types match what api/main.py sends.

export type Point = number[]; // x, y, height, then more columns

export interface Road {
  id: string;
  name: string | null;
  from: string;
  to: string;
  one_way: boolean;
  surface: string;
  blocked: string | null; // why nobody may use it
  points: Point[];
}

export interface Place {
  id: string;
  kind: "shovel" | "crusher" | "dump";
  junction: string;
  certainty?: string;
  note?: string;
}

export interface MineMap {
  name: string;
  junctions: Record<string, { x: number; y: number; height: number }>;
  roads: Road[];
  places: Place[];
}

export interface RouteResult {
  metres: number;
  seconds: number;
  fuel_litres: { low: number; middle: number; high: number };
  roads: { id: string; forward: boolean }[];
  points: Point[]; // x, y, height, metres, seconds, kmh
}

export interface Plan {
  truck: string;
  load: "loaded" | "empty";
  same_route: boolean;
  shortest: RouteResult;
  fastest: RouteResult;
  note: string;
}

export interface TripSettings {
  start: string;
  end: string;
  driving: "safe" | "ultra-safe";
  speed_limit_kmh: number | null;
  max_grade_percent: number | null;
  closed: string[];
}

/** The API answered, but could not do what was asked. */
export class Problem extends Error {}

const BASE: string = import.meta.env.VITE_API_URL ?? "";

async function ask<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(BASE + path, init);
  const body = await response.json().catch(() => null);
  if (response.ok && body) return body as T;
  if (body && Array.isArray(body.problems)) throw new Problem(body.problems.join(" "));
  throw new Error(`The server answered with an error (${response.status}).`);
}

export const getMap = (signal: AbortSignal) => ask<MineMap>("/api/map", { signal });

export const getPlan = (settings: TripSettings, signal: AbortSignal) =>
  ask<Plan>("/api/plan", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
    signal,
  });

const RETRY_MS = 3000;
const GIVE_UP_MS = 120_000;

/** A free server sleeps when unused and takes about a minute to wake, so keep trying. */
export async function getMapWhenAwake(signal: AbortSignal): Promise<MineMap> {
  const started = Date.now();
  for (;;) {
    try {
      return await getMap(signal);
    } catch (error) {
      if (signal.aborted || Date.now() - started > GIVE_UP_MS) throw error;
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      if (signal.aborted) throw error;
    }
  }
}
