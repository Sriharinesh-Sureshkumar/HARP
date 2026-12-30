// Puts crushing plants, tunnels, long-distance trucks and draglines in the 3D view, and moves them.

import * as THREE from "three";

import { heap } from "./machinemodel";
import { hopperAt, type Playback } from "./playback";
import { BOOM, beltModel, binModel, draglineModel, hopperModel, legsModel, lumpStep, mantleModel, roadTruckModel, STOCK_HIGH_M, stockModel, TOWER_AT, towerModel, tunnelModel } from "./plantmodel";
import { draglineAt, HOPPER_M, ROAD_TRUCKS, roadTruckAt, type PlantSite, type Sites } from "./sites";
import { block } from "./truckmodel";

/** What machines3d.ts lends: it owns the scene, the paints and the clean-up. */
export interface Kit {
  mesh: (shape: THREE.BufferGeometry, into: THREE.Object3D, paint?: THREE.Material) => THREE.Mesh;
  stand: (x: number, y: number, height: number, turn?: number) => THREE.Group;
  keep: <T extends Record<string, THREE.BufferGeometry>>(shapes: T) => T;
  facing: (east: number, north: number) => number;
}
type Move = (time: number) => void;

const BIN_AT = 17; // metres from the middle of the stockpile
const LANE_M = 2.6;

/** A belt between two spots, with its legs. Returns how to run it. */
function addBelt(kit: Kit, into: THREE.Object3D, from: [number, number], to: [number, number], legs = true): (time: number, running: boolean) => void {
  const [flat, up] = [to[0] - from[0], to[1] - from[1]];
  const long = Math.hypot(flat, up);
  const shapes = kit.keep(beltModel(long));
  const belt = new THREE.Group();
  belt.position.set(0, from[1], from[0]);
  belt.rotation.x = -Math.atan2(up, flat);
  into.add(belt);
  kit.mesh(shapes.frame, belt);
  const rock = kit.mesh(shapes.rock, belt);
  if (legs) kit.mesh(kit.keep({ legs: legsModel(flat, from[1], to[1]) }).legs, into).position.z = from[0];
  return (time, running) => {
    if (running) rock.position.z = lumpStep(time);
  };
}

function addPlant(kit: Kit, site: PlantSite, playback: Playback): Move {
  const field = kit.stand(site.x, site.y, site.height, kit.facing(site.east, site.north));
  const shapes = kit.keep({ hopper: hopperModel(site.width), rock: heap(0.5, 1, 0.5, 3), tower: towerModel(), mantle: mantleModel(), stock: stockModel(), tunnel: tunnelModel() });
  kit.mesh(shapes.hopper, field);
  const level = kit.mesh(shapes.rock, field);
  const tower = new THREE.Group();
  tower.position.z = TOWER_AT;
  field.add(tower);
  kit.mesh(shapes.tower, tower);
  const mantle = kit.mesh(shapes.mantle, tower);
  const inBowl = kit.mesh(shapes.rock, tower);
  inBowl.position.y = 9.2;
  inBowl.scale.set(6, 1.5, 6);
  const out = kit.mesh(shapes.rock, tower);
  out.position.y = 2.9;
  out.scale.set(4, 1.5, 4);
  const mouth = site.tunnel === null && site.leaves === "belt";
  const belts = [
    addBelt(kit, field, [HOPPER_M / 2 - 1, 1.3], [TOWER_AT - 2.6, 11.3]),
    addBelt(kit, field, [TOWER_AT + 1, 2.6], mouth ? [site.belt + 2.2, 2.2] : [site.belt, STOCK_HIGH_M + 2.6]),
  ];
  const moves: Move[] = [];
  if (mouth) kit.mesh(shapes.tunnel, field).position.z = site.belt;
  else {
    kit.mesh(shapes.stock, field).position.z = site.belt;
    if (site.tunnel) moves.push(addExit(kit, site, site.tunnel, shapes.tunnel));
  }
  const hopper = playback.hoppers.get(site.place);
  return (time) => {
    const tonnes = hopper ? hopperAt(hopper, time) : 0;
    const full = hopper ? Math.min(1, tonnes / hopper.size) : 0;
    level.visible = inBowl.visible = out.visible = full > 0;
    level.scale.set((site.width - 0.3) * 0.86, 0.3 + 2.4 * full, (HOPPER_M - 0.3) * 0.86);
    const turn = full > 0 ? time * 2 : 0;
    mantle.rotation.set(0.05 * Math.cos(turn), 0, 0.05 * Math.sin(turn));
    belts.forEach((run) => run(time, full > 0));
    moves.forEach((move) => move(time));
  };
}

