// A simple haul truck built from boxes, at the sizes on the Cat 777 specification sheet. Shapes
// between those sizes are our own drawing. The nose points along +z, y is up and the middle is at 0.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import truckData from "../../harp/data/cat_777.json";

const size = truckData.size;
export const LENGTH_M = size.length_m;
const TAIL = -LENGTH_M / 2;
const NOSE = LENGTH_M / 2;
const REAR_AXLE = TAIL + size.rear_axle_to_tail_m;
const FRONT_AXLE = REAR_AXLE + size.wheelbase_m;
const WHEEL = size.tire_diameter_m / 2;
const RIM = size.loading_height_m; // top of the body's sides
const HALF_BODY = size.body_width_m / 2;

/** Where the body turns when it tips. Assumed: close behind the rear axle, at the height of the frame. */
export const HINGE = new THREE.Vector3(0, 2, REAR_AXLE - 1);
const BODY_FRONT = TAIL + size.body_length_m;
/** How far the body turns, so that its front reaches the sheet's raised height. */
export const TIP_ANGLE = (() => {
  const [ahead, above] = [BODY_FRONT - HINGE.z, size.canopy_height_m - HINGE.y];
  return Math.asin((size.raised_height_m - HINGE.y) / Math.hypot(ahead, above)) - Math.atan2(above, ahead);
})();

type Part = THREE.BufferGeometry;

export function painted(shape: Part, colour: string): Part {
  const flat = shape.index ? shape.toNonIndexed() : shape;
  const { r, g, b } = new THREE.Color(colour);
  const count = flat.getAttribute("position").count;
  flat.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
  flat.deleteAttribute("uv");
  return flat;
}

/** A box between two corners. */
export function block([x0, y0, z0]: number[], [x1, y1, z1]: number[], colour: string): Part {
  const box = new THREE.BoxGeometry(x1! - x0!, y1! - y0!, z1! - z0!);
  box.translate((x0! + x1!) / 2, (y0! + y1!) / 2, (z0! + z1!) / 2);
  return painted(box, colour);
}

/** A sheet of steel across the truck, from one height and length to another. */
export function sheet([z0, y0]: number[], [z1, y1]: number[], halfWidth: number, thick: number, colour: string): Part {
  const [dz, dy] = [z1! - z0!, y1! - y0!];
  const box = new THREE.BoxGeometry(halfWidth * 2, thick, Math.hypot(dz, dy));
  box.rotateX(-Math.atan2(dy, dz));
  box.translate(0, (y0! + y1!) / 2, (z0! + z1!) / 2);
  return painted(box, colour);
}

export function wheel(x: number, z: number, wide: number): Part[] {
  const turn = (shape: Part) => shape.rotateZ(Math.PI / 2).translate(x, WHEEL, z);
  return [
    painted(turn(new THREE.CylinderGeometry(WHEEL, WHEEL, wide, 18)), "#2b2b2b"),
    painted(turn(new THREE.CylinderGeometry(WHEEL * 0.5, WHEEL * 0.5, wide + 0.06, 10)), "#8d8d86"),
  ];
}

const PAINT = "#ffffff"; // takes each truck's own colour
const DARK = "#3a3f42";

/** Frame, cab and wheels. */
export function chassis(): Part {
  const rearWide = size.overall_tire_width_m - size.rear_tire_track_m;
  const deck = 3.1;
  return mergeGeometries([
    block([-0.9, size.ground_clearance_m, TAIL + 1.4], [0.9, 1.9, NOSE - 0.6], DARK),
    block([-HALF_BODY * 0.55, 1.2, FRONT_AXLE - 0.2], [HALF_BODY * 0.55, deck, NOSE - 0.15], PAINT),
    block([-HALF_BODY * 0.42, 1.4, NOSE - 0.15], [HALF_BODY * 0.42, deck - 0.3, NOSE], DARK), // the grille
    block([-HALF_BODY, deck, FRONT_AXLE - 0.3], [HALF_BODY, deck + 0.15, NOSE - 0.1], PAINT),
    block([0.5, deck + 0.15, FRONT_AXLE + 0.1], [2.5, size.cab_top_m, FRONT_AXLE + 2], PAINT),
    block([0.65, deck + 0.75, FRONT_AXLE + 0.2], [2.55, size.cab_top_m - 0.2, FRONT_AXLE + 2.05], "#1f2b33"), // windows
    ...wheel(size.front_tire_track_m / 2, FRONT_AXLE, 0.75),
    ...wheel(-size.front_tire_track_m / 2, FRONT_AXLE, 0.75),
    ...wheel(size.rear_tire_track_m / 2, REAR_AXLE, rearWide),
    ...wheel(-size.rear_tire_track_m / 2, REAR_AXLE, rearWide),
  ]);
}

// The floor is ours to choose: just over the rear tyres.
const FLOOR_BACK = [TAIL, 3];
const FLOOR_FRONT = [TAIL + size.body_length_m * 0.7, 2.6];
const WALL_TOP = [TAIL + size.body_length_m * 0.78, size.canopy_height_m - 0.1];

/** The body, measured from its hinge so that it can turn. */
export function bodyShape(): Part {
  const side = new THREE.Shape([
    new THREE.Vector2(FLOOR_BACK[0], FLOOR_BACK[1]), new THREE.Vector2(FLOOR_FRONT[0], FLOOR_FRONT[1]),
    new THREE.Vector2(WALL_TOP[0], RIM), new THREE.Vector2(TAIL + 0.5, RIM - 0.3),
  ]);
  const wall = (x: number) => {
    const shape = new THREE.ExtrudeGeometry(side, { depth: 0.18, bevelEnabled: false });
    shape.rotateY(-Math.PI / 2); // the drawing's length now runs along the truck
    shape.translate(x + 0.09, 0, 0);
    return painted(shape, PAINT);
  };
  return mergeGeometries([
    wall(-HALF_BODY + 0.09), wall(HALF_BODY - 0.09),
    sheet(FLOOR_BACK, FLOOR_FRONT, HALF_BODY, 0.2, "#d8d8d8"),
    sheet(FLOOR_FRONT, WALL_TOP, HALF_BODY, 0.2, PAINT),
    sheet([WALL_TOP[0]! - 0.05, WALL_TOP[1]!], [BODY_FRONT, size.canopy_height_m], HALF_BODY, 0.2, PAINT),
  ]).translate(0, -HINGE.y, -HINGE.z);
}

/** The middle of the load, ahead of the middle of the truck. */
export const LOAD_AT = (FLOOR_BACK[0]! + FLOOR_FRONT[0]!) / 2 + 0.3;

/** Where the bottom of the rock is, from the hinge. */
export const ROCK_BASE = new THREE.Vector3(0, 2.85 - HINGE.y, LOAD_AT - HINGE.z);

/** A heap of rock with its bottom at 0. Its height is changed as buckets are added. */
export function rockShape(): Part {
  const heap = new THREE.SphereGeometry(1, 9, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  const at = heap.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const rough = 1 + 0.12 * Math.sin(at.getX(i) * 9 + at.getZ(i) * 13); // the same bumps for every truck
    at.setXYZ(i, at.getX(i) * (HALF_BODY - 0.25), at.getY(i) * 2.5 * rough, at.getZ(i) * size.body_length_m * 0.33);
  }
  const shape = painted(heap, "#8b7f70");
  shape.computeVertexNormals();
  return shape;
}
