import * as THREE from 'three';
import { turn } from '../core/interp.js';
import * as C from '../core/config.js';
import { TYPES } from './vehicles.js';
import { rng } from '../core/geo.js';
import { A, variantFor, lampGlowMat, occupants, bikeRider, seatedPerson, loadHi, hasHighModel, solidPatch, tyrePatch } from '../core/assets.js';
import { PlayerVehicle } from '../gameplay/player.js';
import { boxesOverlap, circleOBB, sameLevel, vehicleBox } from '../core/collision.js';
import { contactMaterial, vehicleCaster } from './vehicle-shadows.js';
import { streakTexture } from '../core/tex.js';
import { auxLampMat, lampLensMat, beamMaterial, beamGeometry } from './vehicle-lamps.js';

const STEP = 0.5;
const R = rng(77);
const angleDelta = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const CELL = 24;
const CELL_STRIDE = 4096;
const DISTANT = {
  hatch: 'Hatchback_01', sedan: 'Hatchback_03', suv: 'SUV_02',
  auto: 'Rickshaw_01', bus: 'Bus_01', truck: 'Truck_01',
};
// ---- traffic behaviour tuning ----
const SIM_MID = 120, SIM_FAR = 300;   // sim14: m from the player past which out-of-view cars run every 2nd / 4th frame
const LOOK = 45;            // how far ahead (m) a driver watches junction conflicts
const ZONE_D = 2.8;         // two lane paths closer than this share a merge / crossing zone
const ENTRY_YIELD = 8;      // entering the chowk: give way unless this far (m) ahead of ring traffic
const STUCK_RESPAWN = 12;   // s stopped without reason, out of view -> quietly respawn elsewhere
const STUCK_GHOST = 9;      // s stopped behind a junction conflict (not a lane queue) in view -> nudge through
const BLINK_HZ = 1.5;
const keyAt = (x, z) => Math.floor(x / CELL) * CELL_STRIDE + Math.floor(z / CELL);

// A closed loop per lane: +Z straight on the river side, around the far roundabout,
// -Z straight on the city side, around the near roundabout. Smoothed and resampled.
class LanePath {
  constructor(lx, rr) {
    const h = Math.sqrt(rr * rr - lx * lx), Za = C.ZEND - h, al = Math.atan2(h, lx);
    const raw = [];
    for (let z = -Za; z < Za; z += 1) raw.push([lx, z]);
    for (let a = -al; a < Math.PI + al; a += 1 / rr) raw.push([rr * Math.cos(a), C.ZEND + rr * Math.sin(a)]);
    for (let z = Za; z > -Za; z -= 1) raw.push([-lx, z]);
    for (let a = Math.PI - al; a < 2 * Math.PI + al; a += 1 / rr) raw.push([rr * Math.cos(a), -C.ZEND + rr * Math.sin(a)]);
    // smooth (closed moving average) to round off the roundabout entries
    let pts = raw;
    for (let pass = 0; pass < 4; pass++) {
      const n = pts.length, out = new Array(n), K = 6;
      for (let i = 0; i < n; i++) {
        let sx = 0, sz = 0;
        for (let k = -K; k <= K; k++) { const p = pts[(i + k + n) % n]; sx += p[0]; sz += p[1]; }
        out[i] = [sx / (2 * K + 1), sz / (2 * K + 1)];
      }
      pts = out;
    }
    // resample at uniform STEP
    const cum = [0];
    for (let i = 1; i <= pts.length; i++) { const a = pts[i - 1], b = pts[i % pts.length]; cum.push(cum[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
    this.len = cum[cum.length - 1];
    const n = Math.floor(this.len / STEP);
    this.spacing = this.len / n;
    this.n = n; this.x = new Float32Array(n); this.z = new Float32Array(n); this.yaw = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * this.spacing;
      while (cum[j + 1] < s) j++;
      const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1), a = pts[j], b = pts[(j + 1) % pts.length];
      this.x[i] = a[0] + (b[0] - a[0]) * t; this.z[i] = a[1] + (b[1] - a[1]) * t;
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 2 + n) % n, b = (i + 2) % n;
      this.yaw[i] = Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]);
    }
  }
  wrap(s) { return ((s % this.len) + this.len) % this.len; }
  sample(s, out) {
    s = this.wrap(s);
    const f = s / this.spacing, i = Math.floor(f) % this.n, k = (i + 1) % this.n, t = f - Math.floor(f);
    out.x = this.x[i] + (this.x[k] - this.x[i]) * t;
    out.z = this.z[i] + (this.z[k] - this.z[i]) * t; out.y = 0; out.pitch = 0;
    let dy = this.yaw[k] - this.yaw[i]; if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
    out.yaw = this.yaw[i] + dy * t;
    return out;
  }
  // nearest s to (x,z) searching around a guess
  nearest(x, z, guess, win = 60) {
    let best = guess, bd = 1e9; const g = Math.round(this.wrap(guess) / this.spacing);
    for (let k = -win; k <= win; k++) {
      const i = (g + k + this.n) % this.n, d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i * this.spacing; }
    }
    return best;
  }
  straight(s, margin = 80) { // true when on a straight (lane changes allowed)
    const i = Math.floor(this.wrap(s) / this.spacing);
    return Math.abs(this.z[i]) < C.ZEND - margin;
  }
}

// An open route (bridges): smoothed polyline with a height profile. Cars leaving the far end respawn out of view.
class OpenPath {
  constructor(raw, yFn, rz) {
    let pts = raw;
    for (let pass = 0; pass < 4; pass++) {
      const n = pts.length, out = new Array(n), K = 6;
      for (let i = 0; i < n; i++) {
        let sx = 0, sz = 0, c = 0;
        for (let k = -K; k <= K; k++) { const j = i + k; if (j < 0 || j >= n) continue; sx += pts[j][0]; sz += pts[j][1]; c++; }
        out[i] = [sx / c, sz / c];
      }
      pts = out;
    }
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const n = Math.floor(cum[cum.length - 1] / STEP);
    this.n = n; this.len = (n - 1) * STEP; this.open = true; this.rz = rz; this.spacing = STEP;
    this.x = new Float32Array(n); this.z = new Float32Array(n); this.yaw = new Float32Array(n); this.y = new Float32Array(n); this.pitch = new Float32Array(n);
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * STEP;
      while (j < cum.length - 2 && cum[j + 1] < s) j++;
      const t = Math.min(1, (s - cum[j]) / (cum[j + 1] - cum[j] || 1)), a = pts[j], b = pts[j + 1];
      this.x[i] = a[0] + (b[0] - a[0]) * t; this.z[i] = a[1] + (b[1] - a[1]) * t; this.y[i] = yFn(this.x[i], this.z[i]);
    }
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      this.yaw[i] = Math.atan2(this.x[b] - this.x[a], this.z[b] - this.z[a]);
      this.pitch[i] = -Math.atan2(this.y[b] - this.y[a], (b - a) * STEP);
    }
  }
  wrap(s) { return Math.max(0, Math.min(this.len, s)); }
  sample(s, out) {
    s = this.wrap(s);
    const f = s / STEP, i = Math.min(this.n - 2, Math.floor(f)), k = i + 1, t = f - i;
    out.x = this.x[i] + (this.x[k] - this.x[i]) * t;
    out.z = this.z[i] + (this.z[k] - this.z[i]) * t;
    out.y = this.y[i] + (this.y[k] - this.y[i]) * t;
    out.pitch = this.pitch[i];
    let dy = this.yaw[k] - this.yaw[i]; if (dy > Math.PI) dy -= 2 * Math.PI; if (dy < -Math.PI) dy += 2 * Math.PI;
    out.yaw = this.yaw[i] + dy * t;
    return out;
  }
  nearest(x, z, guess, win = 60) {
    let best = guess, bd = 1e9; const g = Math.round(this.wrap(guess) / STEP);
    for (let k = -win; k <= win; k++) {
      const i = g + k; if (i < 0 || i >= this.n) continue;
      const d = (this.x[i] - x) ** 2 + (this.z[i] - z) ** 2;
      if (d < bd) { bd = d; best = i * STEP; }
    }
    return best;
  }
  straight(s) { const i = Math.floor(this.wrap(s) / STEP); return Math.hypot(this.x[i], this.z[i] - this.rz) > 60; }
}

// The real through-routes: Atal Path -> Digha roundabout (clockwise, India drives left) -> JP Setu, and back;
// plus both carriageways of the Mahatma Gandhi Setu at Gai Ghat.
function bridgeRoutes() {
  // Ride the ring on the outer lane's radius so bridge traffic shares a real lane with ring traffic
  // (r = 27 sat between both ring lanes, 2 m from each, and side-swiped them into gridlock).
  const cz = -C.ZEND, rr = C.RING_R[C.RING_R.length - 1], out = [];
  const jpYz = (x, z) => (x > 0 ? C.jpY(x) : 0);
  { // eastbound: Atal Path (z = cz - ATAL_LANE, heading +x) -> ring via the Digha road side -> JP Setu (z = cz - JP_LANE)
    const raw = [], a0 = Math.PI + Math.asin(C.ATAL_LANE / rr), a1 = 2 * Math.PI - Math.asin(C.JP_LANE / rr);
    for (let x = C.ATAL_END - 60; x < rr * Math.cos(a0); x += 1) raw.push([x, cz - C.ATAL_LANE]);
    for (let a = a0; a < a1; a += 1 / rr) raw.push([rr * Math.cos(a), cz + rr * Math.sin(a)]);
    for (let x = rr * Math.cos(a1); x < C.JP_END + 500; x += 1) raw.push([x, cz - C.JP_LANE]);
    out.push(new OpenPath(raw, jpYz, cz));
  }
  { // westbound: JP Setu -> ring via the Ganga Path side -> Atal Path
    const raw = [], a0 = Math.asin(C.JP_LANE / rr), a1 = Math.PI - Math.asin(C.ATAL_LANE / rr);
    for (let x = C.JP_END + 500; x > rr * Math.cos(a0); x -= 1) raw.push([x, cz + C.JP_LANE]);
    for (let a = a0; a < a1; a += 1 / rr) raw.push([rr * Math.cos(a), cz + rr * Math.sin(a)]);
    for (let x = rr * Math.cos(a1); x > C.ATAL_END - 60; x -= 1) raw.push([x, cz + C.ATAL_LANE]);
    out.push(new OpenPath(raw, jpYz, cz));
  }
  for (const dir of [1, -1]) { // Gandhi Setu: toward Hajipur on the upstream deck, back on the other
    const raw = [], z = C.SETU_Z - dir * C.SETU_LANE, x0 = C.SETU_FOOT - 420, x1 = 2400;
    if (dir > 0) for (let x = x0; x < x1; x += 1) raw.push([x, z]); else for (let x = x1; x > x0; x -= 1) raw.push([x, z]);
    out.push(new OpenPath(raw, (x) => C.setuY(x), 1e5));
  }
  return out;
}

