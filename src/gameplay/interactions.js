import * as THREE from 'three';
import { bounds } from './player.js';
import { circleOBB, sameLevel, vehicleBox } from '../core/collision.js';
import { cabinAperture } from '../vehicles/cabin-entry.js';
import { A } from '../core/assets.js';

const { clamp, lerp, smoothstep } = THREE.MathUtils;
const angle = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const ease = (p) => smoothstep(p, 0, 1);
const profiles = {
  car: { transfer: 1.08, pause: .29 },
  auto: { transfer: .88, pause: .24 },
  tall: { transfer: 1.31, pause: .33 },
  bike: { transfer: 1.03, pause: .26 },
  scooter: { transfer: .88, pause: .24 },
};
// a model has working front doors when its GLB carries the hinge empties (tools/blender/rig_*_doors.py)
const riggedCabins = new Map();
export const hasRiggedDoors = (vehicle) => {
  if (!riggedCabins.has(vehicle.variant)) {
    const node = A.veh[vehicle.variant]?.node;
    riggedCabins.set(vehicle.variant, Boolean(node?.getObjectByName('front_door_driver') || node?.getObjectByName('s11_door_driver')));
  }
  return riggedCabins.get(vehicle.variant);
};
// Every vehicle can be taken: bikes and autos are mounted in the open, rigged doors swing, and closed
// cabins without door parts use a short dithered fade at the driver door (the evicted driver fades out
// of the seat and in again standing clear of the body) so no body is seen passing through the shell.
// Parked cars without a driver are entered directly.
export const AI_TAKE_SPEED = 4.5;   // m/s: traffic slower than this pulls up when you go for its door
export const supportsInteraction = (vehicle) => Boolean(vehicle?.dims && vehicle.variant);
const sealedCabin = (vehicle, pv) => !['bike','auto'].includes(vehicle.type) && !(pv ? pv.doors.size : hasRiggedDoors(vehicle));

// Fade one avatar (player or evicted driver) by swapping in private transparent copies of its materials.
function setOpacity(av, alpha) {
  const meshes = av.meshes || [];
  if (alpha >= .999) {
    if (av.fadeMats) { meshes.forEach((m,i)=>{ m.material = av.fadeMats.original[i]; }); av.fadeMats.on = false; }
    av.root.visible = true; av.faded = false;
    return;
  }
  if (!av.fadeMats) {
    const original = meshes.map(m=>m.material), copies = new Map();
    const faded = original.map(mat => {
      if (Array.isArray(mat)) return mat;
      if (!copies.has(mat)) { const c = mat.clone(); c.alphaHash = true; copies.set(mat,c); }   // dithered: depth stays correct, no sorting
      return copies.get(mat);
    });
    av.fadeMats = { original, faded, list:[...copies.values()], on:false };
  }
  if (!av.fadeMats.on) { meshes.forEach((m,i)=>{ m.material = av.fadeMats.faded[i]; }); av.fadeMats.on = true; }
  for (const c of av.fadeMats.list) c.opacity = alpha;
  av.root.visible = alpha > .01; av.faded = alpha <= .01;
}
const profileFor = (v) => v.type === 'bike' ? (v.variant === 'Motorbike_02' || /Activa/i.test(v.variant) ? profiles.scooter : profiles.bike)
  : v.type === 'auto' ? profiles.auto : /^(bus|truck)$/.test(v.type) ? profiles.tall : profiles.car;

const toLocal = (v, x, z) => {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  return { x: (x - v.x) * c - (z - v.z) * s, z: (x - v.x) * s + (z - v.z) * c };
};
const toWorld = (v, x, z) => {
  const c = Math.cos(v.yaw), s = Math.sin(v.yaw);
  return { x: v.x + x * c + z * s, z: v.z - x * s + z * c };
};
const grip = new THREE.Vector3(), hip = new THREE.Vector3(), foot = new THREE.Vector3();
const localSeat = new THREE.Vector3(), target = new THREE.Vector3();
const normal = new THREE.Vector3(), doorPoint = new THREE.Vector3(), shoulder = new THREE.Vector3();
const elbow = new THREE.Vector3(), wrist = new THREE.Vector3();
const standingFeet = [new THREE.Vector3(),new THREE.Vector3()];
const leanAxis = new THREE.Vector3(), leanQ = new THREE.Quaternion(), leanParent = new THREE.Quaternion(), leanTmp = new THREE.Quaternion();
const cabinKeys = [0,1,2,3,4].map(()=>new THREE.Vector3()), footKey = new THREE.Vector3();
const cabinWorld = new THREE.Vector3(), cabinTo = new THREE.Vector3(), cabinFoot = new THREE.Vector3(), cabinPlant = new THREE.Vector3(), cabinPlant2 = new THREE.Vector3();

export class VehicleInteractions {
  constructor(services) {
    Object.assign(this, services);
    this.active = null;
    this.seatLook = 0;
    this.driverClock = 0;
    this.last = 'idle';
  }

  pointClear(vehicle, x, z, radius, height, crowds = false) {
    const ground = this.world.heightAt(x, z, vehicle.y);
    if (Math.abs(ground - vehicle.y) > .56 || bounds(x, z, radius, this.world, true, vehicle.x, ground)) return false;
    if (this.world.near(z).some(wall => circleOBB(x, z, radius, wall, undefined, vehicle.y + height))) return false;
    if (this.obstacles(vehicle, x, z).some(v => circleOBB(x, z, radius, vehicleBox(v)))) return false;
    return !crowds || !this.crowd.nearby(x, z, ground, radius + .29).some(p => p.mode !== 'flee');
  }

