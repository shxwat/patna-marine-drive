// Life at Patna Junction: passengers with luggage streaming between Station Road and the entrance, coolies in
// red with a suitcase on the head, chai and snack thelas with their vendors, people waiting on the platforms,
// devotees at Mahavir Mandir, the prepaid auto stand and the taxi rank full of parked vehicles.
// Uses the shared crowd (src/people/crowd.js) with a layout provider, as the Ganga Path does (src/realmap/life.js).
import * as THREE from 'three';
import * as SkeletonUtils from '../../../lib/addons/SkeletonUtils.js';
import { A, VARIANTS, tyreMat } from '../../core/assets.js';
import { vehicleCaster } from '../../vehicles/vehicle-shadows.js';
import { rng, merge } from '../../core/geo.js';
import * as TX from '../../core/tex.js';
import { Crowd } from '../../people/crowd.js';
import { noLife } from '../marine-drive/world.js';
import { installThelas } from '../../world/patna-props.js';
import { ensureSceneryRows } from '../../realmap/promenade.js';
import { pointIn, centroid } from '../../realmap/houses.js';
import { forecourtAt, FC_AXIS, FC_FRONT, AUTO_BAY_U, templeAutoBays } from './forecourt.js';

const MEN = [0, 1, 3, 5, 6], WOMEN = [2, 4], TEEN = 7;
const CH = 60;   // area cells (m)

// A ninth crowd template: man_plain's body and clips, the outfit top dyed railway-porter red, a brass armband
// and a suitcase balanced on the head (a child of the head bone, so every clone carries it).
let COOLIE = -1;
function coolieTemplate() {
  if (COOLIE >= 0) return COOLIE;
  const base = A.people[5];
  if (!base) return (COOLIE = 0);
  const root = SkeletonUtils.clone(base.root);
  root.traverse((m) => {
    if (!m.isMesh) return;
    if (/outfit_top/i.test(m.material.name)) { m.material = m.material.clone(); m.material.color.setHex(0xd0201c); m.material.name = 'coolie_shirt'; }
  });
  let head = null; root.traverse((o) => { if (!head && /^Head(_|$)/i.test(o.name) && !/Top/i.test(o.name)) head = o; });
  if (head) {
    // bone space: the rig is ~1/100 scale under its armature on some exports; size by the world height of the head
    root.updateMatrixWorld(true);
    const s = new THREE.Vector3(); head.getWorldScale(s);
    const k = 1 / (s.y || 1);
    const bag = new THREE.Group();
    const caseMat = new THREE.MeshStandardMaterial({ color: 0x2a2f45, roughness: 0.55 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.24, 0.42), caseMat); box.position.y = 0.12; bag.add(box);
    const bundle = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.2, 0.34), new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.9 })); bundle.position.set(0.04, 0.34, 0); bundle.rotation.y = 0.4; bag.add(bundle);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.12, 0.04, 10), new THREE.MeshStandardMaterial({ color: 0xc23a2a, roughness: 1 })); pad.position.y = -0.01; bag.add(pad);
    bag.scale.setScalar(k); bag.position.set(0, 0.2 * k, 0.02 * k);
    bag.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    head.add(bag);
  }
  // Registered after the pedestrian cast so its index never collides with a cast rig.
  const list = A.templates || A.people;
  list.push({ ...base, name: 'coolie', root });
  return (COOLIE = list.length - 1);
}

