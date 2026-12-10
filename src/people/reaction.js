import * as THREE from 'three';

const { damp, clamp } = THREE.MathUtils;
const acceleration = new THREE.Vector3();
const limbTarget = new THREE.Vector3();
const axis = new THREE.Vector3();
const LIMBS = [['LeftHand','LeftArm',.078],['RightHand','RightArm',.078],['LeftFoot','LeftUpLeg',.095],['RightFoot','RightUpLeg',.095]];

// The body uses the authored fall and recovery clips. The limb endpoints preserve velocity
// over the transition, collide with terrain, and are pulled back toward the mocap by springs.
export class GroundReaction {
  constructor() {
    this.nodes = LIMBS.map(() => ({
      position:new THREE.Vector3(), velocity:new THREE.Vector3(), goal:new THREE.Vector3(), anchor:new THREE.Vector3(),
    }));
    this.weight=0; this.valid=false;
  }

  reset() {
    this.valid=false; this.weight=0;
  }

  apply(avatar, dt, groundAt, physics) {
    if (!groundAt || !physics) { this.reset(); return; }
    const weight = physics.recovering ? 1-clamp(physics.time / .65,0,1) : clamp(.2+physics.time*3.8,0,1);
    this.weight = damp(this.weight,weight,10,dt);
    if (this.weight < .01) return;
    for (let i=0; i<LIMBS.length; i++) {
      const [end, joint, radius] = LIMBS[i];
      if (!avatar.bones[end] || !avatar.bones[joint]) continue;
      const n=this.nodes[i];
      avatar.bones[end].getWorldPosition(n.goal);
      avatar.bones[joint].getWorldPosition(n.anchor);
      if (!this.valid || n.goal.distanceToSquared(n.position)>1.6) {
        n.position.copy(n.goal);
        n.velocity.set((physics.vx||0)*.63,0,(physics.vz||0)*.63);
      }
      const travel = Math.min(.05, dt);
      const steps = Math.max(1,Math.ceil(travel * 120));
      const h = travel / steps;
      for (let j=0; j<steps; j++) {
        acceleration.subVectors(n.goal,n.position).multiplyScalar(70).addScaledVector(n.velocity,-12);
        acceleration.y -= 8.4;
        n.velocity.addScaledVector(acceleration,h).clampLength(0,5.3);
        n.position.addScaledVector(n.velocity,h);
        const ground = groundAt(n.position.x,n.position.z,avatar.root.position.y) + radius;
        if (n.position.y < ground) {
          n.position.y=ground;
          n.velocity.y=Math.max(0,n.velocity.y)*.22;
          n.velocity.x*=.64; n.velocity.z*=.64;
        }
        const span=n.anchor.distanceTo(n.goal)+.12;
        axis.subVectors(n.position,n.anchor);
        if (axis.lengthSq() > span*span) {
          axis.normalize();
          n.position.copy(n.anchor).addScaledVector(axis,span);
          n.velocity.addScaledVector(axis,-Math.max(0,n.velocity.dot(axis)));
        }
      }
      limbTarget.copy(n.position);
      if (i<2) avatar.handTo(i===0?'Left':'Right',limbTarget,this.weight);
      else avatar.footTo(i-2,limbTarget,this.weight);
    }
    this.valid=true;
  }
}
