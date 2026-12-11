import * as THREE from 'three';
import { selectAppearance } from '../pedestrians/cast.js';
import * as C from '../core/config.js';
import { rng } from '../core/geo.js';
import { A, wearHelmet } from '../core/assets.js';
import { AvatarPool, PUNCH_CONTACT, PUNCH_LENGTH, advanceGait } from './people.js';
import { circleOBB, sameLevel, vehicleBox, separatePedestrian } from '../core/collision.js';

// Everyone on Ganga Path is a small agent: stand a while (looking around), walk somewhere that fits
// where they are (promenade, railing, ghat steps, the sand, the water's edge, the city footpath),
// flee from speeding cars and fights, get knocked down, get up, fight back.
const R = rng(4242);
const rr = (a, b) => a + R() * (b - a);
const ang = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const RIVER = Math.PI / 2;   // yaw that faces the Ganga (+x); avatars face +z at yaw 0
// solo standing poses per zone (mocap + Quaternius UAL)
const SOLO = { rail: ['rail', 'rail', 'railC', 'fold', 'idle'], prom: ['idle', 'fold', 'idle', 'no', 'idle'], sand: ['idle', 'fold', 'crouch', 'crouch', 'idle'], water: ['idle', 'crouch', 'fold'], watch: ['fold', 'idle', 'fold'], stall: ['eat', 'eat', 'talk', 'idle'], keeper: ['talkI', 'idle', 'fold'], city: ['idle', 'fold', 'idle'] };
const SAND_X0 = C.SLOPE_R + 2, SAND_X1 = C.WATER_X - 1.2;
const GHAT_FOOT = 22 + C.GHAT_N * C.GHAT_RUN;   // last step
const SEAT = 0.46;                                // hip-to-seat height of the sitting clip
const MEN = [0, 1, 3, 5, 6], WOMEN = [2, 4], TEEN = 7;   // AVATARS order in assets.js
// The UAL male walk (and its tired walkF) is a 0.9 m/s stroll: played at a 1.2-1.6 m/s cruise its step rate
// nearly doubled and the crowd shuffled. Anyone cruising faster than 1.2x their clip's own pace takes the mocap
// walk2 (~1.4 m/s) instead; slow strollers (couples, families) keep the stroll at its natural cadence.
function pacedGait(p, tpl) {
  const base = p.gait0 ??= p.gait, own = tpl.gaits[base], clip = tpl.clips[base];
  p.gait = own && clip && tpl.gaits.walk2 && base !== 'walk2' && (p.v || 0) > own.stride * p.s / clip.duration * 1.2 ? 'walk2' : base;
}
const PERSONALITIES = [
  ['calm', .91, .72, 3.2], ['impatient', 1.13, .63, 2.1], ['curious', .98, .43, 4.2],
  ['nervous', 1.10, .87, 3.5], ['confident', 1.04, .48, 2.7], ['distracted', .89, .28, 4.5],
];
const SIM_NEAR = 55, SIM_MID = 110;   // sim14: m from the player: full rate / every 2nd frame / every 4th
const inGhatZ = (z, m = 0) => C.GHATS.some((g) => Math.abs(z - g.z) < g.len / 2 + m);