// cart / auto rows drawn instanced (as the Ganga Path parked rows)
function vehicleRows(scene, W, list) {
  const by = {};
  for (const v of list) (by[v.variant] ||= []).push(v);
  const o = new THREE.Object3D();
  for (const vn in by) {
    const l = by[vn], meshes = [];
    const shadowGeo = A.shadows?.get(vn);
    const caster = shadowGeo ? vehicleCaster(shadowGeo, l.length) : null;
    if (caster) {
      l.forEach((v, k) => {
        o.position.set(v.x, v.y + 0.02, v.z); o.rotation.set(0, v.yaw, 0); o.updateMatrix();
        caster.setMatrixAt(k, o.matrix);
      });
      scene.add(caster); meshes.push(caster);
    }
    for (const part of A.veh[vn].parts) {
      if (part.rider) continue;
      const im = new THREE.InstancedMesh(part.geo, part.wheel && part.geo.attributes.wc ? tyreMat(part.mat) : part.mat, l.length);
      const tint = /body/i.test(part.mat.name) && !part.wheel;
      l.forEach((v, k) => {
        if (tint && v.col !== undefined) im.setColorAt(k, new THREE.Color(v.col));
        o.position.set(v.x, v.y + 0.02, v.z); o.rotation.set(0, v.yaw, 0); o.updateMatrix(); im.setMatrixAt(k, o.matrix);
      });
      const tris = (part.geo.index ? part.geo.index.count : part.geo.attributes.position.count) / 3;
      im.castShadow = !caster && !part.wheel && !part.mat.transparent && tris > 400; im.receiveShadow = true; scene.add(im); meshes.push(im);
    }
    W.sceneryRow(meshes, l.map((v) => (v.loc = new THREE.Vector3(v.x, v.y + 1, v.z))), 260);
  }
}

