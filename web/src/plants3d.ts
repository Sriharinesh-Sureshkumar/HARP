// Puts crushing plants, tunnels, long-distance trucks and draglines in the 3D view, and moves them.

import * as THREE from "three";

import { personModel } from "./dumpmodel";
import { heap } from "./machinemodel";
import { hopperAt, type Playback } from "./playback";
import { BOOM, beltModel, binModel, concentrateLoad, draglineModel, hopperModel, legsModel, lumpStep, mantleModel, roadTruckModel, STOCK_HIGH_M, stockModel, TOWER_AT, towerModel, tunnelModel } from "./plantmodel";
import { AT, ballModel, FEED, frothModel, plantModel, rakeModel, sagModel, waterModel } from "./millmodel";
import { draglineAt, HOPPER_M, ROAD_TRUCKS, roadTruckAt, type PlantSite, type Sites } from "./sites";
import { block } from "./truckmodel";

/** What machines3d.ts lends: it owns the scene, the paints and the clean-up. */
export interface Kit {
  mesh: (shape: THREE.BufferGeometry, into: THREE.Object3D, paint?: THREE.Material) => THREE.Mesh;
  stand: (x: number, y: number, height: number, turn?: number) => THREE.Group;
  sign: (words: string, into: THREE.Object3D, at: readonly [number, number, number]) => void; // a floating name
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
  const mouth = !site.mill && site.tunnel === null && site.leaves === "belt";
  const belts = [
    addBelt(kit, field, [HOPPER_M / 2 - 1, 1.3], [TOWER_AT - 2.6, 11.3]),
    addBelt(kit, field, [TOWER_AT + 1, 2.6], mouth ? [site.belt + 2.2, 2.2] : [site.belt, STOCK_HIGH_M + 2.6]),
  ];
  const moves: Move[] = [];
  if (mouth) kit.mesh(shapes.tunnel, field).position.z = site.belt;
  else {
    kit.mesh(shapes.stock, field).position.z = site.belt;
    if (site.mill) moves.push(addMill(kit, site, site.mill));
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

/** The processing plant: a belt from the stockpile, mills, flotation, a thickener and filters. */
function addMill(kit: Kit, site: PlantSite, mill: NonNullable<PlantSite["mill"]>): Move {
  const field = kit.stand(mill.x, mill.y, site.height, kit.facing(mill.east, mill.north));
  const shapes = kit.keep({ still: plantModel(), sag: sagModel(), ball: ballModel(), froth: frothModel(), rake: rakeModel(), water: waterModel(), person: personModel() });
  kit.mesh(shapes.still, field);
  const feed = addBelt(kit, field, [11 - mill.away, 1.4], [FEED.to, FEED.high]);
  const put = (shape: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const part = kit.mesh(shape, field);
    part.position.set(x, y, z);
    return part;
  };
  const sag = put(shapes.sag, AT.sag.x, AT.sag.high, AT.sag.z);
  const balls = AT.balls.map(({ x, z }) => put(shapes.ball, x, AT.ball.high, z));
  const froth = AT.cells.rows.flatMap((z, row) => AT.cells.columns.map((x) => put(shapes.froth, x, AT.cells.high[row]! - 0.25, z)));
  put(shapes.water, AT.thickener.x, AT.thickener.high - 0.5, AT.thickener.z);
  const rake = put(shapes.rake, AT.thickener.x, AT.thickener.high - 0.35, AT.thickener.z);
  const people = [[-24, 19], [4, 20], [24, -8]].map(([x, z]) => put(shapes.person, x!, 0, z!));
  for (const [words, x, y, z] of [
    ["Grinding mills", 0, 21, -22], ["Flotation tanks", 0, 11.5, 5.5], ["Thickener", AT.thickener.x, 9, AT.thickener.z], ["Filters", AT.filter.x, 15, AT.filter.z - 3],
  ] as const) kit.sign(words, field, [x, y, z]);
  // Made-up speeds: real large mills turn about 10 times a minute, and a thickener's arms far slower.
  return (time) => {
    feed(time, true); // the stockpile keeps the plant busy while the crusher waits
    sag.rotation.z = time * 1.1;
    balls.forEach((ball) => { ball.rotation.z = -time * 1.5; });
    froth.forEach((top, n) => { top.rotation.y = time * 0.5 + n; top.position.y = AT.cells.high[n < AT.cells.columns.length ? 0 : 1]! - 0.25 + 0.08 * Math.sin(time * 1.7 + n); });
    rake.rotation.y = time * 0.08;
    people.forEach((person, n) => { person.position.x = [-24, 4, 24][n]! + 4 * Math.sin(time * 0.12 + n * 2); person.rotation.y = Math.cos(time * 0.12 + n * 2) > 0 ? Math.PI / 2 : -Math.PI / 2; });
  };
}

/** From the stockpile into the tunnel: a belt, or trucks made for public roads. */
function addExit(kit: Kit, site: PlantSite, tunnel: NonNullable<PlantSite["tunnel"]>, shape: THREE.BufferGeometry): Move {
  const field = kit.stand(tunnel.x, tunnel.y, site.height, kit.facing(tunnel.east, tunnel.north));
  kit.mesh(shape, field).position.z = tunnel.far;
  if (site.leaves === "belt") {
    const run = addBelt(kit, field, [9, 1.4], [tunnel.far + 2.2, 2.4]);
    return (time) => run(time, true); // the plant or the stockpile keeps it busy
  }
  const shapes = kit.keep({ ...roadTruckModel(), fine: concentrateLoad(), bin: binModel(), deck: block([-LANE_M - 2.2, 0.02, 4], [LANE_M + 2.2, 0.1, tunnel.far + 2], "#575b5c") });
  kit.mesh(shapes.deck, field);
  kit.mesh(shapes.bin, field).position.set(LANE_M, 0, BIN_AT);
  const feed = addBelt(kit, field, [8, 2], [BIN_AT - 1, 9.8], false);
  const far = tunnel.far + 9 - BIN_AT; // until the whole truck is behind the dark mouth
  const trucks = Array.from({ length: ROAD_TRUCKS }, () => {
    const truck = new THREE.Group();
    field.add(truck);
    kit.mesh(shapes.body!, truck);
    const load = kit.mesh(site.mill ? shapes.fine : shapes.load!, truck);
    return { truck, load };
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
