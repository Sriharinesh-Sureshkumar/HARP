// Simple machines built from boxes. The shovel's boom, stick and bucket width are from its
// specification sheet. Every other shape here is our own drawing. All noses point along +z.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import loadingData from "../../harp/data/loading.json";
import truckData from "../../harp/data/cat_777.json";
import { block, painted, sheet } from "./truckmodel";

type Part = THREE.BufferGeometry;
const size = loadingData.loader.size;
export const [BOOM_M, STICK_M] = [size.boom_m, size.stick_m];
/** Where the boom turns, from the middle of the shovel. */
export const BOOM_FOOT = new THREE.Vector3(0, 2.7, 1.4);

const [YELLOW, DARK, GLASS, STEEL, ROCK] = ["#e9b21c", "#30363a", "#1f2b33", "#6d747a", "#8b7f70"];

/** A track on each side: long loops of steel plates. */
function tracks(long: number, high: number, apart: number, wide: number): Part[] {
  return [-1, 1].flatMap((side) => {
    const x = (side * apart) / 2;
    const flat = long / 2 - high / 2;
    const end = (z: number) => painted(new THREE.CylinderGeometry(high / 2, high / 2, wide, 12).rotateZ(Math.PI / 2).translate(x, high / 2, z), DARK);
    return [block([x - wide / 2, 0, -flat], [x + wide / 2, high, flat], DARK), end(-flat), end(flat)];
  });
}

/** A beam that starts at 0 and points along +z. It is thickest at "bend" of its length. */
function beam(long: number, wide: number, ends: number, thick: number, bend: number): Part {
  const side = new THREE.Shape([[0, -ends / 2], [long, -ends / 2], [long, ends / 2], [long * bend, thick], [0, ends / 2]].map(([z, y]) => new THREE.Vector2(z, y)));
  return painted(new THREE.ExtrudeGeometry(side, { depth: wide, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(wide / 2, 0, 0), YELLOW);
}

export const shovelModel = () => ({
  base: mergeGeometries([...tracks(7, 1.7, 4.8, 0.95), block([-1.9, 0.7, -1.9], [1.9, 1.9, 1.9], DARK)]),
  house: mergeGeometries([
    block([-2.9, 1.95, -4.6], [2.9, 4.9, 1.2], YELLOW),
    block([-2.9, 2.3, -5.5], [2.9, 4.4, -4.6], DARK), // the weight at the back
    block([-2.9, 1.95, 1.2], [-1.1, 3.9, 3], YELLOW),
    block([-2.85, 3.9, 1.1], [-1.15, 6.1, 2.95], YELLOW),
    block([-2.75, 4.7, 1.3], [-1.1, 5.9, 3.02], GLASS), // eyes at about 5.5 m
    block([0.6, 4.9, -3.6], [1.1, 5.9, -3.1], DARK),
  ]),
  boom: beam(BOOM_M, 1.1, 1, 1.5, 0.45),
  stick: beam(STICK_M, 0.8, 0.8, 0.8, 0.2),
  bucket: bucket(size.bucket_width_m, 2.6, 1.9),
  load: heap(size.bucket_width_m / 2 - 0.25, 0.9, 1.05, 3).translate(0, -0.7, -1.3),
});

/** Hangs behind and below the end of the stick, open at the top. */
function bucket(wide: number, long: number, deep: number): Part {
  const [x, thick] = [wide / 2, 0.15];
  return mergeGeometries([
    block([-x, -deep, -long], [-x + thick, 0, 0], STEEL), block([x - thick, -deep, -long], [x, 0, 0], STEEL),
    block([-x, -deep, -long], [x, -deep + thick, 0], STEEL), block([-x, -deep, -thick], [x, 0, 0], STEEL),
    sheet([-long, -deep], [-long - 0.3, -0.3], x, thick, STEEL),
    ...[-2, -1, 0, 1, 2].map((n) => block([n * 0.6 - 0.12, -0.4, -long - 0.55], [n * 0.6 + 0.12, -0.2, -long - 0.2], DARK)), // teeth
  ]);
}

/** A rough heap of rock. The same "seed" always gives the same heap. */
export function heap(wide: number, high: number, long: number, seed: number): Part {
  const shape = new THREE.SphereGeometry(1, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2);
  const at = shape.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)];
    const rough = 1 + 0.13 * Math.sin(x * 9 + z * 13 + seed) + 0.08 * Math.sin(x * 21 - z * 17 + seed * 2);
    at.setXYZ(i, x * wide * rough, y ** 1.4 * high * rough, z * long * rough);
  }
  const flat = painted(shape, ROCK);
  flat.computeVertexNormals();
  return flat;
}

