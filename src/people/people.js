import { NEAR_SCAN, FAR_SCAN } from '../pedestrians/scan-review.js';
import { ScanContacts } from '../pedestrians/scan-contacts.js';
import * as THREE from 'three';
import * as SkeletonUtils from '../../lib/addons/SkeletonUtils.js';
import { A } from '../core/assets.js';

import { getBones, reach } from './rig.js';
import { GroundReaction } from './reaction.js';
import { gaitName } from '../pedestrians/gait.js';
import { applyWardrobe, poseFace } from '../pedestrians/cast.js';
import { FarCrowd } from './people-far.js';

const Y = new THREE.Vector3(0, 1, 0);
const phoneGeo = new THREE.BoxGeometry(.068,.119,.012);
const phoneMat = new THREE.MeshStandardMaterial({ color:0x262936,roughness:.43,metalness:.2 });
const cupGeo = new THREE.CylinderGeometry(.033,.024,.071,12,1,true).translate(0,.027,0);
const cupMat = new THREE.MeshStandardMaterial({ color:0x9f6242, roughness:.9,side:THREE.DoubleSide });
const current = new THREE.Vector3(), target = new THREE.Vector3(), pole = new THREE.Vector3();
const q = new THREE.Quaternion(), pq = new THREE.Quaternion();
const wristGoal = new THREE.Vector3(), fingers = new THREE.Vector3(), palm = new THREE.Vector3();
const upper = new THREE.Vector3(), lower = new THREE.Vector3();
const phoneAxis = new THREE.Vector3(), phoneSide = new THREE.Vector3(), phoneNormal = new THREE.Vector3();
const phoneFrame = new THREE.Matrix4();
const soleV = new THREE.Vector3(), want3 = new THREE.Vector3();
const rootQ = new THREE.Quaternion(), rel = new THREE.Quaternion(), dev = new THREE.Quaternion(), dq = new THREE.Quaternion(), q2 = new THREE.Quaternion(), Zaxis = new THREE.Vector3(0, 0, 1);
const want = new THREE.Vector3(), fwdV = new THREE.Vector3(), leftV = new THREE.Vector3();
const EASE = (v) => THREE.MathUtils.smoothstep(v, 0, 1);
export const PUNCH_CONTACT = 0.195;
export const PUNCH_LENGTH = 0.49;
const _spH = new THREE.Vector3(), _spT = new THREE.Vector3(), _spL = new THREE.Vector3();

// Pull a running torso back toward a natural forward pitch: about 4° jogging to 10° at a full sprint, measured
// hips to upper spine, with the neck and head counter-rotated so the gaze stays level.
function uprightSpine(bones, yaw, speed, lean = 0, weight = 1) {
  const hips = bones.Hips, top = bones.Spine2 || bones.Spine1, sp = bones.Spine;
  if (!hips || !top || !sp || weight <= 0.02) return;
  const lat = _spL.set(Math.cos(yaw), 0, -Math.sin(yaw));
  hips.getWorldPosition(_spH); top.getWorldPosition(_spT);
  const dy = Math.max(1e-4, _spT.y - _spH.y);
  const pitch = Math.atan2((_spT.x - _spH.x) * Math.sin(yaw) + (_spT.z - _spH.z) * Math.cos(yaw), dy);
  const target = (speed <= 3.7 ? THREE.MathUtils.lerp(0.068, 0.135, THREE.MathUtils.smoothstep(speed, 2.2, 3.3))
    : THREE.MathUtils.lerp(0.135, 0.18, THREE.MathUtils.smoothstep(speed, 3.7, 5.0))) + THREE.MathUtils.clamp(lean * 0.22, -0.025, 0.038);
  const excess = pitch - target, corr = excess * weight * (excess > 0 ? 1 : 0.45);
  if (Math.abs(corr) < 0.004) return;
  rotWorld(sp, lat, -corr * 0.62, !bones.Spine1);
  if (bones.Spine1) rotWorld(bones.Spine1, lat, -corr * 0.48, !bones.Spine2);
  if (bones.Spine2) rotWorld(bones.Spine2, lat, -corr * 0.28, false);
  if (bones.Neck) rotWorld(bones.Neck, lat, corr * 0.48, false);
  if (bones.Head) rotWorld(bones.Head, lat, corr * 0.48, false);
  hips.updateMatrixWorld(true);
}

// Clip choice by speed. The sprint clip's own pace is ~5.2 m/s and the run's ~2.8 m/s: the switch sits between
// the two (geometric mean), so neither plays at a cadence far from its own (a sprint at 3.6 m/s hung in the air).
export const gaitFor = gaitName;

export function advanceGait(p, tpl, distance, speed, gait, scale = 1) {
  const name = gaitFor(tpl, speed, gait);
  const stride = (tpl.gaits[name]?.stride || 1.25) * scale;
  p.phase = ((p.phase ?? p.ph ?? 0) + distance / stride + 1) % 1;
}

// The soles of a template's shoes: the lowest rest-pose vertices skinned to each foot and toe bone, kept in
// that bone's own frame (so they follow the foot as it rolls heel to toe). Measured once per template.
const soleCache = new WeakMap();
function soleOf(tpl) {
  if (soleCache.has(tpl)) return soleCache.get(tpl);
  let result = null;
  const mesh = []; tpl.root.traverse((o) => { if (o.isSkinnedMesh) mesh.push(o); });
  const body = mesh.find(o => o.material.name === 'NPC_Shoes')
    || mesh.sort((a, b) => b.geometry.attributes.position.count - a.geometry.attributes.position.count)[0];
  if (body) {
    const name = (b) => b.name.replace(/^mixamorig\d*:?/, '').replace(/_\d+$/, '');
    const bones = body.skeleton.bones, pos = body.geometry.attributes.position;
    const si = body.geometry.attributes.skinIndex, sw = body.geometry.attributes.skinWeight;
    const side = bones.map((b) => /^Left(Foot|ToeBase)$/.test(name(b)) ? 0 : /^Right(Foot|ToeBase)$/.test(name(b)) ? 1 : -1);
    const found = [[], []], v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      let best = -1, bw = 0;
      for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
      if (bw < 0.5 || side[best] < 0) continue;
      v.fromBufferAttribute(pos, i).applyMatrix4(body.bindMatrix);
      found[side[best]].push([best, v.clone()]);
    }
    if (found.every((f) => f.length > 8)) {
      result = found.map((points) => {
        const lo = Math.min(...points.map(([, p]) => p.y));
        const sole = points.filter(([, p]) => p.y < lo + 0.02).sort((a, b) => a[1].z - b[1].z);
        const keep = sole.filter((_, k) => k % Math.max(1, Math.ceil(sole.length / 14)) === 0 || k === sole.length - 1);
        return keep.map(([b, p]) => [name(bones[b]), p.clone().applyMatrix4(body.skeleton.boneInverses[b])]);
      });
    }
  }
  soleCache.set(tpl, result);
  return result;
}

// SkeletonUtils.clone gives every skinned mesh of a person its own copy of the same skeleton: body and
// hair then each compute and upload the same bone matrices every frame. Meshes bound to the same bones with
// the same inverses share one skeleton (the renderer updates a skeleton once per frame).
function shareSkeleton(meshes) {
  const first = meshes.find((m) => m.skeleton)?.skeleton;
  if (!first) return;
  for (const m of meshes) {
    const sk = m.skeleton;
    if (!sk || sk === first || sk.bones.length !== first.bones.length) continue;
    if (sk.bones.some((b, i) => b !== first.bones[i]) || sk.boneInverses.some((q, i) => !q.equals(first.boneInverses[i]))) continue;
    m.skeleton = first; sk.dispose();
  }
}

