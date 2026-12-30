// The processing plant that turns crushed ore into concentrate, built from simple shapes. The steps and
// their order are those of a copper plant: grinding, flotation, then taking the water out. The sizes
// and the layout are our own drawing. +z runs from the stockpile to the finished product.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { heap } from "./machinemodel";
import { block, painted } from "./truckmodel";

const [STEEL, DARK, BLUE, CONCRETE, YELLOW, WHITE, TANK, SHEET, PIPE] = ["#7b868c", "#30363a", "#4d7288", "#b9b6ac", "#e9b21c", "#eef0ee", "#90a4ac", "#c9d3d4", "#5f8f74"];

/** Where each step stands, in metres across and along, from the middle of the plant. */
export const AT = {
  sag: { x: 0, z: -29, radius: 5.2, long: 6.5, high: 6.6 },
  balls: [{ x: -13, z: -14 }, { x: 13, z: -14 }], ball: { radius: 3.3, long: 11, high: 4.6 },
  cyclones: { x: 0, z: -15, high: 10.5 },
  cells: { rows: [1, 10.5], columns: [-22, -13.2, -4.4, 4.4, 13.2, 22], radius: 3.7, high: [6.4, 5.2] },
  thickener: { x: -20, z: 27, radius: 11.5, high: 3 },
  filter: { x: 15, z: 28 },
};
export const FEED = { to: -36.2, high: 8 }; // where the belt drops rock into the first mill

const tube = (from: [number, number, number], to: [number, number, number], radius = 0.35, colour = PIPE) => {
  const [a, b] = [new THREE.Vector3(...from), new THREE.Vector3(...to)];
  const long = a.distanceTo(b);
  const shape = new THREE.CylinderGeometry(radius, radius, long, 8);
  shape.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  return painted(shape.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2), colour);
};
const pipe = (...spots: [number, number, number][]) => spots.slice(1).map((to, i) => tube(spots[i]!, to));

/** A drum lying along z, with rows of bolts so that its turning can be seen. */
const drum = (radius: number, long: number, colour: string) => mergeGeometries([
  painted(new THREE.CylinderGeometry(radius, radius, long, 32).rotateX(Math.PI / 2), colour),
  ...[-1, 1].flatMap((s) => [
    painted(new THREE.CylinderGeometry(s > 0 ? radius * 0.34 : radius, s > 0 ? radius : radius * 0.34, radius * 0.38, 32).rotateX(Math.PI / 2).translate(0, 0, s * (long / 2 + radius * 0.19)), "#5e6a70"),
    painted(new THREE.CylinderGeometry(radius * 0.3, radius * 0.3, 1.6, 16).rotateX(Math.PI / 2).translate(0, 0, s * (long / 2 + radius * 0.38 + 0.7)), STEEL),
  ]),
  painted(new THREE.CylinderGeometry(radius * 1.12, radius * 1.12, 0.7, 40).rotateX(Math.PI / 2).translate(0, 0, -long / 2 + 0.5), YELLOW), // the ring gear
  ...Array.from({ length: 14 }, (_, n) => block([-0.14, radius - 0.02, -long / 2 + 1.2], [0.14, radius + 0.16, long / 2 - 0.3], DARK).rotateZ((n * Math.PI) / 7)),
]);
export const sagModel = () => drum(AT.sag.radius, AT.sag.long, "#6f8894");
export const ballModel = () => drum(AT.ball.radius, AT.ball.long, "#7f959f");

const stool = (x: number, z: number, long: number, radius: number, high: number) => [-1, 1].map((s) => {
  const end = z + s * (long / 2 + radius * 0.38 + 0.7);
  return block([x - radius * 0.5, 0, end - 0.8], [x + radius * 0.5, high - radius * 0.24, end + 0.8], CONCRETE);
});

const tank = (x: number, z: number, radius: number, high: number, colour = TANK) => [
  painted(new THREE.CylinderGeometry(radius, radius, high, 28, 1, true).translate(x, high / 2, z), colour),
  painted(new THREE.TorusGeometry(radius, 0.14, 6, 28).rotateX(Math.PI / 2).translate(x, high, z), STEEL),
];

