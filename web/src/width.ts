// How wide roads are. The same rule as harp/width.py, read from the same files.

import truckData from "../../harp/data/cat_777.json";
import rule from "../../harp/data/road_width.json";
import type { Road } from "./api";
import { readNumber } from "./format";

export const TRUCK_WIDTH_M = truckData.size.operating_width_m;
export const [LEAST_WIDTH_M, MOST_WIDTH_M] = [3, 100]; // the same limits as harp/loader.py

/** The driving surface the rule asks for, in metres: one lane for one way, two for both ways. */
export const ruleWidth = (oneWay: boolean): number => (rule.per_lane * (oneWay ? 1 : 2) + rule.extra) * TRUCK_WIDTH_M;

export const widthOf = (road: Pick<Road, "width" | "one_way">): number => road.width ?? ruleWidth(road.one_way);

export const isNarrow = (width: number | null, oneWay: boolean) => width !== null && width < ruleWidth(oneWay) - 0.05;

export const readWidth = (text: string) => readNumber(text, LEAST_WIDTH_M, MOST_WIDTH_M);

/** The earth bank that keeps a truck on the road. */
export const BERM = {
  height: truckData.size.tire_diameter_m * rule.berm.height_per_tire_diameter,
  sideRun: rule.berm.side_run_per_rise,
  crest: rule.berm.crest_m,
};
