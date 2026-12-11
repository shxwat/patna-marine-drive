import { FAR_SCAN } from '../pedestrians/scan-review.js';
import * as THREE from 'three';
import * as SkeletonUtils from '../../lib/addons/SkeletonUtils.js';
import { gaitName } from '../pedestrians/gait.js';

// Each pose is one row of skinning matrices. All instances of a rig share these rows,
// and each vertex samples two rows using its own pedestrian's clip and phase.
const POSES = {
  walk: 14, walk2: 14, walkF: 12, run: 12, sprint: 12, idle: 8, idle2: 8,
  talk: 8, talkI: 8, sitG: 4, sitL: 6, sitC: 1, sitI: 4, sitT: 4,
  fold: 1, phone: 5, phoneI: 5, pace: 1, rail: 1, railC: 1, eat: 4, crouch: 1,
};
// Keep the review adults' conversation cues when they switch to GPU instancing.
const ADULT_POSES = { ...POSES, agree: 5, yes: 5, no: 5, headShake: 5, pace: 7 };

function boneMaterial(source, rows) {
  const material = source.clone();
  // The instanced LOD retains the albedo and alpha cutouts. At this distance the
  // normal and roughness lookups cost more than the texture detail they resolve.
  material.normalMap = null;
  material.roughnessMap = null;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.crowdBones = rows;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2D crowdBones;
        attribute vec4 skinIndex;
        attribute vec4 skinWeight;
        attribute vec3 poseFrames;
        vec4 poseColumn(int x) {
          return mix(texelFetch(crowdBones, ivec2(x, int(poseFrames.x)), 0),
            texelFetch(crowdBones, ivec2(x, int(poseFrames.y)), 0), poseFrames.z);
        }
        mat4 poseBone(float id) {
          int x = int(id) * 3;
          vec4 a = poseColumn(x), b = poseColumn(x+1), c = poseColumn(x+2);
          return mat4(a.x,b.x,c.x,0., a.y,b.y,c.y,0., a.z,b.z,c.z,0., a.w,b.w,c.w,1.);
        }`)
      .replace('#include <beginnormal_vertex>', `
        mat4 skin = poseBone(skinIndex.x) * skinWeight.x + poseBone(skinIndex.y) * skinWeight.y;
        if (skinWeight.z > 0.) skin += poseBone(skinIndex.z) * skinWeight.z;
        if (skinWeight.w > 0.) skin += poseBone(skinIndex.w) * skinWeight.w;
        vec3 objectNormal = normalize(mat3(skin) * normal);`)
      .replace('#include <begin_vertex>', 'vec3 transformed = (skin * vec4(position, 1.)).xyz;');
  };
  material.customProgramCacheKey = () => 'instanced-crowd-skin';
  return material;
}

export class FarCrowd {
  constructor(scene, templates, capacity) {
    this.capacity = capacity;
    this.scene = scene;
    this.templates = templates;   // live: the cast and district rigs can be added after boot
    this.sets = templates.map((tpl) => ({ tpl, count: 0 }));
    this.queue = [];
    this.transform = new THREE.Object3D();
    this.tint = new THREE.Color();
    this.white = new THREE.Color(0xffffff);
    this.product = new THREE.Matrix4();
    this.bone = new THREE.Matrix4();
  }

  prepare(id) {
    const set = this.sets[id];
    if (!set || set.root) return;
    const { tpl } = set;
    const root = set.root = SkeletonUtils.clone(tpl.root);
    root.position.set(0, 0, 0); root.rotation.set(0, 0, 0); root.scale.setScalar(1);
    set.mixer = new THREE.AnimationMixer(root);
    set.frames = [];
    set.keys = {};
    set.parts = [];
    const rigs = set.rigs = [];
    for (const [key, n] of Object.entries(tpl.adults ? ADULT_POSES : POSES)) {
      const clip = tpl.clips[key];
      if (!clip) continue;
      set.keys[key] = { start: set.frames.length, n, duration: clip.duration, offset: tpl.gaits[key]?.offset || 0 };
      for (let frame = 0; frame < n; frame++) {
        const time = n > 1 ? frame / n * clip.duration : Math.min(.68, clip.duration * .4);
        set.frames.push([clip, time]);
      }
    }
    root.traverse((source) => {
      if (!source.isSkinnedMesh || (tpl.scan && source.name !== FAR_SCAN)) return;
      if (tpl.adults && (source.userData.crowdDetail !== 2 || /^(Eyes|Eyebrows) compact$/.test(source.name))) return;
      const { skeleton, bindMatrix } = source;
      let rig = rigs.find((r) => r.bind.equals(bindMatrix) && r.skeleton.bones.length === skeleton.bones.length
        && skeleton.bones.every((bone, i) => bone === r.skeleton.bones[i] && skeleton.boneInverses[i].equals(r.skeleton.boneInverses[i])));
      if (!rig) {
        const width = skeleton.bones.length * 3;
        rig = { skeleton, bind: bindMatrix, width, rows: { value: null }, samples: new Uint16Array(width * set.frames.length * 4) };
        rigs.push(rig);
      }
      const geometry = new THREE.BufferGeometry();
      for (const name of ['position', 'normal', 'uv', 'uv1', 'skinIndex', 'skinWeight']) {
        if (source.geometry.attributes[name]) geometry.setAttribute(name, source.geometry.attributes[name]);
      }
      geometry.setIndex(source.geometry.index);
      const poses = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3).setUsage(THREE.DynamicDrawUsage);
      geometry.setAttribute('poseFrames', poses);
      const mesh = new THREE.InstancedMesh(geometry, boneMaterial(source.material, rig.rows), this.capacity);
      mesh.count = 0; mesh.visible = false; mesh.frustumCulled = false;
      mesh.userData.noReflect = true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.name = 'far crowd ' + tpl.name;
      const wardrobe = source.material.name === 'NPC_Wardrobe';
      if (wardrobe) mesh.setColorAt(0, this.white);
      this.scene.add(mesh);
      set.parts.push({ mesh, poses, wardrobe });
    });
    if (set.parts.length) this.queue.push({ set, frame: 0 });
  }

  bake(ms) {
    const start = performance.now();
    while (this.queue.length) {
      const task = this.queue[0];
      this.bakeFrame(task.set, task.frame++);
      if (task.frame === task.set.frames.length) this.queue.shift();
      if (performance.now() - start > ms) break;
    }
  }

  bakeFrame(set, frame) {
    const [clip, time] = set.frames[frame];
    const mixer = set.mixer;
    mixer.stopAllAction();
    mixer.clipAction(clip).reset().play().time = time;
    mixer.update(0);
    set.root.updateMatrixWorld(true);
    for (const rig of set.rigs) {
      rig.skeleton.update();
      const matrices = rig.skeleton.boneMatrices, sample = THREE.DataUtils.toHalfFloat;
      let at = frame * rig.width * 4;
      for (let joint = 0; joint < rig.skeleton.bones.length; joint++) {
        const matrix = this.product.multiplyMatrices(this.bone.fromArray(matrices, joint * 16), rig.bind).elements;
        for (let row = 0; row < 3; row++) {
          for (let col = 0; col < 4; col++) rig.samples[at++] = sample(matrix[col * 4 + row]);
        }
      }
    }
    if (frame + 1 !== set.frames.length) return;
    for (const rig of set.rigs) {
      const texture = new THREE.DataTexture(rig.samples, rig.width, set.frames.length, THREE.RGBAFormat, THREE.HalfFloatType);
      texture.needsUpdate = true;
      rig.rows.value = texture;
    }
    set.ready = true;
    mixer.stopAllAction();
    mixer.uncacheRoot(set.root);
    set.mixer = null;
  }

  begin() { for (const set of this.sets) set.count = 0; }

  add(person, dt) {
    const id = person.visualTpl ?? person.tpl;
    while (this.sets.length < this.templates.length) this.sets.push({ tpl: this.templates[this.sets.length], count: 0 });
    const set = this.sets[id];
    if (!set?.ready) { this.prepare(id); return false; }
    if (set.count >= this.capacity) return false;
    const speed = person.animSpeed || 0;
    const moving = speed > .095;
    const state = moving ? gaitName(set.tpl, speed, person.gait) : person.act === 'idle' ? person.idle : person.act;
    const key = set.keys[state] || set.keys.idle;
    let phase;
    if (moving) phase = ((person.phase ?? person.ph ?? 0) + key.offset) % 1;
    else {
      person.vt = (person.vt ?? (person.ph || 0) * key.duration) + dt * (person.tempo || 1);
      phase = (person.vt / key.duration) % 1;
    }
    const position = phase * key.n, frame = Math.floor(position), n = set.count++;
    const o = this.transform;
    o.position.set(person.x, person.y, person.z);
    o.rotation.y = person.yaw; o.scale.setScalar(person.s || 1); o.updateMatrix();
    for (const { mesh, poses, wardrobe } of set.parts) {
      mesh.setMatrixAt(n, o.matrix);
      poses.setXYZ(n, key.start + frame, key.start + (frame + 1) % key.n, position - frame);
      if (wardrobe) mesh.setColorAt(n, person.palette ? this.tint.set(person.palette) : this.white);
    }
    return true;
  }

  end() {
    for (const set of this.sets) for (const { mesh, poses, wardrobe } of set.parts || []) {
      const n = mesh.count = set.count;
      mesh.visible = n > 0;
      if (!n) continue;
      for (const attribute of wardrobe ? [mesh.instanceMatrix, poses, mesh.instanceColor] : [mesh.instanceMatrix, poses]) {
        attribute.clearUpdateRanges();
        attribute.addUpdateRange(0, n * attribute.itemSize);
        attribute.needsUpdate = true;
      }
    }
  }

  stats() {
    let instances = 0, draws = 0, bytes = 0;
    for (const set of this.sets) {
      instances += set.count;
      if (set.count) draws += set.parts.length;
      for (const rig of set.rigs || []) bytes += rig.samples.byteLength;
    }
    return { instances, draws, animationBytes: bytes, pendingRigs: this.queue.length };
  }
}