/** Everything that stands still. */
export const plantModel = () => {
  const { sag, balls, ball, cyclones, cells, thickener, filter } = AT;
  const parts: THREE.BufferGeometry[] = [];
  // Grinding hall: an open steel frame with a travelling crane, so that the mills can be seen.
  const [wide, back, front, tall] = [21, -39, -5.5, 17];
  for (const z of [back, -28, -17, front])
    for (const s of [-1, 1]) parts.push(block([s * wide - 0.35, 0, z - 0.35], [s * wide + 0.35, tall, z + 0.35], BLUE));
  for (const s of [-1, 1]) parts.push(block([s * wide - 0.3, tall - 0.6, back], [s * wide + 0.3, tall, front], BLUE), block([s * wide - 0.2, 7, back], [s * wide + 0.2, 7.4, front], BLUE));
  for (const z of [back, front]) parts.push(block([-wide, tall - 0.6, z - 0.3], [wide, tall, z + 0.3], BLUE));
  parts.push(block([-wide - 0.6, tall, -26.4], [wide + 0.6, tall + 1.1, -25], YELLOW), block([3, tall - 0.9, -27], [6, tall + 1.5, -24.4], DARK), tube([4.5, tall - 4, -25.7], [4.5, tall, -25.7], 0.08, DARK));
  parts.push(block([-wide - 0.4, tall + 0.1, back], [-6, tall + 0.4, back + 7], SHEET)); // a strip of roof
  // Mills on their stools, each with a motor.
  parts.push(...stool(sag.x, sag.z, sag.long, sag.radius, sag.high), block([6.4, 0, -33.5], [10.5, 3.4, -30.5], BLUE), block([7, 3.4, -33.2], [10, 4.2, -30.8], DARK));
  for (const { x, z } of balls) parts.push(...stool(x, z, ball.long, ball.radius, ball.high), block([x + 3.9 * Math.sign(x), 0, z - 6.4], [x + 6.6 * Math.sign(x), 2.6, z - 3.6], BLUE));
  // Cyclones: a ring of cones on a tower. Coarse rock drops back to the ball mills.
  const { x: cx, z: cz, high } = cyclones;
  for (const [x, z] of [[-3.4, -3.4], [3.4, -3.4], [-3.4, 3.4], [3.4, 3.4]] as const) parts.push(block([cx + x - 0.2, 0, cz + z - 0.2], [cx + x + 0.2, high, cz + z + 0.2], BLUE));
  parts.push(block([cx - 3.8, high - 3.2, cz - 3.8], [cx + 3.8, high - 3, cz + 3.8], STEEL), painted(new THREE.CylinderGeometry(1.1, 1.1, 1.6, 16).translate(cx, high + 1.6, cz), YELLOW));
  for (let n = 0; n < 8; n++) {
    const [x, z] = [cx + 2.7 * Math.cos((n * Math.PI) / 4), cz + 2.7 * Math.sin((n * Math.PI) / 4)];
    parts.push(painted(new THREE.CylinderGeometry(0.62, 0.16, 2.8, 12).translate(x, high - 1.2, z), "#a8412f"), painted(new THREE.CylinderGeometry(0.62, 0.62, 0.9, 12).translate(x, high + 0.6, z), "#a8412f"),
      tube([cx, high + 1.9, cz], [x, high + 0.9, z], 0.15));
  }
  parts.push(...pipe([0, 3, -24], [0, 3, -19.6], [0, high + 2, -19.6], [0, high + 2, cz]));
  for (const { x } of balls) parts.push(...pipe([Math.sign(x) * 3, high - 3.4, cz], [x, high - 3.4, cz - 6], [x, ball.high, cz - 6.6]), ...pipe([x, 2, -6], [0, 2, -7], [0, high - 3, cz + 3]));
  // Flotation: two rows of round tanks, with walkways and a motor on each.
  cells.rows.forEach((z, row) => {
    const top = cells.high[row]!;
    for (const x of cells.columns) {
      parts.push(...tank(x, z, cells.radius, top), block([x - 0.45, top + 0.5, z - 0.45], [x + 0.45, top + 2, z + 0.45], BLUE), block([x - cells.radius, top + 0.3, z - 0.2], [x + cells.radius, top + 0.5, z + 0.2], STEEL));
    }
    const edge = z - cells.radius - 0.9;
    parts.push(block([-26.5, top - 0.1, edge - 0.6], [26.5, top + 0.1, edge + 0.6], STEEL), block([-26.5, top + 1.1, edge - 0.62], [26.5, top + 1.2, edge - 0.54], YELLOW));
    for (let x = -26; x <= 26; x += 6.5) parts.push(block([x - 0.1, 0, edge - 0.1], [x + 0.1, top + 1.1, edge + 0.1], BLUE));
  });
  parts.push(...pipe([0, high + 2, cz], [0, high + 2, -8.5], [-22, 8.6, -5], [-22, 7, 0]));
  parts.push(...pipe([25.6, 4, 1], [28, 2, 5.5], [25.6, 3, 10.5]), ...pipe([-25.6, 2.5, 10.5], [-28.5, 2.5, 16], [-20, 4.6, 27])); // froth goes to the thickener
  parts.push(...pipe([25.6, 1, 10.5], [33, 1, 12], [44, 1, 12])); // what is left over leaves as tailings
  // Thickener: a wide, shallow tank where the solids sink.
  parts.push(...tank(thickener.x, thickener.z, thickener.radius, thickener.high, "#a7b5b8"), block([thickener.x - thickener.radius - 1, thickener.high + 1, thickener.z - 0.7], [thickener.x + 0.8, thickener.high + 1.25, thickener.z + 0.7], STEEL),
    block([thickener.x - 0.9, thickener.high + 1.2, thickener.z - 0.9], [thickener.x + 0.9, thickener.high + 2.8, thickener.z + 0.9], BLUE));
  parts.push(...pipe([thickener.x + 8, 0.6, thickener.z], [filter.x - 9, 0.6, filter.z], [filter.x - 9, 6, filter.z - 3], [filter.x - 6, 6, filter.z - 3]));
  // Filters squeeze the water out, and the concentrate drops into the shed below. The shed's front is open.
  const [x, z] = [filter.x, filter.z];
  parts.push(block([x - 8.5, 0, z - 8], [x - 8, 11, z + 6], SHEET), block([x + 8, 0, z - 8], [x + 8.5, 11, z + 6], SHEET), block([x - 8.5, 0, z - 8.5], [x + 8.5, 11, z - 8], SHEET),
    block([x - 9, 11, z - 9], [x + 9, 11.5, z - 1], "#5d7f90"), block([x - 8, 5.4, z - 8], [x + 8, 5.8, z - 1], STEEL));
  for (let n = 0; n < 12; n++) parts.push(block([x - 6 + n, 5.8, z - 6.5], [x - 5.4 + n, 8.6, z - 3], n % 2 ? WHITE : BLUE)); // plates of the filter press
  parts.push(block([x - 7, 7, z - 5], [x + 7, 7.4, z - 4.5], YELLOW), heap(6, 3.8, 4.2, 6).translate(x, 0, z + 0.5));
  const dark = parts.at(-1)!.getAttribute("color");
  for (let i = 0; i < dark.count; i++) dark.setXYZ(i, 0.1, 0.12, 0.1);
  // Control room, water tanks and lights.
  parts.push(block([-33, 0, -14], [-26, 6.4, -4], WHITE), block([-33.05, 3.8, -13.5], [-25.95, 5.4, -4.5], DARK), block([-33.4, 6.4, -14.4], [-25.6, 6.8, -3.6], "#5d7f90"));
  for (const [tx, tz] of [[29, -26], [29, -17]] as const) parts.push(...tank(tx, tz, 3.6, 8, "#d5dcdc"), painted(new THREE.ConeGeometry(3.7, 1, 28).translate(tx, 8.5, tz), SHEET));
  for (const [lx, lz] of [[-34, 8], [34, 2], [0, 19], [30, 18]] as const) parts.push(block([lx - 0.12, 0, lz - 0.12], [lx + 0.12, 11, lz + 0.12], STEEL), block([lx - 0.9, 11, lz - 0.3], [lx + 0.9, 11.3, lz + 0.3], "#fdf6d8"));
  return mergeGeometries(parts);
};

/** Bubbles that carry the metal to the top of a flotation tank. */
export const frothModel = () => mergeGeometries([
  painted(new THREE.CylinderGeometry(AT.cells.radius - 0.1, AT.cells.radius - 0.1, 0.3, 24), "#8e9a8f"),
  ...Array.from({ length: 26 }, (_, n) => painted(new THREE.SphereGeometry(0.35 + (n % 3) * 0.14, 6, 4)
    .translate((0.5 + ((n * 7) % 10) * 0.28) * Math.cos(n * 2.4), 0.12, (0.5 + ((n * 7) % 10) * 0.28) * Math.sin(n * 2.4)), n % 2 ? "#b3bcae" : "#79867c")),
]);

/** The arms that sweep the thickener's floor, and its water. */
export const rakeModel = () => mergeGeometries([0, 1, 2, 3].map((n) => block([0, -0.2, -0.25], [AT.thickener.radius - 0.8, 0.12, 0.25], n % 2 ? STEEL : YELLOW).rotateY((n * Math.PI) / 2)));
export const waterModel = () => painted(new THREE.CylinderGeometry(AT.thickener.radius - 0.1, AT.thickener.radius - 0.1, 0.2, 32), "#6d97a3");