// One animated person (a clone of a template) with idle / walk / run actions.
export class Avatar {
  constructor(tpl) {
    this.tpl = tpl;
    this.root = SkeletonUtils.clone(tpl.root);
    this.meshes = []; this.root.traverse((o) => { if (o.isMesh) this.meshes.push(o); });
    shareSkeleton(this.meshes);
    this.wardrobe = this.meshes.find((mesh) => mesh.material.name === 'NPC_Wardrobe');
    this.wardrobeBase = this.wardrobe?.material;
    if (tpl.scan) {
      this.scanNear = this.root.getObjectByName(NEAR_SCAN);
      this.scanFar = this.root.getObjectByName(FAR_SCAN);
      this.scanContacts = new ScanContacts(this.root);
    }
    if (tpl.adults) {
      this.adultNear = this.meshes.filter(mesh => mesh.userData.crowdDetail === 1);
      this.adultCompact = this.meshes.filter(mesh => mesh.userData.crowdDetail === 2);
    }
    this.face = this.meshes.find((mesh) => mesh.morphTargetDictionary?.Blink !== undefined);
    this.mixer = new THREE.AnimationMixer(this.root);
    this.act = {};
    this.act.idle = this.mixer.clipAction(tpl.clips.idle).play();
    this.w = { idle: 1 }; this.cur = 'idle';
    this.act.idle.setEffectiveWeight(1);
    this.bones = getBones(this.root);
    if (tpl.adults && this.bones.Head) {
      const invRest = this.bones.Head.getWorldQuaternion(new THREE.Quaternion()).invert();
      this.headForward = new THREE.Vector3(0, 0, 1).applyQuaternion(invRest);
    }
    // three.js only rewrites a bone when its clip value changes, so the IK edits of one frame survive into the
    // next on any track that holds still (the cast's idle legs are constant). The pose the mixer last keyed is
    // restored before every update. The scan and adult rigs also use it to relax their fitted sole offsets.
    if (tpl.scan || tpl.adults || tpl.pedestrian) this.clipPose = Object.values(this.bones).map(bone => [bone, bone.quaternion.clone()]);
    if (tpl.scan || tpl.adults) this.keyedPose = this.clipPose;
    this.feet = ['Left', 'Right'].map((side) => ({
      thigh: this.bones[side + 'UpLeg'], shin: this.bones[side + 'Leg'], ankle: this.bones[side + 'Foot'],
      toe: this.bones[side + 'ToeBase'],
      lock: new THREE.Vector3(), planted: false, weight: 0,
    }));
    const soles = soleOf(tpl);
    this.sole = soles && soles.map((points) => points.map(([name, p]) => [this.bones[name], p]).filter(([b]) => b));
    if (this.sole && this.sole.some((points) => !points.length)) this.sole = null;
    this.pt = 0; this.pside = 1; this.phase = 0; this.fw = 0; this.lunge = 0; this.tempo = 1; this.seed = Math.random() * 6.28;
  }
  dispose() {
    this.root.removeFromParent();
    this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.root);
    this.scanContacts?.dispose();
    for (const skeleton of new Set(this.meshes.map(m => m.skeleton).filter(Boolean))) skeleton.dispose();
  }

  alignAdultGaze(strength) {
    // Correct systematic chin tuck from the source rigs while keeping the
    // keyed glance, torso movement and the crowd's awareness yaw.
    const head = this.bones.Head;
    head.getWorldQuaternion(pq);
    pole.copy(this.headForward).applyQuaternion(pq);
    const pitch = Math.atan2(pole.y, Math.hypot(pole.x, pole.z));
    const comfort = -0.035 + 0.027 * Math.sin(this.gt * 1.28 + this.seed);
    const correction = THREE.MathUtils.clamp((pitch - comfort) * .84, -.29, .20) * strength;
    pole.crossVectors(Y, pole).normalize();
    q.setFromAxisAngle(pole, correction).multiply(pq);
    head.parent.getWorldQuaternion(pq);
    head.quaternion.copy(pq.invert().multiply(q));
  }

  handTo(side, point, influence = 1) {
    pole.set(side === 'Left' ? .45 : -.45, -.92, -.18).applyAxisAngle(Y, this.root.rotation.y);
    reach(this.bones[`${side}Arm`], this.bones[`${side}ForeArm`], this.bones[`${side}Hand`], point, pole, influence);
  }

  contactHand(side, handle, outside, influence = 1) {
    const arm=this.bones[side+'Arm'], fore=this.bones[side+'ForeArm'], hand=this.bones[side+'Hand'];
    if (!arm || !fore || !hand || influence<=0) return Infinity;
    const digit=this.bones[side+'HandMiddle1'] || this.bones[side+'HandIndex1'];
    hand.getWorldPosition(current);
    const palmLength=digit ? THREE.MathUtils.clamp(digit.getWorldPosition(palm).distanceTo(current)*.68,.035,.075) : .056;
    fingers.set(0,-1,0).addScaledVector(outside,-.14).normalize();
    wristGoal.copy(handle).addScaledVector(outside,.032).addScaledVector(fingers,-palmLength);
    pole.copy(outside).multiplyScalar(.38).addScaledVector(Y,-.91);
    reach(arm,fore,hand,wristGoal,pole,influence);
    hand.getWorldPosition(current);
    if (digit) {
      digit.getWorldPosition(palm).sub(current).normalize();
      hand.getWorldQuaternion(pq);
      q.setFromUnitVectors(palm,fingers).multiply(pq);
      hand.parent.getWorldQuaternion(pq);
      hand.quaternion.slerp(pq.invert().multiply(q),influence);
      hand.updateMatrixWorld(true);
      digit.getWorldPosition(palm).sub(current).normalize().multiplyScalar(palmLength).add(current);
    } else palm.copy(current).addScaledVector(fingers,palmLength);
    this.doorContact = { side, target:(this.doorContact?.target || new THREE.Vector3()).copy(wristGoal),
      actual:(this.doorContact?.actual || new THREE.Vector3()).copy(current),
      palm:(this.doorContact?.palm || new THREE.Vector3()).copy(palm), error:current.distanceTo(wristGoal), weight:influence };
    arm.getWorldPosition(upper); fore.getWorldPosition(lower);
    this.doorContact.reach = upper.distanceTo(lower)+lower.distanceTo(current);
    return this.doorContact.error;
  }

  footTo(index, point, influence = 1) {
    const f = this.feet[index];
    pole.set(0, .18, 1).applyAxisAngle(Y, this.root.rotation.y);
    reach(f.thigh, f.shin, f.ankle, point, pole, influence);
  }

  seatPose(style, weight, hip, pitch = 0, roll = 0, look = 0, placement = weight) {
    const pose = seatedRig(this.tpl, style);
    for (const [key, rotation] of pose) this.bones[key]?.quaternion.slerp(rotation, weight);
    this.bones.Spine?.rotateX(pitch);
    this.bones.Spine1?.rotateZ(roll);
    this.bones.Head?.rotateY(look);
    if (hip && this.bones.Hips) {
      this.bones.Hips.getWorldPosition(current);
      this.root.position.addScaledVector(target.subVectors(hip, current), placement);
    }
    this.root.updateMatrixWorld(true);
  }
  punch(side = 1) {
    if (this.pt > 0 || !this.tpl.combat.jab || !this.tpl.combat.cross) return false;
    this.pt = 1e-4; this.pside = side;
    // mix the strikes like a real street fight: jabs from the lead hand, crosses and wild hooks from the rear
    const c = this.tpl.combat;
    this.strike = side > 0 ? (c.hook && Math.random() < 0.4 ? c.hook : c.cross) : c.jab;
    // power shots carry the body (and the lead foot) further in than a jab
    this.reachFwd = this.strike === c.jab ? 0.09 : this.strike === c.hook ? 0.14 : 0.18;
    return true;
  }

  // A composed walk: takes out a share k of the clip's side-to-side pelvis shift and of the pelvis, chest and
  // head yaw and roll about their own running average, so the shoulders and head stay level and the body
  // travels on a straight line (the legs keep their stride; foot IK runs after this and re-plants them).
  steady(k, dt) {
    const s = this.st ||= { n: {}, lat: 0 };
    this.root.updateMatrixWorld(true);
    this.root.getWorldQuaternion(rootQ);
    const yaw = this.root.rotation.y, lx = Math.cos(yaw), lz = -Math.sin(yaw);
    const a = 1 - Math.exp(-dt * 1.6);
    const hips = this.bones.Hips;
    if (hips) {
      hips.getWorldPosition(current);
      const lat = (current.x - this.root.position.x) * lx + (current.z - this.root.position.z) * lz;
      s.lat += (lat - s.lat) * a;
      current.x -= (lat - s.lat) * k * 0.4 * lx; current.z -= (lat - s.lat) * k * 0.4 * lz;
      hips.position.copy(hips.parent.worldToLocal(current));
      hips.updateMatrixWorld(true);
    }
    // the pelvis keeps its natural roll and twist (the legs hang from it); the spine's root takes out the
    // chest's swing, then the neck the head's
    for (const [name, at, w] of [['Spine2', 'Spine', k], ['Head', 'Neck', k * 0.8]]) {
      const m = this.bones[name], b = this.bones[at] || m; if (!m) continue;
      m.getWorldQuaternion(q); rel.copy(rootQ).invert().multiply(q);
      const n = s.n[name] ||= rel.clone();
      n.slerp(rel, a);
      dev.copy(rel).multiply(dq.copy(n).invert());
      if (dev.w < 0) { dev.x = -dev.x; dev.y = -dev.y; dev.z = -dev.z; dev.w = -dev.w; }
      const twist = 2 * Math.atan2(dev.y, dev.w), roll = 2 * Math.atan2(dev.z, dev.w);
      dq.setFromAxisAngle(Y, -twist * w).multiply(q2.setFromAxisAngle(Zaxis, -roll * w));
      b.getWorldQuaternion(q); rel.copy(rootQ).invert().multiply(q);
      q.copy(rootQ).multiply(dq.multiply(rel));
      b.parent.getWorldQuaternion(pq);
      b.quaternion.copy(pq.invert().multiply(q));
      b.updateMatrixWorld(true);
    }
  }

  hand() { return this.bones[this.strike?.hand || 'RightHand']; }

  blendUpper(clip, time, weight, torso = 1) {
    if (!clip || weight <= 0) return;
    for (const [id, sampler] of clip.tracks) {
      const bone = this.bones[id];
      if (bone) bone.quaternion.slerp(q.fromArray(sampler.evaluate(time)), weight * (/^Spine/.test(id) ? torso : 1));
    }
  }

  // Whole-body offsets in the avatar's own frame, applied before the legs are solved so the feet stay put:
  // the lunge into a strike, the guard's bounce and weave, the knock-back of a hit.
  bodyMotion(stance, flinch) {
    const s = this.root.scale.x, t = this.pt, fw = this.fw;
    let fwd = 0, up = 0, twist = 0;
    this.lunge = t > 0 && this.strike ? Math.sin(Math.PI * Math.min(1, t / PUNCH_LENGTH)) * this.reachFwd : 0;
    fwd += this.lunge;
    if (fw > 0.01) {
      const g = this.gt * this.tempo;
      // weight rocks between the feet, shoulders weave; knees sink into the stance
      fwd += (Math.sin(g * 2.3) * 0.022 + Math.sin(g * 0.9 + this.seed) * 0.018) * fw;
      up += (-0.05 + Math.abs(Math.sin(g * 4.4)) * 0.018) * stance;
      twist += (Math.sin(g * 1.7 + this.seed) * 0.05 - 0.12) * fw;   // bladed: lead shoulder toward the opponent
    }
    if (flinch > 0.02) {
      const k = Math.sin(Math.PI * flinch);
      fwd -= k * (this.heavy ? 0.24 : 0.13);
      twist += k * (this.flinchTwist || 0);
    }
    if (fwd || up || twist) this.shiftRoot(fwd * s, up * s, twist);
  }

  upperBody(flinch) {
    const t = this.pt, strike = this.strike, fw = this.fw;
    if (fw > 0.01 && this.tpl.combat.jab) {
      // a live guard: hands breathe in and out of the jab's chamber; the torso stays mostly upright
      const g = this.gt * this.tempo, jab = this.tpl.combat.jab;
      this.blendUpper(jab, jab.contact * (0.3 + 0.08 * (0.5 + 0.5 * Math.sin(g * 4.6))), 0.9 * fw, 0.3);
    }
    if (t > 0 && strike) {
      const time = t <= PUNCH_CONTACT ? strike.contact * t / PUNCH_CONTACT
        : THREE.MathUtils.lerp(strike.contact, strike.duration, (t - PUNCH_CONTACT) / (PUNCH_LENGTH - PUNCH_CONTACT));
      // laid over the guard, so the hand leaves from and returns to the chamber instead of popping
      this.blendUpper(strike, time, EASE(t / 0.09) * (1 - EASE((t - 0.3) / (PUNCH_LENGTH - 0.3))), 0.55);
    }
    if (flinch > 0.02) {
      const hit = this.flinchClip || this.tpl.combat.recoil;
      if (hit) this.blendUpper(hit, (1 - flinch) * hit.duration, Math.sin(Math.PI * Math.min(1, flinch * 1.15)), this.heavy ? 1 : 0.7);
    } else { this.flinchClip = null; this.heavy = false; }
    this.root.updateMatrixWorld(true);
  }

  // Offset the whole body in its own frame (forward, up) and twist it, on top of the position the crowd gave it.
  shiftRoot(fwd, up = 0, twist = 0) {
    const r = this.root, yaw = r.rotation.y;
    r.position.x += Math.sin(yaw) * fwd; r.position.z += Math.cos(yaw) * fwd; r.position.y += up;
    if (twist) r.rotation.y += twist;
  }

  // Full-body one-shot mocap (knock-back, fall, get-up, dive): the crowd owns the clock.
  downPose(clip, t, dt) {
    const c = this.tpl.clips[clip];
    const a = this.act[clip] ||= this.mixer.clipAction(c).setLoop(THREE.LoopOnce, 1);
    a.clampWhenFinished = true;
    if (this.cur !== clip) { a.reset().play(); this.cur = clip; }
    const k = 1 - Math.exp(-dt * 14);
    for (const [name, action] of Object.entries(this.act)) {
      const w = THREE.MathUtils.lerp(this.w[name] || 0, name === clip ? 1 : 0, k);
      this.w[name] = w < 0.003 ? 0 : w;
      action.enabled = this.w[name] > 0; action.setEffectiveWeight(this.w[name]);
      if (action.enabled) action.paused = true;
    }
    // the UAL one-shots snap back to their first pose on the very last key
    a.time = Math.min(t, c.duration * 0.97);
    if (this.hipSet) { this.bones.Hips.position.copy(this.hipFrom); this.hipSet = false; }
    this.mixer.update(0);
    if (this.clipPose) for (const [bone, pose] of this.clipPose) pose.copy(bone.quaternion);
    this.pt = 0; this.fw = 0;
    for (const f of this.feet) { f.weight = 0; f.planted = false; f.ok = false; }
  }

  streetAction(kind, time) {
    const hand = this.bones.RightHand;
    if (!hand) return;
    if (this.tpl.pedestrian && (kind === 'phone' || kind === 'phoneI' || kind === 'pace')) {
      if (this.heldProp) this.heldProp.visible = false;
      this.holdPhone();
      return;
    }
    if (this.callPhone) this.callPhone.visible = false;
    const selfie = kind === 'selfie', serving = kind === 'serve';
    if (this.heldProp) this.heldProp.visible = selfie || serving;
    if (!selfie && !serving) return;
    if (!this.heldProp) {
      this.heldProp = new THREE.Mesh(phoneGeo,phoneMat);
      this.heldProp.position.set(.035,.061,.017);
      hand.add(this.heldProp);
    }
    this.heldProp.geometry = selfie ? phoneGeo : cupGeo;
    this.heldProp.material = selfie ? phoneMat : cupMat;
    const arm = this.bones.RightArm, hinge = this.bones.RightForeArm;
    if (!arm || !hinge) return;
    arm.getWorldPosition(current);
    target.set(selfie ? -.21 : -.025,
      selfie ? .23 + .05*Math.sin(time*1.8) : -.29 + .08*Math.sin(time*3.4),
      selfie ? .46 + .04*Math.sin(time*2.3) : .38 + .075*Math.sin(time*2.8));
    target.multiplyScalar(this.root.scale.x).applyAxisAngle(Y,this.root.rotation.y).add(current);
    pole.set(-.42,-.91,-.11).applyAxisAngle(Y,this.root.rotation.y);
    reach(arm,hinge,hand,target,pole);
  }

  holdPhone() {
    const b = this.bones;
    const side = b.LeftHand.getWorldPosition(current).y > b.RightHand.getWorldPosition(target).y ? 'Left' : 'Right';
    const hand = b[side + 'Hand'], middle = b[side + 'HandMiddle1'];
    const index = b[side + 'HandIndex1'], pinky = b[side + 'HandPinky1'];
    if (!middle || !index || !pinky) return;
    const phone = this.callPhone ||= new THREE.Mesh(phoneGeo, phoneMat);
    if (phone.parent !== hand) hand.add(phone);
    hand.worldToLocal(middle.getWorldPosition(phone.position));
    phoneAxis.copy(phone.position).normalize();
    hand.worldToLocal(index.getWorldPosition(phoneSide));
    phoneSide.sub(hand.worldToLocal(pinky.getWorldPosition(phoneNormal)));
    phoneSide.addScaledVector(phoneAxis, -phoneAxis.dot(phoneSide)).normalize();
    phoneNormal.crossVectors(phoneSide, phoneAxis).normalize();
    phone.position.multiplyScalar(.7).addScaledVector(phoneNormal, side === 'Left' ? -.014 : .014);
    phone.quaternion.setFromRotationMatrix(phoneFrame.makeBasis(phoneSide, phoneAxis, phoneNormal));
    phone.visible = true;
  }

  // Bottom of a shoe now: the lowest of the sole points (rest-pose soles, in their foot/toe bone frames).
  soleY(i) {
    let lo = Infinity;
    for (const [bone, p] of this.sole[i]) { const y = soleV.copy(p).applyMatrix4(bone.matrixWorld).y; if (y < lo) lo = y; }
    return lo;
  }

  // Ground under a foot: the higher of heel (ankle) and toe ball, so a foot over a step edge rests on the step.
  footGround(f, x, z, groundAt) {
    const y = this.root.position.y;
    let g = groundAt(x, z, y);
    if (f.toe) {
      f.toe.getWorldPosition(soleV);
      g = Math.max(g, groundAt(x + (soleV.x - current.x) * 1.15, z + (soleV.z - current.z) * 1.15, y));
    }
    return g;
  }

  // A foot about to land across a step edge (heel and toe over different treads) slides along itself, by the
  // least it takes, onto one tread, as a person on stairs places each foot on a step instead of over the nosing.
  fitTread(f, groundAt) {
    f.toe.getWorldPosition(soleV);
    let dx = soleV.x - f.lock.x, dz = soleV.z - f.lock.z;
    const len = Math.hypot(dx, dz); if (len < 1e-3) return;
    dx /= len; dz /= len;
    const s = this.root.scale.x, y = this.root.position.y, back = 0.07 * s, front = len + 0.07 * s;
    const step = (d) => Math.abs(groundAt(f.lock.x + dx * (d - back), f.lock.z + dz * (d - back), y) - groundAt(f.lock.x + dx * (d + front), f.lock.z + dz * (d + front), y));
    if (step(0) < 0.05) return;
    for (let k = 1; k <= 8; k++) for (const d of [k * 0.025, -k * 0.025]) {
      if (step(d) < 0.02) { f.lock.x += dx * d; f.lock.z += dz * d; return; }
    }
  }

  // Foot contact. Each foot keeps the clip's own height above the root plane, but laid on the ground under it
  // (and never below it: the retargeted UAL clips carry their soles a few cm under the root), so a sole sits
  // exactly on pavers, kerbs, steps and slopes. A planted foot is also locked in place against sliding; the
  // pelvis drops when the ground under a foot is lower than the body's own ground (a step down, a kerb edge).
  plantFeet(name, phase, dt, groundAt, motion) {
    const gait = this.tpl.gaits[name];
    const hips = this.bones.Hips;
    if (!groundAt || !this.sole || (!gait && !motion.standing)) {
      this.hipDrop = 0;
      if (!gait && !motion.standing && !this.feet.some(f => f.planted || f.weight >= 0.03)) return;
    }
    // Sole points ride the foot and toe bones. Refresh the whole leg chain from this frame's clip pose first:
    // a toe matrix left over from the last solve reads a lifted foot as the clip's own swing height, and the
    // solve then lifts it again every frame (a standing walker ended with a knee raised to the chest).
    (hips || this.root).updateWorldMatrix(true, true);
    const curvePhase = gait ? (phase + gait.offset) % 1 : 0;
    const ry = this.root.position.y, s = this.root.scale.x;
    if (!gait && motion.standing && groundAt && this.sole) this.settleFeet(dt);
    else for (const f of this.feet) { f.sx = -1; f.lift = 0; }
    let drop = 0, lift = Infinity;
    this.feet.forEach((f, i) => {
      if (!f.ankle || !f.shin || !f.thigh) return;
      const curve = gait?.contacts[i];
      const frame = curvePhase * (curve?.length || 0);
      const ix = Math.floor(frame);
      const contact = !groundAt ? 0 : curve ? THREE.MathUtils.lerp(curve[ix], curve[(ix + 1) % curve.length], frame - ix)
        : motion.standing && (!f.planted || f.weight > .15) ? 1 : 0;
      f.ankle.getWorldPosition(current);
      if (contact > 0.60 && !f.planted) {
        f.lock.copy(current);
        f.planted = true; f.lockYaw = this.root.rotation.y;
        if (groundAt && f.toe) this.fitTread(f, groundAt);
        if (curve && groundAt) { const y = f.lock.y; f.lock.y = this.footGround(f, current.x, current.z, groundAt); motion.onStep?.(f.lock, i); f.lock.y = y; }
      }
      if (contact < 0.28 || Math.hypot(f.lock.x - current.x, f.lock.z - current.z) > 0.32) f.planted = false;
      f.weight = THREE.MathUtils.lerp(f.weight, f.planted ? contact : 0, 1 - Math.exp(-dt * 30));
      f.contact = contact;
      if (!groundAt || !this.sole) return;
      // the clip's sole height above its own root plane, and the ground under where this foot will stand
      const at = f.weight >= 0.03 ? target.copy(f.lock).sub(current).clampLength(0, 0.30).multiplyScalar(f.weight).add(current) : target.copy(current);
      const sole = this.soleY(i);
      f.rise = Math.max(0, sole - ry);
      // The fitted scan rest poses contain small sole height differences that should
      // disappear under body weight while keeping the mocap's swing clearance.
      if (this.keyedPose) {
        if (gait) f.rise *= 1 - THREE.MathUtils.smoothstep(f.weight, .58, .91);
        else if (motion.standing) f.rise = 0;
      }
      f.ground = this.footGround(f, at.x, at.z, groundAt);
      drop = Math.min(drop, f.ground - ry);
      if (contact > 0.5) lift = Math.min(lift, f.ground + f.rise - sole);
    });
    // pelvis: up by what the standing feet need (the clip's own sole depth, so the legs keep their authored
    // length instead of bending at the knee), down to the lower foot's ground (legs cannot stretch to reach it),
    // eased so a step reads as a step
    const want = THREE.MathUtils.clamp(Math.min(lift === Infinity ? 0 : lift, drop + 0.06 * s), -0.42 * s, 0.06 * s);
    this.hipDrop = THREE.MathUtils.damp(this.hipDrop || 0, want, want < (this.hipDrop || 0) ? 16 : 9, dt);
    if (Math.abs(this.hipDrop) < 1e-4) this.hipDrop = 0;
    if (hips && this.hipDrop) {
      hips.getWorldPosition(want3).y += this.hipDrop;
      (this.hipFrom ||= new THREE.Vector3()).copy(hips.position); this.hipSet = true;
      hips.position.copy(hips.parent.worldToLocal(want3));
      hips.updateMatrixWorld(true);
    }
    this.feet.forEach((f, i) => {
      if (!f.ankle || !f.shin || !f.thigh) return;
      const vertical = groundAt && this.sole && f.ground !== undefined;
      if (!vertical && f.weight < 0.03) return;
      f.ankle.getWorldPosition(current);
      const hold = this.keyedPose && gait ? THREE.MathUtils.smoothstep(f.weight, 0, .96) : f.weight;
      if (hold >= 0.03) target.copy(f.lock).sub(current).clampLength(0, 0.30).multiplyScalar(hold).add(current);
      else target.copy(current);
      if (vertical) target.y += f.ground + f.rise + (f.lift || 0) - this.soleY(i);
      else target.y = current.y + (f.lock.y - current.y) * f.weight;
      pole.set(0, 0.18, 1).applyAxisAngle(Y, this.root.rotation.y);
      f.ankle.getWorldQuaternion(f.rotation ||= new THREE.Quaternion());
      reach(f.thigh, f.shin, f.ankle, target, pole);
      if (groundAt && motion.alignFeet && (f.planted || f.weight > 0.03)) {
        const yaw=this.root.rotation.y, sx=Math.sin(yaw)*.16, sz=Math.cos(yaw)*.16;
        const forward=groundAt(target.x+sx,target.z+sz,this.root.position.y);
        const rear=groundAt(target.x-sx,target.z-sz,this.root.position.y);
        // a step edge is not a slope: only tilt the foot on ground that really slopes under it
        const pitch = Math.abs(forward - rear) < 0.12 ? -Math.atan2(forward-rear,.32) : 0;
        pole.set(Math.cos(yaw),0,-Math.sin(yaw));
        q.setFromAxisAngle(pole,THREE.MathUtils.clamp(pitch,-.28,.28)*f.weight);
        f.rotation.premultiply(q);
      }
      f.ankle.parent.getWorldQuaternion(pq);
      f.ankle.quaternion.copy(pq.invert().multiply(f.rotation));
      f.ankle.updateMatrixWorld(true);
      if (vertical) {
        // the foot's tilt moved the sole: one more pass puts it back on the ground
        const err = f.ground + f.rise + (f.lift || 0) - this.soleY(i);
        if (Math.abs(err) > 0.004) {
          f.ankle.getWorldPosition(current); target.copy(current); target.y += err;
          reach(f.thigh, f.shin, f.ankle, target, pole.set(0, 0.18, 1).applyAxisAngle(Y, this.root.rotation.y));
          f.ankle.parent.getWorldQuaternion(pq);
          f.ankle.quaternion.copy(pq.invert().multiply(f.rotation));
          f.ankle.updateMatrixWorld(true);
        }
      }
    });
  }

  // Standing still: a foot left out of place by the last stride of a stop, or by turning on the spot, takes a
  // short lifted step back under the body (one foot at a time, the furthest first), as a person settles into
  // their stance or shuffles round when turning, instead of holding a frozen mid-stride split or twisting on
  // a nailed foot. The step goes to where the standing clip puts that foot.
  settleFeet(dt) {
    const s = this.root.scale.x, yaw = this.root.rotation.y;
    let moving = null, worst = null, far = 0;
    this.feet.forEach((f) => {
      if (!f.ankle) return;
      f.ankle.getWorldPosition(f.home ||= new THREE.Vector3());
      if (f.sx >= 0) moving = f;
      else if (f.planted && f.weight > 0.5) {
        const d = Math.hypot(f.lock.x - f.home.x, f.lock.z - f.home.z) / (0.1 * s);
        const twist = Math.abs(Math.atan2(Math.sin(yaw - (f.lockYaw ?? yaw)), Math.cos(yaw - (f.lockYaw ?? yaw)))) / 0.5;
        const need = Math.max(d, twist);
        if (need > 1 && need > far) { far = need; worst = f; }
      }
    });
    if (!moving && worst && (this.settleWait = (this.settleWait || 0) - dt) <= 0) {
      moving = worst; worst.sx = 0; (worst.sFrom ||= new THREE.Vector3()).copy(worst.lock);
    }
    for (const f of this.feet) {
      if (f !== moving) { f.lift = 0; continue; }
      f.sx = Math.min(1, f.sx + dt / 0.3);
      const e = EASE(f.sx);
      f.lock.x = f.sFrom.x + (f.home.x - f.sFrom.x) * e; f.lock.z = f.sFrom.z + (f.home.z - f.sFrom.z) * e;
      f.lift = Math.sin(Math.PI * f.sx) * 0.055 * s;
      if (f.sx >= 1) { f.sx = -1; f.lift = 0; f.lockYaw = yaw; this.settleWait = 0.05; }
    }
  }

  // Boxer's footwork: each foot stays nailed to the ground until the body has drifted too far from it, then
  // takes a quick lifted step to where the stance wants it. Circling, stepping in and backing off all come out
  // of this, with no foot sliding. The lead (left) foot is ahead, the rear foot back and out.
  fightFeet(dt, w) {
    // a saree or kurta hem would tear between wide-set feet: those wearers keep a narrower stance
    const s = this.root.scale.x * (/saree|kurta/.test(this.tpl.name) ? 0.55 : 1), yaw = this.yaw0;
    fwdV.set(Math.sin(yaw), 0, Math.cos(yaw)); leftV.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.feet.forEach((f, i) => {
      if (!f.ankle || !f.shin || !f.thigh) return;
      const lead = i === 0;
      want.copy(f.anim)
        .addScaledVector(fwdV, (lead ? 0.15 + this.lunge * 0.9 : -0.15) * s)
        .addScaledVector(leftV, (lead ? 0.03 : -0.06) * s);
      if (!f.ok) { (f.fp ||= new THREE.Vector3()).copy(want); f.from ||= new THREE.Vector3(); f.st = -1; f.ok = true; }
      const other = this.feet[1 - i];
      if (f.st < 0 && !(other.st >= 0)) {
        const dx = want.x - f.fp.x, dz = want.z - f.fp.z;
        if (dx * dx + dz * dz > (0.1 * s) ** 2) { f.st = 0; f.from.copy(f.fp); }
      }
      let lift = 0;
      if (f.st >= 0) {
        f.st = Math.min(1, f.st + dt / 0.16);
        f.fp.lerpVectors(f.from, want, EASE(f.st));
        lift = Math.sin(Math.PI * f.st) * 0.055 * s;
        if (f.st >= 1) f.st = -1;
      } else f.fp.y = want.y;
      f.ankle.getWorldPosition(current);
      target.set(f.fp.x, f.fp.y + lift, f.fp.z).sub(current).multiplyScalar(w).add(current);
      pole.set(0, 0.25, 1).applyAxisAngle(Y, this.root.rotation.y + (lead ? 0.15 : -0.5));
      f.ankle.getWorldQuaternion(f.rotation ||= new THREE.Quaternion());
      reach(f.thigh, f.shin, f.ankle, target, pole);
      f.ankle.parent.getWorldQuaternion(pq);
      f.ankle.quaternion.copy(pq.invert().multiply(f.rotation));
      f.ankle.updateMatrixWorld(true);
    });
  }

  shadow(on) {
    if (this._sh === on) return;
    this._sh = on;
    for (const m of this.meshes) m.castShadow = on;
  }

  move(speed, dt, act = 'idle', gait = 'walk', head = 0, motion = {}) {
    const { groundAt, fighting = false, flinch = 0, lockFeet = true, idle = 'idle', tempo = 1 } = motion;
    this.gt = (this.gt || 0) + dt; this.tempo = tempo;
    // On compressed clips the mixer skips constant keys. Restore the last keyed
    // pose before solving again to keep IK and head offsets from accumulating.
    if (this.clipPose) for (const [bone, pose] of this.clipPose) bone.quaternion.copy(pose);
    if (motion.down && this.tpl.clips[motion.down[0]]) {
      if (this.callPhone) this.callPhone.visible = false;
      this.downPose(motion.down[0], motion.down[1], dt);
      if (motion.reaction) (this.reaction ||= new GroundReaction()).apply(this,dt,motion.groundAt,motion.reaction);
      return;
    }
    this.reaction?.reset();
    this.fw = THREE.MathUtils.lerp(this.fw || 0, fighting ? 1 : 0, 1 - Math.exp(-dt * 6));
    if (this.fw < 0.004) this.fw = 0;
    if (flinch > 0.9 && !this.flinchClip) {
      this.flinchClip = Math.random() < 0.5 && this.tpl.combat.hitHead || this.tpl.combat.recoil;
      this.heavy = !!motion.heavy; this.flinchTwist = (Math.random() - 0.5) * (this.heavy ? 0.7 : 0.35);
    }
    const running = gaitFor(this.tpl, speed, gait);
    const still = act === 'idle' && this.tpl.clips[idle] ? idle : act;
    const want = speed > 0.095 ? running : this.tpl.clips[still] && !this.tpl.combat[still] ? still : 'idle';
    if (motion.phase === undefined) advanceGait(this, this.tpl, speed * dt, speed, gait, this.root.scale.x);
    const phase = motion.phase ?? this.phase;
    const k = this.cur == null ? 1 : 1 - Math.exp(-dt * (want.startsWith('sit') || this.cur?.startsWith('sit') ? 5 : 9));
    if (want !== this.cur) {
      const a = this.act[want] ||= this.mixer.clipAction(this.tpl.clips[want]).play();
      if ((this.w[want] || 0) < 0.02 && !this.tpl.gaits[want]) a.time = Math.random() * a.getClip().duration;
      this.cur = want;
    }
    for (const [name, action] of Object.entries(this.act)) {
      const w = THREE.MathUtils.lerp(this.w[name] || 0, name === want ? 1 : 0, k);
      this.w[name] = w < 0.003 ? 0 : w;
      action.enabled = this.w[name] > 0;
      action.setEffectiveWeight(this.w[name]);
      const motion = this.tpl.gaits[name];
      if (motion && action.enabled) {
        action.paused = true;
        action.time = ((phase + motion.offset) % 1) * action.getClip().duration;
      } else if (action.enabled) {
        // one-shots (falls, get-ups) stay frozen on their last pose while they fade out; loops run at this person's tempo
        action.paused = action.loop === THREE.LoopOnce;
        action.timeScale = tempo;
      }
    }
    if (this.hipSet) { this.bones.Hips.position.copy(this.hipFrom); this.hipSet = false; }
    this.mixer.update(dt);
    if (this.clipPose) for (const [bone, pose] of this.clipPose) pose.copy(bone.quaternion);
    poseFace(this, motion, speed, act);
    if (motion.steady) this.steady(motion.steady * THREE.MathUtils.smoothstep(speed, 0.1, 0.7) * (1 - THREE.MathUtils.smoothstep(speed, 1.9, 2.5)) * (1 - this.fw), dt);
    if (motion.balance) {
      const { lean = 0, turn = 0 } = motion.balance;
      // the acceleration lean fades out at a run: the run clips carry their own, and adding it bent runners double
      const runFade = 1 - THREE.MathUtils.smoothstep(speed, 1.8, 3.6);
      this.bones.Hips?.rotateY(turn * .14);
      this.bones.Spine?.rotateX(lean * .42 * runFade);
      this.bones.Spine1?.rotateZ(-turn * .24);
      this.bones.Spine2?.rotateY(-turn * .20);
      this.bones.Head?.rotateX(-lean * .24 * runFade);
      this.bones.Head?.rotateZ(turn * .12);
    }
    // a runner's torso stays near upright (the sprint clips hunched it ~33° forward at full speed)
    if (speed > 2.2 && !this.pt && this.fw < 0.15 && !motion.down) uprightSpine(this.bones, this.root.rotation.y, speed, motion.balance?.lean || 0, THREE.MathUtils.smoothstep(speed, 2.2, 3.2));
    this.streetAction(speed < .25 && !fighting && !this.pt ? act : null, this.mixer.time);
    this.hy = THREE.MathUtils.lerp(this.hy || 0, head, 1 - Math.exp(-dt * 4));
    if ((Math.abs(this.hy) > 0.02 || flinch > 0) && this.bones.Head) {
      for (const [b, w] of [[this.bones.Neck, 0.4], [this.bones.Head, 0.6]]) {
        if (!b) continue;
        q.setFromAxisAngle(Y, this.hy * w - flinch * 0.16 * w);
        b.getWorldQuaternion(pq); q.multiply(pq);
        b.parent.getWorldQuaternion(pq);
        b.quaternion.copy(pq.invert().multiply(q));
      }
    }
    if (this.headForward && !fighting && flinch < .02 && (motion.standing || speed > .12)) {
      this.alignAdultGaze(1 - THREE.MathUtils.smoothstep(speed, 1.7, 3.4));
    }
    // stance legs only while (nearly) standing: an approaching fighter runs normally
    const stance = this.fw * (1 - THREE.MathUtils.smoothstep(speed, 0.45, 1.3));
    if (stance > 0.01) {
      for (const f of this.feet) f.ankle?.getWorldPosition(f.anim ||= new THREE.Vector3());
    }
    this.yaw0 = this.root.rotation.y;
    this.bodyMotion(stance, flinch);
    // World-space limb queries update their own branches. The renderer updates the full rig.
    if (stance > 0.01) this.fightFeet(dt, stance);
    else {
      for (const f of this.feet) f.ok = false;
      if (lockFeet) this.plantFeet(want, phase, dt, groundAt, motion);
    }
    if (this.pt > 0) {
      this.pt += dt;
      if (this.pt >= PUNCH_LENGTH) this.pt = 0;
    }
    if (this.pt > 0 || this.fw > 0.01 || flinch > 0.02) this.upperBody(flinch);
  }
}

