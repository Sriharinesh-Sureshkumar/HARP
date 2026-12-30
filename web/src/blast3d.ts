// Draws a planned blast in the 3D view: a red curtain round the closed ground, then rock and dust.
// The curtain is where the simulation says it is. The rock and dust are only a drawing.

import * as THREE from "three";

import { closedOff, DUST_S, type Playback } from "./playback";
import type { Centre } from "./roads3d";

const PUFFS = 16;
const ROCKS = 40;
const FLIGHT_S = 7; // assumed

const SIDES = 180;
const [ABOVE_M, BELOW_M] = [45, 25]; // the curtain follows the ground, and reaches a little into it

export function addBlast(scene: THREE.Object3D, playback: Playback, centre: Centre, heightOf: (x: number, y: number) => number) {
  const blast = playback.blast!;
  const group = new THREE.Group();
  group.position.set(blast.x - centre.x, 0, centre.y - blast.y);
  scene.add(group);
  const height = heightOf(blast.x, blast.y);
  const wall = new THREE.CylinderGeometry(blast.clear, blast.clear, 1, SIDES, 1, true);
  const corners = wall.getAttribute("position");
  for (let n = 0; n < corners.count; n++) {
    const ground = heightOf(blast.x + corners.getX(n), blast.y - corners.getZ(n));
    corners.setY(n, ground - centre.height + (corners.getY(n) > 0 ? ABOVE_M : -BELOW_M));
  }
  wall.computeBoundingSphere();
  const red = new THREE.MeshBasicMaterial({ color: "#c8372d", transparent: true, side: THREE.DoubleSide, depthWrite: false });
  const curtain = new THREE.Mesh(wall, red);
  group.add(curtain);
  const ball = new THREE.IcosahedronGeometry(1, 1);
  const stone = new THREE.DodecahedronGeometry(1);
  const smoke = new THREE.MeshLambertMaterial({ color: "#ddd0b8", transparent: true, depthWrite: false });
  const rock = new THREE.MeshLambertMaterial({ color: "#6f6455" });
  const puffs = Array.from({ length: PUFFS }, () => new THREE.Mesh(ball, smoke));
  const rocks = Array.from({ length: ROCKS }, () => new THREE.Mesh(stone, rock));
  const burst = new THREE.Group();
  burst.add(...puffs, ...rocks);
  group.add(burst);

  return {
    update: (time: number, stretch: number) => {
      const floor = (height - centre.height) * stretch;
      curtain.visible = time < blast.opens;
      curtain.scale.y = stretch;
      red.opacity = time > blast.closes ? 0.5 : 0.15;
      const since = time - blast.at;
      burst.visible = since >= 0 && since < DUST_S;
      if (!burst.visible) return;
      burst.position.y = floor;
      const grown = 1 - Math.exp(-since / 12);
      smoke.opacity = 0.75 * (1 - since / DUST_S);
      puffs.forEach((puff, n) => {
        const [turn, away] = [n * 2.4, 5 + 65 * grown * Math.sqrt((n + 0.5) / PUFFS)];
        puff.position.set(away * Math.cos(turn), 3 + (22 + (n % 5) * 14) * grown + since * 0.12, away * Math.sin(turn));
        puff.scale.setScalar(4 + (20 + (n % 4) * 6) * grown);
      });
      rocks.forEach((piece, n) => {
        const t = since;
        piece.visible = t < FLIGHT_S;
        const [turn, out, up] = [n * 2.4, 3 + (n % 7) * 1.6, 14 + (n % 9) * 2.4]; // metres a second
        piece.position.set(out * t * Math.cos(turn), Math.max(0, up * t - 4.9 * t * t), out * t * Math.sin(turn));
        piece.scale.setScalar(0.4 + (n % 4) * 0.25);
      });
    },
    remove: () => {
      group.removeFromParent();
      [wall, red, ball, stone, smoke, rock].forEach((thing) => thing.dispose());
    },
  };
}

/** Machines for show leave the closed ground too. */
export const mayWork = (playback: Playback, x: number, y: number, time: number) => !closedOff(playback.blast, x, y, time);
