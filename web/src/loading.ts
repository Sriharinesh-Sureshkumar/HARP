// What a user types about the rock and the loading. The sums and the limits are in harp/loading.py.

import data from "../../harp/data/loading.json";
import type { LoadingSettings } from "./api";

export const FILL = data.fill.percent;
export const LOADER = data.loader.name;

type Name = keyof LoadingSettings;
export type LoadingText = Partial<Record<Name, string>>;

/** Each box, with what a blank one means. */
export const ROCK: { name: Name; label: string; unit: string; normal: string }[] = [
  { name: "solid_density", label: "Solid density", unit: "t/m³", normal: String(data.rock.solid_density_t_per_m3) },
  { name: "swell_percent", label: "Swell", unit: "%", normal: String(data.rock.swell_percent) },
  { name: "fill_percent", label: "Bucket fill", unit: "%", normal: String(FILL.average) },
];
export const PASSES: typeof ROCK = [
  { name: "bucket_m3", label: "Bucket size", unit: "m³", normal: String(data.loader.bucket_m3) },
  { name: "passes", label: "Passes", unit: "buckets", normal: "as many as fit" },
];
export const TIMES: typeof ROCK = [
  { name: "to_load_seconds", label: "Get in place to load", unit: "s", normal: String(Math.round(data.seconds.to_load_position)) },
  { name: "to_dump_seconds", label: "Get in place to dump", unit: "s", normal: String(Math.round(data.seconds.to_dump_position)) },
  { name: "dump_seconds", label: "Dumping", unit: "s", normal: String(Math.round(data.seconds.dumping)) },
];
export const PASS_TIME = { name: "pass_seconds" as const, label: "Time for each pass", unit: "s", normal: String(data.seconds.per_pass) };
export const LOAD_TIME = { name: "load_seconds" as const, label: "Loading time", unit: "s", normal: "type a time" };

export const isNumber = (text: string | undefined) => !text?.trim() || Number.isFinite(Number(text));

/** What to send, without blank boxes. Undefined when a box does not hold a number. */
export function readLoading(text: LoadingText, wholeTime: boolean): LoadingSettings | undefined {
  const settings: LoadingSettings = {};
  for (const [name, typed] of Object.entries(text) as [Name, string][]) {
    if (!typed.trim() || name === (wholeTime ? "pass_seconds" : "load_seconds")) continue; // the way not chosen
    if (!isNumber(typed)) return undefined;
    settings[name] = Number(typed);
  }
  return settings;
}
