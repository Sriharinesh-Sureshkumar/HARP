import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";

import type { MineMap, Plan, Point } from "./api";
import { distance, HEIGHT_COLOURS, heightRange, placeName } from "./format";
import {
  addArrow, addDisc, addRibbon, boundsOf, centreOf, cornersAt, emptyShape, fitDistance, gridStep, postTops, toWorld,
  type Centre, type Shape3, type Spot3,
} from "./roads3d";
import { addPatch, addSides, addSurface, emptyMesh, gravel, joinedSteps, roadLine, surfaceFinder, type Mesh3 } from "./realroads";
import { sightMeets, slowWatcher, heightAt, type Detail, type Ground, type Light } from "./ground";
import { deviceDetail, groundMesh, loadPhoto, makeGround, type GroundLook, type GroundMesh } from "./groundview";
import { Assumed, Info } from "./Info";
import { liftTowardsEye } from "./lift";
import { waitingCount } from "./MineMapView";
import type { FleetShow } from "./playback";
import { markColour, type Mark } from "./profile";
import { addBlast } from "./blast3d";
import { addRocks } from "./rocks3d";
import { addMachines } from "./machines3d";
import { addTrucks, type Trucks3D } from "./trucks3d";
import { BERM, ruleWidth, TRUCK_WIDTH_M, widthOf } from "./width";

interface Props {
  mine: MineMap;
  own: boolean; // the user's map, not Bingham Canyon
  editing: boolean;
  real: boolean; // roads at true width with gravel and berms, not coloured strips
  onReal: (real: boolean) => void;
  look: GroundLook;
  onLook: (look: GroundLook) => void;
  plan: Plan | null;
  marks: Mark[]; // spots to mark on the routes
  fleet: FleetShow | null;
  closed: string[];
  start: string;
  end: string;
  selectedRoad: string | null;
  onRoad: (id: string) => void;
  onPlace: (id: string) => void;
}

const ROAD_PX = 5; // how wide a road looks at the middle of the view
const LEAST_WIDTH_M = 20; // close up, roads stop getting thinner than this, so that trucks fit on them
const LEAST_ROUTE_M = 4; // on a realistic road the route is a stripe, so that the road still shows
const LEAST_ARROW_M = 3; // close up, one-way arrows are smaller than a truck
const FLEET_ROUTE_M = 1.2; // thin close up, because trucks drive beside it
const ZOOM_PX = 120; // zooming goes to a road this close to the mouse, not to the ground far below it
const EYE_M = 6; // the viewer stays at least this far above the ground
const CLICK_PX = 12;
const FOLLOW_M = 70; // how far behind a followed truck the view starts
const MOST_STRETCH = 5;
const TRIANGLE_PX = 4; // the most a ground triangle covers on the screen, until drawing gets slow
const ROUGHEST_PX = 32;
const BLOCKED_ROAD_M = 4; // assumed: how wide the ground is levelled for roads that trucks do not use
const VIEW_ANGLE = 40; // degrees, top to bottom
const FROM_SOUTH = new THREE.Vector3(0, Math.sin(0.6), Math.cos(0.6)); // looking north, 34 degrees down
const FROM_ABOVE = new THREE.Vector3(0, 1, 0.001); // not exactly above, so that north stays at the top

const rgb = (hex: string): Spot3 => new THREE.Color(hex).toArray() as Spot3;
const plain = (hex: string) => {
  const colour = rgb(hex);
  return () => colour;
};

// Light from the south-west and above, so that berms and pit steps have a bright and a dark side.
const [SUN, SKY, SOIL] = ["#fff4e0", "#eef4f7", "#8c8272"];
const [SUN_LIGHT, SKY_LIGHT] = [2.2, 1.7];
const SUN_FROM: Spot3 = [-0.6, 0.8, 0.5];
const bright = (hex: string, light: number) => rgb(hex).map((part) => (part * light) / Math.PI) as Spot3; // as three.js counts light
/** The same light for the ground, whose picture is painted beforehand. */
const LIGHT: Light = { from: SUN_FROM, sun: bright(SUN, SUN_LIGHT), sky: bright(SKY, SKY_LIGHT), soil: bright(SOIL, SKY_LIGHT) };

/** Everything that lives outside React: the picture, the camera and the things drawn in it. */
interface Stage {
  world: THREE.Group; // what the height stretch acts on
  draw: () => void;
  look: (from: THREE.Vector3) => void;
  zoom: (times: number) => void;
  setDepth: (metres: number) => void; // how far away the thing being looked at is
  turnNorth: () => void;
  stretch: (times: number) => void;
  setGround: (ground: Ground | null, mesh: GroundMesh | null) => void;
  detail: Detail; // the finest ground for this device
  follow: (at: THREE.Vector3 | null, near?: boolean) => void; // keeps the view on a moving thing
  lift: Record<"flat" | "real" | "trucks", THREE.IUniform<number>>; // see liftTowardsEye
  add: (shape: Shape3, least?: number) => () => void; // "least" is the least width in metres. Returns how to remove it
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
}

