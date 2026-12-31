// Draws the moving trucks in the 3D view: a true-size truck close up, and a dot when it would be too small to see.

import * as THREE from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";

import { liftTowardsEye } from "./lift";
import { stateAt, type Playback } from "./playback";
import type { Centre } from "./roads3d";
import { bodyShape, chassis, HINGE, ROCK_BASE, rockShape, TIP_ANGLE } from "./truckmodel";
import { LENGTH_M } from "./trucksize";

const DOT_PX = 13;
const [DOT_FADES_PX, DOT_GONE_PX] = [14, 34]; // how long the truck looks while its dot shrinks away
const CLICK_PX = 14;

export interface Trucks3D {
  update: (time: number, stretch: number) => void;
  wear: (names: string[], colours: string[], picked: number, showNames: boolean) => void;
  /** Where a truck's middle is in the picture. */
  spot: (truck: number) => THREE.Vector3;
  pick: (camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, x: number, y: number) => number | null;
  remove: () => void;
}

export function addTrucks(scene: THREE.Object3D, playback: Playback, centre: Centre, lift: THREE.IUniform<number>): Trucks3D {
  const count = playback.trucks.length;
  const group = new THREE.Group();
  scene.add(group);
  const metal = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  liftTowardsEye(metal, lift);
  const [base, body, rock] = [chassis(), bodyShape(), rockShape()].map((shape) => {
    const mesh = new THREE.InstancedMesh(shape, metal, count);
    mesh.frustumCulled = false; // the trucks are spread over the mine
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(mesh);
    return mesh;
  }) as unknown as [THREE.InstancedMesh, THREE.InstancedMesh, THREE.InstancedMesh];

  const dots = new THREE.BufferGeometry();
  const at = new THREE.BufferAttribute(new Float32Array(count * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const paint = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
  const kind = new THREE.BufferAttribute(new Float32Array(count * 2), 2).setUsage(THREE.DynamicDrawUsage); // loaded, picked
  dots.setAttribute("position", at).setAttribute("paint", paint).setAttribute("kind", kind);
  const uniforms = { lift, scale: { value: 1 }, sharp: { value: 1 } };
  const dotPaint = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    vertexShader: `
      uniform float lift; uniform float scale; uniform float sharp;
      attribute vec3 paint; attribute vec2 kind;
      varying vec3 vPaint; varying vec2 vKind;
      void main() {
        vec4 seen = modelViewMatrix * vec4(position, 1.0);
        float away = length(seen.xyz);
        float looks = ${LENGTH_M.toFixed(3)} * scale / away;
        gl_PointSize = ${DOT_PX.toFixed(1)} * sharp * (1.0 + 0.5 * kind.y) * (1.0 - smoothstep(${DOT_FADES_PX.toFixed(1)}, ${DOT_GONE_PX.toFixed(1)}, looks));
        gl_Position = projectionMatrix * vec4(seen.xyz * max(0.5, 1.0 - (lift * 2.0 + 15.0) / away), 1.0);
        if (gl_PointSize < 1.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        vPaint = paint; vKind = kind;
      }`,
    fragmentShader: `
      varying vec3 vPaint; varying vec2 vKind;
      void main() {
        float r = length(gl_PointCoord - 0.5) * 2.0;
        if (r > 1.0) discard;
        vec3 ink = vec3(0.014, 0.024, 0.033);
        vec3 colour = r > 0.76 ? ink : vPaint;
        if (vKind.x < 0.5 && r < 0.4) colour = vec3(1.0);
        gl_FragColor = vec4(colour, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(dots, dotPaint);
  points.frustumCulled = false;
  points.renderOrder = 1;
  points.onBeforeRender = (renderer, _scene, camera) => {
    const height = renderer.domElement.clientHeight;
    uniforms.scale.value = height / (2 * Math.tan(THREE.MathUtils.degToRad((camera as THREE.PerspectiveCamera).fov / 2)));
    uniforms.sharp.value = renderer.getPixelRatio();
  };
  group.add(points);

  const labels = playback.trucks.map(() => {
    const box = document.createElement("div");
    box.className = "truck-name";
    const label = new CSS2DObject(box);
    label.center.set(0.5, 1.7);
    label.visible = false;
    group.add(label);
    return label;
  });

  const [forward, right, up, place] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Matrix4()];
  const [turned, moved, part] = [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()];
  const middle = new THREE.Vector3();
  let picked = -1;
  let named = false;

  return {
    update: (time, stretch) => {
      playback.trucks.forEach((truck, i) => {
        const s = stateAt(truck, time, playback.timing);
        forward.set(s.east, s.climb * stretch, -s.north).normalize();
        right.set(0, 1, 0).cross(forward).normalize(); // the truck's left, which is +x while the nose is +z
        up.copy(forward).cross(right);
        middle.set(s.x - centre.x, (s.height - centre.height) * stretch, centre.y - s.y);
        place.makeBasis(right, up, forward).setPosition(middle);
        base.setMatrixAt(i, place);
        turned.makeRotationX(-TIP_ANGLE * s.tip);
        moved.copy(place).multiply(part.makeTranslation(HINGE.x, HINGE.y, HINGE.z)).multiply(turned);
        body.setMatrixAt(i, moved);
        const full = Math.max(0.001, s.fill);
        moved.multiply(part.makeTranslation(ROCK_BASE.x, ROCK_BASE.y, ROCK_BASE.z));
        moved.multiply(part.makeScale(Math.min(1, 0.55 + 0.45 * full) * (s.fill ? 1 : 0.001), full, Math.min(1, 0.55 + 0.45 * full)));
        rock.setMatrixAt(i, moved);
        at.setXYZ(i, middle.x, middle.y + 2, middle.z);
        kind.setXY(i, s.fill >= 0.5 ? 1 : 0, i === picked ? 1 : 0);
        labels[i]!.position.set(middle.x, middle.y + 5, middle.z);
        const broken = s.doing === "broken down"; // always named, with "broken down" after it
        labels[i]!.visible = broken || named || i === picked;
        labels[i]!.element.classList.toggle("broken", broken);
      });
      for (const mesh of [base, body, rock]) mesh.instanceMatrix.needsUpdate = true;
      at.needsUpdate = kind.needsUpdate = true;
    },
    wear: (names, colours, nowPicked, showNames) => {
      picked = nowPicked;
      named = showNames;
      const colour = new THREE.Color();
      const plain = new THREE.Color("#ffffff");
      colours.forEach((hex, i) => {
        colour.set(hex);
        base.setColorAt(i, colour);
        body.setColorAt(i, colour);
        rock.setColorAt(i, plain);
        paint.setXYZ(i, colour.r, colour.g, colour.b);
        kind.setY(i, i === picked ? 1 : 0);
        labels[i]!.element.textContent = names[i]!; // never HTML
      });
      for (const mesh of [base, body, rock]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      paint.needsUpdate = kind.needsUpdate = true;
    },
    spot: (truck) => new THREE.Vector3(at.getX(truck), at.getY(truck), at.getZ(truck)),
    pick: (camera, canvas, x, y) => {
      let best: { truck: number; gap: number } | null = null;
      const seen = new THREE.Vector3();
      for (let i = 0; i < count; i++) {
        seen.set(at.getX(i), at.getY(i), at.getZ(i));
        const away = camera.position.distanceTo(seen);
        const looks = (LENGTH_M * canvas.clientHeight) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * away);
        seen.project(camera);
        if (Math.abs(seen.z) > 1) continue;
        const gap = Math.hypot(((seen.x + 1) / 2) * canvas.clientWidth - x, ((1 - seen.y) / 2) * canvas.clientHeight - y);
        if (gap <= Math.max(CLICK_PX, looks / 2) && (!best || gap < best.gap)) best = { truck: i, gap };
      }
      return best?.truck ?? null;
    },
    remove: () => {
      group.removeFromParent();
      labels.forEach((label) => label.element.remove());
      for (const mesh of [base, body, rock]) {
        mesh.geometry.dispose();
        mesh.dispose();
      }
      metal.dispose();
      dots.dispose();
      dotPaint.dispose();
    },
  };
}