const MIX = [ // weights per lane (0 = fast lane); buses and trucks are left out of the traffic
  { hatch: 4, sedan: 3.5, suv: 3, bike: 2.5, auto: 0.3, bus: 0, truck: 0 },
  { hatch: 3, sedan: 1.5, suv: 1.5, bike: 4.5, auto: 3.5, bus: 0, truck: 0 },
  { hatch: 2.5, sedan: 2, suv: 2.5, bike: 2.5, auto: 0.4, bus: 0, truck: 0 },   // no buses or trucks (user's call)
];
function pickType(lane) {
  const m = MIX[lane]; let tot = 0; for (const k in m) tot += m[k];
  let r = R() * tot; for (const k in m) { r -= m[k]; if (r <= 0) return k; } return 'hatch';
}
const DES = { hatch: [13, 18], sedan: [14, 19], suv: [14, 19], bike: [12, 17], auto: [8, 10.5], bus: [10, 12.5], truck: [9, 12] };

// Indian road colour mix: mostly white and silver, then grey, black, red, blue, brown
const PAINTS = [[0xf4f4f2, 34], [0xe9e7e0, 8], [0xb9bcbf, 16], [0x7b7f84, 10], [0x15161a, 9], [0x9e1414, 8], [0x1c3f8a, 6], [0x5a4535, 4], [0x8a7a5e, 3], [0x2f4a3a, 2]];
const PAINT_SUM = PAINTS.reduce((a, p) => a + p[1], 0);
function paintColor(list = PAINTS, sum = PAINT_SUM) { let r = R() * sum; for (const [c, w] of list) { if ((r -= w) <= 0) return new THREE.Color(c); } return new THREE.Color(0xffffff); }
// Scooter colours seen in Patna traffic: pearl white, matte grey, black, red, blue, then wine red and silver
const SCOOTER_PAINTS = [[0xe9e8e3, 22], [0x5d6064, 18], [0x121315, 16], [0xb3121a, 14], [0x1d3f8f, 12], [0x5e1220, 8], [0xa7abaf, 10]];
const SCOOTER_SUM = SCOOTER_PAINTS.reduce((a, p) => a + p[1], 0);