export class Crowd {
  // `layout` (optional) replaces the compressed-world placement: the real-scale map passes one from
  // src/realmap/life.js. It spawns / streams people and answers clamp() and decide() for its zones.
  constructor(scene, stallSpots, world, quality = {}, layout = null) {
    this.quality = quality;
    this.world = world;
    if (layout) {
      this.layout = layout; this.people = []; this.groups = [];
      this.buildRender(scene, quality, layout.capacity);
      layout.attach(this);
      return;
    }
    const people = [];
    const add = (zone, x, z, o = {}) => { const p = { zone, x, z, yaw: o.yaw ?? (R() < 0.5 ? 0 : Math.PI), mode: 'stand', spd: 0, v: o.v ?? rr(1.15, 1.6), timer: rr(0, 6), path: [], hp: 3, ...o }; people.push(p); return p; };
    const LIM = C.ROAD_END - 20;

    // stall crowds on the promenade
    for (const z of stallSpots) for (let k = 0, n = 2 + ((R() * 4) | 0); k < n; k++) add('stall', 16.4 + R() * 1.9, z + rr(-1.5, 1.5), { yaw: RIVER + rr(-0.8, 0.8), timer: rr(2, 20) });
    // strollers (mostly in the evening market stretch)
    for (let i = 0; i < 240; i++) add('prom', rr(14.9, 16.4), R() < 0.7 ? rr(C.MARKET[0], C.MARKET[1]) : rr(-LIM, LIM), { mode: R() < 0.7 ? 'walk' : 'stand' });
    // couples / families at the railing, looking at the river
    for (let i = 0; i < 150; i++) {
      const z = rr(-LIM, LIM);
      if (C.GHATS.some((g) => Math.abs(z - g.z) < g.len / 2)) continue;
      for (let k = 0, n = 1 + ((R() * 3) | 0); k < n; k++) { const lean = R() < 0.4; add('rail', lean ? 21.62 : 21.25 + R() * 0.25, z + k * 0.62, { yaw: lean ? RIVER : RIVER + rr(-0.35, 0.35), act: lean ? 'rail' : 'idle', timer: rr(6, 40) }); }
    }
    // ghats: people sitting / standing on the steps, some walking down to the sand
    for (const g of C.GHATS) {
      for (let i = 0; i < (g.access ? 14 : 52); i++) {
        const st = (R() * (C.GHAT_N - 3)) | 0, z = g.z + rr(-g.len / 2 + 2, g.len / 2 - 2);
        if (R() < 0.6) add('ghat', 22 + (st + 1) * C.GHAT_RUN + 0.1, z, { yaw: RIVER + rr(-0.35, 0.35), mode: 'sit', act: R() < 0.65 ? 'sitC' : 'sitI', y: 0.18 - st * C.GHAT_STEP - SEAT, timer: rr(25, 120), g });
        else add('ghat', 22 + (st + 0.5) * C.GHAT_RUN, z, { yaw: RIVER + rr(-0.5, 0.5), timer: rr(4, 40), g });
      }
      if (g.access) continue;
      // on the sand below: walkers, groups, people at the water
      for (let i = 0; i < 70; i++) add('sand', rr(SAND_X0 + 2, SAND_X1 - 6), g.z + rr(-75, 75), { g, mode: R() < 0.6 ? 'walk' : 'stand', yaw: rr(-3, 3) });
      for (let i = 0; i < 26; i++) add('water', SAND_X1 - rr(0, 1.5), g.z + rr(-60, 60), { g, yaw: RIVER + rr(-0.4, 0.4), timer: rr(5, 30) });
    }
    // stall keepers on the sand, a few customers
    for (const st of C.SAND_STALLS) {
      add('keeper', st.x + 1.26, st.z - .77, { yaw: -Math.PI / 2, act: 'serve', timer: rr(3, 12), home: { x: st.x + 1.26, z: st.z - .77 } });
      for (let k = 0, n = (R() * 3) | 0; k < n; k++) add('stall', st.x - rr(1.3, 2.4), st.z + rr(-1, 1), { yaw: Math.PI / 2 + rr(-0.4, 0.4), timer: rr(5, 25), sand: 1 });
    }
    // drift spectators in a loose ring, some cheering on the move
    for (const d of C.DRIFT) for (let i = 0; i < 22; i++) {
      const a = rr(0, Math.PI * 2), r = d.r + rr(5, 9);
      add('watch', d.x + Math.cos(a) * r, d.z + Math.sin(a) * r, { d, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)), timer: rr(3, 20) });
    }
    // joggers on the promenade, running the whole drive
    for (let i = 0; i < 16; i++) add('jog', rr(14.9, 16.2), rr(-LIM, LIM), { v: rr(3.1, 3.7), mode: 'walk' });
    // city-side footpath
    for (let i = 0; i < 90; i++) add('city', rr(-15.4, -13.2), rr(-LIM, LIM), { mode: 'walk', v: rr(1.2, 1.6) });
    for (const z of world.crossings || []) {
      for (const side of [-1,1]) add('road',side*9.85,z+rr(-.7,.7),{ mode:'crossWait',crossing:z,crossSide:side,timer:rr(.7,4.2) });
    }

    // ---- social life: friends in circles, couples, families, phone calls, sitters ----
    const man = () => MEN[(R() * MEN.length) | 0], woman = () => WOMEN[(R() * WOMEN.length) | 0];
    const nearStall = (z) => stallSpots.some((q) => Math.abs(q - z) < 3.6);
    this.groups = [];
    const group = (x, z, n, o = {}) => {
      const G = { x, z, mem: [], spk: 0, t: rr(1, 5), sit: !!o.sit }; const a0 = rr(0, 6.28);
      for (let k = 0; k < n; k++) {
        const a = a0 + k / n * 6.28 + rr(-0.25, 0.25), r = (o.sit ? 0.8 : 0.58) + rr(0, 0.15) + n * 0.04;
        const q = add('group', x + Math.cos(a) * r, z + Math.sin(a) * r, { G, mode: o.sit ? 'sit' : 'stand', timer: 1e9, act: o.sit ? 'sitG' : 'idle', tpl: R() < (o.mixed ?? 0.3) ? woman() : man(), ...o.p });
        q.look = q.yaw = Math.atan2(x - q.x, z - q.z); q.home = { x: q.x, z: q.z }; G.mem.push(q);
      }
      this.groups.push(G); return G;
    };
    const couple = (zone, x, z, o = {}) => {
      const a = add(zone, x, z, { tpl: man(), v: rr(1.0, 1.25), ...o });
      const b = add('follow', x + 0.5, z, { tpl: woman(), lead: a, side: 1, yaw: a.yaw, mode: a.mode === 'sit' ? 'sit' : 'follow', act: a.act, timer: 1e9, g: a.g });
      a.mate = b; return a;
    };
    const family = (zone, x, z, o = {}) => {
      const a = couple(zone, x, z, { v: rr(0.9, 1.1), ...o }); a.fam = 1;   // no children in the crowd
    };
    const MK = () => rr(C.MARKET[0], C.MARKET[1]);
    // Families around the vendor stretch, with clear space between the stalls and the shoulder.
    for (const z of [-908, -877, -844, -816]) {
      family('prom', 15.9, z, { mode: 'walk', yaw: z % 2 ? Math.PI : 0 });
    }
    for (const z of [-1338,-1224,-1085,-1044,-964,-873,-801,-732]) {
      if (inGhatZ(z, 2) || nearStall(z)) continue;
      add('rail',20.65,z,{ yaw:RIVER-1.12,look:RIVER-1.12,tpl:TEEN,act:'selfie',timer:rr(14,36) });
      add('rail',20.23,z+.64,{ yaw:RIVER-.95,look:RIVER-.95,tpl:TEEN,act:'idle',timer:rr(15,43) });
      add('rail',20.27,z-.65,{ yaw:RIVER-1.2,look:RIVER-1.2,tpl:4,act:'idle',timer:rr(12,40) });
    }
    for (const p of world.vendorSteam || []) {
      if (p.x > C.PROM_OUT) continue;
      add('keeper',Math.min(21.42,p.x+1.50),p.z+.27,{ yaw:-Math.PI/2,tpl:man(),act:'serve',timer:rr(23,60),home:{x:Math.min(21.42,p.x+1.50),z:p.z+.27} });
    }
    for (let i = 0; i < 80; i++) { const z = R() < 0.65 ? MK() : rr(-LIM, LIM); if (nearStall(z) || inGhatZ(z, 2)) continue; group(rr(17.4, 20.6), z, 2 + ((R() * 3) | 0)); }
    for (let i = 0; i < 80; i++) couple('prom', rr(14.9, 16.4), R() < 0.6 ? MK() : rr(-LIM, LIM), { mode: 'walk' });
    for (let i = 0; i < 34; i++) { const z = rr(-LIM, LIM); if (inGhatZ(z, 1)) continue; couple('rail', 21.3, z, { yaw: RIVER, timer: rr(10, 50) }); }
    for (let i = 0; i < 30; i++) family('prom', rr(14.9, 16.4), R() < 0.7 ? MK() : rr(-LIM, LIM), { mode: 'walk' });
    for (let i = 0; i < 45; i++) add('prom', rr(14.9, 20.5), R() < 0.6 ? MK() : rr(-LIM, LIM), { mode: 'stand', phone: 1, act: ['phone', 'pace', 'phoneI'][(R() * 3) | 0], yaw: R() < 0.5 ? 0 : Math.PI, timer: rr(15, 60) });
    for (const g of C.GHATS.filter((g) => !g.access)) {
      const SZ = () => g.z + rr(-75, 75), SX = (a = 4, b = 8) => rr(SAND_X0 + a, SAND_X1 - b);
      for (let i = 0; i < 14; i++) couple('sand', SX(), SZ(), { g, mode: 'walk' });
      for (let i = 0; i < 7; i++) family('sand', SX(), SZ(), { g, mode: 'walk' });
      for (let i = 0; i < 9; i++) couple('sandsit', SX(6, 4), SZ(), { g, mode: 'sit', act: 'sitG', yaw: RIVER + rr(-0.3, 0.3), timer: 1e9 });
      for (let i = 0; i < 8; i++) group(SX(), SZ(), 3 + ((R() * 3) | 0), { sit: true, p: { g } });
      for (let i = 0; i < 7; i++) group(SX(), SZ(), 2 + ((R() * 3) | 0), { p: { g } });
      for (let i = 0; i < 8; i++) add('sand', SX(), SZ(), { g, mode: 'stand', phone: 1, act: ['phone', 'pace', 'phoneI', 'crouch'][(R() * 4) | 0], timer: rr(15, 50) });
    }
    // people on the plastic chairs in front of the sand stalls
    for (const seat of world.marketSeats) {
      if (R() < .75) add('chair', seat.x, seat.z, { mode:'sit', act:R() < .6 ? 'sitC' : 'sitT',
        yaw:Math.PI*.45, y:seat.y-SEAT, seat, timer:1e9 });
    }

    for (const p of people) this.initPerson(p);
    // Place anchored people first. A seat belongs to its occupant, even during the first frame.
    const occupied = new Map();
    const priority = p => p.seat ? 0 : p.zone === 'keeper' ? 1 : p.mode === 'sit' ? 2 : 3;
    for (const p of [...people].sort((a,b) => priority(a) - priority(b))) {
      const x = p.x, z = p.z, y = p.y;
      const key = z => Math.floor(z / 2);
      for (let k=0; k<96; k++) {
        const dz = (.78 * Math.ceil(k/2)) * (k%2 ? 1 : -1);
        p.z = z + dz;
        if (p.zone === 'ghat' && Math.abs(p.z-p.g.z) > p.g.len/2-.6) continue;
        if (world.near(p.z).some(w => w !== p.seat?.wall && circleOBB(x,p.z,.43,w))) continue;
        let taken = false;
        for (let j=key(p.z)-1; j<=key(p.z)+1; j++) {
          if (occupied.get(j)?.some(q => Math.abs(q.y-y)<.85 && Math.hypot(x-q.x,p.z-q.z)<.72)) taken = true;
        }
        if (!taken) break;
      }
      if (p.home) p.home.z += p.z-z;
      if (p.z !== z && p.zone !== 'ghat') p.y = world.heightAt(x,p.z);
      if (!occupied.has(key(p.z))) occupied.set(key(p.z), []);
      occupied.get(key(p.z)).push(p);
    }
    this.people = people;
    this.buildRender(scene, quality, people.length);
    // env-life: where people wait out the rain (or the midday sun): under the thela canopies on the promenade
    // and on the sand, the shop awnings / building fronts of the city footpath, under the Gandhi Setu deck
    const S = this.shelters = [];
    for (const v of world.vendorSteam || []) if (v.x <= C.PROM_OUT) S.push({ x: v.x - 0.7, z: v.z, yaw: -Math.PI / 2, cap: 4, used: 0, ar: 'prom', r: 1.1 });
    for (const st of C.SAND_STALLS) S.push({ x: st.x - 1.1, z: st.z, yaw: Math.PI / 2, cap: 3, used: 0, ar: 'sand', r: 1 });
    for (let z = -C.ROAD_END + 10; z < C.ROAD_END - 10; z += 9) S.push({ x: -15.8, z, yaw: Math.PI / 2, cap: 3, used: 0, ar: 'city', r: 1.4, along: 1 });
    for (let k = -2; k <= 2; k++) S.push({ x: -14.6, z: C.SETU_Z + k * 4, yaw: Math.PI / 2, cap: 6, used: 0, ar: 'city', r: 1.6 });
  }

  // per-person defaults (template, size, gait, idle tempo); the same random draws in the same order as before
  initPerson(p, world = this.world) {
    this.clamp?.(p); p.tpl = p.tpl ?? ((R() * A.people.length) | 0); p.ph = R(); p.s = p.s || rr(0.94, 1.04); p.y = p.y ?? (this.layout ? this.layout.standY(p) : world.heightAt(p.x, p.z)); p.look = p.look ?? p.yaw; p.act = p.act || 'idle'; p.gait = WOMEN.includes(p.tpl) || R() < 0.45 ? 'walk' : R() < 0.7 ? 'walk2' : 'walkF'; p.gait0 = undefined; p.head = 0;
    // nobody idles in lockstep: two idle loops, each person at their own tempo
    p.idle = R() < 0.4 ? 'idle2' : 'idle'; p.tempo = rr(0.86, 1.14);
    this.dress(p);
  }

  buildRender(scene, quality, capacity) {
    // far people: camera-facing cards cut from the real avatars (near ones are swapped for animated avatars)
    const geo = new THREE.PlaneGeometry(1, 2); geo.translate(0, 1, 0);
    this.tpl = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iTpl', this.tpl);
    this.pose = new THREE.InstancedBufferAttribute(new Float32Array(capacity), 1); this.pose.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('iPose', this.pose);
    const mat = new THREE.MeshStandardMaterial({ map: A.peopleAtlas.tex, alphaTest: .34, alphaToCoverage: true, side: THREE.FrontSide, roughness: 0.9 });
    const NA = A.peopleAtlas.n;
    mat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>
          attribute float iTpl; attribute float iPose;`)
        .replace('#include <uv_vertex>', `#include <uv_vertex>
          float bands = ${A.peopleAtlas.rows.toFixed(1)};
          vMapUv.x = (mix(.008, .992, vMapUv.x) + iTpl + floor(iPose / bands) * ${NA.toFixed(1)}) / ${(NA * 2).toFixed(1)};
          vMapUv.y = (mix(.004, .996, vMapUv.y) + mod(iPose, bands)) / bands;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.4, 1.0);')
        .replace('#include <begin_vertex>', `
          vec3 ip = instanceMatrix[3].xyz; vec2 d = normalize(cameraPosition.xz - ip.xz);
          float ang = atan(d.x, d.y), sc = length(instanceMatrix[1].xyz);
          vec3 transformed = vec3(position.x * cos(ang), position.y, -position.x * sin(ang)) * sc;`)
        .replace('#include <project_vertex>', `
          vec4 mvPosition = viewMatrix * modelMatrix * vec4(ip + transformed, 1.0);
          gl_Position = projectionMatrix * mvPosition;`);
    };
    mat.customProgramCacheKey = () => 'crowdCard';
    this.mesh = new THREE.InstancedMesh(geo, mat, capacity); this.capacity = capacity;
    this.mesh.frustumCulled = false;
    this.mesh.count = 0; this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
    this.pool = new AvatarPool(scene, quality.ultra ? 84 : quality.high ? 58 : quality.low ? 22 : 44, { far: !!(quality.ultra || quality.high) });
    // env-life: people sent home by the hour / weather wait here (not updated, not drawn) until they are wanted back
    this.away = [];
    // low-poly umbrellas (shaft + canopy), instanced; the canopy opens and closes by scale
    const shaftG = new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5).translate(0, 0.42, 0);
    const canopyG = new THREE.ConeGeometry(0.56, 0.24, 8, 1, true).translate(0, -0.12, 0);
    const umat = new THREE.MeshStandardMaterial({ roughness: 0.62, side: THREE.DoubleSide, flatShading: true });
    const UMB = quality.low ? 96 : 240;
    this.umbShaft = new THREE.InstancedMesh(shaftG, new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.5, metalness: 0.4 }), UMB);
    this.umbCanopy = new THREE.InstancedMesh(canopyG, umat, UMB);
    for (const m of [this.umbShaft, this.umbCanopy]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; scene.add(m); }
    this.umbCanopy.setColorAt(0, new THREE.Color());
    this._o = new THREE.Object3D();
    this.events = [];
  }

  // ---------- behaviour ----------
  // where may this person stand? clamp into their zone so nobody wanders onto the carriageway
  clamp(p) {
    if (this.layout) return this.layout.clamp(p);
    if (p.mode === 'sit' || p.zone === 'road') return;
    const inGhat = C.GHATS.find((g) => Math.abs(p.z - g.z) < g.len / 2 - 0.8);
    if (p.x > 12.9 && p.x < 22) { p.x = Math.max(13.2, Math.min(inGhat ? 22 : 21.5, p.x)); return; }
    if (p.x >= 22 && p.x < C.SLOPE_R) { if (!inGhat && p.x < GHAT_FOOT) p.x = p.x < 30 ? 21.5 : C.SLOPE_R; return; }
    if (p.x >= C.SLOPE_R) {
      p.x = Math.min(C.shoreAt(p.z) - 1.2, p.x);
      // keep clear of the drift circles (except the crowd watching from the edge)
      for (const d of C.DRIFT) { const dx = p.x - d.x, dz = p.z - d.z, r = d.r + 4.5, l = Math.hypot(dx, dz); if (l < r && l > 0.01) { p.x = d.x + dx / l * r; p.z = d.z + dz / l * r; if (p.mode === 'walk') p.path.length = 0; } }
      return;
    }
    if (p.x < -12.9) p.x = Math.max(-16.0, Math.min(-13.2, p.x));
  }
  // choose the next thing to do when a stand / walk finishes
  decide(p) {
    const LIM = C.ROAD_END - 20, g = p.g, near = C.GHATS.find((q) => Math.abs(p.z - q.z) < 70);
    const go = (pts, spd) => { p.path = pts; p.mode = 'walk'; if (spd) p.v = spd; };
    const stand = (a, b, yaw) => {
      p.mode = 'stand'; p.timer = rr(a, b); if (yaw !== undefined) p.look = yaw;
      if (p.mate && R() < 0.55) { p.chat = true; p.ct = 0; }   // the couple stops to talk, face to face
      if (!p.mate && !p.phone && SOLO[p.zone]) { const l = SOLO[p.zone]; p.act = l[(R() * l.length) | 0]; if (p.act === 'rail' || p.act === 'railC') { if (this.layout) this.layout.toRail(p); else { p.look = RIVER; p.x = 21.62; } } }
    };
    p.chat = false; if (p.mate && p.mate.mode !== 'sit') p.mate.act = 'idle';
    if (p.exDriver && p.from) {
      // a carjacked driver: keeps walking off along the road away from where it happened, stopping now
      // and then to look back, shake his head and wave his arms; he never sits down or joins the strollers
      const ax = Math.sin(p.from.yaw), az = Math.cos(p.from.yaw);
      const sg = (p.x - p.from.x) * ax + (p.z - p.from.z) * az >= 0 ? 1 : -1;
      if (p.mode === 'walk' || R() < .35) { p.mode = 'stand'; p.timer = rr(2, 5); p.look = Math.atan2(p.from.x - p.x, p.from.z - p.z); p.act = ['no', 'headShake', 'idle', 'talk'][(R() * 4) | 0]; return; }
      const d = rr(8, 16);
      return go([{ x: p.x + ax * sg * d, z: p.z + az * sg * d }], rr(1.2, 1.5));
    }
    if (this.envDecide(p, go, stand)) return;
    const sitBack = () => { p.mode = 'sit'; p.timer = 1e9; };
    if (p.phone && R() < 0.75) return stand(15, 50, p.look);
    if (p.mode !== 'walk' && !p.path.length && p.act !== 'idle' && !p.phone) p.act = 'idle';
    if (this.layout && this.layout.decide(p, { go, stand, sitBack })) return;
    switch (p.zone) {
      case 'follow': p.mode = 'follow'; return;
      case 'group': {
        const h = p.home; if (Math.hypot(h.x - p.x, h.z - p.z) > 0.6) { go([{ x: h.x, z: h.z }]); return; }
        if (p.G.sit) { p.act = 'sitG'; return sitBack(); }
        return stand(1e9, 1e9, Math.atan2(p.G.x - p.x, p.G.z - p.z));
      }
      case 'road': {
        // dragged out of a vehicle: get off the carriageway to the nearest footpath (on a bridge deck
        // there is nowhere to go, so wait at the side)
        const deck = p.y - this.world.heightAt(p.x, p.z) > 1.5;
        if (deck || Math.abs(p.z) > LIM) return stand(4, 9);
        const tx = p.x > 0 ? rr(14.6, 16.2) : rr(-15.6, -13.6);
        p.after = p.x > 0 ? 'prom' : 'city';
        return go([{ x: tx, z: p.z + rr(-3, 3) }], rr(1.3, 1.6));
      }
      case 'sandsit': p.act = 'sitG'; return sitBack();
      case 'chair':
        // After an interruption the former patron joins the foot traffic.
        p.zone = 'sand'; p.g = near || C.GHATS.reduce((a,b) => Math.abs(a.z-p.z) < Math.abs(b.z-p.z) ? a : b);
        p.seat = null; return go([{ x:p.x + 3, z:p.z + rr(2,5) }]);
      case 'prom':
        if (near && R() < 0.22) { const z = near.z + rr(-near.len / 2 + 3, near.len / 2 - 3); p.g = near; p.zone = 'sand'; go([{ x: 21.6, z }, { x: GHAT_FOOT + 1, z }, { x: rr(SAND_X0 + 4, SAND_X0 + 30), z: z + rr(-20, 20) }]); return; }
        if (R() < 0.35) return stand(2, 9, R() < 0.5 ? RIVER : p.yaw);
        { const dir = R() < 0.8 ? Math.sign(Math.cos(p.yaw)) || 1 : -(Math.sign(Math.cos(p.yaw)) || 1); go([{ x: rr(14.9, 16.4), z: Math.max(-LIM, Math.min(LIM, p.z + dir * rr(15, 70))) }]); }
        return;
      case 'rail':
        if (R() < 0.75) return stand(8, 40, RIVER + rr(-0.4, 0.4));
        go([{ x: 21.3, z: p.z + rr(-8, 8) }]); return;
      case 'stall':
        if (R() < 0.8) return stand(4, 18, p.sand ? Math.PI / 2 + rr(-0.5, 0.5) : RIVER + rr(-0.8, 0.8));
        go([{ x: p.x + rr(-0.8, 0.8), z: p.z + rr(-1.5, 1.5) }]); return;
      case 'keeper':
        p.mode = 'stand';
        p.act = p.lastServed ? (R() < .55 ? 'talkI' : 'idle') : 'serve';
        p.lastServed = p.act === 'serve';
        p.timer = rr(2.5,7); p.look = -Math.PI/2 + rr(-.22,.22);
        return;
      case 'ghat':
        if (R() < 0.2) { p.zone = 'sand'; go([{ x: GHAT_FOOT + 1, z: p.z }, { x: rr(SAND_X0 + 4, SAND_X1 - 10), z: p.z + rr(-30, 30) }]); return; }
        return stand(6, 30, RIVER + rr(-0.5, 0.5));
      case 'sand': {
        const r = R();
        if (r < 0.1) { const z = g.z + rr(-g.len / 2 + 3, g.len / 2 - 3); p.zone = 'prom'; go([{ x: GHAT_FOOT + 1, z }, { x: 21.6, z }, { x: rr(14.9, 16.4), z: z + rr(-10, 10) }]); return; }
        if (r < 0.22) { go([{ x: SAND_X1 - rr(0, 1), z: p.z + rr(-15, 15) }]); p.after = 'water'; return; }
        if (r < 0.45) return stand(3, 14, rr(-3, 3));
        go([{ x: Math.max(SAND_X0 + 2, Math.min(SAND_X1 - 3, p.x + rr(-35, 35))), z: Math.max(g.z - 85, Math.min(g.z + 85, p.z + rr(-30, 30))) }]); return;
      }
      case 'water':
        if (R() < 0.8) return stand(6, 30, RIVER + rr(-0.5, 0.5));
        p.zone = 'sand'; go([{ x: SAND_X1 - rr(8, 30), z: p.z + rr(-20, 20) }]); return;
      case 'kid':
        if (R() < 0.25) return stand(1, 4, rr(-3, 3));
        go([{ x: Math.max(SAND_X0 + 4, Math.min(SAND_X1 - 3, p.x + rr(-25, 25))), z: Math.max(g.z - 70, Math.min(g.z + 70, p.z + rr(-25, 25))) }]); return;
      case 'watch': {
        const d = p.d, face = Math.atan2(d.x - p.x, d.z - p.z);
        if (R() < 0.75) return stand(3, 14, face + rr(-0.3, 0.3));
        const a = Math.atan2(p.z - d.z, p.x - d.x) + rr(-0.5, 0.5), r = d.r + rr(5, 9);
        go([{ x: d.x + Math.cos(a) * r, z: d.z + Math.sin(a) * r }]); return;
      }
      case 'jog': {
        const dir = Math.sign(Math.cos(p.yaw)) || 1, z = p.z + dir * 200;
        go([{ x: rr(14.9, 16.2), z: Math.abs(z) > LIM ? p.z - dir * 200 : z }]); return;
      }
      case 'city':
        if (R() < 0.15) return stand(2, 8);
        { const dir = Math.sign(Math.cos(p.yaw)) || 1; go([{ x: rr(-15.4, -13.2), z: Math.max(-LIM, Math.min(LIM, p.z + dir * rr(30, 120))) }]); }
        return;
    }
    stand(3, 10);
  }

  // a blow from the player (or a car). Returns true if somebody was hit.
  hit(p, fromX, fromZ, power = 1) {
    const dx = p.x - fromX, dz = p.z - fromZ, d = Math.hypot(dx, dz) || 1;
    const impulse = power >= 3 ? 3.2 : 0.65;
    p.hp -= power; p.angry = (p.angry || 0) + 1; p.act = "idle"; p.chat = false; p.body = null;
    // the blow that leaves him on his last legs rocks him back a full step
    p.heavy = power >= 3 || p.hp === 1;
    const push = p.hp <= 0 && power < 3 ? 1.5 : p.heavy && power < 3 ? 1.15 : impulse;
    p.kx = dx / d * push; p.kz = dz / d * push; p.flinch = 1;
    if (p.hp <= 0) {
      p.mode = 'down'; p.downT = 0; p.timer = rr(6, 11); p.spd = 0; p.yaw = Math.atan2(-dx, -dz);
      // thrown back off his feet by a car or a big shot, or crumpling where he stands
      p.fallClip = power >= 3 || R() < 0.55 ? 'knock' : 'fall';
    }
    else { p.mode = 'stagger'; p.timer = p.heavy ? 0.75 : 0.45; }
    this.panic(p.x, p.z, power >= 3 ? 13 : 7, p);
    return true;
  }
  leaveVehicle(occupant, position, heading, y, falls = false, from = null) {
    const {x,z} = position;
    const p = { x, z, y:this.world.heightAt(x,z,y), yaw:occupant.avatar.root.rotation.y, look:heading,
      zone:'road', tpl:occupant.who, s:occupant.scale, hp:3, path:[], mode:'stagger', timer:.42,
      v:1.65, spd:0, act:'idle', kx:-Math.sin(heading)*1.4, kz:-Math.cos(heading)*1.4,
      flinch:.78, heavy:true, exDriver:true, tempo:1, phase:0, helmet:occupant.helmet };
    if (falls) Object.assign(p,{mode:'down',timer:from ? 1.5 : .74,fallClip:'knock',downT:0,fall:0,scram:true});
    // the car he was dragged out of: he runs off along the road away from it, and now and then squares up first
    if (from) { p.from = from; p.fightBack = R() < .3; }
    this.people.push(p);
    this.pool.adopt(p,occupant.avatar);
    if (p.helmet !== undefined) (this.helmeted ||= new Set()).add(p);
    this.panic(x,z,6,p);
  }

  // A rider who got off keeps their helmet on whichever pooled avatar draws them; the avatar a rider
  // hands back to the pool goes back bare-headed.
  syncHelmets() {
    for (const p of this.helmeted) {
      const gone = !this.people.includes(p);
      if (p.hm && (gone || p.hm.userData.avatar !== p.av)) { p.hm.removeFromParent(); p.hm = null; }
      if (gone) { this.helmeted.delete(p); continue; }
      if (p.av && !p.hm) {
        p.av.root.traverse((o) => { if (o.name === 'helmet' && o.userData.avatar === p.av) p.hm = o; });
        p.hm ||= wearHelmet(p.av, p.helmet);
      }
    }
  }

  hearHorn(x, y, z, time) {
    for (const p of this.people) {
      const d = Math.hypot(x-p.x,z-p.z);
      if (d > 19 || Math.abs(p.y-y) > 2 || (p.listenAfter ?? 0) > time) continue;
      if (p.cityWalk && p.mode === 'crossWait') p.timer = Math.max(p.timer, 1.5);
      if (!['stand','walk','follow','sit','crossWait'].includes(p.mode)) continue;
      const personality = this.personality(p);
      p.listenAfter = time + personality[3];
      p.attention = {x,z,until:time+1.35+personality[2], respond:time+.12+(1-personality[2])*.43};
      if (personality[0] === 'nervous' && d < 7) p.flinch = .58;
    }
  }

  personality(p) {
    return p.personality ||= PERSONALITIES[Math.abs(Math.round(p.z * 73 + p.x * 43)) % PERSONALITIES.length];
  }
  panic(x, z, r, except) {
    for (const q of this.people) {
      if (q === except || q.mode === 'down' || q.mode === 'fight' || q.mode === 'dodge') continue;
      if (q.mode === 'watch' && r < 10) continue;   // onlookers came for the fight
      const dx = q.x - x, dz = q.z - z, d2 = dx * dx + dz * dz;
      if (d2 > r * r || Math.abs(dz) > r) continue;
      if (R() < 0.25 && q.zone !== 'jog') { q.mode = 'stand'; q.timer = rr(3, 8); q.look = Math.atan2(-dx, -dz); continue; }   // stop and stare
      const d = Math.sqrt(d2) || 1;
      q.mode = 'flee'; q.timer = rr(2.5, 5); q.fx = dx / d; q.fz = dz / d;
    }
  }
  // Use the animated fist to pick a target on the same level and inside reach.
  playerPunch(walker, obstacles) {
    const hand = walker.av.hand()?.getWorldPosition(this._fist ||= new THREE.Vector3());
    if (!hand) return null;
    let best = null, closest = 0.66;
    const fx = Math.sin(walker.yaw), fz = Math.cos(walker.yaw);
    for (const p of this.people) {
      if (p.mode === 'down' || p.mode === 'getup' || Math.abs(p.y - walker.y) > 0.85) continue;
      const dx = p.x - walker.x, dz = p.z - walker.z;
      if (dx * fx + dz * fz < 0.28 || Math.hypot(dx, dz) > 1.55) continue;
      const d = Math.hypot(p.x - hand.x, p.y + p.s * 1.18 - hand.y, p.z - hand.z);
      if (d >= closest || this.blockedStrike(walker.x, walker.z, p.x, p.z, walker.y, obstacles)) continue;
      best = p; closest = d;
    }
    if (!best) return null;
    this.hit(best, walker.x, walker.z, 1);
    return best;
  }

  blockedStrike(x0, z0, x1, z1, y, vehicles) {
    for (let i = 1; i < 5; i++) {
      const x = THREE.MathUtils.lerp(x0, x1, i / 5), z = THREE.MathUtils.lerp(z0, z1, i / 5);
      if (this.world.near(z).some((wall) => circleOBB(x, z, 0.13, wall, undefined, y))) return true;
      for (const v of vehicles) {
        if (Math.abs(v.y - y) > 1 || Math.abs(v.x - x) > v.dims.L || Math.abs(v.z - z) > v.dims.L) continue;
        if (circleOBB(x, z, 0.13, vehicleBox(v, this._box ||= {}))) return true;
      }
    }
    return false;
  }

  nearby(x, z, y, radius) {
    return this.people.filter((p) => p.mode !== 'down' && p.mode !== 'getup' && Math.abs(p.y - y) < 0.75
      && Math.abs(p.x - x) < radius && Math.abs(p.z - z) < radius);
  }

  update(t, dt, threats, focus, player, traffic, parked, camera) {
    this.events.length = 0;
    const contacts = [];
    const W = this.world;
    this.layout?.stream(this, focus, t);
    this.envTick(dt, focus, camera);
    const safeCrossing = p => {
      const crossing = p.crossing, window = Math.abs(p.x) > 5 ? 8 : 4;
      const hit = (v) => {
        const gz = v.z - crossing, x = v.x;
        if (Math.abs(x) > 10 || Math.abs(v.y - p.y) > 1.4 || Math.abs(gz) > 75) return false;
        if (Math.abs(gz) < v.dims.L * .5 + 2.4) return true;
        const vz = v.vz ?? Math.cos(v.yaw) * (v.speed || 0);
        return gz * vz < 0 && Math.abs(gz / vz) < window;
      };
      const near = traffic.near(p.x, crossing, 75, this._crossingNear ||= []);
      for (let i = 0; i < near.length; i++) if (hit(near[i])) return false;
      for (let i = 0; i < parked.length; i++) if (hit(parked[i])) return false;
      return true;
    };
    const live = this._live ||= [];
    for (const G of this.groups) {
      if (Math.abs(G.z - focus.z) > 140 || (this.layout && Math.abs(G.x - focus.x) > 140)) continue;
      G.t -= dt;
      if (G.t <= 0 || G.spk) {
        live.length = 0;
        for (let i = 0; i < G.mem.length; i++) {
          const q = G.mem[i];
          if (q.mode === 'stand' || q.mode === 'sit') live.push(q);
        }
        if (G.t <= 0 && live.length) {
          G.t = rr(3, 8); G.spk = live[(R() * live.length) | 0];
          for (const q of live) q.act = G.sit ? (q === G.spk ? 'sitL' : R() < 0.15 ? 'sitL' : 'sitG') : q === G.spk ? 'talk' : ['idle', 'fold', 'agree', 'headShake', 'yes', 'agree', 'no', 'talkI'][(R() * 8) | 0];
        }
        // listeners turn their heads to whoever is speaking
        const sp = G.spk; if (sp) for (const q of live) q.head = q === sp ? 0 : Math.max(-0.9, Math.min(0.9, ang(Math.atan2(sp.x - q.x, sp.z - q.z) - q.yaw)));
      }
    }
    const nearby = this._nearby ||= [];
    nearby.length = 0;
    for (let i = 0; i < this.people.length; i++) {
      const p = this.people[i];
      if (Math.abs(p.z - focus.z) < 96 && Math.abs(p.x - focus.x) < 96) nearby.push(p);
    }
    // a fight draws a loose ring of onlookers who walk over, stop at a safe distance and watch
    this.watchT = (this.watchT || 0) - dt;
    if (this.watchT <= 0) {
      this.watchT = 0.6;
      let fighter = null;
      if (player) for (let i = 0; i < nearby.length; i++) {
        const q = nearby[i];
        if (q.mode === 'fight' && Math.abs(q.x - player.x) < 6 && Math.abs(q.z - player.z) < 6) { fighter = q; break; }
      }
      this.ring = fighter ? { x: (fighter.x + player.x) / 2, z: (fighter.z + player.z) / 2, y: player.y } : null;
      if (this.ring) {
        let n = 0;
        for (let i = 0; i < nearby.length; i++) if (nearby[i].mode === 'watch') n++;
        for (const q of nearby) {
          if (n >= 12) break;
          if (!['stand', 'walk', 'follow'].includes(q.mode) || q.zone === 'kid' || q.zone === 'jog' || q.zone === 'keeper' || R() < 0.6) continue;
          const dx = q.x - this.ring.x, dz = q.z - this.ring.z, d = Math.hypot(dx, dz);
          if (d > 18 || d < 1.5 || Math.abs(q.y - this.ring.y) > 0.8) continue;
          q.mode = 'watch'; q.wa = Math.atan2(dz, dx) + rr(-0.3, 0.3); q.wr = rr(2.7, 4.3); q.timer = rr(0.5, 2); q.chat = false; n++;
        }
      }
    }
    const plaza = this._plaza ||= new Map();
    const plazaPool = this._plazaPool ||= [];
    const plazaCells = this._plazaCells ||= [];
    for (let i = 0; i < plazaCells.length; i++) {
      plazaCells[i].length = 0;
      plazaPool.push(plazaCells[i]);
    }
    plazaCells.length = 0;
    plaza.clear();
    const cellAt = (x, z) => Math.floor(x * 0.66) * 4096 + Math.floor(z * 0.66);
    for (let i = 0; i < nearby.length; i++) {
      const p = nearby[i], cell = cellAt(p.x, p.z);
      let arr = plaza.get(cell);
      if (!arr) {
        arr = plazaPool.length ? plazaPool.pop() : [];
        plaza.set(cell, arr);
        plazaCells.push(arr);
      }
      arr.push(p);
    }
    const frameDt = dt, tick = this.simTick = (this.simTick || 0) + 1;
    this.simStats ||= { run: 0, skipped: 0 };   // sim14: people simulated / skipped (cumulative)
    for (const p of this.people) {
      if (Math.abs(p.z - focus.z) > 230 || Math.abs(p.x - focus.x) > 210) continue;
      // sim14: distance-tiered simulation. Calm people past SIM_NEAR m think and move every 2nd frame, past
      // SIM_MID m every 4th, with the time they skipped (at those distances a 15-30 Hz step is under a pixel).
      const dt = this.simDt(p, frameDt, tick, focus, threats, camera);
      if (!dt) continue;
      const beforeX = p.x, beforeZ = p.z;
      const personality = this.personality(p);
      if (p.umb || p.umbO) { p.umbO = Math.max(0, Math.min(1, (p.umbO || 0) + (p.umb && (this.raining || this.hot) && p.mode !== 'fight' && p.mode !== 'down' && p.mode !== 'getup' && p.mode !== 'dodge' ? dt : -dt) * 1.6)); }
      { const L = p.zone === 'follow' && p.lead ? p.lead : p, cov = this.raining && L.rs === 'cover' && !p.inShelter && !L.inShelter && (L.shelter || L.leaving) && (p.mode === 'walk' || p.mode === 'follow' || p.mode === 'stand');
        if (cov || p.coverO) p.coverO = Math.max(0, Math.min(1, (p.coverO || 0) + (cov ? dt * 3 : -dt * 2))); }
      let want = 0, dir = null; p.flinch = Math.max(0, (p.flinch || 0) - dt * 3.8);
      // speeding vehicles: jump clear, or get knocked down if too late
      p.seeCar = null;
      for (const th of threats) {
        if (!th.fast || Math.abs(p.y - (th.y ?? 0)) > 1.4) continue;
        if (th.spd > 6 && Math.abs(th.x - p.x) < 14 && Math.abs(th.z - p.z) < 14) p.seeCar = th;
        const dx = p.x - th.x, dz = p.z - th.z, d2 = dx * dx + dz * dz;
        if (d2 > 24 || p.mode === 'down' || p.mode === 'getup') continue;
        if (th.vx !== undefined) {
          const speed = Math.max(1, Math.hypot(th.vx, th.vz)), ahead = (dx * th.vx + dz * th.vz) / speed;
          const side = Math.abs(dx * th.vz - dz * th.vx) / speed;
          if (ahead < -0.6 || ahead > 1.4 + speed * 0.8 || side > (th.width || 1.7) / 2 + 0.48) continue;
        }
        if (d2 < 1.65 && th.spd > 5) { this.hit(p, th.x - th.vx * 0.1, th.z - th.vz * 0.1, 3); p.kx = Math.max(-3.1, Math.min(3.1, th.vx * 0.22)); p.kz = Math.max(-3.1, Math.min(3.1, th.vz * 0.22)); if (th.player) this.events.push({ type: 'runover' }); break; }
        if (p.mode === 'fight' || p.mode === 'dodge' || p.mode === 'stagger') continue;
        const d = Math.sqrt(d2) || 1;
        if (th.vx === undefined) { if (p.mode !== 'flee') { p.mode = 'flee'; p.timer = 1.4; p.fx = dx / d; p.fz = dz / d; } continue; }
        // get off the car's line, not run ahead of it: sideways, a little away
        const sp = Math.hypot(th.vx, th.vz) || 1, nx = th.vz / sp, nz = -th.vx / sp, side = dx * nx + dz * nz >= 0 ? 1 : -1;
        const impact = Math.max(0, dx * th.vx + dz * th.vz) / (sp * sp);   // seconds until the bumper arrives
        if (th.spd > 7 && impact < 0.55 && p.zone !== 'kid' && p.mode !== 'sit' && !WOMEN.includes(p.tpl) && (p.dive ??= R() < 0.65)) {
          // too late to run: dive sideways and roll back up
          p.mode = 'dodge'; p.dodgeT = 0; p.body = ['roll', 0]; p.yaw = Math.atan2(nx * side, nz * side);
          p.dvx = nx * side * 3.4; p.dvz = nz * side * 3.4; p.chat = false;
        } else if (p.mode !== 'flee') {
          const fx = nx * side + dx / d * 0.45, fz = nz * side + dz / d * 0.45, l = Math.hypot(fx, fz) || 1;
          p.mode = 'flee'; p.timer = 1.4; p.fx = fx / l; p.fz = fz / l;
        }
      }
      switch (p.mode) {
        case 'crossWait':
          if (p.streetCrossing) { [dir, want] = this.layout.cityWalkers.updateCrossing(p, dt, t, traffic, parked, threats); break; }
          p.timer-=dt; p.head=Math.sin(t*2.3+p.z)*.82; dir=p.crossSide*Math.PI*-.5;
          if (p.timer<=0) {
            if (safeCrossing(p)) { p.mode='crossing'; p.crossSide*=-1; }
            p.timer=rr(.7,1.8);
          }
          break;
        case 'crossing':
          if (p.streetCrossing) { [dir, want] = this.layout.cityWalkers.updateCrossing(p, dt, t, traffic, parked, threats); break; }
          dir=Math.atan2(p.crossSide*9.85-p.x,p.crossing-p.z);
          want=1.85;
          if (p.crossSide*p.x>9.63) { p.mode='crossWait'; p.timer=rr(7,25); want=0; }
          break;
        case 'stand':
          p.timer -= dt;
          if (p.timer <= 0) { this.decide(p); break; }
          if (p.chat && p.mate) {
            // face each other, take turns talking
            const m = p.mate; p.look = Math.atan2(m.x - p.x, m.z - p.z);
            p.ct -= dt; if (p.ct <= 0) { p.ct = rr(2.5, 7); p.spk = !p.spk; p.act = p.spk ? 'talk' : (R() < 0.3 ? 'agree' : 'idle'); m.act = p.spk ? (R() < 0.3 ? 'agree' : 'idle') : 'talk'; }
          } else if (!p.G && !p.home && R() < dt * 0.25 && !p.phone) p.look = ang(p.look + rr(-1.1, 1.1));   // idle people turn now and then
          dir = p.look; want = 0;
          break;
        case 'walk': {
          const tg = p.path[0];
          if (!tg) { if (p.after) { p.zone = p.after; p.after = null; } this.decide(p); break; }
          const dx = tg.x - p.x, dz = tg.z - p.z, d = Math.hypot(dx, dz);
          if (d < 0.5) { if (p.cityWalk) this.layout.cityWalkers.reach(p, tg); p.path.shift(); break; }
          dir = Math.atan2(dx, dz); want = Math.min(p.v, d * 1.5 + 0.4);
          break;
        }
        case 'sit':
          p.timer -= dt; dir = p.look; want = 0;
          if (p.timer <= 0) { p.mode = 'stand'; p.act = 'idle'; p.x += Math.sin(p.yaw) * 0.25; p.z += Math.cos(p.yaw) * 0.25; p.y = this.layout ? this.layout.standY(p) : W.heightAt(p.x, p.z); p.timer = rr(1, 3); }
          break;
        case 'follow': {
          const L = p.lead;
          if (L.mode === 'sit') { p.mode = 'sit'; p.timer = 1e9; p.act = L.act; p.x = L.x - Math.cos(L.yaw) * 0.62 * p.side; p.z = L.z + Math.sin(L.yaw) * 0.62 * p.side; p.y = L.y; p.yaw = p.look = L.yaw; break; }
          // keep to the partner's side; close the gap faster when behind
          const fx = Math.sin(L.yaw), fz = Math.cos(L.yaw), back = Math.abs(p.side) > 1 ? 0.6 : 0;
          let tx = L.x - Math.cos(L.yaw) * 0.6 * p.side - fx * back, tz = L.z + Math.sin(L.yaw) * 0.6 * p.side - fz * back;
          let d = Math.hypot(tx - p.x, tz - p.z);
          if (d > 3.5) { tx = L.x; tz = L.z; d = Math.hypot(tx - p.x, tz - p.z); }
          if (L.spd > 0.25 || d > 0.35) { dir = d > 0.3 ? Math.atan2(tx - p.x, tz - p.z) : L.yaw; want = Math.min(d > 2.2 ? 2.8 : 1.85, (L.animSpeed || 0) + Math.max(0, d - 0.25) * 0.95); }
          else { dir = L.chat ? Math.atan2(L.x - p.x, L.z - p.z) : L.look; want = 0; }
          if (!L.chat && L.spd < 0.25) p.act = 'idle';
          break;
        }
        case 'dodge': {
          p.dodgeT += dt; p.body[1] = p.dodgeT;
          const k = Math.max(0, 1 - p.dodgeT / 0.9);
          p.x += p.dvx * k * dt; p.z += p.dvz * k * dt; this.clamp(p);
          if (p.dodgeT >= 1.3) { p.body = null; p.dive = null; p.mode = 'stand'; p.timer = rr(2, 5); p.look = p.yaw; p.act = R() < 0.5 ? 'headShake' : 'no'; }
          break;
        }
        case 'watch': {
          const ring = this.ring;
          if (!ring) { p.mode = 'stand'; p.act = 'idle'; p.timer = rr(1, 4); break; }
          const tx = ring.x + Math.cos(p.wa) * p.wr, tz = ring.z + Math.sin(p.wa) * p.wr, d = Math.hypot(tx - p.x, tz - p.z);
          // hemmed in by the crowd: watch from where you are instead of treading on the spot
          p.stuck = d > 0.45 && (p.animSpeed || 0) < 0.08 ? (p.stuck || 0) + dt : 0;
          if (p.stuck > 1.2) { p.wr = Math.hypot(p.x - ring.x, p.z - ring.z); p.wa = Math.atan2(p.z - ring.z, p.x - ring.x); p.stuck = 0; }
          else if (d > 0.45) { dir = Math.atan2(tx - p.x, tz - p.z); want = Math.min(p.v * 1.2, d * 1.6 + 0.3); p.act = 'idle'; }
          else {
            dir = Math.atan2(ring.x - p.x, ring.z - p.z); want = 0; p.timer -= dt;
            if (p.timer <= 0) { p.timer = rr(1.5, 4); p.act = ['fold', 'idle', 'agree', 'headShake', 'no', 'yes', 'fold', 'talkI'][(R() * 8) | 0]; }
          }
          break;
        }
        case 'flee':
          p.act = 'idle';
          p.timer -= dt; dir = Math.atan2(p.fx, p.fz); want = 4.2;
          if (p.timer <= 0) { p.mode = 'stand'; p.timer = rr(2, 6); p.look = ang(dir + Math.PI); p.dive = null; }
          break;
        case 'stagger':
          p.act = 'idle'; { const gy = W.heightAt(p.x, p.z, p.zone === 'road' || this.layout ? p.y : undefined); if (p.y < gy - 0.1) p.y = gy; }
          p.timer -= dt; want = 0;
          if (p.timer <= 0) { p.mode = player && p.angry >= 2 && p.zone !== 'kid' ? 'fight' : 'flee'; p.timer = p.mode === 'fight' ? rr(8, 14) : rr(3, 5); p.cd = 0.5; const d = Math.hypot(p.kx, p.kz) || 1; p.fx = p.kx / d; p.fz = p.kz / d; }
          break;
        case 'down':
          p.timer -= dt; p.fall = Math.min(1, (p.fall || 0) + dt * 3.2); p.downT = (p.downT || 0) + dt;
          if (p.timer <= 0) { p.mode = 'getup'; p.upT = 0; }
          break;
        case 'getup': {
          // the lay-to-idle mocap takes ~1.5 s: stay 'down' for collisions until it is done
          let pinCar = false;
          if ((p.upT || 0) < .40) {
            const nc = traffic.near(p.x, p.z, 5, this._collisionCars ||= []);
            for (let i = 0; i < nc.length && !pinCar; i++) if (sameLevel(p.y, 1.5, nc[i]) && circleOBB(p.x, p.z, .55, vehicleBox(nc[i]))) pinCar = true;
            for (let i = 0; i < parked.length && !pinCar; i++) if (sameLevel(p.y, 1.5, parked[i]) && circleOBB(p.x, p.z, .55, vehicleBox(parked[i]))) pinCar = true;
          }
          if (pinCar) break;
          p.upT = (p.upT || 0) + dt; p.fall = Math.max(0, 1 - p.upT / 1.5);
          if (p.fall <= 0) {
            p.downT = 0; p.hp = 3; p.kx = p.kz = 0; p.mode = 'flee'; p.timer = rr(3, 6); p.fx = Math.sin(p.yaw + Math.PI); p.fz = Math.cos(p.yaw + Math.PI);
            if (p.scram) { p.scram = false; p.angry = 0; p.timer = rr(4, 6.5); }   // dragged out of his car: he legs it, like on the street
            if (p.from) {
              // run away along the road from the car (not across it); some square up to the thief first
              const ax = Math.sin(p.from.yaw), az = Math.cos(p.from.yaw), dot = (p.x - p.from.x) * ax + (p.z - p.from.z) * az;
              const sg = dot >= 0 ? 1 : -1; p.fx = ax * sg; p.fz = az * sg;
              if (p.fightBack && player && Math.hypot(player.x - p.x, player.z - p.z) < 6) { p.mode = 'fight'; p.timer = rr(5, 8); p.cd = .6; p.angry = 2; }
              p.fightBack = false;
            }
          }
          break;
        }
        case 'fight': {
          p.timer -= dt; p.cd -= dt; p.act = 'idle';
          if (!player || p.timer <= 0) { p.mode = 'stand'; p.timer = rr(2, 5); p.angry = 0; break; }
          const dx = player.x - p.x, dz = player.z - p.z, d = Math.hypot(dx, dz);
          if (d > 25) { p.mode = 'stand'; p.timer = 3; break; }
          dir = Math.atan2(dx, dz);
          // Street-fight rhythm: circle at arm's length, step in and throw a 1-3 punch combination, back off,
          // circle the other way. The footwork itself is solved by the avatar (feet planted, quick steps).
          const ux = dx / (d || 1), uz = dz / (d || 1);
          p.ft = (p.ft ?? rr(0.4, 1.2)) - dt;
          let radial = 0, lateral = 0;
          if (d > 2.6) { want = Math.min(2.35, (d - 1.03) * 2.4); p.fs = 'circle'; }
          else {
            want = 0;
            p.fs ||= 'circle'; p.sd ||= R() < 0.5 ? 1 : -1;
            const range = p.fs === 'in' ? 1.0 : p.fs === 'out' ? 1.9 : 1.55 + Math.sin(t * 1.3 + p.ph * 9) * 0.12;
            radial = THREE.MathUtils.clamp((d - range) * 2.4, -1.3, 1.5);
            if (p.fs === 'circle') {
              lateral = p.sd * (0.55 + 0.25 * Math.sin(t * 2.1 + p.ph * 5));
              if (R() < dt * 0.6) p.sd = -p.sd;
              if (p.ft <= 0) { p.fs = 'in'; p.ft = 2.2; p.combo = 1 + ((R() * 3) | 0); }
            } else if (p.fs === 'out') {
              lateral = p.sd * 0.3;
              if (p.ft <= 0) { p.fs = 'circle'; p.ft = rr(0.5, 1.6); p.sd = R() < 0.5 ? 1 : -1; }
            } else if ((p.combo <= 0 && !(p.hitAt > 0) && p.cd < 0.05) || p.ft <= 0) { p.fs = 'out'; p.ft = rr(0.45, 0.9); }
          }
          const facing = Math.abs(ang(dir - p.yaw)) < 0.46;
          let clear = d < 1.3 && facing && Math.abs(p.y - player.y) < 0.7;
          if (clear) {
            const sc = traffic.near(p.x, p.z, 5, this._collisionCars ||= []);
            for (let i = 0; i < parked.length; i++) sc.push(parked[i]);
            clear = !this.blockedStrike(p.x, p.z, player.x, player.z, p.y, sc);
          }
          if (clear && p.cd <= 0 && (p.fs === 'in' && p.combo > 0 || p.fs === 'circle' && d < 1.15 && R() < dt * 3)) {
            p.combo--;
            // quick doubles inside a combination, a breath between combinations
            p.cd = PUNCH_LENGTH + (p.combo > 0 ? rr(0.02, 0.14) : rr(0.25, 0.6)); p.doPunch = p.pside = -(p.pside || 1); p.hitAt = PUNCH_CONTACT;
          }
          if (p.hitAt > 0) {
            p.hitAt -= dt; radial = Math.max(radial, 0); lateral *= 0.3;
            if (p.hitAt <= 0 && clear) contacts.push(p);
          }
          // slide (not walk) around the opponent while still facing him
          const sx = ux * radial + uz * lateral, sz = uz * radial - ux * lateral, k = 1 - Math.exp(-dt * 7);
          p.svx = THREE.MathUtils.lerp(p.svx || 0, sx, k); p.svz = THREE.MathUtils.lerp(p.svz || 0, sz, k);
          p.x += p.svx * dt; p.z += p.svz * dt; this.clamp(p);
          break;
        }
      }
      if (p.seeCar && (p.mode === 'stand' || p.mode === 'sit' || p.mode === 'watch')) {
        p.head = Math.max(-1.2, Math.min(1.2, ang(Math.atan2(p.seeCar.x - p.x, p.seeCar.z - p.z) - p.yaw)));
      } else if (p.mode === 'stand' || p.mode === 'sit' || p.mode === 'follow' || p.mode === 'watch') {
        if (player && Math.abs(player.z - p.z) < 7 && Math.hypot(player.x - p.x, player.z - p.z) < 6) p.head = Math.max(-1.1, Math.min(1.1, ang(Math.atan2(player.x - p.x, player.z - p.z) - p.yaw)));
        else if (!p.G && R() < dt * 0.3) p.head = R() < 0.5 ? 0 : rr(-0.9, 0.9);
      } else if (p.mode !== 'crossWait' && !(p.mode === 'crossing' && p.streetCrossing)) p.head = 0;
      const pad = Math.max(0.37, 0.46 * p.s);
      let walls = null;
      const getWalls = () => walls || (walls = W.near(p.z));
      const push = this._push ||= {};
      const hard = (x, z) => {
        const ws = getWalls();
        for (let i = 0; i < ws.length; i++) if (circleOBB(x, z, pad, ws[i], push, p.y)) return true;
        return false;
      };
      if (p.attention) {
        const notice = p.attention;
        if (t > notice.until) p.attention = null;
        else if (t > notice.respond) {
          p.head = THREE.MathUtils.clamp(ang(Math.atan2(notice.x-p.x,notice.z-p.z)-p.yaw),-1.1,1.1);
          if (p.mode === 'walk' && personality[0] === 'curious') want *= .67;
        }
      }
      if (dir !== null && want > 0.1 && p.mode !== 'fight') {
        const fx = Math.sin(dir), fz = Math.cos(dir), cell = cellAt(p.x, p.z);
        let bias = 0;
        for (let ix = -1; ix <= 1; ix++) for (let iz = -1; iz <= 1; iz++) {
          for (const q of plaza.get(cell + ix * 4096 + iz) || []) {
            if (q === p || Math.abs(q.y - p.y) > 0.7) continue;
            const dx = q.x - p.x, dz = q.z - p.z, ahead = dx * fx + dz * fz, side = dx * fz - dz * fx;
            if (ahead <= 0.05 || ahead > 1.25 || Math.abs(side) > 0.65) continue;
            bias += (side >= 0 ? -1 : 1) * (1 - ahead / 1.25) * (0.65 - Math.abs(side));
            if (ahead < 0.62 && Math.abs(side) < 0.46) want = Math.min(want, 0.46 + (q.animSpeed || 0) * 0.42);
          }
        }
        dir += THREE.MathUtils.clamp(bias, -0.65, 0.65);
        const test = (yaw) => hard(p.x + Math.sin(yaw) * 0.65, p.z + Math.cos(yaw) * 0.65);
        if (test(dir)) {
          const next = [0.48, -0.48, 0.98, -0.98, 1.45, -1.45].find((turn) => !test(dir + turn));
          if (next === undefined) want = 0;
          else { dir += next; want *= 0.75; }
        }
      }
      if (dir !== null && p.mode !== 'down' && p.mode !== 'getup') {
        const change = ang(dir - p.yaw), turn = (p.mode === 'fight' ? 8 : want > 2.5 ? 5.3 : 4.6) * dt;
        p.yaw += Math.max(-turn, Math.min(turn, change));
      }
      const facing = dir === null ? 0 : Math.max(0, Math.cos(ang(dir - p.yaw)));
      const goal = want * facing * personality[1] * (p.mode === 'walk' || p.mode === 'follow' ? this.envPace(p) : 1);
      p.spd = THREE.MathUtils.lerp(p.spd, goal, 1 - Math.exp(-(goal > p.spd ? 4.2 : 8) * dt));
      if (p.spd < 0.045) p.spd = 0;
      const normalMove = p.spd > 0 && p.mode !== 'sit' && p.mode !== 'down' && p.mode !== 'getup';
      if (normalMove) {
        p.x += Math.sin(p.yaw) * p.spd * dt; p.z += Math.cos(p.yaw) * p.spd * dt;
        this.clamp(p);
        const cell = cellAt(beforeX, beforeZ);
        let occupied = false;
        for (let ix=-1; ix<=1 && !occupied; ix++) for (let iz=-1; iz<=1 && !occupied; iz++) {
          for (const q of plaza.get(cell+ix*4096+iz) || []) {
            if (q===p || Math.abs(q.y-p.y)>.8) continue;
            const clearance = q.mode === 'sit' ? .72 : .50 * Math.min(1,(p.s+q.s)/2);
            const after = (p.x-q.x)**2 + (p.z-q.z)**2;
            if (after < clearance**2 && after < (beforeX-q.x)**2 + (beforeZ-q.z)**2) { occupied=true; break; }
          }
        }
        if (occupied || (hard(p.x, p.z) && !hard(beforeX, beforeZ))) { p.x = beforeX; p.z = beforeZ; p.spd *= 0.36; }
      }
      const stepX = p.x - beforeX, stepZ = p.z - beforeZ;
      if (p.kx || p.kz) {
        p.x += p.kx * dt; p.z += p.kz * dt;
        const decay = Math.exp(-dt * 8);
        p.kx *= decay; p.kz *= decay;
        if (Math.abs(p.kx) + Math.abs(p.kz) < 0.035) p.kx = p.kz = 0;
      }
      if (p.mode !== 'sit') {
        if (p.x !== beforeX || p.z !== beforeZ) {
          const ws = getWalls();
          for (let i = 0; i < ws.length; i++) {
            const hit = circleOBB(p.x, p.z, pad, ws[i], push, p.y);
            if (hit) { p.x += hit.x; p.z += hit.z; }
          }
        }
      }
      // Apply to every pose, including seated, staggered and fallen pedestrians.
      const cars = traffic.near(p.x, p.z, 7, this._collisionCars ||= []);
      for (const car of parked) cars.push(car);
      if (separatePedestrian(p, cars, pad)) {
        p.spd *= 0.28;
        if (p.mode === 'sit') { p.mode = 'stand'; p.act = 'idle'; p.timer = 2; }
      }
      if ((p.x !== beforeX || p.z !== beforeZ) && p.mode !== 'sit') p.y = this.layout ? this.layout.standY(p) : W.heightAt(p.x, p.z, p.zone === 'road' ? p.y : undefined);
      const forward = Math.sin(p.yaw) * (p.x - beforeX) + Math.cos(p.yaw) * (p.z - beforeZ);
      const distance = normalMove ? Math.min(Math.max(0, forward), Math.hypot(stepX, stepZ)) : 0;
      p.animSpeed = distance / Math.max(dt, 0.001);
      if (distance > 0) {
        const template = this.pool.templates[p.visualTpl ?? p.tpl];
        pacedGait(p, template);
        advanceGait(p, template, distance, p.animSpeed, p.gait, p.s);
      }
    }
    const load = this.quality.budget || 0;
    this.pool.limit = Math.max(20, this.pool.capacity - load * 9);
    this.pool.nearPose = 18 - load * 2;
    this.pool.midPose = 34 - load * 3;
    this.pool.farPose = 36 - load * 3;
    this.pool.budgetMs = 4 - load * .65;
    const nearRange = this.quality.ultra ? 69 : this.quality.high ? 52 - load*6 : this.quality.low ? 25 : 40 - load*5;
    const activeRange = camera.position.y > 32 ? 0 : nearRange;
    const dir = camera.getWorldDirection(this._dir ||= new THREE.Vector3());
    const flat = Math.hypot(dir.x, dir.z);
    const cx = camera.position.x, cz = camera.position.z;
    // a carjacked driver keeps his own rig (never swapped for the instanced crowd or dropped from the
    // pool) while he is within 60 m of the camera, seen or not
    for (const p of this.people) if (p.exDriver) p.pin = Math.hypot(p.x - cx, p.z - cz) < 60;
    this.pool.update(this.people, cx, cz, dt, activeRange, (p) => {
      const dx = p.x - cx, dz = p.z - cz;
      return Math.abs(p.x - focus.x) < 220 && Math.abs(p.z - focus.z) < 230
        && (Math.abs(dx) + Math.abs(dz) < 9 || dx * dir.x + dz * dir.z > Math.hypot(dx, dz) * flat * 0.20);
    }, this.layout ? W.walkAt || W.heightAt : W.heightAt, !!this.layout, camera);
    if (this.helmeted?.size) this.syncHelmets();
    for (const p of contacts) {
      const hand = p.av?.hand()?.getWorldPosition(this._fist ||= new THREE.Vector3());
      if (!hand || Math.hypot(hand.x - player.x, hand.y - player.y - 1.20, hand.z - player.z) < 0.68) {
        this.events.push({ type: 'hitPlayer', from: p, dmg: rr(5, 10) });
      }
    }
    this.write(camera);
    return this.events;
  }

  // sim14: the time step this person is simulated with this frame, 0 to skip. Anyone with a rigged avatar,
  // anyone not calm (fleeing, fighting, falling, watching, crossing), pushed, noticed or near a moving vehicle
  // runs every frame; followers share their leader's slot so couples and families stay in step.
  simDt(p, dt, tick, focus, threats, camera) {
    const calm = (p.mode === 'stand' || p.mode === 'walk' || p.mode === 'sit' || p.mode === 'follow') && !p.av && !p.pin
      && !p.flinch && !p.kx && !p.kz && !p.attention && !p.exDriver;
    const dx = p.x - focus.x, dz = p.z - focus.z, d2 = dx * dx + dz * dz;
    // inside the streaming tier 0 (world.chunks.lodAt, src/stream/api.js LOD_TIERS) the finer SIM_NEAR / SIM_MID
    // steps apply; any further tier is the slowest rate
    let every = !calm || d2 < SIM_NEAR * SIM_NEAR ? 1 : d2 < SIM_MID * SIM_MID && !(this.world.chunks?.lodAt(p.x, p.z) > 0) ? 2 : 4;
    if (every === 1 && calm && d2 > 15 * 15 && camera) {   // close by but behind the camera: every 2nd frame
      const c = camera.position, v = this._dir;
      if (v && (p.x - c.x) * v.x + (p.z - c.z) * v.z < 0) every = 2;
    }
    const lag = (p.simLag || 0) + dt;
    if (every > 1) {
      const slot = (p.lead || p).simSlot ??= (this.simSlots = (this.simSlots || 0) + 1);
      if ((tick + slot) % every !== 0 && lag < every / 60 + 0.05) {
        let near = false;
        for (const th of threats) if (th.fast && Math.abs(th.x - p.x) < 12 && Math.abs(th.z - p.z) < 12) { near = true; break; }
        if (!near) { p.simLag = lag; this.simStats.skipped++; return 0; }
      }
    }
    p.simLag = 0; this.simStats.run++;
    return Math.min(lag, 0.1);
  }

  // ---------------------------------------------------------------- env-life
  // Who is out depends on the hour (ENV.crowdLevel x the mix of the hour: morning joggers and walkers, evening
  // families and couples, a few groups late at night, thelas open evening to late). People who are not wanted
  // walk off and vanish out of view; people who are wanted again reappear out of view. Rain sends people to
  // shelter (or out with an umbrella, a hand over the head, running); heat sends some into the shade.
  kindOf(p) {
    const q = p.zone === 'follow' && p.lead ? p.lead : p;
    if (q.zone === 'keeper') return 'keeper';
    if (q.zone === 'stall' || q.zone === 'chair') return 'stall';
    if (q.zone === 'jog') return 'jog';
    if (q.zone === 'kid') return 'kid';
    if (q.G) return q.G.sit ? 'circle' : 'group';
    if (q.mate) return q.fam ? 'family' : 'couple';
    if (q.zone === 'ghat') return 'ghat';
    return 'walker';
  }
  hourMix(h) {
    const b = (a0, a1, b1, b0) => h < a0 || h > b0 ? 0 : h < a1 ? THREE.MathUtils.smoothstep(h, a0, a1) : h <= b1 ? 1 : 1 - THREE.MathUtils.smoothstep(h, b1, b0);
    const hh = ((h - 12) % 24 + 24) % 24, sm = THREE.MathUtils.smoothstep;
    const deep = hh < 10.5 || hh > 16.5 ? 0 : hh < 12 ? sm(hh, 10.5, 12) : hh <= 15.5 ? 1 : 1 - sm(hh, 15.5, 16.5);   // 22:30 -> 04:30
    const m = {
      jog: Math.max(b(4.8, 5.5, 7.8, 9.2), 0.35 * b(16.5, 17.5, 19, 20)) + 0.05 * (1 - deep),
      walker: (0.25 + 0.75 * Math.max(b(5, 6, 8.5, 10), b(16, 17.5, 21, 22.5))) * (1 - 0.92 * deep),
      family: (0.15 + 0.85 * b(15, 17, 20.5, 22)) * (1 - deep),
      couple: (0.3 + 0.7 * b(16, 17.5, 22, 23.5)) * (1 - 0.85 * deep),
      group: (0.4 + 0.6 * b(16, 18, 22.5, 24)) * (1 - deep) + 0.3 * deep,
      kid: b(7, 9, 19, 20.5),
      ghat: (0.5 + 0.5 * Math.max(b(4.5, 5.5, 8, 9.5), b(16, 17, 19, 20.5))) * (1 - 0.8 * deep),
    };
    // seated circles: yoga / laughter-club groups at dawn, chatting circles in the evening
    m.circle = Math.max(b(5, 5.6, 7.6, 8.6), m.group);
    // the hot middle of the day: only a few on the open walk
    const noon = b(10.5, 12, 15, 16.5);
    m.walker *= 1 - 0.35 * noon; m.family *= 1 - 0.5 * noon; m.kid *= 1 - 0.6 * noon; m.jog *= 1 - 0.8 * noon;
    let max = 0.05; for (const k in m) max = Math.max(max, m[k]);
    for (const k in m) m[k] /= max;
    return m;
  }
  // A cast appearance for a person on one of the legacy rigs (district rigs such as the coolie keep their own).
  dress(p) {
    if (A.pedestrians?.length && p.visualTpl == null && p.tpl < A.people.length) selectAppearance(p, A.pedestrians, A.castBase, this.hashOf(p, 29));
  }
  hashOf(p, salt = 0) { p.seed ??= (p.x * 12.9898 + p.z * 78.233) % 1000; const v = Math.sin(p.seed + salt * 17.13) * 43758.5453; return v - Math.floor(v); }
  areaKey(p) {
    if (this.layout) { const q = this.layout.areaOf(p); return [q.ar, q.ar === 'band' ? q.b : q.ar === 'ghat' ? q.g : null]; }
    return [p.x > 12.9 && p.x < 22 ? 'prom' : p.x >= C.SLOPE_R ? 'sand' : p.x < -12.9 ? 'city' : 'ghat', null];
  }
  visibleTo(p, cx, cz, dir, flat) {
    const dx = p.x - cx, dz = p.z - cz, d = Math.hypot(dx, dz);
    return d < 170 && (d < 16 || flat < 0.25 || dx * dir.x + dz * dir.z > d * flat * 0.15);
  }
  canAct(p) { return (p.mode === 'stand' || p.mode === 'walk' || p.mode === 'sit') && p.zone !== 'road' && p.zone !== 'follow' && !p.exDriver && !p.attention; }
  startLeave(p, cx, cz, run = false) {
    p.leaving = true; p.inShelter = false; this.freeShelter(p);
    if (p.mode === 'sit') { p.x += Math.sin(p.yaw) * 0.25; p.z += Math.cos(p.yaw) * 0.25; p.y = this.layout ? this.layout.standY(p) : this.world.heightAt(p.x, p.z); }
    p.v0 ??= p.v; p.v = run ? 3.3 : Math.max(p.v0, 1.35);
    p.mode = 'walk'; p.path = this.leavePath(p, cx, cz); p.after = null; p.chat = false; p.act = 'idle'; p.phone = 0;
  }
  leavePath(p, cx, cz) {
    if (p.cityWalk) return this.layout.cityWalkers.exitRoute(p, cx, cz);
    let dx, dz;
    if (this.layout) { const y = this.layout.roadYaw(this.layout.F.near(p.x, p.z, p.fi ?? -1, {}).s); dx = Math.sin(y); dz = Math.cos(y); }
    else { dx = 0; dz = 1; }
    if ((p.x - cx) * dx + (p.z - cz) * dz < 0) { dx = -dx; dz = -dz; }
    return [{ x: p.x + dx * 30, z: p.z + dz * 30 }, { x: p.x + dx * 70, z: p.z + dz * 70 }, { x: p.x + dx * 120, z: p.z + dz * 120 }];
  }
  freeShelter(p) { if (p.shelter) { p.shelter.used = Math.max(0, p.shelter.used - 1); p.shelter = null; } p.inShelter = false; }
  findShelter(p) {
    const S = this.layout?.shelters || this.shelters; if (!S?.length) return null;
    const [ar, ref] = this.areaKey(p);
    let best = null, bd = 85 * 85;
    for (const s of S) {
      if (s.used >= s.cap || s.ar !== ar || (s.ref ?? null) !== ref) continue;
      const d = (s.x - p.x) ** 2 + (s.z - p.z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }
  envDecide(p, go, stand) {
    if (p.leaving) {
      const path = p.path.length ? p.path : this.leavePath(p, this._cx ?? p.x, this._cz ?? p.z);
      if (path.length) go(path);
      else stand(.8, 1.8);
      return true;
    }
    const s = p.shelter; if (!s) return false;
    const jx = (this.hashOf(p, 3) - 0.5) * 2 * s.r, jz = (this.hashOf(p, 5) - 0.5) * 2 * s.r;
    const tx = s.along ? s.x + jx * 0.25 : s.x + jx, tz = s.z + jz;
    if (Math.hypot(tx - p.x, tz - p.z) < 1.4 || p.inShelter) {
      if (!p.inShelter && p.v0 !== undefined) { p.v = p.v0; }
      p.inShelter = true; stand(1e9, 1e9, s.yaw + (this.hashOf(p, 7) - 0.5) * 1.2);
      p.act = this.hashOf(p, 9) < 0.5 ? 'fold' : 'idle';
      return true;
    }
    go([{ x: tx, z: tz }]); return true;
  }
  envPace(p) {
    const E = this.env; if (!E) return 1;
    let k = 1 - 0.25 * THREE.MathUtils.smoothstep(E.fog, 0.2, 0.9) - 0.15 * E.heat;
    if (this.raining && p.umb && !p.shelter) k *= 1.1;
    return k;
  }
  hide(p) { p.away = true; p.leaving = false; this.freeShelter(p); if (p.v0 !== undefined) { p.v = p.v0; p.v0 = undefined; } p.mode = 'stand'; p.path.length = 0; p.umbO = 0; p.coverO = 0; }
  envTick(dt, focus, camera) {
    const E = this.env; if (!E) return;
    this.envT = (this.envT || 0) - dt;
    if (this.envFresh) { this.envFresh = false; this.envT = 0; }   // a chunk was just spawned: decide its people now
    if (this.envT > 0) return;
    this.envT = 0.4;
    const cx = camera.position.x, cz = camera.position.z; this._cx = cx; this._cz = cz;
    const dir = camera.getWorldDirection(this._dir ||= new THREE.Vector3()), flat = Math.hypot(dir.x, dir.z);
    // weather states with hysteresis
    this.raining = this.raining ? E.rain > 0.1 : E.rain > 0.22;
    this.hot = this.hot ? E.heat > 0.3 : E.heat > 0.55;
    const mix = this.hourMix(E.hour), crowd = Math.max(0, Math.min(1, E.crowd));
    // a few chai / sattu thelas open at dawn for the walkers (the rest open from 16:00)
    const hb = (a0, a1, b1, b0) => { const h = E.hour; return h < a0 || h > b0 ? 0 : h < a1 ? THREE.MathUtils.smoothstep(h, a0, a1) : h <= b1 ? 1 : 1 - THREE.MathUtils.smoothstep(h, b1, b0); };
    const openOf = () => Math.max(E.open, 0.2 * hb(5, 5.6, 9, 10), 0.08 * hb(10, 10.5, 15.5, 16));
    const businessHours = hb(5.5, 7.5, 20.5, 23) * (1 - 0.65 * E.rain);
    const thrOf = (p) => {
      const k = this.kindOf(p);
      // Pavement traffic stays active through the workday around markets and junctions.
      if (p.ar === 'sidewalk') return k === 'keeper'
        ? Math.max(openOf(), 0.85 * businessHours)
        : Math.max(crowd * mix.walker, 0.58 * businessHours);
      if (k === 'keeper') return openOf();
      // customers only at an open thela, more of them the busier it is
      if (k === 'stall') return p.keeper && p.keeper.away ? 0 : Math.min(1, crowd * 1.3) * (p.keeper ? 1 : E.open);
      return crowd * (mix[k] ?? 1);
    };
    const keepOf = (p) => { const q = p.zone === 'follow' && p.lead ? p.lead : p; if (q.G) return q.G.keep ??= this.hashOf(q.G.mem[0], 1); return q.keep ??= this.hashOf(q, 1); };
    let changed = false;
    const all = this.people.concat(this.away);
    for (const p of all) {
      const near = Math.abs(p.x - focus.x) < 240 && Math.abs(p.z - focus.z) < 240;
      // followers go wherever their lead goes
      if (p.zone === 'follow' && p.lead) {
        if (p.lead.away && !p.away) { this.hide(p); changed = true; }
        else if (!p.lead.away && p.away) { p.away = false; p.x = p.lead.x + 0.6; p.z = p.lead.z; p.y = p.lead.y; p.mode = p.lead.mode === 'sit' ? 'sit' : 'follow'; changed = true; }
        continue;
      }
      if (p.exDriver || p.zone === 'road') continue;
      const want = keepOf(p) < thrOf(p);
      // first look at a person (just spawned, out of view or at load): unwanted ones never appear at all
      if (!p.envSeen) { p.envSeen = true; if (!want && !p.away) { this.hide(p); changed = true; continue; } }
      if (p.away) {
        if (want && !this.visibleTo(p, cx, cz, dir, flat)) { p.away = false; p.mode = p.G ? (p.G.sit ? 'sit' : 'stand') : 'stand'; p.timer = rr(1, 6); changed = true; }
        continue;
      }
      if (!want && !p.leaving) {
        if (!near || !this.visibleTo(p, cx, cz, dir, flat)) { this.hide(p); changed = true; continue; }
        if (this.canAct(p)) this.startLeave(p, cx, cz, this.raining && p.rs === 'run');
      } else if (p.leaving) {
        const d = Math.hypot(p.x - cx, p.z - cz);
        if (want && !this.raining) { p.leaving = false; if (p.v0 !== undefined) { p.v = p.v0; p.v0 = undefined; } p.path.length = 0; p.mode = 'stand'; p.timer = rr(0.5, 3); }
        else if ((d > 50 && !this.visibleTo(p, cx, cz, dir, flat)) || d > 140) { this.hide(p); changed = true; }
        continue;
      }
      if (!near) continue;
      // ---- rain: umbrella / shelter / run ----
      p.rs ??= p.zone === 'kid' ? 'run' : (h => h < 0.32 ? 'umb' : h < 0.64 ? 'cover' : 'run')(this.hashOf(p, 11));
      const kind = this.kindOf(p);
      // on the way to a shelter but hemmed in by the people already there: close enough is sheltered;
      // properly stuck: try somewhere else
      if (p.shelter && !p.inShelter && p.mode === 'walk') {
        const moved = Math.abs(p.x - (p.lx ?? 0)) + Math.abs(p.z - (p.lz ?? 0)); p.lx = p.x; p.lz = p.z;
        p.stuckT = moved < 0.25 ? (p.stuckT || 0) + 0.4 : 0;
        const d = Math.hypot(p.shelter.x - p.x, p.shelter.z - p.z);
        if (p.stuckT > 1.6 && d < 4.5) { p.path.length = 0; p.inShelter = true; if (p.v0 !== undefined) p.v = p.v0; p.mode = 'stand'; p.timer = 1e9; p.look = p.shelter.yaw + (this.hashOf(p, 7) - 0.5) * 1.2; p.stuckT = 0; }
        else if (p.stuckT > 6) { const s = p.shelter; this.freeShelter(p); s.used = s.cap; p.stuckT = 0; p.mode = 'stand'; p.timer = 0.5; }
      }
      if (this.raining) {
        if (kind === 'keeper' || kind === 'stall') { p.inShelter = true; continue; }   // already under the canopy
        if (p.rs === 'umb') { p.umb = true; continue; }
        if (!p.shelter && this.canAct(p)) {
          const s = this.findShelter(p);
          if (s) {
            s.used++; p.shelter = s; p.inShelter = false; p.v0 ??= p.v; p.v = p.rs === 'run' ? 3.3 : 1.95;
            if (p.mode === 'sit') { p.mode = 'stand'; p.y = this.layout ? this.layout.standY(p) : this.world.heightAt(p.x, p.z); }
            p.mode = 'walk'; p.path = []; p.after = null; p.chat = false; p.phone = 0; this.decide(p);
          } else this.startLeave(p, cx, cz, p.rs === 'run');
        }
        continue;
      }
      // the midday sun: the umbrella people open them as sunshades
      p.umb = this.hot && p.rs === 'umb' && kind !== 'keeper' && kind !== 'stall' && kind !== 'jog' && !p.shelter;
      if ((kind === 'keeper' || kind === 'stall') && !p.shelter) p.inShelter = false;
      // ---- heat: many move into the shade (thela canopies, under the flyovers) ----
      if (this.hot && !p.shelter && !p.umb && kind !== 'keeper' && kind !== 'stall' && kind !== 'jog' && this.hashOf(p, 13) < 0.65 && this.canAct(p) && p.mode !== 'sit') {
        const s = this.findShelter(p);
        if (s) { s.used++; p.shelter = s; p.shade = true; p.mode = 'walk'; p.path = []; this.decide(p); }
        continue;
      }
      // ---- the rain has stopped / the sun is lower: back out, one by one ----
      if (p.shelter && (!p.shade || !this.hot)) {
        p.relT = (p.relT ?? rr(0.5, 9)) - 0.4;
        if (p.relT <= 0) { p.relT = undefined; this.freeShelter(p); p.shade = false; if (p.v0 !== undefined) { p.v = p.v0; p.v0 = undefined; } p.mode = 'stand'; p.timer = rr(0.2, 2); p.act = 'idle'; }
      }
    }
    if (changed) { this.people = all.filter((p) => !p.away); this.away = all.filter((p) => p.away); }
  }
  writeUmbrellas(cx, cz) {
    const sh = this.umbShaft, ca = this.umbCanopy, o = this._o, col = this._ucol ||= new THREE.Color();
    let n = 0;
    const COLS = this._ucols ||= [0x111111, 0x161a2a, 0x5a1020, 0x0f3a5a, 0x1d4a2a, 0x6a5a10, 0x3a2a4a, 0x8a1a1a];
    for (const p of this.people) {
      if (!(p.umbO > 0.02) || n >= sh.instanceMatrix.count) continue;
      if (Math.abs(p.x - cx) > 160 || Math.abs(p.z - cz) > 160) continue;
      const o2 = p.umbO, s = p.s || 1;
      if (p.av && p.uh) o.position.copy(p.uh);
      else o.position.set(p.x + Math.sin(p.yaw) * 0.22 * s - Math.cos(p.yaw) * 0.12 * s, p.y + 1.18 * s, p.z + Math.cos(p.yaw) * 0.22 * s + Math.sin(p.yaw) * 0.12 * s);
      o.rotation.set(-0.12 * Math.min(1, (p.spd || 0) / 1.5), p.yaw, 0, 'YXZ'); o.scale.set(1, 1, 1);
      o.updateMatrix(); sh.setMatrixAt(n, o.matrix);
      o.translateY(0.9); o.scale.set(0.08 + 0.92 * o2, 1 + 2.4 * (1 - o2), 0.08 + 0.92 * o2);
      o.updateMatrix(); ca.setMatrixAt(n, o.matrix);
      ca.setColorAt(n, col.setHex(COLS[Math.floor(this.hashOf(p, 17) * COLS.length)]));
      n++;
    }
    sh.count = ca.count = n;
    if (n) { sh.instanceMatrix.needsUpdate = true; ca.instanceMatrix.needsUpdate = true; ca.instanceColor.needsUpdate = true; }
  }

  write(camera) {
    const o = this._o, px = camera.position.x, pz = camera.position.z;
    const dir = camera.getWorldDirection(this._dir ||= new THREE.Vector3());
    const flat = Math.hypot(dir.x, dir.z);
    const limit = this.quality.low ? 150 : 235;
    let n = 0;
    for (const p of this.people) {
      if (n >= this.capacity) break;
      if (p.av || p.vat || p.fall > 0.5) continue;
      const dx = p.x - px, dz = p.z - pz;
      if (Math.abs(dx) > limit || Math.abs(dz) > limit) continue;
      const dist = Math.hypot(dx, dz);
      if (dist > limit || (dist > 22 && flat > 0.25 && dx * dir.x + dz * dir.z < dist * flat * 0.18)) continue;
      o.position.set(p.x, p.y - (p.mode === 'sit' && p.act === 'sitG' ? 0.3 : 0), p.z);
      o.scale.setScalar(p.s);
      o.updateMatrix(); this.mesh.setMatrixAt(n, o.matrix);
      this.tpl.array[n] = p.itpl ?? p.tpl;   // itpl: impostor row for templates added at runtime
      const frames = A.peopleAtlas.walkFrames;
      this.pose.array[n] = p.mode === 'sit' ? 1 : p.animSpeed > 0.095
        ? 2 + (p.animSpeed > 2.55 ? frames : 0) + Math.floor((p.phase ?? p.ph) * frames) : 0;
      n++;
    }
    this.mesh.count = n;
    this.writeUmbrellas(px, pz);
    if (n) {
      this.mesh.instanceMatrix.needsUpdate = true;
      this.pose.needsUpdate = true;
      this.tpl.needsUpdate = true;
    }
  }
}
