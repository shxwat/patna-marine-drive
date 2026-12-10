// [rx-water] What floats on the Ganga at Patna: rafts of water hyacinth (jalkumbhi) and loose clumps,
// and flotsam (sticks, plastic, thermocol, marigold from the ghats), drifting downstream (east, +z) with
// a slow bob. Instances live in a box around the camera and respawn upstream / anywhere wet, so the cost
// is three instanced meshes whatever the river length. Placement reads the river grid's depth on the CPU.
import * as THREE from 'three';
import { paint, merge, rng } from '../core/geo.js';

const R = rng(7713);
const rr = (a, b) => a + R() * (b - a);

// one hyacinth rosette: 6 glossy rounded leaves with swollen stalks splayed up from the centre
function rosette(x, z, s, parts, tone) {
  const n = 5 + Math.floor(R() * 3), a0 = R() * 6.28;
  for (let k = 0; k < n; k++) {
    const a = a0 + k / n * 6.28 + rr(-.25, .25), tilt = rr(.5, 1.05);
    const g = new THREE.CircleGeometry(.14, 7).scale(1, 1.2, 1);
    g.translate(0, .15, 0);                    // blade above its stalk
    g.rotateX(-Math.PI / 2 + tilt);            // lean outwards
    g.rotateY(a).scale(s, s, s).translate(x, rr(.0, .06), z);
    const c = new THREE.Color(tone).offsetHSL(rr(-.02, .02), 0, rr(-.05, .04));
    parts.push(paint(g, c));
  }
  if (R() < .12) {   // a lilac flower spike
    const f = new THREE.ConeGeometry(.035, .16, 5).translate(0, .2, 0).scale(s, s, s).translate(x, 0, z);
    parts.push(paint(f, 0x9d86b8));
  }
}

function hyacinthRaft(count, radius, sx) {
  const parts = [];
  // the raft's mat of older brown leaves and roots just under / at the surface
  const mat = new THREE.CircleGeometry(1, 14);
  const p = mat.attributes.position;
  for (let i = 1; i < p.count; i++) { const k = rr(.6, 1.0); p.setXY(i, p.getX(i) * k, p.getY(i) * k); }
  mat.rotateX(-Math.PI / 2).scale(radius * sx * .9, 1, radius * .9).translate(0, .03, 0);
  parts.push(paint(mat, 0x2c3a1c));
  for (let i = 0; i < count; i++) {
    const a = R() * 6.28, r = Math.sqrt(R()) * radius;
    rosette(Math.cos(a) * r * sx, Math.sin(a) * r, rr(.8, 1.35), parts, R() < .2 ? 0x5f7236 : 0x46692c);
  }
  const g = merge(parts.map((g) => { g.deleteAttribute('uv'); return g; }));
  // foliage shading: normals bent towards the sky so the raft reads as one soft glossy mass
  const n = g.attributes.normal, v = new THREE.Vector3();
  for (let i = 0; i < n.count; i++) { v.fromBufferAttribute(n, i); if (v.y < 0) v.negate(); v.lerp(new THREE.Vector3(0, 1, 0), .65).normalize(); n.setXYZ(i, v.x, v.y, v.z); }
  return g;
}

function flotsam() {
  const parts = [], P = (g, c) => parts.push(paint(g, c));
  P(new THREE.CylinderGeometry(.025, .03, 1.3, 5).rotateZ(Math.PI / 2).rotateY(.4).translate(0, .01, 0), 0x5a4a38);          // stick
  P(new THREE.CylinderGeometry(.018, .02, .6, 5).rotateZ(Math.PI / 2).rotateY(-.9).translate(.5, .01, .35), 0x6b5944);
  P(new THREE.CylinderGeometry(.035, .035, .22, 7).rotateZ(Math.PI / 2).rotateY(1.2).translate(-.6, .02, .5), 0xb9c4c0);      // plastic bottle
  P(new THREE.BoxGeometry(.32, .04, .22).rotateY(.7).translate(.2, .01, -.55), 0xe4e0d6);                                    // thermocol scrap
  P(new THREE.PlaneGeometry(.35, .25).rotateX(-Math.PI / 2).rotateY(2).translate(-.35, .012, -.2), 0x4a6a8a);               // plastic bag
  for (let k = 0; k < 7; k++) P(new THREE.IcosahedronGeometry(.035, 0).translate(.75 + k * .07, .02, -.1 + Math.sin(k) * .05), k % 3 ? 0xe08a1a : 0xf0b020);   // marigold string
  return merge(parts.map((g) => { if (g.index) g = g.toNonIndexed(); g.deleteAttribute('uv'); return g; }));
}

