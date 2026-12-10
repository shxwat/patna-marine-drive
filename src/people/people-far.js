import * as THREE from 'three';
import * as SkeletonUtils from '../../lib/addons/SkeletonUtils.js';

// Far crowd tier: people past ~35 m are drawn from vertex-animation textures instead of as skinned avatars.
// Each template's walk / run / idle cycles and its standing and sitting poses are skinned once on the CPU
// (spread over the first seconds of play) into a texture of vertex positions and normals per pose frame. All
// far people of a template then draw in one instanced call per material, each instance blending two frames,
// with no mixer, bone hierarchy or bone texture of its own. Near people keep the full rig and foot IK.

// pose: [clip, frames, loop]; acts without a pose of their own use the idle cycle
const POSES = {
  walk: ['walk', 8, true], run: ['run', 6, true], idle: ['idle', 6, true], talk: ['talk', 4, true],
  sitG: ['sitG', 2, true], sitL: ['sitL', 2, true],
  sitC: ['sitC', 1], sitI: ['sitI', 1], sitT: ['sitT', 1], fold: ['fold', 1], talkI: ['talkI', 1], phone: ['phone', 1],
  phoneI: ['phoneI', 1], pace: ['pace', 1], rail: ['rail', 1], railC: ['railC', 1], eat: ['eat', 1], crouch: ['crouch', 1],
};
const W = 1024;   // texture width (vertices per row)

