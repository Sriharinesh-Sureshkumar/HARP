// The crushing plant, its belts, the tunnel, the long-distance trucks and the dragline, built from
// simple shapes. All of it is our own drawing. It shows the steps, not a real plant's layout.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { heap } from "./machinemodel";
import { HOPPER_M } from "./sites";
import { block, painted } from "./truckmodel";

const [STEEL, DARK, BLUE, CONCRETE, ROCK, YELLOW, WHITE] = ["#7b868c", "#30363a", "#4d7288", "#b9b6ac", "#8b7f70", "#e9b21c", "#eef0ee"];

export const TOWER_AT = 20; // metres along from the hopper to the crusher
const [HALF, TOP] = [4.6, 13.5];

/** Concrete walls. The side facing the trucks is low enough for a raised body to hang over. */
export const hopperModel = (width: number) => {
  const [x, z] = [width / 2, HOPPER_M / 2];
  return mergeGeometries([
    block([-x - 0.5, 0, -z - 0.5], [x + 0.5, 0.9, -z], CONCRETE),
    block([-x - 0.5, 0, -z - 0.5], [-x, 2.6, z + 0.5], CONCRETE), block([x, 0, -z - 0.5], [x + 0.5, 2.6, z + 0.5], CONCRETE),
    block([-x - 0.5, 0, z], [x + 0.5, 2.6, z + 0.5], CONCRETE), block([-x, 0, -z], [x, 0.06, z], DARK),
  ]);
};

/** A steel frame that is left open, so that the crusher can be seen working. */
export const towerModel = () => {
  const post = (x: number, z: number) => block([x - 0.3, 0, z - 0.3], [x + 0.3, TOP, z + 0.3], BLUE);
  const ring = (y: number) => [-1, 1].flatMap((s) => [
    block([-HALF, y, s * HALF - 0.2], [HALF, y + 0.4, s * HALF + 0.2], BLUE), block([s * HALF - 0.2, y, -HALF], [s * HALF + 0.2, y + 0.4, HALF], BLUE)]);
  // The bowl has a quarter cut away.
  const bowl = new THREE.LatheGeometry([[2.1, 5], [2.5, 6.4], [3.9, 10], [4, 10.6]].map(([r, y]) => new THREE.Vector2(r, y)), 24, Math.PI * 0.75, Math.PI * 1.5);
  return mergeGeometries([
    ...[-1, 1].flatMap((x) => [post(x * HALF, -HALF), post(x * HALF, HALF)]), ...ring(4.4), ...ring(10.6), ...ring(TOP - 0.4),
    painted(bowl, STEEL),
    block([-3.2, 2.6, -2.6], [3.2, 2.9, 3.2], DARK), // the deck below, where crushed rock lands
    block([HALF + 0.3, 4.8, -2], [HALF + 3.6, 7.2, 1.4], YELLOW), // motor
    block([-HALF - 3.8, 10.6, -2], [-HALF, 13.2, 2], WHITE), block([-HALF - 3.85, 11.5, -1.7], [-HALF - 0.2, 12.7, 2.05], DARK), // control room
    ...[-3.6, -0.3].map((x) => block([x - HALF - 0.1, 0, -0.2], [x - HALF + 0.2, 10.6, 0.2], BLUE)),
  ]);
};

/** The cone inside the crusher. It leans and rolls round, squeezing the rock against the bowl. */
export const mantleModel = () => mergeGeometries([
  painted(new THREE.CylinderGeometry(0.7, 1.85, 4.6, 16).translate(0, 7.6, 0), "#4b5156"),
  painted(new THREE.CylinderGeometry(0.35, 0.35, 1.6, 8).translate(0, 10.6, 0), DARK),
]);

const LUMP_GAP_M = 2.4;
export const lumpStep = (time: number) => (time * 2.5) % LUMP_GAP_M; // a belt speed of 2.5 m/s, assumed

/** A belt from 0 along +z, with rollers' sides. Rock is a separate shape that slides along. */
export const beltModel = (long: number, wide = 1.8) => ({
  frame: mergeGeometries([
    block([-wide / 2, -0.1, 0], [wide / 2, 0, long], "#232628"),
    ...[-1, 1].flatMap((s) => [block([s * wide / 2 - 0.1, -0.5, 0], [s * wide / 2 + 0.1, 0.25, long], STEEL), block([s * (wide / 2 + 0.55) - 0.35, -0.45, 0], [s * (wide / 2 + 0.55) + 0.35, -0.38, long], STEEL)]),
  ]),
  rock: mergeGeometries(Array.from({ length: Math.max(1, Math.floor(long / LUMP_GAP_M) - 1) }, (_, n) =>
    painted(new THREE.DodecahedronGeometry(0.42 + (n % 3) * 0.09).scale(1.3, 0.8, 1.5).rotateY(n).translate(((n % 2) - 0.5) * 0.3, 0.2, (n + 0.3) * LUMP_GAP_M), ROCK))),
});

export const legsModel = (long: number, from: number, to: number) => {
  const count = Math.max(1, Math.floor(long / 13));
  return mergeGeometries(Array.from({ length: count }, (_, n) => {
    const t = (n + 1) / (count + 1);
    const top = from + (to - from) * t - 0.4;
    return [-1, 1].map((s) => block([s * 1.3 - 0.14, 0, long * t - 0.14], [s * 1.3 + 0.14, top, long * t + 0.14], STEEL));
  }).flat());
};