/** From the stockpile into the tunnel: a belt, or trucks made for public roads. */
function addExit(kit: Kit, site: PlantSite, tunnel: NonNullable<PlantSite["tunnel"]>, shape: THREE.BufferGeometry): Move {
  const field = kit.stand(tunnel.x, tunnel.y, site.height, kit.facing(tunnel.east, tunnel.north));
  kit.mesh(shape, field).position.z = tunnel.far;
  if (site.leaves === "belt") {
    const run = addBelt(kit, field, [9, 1.4], [tunnel.far + 2.2, 2.4]);
    return (time) => run(time, true); // the stockpile keeps it busy
  }
  const shapes = kit.keep({ ...roadTruckModel(), bin: binModel(), deck: block([-LANE_M - 2.2, 0.02, 4], [LANE_M + 2.2, 0.1, tunnel.far + 2], "#575b5c") });
  kit.mesh(shapes.deck, field);
  kit.mesh(shapes.bin, field).position.set(LANE_M, 0, BIN_AT);
  const feed = addBelt(kit, field, [8, 2], [BIN_AT - 1, 9.8], false);
  const far = tunnel.far + 9 - BIN_AT; // until the whole truck is behind the dark mouth
  const trucks = Array.from({ length: ROAD_TRUCKS }, () => {
    const truck = new THREE.Group();
    field.add(truck);
    kit.mesh(shapes.body!, truck);
    return { truck, load: kit.mesh(shapes.load!, truck) };
  });
  return (time) => {
    feed(time, true);
    trucks.forEach(({ truck, load }, n) => {
      const now = roadTruckAt(time, n, far);
      truck.visible = now !== null;
      if (!now) return;
      truck.position.set(now.across * LANE_M, 0.1, BIN_AT + now.along);
      truck.rotation.y = Math.PI * now.turn;
      load.visible = now.full > 0;
      load.scale.y = Math.max(0.01, now.full);
    });
  };
}

function addDragline(kit: Kit, site: Sites["draglines"][number]): Move {
  const field = kit.stand(site.x, site.y, site.height, kit.facing(site.east, site.north));
  const shapes = kit.keep({ ...draglineModel(), bank: heap(16, 5, 11, 7), spoil: heap(12, 11, 12, 5) });
  kit.mesh(shapes.bank, field).position.set(0, 0, BOOM.long - 7);
  kit.mesh(shapes.spoil, field).position.set(BOOM.long - 4, 0, 0);
  kit.mesh(shapes.base, field);
  const house = new THREE.Group();
  field.add(house);
  kit.mesh(shapes.house, house);
  const bucket = kit.mesh(shapes.bucket, house);
  const load = kit.mesh(shapes.load, bucket);
  const [hoist, drag] = [kit.mesh(shapes.rope, house), kit.mesh(shapes.rope, house)];
  const [end, aim] = [new THREE.Vector3(), new THREE.Vector3()];
  const stretchTo = (rope: THREE.Mesh, from: THREE.Vector3) => {
    aim.copy(end).sub(from);
    rope.position.copy(from);
    rope.scale.z = aim.length();
    rope.rotation.set(-Math.atan2(aim.y, aim.z), 0, 0);
  };
  const [tip, foot] = [new THREE.Vector3(0, BOOM.high, BOOM.long), new THREE.Vector3(0, 3, 6)];
  return (time) => {
    const now = draglineAt(time);
    house.rotation.y = (Math.PI / 2) * now.swing;
    end.set(0, 5.5 + 10 * now.up, (BOOM.long - 1) * now.out);
    bucket.position.copy(end);
    bucket.position.y -= 1.9;
    load.visible = now.full;
    stretchTo(hoist, tip);
    stretchTo(drag, foot);
  };
}

export const addPlants = (kit: Kit, sites: Sites, playback: Playback): Move[] => [
  ...sites.plants.map((site) => addPlant(kit, site, playback)),
  ...sites.draglines.map((site) => addDragline(kit, site)),
];