function patch(material, key) {
  const m = material.clone();
  m.onBeforeCompile = (sh) => {
    sh.uniforms.vatP = m.userData.vatP; sh.uniforms.vatN = m.userData.vatN; sh.uniforms.vatRows = m.userData.vatRows;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2D vatP; uniform highp sampler2D vatN; uniform int vatRows; attribute vec3 vatF;`)
      .replace('#include <beginnormal_vertex>', `
        ivec2 vatA = ivec2(gl_VertexID % ${W}, int(vatF.x) * vatRows + gl_VertexID / ${W});
        ivec2 vatB = ivec2(vatA.x, int(vatF.y) * vatRows + gl_VertexID / ${W});
        vec3 objectNormal = normalize(mix(texelFetch(vatN, vatA, 0).xyz, texelFetch(vatN, vatB, 0).xyz, vatF.z));`)
      .replace('#include <begin_vertex>', `
        vec3 transformed = mix(texelFetch(vatP, vatA, 0).xyz, texelFetch(vatP, vatB, 0).xyz, vatF.z);`);
  };
  m.customProgramCacheKey = () => 'vat-' + key;
  m.userData = { vatP: { value: null }, vatN: { value: null }, vatRows: { value: 1 } };
  return m;
}

export class FarCrowd {
  constructor(scene, templates, capacity) {
    this.capacity = capacity;
    this.queue = [];
    this.sets = templates.map((tpl, t) => {
      const root = SkeletonUtils.clone(tpl.root), meshes = [];
      root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.scale.set(1, 1, 1);
      root.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
      // pose frames of this template
      const frames = [], keys = {};
      for (const [key, [clip, n, loop]] of Object.entries(POSES)) {
        const c = tpl.clips[clip]; if (!c) continue;
        keys[key] = { start: frames.length, n, loop: !!loop, dur: c.duration, offset: tpl.gaits[clip]?.offset || 0, gait: !!tpl.gaits[clip] };
        for (let k = 0; k < n; k++) frames.push([c, n === 1 ? (/^sit/.test(clip) ? Math.min(0.68, c.duration * 0.5) : c.duration * 0.3) : k / n * c.duration]);
      }
      const F = frames.length;
      const parts = meshes.map((src, j) => {
        const V = src.geometry.attributes.position.count, rows = Math.ceil(V / W);
        const geo = new THREE.BufferGeometry();
        for (const name of ['position', 'normal', 'uv', 'uv1']) if (src.geometry.attributes[name]) geo.setAttribute(name, src.geometry.attributes[name]);
        geo.setIndex(src.geometry.index);
        const vatF = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('vatF', vatF);
        const material = patch(src.material, tpl.name + j);
        const mesh = new THREE.InstancedMesh(geo, material, capacity);
        mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true;
        mesh.userData.noReflect = true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); mesh.name = 'far crowd ' + tpl.name;
        scene.add(mesh);
        const pos = new Uint16Array(W * rows * F * 4), nor = new Int8Array(W * rows * F * 4);
        return { src, mesh, vatF, rows, V, pos, nor };
      });
      const mixer = new THREE.AnimationMixer(root);
      for (let f = 0; f < F; f++) this.queue.push([t, f]);
      return { tpl, root, meshes, frames, keys, parts, mixer, ready: false, left: F };
    });
    this.m = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.v = new THREE.Vector3(); this.s = new THREE.Vector3(); this.e = new THREE.Euler(0, 0, 0, 'YXZ');
  }

  // skins pose frames until `ms` have passed (at least one); true once every template is ready
  bake(ms) {
    const t0 = performance.now();
    while (this.queue.length) {
      const [t, f] = this.queue.shift();
      this.bakeFrame(this.sets[t], f);
      if (performance.now() - t0 > ms) break;
    }
    return !this.queue.length;
  }

  bakeFrame(S, f) {
    const [clip, time] = S.frames[f], mixer = S.mixer;
    mixer.stopAllAction();
    const action = mixer.clipAction(clip); action.reset().play(); action.time = time; action.setEffectiveWeight(1);
    mixer.update(0);
    S.root.updateMatrixWorld(true);
    const toHalf = THREE.DataUtils.toHalfFloat;
    for (const P of S.parts) {
      const mesh = P.src, sk = mesh.skeleton; sk.update();
      const bm = sk.boneMatrices, bind = mesh.bindMatrix.elements, nb = sk.bones.length;
      // per bone: boneMatrix * bindMatrix (column-major)
      const C = P.C ||= new Float32Array(nb * 16);
      for (let b = 0; b < nb; b++) {
        const o = b * 16;
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
          let s = 0; for (let k = 0; k < 4; k++) s += bm[o + k * 4 + r] * bind[c * 4 + k];
          C[o + c * 4 + r] = s;
        }
      }
      const g = mesh.geometry.attributes, pos = g.position, nor = g.normal, si = g.skinIndex, sw = g.skinWeight;
      const base = f * P.rows * W * 4, out = P.pos, on = P.nor;
      for (let i = 0; i < P.V; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const nx = nor ? nor.getX(i) : 0, ny = nor ? nor.getY(i) : 1, nz = nor ? nor.getZ(i) : 0;
        let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k); if (!w) continue;
          const o = si.getComponent(i, k) * 16;
          px += w * (C[o] * x + C[o + 4] * y + C[o + 8] * z + C[o + 12]);
          py += w * (C[o + 1] * x + C[o + 5] * y + C[o + 9] * z + C[o + 13]);
          pz += w * (C[o + 2] * x + C[o + 6] * y + C[o + 10] * z + C[o + 14]);
          qx += w * (C[o] * nx + C[o + 4] * ny + C[o + 8] * nz);
          qy += w * (C[o + 1] * nx + C[o + 5] * ny + C[o + 9] * nz);
          qz += w * (C[o + 2] * nx + C[o + 6] * ny + C[o + 10] * nz);
        }
        const l = Math.hypot(qx, qy, qz) || 1, a = base + i * 4;
        out[a] = toHalf(px); out[a + 1] = toHalf(py); out[a + 2] = toHalf(pz); out[a + 3] = 15360;
        on[a] = Math.round(qx / l * 127); on[a + 1] = Math.round(qy / l * 127); on[a + 2] = Math.round(qz / l * 127);
      }
    }
    if (--S.left) return;
    // every frame of this template is skinned: hand the textures to its materials
    const F = S.frames.length;
    for (const P of S.parts) {
      const tp = new THREE.DataTexture(P.pos, W, P.rows * F, THREE.RGBAFormat, THREE.HalfFloatType);
      const tn = new THREE.DataTexture(P.nor, W, P.rows * F, THREE.RGBAFormat, THREE.ByteType);
      tn.internalFormat = 'RGBA8_SNORM';
      for (const tx of [tp, tn]) { tx.minFilter = tx.magFilter = THREE.NearestFilter; tx.generateMipmaps = false; tx.needsUpdate = true; }
      const u = P.mesh.material.userData; u.vatP.value = tp; u.vatN.value = tn; u.vatRows.value = P.rows;
    }
    S.ready = true;
    S.mixer.stopAllAction(); S.mixer.uncacheRoot(S.root);
  }

  ready(t) { return this.sets[t]?.ready; }

  begin() { for (const S of this.sets) S.n = 0; }

  // one far person: pose frames from what they are doing (same choice as Avatar.move), clocks of their own
  add(p, dt) {
    const S = this.sets[p.tpl]; if (!S?.ready || S.n >= this.capacity) return false;
    const speed = p.animSpeed || 0;
    let key, u;
    if (speed > 0.095) {
      key = speed > 2.55 && S.keys.run ? 'run' : 'walk';
      const k = S.keys[key]; u = (((p.phase ?? p.ph ?? 0) + k.offset) % 1 + 1) % 1;
    } else {
      const act = p.act === 'idle' ? 'idle' : p.act;
      key = S.keys[act] ? act : 'idle';
      const k = S.keys[key];
      p.vt = (p.vt ?? Math.random() * k.dur) + dt * (p.tempo || 1);
      u = k.n > 1 ? (p.vt / k.dur) % 1 : 0;
    }
    const k = S.keys[key], x = u * k.n, i0 = Math.floor(x) % k.n, i1 = k.loop ? (i0 + 1) % k.n : i0;
    const n = S.n++;
    this.e.set(0, p.yaw, 0); this.q.setFromEuler(this.e);
    this.m.compose(this.v.set(p.x, p.y, p.z), this.q, this.s.setScalar(p.s || 1));
    for (const P of S.parts) {
      P.mesh.setMatrixAt(n, this.m);
      P.vatF.array[n * 3] = k.start + i0; P.vatF.array[n * 3 + 1] = k.start + i1; P.vatF.array[n * 3 + 2] = x - Math.floor(x);
    }
    return true;
  }

  end() {
    for (const S of this.sets) for (const P of S.parts) {
      const n = S.n || 0;
      P.mesh.count = n;
      P.mesh.visible = n > 0;
      if (n) {
        P.mesh.instanceMatrix.clearUpdateRanges();
        P.mesh.instanceMatrix.addUpdateRange(0, n * 16);
        P.mesh.instanceMatrix.needsUpdate = true;
        P.vatF.clearUpdateRanges();
        P.vatF.addUpdateRange(0, n * 3);
        P.vatF.needsUpdate = true;
      }
    }
  }
}
