import * as THREE from 'three';
import * as C from '../core/config.js';
import { TYPES } from '../vehicles/vehicles.js';
import { A, lampGlowMat, vehiclePartName } from '../core/assets.js';
import { Avatar, advanceGait, bakePose } from '../people/people.js';
import { contactMaterial, vehicleCaster } from '../vehicles/vehicle-shadows.js';
import { tharPlate } from '../core/tex.js';
import { lampKind, movingPart, collectLamps, buildAux, auxLampMat, beamMaterial, beamGeometry } from '../vehicles/vehicle-lamps.js';
import { VehicleDoor } from '../vehicles/door.js';
import { SCORPIO_S11 } from '../vehicles/scorpio-s11.js';
import { buildInterior } from '../vehicles/car-interior.js';

let beamMap, plateMesh;
// The modelled steering wheel (int_wheel_* meshes) goes under a pivot on its column axis so it can turn.
function steeringPivot(src) {
  const parts = [];
  src.traverse((o) => { if (o.isMesh && /^int_wheel_/.test(o.name)) parts.push(o); });
  const rim = parts.find((o) => /rim/.test(o.name));
  if (!rim) return null;
  // the rim's plane normal (smallest spread direction of its vertices) is the column axis
  const p = rim.geometry.attributes.position, v = new THREE.Vector3(), c = new THREE.Vector3(), pts = [];
  for (let i = 0; i < p.count; i += Math.max(1, (p.count / 600) | 0)) { pts.push(v.fromBufferAttribute(p, i).applyMatrix4(rim.matrixWorld).clone()); c.add(pts.at(-1)); }
  c.divideScalar(pts.length);
  const m = new THREE.Matrix3(), e = m.elements;
  for (const q of pts) { const d = q.clone().sub(c), a = [d.x, d.y, d.z]; for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) e[r * 3 + k] += a[r] * a[k]; }
  // inverse power iteration finds the smallest-variance axis
  const inv = m.clone().invert(); const axis = new THREE.Vector3(0, 0.3, 1).normalize();
  for (let i = 0; i < 30; i++) axis.applyMatrix3(inv).normalize();
  if (axis.z < 0) axis.negate();   // point toward the driver's face direction (+z is forward)
  const pivot = new THREE.Group();
  pivot.position.copy(c);
  pivot.userData.rimRadius = pts.reduce((radius, p) => Math.max(radius, c.distanceTo(p)), 0);
  pivot.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), axis);
  pivot.updateMatrixWorld(true);
  const toPivot = pivot.matrixWorld.clone().invert();
  for (const o of parts) {
    const mw = o.matrixWorld.clone().premultiply(toPivot);
    o.removeFromParent(); mw.decompose(o.position, o.quaternion, o.scale); pivot.add(o);
  }
  src.add(pivot);
  return pivot;
}

function rearPlate() {
  if (!plateMesh) {
    const material = new THREE.MeshStandardMaterial({ map: tharPlate(), roughness: .38, metalness: .19 });
    plateMesh = new THREE.Mesh(new THREE.PlaneGeometry(.51,.112), material);
    plateMesh.rotation.y = Math.PI;
    plateMesh.position.set(0,.585,-1.748);
  }
  return plateMesh.clone();
}

import { circleOBB, vehicleBox, boxesOverlap, sameLevel, separatePedestrian } from '../core/collision.js';
import { occupants, seatedPerson, HERO } from '../core/assets.js';

// World bounds for anything on the ground. Returns push or null.
export function bounds(x, z, r, world, foot, prevX, y) {
  // [bridges] up on a bridge deck the deck's own walls apply (y = body height)
  if (y !== undefined && world.deckBounds) { const d = world.deckBounds(x, z, r, y); if (d !== undefined) return d; }
  if (world.homeAccess?.(x, z, r, y)) return null;
  if (world.bounds) return world.bounds(x, z, r, foot, prevX, y);   // real-scale map (src/realmap)
  let nx = x, nz = z;
  const az = Math.abs(z), sz = Math.sign(z) || 1;
  const ghat = C.GHATS.find((g) => Math.abs(z - g.z) < g.len / 2 - r);
  if (az < C.ZEND - 20) {
    if (!foot) { if (nx > C.PROM_OUT - 0.3 - r) nx = C.PROM_OUT - 0.3 - r; }
    else {
      // the river railing can only be crossed at a ghat; below it is the slope + floodplain down to the water
      if (prevX !== undefined && !ghat) {
        if (prevX <= 22 && nx > 21.75 - r) nx = 21.75 - r;
        else if (prevX > 22 && nx < 22.25 + r) nx = 22.25 + r;
      }
      if (nx > C.shoreAt(z) - 1.2) nx = C.shoreAt(z) - 1.2;
    }
    if (nx < -16.15 + r) {
      const axis = C.pmchZ(nx), hw = C.PMCH_RAMP.halfWidth;
      if (Math.abs(nz-axis) < hw + 2.25 && nx > C.PMCH_RAMP.end - 3) {
        nz = Math.max(axis-hw+r+.12, Math.min(axis+hw-r-.12,nz));
        nx = Math.max(C.PMCH_RAMP.end,nx);
      } else nx = -16.15+r;
    }
  } else {
    const dz = az - C.ZEND, d = Math.hypot(nx, dz), lim = C.RING_OUT + 1.5 - r;
    const stubMax = C.RING_OUT + C.stubLength(z) - 6, zc = nz + C.ZEND;
    // the real arms off the Digha roundabout: JP Setu toward the river, Atal Path flyover into the city
    if (sz < 0 && nx > C.RING_OUT - 1 && Math.abs(zc) < C.JP_HW + 2.5) {
      nz = -C.ZEND + Math.max(-C.JP_HW + 0.4 + r, Math.min(C.JP_HW - 0.4 - r, zc)); nx = Math.min(nx, C.JP_END);
      return nx === x && nz === z ? null : { x: nx - x, z: nz - z };
    }
    if (sz < 0 && nx < -C.RING_OUT + 1 && Math.abs(zc) < C.ATAL_HW + 2.5) {
      nz = -C.ZEND + Math.max(-C.ATAL_HW + 0.4 + r, Math.min(C.ATAL_HW - 0.4 - r, zc)); nx = Math.max(nx, C.ATAL_END);
      return nx === x && nz === z ? null : { x: nx - x, z: nz - z };
    }
    const inStub = Math.abs(nx) <= 10.6 - r && dz >= 0 && dz <= stubMax;
    if (!inStub && d > lim) {
      if (dz > C.RING_OUT - 6) { nx = Math.max(-10.6 + r, Math.min(10.6 - r, nx)); if (dz > stubMax) nz = sz * (C.ZEND + stubMax); }
      else { const k = lim / d; nx = nx * k; nz = sz * (C.ZEND + dz * k); }
    }
    if (dz > stubMax) nz = sz * (C.ZEND + stubMax);
  }
  for (const c of world.circles) {
    const dx = nx - c.x, dz = nz - c.z, d = Math.hypot(dx, dz), m = c.r + r;
    if (d < m && d > 1e-6) { nx = c.x + dx / d * m; nz = c.z + dz / d * m; }
  }
  if (nx === x && nz === z) return null;
  return { x: nx - x, z: nz - z };
}