export default function MineView3D({ mine, own, editing, real, onReal, look: wanted, onLook, plan, marks, fleet, closed, start, end, selectedRoad, onRoad, onPlace }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const north = useRef<HTMLSpanElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [broken, setBroken] = useState(false);
  const [stretch, setStretch] = useState(1);
  const [centre] = useState(() => centreOf(mine.roads)); // stays put, so that edits do not move the view
  const [step, setStep] = useState(0);
  const look: GroundLook = mine.ground === "bingham" ? wanted : "none";
  const grounded = look !== "none";
  const [mesh, setMesh] = useState<{ mesh: GroundMesh; detail: Detail } | null>(null);
  const [groundNote, setGroundNote] = useState<"loading" | "failed" | null>(null);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [heaviest, setHeaviest] = useState<Detail>(5); // made lighter when the graphics chip gives up
  const latest = useRef({ mine, onRoad, onPlace, editing });
  latest.current = { mine, onRoad, onPlace, editing };
  const groundNow = useRef<Ground | null>(null);

  useEffect(() => {
    try {
      const made = makeStage(box.current!, () => centre, () => openRoads(latest.current.mine).map((r) => r.points.map((p) => toWorld(p, centre))),
        (turn) => { if (north.current) north.current.style.transform = `rotate(${turn}rad)`; },
        () => setHeaviest((now) => (now === 5 ? 10 : 20)));
      setStage(made.stage);
      return made.remove;
    } catch {
      setBroken(true); // no graphics support
    }
  }, [heaviest]);

  useEffect(() => stage?.stretch(stretch), [stage, stretch]);
  const lookAll = (from: THREE.Vector3) => {
    if (fleet && fleet.picked >= 0) fleet.onPick(-1); // or the view would go straight back to the truck
    stage?.look(from);
  };

  // The ground: a light version first, then the finest one this device should have.
  useEffect(() => {
    if (!stage || !grounded) return;
    const stop = new AbortController();
    let shown: GroundMesh | null = null;
    const finest = Math.max(stage.detail, heaviest) as Detail;
    const roads = mine.roads.map((road) => ({ points: road.points, width: road.blocked ? BLOCKED_ROAD_M : widthOf(road) }));
    for (const { x, y, height, radius } of fleet?.sites?.pads ?? [])
      roads.push({ points: [[x - 1, y, height], [x + 1, y, height]], width: 2 * radius }); // level ground for machines
    const show = async (detail: Detail) => {
      const made = await makeGround({ detail, roads, centre, flat: rgb("#cdbb98"), steep: rgb("#86714f"), light: LIGHT }, stop.signal);
      if (stop.signal.aborted) return;
      const old = shown;
      shown = groundMesh(made);
      stage.world.add(shown.group);
      groundNow.current = made.ground;
      stage.setGround(made.ground, shown);
      setMesh({ mesh: shown, detail });
      old?.remove();
    };
    setGroundNote("loading");
    (async () => {
      await show(20);
      if (finest < 20) await show(finest).catch(() => undefined); // the light ground stays
    })()
      .then(() => stop.signal.aborted || setGroundNote(null))
      .catch(() => stop.signal.aborted || setGroundNote("failed"));
    return () => {
      stop.abort();
      groundNow.current = null;
      stage.setGround(null, null);
      shown?.remove();
      setMesh(null);
      setGroundNote(null);
      stage.draw();
    };
  }, [stage, grounded, mine, tries, fleet?.sites]);

  // Earth colours or the photo. The photo is downloaded only when it is chosen.
  useEffect(() => {
    if (!stage || !mesh) return;
    let gone = false;
    let photo: THREE.Texture | null = null;
    setPhotoFailed(false);
    if (look === "photo")
      loadPhoto(mesh.detail).then((loaded) => {
        if (gone) return loaded.dispose();
        photo = loaded;
        mesh.mesh.wear(loaded);
        stage.draw();
      }).catch(() => gone || setPhotoFailed(true));
    stage.draw();
    return () => {
      gone = true;
      mesh.mesh.wear(null);
      photo?.dispose();
    };
  }, [stage, mesh, look]);

  // Roads, posts and the grid below them.
  useEffect(() => {
    if (!stage || !mine.roads.length) return;
    const shut = new Set(closed);
    const [low, high] = heightRange(mine.roads);
    const tints = HEIGHT_COLOURS.map(rgb);
    const byHeight = (y: number): Spot3 => {
      const share = high > low ? (y + centre.height - low) / (high - low) : 0;
      return tints[Math.max(0, Math.min(tints.length - 1, Math.floor(share * tints.length)))]!;
    };
    const lines = new Map(mine.roads.map((road) => [road.id, road.points.map((p) => toWorld(p, centre))]));
    const bounds = boundsOf([...lines.values()]);
    const size = Math.max(bounds.high[0] - bounds.low[0], bounds.high[2] - bounds.low[2]);
    const floor = bounds.low[1] - Math.max(2, size / 100);

    const roads = emptyShape();
    const arrows = emptyShape();
    const shadows = emptyShape();
    const posts: number[] = [];
    for (const road of mine.roads) {
      const line = lines.get(road.id)!;
      const wide = road.blocked ? 0.35 : 1;
      const paint = road.blocked ? plain("#9aa8ac") : shut.has(road.id) ? plain("#a8322a") : byHeight;
      const drawn = !real || Boolean(road.blocked); // roads not for trucks stay thin lines
      if (road.id === selectedRoad) addRibbon(roads, line, plain("#ffffff"), 3.5, -0.2);
      if (drawn) addRibbon(roads, line, paint, wide);
      if (drawn) for (const at of [line[0]!, line.at(-1)!]) addDisc(roads, at, paint, wide);
      if (road.one_way && !road.blocked) addArrow(arrows, line, plain("#1f2b33"), real ? 0.6 : 1, 0.6);
      if (road.blocked) continue;
      const below = line.map(([x, , z]): Spot3 => [x, floor, z]);
      addRibbon(shadows, below, plain("#c0cbca"), 1, 0);
      for (const [x, y, z] of postTops(line, size / 80)) posts.push(x, y - size / 1000, z, x, floor, z); // just under the road, so no tip shows through it
    }
    const squares = gridStep(size);
    setStep(squares);
    const grid: number[] = [];
    const [west, east] = [Math.floor(bounds.low[0] / squares) * squares, Math.ceil(bounds.high[0] / squares) * squares];
    const [far, near] = [Math.floor(bounds.low[2] / squares) * squares, Math.ceil(bounds.high[2] / squares) * squares];
    for (let x = west; x <= east + 1e-6; x += squares) grid.push(x, floor, far, x, floor, near);
    for (let z = far; z <= near + 1e-6; z += squares) grid.push(west, floor, z, east, floor, z);

    const removals = [stage.add(roads), stage.add(arrows, LEAST_ARROW_M)];
    if (!mesh) removals.push(addLines(stage.world, grid, "#c9d3d2"), stage.add(shadows), addLines(stage.world, posts, real ? "#c9cbc2" : "#b3c0c1"));
    if (real) removals.push(addRealRoads(stage, mine, lines, shut));
    stage.draw();
    return () => removals.forEach((remove) => remove());
  }, [stage, mine, closed, selectedRoad, real, mesh === null]);

  useEffect(() => {
    if (!stage || !plan) return;
    const shape = emptyShape();
    const route = (points: Point[], colour: string, wide: number, lift: number) =>
      addRibbon(shape, points.map((p) => toWorld(p, centre)), plain(colour), wide, lift);
    if (!plan.same_route) route(plan.shortest.points, "#0f766e", 2.6, 0.15);
    route(plan.fastest.points, "#1f2b33", 1.7, 0.3);
    route(plan.fastest.points, "#f7bd16", 1.15, 0.45);
    const remove = stage.add(shape, real ? LEAST_ROUTE_M : undefined);
    stage.draw();
    return remove;
  }, [stage, plan, real]);

  useEffect(() => {
    if (!stage || !marks.length) return;
    const dots = marks.map(({ kind, x, y, height }) => {
      const dot = document.createElement("div");
      dot.className = "route-mark";
      dot.style.background = markColour[kind];
      const label = new CSS2DObject(dot);
      label.position.set(...toWorld([x, y, height], centre));
      stage.world.add(label);
      return label;
    });
    stage.draw();
    return () => {
      dots.forEach((dot) => dot.removeFromParent());
      stage.draw();
    };
  }, [stage, marks]);

  // The fleet's routes, then its trucks.
  useEffect(() => {
    if (!stage || !fleet) return;
    const shape = emptyShape();
    fleet.routes.forEach(({ lines, colour }, i) => {
      for (const line of lines) addRibbon(shape, line.map((p) => toWorld(p, centre)), plain(colour), Math.max(0.35, 1 - 0.3 * i), 0.02 * (i + 1));
    });
    const remove = stage.add(shape, FLEET_ROUTE_M);
    stage.draw();
    return remove;
  }, [stage, fleet?.routes]);

  const show = useRef(fleet);
  show.current = fleet;
  const trucks = useRef<Trucks3D | null>(null);
  const machines = useRef<ReturnType<typeof addMachines> | null>(null);
  const blast = useRef<ReturnType<typeof addBlast> | null>(null);
  const rocks = useRef<ReturnType<typeof addRocks> | null>(null);
  const move = useRef(() => {});
  move.current = () => {
    const [now, made] = [show.current, trucks.current];
    if (!stage || !now || !made) return;
    made.update(now.clock.time, stretch);
    machines.current?.update(now.clock.time, stretch);
    blast.current?.update(now.clock.time, stretch);
    rocks.current?.update(now.clock.time, stretch);
    stage.follow(now.picked >= 0 ? made.spot(now.picked) : null);
    stage.draw();
  };
  useEffect(() => {
    if (!stage || !fleet) return;
    const made = (trucks.current = addTrucks(stage.world.parent!, fleet.playback, centre, stage.lift.trucks));
    const stop = fleet.clock.listen(() => move.current());
    return () => {
      stop();
      made.remove();
      trucks.current = null;
      stage.follow(null);
      stage.draw();
    };
  }, [stage, fleet?.playback]);
  useEffect(() => {
    if (!stage || !fleet?.sites) return;
    const made = (machines.current = addMachines(stage.world.parent!, fleet.sites, fleet.playback, centre, stage.lift));
    move.current();
    return () => {
      made.remove();
      machines.current = null;
      stage.draw();
    };
  }, [stage, fleet?.sites, fleet?.playback]);
  useEffect(() => {
    if (!stage || !fleet?.playback.rockfalls.length) return;
    const made = (rocks.current = addRocks(stage.world.parent!, fleet.playback, centre, stage.lift.trucks));
    move.current();
    return () => {
      made.remove();
      rocks.current = null;
      stage.draw();
    };
  }, [stage, fleet?.playback]);
  useEffect(() => {
    const at = fleet?.playback.blast;
    if (!stage || !at) return;
    // Where there is no ground, one level: the height of the road closest to the blast.
    let [level, least] = [centre.height, Infinity];
    for (const road of openRoads(mine))
      for (const p of road.points) {
        const away = Math.hypot(p[0]! - at.x, p[1]! - at.y);
        if (away < least) [least, level] = [away, p[2]!];
      }
    const heightOf = (x: number, y: number) => (groundNow.current && heightAt(groundNow.current, x, y)) ?? level;
    const made = (blast.current = addBlast(stage.world.parent!, fleet.playback, centre, heightOf));
    move.current();
    return () => {
      made.remove();
      blast.current = null;
      stage.draw();
    };
  }, [stage, fleet?.playback, mesh]);
  useEffect(() => {
    if (!fleet) return;
    trucks.current?.wear(fleet.names, fleet.colours, fleet.picked, fleet.showNames);
    move.current();
  }, [stage, fleet, stretch]);
  useEffect(() => {
    if (stage && trucks.current && fleet && fleet.picked >= 0) stage.follow(trucks.current.spot(fleet.picked), true);
  }, [stage, fleet?.picked]);

  useEffect(() => {
    if (!stage) return;
    const labels = mine.places.flatMap((place) => {
      const at = mine.junctions[place.junction];
      if (!at) return [];
      const role = place.id === start ? "Start" : place.id === end ? "Finish" : null;
      const anchor = document.createElement("div");
      anchor.className = "place-anchor";
      const button = document.createElement("button");
      button.className = `place${role ? " place-used" : ""}`;
      button.title = placeName(place.id);
      button.disabled = editing;
      button.onclick = () => latest.current.onPlace(place.id);
      const name = document.createElement("span");
      name.textContent = role ? `${role}: ${placeName(place.id)}` : placeName(place.id); // never HTML
      button.append(name);
      anchor.append(button);
      button.append(waitingCount(place.id));
      const label = new CSS2DObject(anchor);
      label.position.set(...toWorld([at.x, at.y, at.height], centre));
      stage.world.add(label);
      return [label];
    });
    stage.draw();
    return () => labels.forEach((label) => label.removeFromParent());
  }, [stage, mine, start, end, editing]);

  /** Zoom towards the road near this spot on the screen, if there is one. */
  const aim = (x: number, y: number) => {
    if (!stage) return;
    const road = roadAt(stage, latest.current.mine, (p) => toWorld(p, centre), x, y, ZOOM_PX);
    const spot = groundNow.current ? groundDepth(stage, groundNow.current, centre, x, y) : null;
    const depth = spot ?? road?.depth;
    if (depth !== undefined) stage.setDepth(depth);
  };
  const zoom = (times: number) => {
    if (!stage) return;
    aim(stage.canvas.clientWidth / 2, stage.canvas.clientHeight / 2);
    stage.zoom(times);
  };

  // A click, not a drag, picks a place name or else the nearest road on the screen. Names let the
  // mouse through, so that a drag can start on one. With a keyboard they work as normal buttons.
  useEffect(() => {
    if (!stage) return;
    const { canvas } = stage;
    let from = [0, 0];
    const down = (event: PointerEvent) => { from = [event.clientX, event.clientY]; };
    const click = (event: MouseEvent) => {
      if (latest.current.editing || Math.hypot(event.clientX - from[0]!, event.clientY - from[1]!) > 5) return;
      const names = [...box.current!.querySelectorAll<HTMLButtonElement>("button.place")].reverse(); // the last one drawn is on top
      const name = names.find((button) => {
        const area = button.getBoundingClientRect();
        return event.clientX >= area.left && event.clientX <= area.right && event.clientY >= area.top && event.clientY <= area.bottom;
      });
      if (name) return name.click();
      const frame = canvas.getBoundingClientRect();
      const [x, y] = [event.clientX - frame.left, event.clientY - frame.top];
      const truck = show.current?.choosingRoad ? null : trucks.current?.pick(stage.camera, canvas, x, y) ?? null;
      if (truck !== null) return show.current?.onPick(truck);
      const road = roadAt(stage, latest.current.mine, (p) => toWorld(p, centre), x, y);
      if (road) latest.current.onRoad(road.id);
    };
    // Runs before the zoom itself, because it listens on the way down to the canvas.
    const wheel = (event: WheelEvent) => {
      const frame = canvas.getBoundingClientRect();
      aim(event.clientX - frame.left, event.clientY - frame.top);
    };
    const around = box.current!;
    around.addEventListener("wheel", wheel, { capture: true, passive: true });
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("click", click);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("click", click);
      around.removeEventListener("wheel", wheel, { capture: true });
    };
  }, [stage]);

  if (broken) return <p className="view-message">This browser cannot show 3D pictures. The map still works.</p>;
  return (
    <>
      <div ref={box} className="view-3d" role="group" aria-label={`3D view of ${mine.name}`} />
      {!mine.roads.length && <p className="view-message">There are no roads yet. Draw one on the map, then look at it here.</p>}
      <div className="view-zoom">
        <button aria-label="Zoom in" onClick={() => zoom(0.7)}>+</button>
        <button aria-label="Zoom out" onClick={() => zoom(1 / 0.7)}>−</button>
        <button aria-label="Turn to face north" title="Turn to face north" onClick={() => stage?.turnNorth()}>
          <span ref={north} className="north">N</span>
        </button>
      </div>
      <div className="view-controls">
        <Info about="this view">
          <p className="view-help">Drag to turn, right-drag to move, scroll to zoom.</p>
          <p className="view-help-touch">Drag to turn. Use two fingers to move and zoom.</p>
          {step > 0 && !(mesh && real) && <p>{!mesh && `Grid squares are ${distance(step)}. `}{!real && "Road width is not to scale from far away."}</p>}
          {mesh && <p>Ground heights are every {mesh.detail} m, from 2018 in the pit and 2023 east of it. Ground beside roads is reshaped to meet them.{look === "photo" && !photoFailed && " Photo: USDA, September 2018."}</p>}
          {real && step > 0 && <p>{widthNote(mine)}</p>}
        </Info>
        <fieldset className="choices">
          <legend>Road style{real && <Assumed things={[mine.roads.some((road) => !road.blocked && road.width == null) && "road widths"]} />}</legend>
          {[false, true].map((choice) => (
            <label key={String(choice)}>
              <input type="radio" name="road-style" checked={real === choice} onChange={() => onReal(choice)} />
              <span>{choice ? "Realistic" : "Schematic"}</span>
            </label>
          ))}
        </fieldset>
        {mine.ground === "bingham" && (
          <fieldset className="choices">
            <legend>Ground</legend>
            {(["none", "earth", "photo"] as const).map((choice) => (
              <label key={choice}>
                <input type="radio" name="ground-look" checked={look === choice} onChange={() => onLook(choice)} />
                <span>{choice === "none" ? "None" : choice === "earth" ? "Earth" : "Photo"}</span>
              </label>
            ))}
          </fieldset>
        )}
        <div aria-live="polite">
          {groundNote === "loading" && <p>{mesh ? "Adding more detail…" : "Loading the ground…"}</p>}
          {groundNote === "failed" && <p>The ground could not be loaded. <button className="quiet-button" onClick={() => setTries(tries + 1)}>Try again</button></p>}
          {photoFailed && <p>The photo could not be loaded, so earth colours are shown.</p>}
        </div>
        <label>
          Height stretch: {stretch === 1 ? "none" : `${stretch} times`}
          <input type="range" min={1} max={MOST_STRETCH} step={0.5} value={stretch} onChange={(event) => setStretch(Number(event.target.value))} />
        </label>
        <div className="buttons">
          <button className="quiet-button" onClick={() => lookAll(FROM_SOUTH)}>Reset view</button>
          <button className="quiet-button" onClick={() => lookAll(FROM_ABOVE)}>From above</button>
        </div>
        {(!own || mine.ground === "bingham") && (
          <p>
            Roads © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Heights: USGS 3DEP
            {look === "photo" && !photoFailed && ". Photo: USDA NAIP, Farm Service Agency"}
          </p>
        )}
      </div>
    </>
  );
}