export function stationProps(scene, W, R = rng(9119), { drawParked = true } = {}) {
  const rr = (a, b) => a + R() * (b - a);
  ensureSceneryRows(W);
  const FRONT = FC_FRONT, AXIS = FC_AXIS;
  const stationYaw = Math.atan2(-FRONT[0], -FRONT[1]);   // facing the building from the forecourt

  // ---------- parked: the prepaid auto stand, taxi rank, SUVs & two-wheeler bays ----------
  const parked = [];
  {
    const autoNames = ['Auto', 'Erick'].filter((n) => A.veh[n]);
    const taxiNames = ['Swift', 'Ertiga', 'Alto', 'Innova'].filter((n) => A.veh[n]);
    const suvNames = ['Scorpio', 'Bolero', 'Innova', 'ScorpioS11'].filter((n) => A.veh[n]);
    const bikeNames = ['Motorbike_02'].filter((n) => A.veh[n]);
    const addParked = (variant, x, z, yaw, col) => {
      const vd = A.veh[variant]; if (!vd) return;
      const type = Object.keys(VARIANTS).find((k) => VARIANTS[k].includes(variant)) || 'hatch';
      parked.push({ variant, type, parked: true, x, y: 0, z, yaw, speed: 0, dims: { W: vd.W, H: vd.H, L: vd.L }, col, rl: true });
    };
    const push = (variant, s, u, yaw, col) => addParked(variant, ...forecourtAt(s, u), yaw, col);
    // prepaid auto stand: dense green-and-yellow autos & e-rickshaws nose-in
    for (let s = -60.8 + 2.4 * (W.cycleRickshaws || 0); s < -8; s += 2.3) if (autoNames.length && R() < 0.92) push(R() < 0.78 ? autoNames[0] : autoNames[autoNames.length - 1], s + rr(-0.12, 0.12), AUTO_BAY_U, stationYaw + Math.PI + rr(-0.06, 0.06));
    // two-wheeler parking strip west of the auto stand
    for (let s = -76; s < -63; s += 1.45) if (bikeNames.length && R() < 0.85) push(bikeNames[0], s + rr(-0.08, 0.08), AUTO_BAY_U, stationYaw + Math.PI + rr(-0.08, 0.08), [0xb4241e, 0x1b2434, 0xd8dce0, 0x202226][(R() * 4) | 0]);
    // taxis & white SUVs: white/silver fleet with occasional dark SUV
    for (let s = 20.5; s < 74; s += 2.9) if (taxiNames.length && R() < 0.82) {
      const useSuv = suvNames.length && R() < 0.42;
      const v = useSuv ? suvNames[(R() * suvNames.length) | 0] : taxiNames[(R() * taxiNames.length) | 0];
      push(v, s, 22.2, stationYaw + Math.PI + rr(-0.04, 0.04), R() < 0.84 ? 0xf5f5f2 : 0x24262a);
    }
    // VIP / white SUVs in the outer east parking row (keeping s=64 private bay free)
    for (let s = 24; s < 58; s += 3.6) if (suvNames.length && R() < 0.65) {
      push(suvNames[(R() * suvNames.length) | 0], s, 35, stationYaw + Math.PI + rr(-0.03, 0.03), R() < 0.88 ? 0xf6f6f3 : 0x1c1e22);
    }
    // drop-off lane: autos and taxis queued by the kerb
    for (let s = -74; s < 74; s += rr(6.5, 13)) if (R() < 0.55 && autoNames.length && Math.abs(s - 20) > 8 && Math.abs(s + 30) > 8) push(autoNames[0], s, 6.4, Math.atan2(AXIS[0], AXIS[1]) + rr(-0.05, 0.05));
    // Mahavir Mandir roadside autos & bikes
    const templeAuto = parked.find(v => autoNames.includes(v.variant))?.variant;
    if (templeAuto) templeAutoBays.forEach(([x, z], i) => {
      addParked(templeAuto, x, z, Math.PI / 2 + (i % 2 ? -.06 : .05));
    });
    if (bikeNames.length) for (const [x, z] of [[95, -21], [97, -21], [99, -21], [134, -20], [136, -20]]) {
      addParked(bikeNames[0], x, z, Math.PI / 2 + rr(-0.08, 0.08), 0x1d2430);
    }
    parked.forEach((v, i) => { v.key = 'junction:parking:' + i; });
    for(let i=parked.length-1;i>=0;i--) if(W.state?.get(parked[i].key)?.gone) parked.splice(i,1);
    if (drawParked) vehicleRows(scene, W, parked);
    W.parked.push(...parked);
  }

  // ---------- thelas: chai, litti, chana, fruit, at the forecourt edge and by the mandir ----------
  const LABELS = [['चाय', 'CHAI'], ['लिट्टी चोखा', 'LITTI CHOKHA'], ['चना चाट', 'CHANA CHAAT'], ['समोसा', 'SAMOSA'], ['पानी बोतल', 'PANI · COLD DRINK'], ['फल', 'FRUITS'], ['पान', 'PAAN'], ['भुट्टा', 'BHUTTA']];
  const stalls = [];
  for (const [s, u] of [[-72, 56], [-52, 56.5], [-32, 56], [-6, 57], [8, 56.5], [34, 56], [56, 56.5], [74, 56]]) {
    const [x, z] = forecourtAt(s + rr(-1, 1), u);
    stalls.push({ x, z, y: 0, th: Math.atan2(-FRONT[1], FRONT[0]) + Math.PI, face: Math.atan2(-FRONT[0], -FRONT[1]), label: LABELS[stalls.length % LABELS.length] });
  }
  for (const st of stalls) W.addOBB(st.x, st.z, 0.82, 1.22, st.th);
  installThelas(scene, W, stalls.map((st) => ({ x: st.x, z: st.z, y: st.y, yaw: st.th })));
  {
    const colors = ['#91262c', '#244b77', '#436443', '#625067', '#976138', '#45453d'];
    const width = 512, height = 132, columns = 4;
    const canvas = document.createElement('canvas');
    canvas.width = width * columns;
    canvas.height = height * Math.ceil(stalls.length / columns);
    const ctx = canvas.getContext('2d');
    const panels = stalls.map((st, i) => {
      const g = new THREE.PlaneGeometry(1.93, .48).rotateY(st.th - Math.PI / 2);
      g.translate(st.x - .965 * Math.cos(st.th), st.y + 2.27, st.z + .965 * Math.sin(st.th));
      const left = (i % columns) * width, top = Math.floor(i / columns) * height;
      const label = TX.signTexture(st.label, { w: width, h: height, bg: colors[i % colors.length],
        fg: '#f3dfab', border: '#c9b28a', font: (line) => line === 0
          ? 'bold 57px "Kohinoor Devanagari", "Noto Sans Devanagari", Arial, sans-serif'
          : 'bold 34px Arial, sans-serif' });
      ctx.drawImage(label.image, left, top);
      label.dispose();
      const uv = g.attributes.uv;
      for (let j = 0; j < uv.count; j++) {
        const x = left + 1 + uv.getX(j) * (width - 2);
        const y = top + 1 + (1 - uv.getY(j)) * (height - 2);
        uv.setXY(j, x / canvas.width, 1 - y / canvas.height);
      }
      return g;
    });
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
    const m = new THREE.MeshStandardMaterial({ map, roughness: .84 });
    const mesh = new THREE.Mesh(merge(panels), m);
    for (const panel of panels) panel.dispose();
    mesh.name = 'Station vendor signs';
    mesh.receiveShadow = true;
    scene.add(mesh);
  }

  return stalls;
}