export function buildRiverLife(scene, { model, waterY, quality = {}, level = () => 0 }) {   // [wet] level(): seasonal offset (m)
  const { NX, NZ, H, x0, z0 } = model, G = 10;
  const depthAt = (x, z) => {
    const i = Math.round((x - x0) / G), j = Math.round((z - z0) / G);
    if (i < 0 || j < 0 || i >= NX || j >= NZ) return -1;
    const h = H[i * NZ + j]; return Number.isNaN(h) ? -1 : waterY + level() - h;
  };
  const BOX = quality.low ? 380 : 560;       // half size of the live box around the camera
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .5, side: THREE.DoubleSide });
  // leaves keep their (sky-bent) normal on both faces
  mat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0')); };
  mat.customProgramCacheKey = () => 'hyacinth';
  const kinds = [
    { geo: hyacinthRaft(160, 2.1, 1.5), n: quality.low ? 14 : 26, near: [.4, 3.5], s: [.6, 1.7], bob: .02, rad: 3.4 },
    { geo: hyacinthRaft(12, .55, 1), n: quality.low ? 40 : 90, near: [.3, 6], s: [.7, 1.3], bob: .03, rad: 1.0 },
    { geo: flotsam(), n: quality.low ? 40 : 90, near: [.25, 6], s: [.7, 1.4], bob: .04, rad: 1.2, mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .7 }) },
  ];
  const cam = new THREE.Vector3(1e9, 0, 1e9);
  const o = new THREE.Object3D();
  const frustum = new THREE.Frustum(), proj = new THREE.Matrix4(), sph = new THREE.Sphere();
  const meshes = kinds.map((k, ki) => {
    const m = new THREE.InstancedMesh(k.geo, k.mat || mat, k.n);
    m.frustumCulled = false; m.receiveShadow = true; m.userData.noReflect = true; m.name = ['water hyacinth rafts', 'water hyacinth clumps', 'river flotsam'][ki];
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    k.items = Array.from({ length: k.n }, () => ({ x: 0, z: 0, yaw: R() * 6.28, s: rr(...k.s), ph: R() * 6.28, v: rr(.35, .7), live: false }));
    scene.add(m); k.mesh = m;
    return m;
  });
  // a cheap camera tap: remember where the last frame was drawn from
  meshes[0].onBeforeRender = (r, s, camera) => { cam.setFromMatrixPosition(camera.matrixWorld); };

  // spawn anywhere wet in the box (first fill), or along the box's upstream edge afterwards
  const spawn = (k, it, edge) => {
    for (let tries = 0; tries < 24; tries++) {
      const x = cam.x + rr(-BOX, BOX), z = edge ? cam.z - BOX + rr(0, 60) : cam.z + rr(-BOX, BOX);
      const d = depthAt(x, z);
      if (d < k.near[0] || d > k.near[1] + (R() < .3 ? 4 : 0)) continue;
      it.x = x; it.z = z; it.live = true; return;
    }
    it.live = false;
  };
  let lastT = 0, filledAt = null;
  const update = (t, camera = null) => {
    const dt = Math.min(.1, Math.max(0, t - lastT)); lastT = t;
    if (camera) {
      cam.setFromMatrixPosition(camera.matrixWorld);
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    if (cam.x > 1e8) return;
    // a teleport / first frame: refill the whole box
    const refill = !filledAt || Math.hypot(cam.x - filledAt.x, cam.z - filledAt.z) > BOX * 1.5;
    if (refill) filledAt = cam.clone();
    const wy = waterY + level();
    for (const k of kinds) {
      let n = 0;
      for (let i = 0; i < k.items.length; i++) {
        const it = k.items[i];
        if (refill || !it.live) spawn(k, it, !refill && R() < .7);
        else {
          it.z += it.v * dt; it.x += Math.sin(t * .05 + it.ph) * .05 * dt;
          if (Math.abs(it.x - cam.x) > BOX || Math.abs(it.z - cam.z) > BOX) spawn(k, it, it.z > cam.z);
          else if (depthAt(it.x, it.z) < k.near[0] * .6) it.live = false;   // grounded on a sand bar
        }
        if (!it.live) continue;
        const y = wy + Math.sin(t * 1.4 + it.ph) * k.bob;
        if (camera) {
          sph.center.set(it.x, y, it.z);
          sph.radius = k.rad * it.s;
          if (!frustum.intersectsSphere(sph)) continue;
        }
        o.position.set(it.x, y, it.z);
        o.rotation.set(Math.sin(t * 1.1 + it.ph) * .03, it.yaw + t * .004 * (it.ph - 3), 0);
        o.scale.setScalar(it.s);
        o.updateMatrix(); k.mesh.setMatrixAt(n++, o.matrix);
      }
      k.mesh.count = n;
      k.mesh.visible = n > 0;
      if (n) {
        k.mesh.instanceMatrix.clearUpdateRanges();
        k.mesh.instanceMatrix.addUpdateRange(0, n * 16);
        k.mesh.instanceMatrix.needsUpdate = true;
      }
    }
  };
  return { update, meshes };
}
