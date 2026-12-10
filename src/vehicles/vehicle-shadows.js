import * as THREE from 'three';

// The shadow pass uses the standard depth material. Clip this silhouette in the colour pass.
const shadowOnly = new THREE.ShaderMaterial({
  vertexShader: 'void main() { gl_Position = vec4(2., 2., 2., 1.); }',
  fragmentShader: 'void main() { gl_FragColor = vec4(0.); }',
  colorWrite: false, depthWrite: false, side: THREE.DoubleSide,
});

// The silhouette is the body's own outline, so at grazing sun angles it shadows the paint and glass
// it wraps (dark streaks across doors and windows). Shrink it a little inside the body.
const inset = new WeakMap();
function insetGeometry(geometry) {
  if (!inset.has(geometry)) {
    geometry.computeBoundingBox();
    const c = geometry.boundingBox.getCenter(new THREE.Vector3());
    inset.set(geometry, geometry.clone().translate(-c.x, 0, -c.z).scale(.94, .96, .97).translate(c.x, 0, c.z));
  }
  return inset.get(geometry);
}

export function vehicleCaster(geometry, capacity) {
  geometry = insetGeometry(geometry);
  const mesh = capacity === undefined
    ? new THREE.Mesh(geometry, shadowOnly)
    : new THREE.InstancedMesh(geometry, shadowOnly, capacity);
  mesh.name = 'Vehicle shadow silhouette';
  mesh.castShadow = true;
  if (mesh.isInstancedMesh) {
    mesh.frustumCulled = false;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  return mesh;
}

let contact;
export function contactMaterial() {
  if (contact) return contact;
  const size = 128, alpha = new Uint8Array(size * size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = Math.abs((i + .5) / size * 2 - 1), z = Math.abs((j + .5) / size * 2 - 1);
    const body = Math.exp(-3.8 * (x ** 3.4 + z ** 4.2));
    const tires = Math.exp(-(((x - .60) / .12) ** 2 + ((z - .49) / .15) ** 2));
    alpha[j * size + i] = Math.min(255, 180 * body + 104 * tires);
  }
  const map = new THREE.DataTexture(alpha, size, size, THREE.RedFormat);
  map.minFilter = THREE.LinearMipmapLinearFilter; map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true; map.needsUpdate = true;
  contact = new THREE.MeshBasicMaterial({ color: 0x16151a, transparent: true, depthWrite: false,
    alphaMap: map, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  // A single-channel texture stores its coverage in red.
  contact.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphamap_fragment>', 'diffuseColor.a *= texture2D(alphaMap, vAlphaMapUv).r;');
  };
  return contact;
}
