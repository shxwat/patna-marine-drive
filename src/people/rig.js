import * as THREE from 'three';

const current = new THREE.Vector3(), desired = new THREE.Vector3();
const rotation = new THREE.Quaternion(), parentRotation = new THREE.Quaternion();

export function aimJoint(joint, child, target) {
  joint.getWorldPosition(current);
  child.getWorldPosition(desired);
  desired.sub(current).normalize();
  current.negate().add(target).normalize();
  rotation.setFromUnitVectors(desired, current);
  joint.getWorldQuaternion(parentRotation);
  rotation.multiply(parentRotation);
  joint.parent.getWorldQuaternion(parentRotation);
  joint.quaternion.copy(parentRotation.invert().multiply(rotation));
  joint.updateMatrixWorld(true);
}

const start = new THREE.Vector3(), mid = new THREE.Vector3(), end = new THREE.Vector3();
const axis = new THREE.Vector3(), bend = new THREE.Vector3(), elbow = new THREE.Vector3(), tip = new THREE.Vector3();

const originalJoint = new THREE.Quaternion(), originalHinge = new THREE.Quaternion();
export function reach(joint, hinge, hand, target, pole, influence = 1) {
  if (!joint || !hinge || !hand || influence <= 0) return;
  joint.getWorldPosition(start);
  hinge.getWorldPosition(mid);
  hand.getWorldPosition(end);
  const a = start.distanceTo(mid), b = mid.distanceTo(end);
  axis.subVectors(target, start);
  const d = Math.min(a + b - 0.006, Math.max(Math.hypot(a - b, Math.min(a, b) * .28), axis.length()));
  if (axis.lengthSq() < 1e-8 || d <= 0) return;
  axis.normalize();
  bend.copy(pole).addScaledVector(axis, -pole.dot(axis));
  if (bend.lengthSq() < 1e-5) bend.subVectors(mid, start).addScaledVector(axis, -axis.dot(bend));
  bend.normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  elbow.copy(start).addScaledVector(axis, along).addScaledVector(bend, Math.sqrt(Math.max(0, a * a - along * along)));
  tip.copy(start).addScaledVector(axis, d);
  if (influence < 1) { originalJoint.copy(joint.quaternion); originalHinge.copy(hinge.quaternion); }
  aimJoint(joint, hinge, elbow);
  aimJoint(hinge, hand, tip);
  if (influence < 1) {
    joint.quaternion.slerp(originalJoint, 1 - influence);
    hinge.quaternion.slerp(originalHinge, 1 - influence);
    joint.updateMatrixWorld(true);
  }
}

const boneName = (name) => name.replace(/^mixamorig\d*:?/, '').replace(/_\d+$/, '');

export function getBones(root) {
  const bones = {};
  root.traverse((o) => { if (o.isBone) bones[boneName(o.name)] = o; });
  return bones;
}

export function measureGaits(template) {
  const bones = getBones(template.root);
  const mixer = new THREE.AnimationMixer(template.root);
  const gaits = {};
  const frames = 48, h = new THREE.Vector3(), t = new THREE.Vector3();
  for (const name of ['walk', 'walk2', 'walkF', 'run', 'sprint']) {
    const clip = template.clips[name];
    if (!clip || !bones.LeftFoot || !bones.RightFoot) continue;
    const action = mixer.clipAction(clip).play();
    const samples = ['Left', 'Right'].map(() => []);
    for (let i = 0; i < frames; i++) {
      mixer.setTime(i / frames * clip.duration);
      template.root.updateMatrixWorld(true);
      ['Left', 'Right'].forEach((side, leg) => {
        bones[side + 'Foot'].getWorldPosition(h);
        (bones[side + 'ToeBase'] || bones[side + 'Foot']).getWorldPosition(t);
        samples[leg].push([Math.min(h.y, t.y), (h.z + t.z) * 0.5]);
      });
    }
    action.stop();
    const backwards = [], contacts = samples.map((poses) => {
      const lo = Math.min(...poses.map(([y]) => y)), hi = Math.max(...poses.map(([y]) => y));
      return poses.map(([y], i) => {
        const prev = poses[(i + frames - 1) % frames][1], next = poses[(i + 1) % frames][1];
        const travel = (prev - next) * frames * 0.5;
        const nearGround = y < lo + (hi - lo) * 0.26 + 0.014;
        if (nearGround && travel > 0.25) backwards.push(travel);
        return nearGround && travel > 0.12 ? 1 : 0;
      });
    });
    backwards.sort((a, b) => a - b);
    const stride = THREE.MathUtils.clamp(backwards[Math.floor(backwards.length * 0.48)] || (name === 'run' || name === 'sprint' ? 3.7 : 1.5) * clip.duration, 0.72, 4.4);
    const phase = contacts[0].findIndex((value, i, row) => value && !row[(i + frames - 1) % frames]);
    gaits[name] = { stride, offset: Math.max(0, phase) / frames, contacts };
  }
  mixer.uncacheRoot(template.root);
  return gaits;
}

