import * as THREE from 'three';

const plane = new THREE.PlaneGeometry(.22, .41).rotateX(-Math.PI / 2);
const material = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1,
  vertexShader: `
    attribute float contactOpacity;
    varying vec2 contactUv;
    varying float opacity;
    void main() {
      contactUv = uv;
      opacity = contactOpacity;
      gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.);
    }`,
  fragmentShader: `
    varying vec2 contactUv;
    varying float opacity;
    void main() {
      float radius = length(2. * contactUv - 1.);
      float coverage = 1. - smoothstep(.17, .94, radius);
      gl_FragColor = vec4(.009, .006, .004, coverage * opacity);
    }`,
});

const ankle = new THREE.Vector3();
const toe = new THREE.Vector3();
const stamp = new THREE.Object3D();

export class ScanContacts {
  constructor(root) {
    const geometry = plane.clone();
    this.opacity = new THREE.InstancedBufferAttribute(new Float32Array(2), 1).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('contactOpacity', this.opacity);
    this.mesh = new THREE.InstancedMesh(geometry, material, 2);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.userData.noReflect = true;
    this.mesh.renderOrder = 2;
    this.mesh.visible = false;
    root.add(this.mesh);
  }

  update(avatar, originY, heightAt) {
    const mesh = this.mesh;
    mesh.visible = Boolean(heightAt && avatar.sole);
    if (!mesh.visible) return;
    for (const [index, foot] of avatar.feet.entries()) {
      this.opacity.setX(index, 0);
      if (!foot.ankle || !foot.toe) continue;
      foot.ankle.getWorldPosition(ankle);
      foot.toe.getWorldPosition(toe);
      const yaw = Math.atan2(toe.x - ankle.x, toe.z - ankle.z);
      ankle.lerp(toe, .42);
      const ground = heightAt(ankle.x, ankle.z, originY);
      const gap = Math.max(0, avatar.soleY(index) - ground);
      if (!Number.isFinite(ground) || gap > .18 || Math.abs(ground - originY) > .35) continue;
      ankle.y = ground + .006;
      stamp.position.copy(avatar.root.worldToLocal(ankle));
      stamp.rotation.y = yaw - avatar.root.rotation.y;
      stamp.scale.setScalar(1 + gap * 1.6);
      stamp.updateMatrix();
      mesh.setMatrixAt(index, stamp.matrix);
      this.opacity.setX(index, (1 - gap / .18) ** 2 * .26);
    }
    mesh.instanceMatrix.needsUpdate = true;
    this.opacity.needsUpdate = true;
  }

  dispose() { this.mesh.geometry.dispose(); }
}
