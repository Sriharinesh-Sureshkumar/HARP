import * as THREE from "three";
import { expect, it } from "vitest";

import truckData from "../../harp/data/cat_777.json";
import { bodyShape, chassis, HINGE, TIP_ANGLE } from "./truckmodel";

const size = truckData.size;
const box = (shape: THREE.BufferGeometry) => new THREE.Box3().setFromBufferAttribute(shape.getAttribute("position") as THREE.BufferAttribute);

it("draws the truck at the size on the specification sheet", () => {
  const whole = box(chassis()).union(box(bodyShape().translate(HINGE.x, HINGE.y, HINGE.z)));
  const [wide, high, long] = whole.getSize(new THREE.Vector3()).toArray();
  expect(whole.min.y).toBeCloseTo(0, 1); // the tyres stand on the road
  expect(Math.abs(high! - size.canopy_height_m)).toBeLessThan(0.15);
  expect(Math.abs(long! - size.length_m)).toBeLessThan(0.25);
  expect(Math.abs(wide! - size.body_width_m)).toBeLessThan(0.25);
});

it("lifts the body to the height on the sheet", () => {
  const top = box(bodyShape().rotateX(-TIP_ANGLE)).max.y + HINGE.y;
  expect(Math.abs(top - size.raised_height_m)).toBeLessThan(0.25);
  expect(THREE.MathUtils.radToDeg(TIP_ANGLE)).toBeGreaterThan(35);
  expect(THREE.MathUtils.radToDeg(TIP_ANGLE)).toBeLessThan(60);
});