// env-life: an umbrella held up in the right hand, or both hands over the head in the rain
const wpA = new THREE.Vector3(), wpB = new THREE.Vector3();
function weatherArms(a, p) {
  const r = a.root, s = r.scale.x, yaw = r.rotation.y, c = Math.cos(yaw), sn = Math.sin(yaw);
  const cover = p.coverO || 0, umb = p.umbO || 0;
  if (cover > 0.02 && a.bones.Head) {
    a.bones.Head.getWorldPosition(wpA);
    for (const [side, x] of [['Left', 0.09], ['Right', -0.09]]) {
      wpB.set(x * c + 0.06 * sn, 0.14, -x * sn + 0.06 * c).multiplyScalar(s).add(wpA);
      a.handTo(side, wpB, Math.min(1, cover));
    }
  } else if (umb > 0.02) {
    // local: right of the body (-x), in front (+z), a little above the shoulder
    wpB.set(-0.14 * c + 0.27 * sn, 1.22, 0.14 * sn + 0.27 * c).multiplyScalar(s).add(r.position);
    a.handTo('Right', wpB, Math.min(1, umb * 1.5));
    (p.uh ||= new THREE.Vector3());
    a.bones.RightHand ? a.bones.RightHand.getWorldPosition(p.uh) : p.uh.copy(wpB);
  }
}