  route(v, end) {
    const w = this.walker, start = toLocal(v, w.x, w.z), half = v.dims.L / 2;
    const edge = v.dims.W / 2 + w.r + .11;
    const clearSegment = (a, b) => {
      const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / .22);
      const box = vehicleBox(v);
      for (let i = 1; i <= n; i++) {
        const p = toWorld(v, lerp(a.x, b.x, i / n), lerp(a.z, b.z, i / n));
        if (circleOBB(p.x, p.z, w.r + .035, box) || !this.pointClear(v, p.x, p.z, w.r, .25)) return false;
      }
      return true;
    };
    if (clearSegment(start, end)) return [end];
    const side = Math.sign(start.x) || -end.side;
    const around = [-1, 1].flatMap(sign => {
      const z = sign * (half + w.r + .24);
      // round the nose or the tail; from a cramped side (against the median) straight to the corner
      return [[{ x: side * edge, z }, { x: end.side * edge, z }, end], [{ x: end.side * edge, z }, end]];
    }).filter(path => path.every((p, i) => clearSegment(i ? path[i - 1] : start, p)));
    return around.sort((a, b) => Math.abs(a[0].z - start.z) - Math.abs(b[0].z - start.z))[0];
  }

  // fade: go through without door parts (closed cabins that have none, or a rigged cabin entered by the
  // passenger door when the driver's side is blocked and a passenger sits behind that door)
  access(v, side, exiting, pv = null, fade = sealedCabin(v, pv)) {
    const profile = profileFor(v);
    const door = fade ? null : pv?.getDoor(side);
    if (!fade && pv?.doors?.size && !door) return null;
    const seat = pv?.driver.position || v.seats?.[0];
    const baseZ = seat?.z ?? (v.type === 'bike' ? -.20 : v.type === 'auto' ? .37 : -.12);
    // the near-side front seat: a rigged door cannot be used past someone sitting there; in a closed cabin
    // without door parts that passenger is put out first (frontPassenger)
    // (with real doors the passenger sitting there is put out through that door first: pullOut)
    const swingZ = door?.pivot.position.z ?? baseZ + .60;
    const length = door?.length ?? Math.min(1.25, v.dims.L * .25);
    const z = door ? clamp(baseZ, swingZ-length+.14, swingZ-.27) : baseZ;
    const clearSide = side * (v.dims.W / 2 + this.walker.r + .07);
    const stand = { x: clearSide, z: z + (door ? -.18 : fade ? .10 : -.11), side };
    const at = toWorld(v, stand.x, stand.z);
    if (!this.pointClear(v, at.x, at.z, this.walker.r, .25, true)) return null;
    if (door) {
      for (const opening of [.15,.36,.58,.80,1.01]) {
        if (!this.sweepClear(v,door,opening)) return null;
      }
    }
    const route = exiting ? [stand] : this.route(v, stand);
    return route && { stand, side, route, profile, door, z, fade };
  }

  frontPassenger(v, pv, baseZ) {
    if (pv) return pv.passengers?.find(p => p.position.x > 0 && Math.abs(p.position.z-baseZ) < .56) || null;
    return v.seats?.slice(1).find(p => p.x > 0 && Math.abs(p.z-baseZ) < .56) || null;
  }

  // Where someone put out of the vehicle stands: beside the door the player uses, clear of the body,
  // walls, other vehicles and (if possible) the crowd. Returns body-frame {x, z} or null.
  exitSpot(v, j, taken = []) {
    const spots = [];
    for (const dx of [.42,.24,.66,0]) for (const dz of [.96,-1.05,.55,-.62,1.38,-1.45]) spots.push({x:j.stand.x+j.side*dx,z:j.stand.z+dz});
    const free = (p, crowds) => {
      if (taken.some(q => Math.hypot(q.x-p.x,q.z-p.z) < .7)) return false;
      const spot = toWorld(v,p.x,p.z);
      return this.pointClear(v,spot.x,spot.z,.38,.18,crowds);
    };
    return spots.find(p => free(p,true)) || spots.find(p => free(p,false)) || null;
  }

  // Where a driver dragged out by the collar ends up: straight out from the opening, in front of the
  // player (who has stepped back along the body) and past the free edge of the open door.
  throwSpot(v, j) {
    const spots = [];
    // out through the opening as far as the road allows (the driver's side is often the median kerb),
    // then behind the player along the body
    for (const dx of [1.0,.8,.62,.48]) for (const dz of [0,-.15]) spots.push({ x:j.stand.x + j.side*dx, z:j.stand.z + dz });
    for (const dz of [-1.9,-1.6,-2.2,-1.35]) for (const dx of [.25,0,.5]) spots.push({ x:j.stand.x + j.side*dx, z:j.stand.z + dz });
    const free = (p, crowds, r = .34) => { const w = toWorld(v,p.x,p.z); return this.pointClear(v,w.x,w.z,r,.18,crowds); };
    return spots.find(p => free(p,true)) || spots.find(p => free(p,false)) || spots.find(p => free(p,false,.22)) || null;
  }

  // The carjack itself, once the door stands open: the player leans in and takes the driver by the
  // collar (both hands on his chest and neck), steps back hauling him out over the sill, and throws him
  // down behind him on the road; the driver is handed to the crowd still falling (same rig, same
  // person) and gets up and runs. Then the player steps back to the door and gets in.
  pullOut(j, v, dt, y) {
    const w = this.walker, av = w.av;
    // in by the passenger door with someone in the front passenger seat: he is put out first, through
    // the same door, while the player stands back; then the driver is dragged across and out
    if (!j.preFlee) {
      j.preFlee = true;
      const rider = j.side > 0 && v.npc && this.frontPassenger(v, v, j.z);
      const spot = rider && this.throwSpot(v, j);
      if (rider && spot) j.flee = { side:j.side, door:j.door, spot, queue:[rider], cur:null, t:0, done:false, own:false };
    }
    if (j.flee && !j.flee.done && !j.released) {
      const aside = toWorld(v, j.stand.x + j.side * .15, j.stand.z + (j.flee.spot.z < j.stand.z - .5 ? .5 : -.7));
      this.prepareWalker(target.set(aside.x, this.world.heightAt(aside.x, aside.z, v.y), aside.z), v.yaw - j.side * Math.PI * .49, dt, 1);
      w.x = aside.x; w.z = aside.z;
      if (v.npc) this.seated(v, dt);
      j.elapsed = 0;
      return;
    }
    const T = j.elapsed, npc = v.npc;
    const REACH = .50, HAUL = 1.30, SETTLE = .35;
    const heading = v.yaw - j.side * Math.PI * .49;
    if (!j.startled) { j.startled = true; this.sound('startle', w.x, y + 1, w.z); }
    // the driver: seated and flinching while the hands come in, then hauled out along the cabin path
    if (npc && !j.released) {
      if (T < REACH) this.seated(v, dt);
      else {
        // out over the sill in the first 55% of the haul, then the readable part: dragged clear and thrown
        const t = clamp((T - REACH) / HAUL, 0, 1);
        const u = t < .55 ? 1 - .7 * ease(t / .55) : .3 * (1 - ease((t - .55) / .45));
        this.transfer(j, npc.avatar, u, dt, npc);
        // stumbling as he comes: the body pitches toward the player and twists
        const s = smoothstep(1 - u, .55, 1);
        npc.avatar.bones.Spine?.rotateX(-.35 * s);
        npc.avatar.bones.Spine?.rotateZ(j.side * .25 * Math.sin(Math.PI * (1 - u)));
        npc.avatar.root.updateMatrixWorld(true);
      }
    }
    // the player: lean in and grab, then step back along the body as he hauls, then back to the door
    const haul = smoothstep(T, REACH, REACH + HAUL * .7) * (1 - smoothstep(T, REACH + HAUL, REACH + HAUL + SETTLE));
    // he steps back along the body (out of the driver's way) and swings him out past the door
    const behind = j.npcStand && j.npcStand.z < j.stand.z - .5;   // no room out from the body: he goes behind
    // (tight against the median he steps forward into the door's mouth and drags the driver out past
    // his back toward the rear of the car instead)
    const back = toWorld(v, j.stand.x + j.side * (behind ? -.05 : .10) * haul, j.stand.z + (behind ? .48 : -.62) * haul);
    this.prepareWalker(target.set(back.x, this.world.heightAt(back.x, back.z, v.y), back.z), heading + j.side * (behind ? -.55 : .55) * haul, dt, 1);
    const lean = smoothstep(T, 0, REACH * .8) * (1 - smoothstep(T, REACH + .15, REACH + HAUL * .6));
    av.bones.Spine?.rotateX(.5 * lean);
    av.root.position.x += Math.sin(heading) * .24 * lean; av.root.position.z += Math.cos(heading) * .24 * lean;
    av.root.updateMatrixWorld(true);
    if (npc && !j.released) {
      const grabW = smoothstep(T, .05, REACH) * (1 - smoothstep(T, REACH + HAUL * .8, REACH + HAUL));
      const chest = npc.avatar.bones.Spine2 || npc.avatar.bones.Spine1 || npc.avatar.bones.Spine;
      const neck = npc.avatar.bones.Neck || chest;
      if (chest && grabW > 0) {
        npc.avatar.root.updateMatrixWorld(true);
        av.handTo('Right', chest.getWorldPosition(grip), grabW);
        av.handTo('Left', neck.getWorldPosition(wrist), grabW);
      }
    }
    w.x = back.x; w.z = back.z; w.y = this.world.heightAt(back.x, back.z, v.y);
    if (npc && !j.released && T >= REACH + HAUL) {
      j.released = true;
      const pos = npc.avatar.root.position;
      this.release(v, pos, j.side, null, true);
      this.sound('land', pos.x, y, pos.z);
      this.startFlee(j);
    }
    // passengers leaving by this same door (the far one is blocked) go before the player gets in
    if (T >= REACH + HAUL + SETTLE && !(j.flee && !j.flee.done && j.flee.door === j.door)) this.beginTransfer(j);
  }

  // The passengers get out and run once the driver has been thrown out: by the far front door (opened,
  // then pushed shut behind the last of them), or by the player's door when the far side is blocked.
  // Rear-seat passengers come forward through the front door; every one is the seated person as a full rig.
  startFlee(j) {
    const v = j.pv, groups = (v.passengers || []).slice();
    if (!groups.length || j.flee && !j.flee.done) return;
    const a = j.aperture ||= cabinAperture(v);
    const spotFor = (side) => {
      for (const dz of [-.1,-.7,.4,-1.2]) for (const dx of [.55,.35,.8]) {
        const p = { x:side * (v.dims.W / 2 + dx), z:clamp((a.rear + a.front) / 2, a.rear, a.front) + dz }, w = toWorld(v,p.x,p.z);
        if (this.pointClear(v,w.x,w.z,.32,.18,false)) return p;
      }
      return null;
    };
    let side = -j.side, door = v.getDoor?.(side), spot = spotFor(side);
    if (!door || door.owner || !spot || !this.sweepClear(v,door,1.01)) { side = j.side; door = j.door; spot = j.npcStand && { x:j.npcStand.x, z:j.npcStand.z - .3 }; }
    if (!door || !spot) return;
    j.flee = { side, door, spot, queue:groups, cur:null, t:0, done:false, own:door !== j.door };
    if (j.flee.own) door.request(j.flee,true);
  }

  stepFlee(j, dt) {
    const f = j.flee, v = j.pv;
    if (!f || f.done) return;
    if (f.own && f.door.state === 'opening') { f.door.step(dt); return; }
    if (!f.cur && f.queue.length) {
      const group = f.queue.shift();
      f.cur = { group, ...this.unseat(v, group), position:group.position.clone() };
      group.visible = false; f.t = 0;
    }
    if (f.cur) {
      const r = f.cur, fj = { pv:v, side:f.side, npcStand:f.spot, aperture:j.aperture ||= cabinAperture(v) };
      f.t += dt;
      const u = 1 - ease(clamp(f.t / 1.15, 0, 1));
      this.cabinTransfer(fj, r.avatar, u, dt, r);
      if (u <= 0) {
        v.body.remove(r.group);
        v.passengers = v.passengers.filter(p => p !== r.group);
        this.release(v, r.avatar.root.position, f.side, r);
        f.cur = null;
      }
      return;
    }
    if (f.own) {
      if (f.door.state === 'open') f.door.request(f,false);
      f.door.step(dt);
      if (f.door.state !== 'closed') return;
      f.door.release(f);
    }
    f.done = true;
  }

  sweepClear(v, door, opening) {
    for (const fraction of [.23,.50,.76,1]) {
      const p=door.sample(opening,fraction,doorPoint);
      if (!this.pointClear(v,p.x,p.z,.095,p.y-v.y)) return false;
    }
    return true;
  }

  start(target, exiting = false) {
    if (this.active || !target?.v?.dims || target.v.interaction) return false;
    if (target.kind === 'parked') {
      // an empty parked car: make sure a door can be reached before it becomes a drivable vehicle
      if (![-1,1].some(side => this.access(target.v, side, false, null))) { this.message('No room to use the door or mount'); return false; }
      target = { kind:'own', v:this.adopt(target.v) };
    }
    const { v } = target;
    if (Math.abs(v.speed || 0) > (exiting ? .9 : target.kind === 'ai' ? AI_TAKE_SPEED : 2.2) || Math.abs(v.spin || 0) > .3 || Math.abs(v.lean || 0) > .65 && exiting) return false;
    const pv = target.kind === 'own' ? v : null;
    const cabin = !['bike','auto'].includes(v.type);
    const sealed = cabin && sealedCabin(v, pv);
    const position = toLocal(v, this.walker.x, this.walker.z);
    const occupied = !exiting && (target.kind === 'ai' || pv?.npc);
    const nearSide = Math.sign(position.x) || -1;
    // a driver is pulled out of the driver's door; when that side is blocked (the median, a car alongside)
    // the passenger door is used instead and whoever sits in front of it gets out first
    const sides = occupied && v.type !== 'bike' ? [-1, 1] : v.type === 'bike' || v.type === 'auto' ? [nearSide, -nearSide] : [-1, 1];
    let chosen;
    for (const side of sides) {
      chosen = this.access(v,side,exiting,pv,sealed);
      if (!chosen && occupied && cabin && !sealed && side > 0) chosen = this.access(v,side,exiting,pv,true);
      if (chosen) break;
    }
    if (!chosen) { this.message('No room to use the door or mount'); return false; }
    const j = { target, v, pv, occupied, exiting, ...chosen, phase: pv ? (exiting ? 'reach' : 'approach') : 'stop', elapsed: 0, age: 0, progress: 0, support: exiting ? 1 : 0, origin: new THREE.Vector3(v.x, v.y, v.z) };
    this.active = j;
    v.interaction = j;
    if (!pv) v.jacked = true;
    return true;
  }

  next(j, phase) {
    j.phase = phase; j.elapsed = 0;
    this.last = phase;
  }

  beginTransfer(j) {
    this.next(j,!j.exiting && j.pv.type === 'bike' && Math.abs(j.pv.lean) > .40 ? 'righting' : 'transfer');
  }

  cancel() {
    const j = this.active;
    if (!j) return false;
    if (!['stop','approach','align','reach','open'].includes(j.phase)) {
      this.message('Finishing the current movement');
      return false;
    }
    if (j.door && j.door.state !== 'closed') this.close(j,false);
    else this.finish(j,false);
    return true;
  }

  finish(j, completed) {
    const f = j.flee;
    if (f && !f.done) {
      // cut short: whoever is half out is let go where he is; the far door is left to the next user
      if (f.cur) { j.pv.body.remove(f.cur.group); j.pv.passengers = j.pv.passengers.filter(p => p !== f.cur.group); this.release(j.pv, f.cur.avatar.root.position, f.side, f.cur); }
      if (f.own) f.door.release(f);
      f.done = true;
    }
    j.door?.release(j);
    if (j.rider) { j.rider.group.visible = true; this.reseat(j.rider); j.rider = null; }
    if (j.pv?.npc?.avatar.fadeMats?.on) setOpacity(j.pv.npc.avatar, 1);
    if (j.fade) setOpacity(this.walker.av, 1);
    if (j.target.kind === 'ai') {
      j.target.v.jacked = false;
      j.target.v.interaction = null;
    }
    if (j.pv) j.pv.interaction = null;
    this.walker.av.doorContact = null;
    this.active = null;
    this.last = completed ? 'complete' : 'cancelled';
    if (completed) this.complete(j.pv, j.exiting);
  }

  prepareWalker(pos, yaw, dt, slot) {
    const w = this.walker;
    w.x = pos.x; w.y = pos.y; w.z = pos.z; w.yaw = yaw;
    w.vx = w.vz = w.vy = w.speed = 0; w.ground = true; w._px = w.x;
    w.group.position.copy(pos); w.group.rotation.set(0,yaw,0,'YXZ');
    w.group.scale.setScalar(slot || 1);
    w.av.move(0, dt, 'idle', 'walk', 0, {lockFeet:false});
  }

  handle(j, av, amount, inside = false, adjust = false) {
    if (!j.door) return Infinity;
    const door = j.door;
    door.grip(grip, inside);
    door.outward(normal);
    if (inside) normal.negate();
    const side = j.side < 0 ? 'Right' : 'Left';
    if (adjust) {
      const arm = av.bones[side+'Arm'];
      const fore = av.bones[side+'ForeArm'], hand = av.bones[side+'Hand'];
      if (arm && fore && hand) {
        if (!inside) av.feet.forEach((f,i)=>f.ankle?.getWorldPosition(standingFeet[i]));
        arm.getWorldPosition(shoulder);
        fore.getWorldPosition(elbow);
        hand.getWorldPosition(wrist);
        const reach=shoulder.distanceTo(elbow)+elbow.distanceTo(wrist);
        target.subVectors(grip,shoulder);
        const dist = target.length();
        // seated: the hips only shuffle to the seat edge; the rest of the reach is the torso leaning
        // toward the handle, so the body never slides off the seat into the dash or the door
        const budget = inside ? .10 : .31;
        const need = Math.max(0,dist-reach+.095);
        target.setY(0).clampLength(0,Math.min(budget,need)*amount);
        const shuffled = target.length();
        av.root.position.add(target);
        av.bones.Spine?.rotateX(-.07*amount);
        av.root.updateMatrixWorld(true);
        const spine = av.bones.Spine;
        if (inside && spine && need > shuffled) {
          leanAxis.set(0,1,0).cross(target.subVectors(grip,shoulder).setY(0)).normalize();
          const tilt = Math.min(.75, Math.asin(Math.min(1,(need-shuffled+.03)/.50))) * amount;
          spine.parent.getWorldQuaternion(leanParent);
          leanQ.setFromAxisAngle(leanAxis, tilt);
          spine.quaternion.premultiply(leanTmp.copy(leanParent).invert().multiply(leanQ).multiply(leanParent));
          av.root.updateMatrixWorld(true);
        }
        if (!inside) av.feet.forEach((f,i)=>{ if (f.ankle) av.footTo(i,standingFeet[i],.92); });
      }
    }
    return av.contactHand(side,grip,normal,amount);
  }

  close(j, completed) {
    j.completed=completed;
    this.next(j,'close');
  }

  drivePose(v, dt) {
    const w = this.walker, av = w.av, bike = v.type === 'bike';
    v.driver.getWorldPosition(hip);
    const steering = v.steerAngle || 0;
    this.driverClock += dt;
    this.seatLook = THREE.MathUtils.damp(this.seatLook, v.vf < -.4 ? -.82 : clamp(steering * 1.05, -.4, .4), 5, dt);
    this.prepareWalker(hip, v.yaw, dt, v.driver.scale.x);
    const breath = Math.sin(this.driverClock * 2.9) * .012;
    av.seatPose(bike ? 'bike' : 'car', 1, hip, clamp((v.accelLong || 0) * .016, -.14, .12) + breath, v.body.rotation.z * .72, this.seatLook);
    this.drivingHands(v, av);
    if (!v.interaction && ['Thar','Roxx','ScorpioS11'].includes(v.variant) && v.vf > 0) {
      const gear = [3.8,8.9,14,21,31].filter(speed=>v.vf>speed).length;
      if (gear !== this.gear && this.gear !== undefined && !this.shifting) this.shifting=.44;
      this.gear=gear;
      if (this.shifting) {
        this.shifting=Math.max(0,this.shifting-dt);
        grip.set(v.driver.position.x+v.dims.W*.19,v.driver.position.y-.05,v.driver.position.z+.18);
        v.body.localToWorld(grip);
        av.handTo('Left',grip,Math.sin(this.shifting/.44*Math.PI)*.92);
      }
    }
  }

  drivingHands(v, av, influence = 1) {
    const bike = v.type === 'bike', wheel = v.steerWheel;
    for (const [name, side] of [['Left',1],['Right',-1]]) {
      if (!bike && wheel) {
        const r = wheel.userData.rimRadius * .93;
        // Riders regrip as the rim passes the bottom of the wheel.
        const regrip = v.steerAngle * 14 - clamp(v.steerAngle * 14, -1.9, 1.9);
        grip.set(side * r * Math.cos(regrip), side * r * Math.sin(regrip), -.022);
        wheel.localToWorld(grip);
      } else {
        const width = bike ? v.dims.W * .31 : .17;
        localSeat.copy(v.driver.position);
        grip.set(localSeat.x + side * width, localSeat.y + (bike ? .24 : .25), localSeat.z + (bike ? .53 : .42));
        grip.x += (v.steerAngle || 0) * .12;
        grip.z -= side * (v.steerAngle || 0) * .12;
        v.body.localToWorld(grip);
      }
      av.handTo(name, grip, influence);
      if (bike) {
        const scooter = profileFor(v) === profiles.scooter;
        foot.set(side * v.dims.W * .23, scooter ? .43 : .35, v.driver.position.z + (scooter ? .39 : -.09));
        v.body.localToWorld(foot);
        av.footTo(side > 0 ? 0 : 1, foot, influence);
      }
    }
  }

  transfer(j, av, u, dt, npc = null) {
    if (j.door) return this.cabinTransfer(j, av, u, dt, npc);
    if (j.fade) return this.fadeTransfer(j, av, u, dt, npc);
    const v = j.pv, bike = v.type === 'bike', stand = npc ? j.npcStand : j.stand;
    const base = toWorld(v, stand.x, stand.z);
    const ground = this.world.heightAt(base.x, base.z, v.y);
    const scale = npc?.scale ?? v.driver.scale.x;
    const start = smoothstep(u, .04, .47), slide = smoothstep(u, .28, .89), legs = smoothstep(u, .24, .98);
    const entryHeading = v.yaw - j.side * Math.PI * .49;
    const facing = entryHeading + angle(entryHeading, v.yaw) * smoothstep(u, .20, .90);
    if (npc) {
      av.root.scale.setScalar(scale);
      av.root.rotation.set(0,facing,0,'YXZ');
      av.root.position.set(base.x,ground,base.z);
      av.move(0,dt);
    } else this.prepareWalker(target.set(base.x, ground, base.z), facing, dt, lerp(1,scale,start));
    if (!av.bones.Hips) return;
    av.bones.Hips.getWorldPosition(hip);
    localSeat.copy(npc?.position || v.driver.position);
    v.body.localToWorld(localSeat);
    const portal = toWorld(v, j.side * (v.dims.W * .5 + .03), j.z);
    const middle = smoothstep(u, .07, .48);
    hip.x = lerp(lerp(base.x, portal.x, middle), localSeat.x, slide);
    hip.z = lerp(lerp(base.z, portal.z, middle), localSeat.z, slide);
    hip.y = lerp(hip.y, localSeat.y, start) - (bike ? -.055 : .17) * Math.sin(Math.PI * slide);
    const pitch = (bike ? .25 : .51) * Math.sin(Math.PI * start);
    av.seatPose(bike ? 'bike' : 'car', legs, hip, pitch, j.side * .15 * Math.sin(Math.PI * slide), 0, 1);
    if (!npc) {
      const outer = j.side < 0 ? 1 : 0, weight = 1 - smoothstep(u,.23,.68);
      foot.set(base.x + Math.cos(v.yaw) * j.side * .06, ground + .085, base.z - Math.sin(v.yaw) * j.side * .06);
      av.footTo(outer, foot, weight * smoothstep(u,0,.15));
      if (bike) this.drivingHands(v,av,smoothstep(u,.33,.88));
      this.walker.x = av.root.position.x; this.walker.z = av.root.position.z;
      this.walker.y = Math.max(ground, av.root.position.y);
    }
  }

  // Getting through a real door aperture: swivel and slide forward off the B-pillar, legs out
  // over the sill, sit on the seat edge with the head ducked, stand up clear of the body, then
  // step back to the closing spot. u = 0 is standing outside, 1 is seated.
  cabinTransfer(j, av, u, dt, npc) {
    const v = j.pv, s = j.side, stand = npc ? j.npcStand : j.stand;
    const base = toWorld(v, stand.x, stand.z);
    const ground = this.world.heightAt(base.x, base.z, v.y);
    const scale = npc?.scale ?? v.driver.scale.x;
    const seat = npc?.position || v.driver.position;
    const a = j.aperture ||= cabinAperture(v);
    // Shoulders are ~0.22 m either side of the hip once turned to the door: keep them off the B-pillar.
    const zP = clamp(seat.z + .12, a.rear + .29, a.front - .32);
    const keys = cabinKeys;
    keys[1].set(s * (a.body + .20), 0, zP - .03);
    keys[2].set(s * (a.body - .13), Math.max(seat.y + .02, a.sill + .30), zP);
    keys[3].set(seat.x + s * .10, seat.y + .02, zP);
    keys[4].set(seat.x, seat.y, seat.z);
    const turn = [0, .17, .33, .16, 0];
    // segment index along u (keys at u = 0, .30, .56, .80, 1 -> reversed list: stand, rise, edge, swivel, seat)
    const knots = [0, .30, .56, .80, 1];
    let k = 0; while (k < 3 && u > knots[k + 1]) k++;
    const t0 = (u - knots[k]) / (knots[k + 1] - knots[k]), t = lerp(t0, ease(t0), .6);
    const outward = lerp(turn[k], turn[k + 1], t);
    const towardCar = -s * Math.PI * .49;
    const facing = v.yaw + (k === 0 ? lerp(towardCar, s * Math.PI * outward, ease(t0)) : s * Math.PI * outward);
    const grow = smoothstep(u, .25, .7);
    if (npc) {
      av.root.scale.setScalar(scale);
      av.root.rotation.set(0,facing,0,'YXZ');
      av.root.position.set(base.x,ground,base.z);
      av.move(0,dt);
    } else this.prepareWalker(target.set(base.x, ground, base.z), facing, dt, lerp(1,scale,grow));
    if (!av.bones.Hips) return;
    // where this body stands at rest: the first key, and the feet to return to
    av.root.updateMatrixWorld(true);
    av.bones.Hips.getWorldPosition(hip);
    av.feet.forEach((f,i)=>f.ankle?.getWorldPosition(standingFeet[i]));
    const standHip = hip.y - ground;
    keys[1].y = lerp(seat.y, standHip, .55);
    const from = k === 0 ? cabinWorld.copy(hip) : this.bodyPoint(v, keys[k], cabinWorld);
    const to = this.bodyPoint(v, keys[k + 1], cabinTo);
    hip.lerpVectors(from, to, t);
    const sitting = smoothstep(u, .22, .62);
    const duck = .46 * smoothstep(u, .18, .5) * (1 - smoothstep(u, .78, .98));
    av.seatPose('car', sitting, hip, duck, s * .10 * Math.sin(Math.PI * smoothstep(u,.3,.8)), 0, 1);
    // Feet: the door-side foot leads out and plants on the road beside the sill; the other follows.
    const outer = s < 0 ? 1 : 0, inner = 1 - outer;
    const well = this.bodyPoint(v, footKey.set(seat.x + s * .12, a.floor + .10, seat.z + .52), cabinFoot);
    const plantOuter = this.bodyPoint(v, footKey.set(s * (a.body + .30), 0, zP + .12), cabinPlant);
    plantOuter.y = ground + .085;
    const plantInner = this.bodyPoint(v, footKey.set(s * (a.body + .26), 0, zP - .16), cabinPlant2);
    plantInner.y = ground + .085;
    const sillTop = v.body.localToWorld(footKey.set(s * a.body, a.sill + .16, zP)).y;
    this.stepFoot(av, outer, standingFeet[outer], plantOuter, well, u, [.0, .14], [.60, .84], sillTop);
    this.bodyPoint(v, footKey.set(seat.x - s * .12, a.floor + .10, seat.z + .55), well);
    this.stepFoot(av, inner, standingFeet[inner], plantInner, well, u, [.14, .28], [.44, .70], sillTop);
    if (!npc) {
      this.walker.x = av.root.position.x; this.walker.z = av.root.position.z;
      this.walker.y = Math.max(ground, av.root.position.y);
    }
  }

  // No door parts to open: the driver leans to the door and fades out at the sill; getting out is
  // the reverse, fading in already standing clear of the body. Opacity crosses 0 while the body
  // moves between seat and stance, so no frame shows a body inside the shell.
  fadeTransfer(j, av, u, dt, npc) {
    const v = j.pv, stand = npc ? j.npcStand : j.stand;
    if (npc) return;
    const base = toWorld(v, stand.x, stand.z);
    const ground = this.world.heightAt(base.x, base.z, v.y);
    if (u > .5) {
      this.drivePose(v, dt);
      setOpacity(av, smoothstep(u, .62, .96));
    } else {
      const heading = v.yaw - j.side * Math.PI * .49;
      this.prepareWalker(target.set(base.x, ground, base.z), heading, dt, 1);
      // a short step to the sill and a duck toward the opening as the figure fades
      const lean = smoothstep(u, .08, .45);
      av.root.position.x += Math.sin(heading) * .16 * lean;
      av.root.position.z += Math.cos(heading) * .16 * lean;
      av.bones.Spine?.rotateX(.34 * lean);
      av.root.updateMatrixWorld(true);
      setOpacity(av, 1 - smoothstep(u, .06, .40));
      this.walker.x = base.x; this.walker.z = base.z; this.walker.y = ground;
    }
  }

  placeRider(v, r, out, dt) {
    const av = r.avatar;
    av.root.scale.setScalar(r.scale);
    if (out) {
      const spot = toWorld(v, r.stand.x, r.stand.z);
      av.root.position.set(spot.x, this.world.heightAt(spot.x, spot.z, v.y), spot.z);
      av.root.rotation.set(0, v.yaw - Math.PI * .5, 0, 'YXZ');
      av.move(0, dt);
    } else {
      v.body.localToWorld(hip.copy(r.group.position));
      av.root.position.copy(hip); av.root.rotation.set(0, v.yaw, 0, 'YXZ');
      av.move(0, dt);
      av.seatPose('car', 1, hip, 0, 0, 0);
      r.group.visible = false;
    }
  }

  bodyPoint(v, local, out) {
    return v.body.localToWorld(out.copy(local));
  }

  // One foot's trip: rest -> road plant (between `ground` u-range) -> over the sill -> footwell.
  stepFoot(av, index, rest, plant, well, u, ground, sill, sillTop) {
    if (!av.feet[index]?.ankle) return;
    let weight = 1;
    if (u <= ground[1]) {
      const t = smoothstep(u, ground[0], ground[1]);
      foot.lerpVectors(rest, plant, t);
      foot.y += Math.sin(Math.PI * t) * .10;
      weight = smoothstep(u, ground[0], ground[0] + .07);
    } else if (u <= sill[0]) foot.copy(plant);
    else {
      const phase = clamp((u - sill[0]) / (sill[1] - sill[0]), 0, 1);
      // Raise the shoe outside the door, carry it over the rocker, then lower it inside.
      foot.lerpVectors(plant, well, smoothstep(phase, .20, .84));
      const clearance = Math.max(sillTop + .04, well.y);
      foot.y = lerp(plant.y, clearance, smoothstep(phase, 0, .30));
      foot.y = lerp(foot.y, well.y, smoothstep(phase, .78, 1));
      weight = 1 - smoothstep(u, sill[1], 1);
    }
    av.footTo(index, foot, weight);
  }

  update(dt, mode, car, input, cameraYaw, solids) {
    const j = this.active;
    if (!j) {
      if (mode === 'car') this.drivePose(car,dt);
      return false;
    }
    const w = this.walker;
    j.age += dt; j.elapsed += dt;
    if (j.phase === 'stop') {
      if (!j.v.active || j.age > 3.6) { this.finish(j,false); return false; }
      this.walk(j, dt, input, cameraYaw, solids);
      if (j.v.speed <= .20) {
        const zone = this.access(j.v, j.side, false, null, j.fade);
        if (!zone) { this.finish(j,false); return false; }
        j.pv = this.promote(j.target.v);
        const live = this.access(j.pv, j.side, false, j.pv, j.fade);
        if (!live) { this.finish(j,false); return false; }
        Object.assign(j, live);
        j.pv.interaction = j;
        j.origin.set(j.pv.x,j.pv.y,j.pv.z);
        this.next(j,'approach');
      }
      return true;
    }
    const v = j.pv;
    if (!v.group.parent) { this.finish(j,false); return false; }
    if (j.flee) this.stepFlee(j, dt);
    w.av.doorContact=null;
    const drift = Math.hypot(v.x-j.origin.x,v.z-j.origin.z);
    if (drift > .35 && ['stop','approach','align','reach','open'].includes(j.phase) && this.cancel()) {
      this.message('Vehicle moved'); return false;
    }
    if (j.phase === 'approach' || j.phase === 'align') {
      this.walk(j, dt, input, cameraYaw, solids);
      if (j.elapsed > 5.5) { this.finish(j,false); this.message('Path to vehicle blocked'); }
      return true;
    }
    const at = toWorld(v, j.stand.x, j.stand.z), y = this.world.heightAt(at.x, at.z, v.y);
    const heading = v.yaw - j.side * Math.PI * .49;
    if (j.phase === 'reach' && j.elapsed < .055 && !this.pointClear(v,at.x,at.z,.38,.24,true)) {
      this.finish(j,false); this.message('The way is blocked'); return false;
    }
    if (j.phase === 'transfer' && (drift > .55 || j.elapsed > .12 && !this.pointClear(v,at.x,at.z,.29,.23))) {
      const toSeat = j.exiting || j.progress > .35;
      j.recovery = { from:j.progress, to:toSeat ? 1 : 0, completed:toSeat !== j.exiting };
      this.next(j,'recover');
    }
    if (['reach','open','vacate','righting'].includes(j.phase)) {
      if (j.exiting) this.drivePose(v,dt);
      else this.prepareWalker(target.set(w.x, y, w.z), heading, dt, 1);
    }
    if (j.phase === 'reach' && j.door && j.door.angle > .9 && j.door.request(j,true)) {
      // the door is already standing open: nothing to reach for, just go through it
      w.av.doorContact=null;
      if (j.occupied) this.next(j,'vacate'); else this.beginTransfer(j);
    } else if (j.phase === 'reach') {
      const amount=ease(j.elapsed / j.profile.pause);
      const error=this.handle(j,w.av,amount,j.exiting,true);
      if (j.door) {
        // from the seat the hand finds the inner pull by feel; the body stays seated rather than sliding to it
        if (amount>.97 && (error<.034 || j.exiting && j.elapsed>j.profile.pause+.12)) {
          this.sound('handle',at.x,y+.9,at.z);
          // yanked open for a carjack: swung wide so the driver can be thrown out past its edge
          j.door.openAngle = j.occupied && j.target.kind === 'ai' && this.sweepClear(v,j.door,1.30) ? 1.30 : 1.01;
          j.door.request(j,true);
          this.next(j,'open');
        } else if (j.elapsed>1.15) {
          this.message('Could not reach the door handle');
          this.finish(j,false);
        }
      } else if (j.elapsed>j.profile.pause) {
        if (j.occupied) this.next(j,'vacate'); else this.beginTransfer(j);
      }
    } else if (j.phase === 'open') {
      const door=j.door;
      const angleBefore=door.angle;
      if (!door.step(dt,amount=>this.sweepClear(v,door,amount))) {
        this.message('Door swing blocked');
        this.close(j,false);
      } else {
        // let go as the door swings wide so the body eases back to its stance before stepping in
        const contact=j.exiting ? 1-smoothstep(door.angle,.36,.57) : 1-smoothstep(door.angle,.55,.97);
        this.handle(j,w.av,contact,j.exiting,true);
        if (angleBefore===0 && door.angle>0) this.sound('hinge',at.x,y+.75,at.z);
        if (door.state==='open') {
          w.av.doorContact=null;
          if (j.occupied) this.next(j,'vacate'); else this.beginTransfer(j);
        }
      }
    } else if (j.phase === 'vacate') {
      if (!j.npcStand) {
        // pulled out through a real door: he lands behind the player, clear of the door's swing
        j.npcStand = v.npc ? (j.door && this.throwSpot(v, j)) || this.exitSpot(v, j) : null;
        if (!j.npcStand || !v.npc) {
          if (!v.npc) this.beginTransfer(j);
          else { this.message('No room for the driver to get out'); this.finish(j,false); }
          return true;
        }
        // the front passenger on the side being used gets out with the driver (closed cabins only)
        const rider = j.fade && j.side > 0 && this.frontPassenger(v, v, j.z);
        const spot = rider && this.exitSpot(v, j, [j.npcStand]);
        if (spot) j.rider = { group:rider, stand:spot, ...this.unseat(v, rider) };
        this.sound('startle',at.x,y+.9,at.z);
      }
      if (j.door) { this.pullOut(j, v, dt, y); return true; }
      // without door parts the evicted driver fades out of the seat and fades in again standing clear
      // of the body by the door (the same person, same rig), then is handed to the crowd
      const amount = clamp(j.elapsed / (j.fade ? .86 : j.profile.transfer + .24), 0, 1);
      if (j.fade) {
        const npcAv = v.npc.avatar;
        if (amount < .5) {
          this.seated(v, dt);
          setOpacity(npcAv, 1 - smoothstep(amount, .04, .42));
        } else {
          const spot = toWorld(v, j.npcStand.x, j.npcStand.z);
          npcAv.root.position.set(spot.x, this.world.heightAt(spot.x, spot.z, v.y), spot.z);
          npcAv.root.rotation.set(0, v.yaw - j.side * Math.PI * .5, 0, 'YXZ');
          npcAv.move(0, dt);
          setOpacity(npcAv, amount >= 1 ? 1 : smoothstep(amount, .56, .96));
        }
        const r = j.rider;
        if (r) {
          if (amount < .5) {
            r.group.visible = true;
            this.placeRider(v, r, false, dt);
            setOpacity(r.avatar, 1 - smoothstep(amount, .04, .42));
          } else {
            r.group.visible = false;
            this.placeRider(v, r, true, dt);
            setOpacity(r.avatar, amount >= 1 ? 1 : smoothstep(amount, .56, .96));
          }
        }
      } else this.transfer(j,v.npc.avatar,1 - ease(amount),dt,v.npc);
      if (amount >= 1) {
        const pos = v.npc.avatar.root.position;
        if (j.rider) {
          v.body.remove(j.rider.group);
          v.passengers = v.passengers.filter(p => p !== j.rider.group);
          this.release(v, j.rider.avatar.root.position, j.side, j.rider);
          j.rider = null;
        }
        this.release(v, pos, j.side);
        this.sound('land',pos.x,y,pos.z);
        this.beginTransfer(j);
      }
    } else if (j.phase === 'righting') {
      const lift = smoothstep(j.elapsed,.04,.70);
      j.support = lift;
      w.av.bones.Spine?.rotateX(Math.sin(lift*Math.PI)*.34);
      if (j.elapsed>.74 && Math.abs(v.lean)<.20) this.next(j,'transfer');
      else if (j.elapsed>1.8) this.finish(j,false);
    } else if (j.phase === 'transfer') {
      const fraction = clamp(j.elapsed / (j.fade ? .78 : j.profile.transfer), 0, 1);
      j.support = j.exiting ? 1 - smoothstep(fraction,.3,1) : Math.max(j.support,smoothstep(fraction,0,.65));
      j.progress = j.exiting ? 1-ease(fraction) : ease(fraction);
      this.transfer(j,w.av,j.progress,dt);
      if (!j.contactSound && fraction > .70) {
        j.contactSound=true;
        this.sound(j.exiting ? 'land' : v.type === 'bike' ? 'mount' : 'seat',at.x,y+.3,at.z);
      }
      if (fraction >= 1) {
        if (j.door) this.close(j,true); else this.finish(j,true);
      }
    } else if (j.phase === 'recover') {
      const recovery = j.recovery;
      const u = smoothstep(j.elapsed,0,.61);
      j.progress = lerp(recovery.from,recovery.to,u);
      this.transfer(j,w.av,j.progress,dt);
      if (u >= 1) { if (j.door) this.close(j,recovery.completed); else this.finish(j,recovery.completed); }
    } else if (j.phase === 'close') {
      const door=j.door, seated=j.completed ? !j.exiting : j.exiting;
      if (seated) this.drivePose(v,dt);
      else this.prepareWalker(target.set(w.x,y,w.z),heading,dt,1);
      // pushed shut from outside, the hand lets go over the last part of the swing (no snap back to the stance)
      // pulled shut from the seat, the arm reaches toward a wide-open door without the body sliding out to
      // it; the grip only engages fully once the door has swung within reach
      const release = seated ? 1 - .12 * smoothstep(door.angle,.30,.62)
        : door.state!=='closing' && door.state!=='closed' ? 1 : smoothstep(door.angle,.06,.5);
      const contact=ease(j.elapsed / .24) * release;
      const error=this.handle(j,w.av,contact,seated,true);
      if (door.state==='closed' && j.flee && !j.flee.done) {
        // shut: wait in the seat until the passengers are out and the far door is closed
        if (!j.closeSound) { j.closeSound = true; this.sound('close',at.x,y+.65,at.z); }
      } else if (door.state==='closed') {
        if (!j.closeSound) this.sound('close',at.x,y+.65,at.z);
        this.finish(j,j.completed);
      } else if (door.state==='closing') {
        if (!door.step(dt,amount=>this.sweepClear(v,door,amount))) {
          door.request(j,true);
          this.next(j,'unblock');
        } else this.handle(j,w.av,release,seated,!seated);
      } else if (door.state==='open' || door.state==='opening') {
        // from the seat the arm swings it shut without the body following it out
        if (seated ? j.elapsed>.24 : contact>.94 && (error<.045 || !j.completed)) door.request(j,false);
        else if (j.elapsed>1.3) { this.message('Door remains open'); this.finish(j,j.completed); }
      }
    } else if (j.phase === 'unblock') {
      if (j.door.step(dt,amount=>this.sweepClear(v,j.door,amount)) && j.door.state==='open') this.finish(j,j.completed);
      else if (j.elapsed>1.1) { this.message('Door obstructed'); this.finish(j,j.completed); }
    }
    return true;
  }

  walk(j, dt, input, cameraYaw, solids) {
    const w = this.walker, v = j.pv || j.v;
    const waypoint = j.route[0] || j.stand;
    const pos = toWorld(v,waypoint.x,waypoint.z), yaw = v.yaw - j.side * Math.PI * .49;
    const distance = Math.hypot(w.x-pos.x,w.z-pos.z);
    if (distance < .13 && j.route.length > 1) j.route.shift();
    this.walker.update(dt, {...input, mx:0,mz:0,run:false,crouch:false,guarding:false,jump:false,goal:{...pos,yaw}}, cameraYaw, this.world, this.traffic, solids, this.crowd.nearby(w.x,w.z,w.y,1.65));
    if (j.phase === 'approach' && j.route.length === 1 && distance < .16) this.next(j,'align');
    if (j.phase === 'align' && distance < .095 && Math.abs(angle(w.yaw,yaw)) < .12 && j.elapsed > .08) this.next(j,'reach');
  }
}