/** The blasted rock a shovel digs from: a heap with loose blocks round it. */
export function rockPile(): Part {
  const parts = [heap(6.6, 5, 6.6, 1)];
  for (let n = 0; n < 26; n++) {
    const [turn, away, big] = [n * 2.4, 5.7 + ((n * 7) % 5) * 0.65, 0.35 + ((n * 5) % 4) * 0.18];
    parts.push(painted(new THREE.DodecahedronGeometry(big).rotateX(n).translate(away * Math.cos(turn), big * 0.5, away * Math.sin(turn)), ROCK));
  }
  return mergeGeometries(parts);
}

export const MAST_M = 13;
export const drillModel = () => ({
  body: mergeGeometries([
    ...tracks(6, 1.3, 3.6, 0.7), block([-2.4, 1.3, -5.5], [2.4, 1.8, 3], DARK),
    block([-2.2, 1.8, -5.2], [1.2, 4, 0.4], YELLOW), block([-2.2, 1.8, 0.8], [-0.4, 4.2, 2.8], YELLOW), block([-2.1, 2.9, 1], [-0.3, 4, 2.85], GLASS),
    ...[[-0.35, 2.7], [0.95, 2.7], [-0.35, 3.8], [0.95, 3.8]].map(([x, z]) => block([x! + 0.05, 1, z!], [x! + 0.25, MAST_M, z! + 0.2], STEEL)), // the mast
    ...[3, 5, 7, 9, 11, 12.8].map((y) => block([-0.3, y, 2.7], [1.2, y + 0.18, 4], STEEL)),
  ]),
  rod: painted(new THREE.CylinderGeometry(0.16, 0.16, MAST_M - 2, 8).translate(0.42, (MAST_M - 2) / 2, 3.35), STEEL),
  hole: heap(0.9, 0.55, 0.9, 5), // the cuttings round a finished hole
});
export const ROD_AT = new THREE.Vector3(0.42, 0, 3.35);

export const dozerModel = () => ({
  body: mergeGeometries([
    ...tracks(5.2, 1.5, 3, 0.75), block([-1.1, 0.9, -2.2], [1.1, 2.6, 2.6], YELLOW),
    block([-1.05, 2.6, -1.7], [1.05, 4, 0.2], YELLOW), block([-1.1, 2.9, -1.5], [1.1, 3.8, 0.25], GLASS),
    block([-1.75, 0.6, 0], [-1.55, 0.95, 3.4], YELLOW), block([1.55, 0.6, 0], [1.75, 0.95, 3.4], YELLOW),
    block([-0.12, 0.3, -4], [0.12, 2.2, -3.6], DARK), block([-0.3, 1.3, -3.9], [0.3, 1.7, -2.2], DARK), // the ripper
  ]),
  blade: mergeGeometries([sheet([3.7, 0.1], [3.4, 1], 2.4, 0.12, STEEL), sheet([3.4, 1], [3.6, 1.9], 2.4, 0.12, STEEL)]),
  load: heap(2.2, 1.1, 1.1, 8).translate(0, 0, 4.4),
});

const roller = (x: number, z: number, radius: number, wide: number) =>
  painted(new THREE.CylinderGeometry(radius, radius, wide, 14).rotateZ(Math.PI / 2).translate(x, radius, z), "#2b2b2b");

export const graderModel = () => mergeGeometries([
  block([-0.35, 1.7, -1], [0.35, 2.2, 5], YELLOW), block([-1, 1.1, -4.6], [1, 2.8, -1.4], YELLOW),
  block([-0.9, 1.6, -1.4], [0.9, 3.7, 0.2], YELLOW), block([-0.95, 2.5, -1.2], [0.95, 3.5, 0.25], GLASS),
  sheet([1.7, 0.1], [1.9, 0.8], 2.2, 0.08, STEEL).rotateY(0.45),
  ...[-1, 1].flatMap((side) => [roller(side * 1.25, 4.6, 0.75, 0.5), roller(side * 1.25, -2.2, 0.75, 0.5), roller(side * 1.25, -3.9, 0.75, 0.5)]),
]);

/** The tank that replaces a haul truck's body. It is drawn on the truck's own frame. */
export const waterTank = () => {
  const half = truckData.size.body_width_m / 2 - 0.5;
  const tail = -truckData.size.length_m / 2;
  return mergeGeometries([
    block([-half, 2.75, tail + 0.4], [half, 4.7, 1.4], "#dfe5e6"), block([-half + 0.5, 4.7, tail + 0.9], [half - 0.5, 5.1, 0.9], "#cdd5d7"),
    block([-half, 1.5, tail - 0.1], [half, 1.75, tail + 0.15], STEEL),
  ]);
};
/** Water behind the truck: a flat fan. */
export const spray = () => {
  const tail = -truckData.size.length_m / 2;
  const fan = new THREE.BufferGeometry();
  fan.setAttribute("position", new THREE.Float32BufferAttribute([-2, 1.55, tail, 2, 1.55, tail, 5, 0.1, tail - 5, -2, 1.55, tail, 5, 0.1, tail - 5, -5, 0.1, tail - 5], 3));
  fan.computeVertexNormals();
  return fan;
};
