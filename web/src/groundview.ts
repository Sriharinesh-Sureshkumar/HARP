// Loads the ground for this device and draws it. The sums are in ground.ts.

import * as THREE from "three";

import { detailFor, stepFor, tileTriangles, type Detail } from "./ground";
import type { GroundJob, MadeGround } from "./groundworker";
import largePhoto from "./ground/photo_4480.jpg";
import mediumPhoto from "./ground/photo_2240.jpg";
import smallPhoto from "./ground/photo_1120.jpg";

const PHOTOS: Record<Detail, string> = { 5: largePhoto, 10: mediumPhoto, 20: smallPhoto };

export type GroundLook = "none" | "earth" | "photo";

export function deviceDetail(renderer: THREE.WebGLRenderer): Detail {
  // Not every browser gives these. detailFor() then assumes a normal computer.
  const says = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean; effectiveType?: string } };
  return detailFor({
    memoryGb: says.deviceMemory, cores: says.hardwareConcurrency, touch: window.matchMedia("(pointer: coarse)").matches,
    saveData: says.connection?.saveData, network: says.connection?.effectiveType, largestPicture: renderer.capabilities.maxTextureSize,
  });
}

/** Prepares the ground in the background. Stops at once when "stop" is used. */
export function makeGround(job: GroundJob, stop: AbortSignal): Promise<MadeGround> {
  return new Promise((done, failed) => {
    const worker = new Worker(new URL("./groundworker.ts", import.meta.url), { type: "module" });
    const end = () => worker.terminate();
    stop.addEventListener("abort", end);
    worker.onmessage = (event: MessageEvent<MadeGround | { problem: string }>) => {
      end();
      if ("problem" in event.data) failed(new Error(event.data.problem));
      else done(event.data);
    };
    worker.onerror = () => {
      end();
      failed(new Error("The ground could not be prepared."));
    };
    worker.postMessage(job);
  });
}

export async function loadPhoto(detail: Detail): Promise<THREE.Texture> {
  const photo = await new THREE.TextureLoader().loadAsync(PHOTOS[detail]);
  photo.colorSpace = THREE.SRGBColorSpace;
  photo.anisotropy = 8;
  return photo;
}

export interface GroundMesh {
  group: THREE.Group;
  /** Choose how simply each tile is drawn, from how far away it is. */
  refresh: (camera: THREE.PerspectiveCamera, stretch: number, pixelsPerMetre: number, pixels: number) => void;
  wear: (photo: THREE.Texture | null) => void; // null: earth colours
  remove: () => void;
}

export function groundMesh({ cells, tiles, ground, earth }: MadeGround): GroundMesh {
  const group = new THREE.Group();
  const triangles = new Map<number, THREE.BufferAttribute>(); // shared by every tile
  const most = Math.min(8, cells);
  for (let step = 1; step <= most; step *= 2) triangles.set(step, new THREE.BufferAttribute(new Uint16Array(tileTriangles(cells, step)), 1));
  const bare = new THREE.DataTexture(earth, ground.columns, ground.rows);
  bare.colorSpace = THREE.SRGBColorSpace;
  bare.magFilter = THREE.LinearFilter;
  bare.minFilter = THREE.LinearMipmapLinearFilter;
  bare.generateMipmaps = true;
  bare.anisotropy = 8;
  bare.needsUpdate = true;
  const material = new THREE.MeshBasicMaterial({ map: bare, side: THREE.DoubleSide });

  const parts = tiles.map((tile) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(tile.at, 3));
    geometry.setAttribute("uv", new THREE.BufferAttribute(tile.uv, 2, true));
    const box = new THREE.Box3(new THREE.Vector3(...tile.low), new THREE.Vector3(...tile.high));
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere()); // lets three.js skip tiles out of view
    geometry.setIndex(triangles.get(most)!);
    const mesh = new THREE.Mesh(geometry, material);
    group.add(mesh);
    return { mesh, box };
  });

  const eye = new THREE.Vector3();
  return {
    group,
    refresh: (camera, stretch, pixelsPerMetre, pixels) => {
      eye.copy(camera.position);
      eye.y /= stretch;
      for (const { mesh, box } of parts) mesh.geometry.setIndex(triangles.get(stepFor(box.distanceToPoint(eye), ground.cell, most, pixelsPerMetre, pixels))!);
    },
    wear: (photo) => {
      material.map = photo ?? bare;
    },
    remove: () => {
      group.removeFromParent();
      parts.forEach(({ mesh }) => mesh.geometry.dispose());
      bare.dispose();
      material.dispose();
    },
  };
}