export class AvatarPool {
  // far: draw people past `farPose` m from baked vertex animation (people-far.js) instead of skinned avatars
  constructor(scene, capacity = 90, { far = false } = {}) {
    this.scene = scene;
    this.capacity = capacity;
    this.templates = A.templates || A.people;   // live: districts may append templates after boot
    this.free = this.templates.map(() => []);
    this.active = new Set();
    this.count = 0;
    this.nearPose = 18; this.midPose = 34;   // m: posed every frame / every 2nd frame / every 4th beyond
    this.far = far && this.templates.length ? new FarCrowd(scene, this.templates, capacity) : null;
    this.farPose = 36; this.farPeople = new Set();
    this.lod = { tick: 0, slots: 0, m: new THREE.Matrix4(), frustum: new THREE.Frustum(), s: new THREE.Vector3(), sphere: new THREE.Sphere() };
    this._candidates = []; this._candPool = []; this._selected = new Set(); this._farSet = new Set();
    this._groundAt = null; this._curY = 0;
    this._boundGround = (x, z) => this._groundAt(x, z, this._curY);
  }

  adopt(person, avatar) {
    this.scene.attach(avatar.root);
    person.av = avatar; this.active.add(person); this.count++;
  }

  // Animation LOD. Near people (and anyone fighting, falling, punched, hit or holding an umbrella) are
  // posed every frame with foot IK; further out the pose is re-sampled every 2nd, then every 4th frame with
  // the elapsed time (the body itself still moves every frame), people outside the view are not re-posed,
  // and when a person's pose and place are both unchanged their skeleton is neither re-walked nor re-uploaded.
  // Past a per-frame time budget the remaining (non-critical, not near) poses wait for a later frame.
  update(people, fx, fz, dt, rIn, visible, groundAt, levelAware = false, camera = null) {
    const lod = this.lod;
    if (camera) { camera.updateMatrixWorld(); lod.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse); lod.frustum.setFromProjectionMatrix(lod.m); }
    const t0 = performance.now(), budget = this.budgetMs ?? 4;

