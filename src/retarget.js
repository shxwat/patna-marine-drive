import * as THREE from 'three';

// Retarget a Mixamo clip (Xbot: identity rest rotations) onto another Mixamo-style rig whose bones
// carry their own rest orientations. Works in world space:
//   W_target(t) = W_src(t) * inv(W_src_rest) * W_target_rest
// then converts back to local rotations parent-first. Returns an in-place clip (root motion dropped).
const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion(), qd = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
const palmX = new THREE.Vector3(), palmY = new THREE.Vector3(), palmZ = new THREE.Vector3();
const palmOrigin = new THREE.Vector3(), palmSide = new THREE.Vector3(), palmMatrix = new THREE.Matrix4();

function palmBones(bones, side) {
  const result = ['', 'Middle1', 'Index1', 'Pinky1'].map(part => bones.get(side + 'Hand' + part));
  return result.every(Boolean) ? result : null;
}

function palmBasis([wrist, middle, index, pinky], result) {
  wrist.getWorldPosition(palmOrigin);
  middle.getWorldPosition(palmY).sub(palmOrigin).normalize();
  palmX.subVectors(index.getWorldPosition(palmX), pinky.getWorldPosition(palmSide));
  palmX.addScaledVector(palmY, -palmY.dot(palmX)).normalize();
  palmZ.crossVectors(palmX, palmY).normalize();
  return result.setFromRotationMatrix(palmMatrix.makeBasis(palmX, palmY, palmZ));
}
const LIMB = {};
for (const S of ['Left', 'Right']) Object.assign(LIMB, { [S + 'UpLeg']: S + 'Leg', [S + 'Leg']: S + 'Foot', [S + 'Foot']: S + 'ToeBase', [S + 'Arm']: S + 'ForeArm', [S + 'ForeArm']: S + 'Hand' });
const baseName = (n) => n.replace(/^mixamorig\d*:?/, '').replace(/_\d+$/, '');

// Unreal-mannequin bone names (Quaternius UAL) -> Mixamo base names
const UE = { pelvis: 'Hips', spine_01: 'Spine', spine_02: 'Spine1', spine_03: 'Spine2', neck_01: 'Neck', Head: 'Head' };
for (const [s, S] of [['l', 'Left'], ['r', 'Right']]) Object.assign(UE, { [`clavicle_${s}`]: `${S}Shoulder`, [`upperarm_${s}`]: `${S}Arm`, [`lowerarm_${s}`]: `${S}ForeArm`, [`hand_${s}`]: `${S}Hand`, [`thigh_${s}`]: `${S}UpLeg`, [`calf_${s}`]: `${S}Leg`, [`foot_${s}`]: `${S}Foot`, [`ball_${s}`]: `${S}ToeBase` });
const srcName = (n) => {
  if (UE[n]) return UE[n];
  const f = /^(index|middle|ring|pinky|thumb)_0([1-3])_([lr])$/.exec(n);
  if (f) return `${f[3] === 'l' ? 'Left' : 'Right'}Hand${f[1][0].toUpperCase() + f[1].slice(1)}${f[2]}`;
  return baseName(n);
};