/** Says how much of what is shown was measured. */
function widthNote(mine: MineMap): string {
  const open = mine.roads.filter((road) => !road.blocked);
  const given = open.filter((road) => road.width != null).length;
  const rule = `the least a Cat 777 needs: ${ruleWidth(true).toFixed(1)} m one way, ${ruleWidth(false).toFixed(1)} m two ways`;
  if (given === open.length) return "Roads have the widths set on the map.";
  return `${given ? `${open.length - given} of ${open.length} road widths are` : "Road widths are"} assumed, at ${rule}.`;
}

const openRoads = (mine: MineMap) => {
  const open = mine.roads.filter((road) => !road.blocked);
  return open.length ? open : mine.roads;
};

function makeStage(box: HTMLDivElement, centreNow: () => Centre, linesNow: () => Spot3[][], onTurn: (radians: number) => void, onLost: () => void): { stage: Stage; remove: () => void } {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.setClearColor("#dfe5e4");
  const names = new CSS2DRenderer();
  names.domElement.className = "view-names";
  const canvas = renderer.domElement;
  box.append(canvas, names.domElement);

  const scene = new THREE.Scene();
  const world = new THREE.Group();
  scene.add(world);
  const camera = new THREE.PerspectiveCamera(VIEW_ANGLE, 1, 1, 1000);
  const controls = new OrbitControls(camera, canvas);
  controls.maxPolarAngle = Math.PI * 0.49; // never from under the ground
  controls.minDistance = 40;
  controls.zoomToCursor = true;
  // A weak graphics chip can run out of memory. The view then starts again with lighter ground.
  const lost = (event: Event) => {
    event.preventDefault();
    onLost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  canvas.tabIndex = 0; // arrow keys move, and shift with an arrow key turns
  canvas.setAttribute("aria-label", "Arrow keys move the view. Hold Shift to turn it.");
  controls.listenToKeyEvents(canvas);

  const sun = new THREE.DirectionalLight(SUN, SUN_LIGHT);
  sun.position.set(...SUN_FROM);
  scene.add(sun, new THREE.HemisphereLight(SKY, SOIL, SKY_LIGHT));

  type Entry = { shape: Shape3; geometry: THREE.BufferGeometry; least: number };
  const shapes = new Set<Entry>();
  const tanY = Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2));
  let height = 1;
  let pixels = 0; // the width in metres that looks ROAD_PX wide, as last drawn
  let waiting = 0;

  const fitWidth = ({ shape, geometry, least }: Entry) => {
    (geometry.getAttribute("position") as THREE.BufferAttribute).copyArray(cornersAt(shape, Math.max(least, pixels))).needsUpdate = true;
  };

  let ground: Ground | null = null;
  let mesh: GroundMesh | null = null;
  let trianglePx = TRIANGLE_PX;
  let isSlow = slowWatcher();
  const lift = { flat: { value: 0 }, real: { value: 0 }, trucks: { value: 0 } };
  let following = false;

  /** The ground's height below the viewer, in the picture's own metres. */
  const groundBelow = () => {
    if (!ground) return null;
    const centre = centreNow();
    const height = heightAt(ground, camera.position.x + centre.x, centre.y - camera.position.z);
    return height === null ? null : (height - centre.height) * world.scale.y;
  };

  // Draws only when something changed, to spare the battery.
  const draw = () => {
    waiting ||= requestAnimationFrame((now) => {
      waiting = 0;
      // Nothing nearer than "near" is drawn, so the viewer must stay well above that or the ground is cut open.
      camera.near = camera.position.distanceTo(controls.target) / 100;
      const [below, room] = [groundBelow(), Math.max(EYE_M, 3 * camera.near)];
      if (below !== null && camera.position.y < below + room) {
        camera.position.y = below + room;
        camera.lookAt(controls.target);
      }
      const away = camera.position.distanceTo(controls.target);
      camera.far = Math.max(away * 20, ground ? 30000 : 0);
      camera.updateProjectionMatrix();
      const wanted = (ROAD_PX * 2 * away * tanY) / height;
      if (Math.abs(wanted - pixels) > pixels * 0.03) {
        pixels = wanted;
        shapes.forEach(fitWidth);
      }
      lift.flat.value = ground ? 3 + 1.5 * wanted : 0;
      lift.real.value = ground ? 0.3 * wanted : 0;
      lift.trucks.value = lift.flat.value + 1.5; // over the routes, which are drawn over the roads
      if (mesh) {
        if (isSlow(now)) trianglePx = Math.min(ROUGHEST_PX, trianglePx * 2);
        mesh.refresh(camera, world.scale.y, height / (2 * tanY), trianglePx);
      }
      onTurn(controls.getAzimuthalAngle());
      renderer.render(scene, camera);
      names.render(scene, camera);
    });
  };
  controls.addEventListener("change", draw);

  const look = (from: THREE.Vector3) => {
    const lines = linesNow().map((line) => line.map(([x, y, z]): Spot3 => [x, y * world.scale.y, z]));
    const { low, high } = lines.length ? boundsOf(lines) : { low: [-500, 0, -500], high: [500, 0, 500] };
    const target = new THREE.Vector3().addVectors(new THREE.Vector3(...low), new THREE.Vector3(...high)).multiplyScalar(0.5);
    const towards = from.clone().normalize();
    const right = new THREE.Vector3(0, 1, 0).cross(towards).normalize();
    const up = towards.clone().cross(right);
    const away = fitDistance(lines.flat(), target.toArray(), towards.toArray(), right.toArray(), up.toArray(), tanY * camera.aspect, tanY);
    const room = lines.length ? Math.max(100, away * 1.12) : 2000;
    controls.maxDistance = room * 6;
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(towards, room);
    controls.update();
    draw();
  };

  let first = true;
  let nearSoon: THREE.Vector3 | null = null; // a truck picked before the view had a size
  const resize = new ResizeObserver(() => {
    const [wide, high] = [box.clientWidth, box.clientHeight];
    if (!wide || !high) return;
    height = high;
    renderer.setSize(wide, high);
    names.setSize(wide, high);
    camera.aspect = wide / high;
    if (first) look(FROM_SOUTH);
    first = false;
    if (nearSoon) stage.follow(nearSoon, true);
    nearSoon = null;
    draw();
  });
  resize.observe(box);

  const stage: Stage = {
    world, draw, look, camera, canvas, lift,
    detail: deviceDetail(renderer),
    setGround: (newGround, newMesh) => {
      [ground, mesh] = [newGround, newMesh];
      trianglePx = TRIANGLE_PX;
      isSlow = slowWatcher();
      draw();
    },
    zoom: (times) => {
      const line = camera.position.clone().sub(controls.target);
      line.setLength(THREE.MathUtils.clamp(line.length() * times, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(line);
      controls.update();
      draw();
    },
    follow: (at, near) => {
      following = at !== null;
      controls.zoomToCursor = !following;
      if (first && near) nearSoon = at;
      if (!at || first) return;
      const line = camera.position.clone().sub(controls.target);
      if (near && line.length() > FOLLOW_M * 3) line.setLength(FOLLOW_M);
      controls.target.copy(at);
      camera.position.copy(at).add(line);
      controls.update();
      draw();
    },
    setDepth: (metres) => {
      if (following) return; // the truck stays in the middle
      // The point looked at moves along the line of sight, so the picture stays the same.
      const depth = THREE.MathUtils.clamp(metres, controls.minDistance, controls.maxDistance);
      controls.target.copy(camera.position).addScaledVector(camera.getWorldDirection(new THREE.Vector3()), depth);
    },
    turnNorth: () => {
      const line = camera.position.clone().sub(controls.target);
      line.set(0, line.y, Math.hypot(line.x, line.z));
      camera.position.copy(controls.target).add(line);
      controls.update();
      draw();
    },
    stretch: (times) => {
      // Keep looking at the same part of the mine as it grows taller.
      const rise = controls.target.y * (times / world.scale.y - 1);
      world.scale.y = times;
      controls.target.y += rise;
      camera.position.y += rise;
      controls.update();
      draw();
    },
    add: (shape, least = LEAST_WIDTH_M) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(cornersAt(shape, Math.max(least, pixels)), 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(shape.colour, 3));
      geometry.setIndex(shape.index);
      const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      liftTowardsEye(material, lift.flat);
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false; // its size changes with the zoom
      const entry = { shape, geometry, least };
      shapes.add(entry);
      world.add(mesh);
      return () => {
        shapes.delete(entry);
        world.remove(mesh);
        geometry.dispose();
        material.dispose();
        draw();
      };
    },
  };
  const remove = () => {
    cancelAnimationFrame(waiting);
    resize.disconnect();
    controls.dispose();
    canvas.removeEventListener("webglcontextlost", lost);
    renderer.dispose();
    renderer.forceContextLoss(); // browsers allow only a few 3D pictures at once
    box.replaceChildren();
  };
  return { stage, remove };
}

