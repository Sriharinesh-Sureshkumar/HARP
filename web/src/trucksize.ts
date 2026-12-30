// Truck sizes that the flat map needs too. Kept apart from truckmodel.ts, which would bring the whole
// 3D library to people who only open the flat map.

import truckData from "../../harp/data/cat_777.json";

const size = truckData.size;
export const LENGTH_M = size.length_m;
/** How much of the body's length its floor takes. Assumed. */
export const FLOOR_SHARE = 0.7;
/** The middle of the load, ahead of the middle of the truck. */
export const LOAD_AT = -LENGTH_M / 2 + (size.body_length_m * FLOOR_SHARE) / 2 + 0.3;
