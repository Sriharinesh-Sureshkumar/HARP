// Draws fallen rock in the 3D view: a pile on the road, a dozer clearing it and a sign that is just as big from far away.
// Where and when is what the simulation says. The pile and the dozer are only a drawing.

import * as THREE from "three";

import { liftTowardsEye } from "./lift";
import { dozerModel } from "./machinemodel";
import { isClosed, type Playback } from "./playback";
import type { Centre } from "./roads3d";

const STONES = 26;
const SIGN = "Rock on road";

export function addRocks(scene: THREE.Object3D, playback: Playback, centre: Centre, lift: THREE.IUniform<number>) {
  const stone = new THREE.DodecahedronGeometry(1);
  const dozer = dozerModel();
  const grey = new THREE.MeshLambertMaterial({ color: "#7b6d5a" });
  const picture = document.createElement("canvas");
  [picture.width, picture.height] = [260, 72];
  const pen = picture.getContext("2d")!;
  pen.fillStyle = "#a8322a";
  pen.fillRect(0, 0, 260, 72);
  pen.fillStyle = "#fff";
  pen.font = "600 38px Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
  pen.textAlign = "center";
  pen.fillText(SIGN, 130, 50);
  const words = new THREE.CanvasTexture(picture);
  words.colorSpace = THREE.SRGBColorSpace;
  const red = new THREE.SpriteMaterial({ map: words, sizeAttenuation: false, depthTest: false });
  const metal = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  for (const paint of [grey, metal]) liftTowardsEye(paint, lift);
  const piles = playback.rockfalls.map((fall) => {
    const pile = new THREE.Group();
    pile.position.set(fall.x - centre.x, 0, centre.y - fall.y);
    const stones = Array.from({ length: STONES }, (_, n) => {
      const piece = new THREE.Mesh(stone, grey);
      const [turn, away] = [n * 2.4, 6 * Math.sqrt(n / STONES)];
      piece.position.set(away * Math.cos(turn), 0.4 + (1 - away / 6) * 2.2, away * Math.sin(turn));
      piece.rotation.set(n, n * 1.7, 0);
      piece.scale.setScalar(0.7 + ((n * 7) % 5) * 0.28);
      pile.add(piece);
      return piece;
    });
    const sign = new THREE.Sprite(red);
    sign.scale.set(0.1, 0.1 * (72 / 260), 1);
    sign.center.set(0.5, -0.9); // floats above the pile
    sign.renderOrder = 5;
    const tractor = new THREE.Group();
    tractor.add(...Object.values(dozer).map((part) => new THREE.Mesh(part, metal)));
    // It stands along the road, behind the pile.
    tractor.rotation.y = Math.atan2(fall.east, -fall.north);
    pile.add(sign, tractor);
    pile.traverse((part) => { part.frustumCulled = false; });
    scene.add(pile);
    return { fall, pile, stones, tractor };
  });
  return {
    update: (time: number, stretch: number) => {
      for (const { fall, pile, stones, tractor } of piles) {
        pile.visible = isClosed(fall, time);
        if (!pile.visible) continue;
        pile.position.y = (fall.height - centre.height) * stretch;
        const done = (time - fall.closes) / (fall.opens - fall.closes);
        stones.forEach((piece, n) => { piece.visible = n < STONES * (1 - done) + 1; });
        const back = 13 + 3 * Math.sin(time / 9); // it pushes to and fro
        tractor.position.set(-back * fall.east, 0, back * fall.north);
      }
    },
    remove: () => {
      for (const { pile } of piles) pile.removeFromParent();
      [stone, grey, red, words, metal, ...Object.values(dozer)].forEach((thing) => thing.dispose());
    },
  };
}