export function prepareCombat(template) {
  const bones = getBones(template.root);
  const mixer = new THREE.AnimationMixer(template.root);
  const upper = /^(?:Spine\d*|Neck\d*|Head|(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand\w*))$/;
  const moves = {};
  const chest = new THREE.Vector3(), wrist = [new THREE.Vector3(), new THREE.Vector3()];
  for (const name of ['jab', 'cross', 'hook', 'recoil', 'hitHead']) {
    const clip = template.clips[name];
    if (!clip) continue;
    const tracks = clip.tracks.flatMap((track) => {
      const key = boneName(track.name.split('.')[0]);
      return track.name.endsWith('.quaternion') && upper.test(key) ? [[key, track.createInterpolant()]] : [];
    });
    const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play();
    const baseline = [0, 0];
    let reach = -Infinity, contact = clip.duration * 0.48, hand = 'RightHand';
    for (let i = 0; i < 28; i++) {
      const t = i / 28 * clip.duration;
      mixer.setTime(t); template.root.updateMatrixWorld(true);
      (bones.Spine2 || bones.Spine).getWorldPosition(chest);
      ['LeftHand', 'RightHand'].forEach((key, side) => {
        bones[key].getWorldPosition(wrist[side]);
        const forward = wrist[side].z - chest.z;
        if (i === 0) baseline[side] = forward;
        const extension = forward + (forward - baseline[side]) * 0.28;
        if (extension > reach) { reach = extension; contact = t; hand = key; }
      });
    }
    action.stop();
    moves[name] = { tracks, duration: clip.duration, contact, hand };
  }
  mixer.uncacheRoot(template.root);
  return moves;
}

// Keep locomotion usable when the optional motion pack fails to load. These small clips
// are generated in each avatar's rest orientations and share the normal gait/IK path.
export function fallbackMotion(root) {
  const bones = getBones(root);
  root.updateMatrixWorld(true);
  const axes = {x:new THREE.Vector3(1,0,0),y:new THREE.Vector3(0,1,0),z:new THREE.Vector3(0,0,1)};
  const rest = new THREE.Quaternion(), rot = new THREE.Quaternion();
  function clip(name,duration,evaluate) {
    const keys = new Float32Array(17), tracks = [];
    for (let i=0;i<keys.length;i++) keys[i]=i*duration/(keys.length-1);
    for (const [key,bone] of Object.entries(bones)) {
      const motion = evaluate(key,0);
      if (!motion) continue;
      bone.parent.getWorldQuaternion(rest).invert();
      const axis = axes[motion[0]].clone().applyQuaternion(rest);
      const values = new Float32Array(keys.length*4);
      keys.forEach((time,i)=>{
        rot.setFromAxisAngle(axis,evaluate(key,time/duration)[1]).multiply(bone.quaternion);
        rot.toArray(values,i*4);
      });
      tracks.push(new THREE.QuaternionKeyframeTrack(bone.name+'.quaternion',keys,values));
    }
    return new THREE.AnimationClip(name,duration,tracks);
  }
  const locomotion = (name,duration,strength) => clip(name,duration,(bone,progress)=>{
    const side=bone.startsWith('Left')?1:-1;
    const cycle=Math.sin(progress*Math.PI*2)*side, phase=Math.sin(progress*Math.PI*2+Math.PI*.35)*side;
    if (/^(Left|Right)Arm$/.test(bone)) return ['z',-side*(1.28+cycle*strength*.16)];
    if (/^(Left|Right)ForeArm$/.test(bone)) return ['x',-strength*.28];
    if (/UpLeg$/.test(bone)) return ['x',cycle*strength*.67];
    if (/^(Left|Right)Leg$/.test(bone)) return ['x',Math.max(0,phase)*strength*.88];
    if (bone==='Spine') return ['y',Math.sin(progress*Math.PI*2)*strength*.11];
    return null;
  });
  const idle=locomotion('idle',3.5,.035);
  const clips={idle,walk:locomotion('walk',1.04,.61),run:locomotion('run',.76,1.10)};
  clips.sitC=clip('sitC',1.7,(bone,progress)=>{
    if (/UpLeg$/.test(bone)) return ['x',-1.43];
    if (/^(Left|Right)Leg$/.test(bone)) return ['x',1.37];
    if (/^(Left|Right)Arm$/.test(bone)) return ['z',(bone.startsWith('Left')?-1:1)*1.25];
    if (bone==='Spine') return ['x',Math.sin(progress*Math.PI*2)*.026];
    return null;
  });
  return {clips,gaits:measureGaits({root,clips}),combat:{}};
}