// Sprung mass per class: w = body natural frequency (rad/s), z = damping ratio, p / r = pitch / roll
// per m/s² of longitudinal / lateral acceleration. Tall SUVs and autos lean more and settle slower.
const SUSPENSION = {
  hatch: { w: 10, z: .55, p: .0034, r: .0042 }, sedan: { w: 9.5, z: .55, p: .0036, r: .0046 },
  suv: { w: 8, z: .5, p: .0044, r: .0062 }, auto: { w: 8.5, z: .45, p: .004, r: .0072 },
  bus: { w: 6, z: .5, p: .003, r: .0058 }, truck: { w: 6, z: .5, p: .003, r: .0058 }, bike: { w: 12, z: .6, p: .0028, r: 0 },
};

function tyreContact(source, contactY) {
  const material=source.clone();
  const previous=source.onBeforeCompile, previousKey=source.customProgramCacheKey();
  material.onBeforeCompile = function(shader, renderer) {
    previous.call(this,shader,renderer);
    shader.uniforms.tyreContactY=contactY;
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nuniform float tyreContactY;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        float h=(modelMatrix*vec4(transformed,1.)).y;
        float lift=max(0.,tyreContactY-h);
        transformed+=inverse(mat3(modelMatrix))*vec3(0.,min(.045,lift),0.);
      `);
  };
  material.customProgramCacheKey=()=>previousKey+'|loaded-tyre-contact';
  return material;
}

// ---------- the drivable vehicle ----------
let headlightRig = null;
function sharedHeadlight(scene) {
  if (headlightRig) return headlightRig;
  const rig = new THREE.Group(), spot = new THREE.SpotLight(0xfff2dc, 0, 80, 0.48, 0.55, 1.1);
  rig.add(spot, spot.target); scene.add(rig);
  return headlightRig = { rig, spot, owner: null };
}

export class PlayerVehicle {
  constructor(scene, type, variant, options = {}) {
    this.type = type; this.P = TYPES[type]; this.variant = variant;
    const vd = A.veh[variant]; this.dims = { L: vd.L, W: vd.W, H: vd.H };
    this.group = new THREE.Group();
    this.chassis = new THREE.Group();
    this.body = new THREE.Group();
    this.chassis.add(this.body);
    this.group.add(this.chassis);
    const classic = variant === SCORPIO_S11;
    const detailed = options.detailed !== false && vd.hi;
    this.detailed = Boolean(detailed);
    this.trafficOnly = !!options.traffic;
    this.paint = new Map(); this.paintColor = options.paint || null;
    const wheelSet = new Set(vd.wheels.map((w) => w.node));
    const src = (detailed || vd.node).clone(true);
    src.position.set(0, 0, 0); src.rotation.set(0, 0, 0); src.scale.set(1, 1, 1); src.updateMatrixWorld(true);
    // lamp unit by day: clear lens over a chrome reflector, not a flat cream disc
    this.headMat = new THREE.MeshStandardMaterial(classic
      ? { color: 0xc8cdd3, roughness: .17, metalness: .12, emissive: 0xf2f6ff }
      : { color: 0x9ea5a8, roughness: .1, metalness: .72, emissive: 0xffe7c8 });
    this.tailMat = new THREE.MeshStandardMaterial({ color: 0x801014, roughness: .21, metalness: .22, emissive: 0xff2a13 });
    const wheelObjs = [], silhouette = A.shadows.get(variant);
    let hasTail = false;
    src.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = !silhouette && !o.material.transparent;
      o.receiveShadow = !o.material.transparent;
      // a taken traffic car keeps the colour it was painted in traffic
      if ((this.trafficOnly || options.paint) && o.material.userData.paint && !o.material.map) {
        if (!this.paint.has(o.material)) this.paint.set(o.material, o.material.clone());
        o.material = this.paint.get(o.material);
        if (options.paint) o.material.color.copy(options.paint);
      }
      if (classic && o.material.name === 'rear_center_stop_lens') {
        this.centerStopMat ||= o.material.clone();
        this.centerStopMat.emissive.set(0xff1610);
        this.centerStopMat.emissiveIntensity = 0;
        o.material = this.centerStopMat;
      }
      const k = vehiclePartName(o, src);
      // lights4: authored indicator / fog / reverse lenses keep their material (lit by this.aux)
      const signalLens = lampKind(o.material.name) >= 0 && !movingPart(o, src);
      if (k === 'tail') hasTail = true;
      if ((k === 'head' || k === 'tail') && !signalLens) {
        if (k === 'tail') o.material = this.tailMat;
        else if (!classic || o.material.name === 'led_white') o.material = this.headMat;
        o.castShadow = false;
      }
      if (wheelSet.has(k)) wheelObjs.push(o);
      if (type === 'bike' && !wheelSet.has(o.name.split('_')[0]) && (k === 'rider' || /component|^Motor/.test(o.material.name))) (this.riderMeshes ||= []).push(o);
    });
    // wheels go on the chassis group (no body roll), each under a pivot at its centre
    const wheelBounds = new Map();
    const meshBox = new THREE.Box3();
    for (const o of wheelObjs) {
      const key = vehiclePartName(o, src);
      if (!wheelBounds.has(key)) wheelBounds.set(key, new THREE.Box3());
      o.geometry.computeBoundingBox();
      wheelBounds.get(key).union(meshBox.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
    }
    const tireBase = Math.min(...[...wheelBounds.values()].map((b) => b.min.y));
    this.lift = wheelBounds.size ? 0.027 - tireBase : vd.lift;
    this.tyreMaterials = [];
    const loadTyres = this.detailed && !this.trafficOnly && (variant === 'Thar' || variant === 'Roxx');
    this.wheels = vd.wheels.filter((w) => wheelBounds.has(w.node)).map((w) => {
      const bb = wheelBounds.get(w.node);
      const pivot = new THREE.Group();
      bb.getCenter(pivot.position);
      const spin = new THREE.Group();
      pivot.add(spin); this.chassis.add(pivot);
      const contactY = loadTyres ? { value: -10000 } : null;
      const loadedMaterials = new Map();
      for (const o of wheelObjs) {
        if (vehiclePartName(o, src) !== w.node) continue;
        const m = o.matrixWorld.clone().premultiply(new THREE.Matrix4().makeTranslation(-pivot.position.x, -pivot.position.y, -pivot.position.z));
        o.removeFromParent();
        m.decompose(o.position, o.quaternion, o.scale);
        spin.add(o);
        if (contactY) {
          if (!loadedMaterials.has(o.material)) {
            const loaded=tyreContact(o.material,contactY);
            loadedMaterials.set(o.material,loaded);
            this.tyreMaterials.push(loaded);
          }
          o.material=loadedMaterials.get(o.material);
        }
      }
      return { pivot, mesh: spin, contactY, front: w.front, r: (bb.max.y - bb.min.y) / 2, base: pivot.position.clone() };
    });
    const front = this.wheels.filter((w) => w.front), back = this.wheels.filter((w) => !w.front);
    this.frontAxle = front.length ? front.reduce((n, w) => n + w.pivot.position.z, 0) / front.length : vd.L * 0.31;
    this.backAxle = back.length ? back.reduce((n, w) => n + w.pivot.position.z, 0) / back.length : -vd.L * 0.31;
    this.wheelbase = Math.max(1.1, this.frontAxle - this.backAxle);
    this.ownedGeometry = new Set();
    this.model = src;
    // the Fortuner shell is empty inside: the player's own one gets a modelled cabin (wheel included)
    if (detailed && !this.trafficOnly) this.interior = buildInterior(variant, src);
    this.steerWheel = steeringPivot(src);
    this.hasCabinDoors = !this.trafficOnly && /^(hatch|sedan|suv|car|bus|truck)$/.test(type);
    this.doors = new Map();
    if (this.hasCabinDoors) for (const [side, name] of [[-1,'driver'],[1,'passenger']]) {
      const prefix = variant === SCORPIO_S11 ? 's11_' : 'front_';
      const pivot = src.getObjectByName(prefix + 'door_' + name);
      const outer = pivot?.getObjectByName(prefix + 'grip_outer_' + name);
      const inner = pivot?.getObjectByName(prefix + 'grip_inner_' + name);
      const latch = pivot?.getObjectByName(prefix + 'door_back_' + name);
      if (pivot && outer && inner && latch) this.doors.set(side,new VehicleDoor(pivot,outer,inner,latch,side));
    }
    // the cabin cowl was modelled up to eye height and hid the road; keep it below the windscreen base
    src.traverse((o) => {
      if (!o.isMesh || o.name !== 'int_cowl') return;
      const g = o.geometry.clone(); this.ownedGeometry.add(g); o.geometry = g; g.computeBoundingBox();
      const { min, max } = g.boundingBox, top = min.y + (max.y - min.y) * 0.38, p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setY(i, min.y + (p.getY(i) - min.y) * (top - min.y) / (max.y - min.y));
      p.needsUpdate = true; g.computeBoundingBox(); g.computeBoundingSphere();
    });
    this.body.add(src);
    if ((variant === 'Thar' || variant === 'Roxx') && !this.trafficOnly) this.body.add(rearPlate());
    if (silhouette) this.body.add(vehicleCaster(silhouette));
    if (!this.trafficOnly) {
      const geometry = new THREE.PlaneGeometry(vd.W * 1.55, vd.L * 1.30).rotateX(-Math.PI / 2);
      this.contact = new THREE.Mesh(geometry, contactMaterial());
      this.contact.position.y = .046;
      this.group.add(this.contact);
    }
    this.driver = new THREE.Group();
    if (!this.trafficOnly && type !== 'bike') {
      const seat = occupants(variant, type, vd, 7, true)[0];
      if (seat) {
        this.driver.position.set(seat.x, seat.y, seat.z);
        this.driver.scale.setScalar(seat.scale);
        for (const mesh of seatedPerson(HERO.name, 'drive')) this.driver.add(mesh.clone());
      }
    }
    if (!this.trafficOnly && type === 'bike' && this.riderMeshes?.length) {
      // The model's own rider is the stranger you took it from: you ride it yourself. Bake the
      // player's avatar in the riding pose and fit it where the original rider sat.
      const box = new THREE.Box3(), mb = new THREE.Box3();
      for (const o of this.riderMeshes) { o.geometry.computeBoundingBox(); box.union(mb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld)); }
      const tpl = A.hero, parts = tpl && (tpl.ride ||= bakePose(tpl, 'ride'));
      if (parts) {
        const pb = new THREE.Box3();
        for (const { geo } of parts) { geo.computeBoundingBox(); pb.union(geo.boundingBox); }
        const k = THREE.MathUtils.clamp((box.max.y - box.min.y) / (pb.max.y - pb.min.y), 0.8, 1.05);
        this.driver.scale.setScalar(k);
        this.driver.position.set((box.min.x + box.max.x) / 2 - (pb.min.x + pb.max.x) / 2 * k, box.min.y - pb.min.y * k + 0.02, (box.min.z + box.max.z) / 2 - (pb.min.z + pb.max.z) / 2 * k);
        for (const { geo, mat } of parts) { const m = new THREE.Mesh(geo, mat); m.castShadow = true; this.driver.add(m); }
      }
    }
    if (type === 'bike' && !this.driver.children.length) this.driver.position.set(0, vd.H * .60, -.19);
    this.driver.visible = false;
    this.body.add(this.driver);
    let hasLamp = false; src.traverse((o) => { if (o.isMesh && vehiclePartName(o, src) === 'head') hasLamp = true; });
    this.synth = !hasLamp;
    if (!hasLamp) { this.headMat.dispose(); this.tailMat.dispose(); this.headMat = lampGlowMat(); this.tailMat = lampGlowMat(); this.body.add(new THREE.Mesh(vd.head, this.headMat), new THREE.Mesh(vd.tail, this.tailMat)); }
    else if (!hasTail && vd.tail) this.body.add(new THREE.Mesh(vd.tail, this.tailMat));   // tail lamps painted on (truck): lenses on the body
    // lights4: indicator / fog / reverse lenses on this model's own lamp surfaces (src is at the origin here)
    {
      const targets = [], box = new THREE.Box3(), mb = new THREE.Box3();
      src.traverse((o) => {
        if (!o.isMesh || movingPart(o, src)) return;
        const k = vehiclePartName(o, src);
        if (k === 'head' || k === 'tail' || k === 'rider' || /^int_|interior/i.test(o.name)) return;
        targets.push(o); o.geometry.boundingBox || o.geometry.computeBoundingBox(); box.union(mb.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld));
      });
      const auxGeo = this.synth || box.isEmpty() ? vd.aux : buildAux(collectLamps(src, (o) => { const k = vehiclePartName(o, src); return k === 'head' || k === 'tail' ? k : null; }), targets, box);
      if (auxGeo !== vd.aux) this.ownedGeometry.add(auxGeo);
      this.auxMat = auxLampMat(false);
      if (auxGeo?.attributes.position.count) { this.aux = new THREE.Mesh(auxGeo, this.auxMat); this.aux.frustumCulled = false; this.body.add(this.aux); }
    }
    // headlights
    // One headlight SpotLight is shared by every player vehicle and is never hidden: the number of
    // visible lights is baked into every lit shader, so toggling one recompiles them all.
    if (!this.trafficOnly) this.headlight = sharedHeadlight(scene);
    // low-beam pool on the road (brightens what is under it); the shared SpotLight lights the scene
    const bg = beamGeometry();
    this.beamMat = beamMaterial();
    this.beam = new THREE.Mesh(bg, this.beamMat); this.beam.scale.set(type === 'bike' ? 4.6 : 7.5, 1, type === 'bike' ? 14 : 23); this.beam.position.set(0, 0.07, vd.L / 2); this.beam.renderOrder = 4;
    if (!this.trafficOnly) this.group.add(this.beam);
    scene.add(this.group);
    this.x = 0; this.z = 0; this.y = 0; this.yaw = 0; this.vx = 0; this.vz = 0; this.spin = 0;
    this.steer = 0; this.speed = 0; this.vf = 0; this.slip = 0; this.pitch = 0; this.roll = 0;
    this.driven = false; this.braking = false; this.impact = 0; this.lean = 0;
    this.steerAngle = 0; this.pedal = 0; this.reverseTime = 0; this.travel = 0; this.yawTravel = 0;
    // turn indicators: nothing lit by default. side +1 = left, -1 = right; manual (Q / E) or auto (a held turn)
    this.indicator = { side: 0, manual: false, since: 0, held: 0, heldSide: 0, hyaw: 0, yaw: 0, straight: 0, onFor: 0 };
    this.hazard = false;
  }
  // Q / E: indicate left / right (pressing the same side again cancels), X: hazards
  signal(side) {
    const ind = this.indicator;
    if (ind.side === side && ind.manual) { ind.side = 0; ind.manual = false; return 'Indicator off'; }
    Object.assign(ind, { side, manual: true, since: performance.now() / 1000, yaw: 0, straight: 0, onFor: 0 });
    return side > 0 ? 'Indicating left' : 'Indicating right';
  }
  toggleHazard() { this.hazard = !this.hazard; return this.hazard ? 'Hazard lights on' : 'Hazard lights off'; }
  // A driver's indicators: on for a deliberate, sustained turn or lane change while rolling (> ~8 km/h), never
  // for small corrections or while standing; cancelled when the wheel comes back straight (self-cancel), and a
  // stalk set by hand also cancels itself once the turn it was set for is done.
  updateIndicator(dt, steerIn, forward, yawRate) {
    const ind = this.indicator, now = performance.now() / 1000, v = Math.abs(forward);
    if (!this.driven) { ind.side = 0; ind.manual = false; ind.held = 0; return; }
    const s = Math.sign(steerIn), wheel = this.steer;   // input and the (smoothed) wheel, +1 = left
    // how long the wheel has been held one way, and how far the car has turned while held
    if (s && Math.abs(wheel) > 0.35 && s === ind.heldSide) { ind.held += dt; ind.hyaw += yawRate * dt; }
    else if (s && Math.abs(wheel) > 0.35) { ind.heldSide = s; ind.held = dt; ind.hyaw = yawRate * dt; }
    else { ind.held = 0; ind.heldSide = 0; ind.hyaw = 0; }
    if (ind.side) {
      ind.onFor += dt;
      ind.yaw += yawRate * dt;
      ind.straight = Math.abs(wheel) < 0.12 ? ind.straight + dt : 0;
      const turned = Math.abs(ind.yaw) > 0.5;   // a real turn (~30 deg) was made in the signalled direction
      if (!ind.manual) {
        // auto: off once the wheel is straight again (after at least three flashes), or when the car stops
        if ((ind.straight > 0.25 && ind.onFor > 2) || v < 0.8 || (s && s !== ind.side && Math.abs(wheel) > 0.35)) ind.side = 0;
      } else if (turned && ind.straight > 0.25) { ind.side = 0; ind.manual = false; }
      return;
    }
    // a held turn (or a lane-change swerve) while rolling: ~0.35 s of the wheel held over, or 5 deg turned
    if (v > 2.2 && ind.heldSide && ind.held > 0.35 && (Math.abs(wheel) > 0.55 || Math.abs(ind.hyaw) > 0.09)) {
      Object.assign(ind, { side: ind.heldSide, manual: false, since: now, yaw: ind.hyaw, straight: 0, onFor: 0 });
    }
  }
  get r() { return this.dims.W / 2 + 0.3; }
  getDoor(side) { return this.doors.get(side); }
  setDriven(d) { this.driven = d; this.driver.visible = d; if (!d && this.headlight?.owner === this) { this.headlight.spot.intensity = 0; this.headlight.owner = null; } for (const m of this.riderMeshes || []) m.visible = d && !this.driver.children.length; }
  dispose() {
    this.group.removeFromParent();
    for (const geometry of this.ownedGeometry) geometry.dispose();
    this.interior?.dispose();
    for (const material of this.tyreMaterials) material.dispose();
    this.headMat.dispose(); this.tailMat.dispose(); this.centerStopMat?.dispose(); this.beamMat.dispose(); this.auxMat?.dispose();
    this.contact?.geometry.dispose(); this.beam.geometry.dispose();
    if (this.headlight?.owner === this) { this.headlight.spot.intensity = 0; this.headlight.owner = null; }
    for (const mat of this.paint.values()) mat.dispose();
  }

  update(dt, inp, world, traffic, others, night) {
    if (!(dt > 0)) { this.render(0,night); return; }
    const P = this.P, isBike = this.type === 'bike';
    const drive = this.driven && !this.interaction;
    const throttle = drive ? inp.up : 0, brake = drive ? inp.down : 0, hand = Boolean(this.interaction || drive && inp.hand);
    const steer = drive ? inp.steer : 0;
    const oldX = this.x, oldZ = this.z, oldYaw = this.yaw;
    const forward = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
    const lateral = this.vx * Math.cos(this.yaw) - this.vz * Math.sin(this.yaw);
    const offRoad = world.offRoad ? world.offRoad(this.x, this.z) : Math.abs(this.x) > 12.8 && Math.abs(this.z) < C.ZEND - 30;
    this.offRoad = offRoad;
    const vmax = P.maxV * (offRoad ? 0.55 : 1);
    const pedal = !brake ? throttle : 0;
    const mass = P.mass || 1;
    this.pedal = THREE.MathUtils.lerp(this.pedal, pedal, 1 - Math.exp(-dt * (pedal ? 5.4 / Math.sqrt(mass) : 9.0)));
    // steering weighs up with speed: quick to wind on when parking, calm and progressive on the highway;
    // letting go, the castor self-centres it at the old rate
    const steerRate = steer ? 5.6 / (1 + Math.abs(forward) / 28) : 8.4;
    this.steer = THREE.MathUtils.lerp(this.steer, steer, 1 - Math.exp(-dt * steerRate));
    this.reverseTime = brake && forward < 0.25 ? this.reverseTime + dt : 0;
    const reversing = brake && this.reverseTime > 0.23 && forward < 0.25;
    this.reversing = reversing; this.fogLamp = traffic?.env?.fogLamp || 0;
    // env-life: weather grip. envGrip = ENV.traction (wet ~0.7, standing water lower). Deep puddles above
    // ~70 km/h can aquaplane: a brief loss of grip and braking, then the tyres bite again.
    const wet = this.envWet ?? (world.wetness ?? 0), tr = this.envGrip ?? 1 - wet * 0.17;
    if (drive && (this.envPuddles || 0) > 0.35 && !offRoad && Math.abs(forward) > 19.4 && !(this.aqua > 0) && !(this.aquaCd > 0)) {
      // puddles lie in patches: a hash of the road position decides where the water stands
      const cell = Math.floor(this.x / 9) * 7919 + Math.floor(this.z / 9) * 104729, h = Math.abs(Math.sin(cell * 12.9898) * 43758.5453) % 1;
      if (h < (this.envPuddles - 0.3) * 0.5) { this.aqua = 0.45 + h * 1.2; this.aquaCd = 2.5; this.spin += (h - 0.06) * 2.2 * Math.sign(forward); }
    }
    this.aqua = Math.max(0, (this.aqua || 0) - dt); this.aquaCd = Math.max(0, (this.aquaCd || 0) - dt);
    const aquaK = this.aqua > 0 ? 0.3 : 1;
    let accel = 0;
    if (hand || (brake && !reversing) || (throttle && forward < -0.18)) {
      // dry tarmac ~9.6 m/s2; wet ~6.7 (traction 0.7); aquaplaning almost nothing
      const strength = (hand ? Math.min(P.brake, 7.5) : Math.min(P.brake, offRoad ? 5.6 : 9.6 * (this.envGrip !== undefined ? tr : 1 - wet * 0.17))) * aquaK;
      accel = -Math.sign(forward) * Math.min(Math.abs(forward) / dt, strength);
    } else if (reversing) accel = forward > -6.2 ? -P.accel * 0.32 : 0;
    else {
      const drag = (this.driven ? 0.68 : 2.8) + forward * forward * 0.0022;
      const engine = P.accel * 0.69 * THREE.MathUtils.clamp(1 - Math.max(0, forward) / vmax, 0, 1.0);
      accel = this.pedal * engine - Math.sign(forward) * Math.min(Math.abs(forward) / dt, drag);
    }
    const grade = drive && !hand && !brake ? Math.sin(this.slope || 0) * 9.81 : 0;
    const speed = forward + (accel + grade) * dt;
    const maxTurn = P.steer / (1 + (Math.abs(speed) / 12) ** 1.55);
    this.steerAngle = this.steer * maxTurn;
    // lateral grip falls less than braking grip (keeps it fun): wet traction 0.7 -> 0.82 of the dry limit
    const grip = (offRoad ? .65 : this.envGrip !== undefined ? 0.4 + 0.6 * tr : 1 - wet * .17) * aquaK;
    // tyre limit (lateral m/s²): past it the car runs wide (understeer) instead of turning harder
    const latLimit = 8.2 * grip * Math.min(1.05, P.grip / 11);
    const yawRate = THREE.MathUtils.clamp(speed * Math.tan(this.steerAngle) / this.wheelbase,
      -latLimit / Math.max(2, Math.abs(speed)), latLimit / Math.max(2, Math.abs(speed)));
    const midYaw = this.yaw + (yawRate + this.spin) * dt * 0.5;
    this.yaw += (yawRate + this.spin) * dt;
    this.updateIndicator(dt, steer, speed, yawRate);
    this.spin *= Math.exp(-dt * 5.5);
    const slip = lateral * Math.exp(-dt * P.grip * (hand ? 0.38 : grip));
    this.slip = Math.abs(slip);
    const sin = Math.sin(midYaw), cos = Math.cos(midYaw);
    this.vx = sin * speed + cos * slip; this.vz = cos * speed - sin * slip;
    if (Math.abs(this.vx) + Math.abs(this.vz) < 0.02) this.vx = this.vz = 0;
    this.braking = (brake && !reversing && forward > 0.15) || hand;
    this.impact = 0; this.impactVehicle = null;
    const steps = Math.max(1, Math.ceil(Math.hypot(this.vx, this.vz) * dt / 0.32));
    for (let i = 0; i < steps; i++) {
      this.x += this.vx * dt / steps; this.z += this.vz * dt / steps;
      this.collide(world, traffic, others);
    }
    this.vf = this.vx * Math.sin(this.yaw) + this.vz * Math.cos(this.yaw);
    this.speed = Math.hypot(this.vx, this.vz);
    const displacement = (this.x - oldX) * sin + (this.z - oldZ) * cos;
    this.travel = THREE.MathUtils.clamp(displacement, -Math.abs(speed * dt) * 1.1, Math.abs(speed * dt) * 1.1);
    this.yawTravel = this.yaw - oldYaw;
    const frontY = world.heightAt(this.x + sin * this.frontAxle, this.z + cos * this.frontAxle, this.y);
    const rearY = world.heightAt(this.x + sin * this.backAxle, this.z + cos * this.backAxle, this.y);
    const height = THREE.MathUtils.lerp(rearY, frontY, -this.backAxle / this.wheelbase);
    this.y = THREE.MathUtils.lerp(this.y, height, 1 - Math.exp(-dt * 16));
    this.slope = THREE.MathUtils.lerp(this.slope || 0, -Math.atan2(frontY - rearY, this.wheelbase), 1 - Math.exp(-dt * 14));
    // Weight transfer on a sprung body: the nose dives under braking and squats on throttle, the body
    // leans out of corners, then overshoots a touch and settles on its dampers.
    const S = SUSPENSION[this.type] || SUSPENSION.sedan, h = Math.min(dt, 0.05);
    const aLong = THREE.MathUtils.clamp((this.vf - forward) / dt, -11, 8);
    const aLat = THREE.MathUtils.clamp(yawRate * this.vf, -10, 10);
    this.accelLong=THREE.MathUtils.damp(this.accelLong||0,aLong,9,dt);
    const k = S.w * S.w, c = 2 * S.z * S.w;
    this.pitchV = (this.pitchV || 0) + ((-aLong * S.p - this.pitch) * k - (this.pitchV || 0) * c) * h;
    this.rollV = (this.rollV || 0) + ((-aLat * S.r - this.roll) * k - (this.rollV || 0) * c) * h;
    this.pitch += this.pitchV * h; this.roll += this.rollV * h;
    if (isBike) {
      if (this.impact > 2.8 && !drive && !this.interaction) this.tipped = Math.sign(this.roll || this.lean || 1);
      const support = this.interaction?.support ?? (drive ? 1 : 0);
      const parkedLean = this.tipped ? this.tipped * 1.06 : .14;
      const movingLean = -Math.atan(yawRate * Math.abs(speed) / 9.81);
      this.lean = THREE.MathUtils.damp(this.lean, THREE.MathUtils.lerp(parkedLean, movingLean, support), support ? 7 : 3.6, dt);
      if (this.tipped && support > .9 && Math.abs(this.lean) < .12) this.tipped = 0;
    }
    this.render(dt, night);
  }

  showTraffic(v, night) {
    this.x = v.x; this.y = v.y; this.z = v.z; this.yaw = v.yaw;
    this.slope = v.pitch || 0; this.steerAngle = v.steer || 0; this.pitch = -(v.accel || 0) * 0.0024;
    this.roll = v.roll || 0; this.braking = v.braking; this.driven = !v.parked; this.lampSig = v.lampSig;
    for (const mat of this.paint.values()) mat.color.copy(v.pcol);
    for (const wheel of this.wheels) wheel.mesh.rotation.x = (v.distance || 0) / wheel.r % (Math.PI * 2);
    this.render(0, night);
  }

  collide(world, traffic, others) {
    const L = this.dims.L, rad = this.dims.W / 2 + 0.05, n = this.type === 'bike' ? 2 : 3;
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), tmp = {};
    // A collision is an impulse between two masses with a little restitution, not a stop: a wall or a bus
    // takes it all (the car bounces back a touch, harder hits crumple more and bounce less), while a lighter
    // auto or bike is shoved away and the car carries on with what momentum is left. An off-centre hit spins
    // the car, the body jolts on its springs, and a car struck hard enough is knocked off its line (traffic.js wreck).
    const m1 = this.P.mass || 1;
    const apply = (push, off = 0, other) => {
      this.x += push.x; this.z += push.z;
      const d = Math.hypot(push.x, push.z);
      if (d < 1e-6) return;
      const nx = push.x / d, nz = push.z / d;
      const ovx = other ? (other.speed || 0) * Math.sin(other.yaw) : 0, ovz = other ? (other.speed || 0) * Math.cos(other.yaw) : 0;
      const vn = (this.vx - ovx) * nx + (this.vz - ovz) * nz;
      if (vn >= 0) return;
      // no bounce at a push: leaning on a wall or a stopped car at walking pace rests against it instead of
      // rebounding every tick (which buzzed the car in place and kept the speedometer reading)
      const hit = -vn, e = THREE.MathUtils.lerp(0.3, 0.12, THREE.MathUtils.smoothstep(hit, 3, 16)) * THREE.MathUtils.smoothstep(hit, 0.6, 2.2);
      const m2 = other ? (TYPES[other.type]?.mass || 1) * (other.parked ? 1.6 : 1) : Infinity;
      const share = m2 === Infinity ? 1 : m2 / (m1 + m2);   // the part of the impulse this car takes
      const dv = (1 + e) * hit * share;
      // scraping along a wall or a car keeps most of the sliding speed; a hard hit scrubs some of it
      const keep = 1 - 0.18 * THREE.MathUtils.smoothstep(hit, 2, 12);
      const tx = this.vx - (this.vx * nx + this.vz * nz) * nx, tz = this.vz - (this.vx * nx + this.vz * nz) * nz;
      this.vx += nx * dv - tx * (1 - keep); this.vz += nz * dv - tz * (1 - keep);
      if (hit > this.impact) { this.impact = hit; this.impactVehicle = other ?? null; this.impactN = { x: nx, z: nz }; }
      this.spin += off * (nx * fz - nz * fx) * hit * 0.11 * share;
      // the body pitches and rolls with the blow (nose dips on a frontal hit, the cabin rocks on a side hit)
      const jolt = Math.min(hit, 14) * share;
      this.pitchV = (this.pitchV || 0) - (nx * fx + nz * fz) * jolt * 0.09;
      this.rollV = (this.rollV || 0) + (nx * fz - nz * fx) * jolt * 0.07;
      if (other) {
        const j = (1 + e) * hit * m1 / (m1 + m2);   // the struck vehicle's change of speed along the normal
        const along = -(nx * Math.sin(other.yaw) + nz * Math.cos(other.yaw));
        if (other.lane !== undefined && !other.parked && hit > 4.5 && other.type !== 'bus' && other.type !== 'truck') {
          const w = other.wreck ||= { vx: ovx, vz: ovz, w: 0, t: 0 };
          w.vx -= nx * j; w.vz -= nz * j; w.t = 0;
          w.w += ((other.x - this.x) * nz - (other.z - this.z) * nx) * j * 0.05;
        } else other.speed = along > 0.35 ? Math.max(other.speed * 0.9, Math.min(j, 16) * along) : other.speed * (hit > 3 ? 0.35 : 0.6);
      }
    };
    for (let k = 0; k < n; k++) {
      const off = (k / (n - 1) * 2 - 1) * (L / 2 - rad);
      let cx = this.x + fx * off, cz = this.z + fz * off;
      for (const o of world.near(cz)) {
        const p = circleOBB(cx, cz, rad, o, tmp, this.y);
        if (p) { apply(p, off); cx += p.x; cz += p.z; }
      }
      const b = bounds(cx, cz, rad, world, false, undefined, this.y);
      if (b) apply(b, off);
    }
    const a = vehicleBox(this), b = {};
    const separate = (v) => {
      if (v === this || !sameLevel(this.y, this.dims.H, v)) return;
      if (!boxesOverlap(a, vehicleBox(v, b), tmp)) return;
      apply(tmp, (v.x - this.x) * fx + (v.z - this.z) * fz, v);
      a.x = this.x; a.z = this.z;
    };
    for (const v of traffic.near(this.x, this.z, 13)) separate(v);
    for (const v of others) separate(v);
  }

  render(dt, night) {
    const g = this.group;
    g.position.set(this.x, this.y, this.z); g.rotation.set(0, this.yaw, 0);
    const cl = (v, m) => Math.max(-m, Math.min(m, v));
    this.chassis.position.y = this.lift;
    this.chassis.rotation.x = this.slope || 0;
    if (this.contact) this.contact.rotation.x = this.chassis.rotation.x;
    this.body.rotation.set(cl(this.pitch, 0.035), 0, this.type === 'bike' ? this.lean : cl(this.roll, 0.055));
    // about 14:1 steering ratio; the pivot z axis points away from the driver, so a left turn is a negative (anticlockwise) angle
    if (this.steerWheel) this.steerWheel.rotation.z = THREE.MathUtils.clamp(-this.steerAngle * 14, -8.8, 8.8);
    this.interior?.update(this.speed, night);
    for (const w of this.wheels) {
      if (w.contactY) {
        const load=.018+cl(w.base.z*this.pitch*.25 - w.base.x*this.roll*.26,.014);
        w.pivot.position.y=w.base.y-load;
        const slope=this.slope||0;
        w.contactY.value=this.y+this.lift+w.base.y*Math.cos(slope)-w.base.z*Math.sin(slope)-w.r-.014;
      }
      const tangent = Math.tan(this.steerAngle);
      w.pivot.rotation.y = w.front ? Math.atan2(tangent, 1 - w.pivot.position.x * tangent / this.wheelbase) : 0;
      if (dt > 0 && !this.trafficOnly) {
        const travel = (this.travel - this.yawTravel * w.pivot.position.x) / Math.cos(w.pivot.rotation.y);
        w.mesh.rotation.x = (w.mesh.rotation.x + travel / w.r) % (Math.PI * 2);
      }
      if (this.type === 'bike') {
        // the frame leans about the contact line, so each wheel centre swings with it; leaning a
        // wheel about its own hub left it standing while the frame slid sideways off it
        const c = Math.cos(this.lean), sn = Math.sin(this.lean), b = w.base;
        w.pivot.position.set(b.x * c - b.y * sn, b.x * sn + b.y * c, b.z);
        w.pivot.rotation.z = this.lean;
      }
    }
    const on = this.driven ? 1 : 0;
    const head = this.synth ? night * 9 * on : 0.28 + on * (0.4 + night * 9);
    if (this.synth) this.headMat.color.setRGB(head, head * .95, head * .82);
    else this.headMat.emissiveIntensity = night * on * 9;
    const tl = this.synth ? night * 3 * on + (this.braking ? 1.2 + night * 3.5 : 0) : (0.16 + (0.18 + night * 2.8) * on) + (this.braking ? 1.6 + night * 3.5 : 0);
    if (this.synth) this.tailMat.color.setRGB(tl, tl * .08, tl * .04);
    else this.tailMat.emissiveIntensity = night * on * 2.6 + (this.braking ? 1.65 + night * 3.5 : .018);
    if (this.centerStopMat) this.centerStopMat.emissiveIntensity = this.braking ? 2.1 + night * 4 : 0;
    const lamp = this.headlight;
    if (lamp && this.driven) {
      lamp.owner = this;
      lamp.rig.position.copy(g.position); lamp.rig.rotation.set(this.slope || 0, this.yaw, 0, 'YXZ');
      lamp.spot.position.set(0, this.lift + 0.9, this.dims.L / 2);
      lamp.spot.target.position.set(0, this.lift - 0.4, this.dims.L / 2 + 22);
      lamp.spot.intensity = night * 70;
    }
    this.beamMat.opacity = Math.min(1, night * on * 1.2);
    // signal lamps: traffic copies its own state (lampSig); a driven car indicates through its turns,
    // reverse lamps when backing up, fog lamps in dense fog
    if (this.aux) {
      const st = this.auxMat.userData.state.value, now = performance.now() / 1000;
      if (this.trafficOnly) st.set(this.lampSig?.[0] || 0, this.lampSig?.[1] || 0, this.lampSig?.[2] || 0, 0);
      else {
        const ind = this.indicator, side = this.hazard ? 2 : this.driven ? ind.side : 0;
        // blink phase from the moment the lamp came on, so a fresh signal starts lit (not mid-cycle dark)
        const blink = side && (now - ind.since) * 1.5 % 1 < 0.5 ? 4 + night : 0;
        st.set(side === 2 || side > 0 ? blink : 0, side === 2 || side < 0 ? blink : 0, this.driven ? (this.fogLamp || 0) * 2 : 0, this.driven && this.reversing ? 2.2 + night : 0);
      }
    }
  }
}

// ---------- on foot ----------
export class Walker {
  constructor(scene) {
    const tpl = A.hero || A.people[0];
    this.av = new Avatar(tpl); this.av.shadow(true);
    this.group = this.av.root;
    scene.add(this.group);
    this.x = 0; this.z = 0; this.y = 0; this.vy = 0; this.yaw = 0; this.phase = 0; this.speed = 0; this.ground = true;
    this.vx = 0; this.vz = 0; this.balance = { lean: 0, turn: 0 };
    this.group.visible = false;
  }
  get r() { return 0.46; }
  update(dt, inp, camYaw, world, traffic, vehicles, pedestrians = []) {
    let mx = inp.mx, mz = inp.mz;
    const len = Math.hypot(mx, mz);
    const back = !inp.goal && mz < -.1 && Math.abs(mx) < .5;
    // wading: the deeper the water, the slower the stride (no sprinting once it is over the knees)
    const wade = Math.min(1.05, world.waterDepth?.(this.x, this.z) || 0);
    const run = inp.run && wade < .45;
    const limit = (inp.guarding ? 1.05 : inp.crouch ? .83 : back ? 1.04 : run ? 5.15 : inp.jog || inp.run ? 2.75 : 1.45) * (1 - wade * .5);
    let target = 0, dx = 0, dz = 0, facing = this.yaw;
    if (inp.goal) {
      dx = inp.goal.x - this.x; dz = inp.goal.z - this.z;
      const distance = Math.hypot(dx, dz);
      if (distance > .035) { dx /= distance; dz /= distance; target = Math.min(1.55, distance * 4); }
      facing = distance > .18 ? Math.atan2(dx, dz) : inp.goal.yaw;
    } else if (len > 0.01) {
      mx /= Math.max(len, 1); mz /= Math.max(len, 1);
      // camera-relative: forward = camera look dir
      const fx = Math.sin(camYaw), fz = Math.cos(camYaw), rx = -Math.cos(camYaw), rz = Math.sin(camYaw);
      dx = fx * mz + rx * mx; dz = fz * mz + rz * mx;
      facing = Math.atan2(back ? -dx : dx, back ? -dz : dz);
      target = limit;
    }
    const deltaYaw = Math.atan2(Math.sin(facing - this.yaw), Math.cos(facing - this.yaw));
    // heading: an eased turn rate (no instant snaps from a twitch of the mouse or a tapped key), which still
    // lands exactly on the wanted facing instead of overshooting it
    const maxRate = this.speed > 2.6 ? 4.4 : 5.6;
    this.yawRate = THREE.MathUtils.damp(this.yawRate || 0, THREE.MathUtils.clamp(deltaYaw * 10, -maxRate, maxRate), 16, dt);
    let turn = this.yawRate * dt;
    if (turn * deltaYaw <= 0) turn = 0;
    else if (Math.abs(turn) > Math.abs(deltaYaw)) { turn = deltaYaw; this.yawRate = deltaYaw / Math.max(dt, 1e-3); }
    this.yaw += turn;
    const priorSpeed = this.speed;
    this.stumble = Math.max(0, (this.stumble || 0) - dt);
    if (this.stumble) target *= .32;
    if (this.av.pt > 0) target = Math.min(target, 0.28);
    const traction = Math.max(.18, Math.cos(deltaYaw));
    target *= traction;
    this.vx = THREE.MathUtils.damp(this.vx, dx * target, target ? 8 : 11, dt);
    this.vz = THREE.MathUtils.damp(this.vz, dz * target, target ? 8 : 11, dt);
    this.speed = Math.hypot(this.vx, this.vz);
    if (this.speed < .03 && !target) this.speed = this.vx = this.vz = 0;
    const beforeX = this.x, beforeZ = this.z;
    this.x += this.vx * dt; this.z += this.vz * dt;
    const tmp = {};
    let propHeight = -Infinity;
    for (const o of world.near(this.z)) {
      const p = circleOBB(this.x, this.z, this.r, o, tmp, this.y);
      if (!p) continue;
      const height = o.top - this.y;
      if (this.ground && target > .3 && height > 0 && height < .22 && o.hw < .6 && o.hl < .6) {
        propHeight = Math.max(propHeight,o.top);
        continue;
      }
      this.x += p.x; this.z += p.z;
    }
    const b = bounds(this.x, this.z, this.r, world, true, this._px, this.y);
    if (b) { this.x += b.x; this.z += b.z; }
    for (const q of pedestrians) {
      const dx = this.x - q.x, dz = this.z - q.z, dist = Math.hypot(dx, dz);
      const clearance = q.mode === 'sit' ? 0.56 : 0.69;
      if (dist >= clearance || dist < 0.001) continue;
      // People standing or walking about step aside for the player, as a real crowd makes way, so a
      // ring of them can never pin the player in place. Seated, fighting or fallen people hold their
      // ground and the player goes round them.
      const overlap = clearance / dist - 1;
      const yields = (q.mode === 'stand' || q.mode === 'walk' || q.mode === 'follow') && !q.pin && !q.fall && !q.body;
      const share = yields ? 0.3 : 1;
      this.x += dx * overlap * share; this.z += dz * overlap * share;
      if (yields) { q.x -= dx * overlap * (1 - share); q.z -= dz * overlap * (1 - share); }
      this.speed *= yields ? 0.9 : 0.7;
    }
    const touching = [...traffic.near(this.x, this.z, 10), ...vehicles];
    if (separatePedestrian(this, touching, this.r)) {
      this.speed *= 0.28;
      const retreat = bounds(this.x, this.z, this.r, world, true, beforeX, this.y);
      if (retreat || world.near(this.z).some((wall) => circleOBB(this.x, this.z, this.r, wall, tmp, this.y))) {
        const prior = { x: beforeX, y: this.y, z: beforeZ, yaw: this.yaw };
        if (!separatePedestrian(prior, touching, this.r)) { this.x = beforeX; this.z = beforeZ; }
      }
    }
    this._px = this.x;
    // vertical
    const surface = world.walkAt || world.heightAt;
    const h = Math.max(propHeight,surface(this.x, this.z, this.y));
    if (inp.jump && this.ground && !inp.crouch) { this.vy = 4.6; this.ground = false; this.airTime = 0; }
    if (this.y-h > .55) this.ground = false;
    this.vy -= 14 * dt; this.y += this.vy * dt;
    // on the ground: ease over steps instead of snapping (a step is ~0.34 m)
    if (this.ground && this.vy <= 0 && Math.abs(this.y - h) < 0.6) { this.y += (h - this.y) * Math.min(1, dt * 14); this.vy = 0; if (this.y < h - 0.12) this.y = h - 0.12; }
    else if (this.y <= h) { if (this.vy < -2.4) this.onStep?.(this.group.position, 0, 'land'); this.y = h; this.vy = 0; this.ground = true; }
    const intended = Math.hypot(this.vx, this.vz) * dt;
    const distance = Math.min(intended, Math.hypot(this.x - beforeX, this.z - beforeZ));
    if (this.ground && priorSpeed > 2.4 && intended > .02 && distance < intended * .27 && !this.stumble) this.stumble = .46;
    const actualSpeed = distance / Math.max(dt, 0.001);
    // turning on the spot is done by the standing feet stepping round (Avatar.settleFeet), not by playing the walk
    const turnStride = this.ground && actualSpeed > .12 && actualSpeed < .45 ? Math.abs(turn) * .24 : 0;
    const gait = inp.crouch ? 'walkF' : 'walk2';
    if (this.ground && (distance > .0001 || turnStride > .0001)) advanceGait(this, this.av.tpl, (distance + turnStride) * (back ? -1 : 1), actualSpeed, gait);
    this.group.position.set(this.x, this.y, this.z); this.group.rotation.y = this.yaw;
    // a blow snaps the guard up and keeps it there for a few seconds, like a real person would
    if ((this.flinch || 0) > (this._fl || 0) + 0.5) { this.alert = 3; this.heavyHit = Math.random() < 0.3; }
    this.alert = Math.max(0, (this.alert || 0) - dt);
    this.flinch = Math.max(0, (this.flinch || 0) - dt * 3.6); this._fl = this.flinch;
    this.balance.lean = THREE.MathUtils.damp(this.balance.lean, THREE.MathUtils.clamp((this.speed - priorSpeed) / dt * .020, -.13, .22) + (inp.crouch ? .22 : 0) + (this.stumble ? .16 : 0), 8, dt);
    this.balance.turn = THREE.MathUtils.damp(this.balance.turn, turn / dt * .12, 7, dt);
    this.crouchHeight = THREE.MathUtils.damp(this.crouchHeight || 0,inp.crouch ? Math.min(.23,.095+actualSpeed*.19) : 0,10,dt);
    this.group.position.y -= this.crouchHeight;
    this.airTime = this.ground ? 0 : (this.airTime || 0) + dt;
    const leap = this.av.tpl.clips[this.vy > .25 ? 'hop' : 'land'];
    this.av.move(this.ground ? Math.max(actualSpeed, turnStride / dt) : 0, dt, inp.crouch ? 'crouch' : 'idle', gait, -this.balance.turn * .35, {
      phase: this.phase, groundAt: this.ground ? surface : null, fighting: inp.guarding || this.alert > 0,
      flinch: Math.max(this.flinch, this.stumble * .85), heavy: this.heavyHit, standing: !inp.crouch, balance: this.balance, steady: 0.75,
      onStep: this.onStep, alignFeet:true, down: !this.ground && leap ? [leap.name, Math.min(this.airTime, leap.duration * .95)] : null,
    });
  }
}