// restClip: a clip whose first frame is the source's T-pose (when the bind pose is not a T-pose)
export function retargetClip(targetRoot, srcRoot, clip, fps = 30, { keepRoot = false, restClip = null, hips = true, anatomicalHands = false } = {}) {
  const tBones = [], sBones = new Map();
  targetRoot.traverse((o) => { if (o.isBone) tBones.push(o); });
  srcRoot.traverse((o) => { if (!o.isMesh && !sBones.has(srcName(o.name))) sBones.set(srcName(o.name), o); });
  let restMixer = null;
  if (restClip) { restMixer = new THREE.AnimationMixer(srcRoot); restMixer.clipAction(restClip).play(); restMixer.setTime(0); }
  targetRoot.updateMatrixWorld(true); srcRoot.updateMatrixWorld(true);
  // rest world rotations
  const tRest = new Map(), sRestInv = new Map(), tRestLocal = new Map();
  for (const b of tBones) { tRest.set(b, b.getWorldQuaternion(new THREE.Quaternion())); tRestLocal.set(b, b.quaternion.clone()); }
  for (const [k, b] of sBones) sRestInv.set(k, b.getWorldQuaternion(new THREE.Quaternion()).invert());
  const palms = [];
  if (anatomicalHands) {
    const byName = new Map(tBones.map(b => [baseName(b.name), b]));
    for (const side of ['Left', 'Right']) {
      const source = palmBones(sBones, side), dest = palmBones(byName, side);
      if (!source || !dest) continue;
      const localBasisInverse = palmBasis(dest, new THREE.Quaternion()).invert().multiply(tRest.get(dest[0]));
      palms.push({ side, source, localBasisInverse, orientation: new THREE.Quaternion(), correction: new THREE.Quaternion() });
    }
  }
  // hips translation (bob + sway, no forward drift), scaled by leg length
  const tHips = tBones.find((b) => baseName(b.name) === 'Hips'), sHips = sBones.get('Hips');
  const v0 = new THREE.Vector3(), sRest = sHips.getWorldPosition(new THREE.Vector3()), tRestW = tHips.getWorldPosition(new THREE.Vector3());
  const ratio = tRestW.y / Math.max(1e-3, sRest.y), pInv = tHips.parent.matrixWorld.clone().invert();
  if (restMixer) { restMixer.stopAllAction(); restMixer.uncacheRoot(srcRoot); }
  const mixer = new THREE.AnimationMixer(srcRoot);
  const act = mixer.clipAction(clip); act.play();
  const tChild = new Map();
  for (const b of tBones) { const cn = LIMB[baseName(b.name)]; if (cn) { const c = b.children.find((x) => baseName(x.name) === cn); if (c) tChild.set(b, c); } }
  const n = Math.max(2, Math.round(clip.duration * fps) + 1);
  const hpos = new Float32Array(n * 3);
  const times = new Float32Array(n), vals = new Map(tBones.map((b) => [b, new Float32Array(n * 4)]));
  // root of the target hierarchy above the bones (to get parent world of the top bone)
  for (let i = 0; i < n; i++) {
    const t = Math.min(clip.duration, i / fps); times[i] = t;
    mixer.setTime(t); srcRoot.updateMatrixWorld(true);
    // parent-first: tBones from traverse() are already in depth-first order
    sHips.getWorldPosition(v0).sub(sRest).multiplyScalar(ratio); if (!keepRoot) v0.z = 0;
    v0.add(tRestW).applyMatrix4(pInv); hpos.set([v0.x, v0.y, v0.z], i * 3);
    const world = new Map();
    for (const palm of palms) palmBasis(palm.source, palm.orientation).multiply(palm.localBasisInverse);
    for (const b of tBones) {
      const sb = sBones.get(baseName(b.name));
      const parentW = world.get(b.parent) || b.parent.getWorldQuaternion(qa).clone();
      let w;
      if (sb) {
        sb.getWorldQuaternion(qb);
        w = qb.clone().multiply(sRestInv.get(baseName(b.name))).multiply(tRest.get(b));
      } else {
        w = parentW.clone().multiply(tRestLocal.get(b));
      }
      // limbs: swing the bone so it points exactly where the source limb points (fixes rest-pose differences)
      const nm = baseName(b.name), cn = LIMB[nm], tc = cn && tChild.get(b), sc = cn && sBones.get(cn);
      if (sb && tc && sc) {
        const ds = sc.getWorldPosition(va).sub(sb.getWorldPosition(vb)).normalize();
        const dt = vc.copy(tc.position).applyQuaternion(w).normalize();
        w.premultiply(qd.setFromUnitVectors(dt, ds));
      }
      if (palms.length && nm.includes('Hand')) {
        const palm = palms.find(hand => nm.startsWith(hand.side + 'Hand'));
        if (palm && nm === palm.side + 'Hand') {
          palm.correction.copy(w).invert().premultiply(palm.orientation);
          w.copy(palm.orientation);
        } else if (palm) w.premultiply(palm.correction);
      }
      world.set(b, w);
      qc.copy(parentW).invert().multiply(w);
      vals.get(b).set([qc.x, qc.y, qc.z, qc.w], i * 4);
    }
  }
  mixer.stopAllAction(); mixer.uncacheRoot(srcRoot);
  const tracks = tBones.map((b) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, times, vals.get(b)));
  if (hips) tracks.push(new THREE.VectorKeyframeTrack(`${tHips.name}.position`, times, hpos));
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}