    const candidates = this._candidates, candPool = this._candPool;
    candidates.length = 0;
    let cIdx = 0;
    if (rIn > 0) for (let i = 0; i < people.length; i++) {
      const p = people[i], d2 = (p.x - fx) ** 2 + (p.z - fz) ** 2;
      if (p.pin) {
        const e = candPool[cIdx] || (candPool[cIdx] = { score: 0, p: null });
        e.score = -1e3; e.p = p; candidates.push(e); cIdx++;
      } else if (d2 < (rIn + (p.av ? 5 : 0)) ** 2 && visible(p)) {
        const e = candPool[cIdx] || (candPool[cIdx] = { score: 0, p: null });
        e.score = Math.sqrt(d2) - (p.av ? 4 : 0); e.p = p; candidates.push(e); cIdx++;
      }
    }
    if (candidates.length > 1) candidates.sort((a, b) => a.score - b.score);
    const selected = this._selected, limit = Math.min(candidates.length, this.limit || this.capacity);
    selected.clear();
    for (let i = 0; i < limit; i++) selected.add(candidates[i].p);
    // far tier: everyone past farPose (back to a full avatar inside farPose - 3 m) who is just standing,
    // sitting or walking about, once their template's poses are baked
    const far = this.far, farSet = this._farSet;
    farSet.clear();
    if (far) {
      if (far.queue.length) far.bake(1.5);
      far.begin();
      for (const p of selected) {
        if (p.pin || p.flinch || p.fall || p.body || p.doPunch || p.mode === 'fight' || p.umbO > 0.02 || p.coverO > 0.02 || (p.av && (p.av.pt || p.av.fw > 0.01))) continue;
        const r = p.vat ? this.farPose - 3 : this.farPose;
        if ((p.x - fx) ** 2 + (p.z - fz) ** 2 > r * r && far.add(p, dt)) farSet.add(p);
      }
      for (const p of this.farPeople) if (!farSet.has(p)) p.vat = false;
      for (const p of farSet) p.vat = true;
      this.farPeople.clear();
      for (const p of farSet) this.farPeople.add(p);
      far.end();
    }
    for (const p of this.active) {
      if (selected.has(p) && !farSet.has(p)) continue;
      p.av.root.visible = false;
      p.av.root.removeFromParent();
      this.free[p.visualTpl ?? p.tpl].push(p.av); p.av = null;
      this.active.delete(p);
    }
    this._groundAt = groundAt;
    for (const p of selected) {
      if (farSet.has(p)) continue;
      if (!p.av) {
        const id = p.visualTpl ?? p.tpl;
        const available = this.free[id] ??= []; // Districts can register additional templates after boot.
        let a = available.pop();
        if (!a) {
          if (this.count >= this.capacity) {
            const old = this.free.find((list) => list?.length)?.pop();
            if (old) {
              old.dispose();
              this.count--;
            }
          }
          a = new Avatar(this.templates[id]); a.root.userData.noReflect = true; this.count++;
        }
        this.scene.add(a.root);
        p.av = a; a.root.visible = true; this.active.add(p);
        applyWardrobe(a, p.palette);
        a.gt = p.vt || 0;
        if (a.face) a.face.morphTargetInfluences.fill(0);
        a.pt = 0; a.strike = null; a.hy = 0; a.cur = null; a.fw = 0;
        for (const f of a.feet) { f.weight = 0; f.planted = false; }
      }
      const a = p.av, r = a.root, f = p.fall || 0, mocapFall = Boolean(a.tpl.clips.fall);
      // full-body one-shots: a dive out of a car's way, or knocked down (punch / car) and getting back up
      const down = p.body && a.tpl.clips[p.body[0]] ? p.body : !mocapFall || !f ? null : p.mode === 'getup' ? ['getup', p.upT || 0] : [p.fallClip || 'fall', p.downT || 0];
      r.position.set(p.x, p.y + (mocapFall ? 0 : f * 0.12), p.z);
      r.rotation.set(mocapFall ? 0 : -f * Math.PI / 2 * 0.96, p.yaw, 0, 'YXZ'); r.scale.setScalar(p.s);
      const d2 = (p.x - fx) ** 2 + (p.z - fz) ** 2;
      a.shadow(d2 < 19 ** 2);
      if (a.scanNear) {
        const near = d2 < (a.scanNear.visible ? 8.5 : 7.5) ** 2;
        a.scanNear.visible = near;
        a.scanFar.visible = !near;
      }
      if (a.adultNear) {
        const detail = d2 < (a.adultNear[0].visible ? 8.5 : 7.5) ** 2;
        for (const mesh of a.adultNear) mesh.visible = detail;
        for (const mesh of a.adultCompact) mesh.visible = !detail;
      }
      if (p.doPunch) { a.punch(p.doPunch); p.doPunch = 0; }
      p.poseTime = (p.poseTime || 0) + dt;
      lod.s.set(p.x, p.y + 0.9 * p.s, p.z);
      const seen = !camera || lod.frustum.intersectsSphere(lod.sphere.set(lod.s, 1.35 * p.s));
      const critical = !a.cur || a.pt || p.flinch || f || p.body || p.mode === 'fight' || a.fw > 0.01 || p.umbO > 0.02 || p.coverO > 0.02;
      if (!seen && !critical) {
        r.visible = d2 < 19 ** 2;
        if (!r.visible || d2 > 9) {
          const every = 6;
          const due = r.visible && p.poseTime >= (every - 0.5) / 60 && ((lod.tick + (a.slot ??= lod.slots++)) % every === 0 || p.poseTime > every / 60 + 0.08);
          if (!due || performance.now() - t0 > budget) { freeze(a); continue; }
        }
      } else {
        r.visible = true;
        if (!critical && d2 > this.nearPose ** 2) {
          // every 2nd frame to 34 m, every 4th beyond (staggered by person)
          const every = d2 < this.midPose ** 2 ? 2 : 4;
          const due = p.poseTime >= (every - 0.5) / 60 && ((lod.tick + (a.slot ??= lod.slots++)) % every === 0 || p.poseTime > every / 60 + 0.05);
          if (!due || performance.now() - t0 > budget) { freeze(a); continue; }
        }
      }
      const poseTime = Math.min(p.poseTime, 0.25); p.poseTime = 0;
      thaw(a);
      this._curY = p.y;
      a.move(f > 0 ? 0 : p.animSpeed || 0, poseTime, f > 0 ? 'idle' : p.act || 'idle', p.gait, p.head, {
        phase: p.phase ?? p.ph, groundAt: levelAware ? this._boundGround : groundAt,
        lockFeet: d2 < 22 ** 2 && !down, onStep: d2 < 12 ** 2 && !down ? this.onStep : undefined, fighting: p.mode === 'fight', flinch: p.flinch, down,
        idle: p.idle, tempo: p.tempo, heavy: p.heavy, facePhase: p.ph,
        standing: p.mode === 'stand' && /^(idle|idle2|talk|talkI|phoneI|phone|fold|agree|yes|no|headShake)$/.test(p.act || 'idle'),
        alignFeet: Boolean(a.tpl.pedestrian) && d2 < 12 ** 2,
        reaction: f > 0 && d2 < 22 ** 2 ? {time:p.mode === 'getup' ? p.upT : p.downT, recovering:p.mode === 'getup',vx:p.kx,vz:p.kz} : null,
      });
      if (a.scanContacts) a.scanContacts.update(a, p.y, d2 < 12 ** 2 && !down && !f ? groundAt : null);
      if (!down && !f && (p.umbO > 0.02 || p.coverO > 0.02)) weatherArms(a, p);
      a.posed = true;
    }
    lod.tick++;
  }
}
const skeletonUpdate = THREE.Skeleton.prototype.update, keep = () => {};
// A person who was not re-posed this frame: if the body has not moved either, its bones keep last frame's
// world matrices and bone texture. Otherwise the skeleton follows the moved body as usual.
function freeze(a) {
  const r = a.root, k = a.key ||= new Float64Array(6);
  const still = !a.posed && k[0] === r.position.x && k[1] === r.position.y && k[2] === r.position.z && k[3] === r.rotation.x && k[4] === r.rotation.y && k[5] === r.scale.x;
  k[0] = r.position.x; k[1] = r.position.y; k[2] = r.position.z; k[3] = r.rotation.x; k[4] = r.rotation.y; k[5] = r.scale.x;
  a.posed = false;
  if (still === a.frozen) return;
  a.frozen = still; r.matrixWorldAutoUpdate = !still;
  for (const sk of a.skeletons ||= [...new Set(a.meshes.map((m) => m.skeleton).filter(Boolean))]) sk.update = still ? keep : skeletonUpdate;
}
function thaw(a) {
  a.key?.fill(NaN);
  if (!a.frozen) return;
  a.frozen = false; a.root.matrixWorldAutoUpdate = true;
  for (const sk of a.skeletons) sk.update = skeletonUpdate;
}