export function stationLife(scene, W, quality = {}, ctx) {
  const R = rng(9119);
  const stalls = stationProps(scene,W,R);
  const layout = stationCrowdLayout(W, quality, ctx, stalls, R);
  const crowd = new Crowd(scene, [], W, quality, layout);
  return { crowd, life: noLife(), layout };
}

// Layout coordinates are projected once, so commuters use the same physics,
// interaction queries and animation pool as the player throughout the city.
export function stationCrowdLayout(W, quality, ctx, stalls = [], R = rng(9119)) {
  const project = ctx.project || ((x,z) => [x,z]);
  const front = (s,u) => project(...forecourtAt(s,u));
  const rr = (a,b) => a + R() * (b-a);
  const stationYaw = Math.atan2(-FC_FRONT[0],-FC_FRONT[1]);
  const coolie = coolieTemplate();
  const standAt = (x,z,y) => (W.walkAt || W.heightAt)(x,z,y);
  // ---------- crowd areas ----------
  // forecourt in the station frame (s along the frontage, u out from it), platforms as mapped polygons,
  // the mandir forecourt; each area is split into cells streamed around the player
  const areas = [];
  const fore = { kind: 'fore', s0: -77, s1: 77, u0: 2.5, u1: 54, density: 0.22 };
  areas.push(fore);
  const platAreas = (ctx.rail?.platforms?.map((p) => ({ pts: p.poly, ref: p.ref })) || ctx.platforms.filter((p) => p.closed).map((p) => ({ pts: p.pts, ref: p.ref }))).map((p) => ({ kind: 'plat', pts: p.pts.map(([x,z])=>project(x,z)), ref: p.ref, density: 0.07 }));
  areas.push(...platAreas);
  const mandir = { kind: 'mandir', pts: [[81, -49], [81, -28], [87.5, -28], [87.5, -49]].map(([x,z])=>project(x,z)), density: 0.4 };
  areas.push(mandir);
  const temple = project(114,-39);
  const bbox = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; };
  for (const a of areas) {
    if (a.kind === 'fore') { a.pts = [front(a.s0, a.u0), front(a.s1, a.u0), front(a.s1, a.u1), front(a.s0, a.u1)]; }
    a.bb = bbox(a.pts); a.c = centroid(a.pts);
    a.area = Math.abs(a.pts.reduce((s, p, i) => { const q = a.pts[(i + 1) % a.pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0)) / 2;
  }
  const inArea = (a, x, z) => pointIn(a.pts, x, z);
  const randIn = (a) => { for (let k = 0; k < 30; k++) { const x = rr(a.bb[0], a.bb[2]), z = rr(a.bb[1], a.bb[3]); if (inArea(a, x, z)) return [x, z]; } return a.c; };
  const entrance = () => front(rr(-40, 70), 2.6);

  const layout = {
    W, capacity: quality.low ? 360 : quality.ultra ? 900 : 700,
    shelters: [], F: { near: () => ({ s: 0, i: 0 }) },
    roadYaw: () => Math.atan2(FC_AXIS[0], FC_AXIS[1]),
    attach(c) { this.crowd = c; },
    active: new Set(), cool: 0, t: 0,
    stream(crowd, focus, t) {
      const dt = t - (this.t || t); this.t = t; this.cool -= Math.max(0, dt);
      if (this.cool > 0) return; this.cool = 0.4;
      for (const a of areas) {
        const d = Math.hypot(Math.max(a.bb[0] - focus.x, 0, focus.x - a.bb[2]), Math.max(a.bb[1] - focus.z, 0, focus.z - a.bb[3]));
        if (d < 260 && !this.active.has(a)) { this.active.add(a); spawn(crowd, a); }
        else if (d > 360 && this.active.has(a)) {
          this.active.delete(a);
          crowd.people = crowd.people.filter((p) => p.area !== a);
          if (crowd.away) crowd.away = crowd.away.filter((p) => p.area !== a);
          crowd.groups = crowd.groups.filter((g) => g.area !== a);
          for (const stall of stalls) if (stall.crowdArea === a) stall.crowdArea = null;
        }
      }
      if (!ctx.project) crowd.people = crowd.people.filter((p) => p.area || Math.hypot(p.x - focus.x, p.z - focus.z) < 420);
    },
    areaOf(p) { const q = p.zone === 'follow' && p.lead ? p.lead : p; return q; },
    clamp(p) {
      if (p.mode === 'sit' || p.zone === 'road' || p.zone === 'keeper' || p.zone === 'stall' || !p.area) return;
      const a = this.areaOf(p).area || p.area;
      if (inArea(a, p.x, p.z)) { p.lx = p.x; p.lz = p.z; return; }
      if (p.lx !== undefined) { p.x = p.lx; p.z = p.lz; if (p.mode === 'walk') p.path.length = 0; }
    },
    toRail() {},
    standY(p) { return standAt(p.x, p.z, p.y); },
    decide(p, { go, stand }) {
      const a = p.area; if (!a) return false;
      switch (p.zone) {
        case 'pass': {
          const r = R();
          if (a.kind === 'fore' && r < 0.3) { const [x, z] = entrance(); go([{ x, z }]); p.zone = 'enter'; return true; }
          if (r < 0.5) { stand(2, 10); return true; }
          const [x, z] = randIn(a); go([{ x, z }]); return true;
        }
        case 'enter': {
          // went in through the entrance: comes back out somewhere else along the front as a new arrival
          const [x, z] = entrance(); p.x = x; p.z = z; p.lx = x; p.lz = z; p.zone = 'pass';
          const [tx, tz] = randIn(a); go([{ x: tx, z: tz }]); return true;
        }
        case 'coolie': {
          if (R() < 0.35) { stand(3, 14, stationYaw + rr(-1, 1)); return true; }
          const [x, z] = R() < 0.5 ? entrance() : front(rr(-60, 74), rr(8, 28));
          go([{ x, z }], rr(1.3, 1.7)); return true;
        }
        case 'wait': {
          if (R() < 0.8) { stand(10, 50, p.look ?? p.yaw); return true; }
          const [x, z] = randIn(a); go([{ x, z }]); return true;
        }
        case 'devotee': {
          if (R() < 0.6) { stand(5, 25, p.look ?? p.yaw); return true; }
          const [x, z] = randIn(a); go([{ x, z }]); return true;
        }
        case 'keeper':
          if (p.home && Math.hypot(p.home.x - p.x, p.home.z - p.z) > 0.6) { go([{ x: p.home.x, z: p.home.z }]); return true; }
          p.mode = 'stand'; p.act = p.lastServed ? (R() < 0.55 ? 'talkI' : 'idle') : 'serve';
          p.lastServed = p.act === 'serve'; p.timer = rr(2.5, 7); p.look = p.face + rr(-0.22, 0.22);
          return true;
        case 'stall':
          if (R() < 0.8) { stand(4, 18, p.face + rr(-0.5, 0.5)); return true; }
          go([{ x: p.x + rr(-0.6, 0.6), z: p.z + rr(-0.6, 0.6) }]); return true;
      }
      return false;
    },
  };
  function spawn(crowd, a) {
    const list = [], groups = [];
    const areaLimit = a.kind === 'fore' ? (quality.low ? 105 : 185)
      : a.kind === 'plat' ? (quality.low ? 13 : 25) : (quality.low ? 24 : 45);
    const budget = () => list.length < areaLimit && crowd.people.length + list.length < layout.capacity - 8;
    const add = (zone, x, z, o = {}) => {
      const p = { districtLayout: layout, zone, x, z, y: standAt(x, z, (ctx.baseY || 0)+2), yaw: o.yaw ?? rr(-Math.PI, Math.PI), mode: 'stand', spd: 0, v: rr(1.1, 1.5), timer: rr(0, 6), path: [], hp: 3, area: a, ar: a.kind, tpl: R() < 0.28 ? WOMEN[(R() * 2) | 0] : MEN[(R() * MEN.length) | 0], lx: x, lz: z, keep: rr(0, 0.22), ...o };   // keep: a station is busy at every hour (crowd.js envTick)
      list.push(p); return p;
    };
    const n = Math.round(a.area * a.density * (quality.low ? 0.5 : 1));
    for (let k = 0; k < n && budget(); k++) {
      // the forecourt crowd thickens toward the entrance: most arrivals and waiting families are within 20 m of it
      const [x, z] = a.kind === 'fore' && R() < 0.6 ? front(rr(-45, 70), rr(3, 20)) : randIn(a), r = R();
      if (a.kind === 'fore') {
        if (r < 0.13) add('coolie', x, z, { tpl: coolie, itpl: 5, v: rr(1.25, 1.6) });
        else if (r < 0.55) add('pass', x, z, { mode: R() < 0.6 ? 'walk' : 'stand' });
        else if (r < 0.75) add('wait', x, z, { look: stationYaw + rr(-2, 2) });
        else {   // a family or friends standing together with their bags, facing each other
          const m = 2 + ((R() * 3) | 0), a0 = rr(0, 6.28), G = { keep: rr(0, 0.22) };
          for (let j = 0; j < m && budget(); j++) {
            const ang = a0 + j / m * 6.28, rad = 0.55 + m * 0.06, qx = x + Math.cos(ang) * rad, qz = z + Math.sin(ang) * rad;
            add('wait', qx, qz, { look: Math.atan2(x - qx, z - qz), yaw: Math.atan2(x - qx, z - qz), keep: G.keep, timer: rr(20, 80) });
          }
        }
      } else if (a.kind === 'plat') {
        if (r < 0.1) add('coolie', x, z, { tpl: coolie, itpl: 5, zone: 'wait', look: rr(-3, 3) });
        else if (r < 0.3) add('wait', x, z, { mode: 'sit', act: 'sitG', timer: 1e9, y: standAt(x, z, (ctx.baseY || 0)+2) - 0.46 + 0.42 });
        else if (r < 0.75) add('wait', x, z, { look: rr(-3, 3) });
        else add('pass', x, z, { mode: 'walk' });
      } else add('devotee', x, z, { look: Math.atan2(temple[0]-x, temple[1]-z) });
    }
    // vendors at the thelas in this area, and a customer or two
    for (const st of stalls) {
      if (!inArea(a, st.x, st.z) && !(a.kind === 'fore' && Math.hypot(st.x - a.c[0], st.z - a.c[1]) < 140)) continue;
      if (st.crowdArea) continue;
      st.crowdArea = a;
      const kx = st.x - Math.cos(st.th) * 0.1 + Math.sin(st.th) * 0.75, kz = st.z + Math.sin(st.th) * 0.1 + Math.cos(st.th) * 0.75;
      add('keeper', kx, kz, { tpl: MEN[(R() * MEN.length) | 0], face: st.face + Math.PI, look: st.face + Math.PI, home: { x: kx, z: kz }, timer: rr(1, 4) });
      for (let j = 0, m = (R() * 3) | 0; j < m; j++) {
        const cx = st.x + Math.sin(st.face) * rr(1.2, 1.9) + rr(-0.6, 0.6), cz = st.z + Math.cos(st.face) * rr(1.2, 1.9) + rr(-0.6, 0.6);
        add('stall', cx, cz, { face: st.face + Math.PI, look: st.face + Math.PI, timer: rr(4, 20) });
      }
    }
    for (const p of list) crowd.initPerson(p, W);
    crowd.people.push(...list); crowd.groups.push(...groups);
    crowd.envFresh = true;
  }

  return layout;
}