export const STOCK_HIGH_M = 9;
export const stockModel = () => heap(13, STOCK_HIGH_M, 13, 6);

/** A concrete mouth in a hill. The mouth is at 0 and the hill lies behind it. */
export const tunnelModel = () => mergeGeometries([
  block([-6.6, 0, 0], [-5, 7.6, 2.6], CONCRETE), block([5, 0, 0], [6.6, 7.6, 2.6], CONCRETE), block([-6.6, 6.4, 0], [6.6, 8.2, 2.6], CONCRETE),
  block([-5, 0, 2.2], [5, 6.4, 2.5], "#0d0f10"),
  heap(13, 12, 11, 2).translate(0, 0, 14.6),
]);

/** Rock falls from here into road trucks. */
export const binModel = () => mergeGeometries([
  ...[-1, 1].flatMap((x) => [-2.6, 2.6].map((z) => block([x * 2.4 - 0.2, 0, z - 0.2], [x * 2.4 + 0.2, 6, z + 0.2], BLUE))),
  painted(new THREE.CylinderGeometry(3.6, 1.1, 2.6, 4, 1).rotateY(Math.PI / 4).translate(0, 6.2, 0), STEEL),
  block([-2.6, 7.5, -2.7], [2.6, 9.2, 2.7], STEEL),
]);

const tyre = (x: number, z: number) => painted(new THREE.CylinderGeometry(0.52, 0.52, 0.5, 14).rotateZ(Math.PI / 2).translate(x, 0.52, z), "#232628");
/** A road tractor with a tipping trailer: long, narrow and white, unlike a mine truck. */
export const roadTruckModel = () => ({
  body: mergeGeometries([
    block([-1.2, 0.9, 4.6], [1.2, 3.2, 6.9], WHITE), block([-1.1, 2, 6.7], [1.1, 2.9, 6.95], "#1f2b33"), block([-0.5, 0.75, -6.6], [0.5, 1.05, 6.4], DARK),
    block([-1.25, 1.1, -6.8], [1.25, 1.3, 4], "#5f7f92"), block([-1.27, 1.1, -6.8], [-1.17, 2.9, 4], "#5f7f92"), block([1.17, 1.1, -6.8], [1.27, 2.9, 4], "#5f7f92"),
    block([-1.25, 1.1, -6.8], [1.25, 2.9, -6.7], "#5f7f92"), block([-1.25, 1.1, 3.9], [1.25, 3, 4], "#5f7f92"),
    ...[-6, -4.8, -3.6, 3.2, 6].flatMap((z) => [tyre(-1, z), tyre(1, z)]),
  ]),
  load: heap(1.05, 1.1, 5, 9).translate(0, 1.6, -1.4),
});

/** Concentrate is a fine, dark powder. */
export const concentrateLoad = () => painted(heap(1.05, 1.1, 5, 9).translate(0, 1.6, -1.4), "#3b423c");

export const BOOM = { foot: 5, high: 28, long: 40 }; // metres, assumed: a small dragline
export const draglineModel = () => {
  const angle = Math.atan2(BOOM.high - 3, BOOM.long - BOOM.foot);
  const long = Math.hypot(BOOM.high - 3, BOOM.long - BOOM.foot);
  const bars = Math.floor(long / 3);
  const boom = mergeGeometries([
    ...[-1, 1].flatMap((s) => [block([s * 1.5 - 0.15, -0.8, 0], [s * 1.5 + 0.15, -0.5, long], YELLOW), block([s * 1.5 - 0.15, 0.7, 0], [s * 1.5 + 0.15, 1, long], YELLOW)]),
    ...Array.from({ length: bars }, (_, n) => [block([-1.5, -0.75, n * 3], [1.5, -0.55, n * 3 + 0.2], YELLOW), block([-1.5, -0.7, n * 3], [-1.35, 0.9, n * 3 + 0.2], YELLOW), block([1.35, -0.7, n * 3], [1.5, 0.9, n * 3 + 0.2], YELLOW)]).flat(),
  ]).rotateX(-angle).translate(0, 3, BOOM.foot);
  return {
    base: painted(new THREE.CylinderGeometry(6.5, 6.8, 1.2, 28).translate(0, 0.6, 0), DARK),
    house: mergeGeometries([
      block([-5.5, 1.4, -12], [5.5, 9, 4.5], YELLOW), block([-5.6, 2, -12.6], [5.6, 6, -12], DARK), block([3, 4, 4.5], [5.6, 7, 7], YELLOW), block([3.2, 5, 5], [5.7, 6.7, 7.1], "#1f2b33"),
      ...[-1, 1].map((s) => block([s * 2 - 0.25, 9, -1], [s * 2 + 0.25, 17, -0.4], DARK)), boom,
    ]),
    bucket: mergeGeometries([
      block([-1.8, 0, -1.8], [1.8, 0.25, 1.8], STEEL), block([-1.8, 0, -1.8], [-1.55, 2, 1.8], STEEL), block([1.55, 0, -1.8], [1.8, 2, 1.8], STEEL), block([-1.8, 0, 1.55], [1.8, 2, 1.8], STEEL),
    ]),
    load: heap(1.5, 1.6, 1.5, 4).translate(0, 0.8, 0),
    rope: painted(new THREE.CylinderGeometry(0.09, 0.09, 1, 5).rotateX(Math.PI / 2).translate(0, 0, 0.5), DARK), // from 0 to 1 along +z
  };
};
