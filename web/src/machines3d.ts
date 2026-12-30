// Draws the working machines in the 3D view and moves them with the shift's clock.

import * as THREE from "three";

import { mayWork } from "./blast3d";
import { liftTowardsEye } from "./lift";
import { BOOM_FOOT, BOOM_M, dozerModel, drillModel, graderModel, heap, MAST_M, ROD_AT, rockPile, shovelModel, spray, STICK_M, waterTank } from "./machinemodel";
import { dumpModel, LAYER_HIGH_M, personModel, SLOPE, tumbleModel } from "./dumpmodel";
import { countUpTo, diggingAt, type Playback } from "./playback";
import { addPlants } from "./plants3d";
import type { Centre } from "./roads3d";
import { drillAt, dumpDozerAt, GRADER_KMH, HOLES, patrolAt, tipLine, WATER_KMH, wasteAt, type Pad, type Sites } from "./sites";
import { chassis } from "./truckmodel";

/** Boom and stick angles, in radians up from level, that put the stick's end at a spot ahead and above the boom's foot. */
export function reachTo(ahead: number, above: number): { boom: number; stick: number; elbow: [number, number] } {
  const straight = Math.hypot(ahead, above);
  const away = Math.max(BOOM_M - STICK_M + 0.1, Math.min(BOOM_M + STICK_M - 0.05, straight));
  const up = Math.atan2(above, ahead);
  const boom = up + Math.acos((BOOM_M ** 2 + away ** 2 - STICK_M ** 2) / (2 * BOOM_M * away));
  const elbow: [number, number] = [BOOM_M * Math.cos(boom), BOOM_M * Math.sin(boom)];
  return { boom, stick: Math.atan2(away * Math.sin(up) - elbow[1], away * Math.cos(up) - elbow[0]), elbow };
}

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export function addMachines(scene: THREE.Object3D, sites: Sites, playback: Playback, centre: Centre, lift: { real: THREE.IUniform<number>; trucks: THREE.IUniform<number> }) {
  const group = new THREE.Group();
  scene.add(group);
  const made: { dispose: () => void }[] = [];
  const material = (raised: THREE.IUniform<number>, more: THREE.MeshLambertMaterialParameters = {}) => {
    const paint = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...more });
    liftTowardsEye(paint, raised);
    made.push(paint);
    return paint;
  };
  const metal = material(lift.trucks);
  const soil = material(lift.real);
  const water = material(lift.trucks, { vertexColors: false, color: "#dcecf2", transparent: true, opacity: 0.45, depthWrite: false });
  const keep = <T extends Record<string, THREE.BufferGeometry>>(shapes: T) => {
    made.push(...Object.values(shapes));
    return shapes;
  };
  const mesh = (shape: THREE.BufferGeometry, into: THREE.Object3D, paint: THREE.Material = metal) => {
    const part = new THREE.Mesh(shape, paint);
    part.frustumCulled = false; // the lift moves it on the screen
    into.add(part);
    return part;
  };
  /** A machine or a pile at a spot on the map. "stretch" keeps machines their true shape on a stretched mine. */
  const stands: { thing: THREE.Object3D; height: number }[] = [];
  const stand = (x: number, y: number, height: number, turn = 0) => {
    const thing = new THREE.Group();
    thing.position.set(x - centre.x, 0, centre.y - y);
    thing.rotation.y = turn;
    group.add(thing);
    stands.push({ thing, height });
    return thing;
  };
  /** A name that floats over a part of the plant. It always faces the viewer and is hidden by what is in front. */
  const sign = (words: string, into: THREE.Object3D, at: readonly [number, number, number]) => {
    const picture = document.createElement("canvas");
    const pen = picture.getContext("2d")!;
    const font = "600 44px Bahnschrift, 'DIN Alternate', 'Segoe UI', sans-serif";
    pen.font = font;
    [picture.width, picture.height] = [Math.ceil(pen.measureText(words).width) + 40, 68];
    pen.font = font;
    pen.fillStyle = "#f6f8f7";
    pen.fillRect(0, 0, picture.width, picture.height);
    pen.strokeStyle = "#1f2b33";
    pen.lineWidth = 4;
    pen.strokeRect(2, 2, picture.width - 4, picture.height - 4);
    pen.fillStyle = "#1f2b33";
    pen.fillText(words, 20, 49);
    const map = new THREE.CanvasTexture(picture);
    map.colorSpace = THREE.SRGBColorSpace;
    const paint = new THREE.SpriteMaterial({ map });
    made.push(map, paint);
    const board = new THREE.Sprite(paint);
    board.scale.set((3.2 * picture.width) / picture.height, 3.2, 1);
    board.position.set(...at);
    into.add(board);
  };
  const facing = (east: number, north: number) => Math.atan2(east, -north);

  const general = keep({
    pad: new THREE.CylinderGeometry(1, 1.08, 1, 40).translate(0, -0.5, 0), pile: rockPile(), heap: heap(3.2, 1.9, 3.2, 4),
    truck: chassis(), tank: waterTank(), spray: spray(), grader: graderModel(),
  });
  const rim = general.pad.getAttribute("position"); // an uneven edge, like ground levelled by a dozer
  for (let i = 0; i < rim.count; i++) {
    const [x, z] = [rim.getX(i), rim.getZ(i)];
    const turn = Math.atan2(z, x);
    const rough = 1 + 0.035 * Math.sin(turn * 5) + 0.025 * Math.sin(turn * 11 + 1);
    rim.setXYZ(i, x * rough, rim.getY(i), z * rough);
  }
  const gravel = new THREE.Color("#9f9684");
  const spots = general.pad.getAttribute("position").count;
  general.pad.setAttribute("color", new THREE.Float32BufferAttribute(Array.from({ length: spots }, () => gravel.toArray()).flat(), 3));
  const addPad = ({ x, y, height, radius }: Pad) => mesh(general.pad, stand(x, y, height - 0.08), soil).scale.set(radius, 1, radius);
  sites.pads.forEach(addPad);

  const digger = keep(shovelModel());
  const shovels = sites.shovels.map((site) => {
    mesh(general.pile, stand(site.pile[0], site.pile[1], site.height));
    const thing = stand(site.x, site.y, site.height);
    const base = mesh(digger.base, thing);
    const house = new THREE.Group();
    thing.add(house);
    mesh(digger.house, house);
    const boom = mesh(digger.boom, house);
    boom.position.copy(BOOM_FOOT);
    const [stick, bucket] = [mesh(digger.stick, house), mesh(digger.bucket, house)];
    const load = mesh(digger.load, bucket);
    const falling = mesh(digger.load, house);
    const [toPile, toTruck] = [facing(site.pile[0] - site.x, site.pile[1] - site.y), facing(site.truck[0] - site.x, site.truck[1] - site.y)];
    base.rotation.y = toPile;
    const swing = Math.atan2(Math.sin(toTruck - toPile), Math.cos(toTruck - toPile));
    const truckAway = Math.hypot(site.truck[0] - site.x, site.truck[1] - site.y);
    const stop = playback.stops.get(site.place);
    return (time: number) => {
      if (!stop) return;
      const now = diggingAt(stop, time, playback.timing);
      house.rotation.y = toPile + swing * now.swing;
      const raised = Math.min(1, now.swing * 2.5); // the bucket goes up before it comes over the truck
      const ahead = mix(mix(11.5, 8, now.dig), truckAway + 1.1, now.swing) - BOOM_FOOT.z;
      const above = mix(mix(3.4, 4.2, now.dig), 8.2, raised) - BOOM_FOOT.y;
      const arm = reachTo(ahead, above);
      boom.rotation.x = -arm.boom;
      stick.position.set(0, BOOM_FOOT.y + arm.elbow[1], BOOM_FOOT.z + arm.elbow[0]);
      stick.rotation.x = -arm.stick;
      bucket.position.set(0, stick.position.y + STICK_M * Math.sin(arm.stick), stick.position.z + STICK_M * Math.cos(arm.stick));
      bucket.rotation.x = now.open ? -2.5 * Math.min(1, now.open * 2) : now.full || now.swing ? 0 : -1.4 * (1 - now.dig);
      load.visible = now.full && !now.open;
      falling.visible = now.open > 0.15 && now.open < 0.9;
      falling.position.set(0, bucket.position.y - 0.5 - 2.6 * now.open, bucket.position.z);
    };
  });

  const rig = keep(drillModel());
  const drills = sites.drills.map((site, n) => {
    const field = stand(site.x, site.y, site.height, facing(site.east, site.north));
    const machine = new THREE.Group();
    field.add(machine);
    mesh(rig.body, machine);
    const rod = mesh(rig.rod, machine);
    const holes = Array.from({ length: HOLES.across * HOLES.along }, (_, k) => {
      const { across, along } = drillAt(k * 900 + 899);
      const hole = mesh(rig.hole, field);
      hole.position.set(across, 0, along);
      return hole;
    });
    return (time: number) => {
      const now = drillAt(time + n * 4000); // so that they do not all move together
      machine.visible = mayWork(playback, site.x, site.y, time);
      machine.position.set(now.across - ROD_AT.x, 0, now.along - ROD_AT.z);
      rod.position.y = 2 - now.depth * (MAST_M - 3);
      holes.forEach((hole, k) => { hole.visible = k < now.done; });
    };
  });

  const tractor = keep(dozerModel());
  const { person, tumble } = keep({ person: personModel(), tumble: tumbleModel() });
  const dozers = sites.dozers.map((site) => {
    const { radius } = site;
    const line = tipLine(radius);
    const field = stand(site.x, site.y, site.height, facing(site.east, site.north));
    const ground = keep(dumpModel(radius));
    mesh(ground.slope, field, soil);
    mesh(ground.bank, field);
    mesh(ground.layer, field);
    mesh(ground.lights, field);
    const crew = new THREE.Group(); // they leave before a blast
    field.add(crew);
    const pickup = mesh(ground.pickup, crew);
    pickup.position.set(-radius * 0.5, 0, -radius * 0.72);
    pickup.rotation.y = 0.9;
    const spotter = mesh(person, crew);
    // Loads tipped here in the simulation make new heaps, and the dump beside them grows.
    const stop = playback.stops.get(site.place);
    const heaps = [0, 7, -7, 13, -13, 18].map((x) => {
      const pile = mesh(general.heap, field);
      pile.position.set(x, 0, 1.5 - line);
      return pile;
    });
    const waste = mesh(general.pile, field); // the newest rock on the older layer
    waste.position.set((radius + 1) * Math.sin(2.05), LAYER_HIGH_M - 0.3, (radius + 1) * Math.cos(2.05));
    const crewed = [0, 1].slice(0, radius > 30 ? 2 : 1).map((n) => {
      const machine = new THREE.Group();
      crew.add(machine);
      mesh(tractor.body, machine);
      const rolling = mesh(tumble, field);
      return { machine, blade: mesh(tractor.blade, machine), load: mesh(tractor.load, machine), rolling, middle: radius > 30 ? 13 * (n * 2 - 1) : 0, late: n * 27 };
    });
    return (time: number) => {
      crew.visible = mayWork(playback, site.x, site.y, time);
      for (const { machine, blade, load, rolling, middle, late } of crewed) {
        const now = dumpDozerAt(time + late, radius);
        machine.position.set(middle + now.across, 0, now.along);
        blade.position.y = now.pushing ? 0 : 0.8;
        load.visible = now.pushing;
        rolling.visible = now.tumble > 0 && crew.visible;
        rolling.position.set(middle + now.across, 0.4 - SLOPE.down * now.tumble, radius - 1 + SLOPE.out * now.tumble);
        rolling.rotation.x = now.tumble * 9;
      }
      spotter.position.set(-9 + 1.5 * Math.sin(time * 0.05), 0, -line - 4);
      const { heaps: fresh, pile } = wasteAt(stop ? countUpTo(stop.leave, time) : 0);
      heaps.forEach((one, n) => { one.visible = stop ? n < fresh : n === 1 || n === 2 || n === 4; }); // some, even when no trucks are sent here
      waste.scale.setScalar(0.4 + 0.7 * pile);
    };
  });

  const plants = addPlants({ mesh, stand, keep, facing, sign }, sites, playback);

  // The water truck uses the first shovel's haul road and the grader the last one's.
  const lanes = [playback.trucks[0], playback.trucks.at(-1)].flatMap((truck, n) => {
    if (!truck || !patrolAt(truck.loaded, truck.empty, 0, WATER_KMH)) return [];
    const thing = new THREE.Group();
    group.add(thing);
    if (n) mesh(general.grader, thing);
    else {
      mesh(general.truck, thing);
      mesh(general.tank, thing);
      mesh(general.spray, thing, water);
    }
    return [{ thing, truck, kmh: n ? GRADER_KMH : WATER_KMH }];
  });
  const [ahead, side, up, place] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];

  return {
    update: (time: number, stretch: number) => {
      for (const { thing, height } of stands) thing.position.y = (height - centre.height) * stretch;
      for (const move of [...shovels, ...drills, ...dozers, ...plants]) move(time);
      for (const { thing, truck, kmh } of lanes) {
        const s = patrolAt(truck.loaded, truck.empty, time, kmh)!;
        ahead.set(s.east, s.climb * stretch, -s.north).normalize();
        side.set(0, 1, 0).cross(ahead).normalize();
        up.copy(ahead).cross(side);
        thing.visible = mayWork(playback, s.x, s.y, time);
        place.makeBasis(side, up, ahead);
        thing.quaternion.setFromRotationMatrix(place);
        thing.position.set(s.x - centre.x, (s.height - centre.height) * stretch, centre.y - s.y);
      }
    },
    remove: () => {
      group.removeFromParent();
      made.forEach((thing) => thing.dispose());
    },
  };
}
