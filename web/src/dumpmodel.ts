// The waste dump: a level top with a crest, a bank of loose rock at the crest, the slope below it, an
// older layer beside it, lights and a spotter. Our own drawing of how dumps are worked: trucks tip
// short of the edge and a dozer pushes the rock over it. No size here is a design.

import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

import { heap } from "./machinemodel";
import { block, painted } from "./truckmodel";

const [WASTE, LIGHT_WASTE, STEEL, DARK, WHITE, ORANGE] = ["#857866", "#978a76", "#7b868c", "#30363a", "#eef0ee", "#e8702a"];
export const SLOPE = { out: 20, down: 14.5 }; // about 36 degrees, a usual angle for tipped rock (assumed)
export const LAYER_HIGH_M = 7;

/** A strip round part of a circle. rows: how far out and how high each edge of the strip is. */
function band(rows: [number, number][], from: number, to: number, rough: number, colours: string[]): THREE.BufferGeometry {
  const steps = 40;
  const at = (row: number, step: number) => {
    const turn = from + ((to - from) * step) / steps;
    const bump = rough * (Math.sin(turn * 17 + row * 2.1) + 0.7 * Math.sin(turn * 41 + row * 5));
    const [out, up] = rows[row]!;
    return new THREE.Vector3((out + bump) * Math.sin(turn), up + (row && row < rows.length - 1 ? bump * 0.4 : 0), (out + bump) * Math.cos(turn));
  };
  return mergeGeometries(rows.slice(1).map((_, row) => {
    const spots: number[] = [];
    for (let step = 0; step < steps; step++) {
      const [a, b, c, d] = [at(row, step), at(row, step + 1), at(row + 1, step), at(row + 1, step + 1)];
      for (const p of [a, c, b, b, c, d]) spots.push(p.x, p.y, p.z);
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute("position", new THREE.Float32BufferAttribute(spots, 3));
    shape.setAttribute("uv", new THREE.Float32BufferAttribute(new Array((spots.length / 3) * 2).fill(0), 2));
    shape.computeVertexNormals();
    return painted(shape, colours[row % colours.length]!);
  }));
}

/** For a dump whose top has this radius. The trucks come from -z and the crest is at +z. */
export const dumpModel = (radius: number) => ({
  slope: band([[radius - 1, 0], [radius + SLOPE.out * 0.33, -SLOPE.down * 0.33], [radius + SLOPE.out * 0.66, -SLOPE.down * 0.66], [radius + SLOPE.out, -SLOPE.down]], -1.35, 1.35, 0.5, [WASTE, LIGHT_WASTE]),
  bank: band([[radius - 6, 0], [radius - 4.4, 1.5], [radius - 3.4, 1.5], [radius - 1.4, 0]], -1.2, 1.2, 0.25, [LIGHT_WASTE, WASTE]), // about half a truck's wheel high
  layer: mergeGeometries([ // an older layer on one side, with a flat top
    band([[radius - 13, 0], [radius - 7, LAYER_HIGH_M], [radius + 9, LAYER_HIGH_M], [radius + 19, -1]], 1.45, 2.65, 0.45, [WASTE, LIGHT_WASTE, WASTE]),
    ...[1.45, 2.65].map((turn) => heap(12, LAYER_HIGH_M, 6, turn * 9).rotateY(turn - Math.PI / 2).translate((radius + 1) * Math.sin(turn), 0, (radius + 1) * Math.cos(turn))),
  ]),
  lights: mergeGeometries([-1, 1].flatMap((side) => {
    const [x, z] = [side * radius * 0.62, -radius * 0.6];
    return [
      block([x - 1, 0.5, z - 1.6], [x + 1, 1.8, z + 1.6], "#e9b21c"), block([x - 0.12, 1.8, z - 0.12], [x + 0.12, 9.5, z + 0.12], STEEL),
      block([x - 1.3, 9.3, z - 0.1], [x + 1.3, 9.5, z + 0.1], STEEL), ...[-1, -0.35, 0.35, 1].map((s) => block([x + s - 0.25, 9.5, z - 0.15], [x + s + 0.25, 10, z + 0.25], "#fdf6d8")),
      block([x - 1.1, 0, z - 0.9], [x - 0.8, 0.8, z - 0.1], DARK), block([x + 0.8, 0, z - 0.9], [x + 1.1, 0.8, z - 0.1], DARK),
    ];
  })),
  pickup: mergeGeometries([
    block([-0.95, 0.5, -2.6], [0.95, 1.1, 2.6], WHITE), block([-0.9, 1.1, -0.6], [0.9, 1.9, 1.1], WHITE), block([-0.92, 1.25, -0.5], [0.92, 1.8, 1.15], "#1f2b33"),
    ...[-1.7, 1.7].flatMap((z) => [-0.95, 0.75].map((x) => block([x, 0, z - 0.4], [x + 0.2, 0.8, z + 0.4], DARK))),
    block([0.8, 1.9, -0.6], [0.86, 4.6, -0.54], DARK), block([0.86, 4, -0.57], [1.7, 4.6, -0.55], ORANGE), // the flag that trucks can see
  ]),
});

/** A person in an orange vest. */
export const personModel = () => mergeGeometries([
  block([-0.22, 0, -0.12], [0.22, 0.85, 0.12], "#2f4858"), block([-0.27, 0.85, -0.15], [0.27, 1.5, 0.15], ORANGE),
  painted(new THREE.SphereGeometry(0.15, 8, 6).translate(0, 1.66, 0), "#b98a68"), painted(new THREE.SphereGeometry(0.17, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.7, 0), WHITE),
]);

/** Loose blocks that roll down the slope when the dozer reaches the crest. */
export const tumbleModel = () => mergeGeometries(Array.from({ length: 16 }, (_, n) =>
  painted(new THREE.DodecahedronGeometry(0.35 + (n % 4) * 0.16).rotateX(n).translate(((n * 7) % 11) * 0.5 - 2.5, 0.3, ((n * 5) % 7) * 0.5 - 1.5), WASTE)));
