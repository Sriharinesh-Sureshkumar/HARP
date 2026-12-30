import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";

import type { MineMap, Plan, Point } from "./api";
import { distance, HEIGHT_COLOURS, heightRange, placeName } from "./format";
import {
  addArrow, addDisc, addRibbon, boundsOf, centreOf, cornersAt, emptyShape, fitDistance, gridStep, postTops, toWorld,
  type Shape3, type Spot3,
} from "./roads3d";

interface Props {
  mine: MineMap;
  own: boolean; // the user's map, not Bingham Canyon
  editing: boolean;
  plan: Plan | null;
  closed: string[];
  start: string;
  end: string;
  selectedRoad: string | null;
  onRoad: (id: string) => void;
  onPlace: (id: string) => void;
}

const ROAD_PX = 5; // how wide a road looks at the middle of the view
const LEAST_WIDTH_M = 10; // close up, roads stop getting thinner than this
const CLICK_PX = 12;
const MOST_STRETCH = 5;
const VIEW_ANGLE = 40; // degrees, top to bottom
const FROM_SOUTH = new THREE.Vector3(0, Math.sin(0.6), Math.cos(0.6)); // looking north, 34 degrees down
const FROM_ABOVE = new THREE.Vector3(0, 1, 0.001); // not exactly above, so that north stays at the top

const rgb = (hex: string): Spot3 => new THREE.Color(hex).toArray() as Spot3;
const plain = (hex: string) => {
  const colour = rgb(hex);
  return () => colour;
};

/** Everything that lives outside React: the picture, the camera and the things drawn in it. */
interface Stage {
  world: THREE.Group; // what the height stretch acts on
  draw: () => void;
  look: (from: THREE.Vector3) => void;
  zoom: (times: number) => void;
  turnNorth: () => void;
  stretch: (times: number) => void;
  add: (shape: Shape3) => () => void; // returns how to remove it
  camera: THREE.PerspectiveCamera;
  canvas: HTMLCanvasElement;
}

export default function MineView3D({ mine, own, editing, plan, closed, start, end, selectedRoad, onRoad, onPlace }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const north = useRef<HTMLSpanElement>(null);
  const [stage, setStage] = useState<Stage | null>(null);
  const [broken, setBroken] = useState(false);
  const [stretch, setStretch] = useState(1);
  const [centre] = useState(() => centreOf(mine.roads)); // stays put, so that edits do not move the view
  const [step, setStep] = useState(0);
  const latest = useRef({ mine, onRoad, onPlace, editing });
  latest.current = { mine, onRoad, onPlace, editing };

  useEffect(() => {
    try {
      const made = makeStage(box.current!, () => openRoads(latest.current.mine).map((r) => r.points.map((p) => toWorld(p, centre))),
        (turn) => { if (north.current) north.current.style.transform = `rotate(${turn}rad)`; });
      setStage(made.stage);
      return made.remove;
    } catch {
      setBroken(true); // no graphics support
    }
  }, []);

  useEffect(() => stage?.stretch(stretch), [stage, stretch]);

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
    const shadows = emptyShape();
    const posts: number[] = [];
    for (const road of mine.roads) {
      const line = lines.get(road.id)!;
      const wide = road.blocked ? 0.35 : 1;
      const paint = road.blocked ? plain("#9aa8ac") : shut.has(road.id) ? plain("#a8322a") : byHeight;
      if (road.id === selectedRoad) addRibbon(roads, line, plain("#ffffff"), 3.5, -0.2);
      addRibbon(roads, line, paint, wide);
      for (const at of [line[0]!, line.at(-1)!]) addDisc(roads, at, paint, wide);
      if (road.one_way && !road.blocked) addArrow(roads, line, plain("#1f2b33"), 1, 0.6);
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

    const removals = [
      addLines(stage.world, grid, "#c9d3d2"), stage.add(shadows), addLines(stage.world, posts, "#b3c0c1"), stage.add(roads),
    ];
    stage.draw();
    return () => removals.forEach((remove) => remove());
  }, [stage, mine, closed, selectedRoad]);

  useEffect(() => {
    if (!stage || !plan) return;
    const shape = emptyShape();
    const route = (points: Point[], colour: string, wide: number, lift: number) =>
      addRibbon(shape, points.map((p) => toWorld(p, centre)), plain(colour), wide, lift);
    if (!plan.same_route) route(plan.shortest.points, "#0f766e", 2.6, 0.15);
    route(plan.fastest.points, "#1f2b33", 1.7, 0.3);
    route(plan.fastest.points, "#f7bd16", 1.15, 0.45);
    const remove = stage.add(shape);
    stage.draw();
    return remove;
  }, [stage, plan]);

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
      const label = new CSS2DObject(anchor);
      label.position.set(...toWorld([at.x, at.y, at.height], centre));
      stage.world.add(label);
      return [label];
    });
    stage.draw();
    return () => labels.forEach((label) => label.removeFromParent());
  }, [stage, mine, start, end, editing]);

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
      const id = roadAt(stage, latest.current.mine, (p) => toWorld(p, centre), event.clientX - frame.left, event.clientY - frame.top);
      if (id !== null) latest.current.onRoad(id);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("click", click);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("click", click);
    };
  }, [stage]);

  if (broken) return <p className="view-message">This browser cannot show 3D pictures. The map still works.</p>;
  return (
    <>
      <div ref={box} className="view-3d" role="group" aria-label={`3D view of ${mine.name}`} />
      {!mine.roads.length && <p className="view-message">There are no roads yet. Draw one on the map, then look at it here.</p>}
      <div className="view-zoom">
        <button aria-label="Zoom in" onClick={() => stage?.zoom(0.7)}>+</button>
        <button aria-label="Zoom out" onClick={() => stage?.zoom(1 / 0.7)}>−</button>
        <button aria-label="Turn to face north" title="Turn to face north" onClick={() => stage?.turnNorth()}>
          <span ref={north} className="north">N</span>
        </button>
      </div>
      <div className="view-controls">
        <label>
          Height stretch: {stretch === 1 ? "none" : `${stretch} times`}
          <input type="range" min={1} max={MOST_STRETCH} step={0.5} value={stretch} onChange={(event) => setStretch(Number(event.target.value))} />
        </label>
        <div className="buttons">
          <button className="quiet-button" onClick={() => stage?.look(FROM_SOUTH)}>Reset view</button>
          <button className="quiet-button" onClick={() => stage?.look(FROM_ABOVE)}>From above</button>
        </div>
        {step > 0 && <p>Grid squares are {distance(step)}. Road width is not to scale.</p>}
        <p className="view-help">Drag to turn, right-drag to move, scroll to zoom.</p>
        <p className="view-help-touch">Drag to turn. Use two fingers to move and zoom.</p>
        {!own && (
          <p>
            Roads © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>. Heights: USGS 3DEP
          </p>
        )}
      </div>
    </>
  );
}