const base = (n) => n.replace(/^mixamorig:?/, '').replace(/_\d+$/, '');
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new THREE.Vector3();
const X = new THREE.Vector3(1, 0, 0), Z = new THREE.Vector3(0, 0, 1);

// ---------- static posed people (bike riders, sitting) ----------
// Rotate a bone in WORLD space about its own pivot (children follow).
function rotWorld(bone, axis, ang, update = true) {
  if (!bone?.parent) return;
  bone.parent.getWorldQuaternion(_q2);
  bone.getWorldQuaternion(_q);
  const d = new THREE.Quaternion().setFromAxisAngle(axis, ang);
  bone.quaternion.copy(_q2.invert().multiply(d.multiply(_q)));
  if (update) bone.updateMatrixWorld(true);
}

function poseRider(root, pose) {
  root.updateMatrixWorld(true);
  const bones = {}; root.traverse((o) => { if (o.isBone) bones[base(o.name)] = o; });
  const B = (n) => bones[n] || bones['mixamorig' + n];
  if (pose === 'ride' || pose === 'sit') {
    for (const s of ['Left', 'Right']) {
      rotWorld(B(s + 'UpLeg'), X, -1.45);
      rotWorld(B(s + 'UpLeg'), Y, (s === 'Left' ? 1 : -1) * (pose === 'ride' ? .22 : .10));
      rotWorld(B(s + 'Leg'), X, pose === 'ride' ? 1.25 : 1.5);
    }
  }
  if (pose === 'ride') {
    rotWorld(B('Spine'), X, 0.18);
    for (const s of ['Left', 'Right']) {
      const sg = s === 'Left' ? 1 : -1;
      const arm = B(s + 'Arm');
      const fore = B(s + 'ForeArm'), hand = B(s + 'Hand');
      if (!arm || !fore || !hand) continue;
      // aim the upper arm forward-down toward the handlebar
      arm.getWorldPosition(_v); const fa = B(s + 'ForeArm').getWorldPosition(new THREE.Vector3());
      const cur = fa.sub(_v).normalize(), want = new THREE.Vector3(sg * 0.25, -0.55, 0.8).normalize();
      const d = new THREE.Quaternion().setFromUnitVectors(cur, want);
      arm.parent.getWorldQuaternion(_q2); arm.getWorldQuaternion(_q);
      arm.quaternion.copy(_q2.invert().multiply(d.multiply(_q))); arm.updateMatrixWorld(true);
      fore.getWorldPosition(_v); const hp = hand.getWorldPosition(new THREE.Vector3());
      const cur2 = hp.sub(_v).normalize(), want2 = new THREE.Vector3(sg * 0.05, -0.2, 1).normalize();
      fore.parent.getWorldQuaternion(_q2); fore.getWorldQuaternion(_q);
      fore.quaternion.copy(_q2.invert().multiply(new THREE.Quaternion().setFromUnitVectors(cur2, want2).multiply(_q))); fore.updateMatrixWorld(true);
    }
  }
  root.updateMatrixWorld(true);
  return B;
}