function addLines(world: THREE.Group, corners: number[], colour: string): () => void {
  const geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(corners, 3));
  const material = new THREE.LineBasicMaterial({ color: colour });
  const lines = new THREE.LineSegments(geometry, material);
  world.add(lines);
  return () => {
    world.remove(lines);
    geometry.dispose();
    material.dispose();
  };
}

/** Every road for trucks at its true width. Returns how to remove them. */
function addRealRoads(stage: Stage, mine: MineMap, lines: Map<string, Spot3[]>, shut: Set<string>): () => void {
  const open = mine.roads.filter((road) => !road.blocked);
  const roadLines = new Map(open.map((road) => [road.id, roadLine(lines.get(road.id)!)]));
  const ends = new Map<string, { id: string; next: Spot3 }[]>(); // the roads at each junction, and their next point
  for (const road of open) {
    const line = roadLines.get(road.id)!;
    for (const [junction, next] of [[road.from, line[1]], [road.to, line.at(-2)]] as const)
      if (next) ends.set(junction, [...(ends.get(junction) ?? []), { id: road.id, next }]);
  }
  /** Where the road goes on, when exactly one other road meets it there. */
  const onward = (junction: string, id: string) => {
    const there = ends.get(junction) ?? [];
    return there.length === 2 ? there.find((end) => end.id !== id)?.next : undefined;
  };
  const real = open.map((road) => {
    const line = roadLines.get(road.id)!;
    return { road, id: road.id, line, width: widthOf(road), steps: joinedSteps(line, onward(road.from, road.id), onward(road.to, road.id)) };
  });
  const onRoad = surfaceFinder(real);
  const [oneLane, twoLanes, patches, earth] = [emptyMesh(), emptyMesh(), emptyMesh(), emptyMesh()];
  const widest = new Map<string, { at: Spot3; width: number }>(); // at each junction
  for (const shape of real) {
    const { road, line, width } = shape;
    addSurface(road.one_way ? oneLane : twoLanes, shape, rgb(shut.has(road.id) ? "#d4705f" : "#d6cebd"));
    addSides(earth, shape, BERM, rgb("#977d57"), onRoad);
    for (const [junction, at] of [[road.from, line[0]!], [road.to, line.at(-1)!]] as const)
      if ((widest.get(junction)?.width ?? 0) < width) widest.set(junction, { at, width });
  }
  for (const { at, width } of widest.values()) addPatch(patches, at, width, rgb("#d6cebd"), 0.06);

  // Wheel paths for a truck in the middle of each lane, at the widths the rule gives.
  const wheel = (TRUCK_WIDTH_M * 0.33) / ruleWidth(false); // assumed: how far the wheels are from the truck's middle
  const removals = [
    addMesh(stage, oneLane, gravelPicture([0.5 - wheel * 1.75, 0.5 + wheel * 1.75], 0.08)),
    addMesh(stage, twoLanes, gravelPicture([0.25 - wheel, 0.25 + wheel, 0.75 - wheel, 0.75 + wheel], 0.045)),
    addMesh(stage, patches, gravelPicture([], 1)),
    addMesh(stage, earth, null),
  ];
  return () => removals.forEach((remove) => remove());
}