const openRoads = (mine: MineMap) => {
  const open = mine.roads.filter((road) => !road.blocked);
  return open.length ? open : mine.roads;
};

function makeStage(box: HTMLDivElement, linesNow: () => Spot3[][], onTurn: (radians: number) => void): { stage: Stage; remove: () => void } {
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
  canvas.tabIndex = 0; // arrow keys move, and shift with an arrow key turns
  canvas.setAttribute("aria-label", "Arrow keys move the view. Hold Shift to turn it.");
  controls.listenToKeyEvents(canvas);

  const shapes = new Set<{ shape: Shape3; geometry: THREE.BufferGeometry }>();
  const tanY = Math.tan(THREE.MathUtils.degToRad(VIEW_ANGLE / 2));
  let height = 1;
  let width = 0; // of a road, in metres, as last drawn
  let waiting = 0;

  const fitWidth = ({ shape, geometry }: { shape: Shape3; geometry: THREE.BufferGeometry }) => {
    (geometry.getAttribute("position") as THREE.BufferAttribute).copyArray(cornersAt(shape, width)).needsUpdate = true;
  };
  const roadWidth = () => Math.max(LEAST_WIDTH_M, (ROAD_PX * 2 * camera.position.distanceTo(controls.target) * tanY) / height);

  // Draws only when something changed, to spare the battery.
  const draw = () => {
    waiting ||= requestAnimationFrame(() => {
      waiting = 0;
      const away = camera.position.distanceTo(controls.target);
      camera.near = away / 100;
      camera.far = away * 20;
      camera.updateProjectionMatrix();
      const wanted = roadWidth();
      if (Math.abs(wanted - width) > width * 0.03) {
        width = wanted;
        shapes.forEach(fitWidth);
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
  const resize = new ResizeObserver(() => {
    const [wide, high] = [box.clientWidth, box.clientHeight];
    if (!wide || !high) return;
    height = high;
    renderer.setSize(wide, high);
    names.setSize(wide, high);
    camera.aspect = wide / high;
    if (first) look(FROM_SOUTH);
    first = false;
    draw();
  });
  resize.observe(box);

  const stage: Stage = {
    world, draw, look, camera, canvas,
    zoom: (times) => {
      const line = camera.position.clone().sub(controls.target);
      line.setLength(THREE.MathUtils.clamp(line.length() * times, controls.minDistance, controls.maxDistance));
      camera.position.copy(controls.target).add(line);
      controls.update();
      draw();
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
    add: (shape) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute("position", new THREE.BufferAttribute(cornersAt(shape, width), 3));
      geometry.setAttribute("color", new THREE.Float32BufferAttribute(shape.colour, 3));
      geometry.setIndex(shape.index);
      const material = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false; // its size changes with the zoom
      const entry = { shape, geometry };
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

/** The road drawn closest to a spot on the screen, or null when none is near. */
function roadAt(stage: Stage, mine: MineMap, place: (point: Point) => Spot3, x: number, y: number): string | null {
  const { camera, canvas, world } = stage;
  const at = new THREE.Vector3();
  let best: { id: string; gap: number } | null = null;
  for (const road of mine.roads) {
    let last: [number, number] | null = null;
    for (const point of road.points) {
      at.set(...place(point));
      at.y *= world.scale.y;
      at.project(camera);
      const now: [number, number] | null = Math.abs(at.z) > 1 ? null : [((at.x + 1) / 2) * canvas.clientWidth, ((1 - at.y) / 2) * canvas.clientHeight];
      if (last && now) {
        const [dx, dy] = [now[0] - last[0], now[1] - last[1]];
        const square = dx * dx + dy * dy;
        const t = square ? Math.max(0, Math.min(1, ((x - last[0]) * dx + (y - last[1]) * dy) / square)) : 0;
        const gap = Math.hypot(last[0] + dx * t - x, last[1] + dy * t - y);
        if (gap <= CLICK_PX && (!best || gap < best.gap)) best = { id: road.id, gap };
      }
      last = now;
    }
  }
  return best?.id ?? null;
}
