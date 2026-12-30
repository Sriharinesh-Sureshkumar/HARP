import type * as THREE from "three";

/**
 * Moves a shape some metres straight towards the viewer. It looks the same, but the ground no longer
 * covers it where a wide line on a slope would dip in. A real hill in front still hides it.
 */
export function liftTowardsEye(material: THREE.Material, metres: THREE.IUniform<number>): void {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.lift = metres;
    shader.vertexShader = "uniform float lift;\n" + shader.vertexShader.replace("#include <project_vertex>",
      "#include <project_vertex>\n  gl_Position = projectionMatrix * vec4(mvPosition.xyz * max(0.5, 1.0 - lift / length(mvPosition.xyz)), 1.0);");
  };
}