// Wheel material for instanced traffic: each vertex knows its hub (wc.xyz, wc.w = front flag, -1 = static);
// per instance wspin = (roll angle, steer angle). Rolls about the axle, then front wheels steer about Y.
const _wheelMats = new Map();
function wheelMat(src) {
  if (_wheelMats.has(src)) return _wheelMats.get(src);
  const m = src.clone();
  m.onBeforeCompile = (sh) => {
    if (src.userData.solid) solidPatch(sh);
    tyrePatch(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec2 wspin;
mat3 wrX(float a){ float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
mat3 wrY(float a){ float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }`)
      .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
mat3 wR = mat3(1.); if (wc.w >= 0.) wR = (wc.w > .5 ? wrY(wspin.y) : mat3(1.)) * wrX(wspin.x);
objectNormal = wR * objectNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
if (wc.w >= 0.) transformed = wR * (transformed - wc.xyz) + wc.xyz;`);
  };
  m.customProgramCacheKey = () => 'wheel-' + (src.customProgramCacheKey?.() || '');
  _wheelMats.set(src, m); return m;
}

export class Traffic {
  constructor(scene, perLane = 34, quality = {}, parking = [], mapped = false) {
    this.quality = quality;
    this.scene = scene;
    this.parking = parking.filter((v) => v.variant);
    this.details = new Map();
    this.detailPool = new Map();
    this.detailLoads = new Set();
    this.nextDetailScan = 0; this.age = 0;

    this.cells = new Map();
    this.paths = C.LANE_X.map((lx, i) => new LanePath(lx, C.RING_R[i]));
    const nRing = this.paths.length;
    this.paths.push(...bridgeRoutes());
    this.vehicles = [];
    const byVar = {};
    for (let lane = 0; lane < this.paths.length; lane++) {
      const p = this.paths[lane], br = lane >= nRing, n = br ? Math.round(p.len / 105 * Math.min(1, perLane / 48)) : perLane + (perLane ? lane * 8 : 0);
      // Real traffic comes in bunches behind slow vehicles and signals with empty road between:
      // most cars join a random platoon, the rest are spread out.
      const platoons = Array.from({ length: Math.max(1, Math.round(n / 7)) }, () => [R() * p.len, 18 + R() * 70]);
      const spawnS = () => {
        if (R() < 0.3) return R() * p.len;
        const [c, w] = platoons[(R() * platoons.length) | 0];
        return p.wrap(c + (R() + R() + R() - 1.5) * w);
      };
      for (let i = 0; i < n; i++) {
        const type = pickType(br ? 2 : lane), d = DES[type], variant = variantFor(type, R()), vd = A.veh[variant];
        const v = {
          type, variant, lane, s: spawnS(), speed: 0, des: d[0] + R() * (d[1] - d[0]),
          x: 0, z: 0, y: 0, pitch: 0, yaw: 0, lat: 0, latOff: br ? (type === 'bike' || type === 'auto' ? 0.6 + R() * 0.8 : (R() - 0.5) * 0.4) : lane === 1 && (type === 'auto' || type === 'bike') ? 0.4 + R() * 1.6 : (type === 'bike' ? (R() - 0.5) * 1.6 : (R() - 0.5) * 0.3),
          braking: false, active: true, cool: R() * 5, gap: 99, dims: { L: vd.L, W: vd.W, H: vd.H }, respawn: 0,
          id: this.vehicles.length, rank: R(), wait: 0, indic: R() < 0.62, sig: 0, stuck: 0, ghost: 0, filt: 0, filtT: 0,
        };
        v.speed = v.des * 0.8;
        v.seats = occupants(variant, type, vd, this.vehicles.length);
        // the bike's rider (drawn as part of the bike model): the same person in every view and when they get off
        if (type === 'bike') v.rider = bikeRider(variant);
        v.lift = vd.lift;
        (byVar[variant] ||= []).push(v);
        this.vehicles.push(v);
      }
    }
    // Platoons can drop two vehicles on the same spot: push each one back to a real following gap.
    for (let lane = 0; lane < this.paths.length; lane++) {
      const p = this.paths[lane], list = this.vehicles.filter((v) => v.lane === lane).sort((a, b) => a.s - b.s);
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1], b = list[i], gap = (a.dims.L + b.dims.L) / 2 + 2.5 + R() * 6;
        if (b.s - a.s < gap) b.s = a.s + gap;
      }
      for (const v of list) v.s = v.s > p.len && p.wrap(p.len + 1) === p.len ? R() * p.len : p.wrap(v.s);   // open bridge routes clamp: don't stack cars at the end
    }
    for (const v of this.parking) {
      v.seats = []; v.active = true; v.lift = A.veh[v.variant].lift;
      (byVar[v.variant] ||= []).push(v);
    }
    this.groups = [];
    // lights4: lamp lenses look like lenses by day and glow from their own surface (per-instance emissive)
    this.headMat = lampLensMat(false, true);
    this.tailMat = lampLensMat(true, true);
    this.auxMat = auxLampMat(true);
    this.glow = lampGlowMat();
    const farGroups = new Map();
    for (const [variant, list] of Object.entries(byVar)) {
      const vd = A.veh[variant];
      const near = this.batch(scene, vd, list.length, true);
      list.forEach((v) => {
        v.renderNear = near;
        v.pcol = vd.paint ? vd.paint.clone() : v.type === 'bike' ? paintColor(SCOOTER_PAINTS, SCOOTER_SUM) : paintColor();
        v.wr = vd.parts.find((q) => q.r)?.r || 0.32;
        v.wrot = 0;
        const distant = !v.parked && A.veh[DISTANT[v.type]];
        if (!distant) return;
        if (!farGroups.has(distant)) farGroups.set(distant, []);
        farGroups.get(distant).push(v);
        v.farScale = [v.dims.W / distant.W, v.dims.H / distant.H, v.dims.L / distant.L];
        v.farLift = distant.lift * v.farScale[1];
      });
    }
    for (const [vd, list] of farGroups) {
      const far = this.batch(scene, vd, list.length, false);
      for (const v of list) v.renderFar = far;
    }
    const seatCounts = A.people.flatMap(() => [0, 0]);
    for (const v of this.vehicles) for (const seat of v.seats) {
      seat.batch = seat.who * 2 + Number(seat.driver);
      seatCounts[seat.batch]++;
    }
    this.occupantGroups = seatCounts.map((n, id) => n ? {
      n: 0,
      meshes: seatedPerson(Math.floor(id / 2), id % 2 ? 'drive' : 'sitC').map((person) => {
        const mesh = new THREE.InstancedMesh(person.geometry, person.material, n);
        mesh.frustumCulled = false; mesh.count = 0;
        mesh.userData.noReflect = true;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(mesh);
        return mesh;
      }),
    } : null);
    // headlight beams on the road
    // lights4: low-beam pools that brighten the road under them (multiply), faded per car with distance
    this.beamMat = beamMaterial();
    this.beams = new THREE.InstancedMesh(beamGeometry(), this.beamMat, this.vehicles.length);
    this.beams.setColorAt(0, new THREE.Color(0));
    const contactGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const contactMat = contactMaterial();
    this.contacts = new THREE.InstancedMesh(contactGeo, contactMat, this.vehicles.length + this.parking.length);
    const trailGeo = new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2).translate(0,0,-.5);
    const trailMat = new THREE.MeshBasicMaterial({ map:streakTexture(),color:0xf73722,
      blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,opacity:0 });
    this.trails = new THREE.InstancedMesh(trailGeo,trailMat,this.vehicles.length);
    this.trails.frustumCulled = false; this.trails.renderOrder = 4; this.trails.userData.noReflect = true; scene.add(this.trails);
    this.contacts.frustumCulled = false; this.contacts.count = 0; this.contacts.userData.noReflect = true;
    this.contacts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.contacts);
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.beams.frustumCulled = false; this.beams.renderOrder = 4; this.beams.userData.noReflect = true;
    scene.add(this.beams);
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1);
    this._o = {};
    this._carTransform = new THREE.Matrix4();
    this._occupantTransform = new THREE.Matrix4();
    this._color = new THREE.Color();
    this.night = 1;
    this.dens = 1;
    this.stats = { watchdog: 0, ghost: 0, dormant: 0, zones: 0 };
    this.byLane = this.paths.map(() => []);
    if (!mapped) this.buildZones();
    // indicators, fog and reverse lamps are lenses on each model (group.aux, src/vehicles/vehicle-lamps.js)
    for (const v of this.vehicles) {
      v.active = false;
      if (!mapped) this.tryRespawn(v, null, []);
    }
  }

  batch(scene, vd, capacity, detailed) {
    const parts = [], paint = [], wheels = [];
    const add = (geo, mat) => {
      const mesh = new THREE.InstancedMesh(geo, mat, capacity);
      mesh.frustumCulled = false; mesh.count = 0;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      scene.add(mesh);
      parts.push(mesh);
      return mesh;
    };
    for (const part of vd.parts) {
      let geo = part.geo, mat = part.mat;
      const tint = mat.userData.paint && !mat.map;
      if (tint) { mat = mat.clone(); mat.color.set(0xffffff); }
      if (part.wheel && geo.attributes.wc) {
        geo = geo.clone();
        geo.setAttribute('wspin', new THREE.InstancedBufferAttribute(new Float32Array(capacity * 2), 2).setUsage(THREE.DynamicDrawUsage));
        mat = wheelMat(mat);
      }
      const mesh = add(geo, mat);
      // Shadows from the main opaque shell are enough. Window, decal and
      // animated wheel meshes must never write an unanimated shadow.
      mesh.userData.shadowAllowed = detailed && !part.wheel && !mat.transparent;
      mesh.receiveShadow = detailed && !mat.transparent && !part.wheel;
      if (tint) paint.push(mesh);
      if (geo.attributes.wspin) wheels.push(mesh);
    }
    const black = new THREE.Color(0);
    const head = vd.head && add(vd.head, vd.synthLamp ? this.glow : this.headMat);
    const tail = vd.tail && add(vd.tail, vd.synthLamp ? this.glow : this.tailMat);
    for (const lamp of [head, tail]) lamp?.setColorAt(0, black);   // lamp shaders read per-instance colour from the start
    const geometry = detailed && A.shadows.get(vd.node.name.replace(/^veh_/, ''));
    const caster = geometry ? vehicleCaster(geometry, capacity) : null;
    if (caster) scene.add(caster);
    const aux = detailed && vd.aux?.attributes.position.count ? add(vd.aux, this.auxMat) : null;
    aux?.setColorAt(0, black);
    const group = { n: 0, parts, paint, wheels, head, tail, aux, synth: vd.synthLamp, caster };
    this.groups.push(group);
    return group;
  }

  near(x, z, radius, found = []) {
    found.length = 0;
    const x0 = Math.floor((x - radius) / CELL), x1 = Math.floor((x + radius) / CELL);
    const z0 = Math.floor((z - radius) / CELL), z1 = Math.floor((z + radius) / CELL);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const cell = this.cells.get(i * CELL_STRIDE + j);
      if (cell) for (const vehicle of cell) found.push(vehicle);
    }
    return found;
  }

  reindex(v) {
    const key = keyAt(v.x, v.z);
    if (key === v.cell) return;
    this.unindex(v);
    if (!this.cells.has(key)) this.cells.set(key, new Set());
    this.cells.get(key).add(v);
    v.cell = key;
  }

  unindex(v) {
    const cell = this.cells.get(v.cell);
    if (cell) {
      cell.delete(v);
      if (!cell.size) this.cells.delete(v.cell);
    }
    v.cell = undefined;
  }

  // moving = a live driving step: only what is ahead can stop you (the car behind / beside is
  // the other driver's problem), and oncoming traffic on its own carriageway never blocks.
  roomAt(v, obstacles, margin = 0, moving = false) {
    const a = vehicleBox(v, this._a ||= {}), b = this._b ||= {};
    a.hw += margin * 0.25; a.hl += margin;
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const reach = a.hl + a.hw;
    for (const other of moving && v.ghost > 0 ? [] : this.near(v.x, v.z, 16, this._roomNearby ||= [])) {
      if (other === v || !sameLevel(v.y, v.dims.H, other)) continue;
      const dx = other.x - v.x, dz = other.z - v.z, radius = reach + (other.dims.W + other.dims.L) * 0.5;
      if (Math.abs(dx) >= radius || Math.abs(dz) >= radius) continue;
      if (moving) {
        if (dx * fx + dz * fz < 0) continue;
        if (Math.cos(other.yaw - v.yaw) < -0.3) continue;
      }
      if (boxesOverlap(a, vehicleBox(other, b))) return false;
    }
    for (const other of obstacles) {
      const radius = reach + (other.dims ? (other.dims.L + other.dims.W) * 0.5 : other.r + 0.18);
      if (Math.abs(v.x - other.x) >= radius || Math.abs(v.z - other.z) >= radius) continue;
      if (other.dims) {
        if (sameLevel(v.y, v.dims.H, other) && boxesOverlap(a, vehicleBox(other, b))) return false;
      } else if (Math.abs(other.y - v.y) < 1.9 && circleOBB(other.x, other.z, other.r + 0.18, a, b)) return false;
    }
    return true;
  }

  // Knocked off its line by the player: the car skids and spins to rest on its tyres (it no longer follows the
  // lane), the driver puts the hazards on and waits; once out of sight it is towed away (respawned elsewhere).
  wreckStep(v, dt, focus) {
    const w = v.wreck;
    w.t += dt; v.speed = 0; v.accel = 0; v.braking = true; v.hazard = true; v.sig = 0; v.plan = null;
    const sp = Math.hypot(w.vx, w.vz), decel = 7.5 * dt;
    if (sp > decel) { w.vx -= w.vx / sp * decel; w.vz -= w.vz / sp * decel; } else w.vx = w.vz = 0;
    w.w *= Math.exp(-dt * 2.4);
    if (Math.abs(w.w) < 0.02) w.w = 0;
    const nx = v.x + w.vx * dt, nz = v.z + w.vz * dt;
    if (!this.wreckHits || !this.wreckHits(nx, nz, v)) { v.x = nx; v.z = nz; } else { w.vx *= -0.2; w.vz *= -0.2; }
    v.yaw += w.w * dt;
    v.roll = THREE.MathUtils.lerp(v.roll || 0, -w.w * Math.min(sp, 8) * 0.012, 1 - Math.exp(-dt * 8));
    v.distance = (v.distance || 0) + sp * dt; v.wrot = ((v.wrot || 0) + sp * dt / v.wr) % (Math.PI * 2);
    this.reindex(v);
    const away = !focus || Math.hypot(v.x - focus.x, v.z - focus.z) > 45;
    if (w.t > 12 && sp === 0 && away && !this.inView(v)) { v.wreck = null; v.hazard = false; this.hide(v); v.respawn = 2 + R() * 3; }
  }

  place(v) {
    const p = this.paths[v.lane].sample(v.s, this._o);
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw), off = v.lat + v.latOff;
    // right vector of heading (sin,cos) is (cos,-sin) -> offset to the right
    v.x = p.x + c * off; v.z = p.z - s * off; v.pyaw = p.yaw; v.y = p.y || 0; v.pitch = p.pitch || 0;
  }

  hide(v) {
    v.active = false; v.respawn = 6; this.unindex(v);
    v.plan = null; v.sig = 0; v.stuck = 0; v.ghost = 0; v.wait = 0;
    const detail = this.details.get(v);
    if (detail) detail.group.visible = false;
  }

  // signed along-path distance (loops wrap to the short way round)
  rel(path, d) {
    if (path.open) return d;
    d = ((d % path.len) + path.len) % path.len;
    return d > path.len / 2 ? d - path.len : d;
  }

  // Precompute where lane paths meet (ring merges, diverges and crossings at the Digha chowk).
  // One zone object per unordered pair of paths, shared by both sides so both drivers agree on who goes first.
  buildZones() {
    const P = this.paths, CS = 4, H = (x, z) => Math.floor(x / CS) * 100003 + Math.floor(z / CS);
    const yAt = (p, i) => (p.y ? p.y[i] : 0);
    const idx = (p, k) => (p.open ? Math.max(0, Math.min(p.n - 1, k)) : ((k % p.n) + p.n) % p.n);
    const ringTan = (p, k) => {
      k = idx(p, k);
      for (const cz of [-C.ZEND, C.ZEND]) {
        const rx = p.x[k], rz = p.z[k] - cz, r = Math.hypot(rx, rz);
        if (r > 18 && r < 38 && Math.abs((rx * Math.sin(p.yaw[k]) + rz * Math.cos(p.yaw[k])) / r) < 0.45) return true;
      }
      return false;
    };
    const hashes = P.map((p) => {
      const m = new Map();
      for (let i = 0; i < p.n; i++) { const k = H(p.x[i], p.z[i]); let a = m.get(k); if (!a) m.set(k, a = []); a.push(i); }
      return m;
    });
    this.zones = P.map(() => []);
    for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) {
      const pi = P[i], pj = P[j];
      // Parallel marked lanes already use normal following and geometry checks.
      if ((pi.mainline && pj.mainline) || (pi.parallel && pi.parallel === pj.parallel)) continue;
      const hi = hashes[i], hj = hashes[j];
      // Only samples of i with a sample of j in a neighbouring cell can be near it. Walk whichever path covers
      // fewer cells to find them (the 20 km river lanes against a 100 m street would otherwise cost every sample).
      let candidates = null;
      if (hj.size < hi.size) {
        const found = [];
        for (const key of hj.keys()) {
          const cx = Math.floor(key / 100003 + .5), cz = key - cx * 100003;
          for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
            const arr = hi.get((cx + dx) * 100003 + cz + dz); if (arr) for (const k of arr) found.push(k);
          }
        }
        if (!found.length) continue;
        candidates = found;
      }
      const near = new Int32Array(pi.n).fill(-1);
      let any = false;
      for (let c = 0, count = candidates ? candidates.length : pi.n; c < count; c++) {
        const k = candidates ? candidates[c] : c;
        const x = pi.x[k], z = pi.z[k], y = yAt(pi, k), cx = Math.floor(x / CS), cz = Math.floor(z / CS);
        let best = -1, bd = ZONE_D * ZONE_D;
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
          const arr = hj.get((cx + dx) * 100003 + cz + dz); if (!arr) continue;
          for (const q of arr) {
            const d2 = (pj.x[q] - x) ** 2 + (pj.z[q] - z) ** 2;
            if (d2 < bd && Math.abs(yAt(pj, q) - y) < 2) { bd = d2; best = q; }
          }
        }
        near[k] = best; if (best >= 0) any = true;
      }
      if (!any) continue;
      // group marked samples into runs (loops may wrap through index 0)
      let start = 0;
      if (!pi.open) { start = near.findIndex((q) => q < 0); if (start < 0) continue; }
      const runs = []; let run = null, hole = 0;
      for (let c = 0; c < pi.n; c++) {
        const k = (start + c) % pi.n;
        if (near[k] >= 0) { if (!run) run = { a: k, b: k, c0: c, c1: c }; run.b = k; run.c1 = c; hole = 0; }
        else if (run && ++hole > 3) { runs.push(run); run = null; }
      }
      if (run) runs.push(run);
      for (const r of runs) {
        const qa = near[r.a], qb = near[r.b];
        const dyaw = angleDelta(pi.yaw[r.a], pj.yaw[qa]);
        if (Math.abs(dyaw) > 2.2) continue;   // opposite directions: separate carriageways
        let lenJ = (qb - qa) * pj.spacing; if (!pj.open && lenJ < 0) lenJ += pj.len;
        const ringI = ringTan(pi, r.a - 16), ringJ = ringTan(pj, qa - 16);
        const z = {
          i, j, merge: Math.abs(dyaw) < 0.7,
          sI: r.a * pi.spacing, lenI: (r.c1 - r.c0 + 1) * pi.spacing,
          sJ: qa * pj.spacing, lenJ: Math.max(1, lenJ),
          penI: !ringI && ringJ ? ENTRY_YIELD : 0, penJ: !ringJ && ringI ? ENTRY_YIELD : 0,
          x: pi.x[r.a], z: pi.z[r.a],
        };
        this.zones[i].push(z); this.zones[j].push(z);
        this.stats.zones++;
      }
    }
  }

  inView(v) {
    const cam = this.cam, f = this._frustum;
    if (!cam || !f) return false;
    const dx = v.x - cam.position.x, dz = v.z - cam.position.z, d2 = dx * dx + dz * dz;
    if (d2 < 900) return true;
    if (d2 > 640000) return false;
    const sp = this._vs ||= new THREE.Sphere();
    sp.center.set(v.x, v.y + 1, v.z); sp.radius = v.dims.L + 4;
    return f.intersectsSphere(sp);
  }

  // Who am I following? Same lane by path order, neighbours on straights by geometry, junction
  // conflicts by projecting the other driver onto my path, plus pedestrians / player / parked cars.
  findLead(a, obstacles) {
    const path = this.paths[a.lane], list = this.byLane[a.lane];
    const hw = a.dims.W / 2, offA = a.lat + a.latOff;
    let gap = 60, lead = null, leadV = 0, kind = null;
    for (let k = 1; k < list.length; k++) {
      let j = a.idx + k;
      if (j >= list.length) { if (path.open) break; j -= list.length; }
      const b = list[j]; if (b === a) break;
      let ds = b.s - a.s; if (ds < 0) ds += path.len;
      if (ds - 12 > gap) break;
      if (Math.abs(offA - b.lat - b.latOff) >= hw + b.dims.W / 2 + 0.3) continue;   // a bike filtering past
      gap = ds - (a.dims.L + b.dims.L) / 2; lead = b; leadV = b.speed; kind = 'lane';
      break;
    }
    a.laneLead = lead; a.laneGap = gap;
    const fx = Math.sin(a.yaw), fz = Math.cos(a.yaw);
    if (!(a.ghost > 0) && path.straight(a.s)) for (const b of this.near(a.x, a.z, 40, this._leadNearby ||= [])) {
      if (b === a || b.lane === a.lane || !sameLevel(a.y, a.dims.H, b)) continue;
      const hd = Math.cos(b.yaw - a.yaw); if (hd < 0.5) continue;   // oncoming / crossing: not a lead
      const dx = b.x - a.x, dz = b.z - a.z; if (dx * dx + dz * dz > 1600) continue;
      const d = dx * fx + dz * fz; if (d <= 0) continue;
      if (Math.abs(dx * fz - dz * fx) < hw + b.dims.W / 2 + 0.35) {
        const g = d - (a.dims.L + b.dims.L) / 2;
        if (g < gap) { gap = g; lead = b; leadV = b.speed * hd; kind = 'side'; }
      }
    }
    for (const o of obstacles) {
      if (o.dims ? !sameLevel(a.y, a.dims.H, o) : Math.abs(o.y - a.y) > 1.9) continue;
      const dx = o.x - a.x, dz = o.z - a.z; if (dx * dx + dz * dz > 3600) continue;
      const d = dx * fx + dz * fz; if (d <= 0) continue;
      const l = dx * fz - dz * fx;
      const ow = o.dims ? o.dims.W / 2 : o.r, ol = o.dims ? o.dims.L / 2 : o.r;
      if (Math.abs(l) < hw + ow + 0.4) {
        let g = d - a.dims.L / 2 - ol;
        // On a bend the straight-ahead test sweeps across the kerb and the median, so a car parked
        // beside the road would hold up the lane forever. Measure along and across the lane instead.
        if (!path.straight(a.s)) {
          const so = path.nearest(o.x, o.z, a.s, 30), q = path.sample(so, this._obsAt ||= {});
          const ox = o.x - q.x, oz = o.z - q.z, across = ox * Math.cos(q.yaw) - oz * Math.sin(q.yaw);
          const ahead = this.rel(path, so - a.s);
          if (ahead <= 0 || Math.abs(across) - Math.abs(offA) >= hw + ow + 0.4) continue;
          g = ahead - a.dims.L / 2 - ol;
        }
        if (g < gap) { gap = g; lead = o; leadV = o.dims && o.yaw !== undefined ? Math.max(0, (o.speed || 0) * Math.cos(o.yaw - a.yaw)) : 0; kind = 'obs'; }
      }
    }
    if (!(a.ghost > 0)) for (const z of this.zones[a.lane]) {
      const me = z.i === a.lane;
      const ea = this.rel(path, (me ? z.sI : z.sJ) - a.s), lenA = me ? z.lenI : z.lenJ;
      if (ea > LOOK || ea < -lenA - a.dims.L / 2) continue;
      const oj = me ? z.j : z.i, pj = this.paths[oj], sB = me ? z.sJ : z.sI, lenB = me ? z.lenJ : z.lenI;
      // priority key: distance to the zone, + a give-way penalty when entering the ring,
      // - assertiveness that builds while waiting (Indian-style nosing in, so an entry never starves)
      const keyA = ea + (ea > 0 ? (me ? z.penI : z.penJ) : 0) - Math.min(12, a.wait * 2.5), penB = me ? z.penJ : z.penI;
      for (const b of this.byLane[oj]) {
        const eb = this.rel(pj, sB - b.s);
        if (eb > LOOK || eb < -lenB - b.dims.L / 2) continue;
        if (!sameLevel(a.y, a.dims.H, b)) continue;
        if (ea < 0 && eb > 0) continue;   // I'm already in the zone: never back off for someone outside it
        const keyB = eb + (eb > 0 ? penB : 0) - Math.min(12, b.wait * 2.5);
        if (!(eb < 0 && ea > 0) && (keyB > keyA || (keyB === keyA && b.id > a.id))) continue;   // I go first
        let g, lv;
        if (z.merge && eb <= ea) { g = ea - eb - (a.dims.L + b.dims.L) / 2; lv = b.speed; }   // zip in behind
        else if (z.merge) { g = ea - a.dims.L / 2 - 1; lv = 0; }                               // give way at the entry
        else { if (ea < 0) continue; g = ea - a.dims.L / 2 - b.dims.W / 2 - 0.8; lv = 0; }     // wait for the crossing to clear
        if (g < gap) { gap = g; lead = b; leadV = lv; kind = 'zone'; }
      }
      // don't block the box: wait before a crossing until there is room on the far side of it
      const ll = a.laneLead;
      if (!z.merge && ea > 0 && ea < 25 && ll && ll.speed < 1.5) {
        let ds = ll.s - a.s; if (!path.open && ds < 0) ds += path.len;
        if (ds - ll.dims.L / 2 < ea + lenA + a.dims.L + 1) {
          const g = ea - a.dims.L / 2 - 1;
          if (g < gap) { gap = g; lead = ll; leadV = 0; kind = 'lane'; }
        }
      }
    }
    a.gap = gap; a.lead = lead; a.leadV = leadV; a.leadKind = kind;
  }

  // Kinematic bicycle on the lane: e = offset right of the lane line, heading = yaw. The car steers (pure
  // pursuit) toward a point Ld ahead at its wanted offset (v.latOff); the front wheel angle is limited by lock,
  // by lateral grip at speed and by how fast a driver winds the wheel. Offset and heading change only with the
  // distance rolled (ds), so a stopped car cannot slide sideways and a lane change is an S-shaped arc.
  steerAlongPath(v, dt, ds, prevOff, prevYaw, prevPathYaw) {
    const wb = Math.max(1.1, v.dims.L * 0.6), sp = Math.max(0.5, v.speed);
    // path curvature feed-forward (smoothed: polyline vertices make the raw value spiky)
    if (ds > 1e-4) v.kp = THREE.MathUtils.lerp(v.kp || 0, THREE.MathUtils.clamp(angleDelta(v.pyaw, prevPathYaw) / ds, -0.25, 0.25), 1 - Math.exp(-dt * 6));
    let yaw = prevYaw, e = prevOff;
    const want = v.latOff, psi = angleDelta(yaw, v.pyaw);
    const Ld = THREE.MathUtils.clamp(3.2 + v.speed * 1.15, 4.5, 30);
    // angle to the aim point, relative to the car's heading (offset to the right = positive heading error)
    // (the heading term is weighted a little over 1 so the car settles onto the new line without weaving past it)
    const alpha = Math.atan2(want - e, Ld) - 1.3 * psi;
    const kappa = (v.kp || 0) + 2 * Math.sin(alpha) / Ld;
    const lock = v.type === 'bike' ? 0.7 : v.type === 'bus' || v.type === 'truck' ? 0.6 : 0.62;
    const grip = Math.atan(wb * 4.2 / (sp * sp));   // ~0.43 g lateral at most
    const dMax = Math.min(lock, grip);
    const want_d = THREE.MathUtils.clamp(Math.atan(kappa * wb), -dMax, dMax);
    const rate = 1.6 * dt;   // rad/s at the road wheels: a calm wind of the steering wheel
    const d = THREE.MathUtils.clamp((v.steer || 0) + THREE.MathUtils.clamp(want_d - (v.steer || 0), -rate, rate), -dMax, dMax);
    v.steer = d;
    if (ds > 0) {
      const k = Math.tan(d) / wb, mid = yaw + k * ds * 0.5;
      yaw += k * ds;
      e += Math.sin(angleDelta(mid, v.pyaw)) * ds;
    }
    // never wander more than a lane off its line, never point across the road
    e = THREE.MathUtils.clamp(e, want - 4.5, want + 4.5);
    const rel = THREE.MathUtils.clamp(angleDelta(yaw, v.pyaw), -0.75, 0.75);
    v.yaw = v.pyaw + rel;
    v.lat = e - v.latOff;
    const yawNow = v.yaw;
    this.place(v);   // the lane line plus the integrated offset
    v.yaw = yawNow;
  }

  changeLane(v, nl, ds) {
    const path = this.paths[v.lane], np = this.paths[nl];
    const aheadX = v.x + Math.sin(v.pyaw) * ds, aheadZ = v.z + Math.cos(v.pyaw) * ds;
    const anchor = np.nearest(aheadX, aheadZ, v.s * np.len / path.len);
    const at = np.sample(anchor, this._laneSample ||= {});
    const remainder = (aheadX - at.x) * Math.sin(at.yaw) + (aheadZ - at.z) * Math.cos(at.yaw);
    const ns = np.wrap(anchor + remainder);
    const q = np.sample(ns, {});
    // keep visual continuity: start offset where we are, ease to 0
    const c = Math.cos(q.yaw), s = Math.sin(q.yaw);
    v.lat = (aheadX - q.x) * c - (aheadZ - q.z) * s - v.latOff;
    v.change = 0;
    v.lane = nl; v.s = ns;
  }

  // env-life: the share of each kind that is out at this hour: late at night mostly bikes and the trucks let in
  // after 22:00, few cars and hardly any buses or autos
  densFor(v) {
    const m = this.env?.nightMix || 0; if (!m) return this.dens;
    const k = v.type === 'bike' ? 1 + 1.4 * m : v.type === 'truck' ? 1 + 1.2 * m : v.type === 'bus' || v.type === 'auto' ? 1 - 0.75 * m : 1 - 0.35 * m;
    return this.dens * k;
  }
  // Obstacles expose vehicle dimensions or a pedestrian collision radius.
  update(dt, obstacles, focus) {
    this.age += dt;
    const V = this.vehicles, n = V.length;
    const bubble = focus && this.bubble;
    if (bubble) this.followBubble(bubble, focus, obstacles);
    if (focus) this.local?.update(focus, obstacles);
    // Time of day: sunset is rush hour on Marine Drive, afternoons are steady, late night thins right out.
    // env-life: when the living city drives traffic (this.env), density follows ENV.trafficLevel (rush hours x weather)
    const E = this.env, nt = this.night;
    const dens = E ? E.dens : nt <= 0.24 ? 0.84 + 0.16 * nt / 0.24 : 1 - 0.55 * Math.min(1, (nt - 0.24) / 0.7);
    const eSpeed = E ? E.speed : 1, eHead = E ? E.head : 1, eDecel = E ? E.decel : 3.75;
    // rush-hour platoons: respawns come in pulses per lane, so cars travel in bunches with gaps between
    const pulse = E && E.platoon > 0.05 ? E.platoon : 0;
    this.dens += (dens - this.dens) * Math.min(1, dt * 0.4);
    const L = this.byLane;
    for (const l of L) l.length = 0;
    for (const v of V) if (v.active) L[v.lane].push(v);
    for (const l of L) { l.sort((a, b) => a.s - b.s); for (let i = 0; i < l.length; i++) l[i].idx = i; }
    // sim14: distance-tiered simulation. A car out of view and past SIM_MID m from the player is driven every
    // 2nd frame, past SIM_FAR m every 4th, with the time it skipped; nothing it does there can be seen, and it
    // is back on every frame as soon as it is in view or close (so in-view motion stays exactly as smooth).
    const frameDt = dt, tick = this.simTick = (this.simTick || 0) + 1;
    for (let i = 0; i < n; i++) {
      const v = V[i];
      if (!v.active) { v.wasSet = false; continue; }
      v.simDt = frameDt;
      if (focus && !v.jacked) {
        const dx = v.x - focus.x, dz = v.z - focus.z, d2 = dx * dx + dz * dz;
        const every = d2 < SIM_MID * SIM_MID ? 1 : d2 < SIM_FAR * SIM_FAR && !(this.chunks?.lodAt(v.x, v.z) > 1) ? 2 : 4;   // chunks: world.chunks (streaming LOD tiers)
        if (every > 1 && !this.inView(v)) {
          v.simLag = (v.simLag || 0) + frameDt;
          if ((tick + i) % every !== 0 && v.simLag < every / 60 + 0.05) {
            v.simDt = 0; this.stats.simSkipped = (this.stats.simSkipped || 0) + 1;
            v.wasX = v.x; v.wasY = v.y; v.wasZ = v.z; v.wasYaw = v.yaw; v.wasPitch = v.pitch || 0; v.wasRoll = v.roll || 0; v.wasRot = v.wrot || 0; v.wasSet = true;
            continue;
          }
          v.simDt = Math.min(v.simLag, 0.1);
        }
        v.simLag = 0;
      }
      this.stats.simRun = (this.stats.simRun || 0) + 1;
      this.findLead(v, obstacles);
      v.wasX = v.x; v.wasY = v.y; v.wasZ = v.z; v.wasYaw = v.yaw; v.wasPitch = v.pitch || 0; v.wasRoll = v.roll || 0; v.wasRot = v.wrot || 0; v.wasSet = true;
    }
    for (let i = 0; i < n; i++) {
      const v = V[i];
      if (v.active && v.simDt === 0) continue;   // sim14: skipped this frame (see above)
      const dt = v.active && v.simDt ? v.simDt : frameDt;
      if (!v.active) {
        if (v.rank > this.densFor(v)) continue;   // parked for the night
        if (pulse && Math.sin(this.age * 0.16 + v.lane * 2.1) < -0.25 * pulse) continue;   // between platoons
        v.respawn -= dt;
        if (v.respawn <= 0) this.tryRespawn(v, focus, obstacles);
        continue;
      }
      if (v.wreck) { this.wreckStep(v, dt, focus); continue; }
      const fromFocus = focus ? Math.hypot(v.x - focus.x, v.z - focus.z) : 1e9, far = fromFocus > 60;
      // left the busy stretch around the player: come back in at its other end
      if (bubble && v.lane < bubble.lanes && fromFocus > bubble.reach && !this.inView(v)) { this.hide(v); v.respawn = R() * .5; continue; }
      if (v.rank > this.densFor(v) + 0.02 && R() < dt && far && !this.inView(v)) { this.hide(v); this.stats.dormant++; continue; }
      const oldS = v.s, oldLane = v.lane, oldLat = v.lat, oldOff = v.latOff;
      const oldX = v.x, oldZ = v.z, oldYaw = v.yaw, oldPitch = v.pitch, oldSpeed = v.speed, oldSteer = v.steer || 0;
      const path = this.paths[v.lane];
      const onRing = !path.straight(v.s);
      v.ghost = Math.max(0, v.ghost - dt);
      // every driver is different: personality, surging speed, drifting inside the lane
      if (v.pers === undefined) { v.pers = v.type === 'bus' || v.type === 'truck' ? 0.7 + R() * 0.3 : 0.82 + R() * 0.32; v.ph = R() * 50; v.latBase = v.latOff; v.wAmp = v.type === 'bike' ? 0.20 + R() * 0.26 : v.type === 'auto' ? 0.12 + R() * 0.17 : 0.025 + R() * 0.075; }
      v.ph += dt * Math.min(1, v.speed / 2.8);
      // bikes slip between / beside slow cars instead of queueing behind them
      if (v.type === 'bike' && !onRing && v.lead && (v.leadKind === 'lane' || (v.leadKind === 'obs' && v.lead.dims)) && v.lead.type !== 'bike' && v.gap < 9 && v.leadV < 5 && !(v.stopT > 0)) {
        if (!(v.filtT > 0)) v.filtSide = path.localSpeed ? .95 : path.open ? 1.6 : v.lane === 0 ? 1.8 : (R() < 0.6 ? 2.4 : -1.8);
        v.filtT = 3;
      }
      v.filtT -= onRing ? dt * 4 : dt;
      const ft = v.filtT > 0 ? v.filtSide - v.latBase : 0;
      v.filt += THREE.MathUtils.clamp(ft - v.filt, -dt * 1.1, dt * 1.1);
      v.latOff = v.latBase + Math.sin(v.ph * (0.13 + v.pers * 0.1)) * v.wAmp + Math.sin(v.ph * 0.031) * v.wAmp * 0.28 + (v.pull || 0) + v.filt;
      let target = v.des * v.pers * (1 + 0.037 * Math.sin(v.ph * 0.21)) * (onRing ? 0.49 : 1) * eSpeed;
      if (path.localSpeed) target = Math.min(target, path.localSpeed * (0.72 + v.rank * .36) * eSpeed);
      // late at night a few bikes tear down the empty drive
      if (E && E.nightBikes > 0.05 && v.type === 'bike' && v.rank < 0.35) target *= 1 + 0.5 * E.nightBikes;
      // dense fog: some drivers crawl with their hazards on
      v.hazard = !!E && E.hazard > 0.05 && v.rank < 0.15 * E.hazard && !v.parked;
      // autos stop at the roadside for passengers
      if (v.type === 'auto' && !onRing && v.lane === 1 && !path.open && !(v.stopT > 0) && !v.plan && R() < dt * 0.012) { v.stopT = 6 + R() * 10; v.sig = 1; }
      // monsoon: some bikers pull over under a flyover / bridge deck and wait for the rain to ease
      if (E && v.type === 'bike' && !onRing && v.lane % 2 === 1 && (path.mainline || !path.open) && !v.plan) {
        if (E.rainPark > 0.05 && !(v.stopT > 0) && v.rank < 0.45 * E.rainPark && R() < dt * 1.5 && E.overhead?.(v.x, v.z, v.y)) { v.stopT = 40 + R() * 90; v.sig = 1; v.rainStop = true; }
        else if (v.rainStop && E.rainPark < 0.05) { v.rainStop = false; v.stopT = Math.min(v.stopT || 0, 1 + R() * 6); }
      }
      if (v.stopT > 0) {
        v.pull = Math.min(2.1, (v.pull || 0) + dt * Math.min(1, v.speed * 0.22));
        target = v.pull > 2 || v.speed < 0.14 ? 0 : Math.min(target, 4.2);
        if (target === 0) { v.stopT -= dt; if (v.stopT <= 0) v.sig = v.indic ? -1 : 0; }
      } else if (v.pull) { v.pull = Math.max(0, v.pull - dt * Math.min(0.76, v.speed * 0.14)); if (v.pull < 0.1 && v.sig === -1 && !v.plan) v.sig = 0; }
      const leadV = v.leadV || 0;
      // behind something standing still that is not part of the queue (a parked or stopped car) a driver leaves
      // room to steer out round it
      const room = v.leadKind === 'obs' && leadV < 0.5 && v.lead?.dims ? 3 : 0;
      const cushion = 2.6 + room + Math.max(0, v.speed - leadV) * 0.58 + v.speed * 0.42 * eHead;
      const safe = Math.sqrt(Math.max(0, leadV * leadV + 2 * eDecel * (v.gap - cushion)));
      // pulling out round the stopped car it was stuck behind: creep on while the nose swings clear of it
      // (the footprint check below still stops it short of touching), instead of waiting for it to move
      const round = v.pullOut && v.lead && v.lead === v.pullFrom;
      target = Math.min(target, round ? (v.gap > 0.9 ? 2.4 : 0) : safe);
      // still well off the new lane's line (pulling out round something): roll out slowly, the wheel on lock
      if (v.pullOut && Math.abs(v.lat) < 0.6) v.pullOut = false;
      if (v.pullOut) target = Math.min(target, 2.4 + 5 * (1 - Math.min(1, Math.abs(v.lat) / 3)));
      if (v.jacked) target = 0;   // being dragged out of it
      const wantedAccel = THREE.MathUtils.clamp((target - v.speed) * 1.25, -6.3, TYPES[v.type].accel * 0.52);
      const jerk = v.gap < Math.max(5, v.speed * 0.49) ? 20 : 5.5;
      const a0 = v.accel || 0;
      v.accel = a0 + THREE.MathUtils.clamp(wantedAccel - a0, -jerk * dt, jerk * dt);
      const nextSpeed = Math.max(0, v.speed + v.accel * dt);
      const ds = (v.speed + nextSpeed) * dt * 0.5;
      v.speed = nextSpeed;
      v.braking = v.accel < -0.72 || v.gap < 4.6;
      if (path.open && v.s + ds >= path.len - 1) { this.hide(v); continue; }
      v.s = path.wrap(v.s + ds);
      // lane changes on straights: overtaking, getting round something stopped, drifting back left
      v.cool -= dt;
      if (v.plan) {   // indicate first, then go when the gap is there
        v.plan.t -= dt;
        if (v.plan.t <= 0) {
          if (Math.abs(v.lat) < 0.5 && (!onRing || v.plan.sq) && this.laneClear(v, v.plan.nl, obstacles, v.plan.sq)) { this.changeLane(v, v.plan.nl, ds); v.pullOut = v.plan.sq; v.pullFrom = v.plan.sq ? v.lead : null; v.plan = null; }
          else if (v.plan.t < -2.5) { v.plan = null; v.sig = 0; }
        }
      } else if (v.cool < 0 && Math.abs(v.lat) < 0.32 && (!path.open || path.mainline) && !(v.stopT > 0)) {
        // Stuck behind something that isn't moving (a parked car, an auto loading up, the player's car): edge out,
        // even on the chowk approach as long as the road is still straight there.
        const blocked = v.lead && v.leadKind !== 'zone' && leadV < 0.5 && v.gap < 14 && v.speed < 3 && path.straight(v.s, 40);
        const impulse = !onRing && v.pers > 1.07 && R() < dt * 0.026;   // aggressive drivers switch lanes just because
        const slowLead = !onRing && v.gap < 25 && v.lead && leadV < v.des * v.pers - 2;
        const keepLeft = !onRing && (path.mainline ? v.lane % 2 === 0 : v.lane === 0) && v.gap > 35 && R() < dt * (v.type === 'truck' || v.type === 'bus' ? 0.3 : 0.02);
        if ((v.speed > 3 || blocked) && (impulse || blocked || slowLead || keepLeft)) {
          v.cool = 3 + R() * 3;
          const dirs = keepLeft && !blocked && !slowLead ? [1] : R() < 0.5 ? [-1, 1] : [1, -1];
          for (const d of dirs) {
            const nl = v.lane + d;
            if (path.mainline ? nl !== path.adjacent : nl < 0 || nl >= C.LANE_X.length) continue;
            if (v.type === 'auto' && (path.mainline ? nl % 2 === 0 : nl === 0) && !blocked) continue;   // autos keep left unless something blocks them
            if (this.laneClear(v, nl, obstacles, blocked)) {
              v.plan = { nl, t: blocked ? 1.1 + R() * 0.9 : 0.45 + R() * 0.9, sq: blocked };   // a blocked driver indicates, looks, then goes
              v.sig = v.indic || blocked ? d : 0;
              break;
            }
          }
        }
      }
      v.change = Math.min(1, (v.change ?? 1) + dt * 1.3);
      // the indicator goes off once the car is settled in its new lane (wheel straight), as a stalk self-cancels
      if (!v.plan && v.change > 0.9 && Math.abs(v.lat) < 0.35 && Math.abs(v.steer || 0) < 0.05 && Math.abs(v.sig) === 1 && !(v.stopT > 0) && !(v.pull > 0.1)) v.sig = 0;
      // Lateral motion is driven, not slid: the offset from the lane line only changes as the car rolls forward
      // along its heading, and the heading only turns as fast as the front wheels allow (kinematic bicycle).
      const prevOff = v.lane !== oldLane ? v.lat + v.latOff : oldLat + oldOff;
      const prevPathYaw = v.pyaw;
      this.place(v);
      this.steerAlongPath(v, dt, ds, prevOff, oldYaw, prevPathYaw);
      // A lane change and a junction share the same footprint check.
      if (!this.roomAt(v, obstacles, 0.12, true)) {
        v.s = oldS; v.lane = oldLane; v.lat = oldLat; v.latOff = oldOff;
        this.place(v);
        v.x = oldX; v.z = oldZ; v.pitch = oldPitch; v.yaw = oldYaw; v.steer = oldSteer;
        v.speed = 0; v.accel = -Math.min(5.5, oldSpeed / dt); v.braking = true;
        v.leadKind ||= 'room';
      } else this.reindex(v);
      // Stuck watchdog. Nothing on this road has a signal, so a long stop is a bug, not traffic:
      // out of sight it quietly respawns, in sight a junction standoff gets nudged through.
      if (v.speed < 0.4 && !(v.stopT > 0)) v.stuck += dt; else v.stuck = 0;
      if (v.stuck > STUCK_RESPAWN && far && !this.inView(v)) { this.hide(v); v.respawn = 0.5 + R(); this.stats.watchdog++; continue; }
      if (v.leadKind === 'zone' && v.speed < 1.5) v.wait += dt; else if (v.speed > 3) v.wait = 0;
      if (v.stuck > STUCK_GHOST && !(v.ghost > 0) && v.leadKind !== 'lane' && v.leadKind !== 'obs' && !(v.lead && v.lead.speed > 1)) { v.ghost = 3; v.stuck = STUCK_GHOST - 4; this.stats.ghost++; }
      const travelled = Math.hypot(v.x - oldX, v.z - oldZ);
      const turnRate = angleDelta(v.yaw, oldYaw) / Math.max(dt, 0.001);
      v.roll = THREE.MathUtils.lerp(v.roll || 0, -turnRate * v.speed * 0.0034, 1 - Math.exp(-dt * 7));
      v.distance = (v.distance || 0) + travelled;
      v.wrot = (v.wrot + travelled / v.wr) % (Math.PI * 2);
    }
  }

  laneClear(v, nl, obstacles, squeeze = false) {
    const lx = C.LANE_X[nl] * Math.sign(v.x || 1);
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const check = (b) => {
      if (b === v || Math.abs(b.y - v.y) > 2.5) return false;
      if (Math.abs(b.x - lx) > 2.2) return false;
      const d = (b.x - v.x) * fx + (b.z - v.z) * fz;
      return squeeze ? d > -5 - (b.speed || 0) * 0.8 && d < 9 : d > -14 && d < 22;   // a blocked driver takes a much smaller gap
    };
    const near = this.near(lx, v.z, 24, this._lcNear ||= []);
    for (let i = 0; i < near.length; i++) if (check(near[i])) return false;
    for (let i = 0; i < obstacles.length; i++) if (check(obstacles[i])) return false;
    return true;
  }

  // Respawn out of sight. Most join the tail of an existing bunch so the road keeps busy and empty stretches.
  tryRespawn(v, focus, obstacles) {
    const path = this.paths[v.lane], list = this.byLane?.[v.lane] || [];
    const bubble = focus && this.bubble && v.lane < this.bubble.lanes ? this.bubble : null;
    const local = path.localSpeed && this.local?.windows.get(v.lane);
    if (path.localSpeed && !local) return;
    const feedFrom = local && (local.filling ? local.lo : Math.max(local.lo, local.s - 123));
    const feedTo = local && (local.filling ? local.hi : Math.min(local.hi, local.s - 55));
    const near = local ? (local.filling ? 18 : 55) : bubble?.near ?? 320;
    for (let tries = 0; tries < 32; tries++) {
      if (local) {
        if (feedTo <= feedFrom) break;
        v.s = feedFrom + R() * (feedTo - feedFrom);
      } else if (tries === 0 && !focus) { /* keep the constructor's platoon spot */ }
      else if (list.length && R() < 0.65 && !bubble?.dress) {
        const b = list[(R() * list.length) | 0];
        v.s = path.wrap(b.s - (b.dims.L + v.dims.L) / 2 - 3 - R() * 9);
      } else if (bubble) {
        // upstream more often than not, so most new arrivals are heading for the player
        const d = bubble.near + R() * (bubble.reach - bubble.near - 60);
        v.s = path.wrap(bubble.s[v.lane] + (R() < 0.64 ? -d : d));
      } else v.s = path.open && R() < 0.5 ? R() * Math.min(path.len, 300) : R() * path.len;
      v.lat = 0; v.filt = 0; v.filtT = 0; v.pull = 0; v.stopT = 0;
      this.place(v);
      const away = focus ? Math.hypot(v.x - focus.x, v.z - focus.z) : 0;
      if (focus && away < near) continue;
      if (bubble && away > bubble.reach - 40) continue;
      v.yaw = v.pyaw;
      // never where it can be seen arriving, unless the whole stretch is being dressed at once
      if (focus && !local?.filling && !bubble?.dress && (local || bubble || tries < 28) && this.inView(v)) continue;
      if (!this.roomAt(v, obstacles, 2.5) || (local && !this.local.clearAt(v))) continue;
      v.speed = local ? Math.min(v.des, path.localSpeed) * .55 : v.des * .7; v.active = true; v.stuck = 0; v.ghost = 0; v.plan = null; v.sig = 0; v.steer = 0; v.kp = 0; v.pullOut = false;
      this.reindex(v);
      return;
    }
    v.respawn = 2;
  }

  // The mapped road is far longer than anyone can see, so its traffic keeps to a stretch around the
  // player (this.bubble = { lanes, reach, near, s: [] }). When the player arrives somewhere new (the
  // start, a respawn, fast travel) the stretch is dressed in one go; after that vehicles only ever
  // join out of sight.
  followBubble(bubble, focus, obstacles) {
    const jumped = !bubble.at || Math.hypot(focus.x - bubble.at.x, focus.z - bubble.at.z) > 250;
    (bubble.at ||= { x: 0, z: 0 }).x = focus.x; bubble.at.z = focus.z;
    for (let lane = 0; lane < bubble.lanes; lane++) {
      const path = this.paths[lane];
      bubble.s[lane] = path.nearest(focus.x, focus.z, jumped ? path.len / 2 : bubble.s[lane], jumped ? path.n : 40);
    }
    if (!jumped) return;
    bubble.dress = true; bubble.near = 45;
    for (const v of this.vehicles) {
      if (v.parked || v.lane >= bubble.lanes || v.rank > this.dens) continue;
      if (v.active) this.hide(v);
      this.tryRespawn(v, focus, obstacles);
    }
    bubble.dress = false; bubble.near = bubble.away;
  }

  selectDetails(candidates) {
    if (!this.quality.high || this.age < this.nextDetailScan) return;
    this.nextDetailScan = this.age + 0.17;
    const focalPixels = innerHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.cam.fov * .5)));
    const minPx = this.quality.ultra ? 64 : 104;
    const maxN = this.quality.ultra ? 8 : Math.max(0, 5 - (this.quality.budget || 0));
    const scored = (this._detailScored ||= []);
    scored.length = 0;
    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i], v = c.v;
      const span = Math.max(v.dims.H, .73 * v.dims.L);
      const radius = this.details.has(v) ? 1.22 : 1;
      const pixels = focalPixels * span * radius / Math.max(1, c.d);
      if (pixels > minPx) scored.push({ v, pixels });
    }
    if (scored.length > 1) scored.sort((a, b) => b.pixels - a.pixels);
    const selected = (this._detailSelected ||= new Set());
    selected.clear();
    for (let i = 0; i < scored.length && i < maxN; i++) selected.add(scored[i].v);
    for (const [v, model] of this.details) {
      if (selected.has(v)) continue;
      model.group.visible = false;
      model.group.removeFromParent();
      let list = this.detailPool.get(v.variant);
      if (!list) this.detailPool.set(v.variant, list = []);
      if (list.length < 2) list.push(model); else model.dispose();
      this.details.delete(v);
    }
    for (const v of selected) {
      if (this.details.has(v)) continue;
      const vd = A.veh[v.variant];
      if (hasHighModel(v.variant) && (!vd.hi || !vd.hiReady)) {
        if (this.detailLoads.size < 1 && !this.detailLoads.has(v.variant)) {
          this.detailLoads.add(v.variant);
          loadHi(v.variant).then(async () => {
            if (vd.hi && this.warmModel) await this.warmModel(vd.hi);
            if (vd.hi) vd.hiReady = true;
          }).catch(error => console.warn('Vehicle warm-up', error))
            .finally(() => { this.detailLoads.delete(v.variant); });
        }
        continue;
      }
      if (this.detailLoads.has(v.variant)) continue;
      let model = this.detailPool.get(v.variant)?.pop();
      if (!model) {
        model = new PlayerVehicle(this.scene, v.type, v.variant, { traffic: true });
        if (this.warmModel) {
          model.group.visible = false;
          this.warmModel(model.group).then(() => { model._warmed = true; }).catch(() => { model._warmed = true; });
        } else model._warmed = true;
      } else model._warmed = true;
      if (!model.group.parent) this.scene.add(model.group);
      model.group.visible = !!model._warmed;
      this.details.set(v, model);
    }
  }

  // alpha blends each moving vehicle between its last two ticks (see src/core/interp.js)
  writeMatrices(alpha = 1) {
    const m = this._m, q = this._q, e = this._e, p = this._p, sc = this._s;
    const col = this._color, carTransform = this._carTransform, seatTransform = this._occupantTransform;
    const night = this.lights ?? this.night, cam = this.cam, fogLamp = this.env?.fogLamp || 0;   // env-life: headlights on at dusk, in rain and fog
    const cx = cam.position.x, cz = cam.position.z;
    cam.updateMatrixWorld();
    const view = this._frustum ||= new THREE.Frustum();
    const bounds = this._visibilitySphere ||= new THREE.Sphere();
    view.setFromProjectionMatrix((this._viewMatrix ||= new THREE.Matrix4()).multiplyMatrices(cam.projectionMatrix,cam.matrixWorldInverse));
    let bi = 0, contacts = 0, tails = 0;
    const blinkPhase = this.age * BLINK_HZ;
    for (const g of this.groups) { g.n = 0; g.nearShadow = false; if (g.caster) g.caster.count = 0; }
    for (const g of this.occupantGroups) if (g) g.n = 0;
    const candidates = this._candidates ||= [];
    const candPool = this._candPool ||= [];
    candidates.length = 0;
    let poolIdx = 0;
    const consider = (v) => {
      const dx = v.x - cx, dz = v.z - cz, d2 = dx * dx + dz * dz;
      if (d2 > 160000) return;
      const d = Math.sqrt(d2);
      bounds.center.set(v.x, v.y + v.dims.H * .5, v.z);
      bounds.radius = Math.max(v.dims.L * .63, v.dims.H * .82) + .45;
      if (d <= 23 || view.intersectsSphere(bounds)) {
        let entry = candPool[poolIdx];
        if (!entry) entry = candPool[poolIdx] = { v: null, d: 0 };
        entry.v = v; entry.d = d;
        candidates.push(entry);
        poolIdx++;
      }
    };
    const nearList = this.near(cx, cz, 405, this._nearBuf ||= []);
    for (let i = 0; i < nearList.length; i++) consider(nearList[i]);
    for (let i = 0; i < this.parking.length; i++) consider(this.parking[i]);
    this.selectDetails(candidates);
    for (const detail of this.details.values()) detail.group.visible = false;
    for (let ci = 0; ci < candidates.length; ci++) {
      const { v, d } = candidates[ci];
      const simX = v.x, simY = v.y, simZ = v.z, simYaw = v.yaw, simPitch = v.pitch, simRoll = v.roll, simRot = v.wrot;
      const blend = alpha < 1 && v.wasSet && v.active && (simX - v.wasX) ** 2 + (simZ - v.wasZ) ** 2 < 25;
      if (blend) {
        v.x = v.wasX + (simX - v.wasX) * alpha; v.y = v.wasY + (simY - v.wasY) * alpha; v.z = v.wasZ + (simZ - v.wasZ) * alpha;
        v.yaw = turn(v.wasYaw, simYaw, alpha); v.pitch = v.wasPitch + ((simPitch || 0) - v.wasPitch) * alpha;
        v.roll = v.wasRoll + ((simRoll || 0) - v.wasRoll) * alpha; v.wrot = turn(v.wasRot, simRot || 0, alpha);
      }
      const detail = this.details.get(v);
      const useDetail = detail && detail._warmed;
      const cutoff = this.paths[v.lane]?.localSpeed ? (this.quality.low ? 38 : 57)
        : this.quality.ultra ? 205 : this.quality.high ? 145 : this.quality.low ? 58 : 118;
      const far = !useDetail && v.renderFar && d > cutoff + (v.wasFar ? -12 : 12);
      v.wasFar = Boolean(far);
      const group = far ? v.renderFar : v.renderNear;
      e.set((v.pitch || 0) - (v.accel || 0) * 0.0024, v.yaw,
        v.type === 'bike' && !v.parked ? -Math.sin(v.yaw - v.pyaw) * 1.15 : (v.roll || 0), 'YXZ');
      q.setFromEuler(e);
      p.set(v.x, v.y + (far ? v.farLift : v.lift), v.z);
      if (far) sc.fromArray(v.farScale); else sc.set(1, 1, 1);
      carTransform.compose(p, q, sc);
      // signal lamps: indicators blink on the signalling side (both for hazards), fog lamps in dense fog
      const sig = v.hazard ? 2 : v.sig, blinkOn = sig && !v.parked && (blinkPhase + (v.hazard ? 0 : v.id * 0.37)) % 1 < 0.5;
      const ind = blinkOn ? 4 + night : 0, fogOn = fogLamp > 0.05 && !v.parked && v.type !== 'bike' ? 0.6 + 1.6 * fogLamp : 0;
      const sigL = blinkOn && (sig === 2 || sig > 0) ? ind : 0, sigR = blinkOn && (sig === 2 || sig < 0) ? ind : 0;
      if (useDetail) { detail.group.visible = true; (v.lampSig ||= [0, 0, 0]).splice(0, 3, sigL, sigR, fogOn); detail.showTraffic(v, night); }
      else {
        const slot = group.n++;
        group.nearShadow ||= d < 52;
        if (group.caster && d < 70) group.caster.setMatrixAt(group.caster.count++, carTransform);
        for (const mesh of group.parts) mesh.setMatrixAt(slot, carTransform);
        for (const mesh of group.paint) mesh.setColorAt(slot, v.pcol);
        for (const mesh of group.wheels) mesh.geometry.attributes.wspin.setXY(slot, v.wrot || 0, v.steer || 0);
        // lamps glow from the lens surface: unlit by day, low beam + tail at dusk / night / rain / fog,
        // brake lamps over the tail lamps (lens colour comes from the emissive: head warm white, tail red)
        const tail = (group.synth ? night * 3 : night * 2.6) + (v.braking ? (group.synth ? 1.2 : 1.65) + night * 3.5 : 0);
        const head = night * 9;
        const h = v.parked ? 0 : head, t = v.parked ? 0 : tail;
        if (group.synth) {
          group.head?.setColorAt(slot, col.setRGB(h, h * 0.95, h * 0.86));
          group.tail?.setColorAt(slot, col.setRGB(t, t * 0.07, t * 0.035));
        } else {
          group.head?.setColorAt(slot, col.setScalar(h));
          group.tail?.setColorAt(slot, col.setScalar(t));
        }
        group.aux?.setColorAt(slot, col.setRGB(sigL, sigR, fogOn));
      }
      if (d < 155) {
        p.set(v.x, v.y + 0.043, v.z);
        e.set(v.pitch || 0, v.yaw, 0, 'YXZ');
        sc.set(v.dims.W * 1.7, 1, v.dims.L * 1.2);
        (this._contactQ ||= new THREE.Quaternion()).setFromEuler(e);
        this.contacts.setMatrixAt(contacts++, m.compose(p, this._contactQ, sc));
      }
      if (!far && d < (this.quality.high ? 81 : this.quality.low ? 25 : 58)) for (const seat of v.seats) {
        const people = this.occupantGroups[seat.batch], i = people.n++;
        seatTransform.makeScale(seat.scale, seat.scale, seat.scale);
        seatTransform.setPosition(seat.x, seat.y, seat.z);
        m.multiplyMatrices(carTransform, seatTransform);
        for (const mesh of people.meshes) mesh.setMatrixAt(i, m);
      }
      if (!v.parked && night>.38 && d<145 && v.speed>5) {
        p.set(v.x-Math.sin(v.yaw)*v.dims.L*.50, v.y+.052, v.z-Math.cos(v.yaw)*v.dims.L*.50);
        sc.set(v.dims.W*.91,1,Math.min(5.3,v.speed*.22)); m.compose(p,q,sc);
        this.trails.setMatrixAt(tails++,m);
      }
      if (!v.parked && night > 0.03 && d < 130) {
        p.set(v.x + Math.sin(v.yaw) * v.dims.L / 2, 0.065 + v.y, v.z + Math.cos(v.yaw) * v.dims.L / 2);
        const big = v.type === 'bus' || v.type === 'truck';
        sc.set(v.type === 'bike' ? 4.2 : big ? 8 : 7, 1, v.type === 'bike' ? 13 : big ? 24 : 21);
        (this._beamQ ||= new THREE.Quaternion()).setFromAxisAngle(this._up ||= new THREE.Vector3(0, 1, 0), v.yaw);
        this.beams.setMatrixAt(bi, m.compose(p, this._beamQ, sc));
        this.beams.setColorAt(bi++, col.setScalar(Math.min(1, (130 - d) / 40)));
      }
      if (blend) { v.x = simX; v.y = simY; v.z = simZ; v.yaw = simYaw; v.pitch = simPitch; v.roll = simRoll; v.wrot = simRot; }
    }
    const upload = (attr, count) => {
      if (!attr || !count) return;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, count * attr.itemSize);
      attr.needsUpdate = true;
    };
    for (const group of this.groups) if (group.caster) {
      group.caster.visible = group.caster.count > 0;
      upload(group.caster.instanceMatrix, group.caster.count);
    }
    for (const { parts, n, nearShadow, caster } of this.groups) for (const mesh of parts) {
      mesh.count = n;
      mesh.visible = n > 0;
      mesh.castShadow = !caster && !!mesh.userData.shadowAllowed && nearShadow;
      if (!n) continue;
      upload(mesh.instanceMatrix, n);
      upload(mesh.geometry.attributes.wspin, n);
      upload(mesh.instanceColor, n);
    }
    for (const g of this.occupantGroups) if (g) for (const mesh of g.meshes) {
      mesh.count = g.n; mesh.visible = g.n > 0;
      upload(mesh.instanceMatrix, g.n);
    }
    this.trails.count = tails; this.trails.visible = tails > 0; upload(this.trails.instanceMatrix, tails);
    this.trails.material.opacity = night * .19;
    this.contacts.count = contacts; this.contacts.visible = contacts > 0;
    upload(this.contacts.instanceMatrix, contacts);
    this.beams.count = bi;
    if (bi) { upload(this.beams.instanceMatrix, bi); upload(this.beams.instanceColor, bi); }
    this.beamMat.opacity = Math.min(1, night * 1.2);
    this.beams.visible = bi > 0;
  }
}