const seatRigCache = new WeakMap();
function seatedRig(template, style) {
  if (!seatRigCache.has(template)) seatRigCache.set(template, new Map());
  const cache = seatRigCache.get(template);
  if (!cache.has(style)) {
    const root = SkeletonUtils.clone(template.root);
    if (style === 'bike') poseRider(root, 'ride');
    else if (template.clips.sitC) {
      const mixer = new THREE.AnimationMixer(root);
      mixer.clipAction(template.clips.sitC).play(); mixer.setTime(.68);
    } else poseRider(root, 'sit');
    const pose = Object.entries(getBones(root)).map(([name, bone]) => [name, bone.quaternion.clone()]);
    cache.set(style, pose);
  }
  return cache.get(style);
}

// Bake a low-cost distant rider, expressed relative to the hips and facing +Z.
export function bakePose(tpl, pose = 'ride') {
  const root = SkeletonUtils.clone(tpl.root);
  const B = poseRider(root, pose);
  const hips = (B('Hips') || root).getWorldPosition(new THREE.Vector3());
  const out = [];
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.skeleton.update();
    const src = o.geometry, n = src.attributes.position.count;
    const pos = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); v.sub(hips);
      pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (src.attributes.uv) g.setAttribute('uv', src.attributes.uv);
    if (src.index) g.setIndex(src.index);
    g.computeVertexNormals();
    out.push({ geo: g, mat: o.material });
  });
  return out;
}