function gravelPicture(tracks: number[], trackWidth: number): THREE.Texture {
  const size = 128;
  const grey = gravel(tracks, trackWidth, size, size);
  const pixels = new Uint8Array(size * size * 4).fill(255);
  grey.forEach((level, i) => pixels.fill(level, i * 4, i * 4 + 3));
  const picture = new THREE.DataTexture(pixels, size, size);
  picture.colorSpace = THREE.SRGBColorSpace;
  picture.wrapT = THREE.RepeatWrapping;
  picture.magFilter = THREE.LinearFilter;
  picture.minFilter = THREE.LinearMipmapLinearFilter;
  picture.generateMipmaps = true;
  picture.anisotropy = 8;
  picture.needsUpdate = true;
  return picture;
}

function addMesh({ world, lift }: Stage, mesh: Mesh3, picture: THREE.Texture | null): () => void {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(mesh.at, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(mesh.colour, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(mesh.uv, 2));
  geometry.setIndex(mesh.index);
  geometry.computeVertexNormals();
  const material = new THREE.MeshLambertMaterial({ vertexColors: true, map: picture, side: THREE.DoubleSide });
  liftTowardsEye(material, lift.real);
  const solid = new THREE.Mesh(geometry, material);
  world.add(solid);
  return () => {
    world.remove(solid);
    geometry.dispose();
    material.dispose();
    picture?.dispose();
  };
}

/** How far in front of the viewer the ground is, at a spot on the screen. */
function groundDepth({ camera, canvas, world }: Stage, ground: Ground, centre: Centre, x: number, y: number): number | null {
  const sight = new THREE.Vector3((x / canvas.clientWidth) * 2 - 1, 1 - (y / canvas.clientHeight) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
  const stretch = world.scale.y;
  const from: Spot3 = [camera.position.x + centre.x, centre.y - camera.position.z, camera.position.y / stretch + centre.height];
  const away = sightMeets(ground, from, [sight.x, -sight.z, sight.y / stretch], 30000);
  return away === null ? null : away * sight.dot(camera.getWorldDirection(new THREE.Vector3()));
}

/**
 * The road drawn closest to a spot on the screen, and how far in front of the viewer it is. Null when none is near.
 * Close up, its whole width counts, not only the line along its middle.
 */
function roadAt(stage: Stage, mine: MineMap, place: (point: Point) => Spot3, x: number, y: number, reach = CLICK_PX): { id: string; depth: number } | null {
  const { camera, canvas, world } = stage;
  const at = new THREE.Vector3();
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const metre = canvas.clientHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // pixels for 1 m, seen from 1 m away
  let best: { id: string; gap: number; depth: number } | null = null;
  for (const road of mine.roads) {
    let last: [number, number, number] | null = null;
    for (const point of road.points) {
      at.set(...place(point));
      at.y *= world.scale.y;
      const depth = forward.dot(at) - forward.dot(camera.position);
      at.project(camera);
      const now: [number, number, number] | null = Math.abs(at.z) > 1 ? null : [((at.x + 1) / 2) * canvas.clientWidth, ((1 - at.y) / 2) * canvas.clientHeight, depth];
      if (last && now) {
        const [dx, dy] = [now[0] - last[0], now[1] - last[1]];
        const square = dx * dx + dy * dy;
        const t = square ? Math.max(0, Math.min(1, ((x - last[0]) * dx + (y - last[1]) * dy) / square)) : 0;
        const gap = Math.hypot(last[0] + dx * t - x, last[1] + dy * t - y);
        const away = last[2] + (now[2] - last[2]) * t;
        if (gap <= Math.max(reach, (metre * widthOf(road)) / 2 / away) && (!best || gap < best.gap)) best = { id: road.id, gap, depth: away };
      }
      last = now;
    }
  }
  return best;
}
