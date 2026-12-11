// People and riverfront life on the real-scale map (agent real-life).
// realLife(scene, world, quality) -> { crowd, life } replaces realmap.noCrowd / noLife in main.js.
//  - the promenade (promenade.js) along the river-side carriageway, at grade from Digha to the Collectorate
//  - thela rows with Hindi boards: the Digha stretch (ref/1.png), Kurji, LCT, the Digha river bank,
//    the Gandhi Ghat / NIT bank beside the viaduct, and any ghat zones the terrain exposes (world.ghatZones)
//  - Bihar Police checkpoints, Thar / Fortuner donuts on the Digha bank, parked cars and bikes
//  - the crowd (src/people/crowd.js with a layout provider): people are spawned in 100 m chunks along the road
//    around the player and dropped behind, with the same zones and behaviours as the compressed world.
import * as THREE from 'three';
import { A, VARIANTS, tyreMat } from '../core/assets.js';
import { rng, merge } from '../core/geo.js';
import * as TX from '../core/tex.js';
import { SidewalkCrowd } from '../pedestrians/sidewalks.js';
import { Crowd } from '../people/crowd.js';
import { LifeFX } from '../world/drive-life.js';
import { installThelas } from '../world/patna-props.js';
import { circleOBB } from '../core/collision.js';
import { vehicleCaster } from '../vehicles/vehicle-shadows.js';
import { Land, CW_IN, PARAPET, WATER_Y } from './data.js';
import { buildPromenade, RoadFrame, PU0, PU1, PY, LEDGE, STAIR_END, STAIR_W } from './promenade.js';
import { layoutChowpati, buildChowpati, chowDensity, stallLocal } from './chowpati.js';   // digha2
import { streetCrowdLayout, streetThelaSpots } from './bailey-road.js';
import { StateStore } from '../stream/state.js';   // sim14: persistent entity state

const CH = 100;                 // crowd chunk length along the road (m)
const SEAT = 0.46;              // hip-to-seat height of the sitting clip (crowd.js)
const MEN = [0, 1, 3, 5, 6], WOMEN = [2, 4], TEEN = 7;
const LANE0 = PU0 + 0.6, LANE1 = PU0 + 2.7;   // walking lanes on the promenade (planters sit further out)
const RAIL_STAND = PU1 - LEDGE - 0.32;
// busy stretches by distance from Digha: [s0, s1, busy]
const BUSY = [[150, 1850, 1], [1850, 5550, 0.6], [5550, 6450, 0.4]];   // digha2: the chowpati runs Digha -> LCT Ghat
const LABELS = ['LITTI CHOKHA', 'CHAI', 'MOMOS', 'GOLGAPPA', 'BHUTTA', 'CHAAT', 'KULHAD CHAI', 'SATTU SHARBAT', 'PAAN', 'MAGGI', 'ICE GOLA', 'JHAL MURI', 'CHOWMEIN'];
const HINDI = { 'LITTI CHOKHA': 'लिट्टी चोखा', CHAI: 'चाय', MOMOS: 'मोमो', GOLGAPPA: 'गोलगप्पा', BHUTTA: 'भुट्टा', CHAAT: 'चाट', 'KULHAD CHAI': 'कुल्हड़ चाय', 'SATTU SHARBAT': 'सत्तू शरबत', PAAN: 'पान', MAGGI: 'मैगी', 'ICE GOLA': 'बर्फ गोला', 'JHAL MURI': 'झालमुड़ी', CHOWMEIN: 'चाउमीन' };

export function busyAt(s) {
  let b = 0.14;
  for (const [s0, s1, v] of BUSY) {
    const k = Math.min(1, Math.max(0, (s - s0) / 80), Math.max(0, (s1 - s) / 80));
    b = Math.max(b, v * k);
  }
  return b;
}
// three.js yaw (rotation.y) that maps local +x onto world direction (dx, dz)
const yawX = (dx, dz) => Math.atan2(-dz, dx);
const local = (st, lx, lz) => ({ x: st.x + lx * Math.cos(st.th) + lz * Math.sin(st.th), z: st.z - lx * Math.sin(st.th) + lz * Math.cos(st.th) });

export function realLife(scene, world, quality = {}) {
  world.state ||= new StateStore();   // sim14: the world's StateStore (stream14 owns it; made here if not yet)
  const W = world, prom = buildPromenade(scene, W, quality, { benchAt: (s) => chowDensity(s) < 0.5 }), F = prom.F;
  const eb = W.cws[0], wb = W.cws[1], Fw = new RoadFrame(wb, W.index, 1);
  const land = new Land(W.osm.land);
  const R = rng(9119), rr = (a, b) => a + R() * (b - a);
  const tmp = {};

  // ---------- river bands: open ground between the embankment / bank and the water ----------
  // band = { name, s0, s1, i0, lo[], hi[] (u per sample; hi = water side), stairs[] }
  const shoreU = (i, u0, du, max) => {   // first u from u0 (step du) where the ground is under water level
    for (let u = u0; Math.abs(u) < max; u += du) {
      const x = eb.x[i] + eb.nx[i] * u, z = eb.z[i] + eb.nz[i] * u;
      if (W.groundAt(x, z) < WATER_Y + 0.25) return u;
    }
    return null;
  };
  // building footprints (real-city's W.allB; the streamed houses add their colliders only near the player)
  const HG = new Map(), HC = 40, hk = (i, j) => i * 100003 + j;
  for (const b of W.allB || []) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let i = Math.floor(x0 / HC); i <= Math.floor(x1 / HC); i++) for (let j = Math.floor(z0 / HC); j <= Math.floor(z1 / HC); j++) { const k = hk(i, j); let a = HG.get(k); if (!a) HG.set(k, a = []); a.push([x0, z0, x1, z1, b.pts]); }
  }
  const inPoly = (pts, x, z) => { let r = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) r = !r; } return r; };
  const inHouse = W.containsBuilding || ((x, z, pad = 1.2) => (HG.get(hk(Math.floor(x / HC), Math.floor(z / HC))) || []).some(([x0, z0, x1, z1, pts]) =>
    x > x0 - pad && x < x1 + pad && z > z0 - pad && z < z1 + pad && (inPoly(pts, x, z) || inPoly(pts, x + pad, z) || inPoly(pts, x - pad, z) || inPoly(pts, x, z + pad) || inPoly(pts, x, z - pad))));
  W.inHouse = inHouse;
  const blocked = (x, z) => inHouse(x, z) || !!W.bounds(x, z, 0.8, true, x, -10);
  const bands = [];
  { // Digha bank below the promenade stairs
    const sts = prom.stairs;
    if (sts.length) {
      const s0 = Math.max(170, sts[0].s - 330), s1 = sts[sts.length - 1].s + 260;
      const i0 = F.idx(s0), i1 = F.idx(s1), lo = [], hi = [];
      for (let i = i0; i <= i1; i++) {
        const w = shoreU(i, STAIR_END + 2, 2, 420);
        lo.push(STAIR_END + 1.5); hi.push(w === null ? STAIR_END + 1.5 : Math.min(w - 1.5, STAIR_END + 260));
      }
      bands.push({ name: 'Digha bank', s0, s1, i0, lo, hi, stairs: sts, busy: 1 });
      for (const st of sts) st.band = bands[0];
    }
  }
  { // Gandhi Ghat / NIT: the old bank on the city side of the viaduct, which runs over the water here
    // up to real-river's Gandhi Ghat (a platform on this bank), whose own people stand on its steps
    const gz = (W.ghatZones || []).find((z) => /Gandhi/.test(z.n));
    const s0 = 9880, s1 = gz ? Math.min(10220, eb.s[gz.i] - gz.W / 2 - 3) : 10220, i0 = F.idx(s0), i1 = F.idx(s1), lo = [], hi = [];
    let ok = 0;
    for (let i = i0; i <= i1; i++) {
      let bank = null;
      for (let u = -14; u > -160; u -= 2) {
        const x = eb.x[i] + eb.nx[i] * u, z = eb.z[i] + eb.nz[i] * u;
        if (land.classAt(x, z) !== 1 && W.groundAt(x, z) > WATER_Y + 0.35) { bank = u; break; }
      }
      if (bank === null) { lo.push(0); hi.push(0); continue; }
      let l = bank - 24;
      for (let u = bank - 1.5; u > bank - 24; u -= 1.5) { const x = eb.x[i] + eb.nx[i] * u, z = eb.z[i] + eb.nz[i] * u; if (blocked(x, z)) { l = u + 2; break; } }
      if (l > bank - 1.5) l = bank - 1.5;
      lo.push(l); hi.push(bank - 1.5); if (bank - 1.5 - l > 8) ok++;
    }
    if (ok > 20) bands.push({ name: 'Gandhi Ghat', s0, s1, i0, lo, hi, stairs: [], busy: 0.85 });
  }
  const bandU = (b, s) => { const k = Math.max(0, Math.min(b.lo.length - 1, F.idx(s) - b.i0)); return [b.lo[k], b.hi[k]]; };
  W.riverBands = bands;

  // ---------- ghat zones the terrain exposes (real-river owns their geometry) ----------
  // riverside.js zone (ox, oz, nx, nz, tx, tz, W, top/run/rise/steps, land) -> step frame: e = top step edge,
  // f = down the steps, u = across; STEPS = the steps above the water; d limits for walkers and walk targets
  const ghats = (W.ghatZones || []).filter((z) => z && Number.isFinite(z.ox) && z.run > 0).map((z) => {
    const e = { x: z.ox + z.nx * z.top, z: z.oz + z.nz * z.top };
    let steps = 0;
    for (let k = 0; k < z.steps; k++) { const y = z.y0 - (k + 1) * z.rise; if (y < WATER_Y + 0.15) break; steps++; }
    const grade = z.kind === 'grade', foot = z.run * steps;
    const g = { z, kind: z.kind, ex: e.x, ez: e.z, fx: z.nx, fz: z.nz, ux: z.tx, uz: z.tz, W: z.W, RUN: z.run, STEPS: steps,
      dMin: grade ? (z.prom ? PU0 + 0.6 : PARAPET + 0.5) - z.top : z.land[0] - z.top + 1,
      dMax: grade ? z.land[1] - z.top - 0.6 : foot - 0.4,
      go: grade ? [z.land[0] - z.top + 0.5, z.land[1] - z.top - 1] : [foot - 3 * z.run, foot - 0.5],
      // thelas: on the sand landing below an at-grade ghat, on the platform of a ghat by the viaduct
      stallD: grade ? z.land[0] - z.top + 3 : z.land[1] - z.top - 9, stallW: grade ? (z.land[1] - z.land[0] > 1 ? [z.W / 2 - 1.6] : []) : [z.W / 2 - 9, z.W / 2 - 14] };   // no landing (a road at the foot): no thelas
    const f = F.near(g.ex, g.ez, z.i ?? -1, {}); return { g, s: f.s, u: f.u, i: f.i };
  }).filter((q) => q.i >= 0 && Math.abs(q.u) < 700 && q.g.STEPS >= 2);

  // ---------- stalls ----------
  const stalls = [];   // { x, z, y, th, s, face (customer yaw), kind: 'prom' | 'band', band?, label }
  // digha2: the Marine Drive chowpati (chowpati.js): dense stall rows Digha -> LCT Ghat, tapering after,
  // seating bays, kids' jeeps, bins, balloon sellers, the selfie point, the beach stalls on the Digha bank
  const chow = layoutChowpati(W, prom, F, { PU0, PU1, PY, LEDGE, bands, bandU, blocked });
  stalls.push(...chow.stalls);
  for (const b of bands) {
    const spots = [];
    if (b.stairs.length) for (const st of b.stairs.slice(1)) for (const sd of [-1, 1]) for (let k = 0; k < 4; k++) spots.push([st.s + sd * (9 + k * 5.4), 'lo', 9 + (k % 2) * 0.6]);
    else for (let s = b.s0 + 40; s < b.s1 - 30; s += rr(7, 11)) spots.push([s, 'lo', 2.6]);
    for (const [s, , off] of spots) {
      const [lo, hi] = bandU(b, s); if (hi - lo < off + 7) continue;
      const u = lo + off, p = F.at(s, u);
      if (b.stairs.length === 0 && blocked(p.x, p.z)) continue;
      // Digha bank: keeper on the river side (customers face the river); Gandhi Ghat: keeper on the city side
      const river = b.stairs.length > 0;
      const th = river ? yawX(p.nx, p.nz) : yawX(-p.nx, -p.nz);
      stalls.push({ x: p.x, z: p.z, y: W.groundAt(p.x, p.z), th, s, u, face: river ? p.yaw : p.yaw + Math.PI, kind: 'band', band: b, label: LABELS[(R() * LABELS.length) | 0] });
    }
  }
  for (const q of ghats) {   // a few thelas on each ghat landing
    const g = q.g;
    for (const sd of [-1, 1]) for (const aw of g.stallW) {
      // clear of the chhatris and the shrine, which stand beside the steps
      const w = sd * aw, x = g.ex + g.fx * g.stallD + g.ux * w, z = g.ez + g.fz * g.stallD + g.uz * w;
      if (blocked(x, z)) continue;
      const f = F.near(x, z, q.i, {});
      stalls.push({ x, z, y: W.groundAt(x, z), th: yawX(-g.fx, -g.fz), s: f.s, u: f.u, face: Math.atan2(-g.fx, -g.fz), kind: 'ghat', ghat: q, label: LABELS[(R() * LABELS.length) | 0] });
    }
  }
  const streetFrontages = [...(W.baileyRoad?.footways ?? []), ...(W.cityStreetActivity?.footways ?? [])];
  const roadsideStalls = W.unifiedCity ? streetThelaSpots(W, streetFrontages, quality) : [];
  const vendorStalls = [...stalls, ...roadsideStalls];
  for (const st of vendorStalls) if (!st.chow) W.addOBB(st.x, st.z, 0.82, 1.22, st.th);   // chowpati.js adds its own
  // the thela model (instanced, streamed) + its steam and lamps
  installThelas(scene, W, vendorStalls.filter((st) => !st.model || st.model === 'thela').map((st) => ({ x: st.x, z: st.z, y: st.y, yaw: st.th })));
  buildChowpati(scene, W, chow, quality);
  { // boards on the promenade / ghat thelas, merged per label (the bank stalls get LifeFX boards)
    const byLabel = new Map();
    for (const st of vendorStalls) {
      if (st.kind === 'band' || (st.model && st.model !== 'thela')) continue;
      const g = new THREE.PlaneGeometry(1.93, 0.48).rotateY(st.th - Math.PI / 2);
      g.translate(st.x - 0.965 * Math.cos(st.th), st.y + 2.27, st.z + 0.965 * Math.sin(st.th));
      if (!byLabel.has(st.label)) byLabel.set(st.label, []);
      byLabel.get(st.label).push(g);
    }
    const cols = ['#c0201a', '#13377a', '#0d6b34', '#5a1a7a', '#b8560c', '#111111'];
    let k = 0;
    for (const [label, geos] of byLabel) {
      const t = TX.signTexture([HINDI[label], label], { w: 512, h: 132, bg: cols[k++ % cols.length], fg: '#ffe66a', border: null, font: (j) => j === 0 ? 'bold 58px "Kohinoor Devanagari", "Noto Sans Devanagari", Arial, sans-serif' : 'bold 40px "Arial Black", Arial, sans-serif' });
      const m = new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
      W.nightSet.push((n) => m.color.setScalar(0.8 + n * 0.45));
      const mesh = new THREE.Mesh(merge(geos), m);
      for (const geo of geos) geo.dispose();
      mesh.name = 'thela boards ' + label; scene.add(mesh);
    }
  }
  // real W.update does not run W.tick (thela steam lives there)
  { const u0 = W.update; W.update = (t, dt) => { u0(t, dt); for (const f of W.tick) f(t, dt); }; }

  // ---------- donuts on the Digha bank ----------
  const drift = [];
  for (const b of bands) {
    if (!b.stairs.length) continue;
    let last = -1e9; const cars = ['Thar', 'Fortuner', 'Thar'];
    for (let s = b.s0 + 60; s < b.s1 - 40 && drift.length < 3; s += 20) {
      if (s - last < 150 || b.stairs.some((st) => Math.abs(st.s - s) < 45)) continue;
      const [lo, hi] = bandU(b, s), r = Math.min(11, (hi - lo) / 2 - 6);
      if (r < 7) continue;
      const p = F.at(s, (lo + hi) / 2 + 2);
      drift.push({ x: p.x, z: p.z, r, car: cars[drift.length], dir: drift.length % 2 ? -1 : 1, s, band: b });
      last = s;
    }
  }

  // where the player's car starts: keep checkpoints and parked cars off it
  let sp = null; try { sp = W.spawn?.(new URLSearchParams(location.search)); } catch { sp = null; }
  const spS = sp ? F.near(sp.x, sp.z, -1, {}).s : -1e9;

  // ---------- Bihar Police checkpoints (both carriageways) ----------
  const items = [], jeeps = [], cpS = [];
  const checkpoint = (Fc, s0) => {
    const yawT = (p) => Math.atan2(p.tx, p.tz);
    for (let k = 0; k < 4; k++) { const p = Fc.at(s0 - k * 2.6, 6.3 - k * 0.12); items.push({ kind: 'bar', x: p.x, z: p.z, y: 0, yaw: yawT(p) + 0.18 + (R() - 0.5) * 0.12 }); }
    for (let k = 0; k < 9; k++) { const p = Fc.at(s0 - 12 - k * 3, 4.3); items.push({ kind: 'cone', x: p.x, z: p.z, y: 0, yaw: 0 }); }
    { const p = Fc.at(s0 + 6, CW_IN + 0.5); items.push({ kind: 'bar', x: p.x, z: p.z, y: 0, yaw: yawT(p) + Math.PI / 2 }); }
    { const p = Fc.at(s0 + 9, 5.4); jeeps.push({ x: p.x, y: 0, z: p.z, yaw: yawT(p) }); }
  };
  for (const s of [1800, 4950, 11100]) {
    if (Math.abs(s - spS) < 70) continue;
    checkpoint(F, s); cpS.push(s);
    const p = F.at(s, 0), f = Fw.near(p.x, p.z, -1, {});
    if (f.i >= 0) checkpoint(Fw, f.s);
  }

  // ---------- parked cars on the shoulder, bikes along the kerb ----------
  const parked = [];
  {
    const carNames = ['Alto', 'Swift', 'Baleno', 'Creta', 'Scorpio', 'Auto', 'Swift', 'Alto'].filter((n) => A.veh[n]);
    const nearCp = (s) => cpS.some((c) => s > c - 50 && s < c + 18) || (s > spS - 15 && s < spS + 160);   // keep the road ahead of the player's start clear
    const cars = (s0, s1, prob) => {
      for (let s = s0; s < s1; s += 6.8) {
        if (R() > prob || nearCp(s)) continue;
        const variant = carNames[(R() * carNames.length) | 0], vd = A.veh[variant], p = F.at(s + rr(-0.4, 0.4), 5.45 + rr(-0.1, 0.12));
        const type = Object.keys(VARIANTS).find((k) => VARIANTS[k].includes(variant)) || 'hatch';
        const yaw = Math.atan2(p.tx, p.tz) + rr(-0.03, 0.03);
        // sim14: a stable key per row slot; a car the player took stays gone when its stretch is rebuilt
        const key = 'parked:' + Math.round(p.x) + ':' + Math.round(p.z);
        if (W.state.get(key)?.gone) continue;
        parked.push({ variant, type, parked: true, x: p.x, y: 0, z: p.z, yaw, speed: 0, dims: { W: vd.W, H: vd.H, L: vd.L }, rl: true, key });
      }
    };
    if (carNames.length) { cars(300, 1640, 0.34); cars(3060, 3300, 0.25); cars(5150, 5500, 0.25); }
    const bikeNames = VARIANTS.bike.filter((n) => A.veh[n]);
    const bikes = [];
    if (bikeNames.length) for (const st of stalls) {
      if (st.kind !== 'prom' || st.noBikes || R() < 0.45) continue;
      for (let k = 0, n = 2 + ((R() * 4) | 0); k < n; k++) {
        const s = st.s - 1.5 + k * 1.1, p = F.at(s, PU0 + 0.75);
        bikes.push({ variant: bikeNames[(R() * bikeNames.length) | 0], x: p.x, y: PY, z: p.z, yaw: Math.atan2(p.tx, p.tz) - Math.PI / 2 - 0.5 + rr(-0.15, 0.15), seed: R() });
      }
    }
    for (const st of roadsideStalls) {
      if (!bikeNames.length) break;
      for (const meters of [-3.1, -4.8]) {
        const x = st.x + st.dx * meters, z = st.z + st.dz * meters;
        if (W.streetCls(x, z, 1) >= 0 || W.containsBuilding?.(x, z, 1)) continue;
        if (bikes.some((bike) => Math.hypot(bike.x - x, bike.z - z) < 2)) continue;
        const yaw = Math.atan2(st.dx, st.dz) - st.side * 0.72;
        bikes.push({ variant: bikeNames[(R() * bikeNames.length) | 0], x, y: W.walkAt(x, z, st.y), z, yaw, seed: R() });
      }
    }
    for (const b of bikes) W.addOBB(b.x, b.z, 0.42, 1.05, b.yaw);
    const rows = (list, bike) => {
      const by = {};
      for (const v of list) (by[v.variant] ||= []).push(v);
      const o = new THREE.Object3D();
      for (const vn in by) {
        const l = by[vn], meshes = [];
        const shadowGeo = A.shadows?.get(vn);
        const caster = shadowGeo ? vehicleCaster(shadowGeo, l.length) : null;
        if (caster) {
          l.forEach((v, k) => {
            o.position.set(v.x, v.y + (bike ? 0 : 0.02), v.z); o.rotation.set(0, v.yaw, bike ? -0.08 : 0); o.updateMatrix();
            caster.setMatrixAt(k, o.matrix);
          });
          scene.add(caster); meshes.push(caster);
        }
        for (const part of A.veh[vn].parts) {
          if (part.rider) continue;
          const im = new THREE.InstancedMesh(part.geo, part.wheel && part.geo.attributes.wc ? tyreMat(part.mat) : part.mat, l.length);
          const tint = /body/i.test(part.mat.name) && !part.wheel;
          l.forEach((v, k) => {
            const r = v.seed ?? ((k * 0.618) % 1);
            if (tint) im.setColorAt(k, v.pcol ||= new THREE.Color([0x3a3a3c, 0x2a2a2e, 0xb02020, 0x2a50b0, 0x7a1a2a, 0x9a9ea2, 0xffffff, 0xffffff][(r * 8) | 0]));
            o.position.set(v.x, v.y + (bike ? 0 : 0.02), v.z); o.rotation.set(0, v.yaw, bike ? -0.08 : 0); o.updateMatrix(); im.setMatrixAt(k, o.matrix);
          });
          // rx-light: use simplified vehicle shadow caster when available, never shadow-draw high-poly wheels
          const tris = (part.geo.index ? part.geo.index.count : part.geo.attributes.position.count) / 3;
          im.castShadow = !caster && !part.wheel && !part.mat.transparent && tris > 400; im.receiveShadow = true; scene.add(im); meshes.push(im);
        }
        // v.loc: the row slot, moved out of reach when the parked car is taken (see W.takeParked)
        W.sceneryRow(meshes, l.map((v) => (v.loc = new THREE.Vector3(v.x, v.y + 1, v.z))), bike ? 170 : 240);
      }
    };
    rows(parked, false); rows(bikes, true);
  }

  // the HUD names the river banks when you are on them
  if (W.zoneAt) {
    const z0 = W.zoneAt, zq = {};
    W.zoneAt = (z, x) => {
      const f = F.near(x, z, zq.i ?? -1, zq);
      for (const b of bands) if (f.i >= 0 && f.s > b.s0 && f.s < b.s1) { const [lo, hi] = bandU(b, f.s); if (f.u > lo - 4 && f.u < hi + 4) return b.name; }
      return z0(z, x);
    };
  }

  const layout = new RealCrowdLayout(W, prom, { bands, bandU, stalls, drift, ghats, parked, Fw, chairs: chow.chairs.filter((c) => c.seat), sellers: chow.extras.filter((e) => e.seller) }, quality);
  if (W.unifiedCity) {
    const sidewalk = streetCrowdLayout(W, streetFrontages, quality, roadsideStalls);
    const stream = layout.stream.bind(layout);
    layout.stream = (crowd,focus,t) => {
      stream(crowd,focus,t);
      W.stationCrowd?.stream(crowd,focus,t);
      sidewalk.stream(crowd, focus, t);
    };
    for (const method of ['decide','clamp','standY','toRail','areaOf']) {
      const original = layout[method].bind(layout);
      layout[method] = (person,...args) => person.districtLayout
        ? person.districtLayout[method](person,...args) : original(person,...args);
    }
  }
  const crowd = new Crowd(scene, [], W, quality, layout);
  const life = new LifeFX(scene, W, quality, { stalls: stalls.filter((s) => s.kind === 'band' && !s.chow), drift, checkpoints: { items, jeeps }, near2d: true });
  console.info('[real-life]', JSON.stringify({ promenadeKm: +(prom.runs.reduce((a, r) => a + r.s1 - r.s0, 0) / 1000).toFixed(2), stairs: prom.stairs.length, lamps: prom.lamps.length, benches: prom.benches.length, stalls: stalls.length, chowpati: chow.stalls.length, chairs: chow.chairs.length, extras: chow.extras.length, bands: bands.map((b) => b.name), drift: drift.length, parked: parked.length, ghats: ghats.length }));
  return { crowd, life, layout, prom };
}

// ---------------------------------------------------------------- crowd layout provider
export class RealCrowdLayout {
  constructor(W, prom, P, quality = {}) {
    this.W = W; this.prom = prom; this.F = prom.F; this.P = P; this.quality = quality;
    this.capacity = quality.low ? 420 : quality.ultra ? 1200 : 1000;
    this.density = quality.low ? 0.5 : 1;
    this.reach = quality.low ? 240 : 300;       // chunks within this distance along the road are populated
    this.active = new Map();
    this.R = rng(31337); this.t = 0; this.fi = -1; this._f = {}; this._a = {};
    this.shelters = this.findShelters();
    this.cityWalkers = new SidewalkCrowd(W);
  }
  // env-life: places to wait out the rain / the midday sun, each tied to the crowd area it serves (clamp()):
  // under the thela canopies, and anywhere a deck passes overhead (the viaduct, the JP Setu / Atal Path
  // flyovers over the promenade and the river banks), found by probing the world's own height queries.
  findShelters() {
    const W = this.W, F = this.F, P = this.P, out = [];
    const chunk = (s) => Math.floor(s / CH);
    for (const st of P.stalls) {
      const q = local(st, -1.95, 0), ar = st.kind === 'prom' ? 'prom' : st.kind === 'band' ? 'band' : 'ghat';
      out.push({ x: q.x, z: q.z, yaw: st.face, cap: 4, used: 0, r: 0.6, ar, ref: ar === 'band' ? st.band : ar === 'ghat' ? st.ghat.g : null, chunk: chunk(st.s), kind: 'thela' });
    }
    const covered = (x, z) => W.overheadAt ? W.overheadAt(x, z) !== null : false;
    const add = (s, u, ar, ref) => {
      const a = F.at(s, u, {});
      if (W.inHouse?.(a.x, a.z) || !covered(a.x, a.z)) return false;
      if (out.some((o) => o.kind === 'deck' && Math.abs(o.x - a.x) + Math.abs(o.z - a.z) < 9)) return true;
      out.push({ x: a.x, z: a.z, yaw: a.yaw, cap: 10, used: 0, r: 2.2, ar, ref, chunk: chunk(s), kind: 'deck' });
      return true;
    };
    for (const run of this.prom.runs) for (let s = run.s0 + 2; s < run.s1 - 2; s += 4) add(s, (LANE0 + LANE1) / 2, 'prom', null);
    for (const B of P.bands) for (let s = B.s0 + 3; s < B.s1 - 3; s += 5) { const [lo, hi] = P.bandU(B, s); for (let u = lo + 1; u < hi - 1; u += 4) add(s, u, 'band', B); }
    console.info('[env-life] shelters', out.filter((o) => o.kind === 'thela').length, 'thela,', out.filter((o) => o.kind === 'deck').length, 'under decks');
    return out;
  }
  attach(crowd) { this.crowd = crowd; }
  rr(a, b) { return a + this.R() * (b - a); }
  riverYaw(s) { return this.F.at(s, 0, this._a).yaw; }
  roadYaw(s) { const a = this.F.at(s, 0, this._a); return Math.atan2(a.tx, a.tz); }

  // ---------- streaming ----------
  stream(crowd, focus, t) {
    const dt = t - (this.t || t); this.t = t;
    this.cool = (this.cool || 0) - Math.max(0, dt);
    if (this.cool > 0) return;
    this.cool = 0.25;
    this.cityWalkers.stream(crowd, focus);
    const f = this.F.near(focus.x, focus.z, this.fi, this._f); this.fi = f.i;
    const far = f.i < 0 || Math.abs(f.u) > 700;
    // env-life: at the evening peak the people budget is spent close by (a packed chowpati), not spread thin
    const peak = crowd.env ? Math.max(0, Math.min(1, (crowd.env.crowd - 0.55) / 0.4)) : 0;
    const reach = this.reach * (1 - 0.3 * peak);
    for (const k of [...this.active.keys()]) if (far || Math.abs((k + 0.5) * CH - f.s) > this.reach + 170) this.drop(k);
    // dragged-out drivers and other strays far behind: gone
    const kept = (p) => p.chunk !== undefined || Math.hypot(p.x - focus.x, p.z - focus.z) < 420;
    crowd.people = crowd.people.filter(kept);
    // people out of view (env-life) too, or district crowds left behind pile up here on every visit
    if (crowd.away?.length) crowd.away = crowd.away.filter(kept);
    if (!far) {
      const want = [];
      for (let k = Math.floor((f.s - reach) / CH); k <= Math.floor((f.s + reach) / CH); k++) if (!this.active.has(k)) want.push(k);
      want.sort((a, b) => Math.abs((a + 0.5) * CH - f.s) - Math.abs((b + 0.5) * CH - f.s));
      for (const k of want.slice(0, this.active.size ? 2 : want.length)) this.spawn(k);
    }
    // parked cars count as obstacles only near the player
    const W = this.W, keep = W.parked.filter((v) => !v.rl);
    for (const v of this.P.parked) if (!v.gone && Math.abs(v.x - focus.x) < 260 && Math.abs(v.z - focus.z) < 260) keep.push(v);
    W.parked.length = 0; W.parked.push(...keep);
  }
  drop(k) {
    const c = this.crowd, ch = this.active.get(k); this.active.delete(k);
    if (!ch) return;
    for (const p of [...c.people, ...(c.away || [])]) {
      if (p.chunk === k && p.stateKey && p.hp < 3) {
        this.W.state.set(p.stateKey, { hp: p.hp, x: p.x, y: p.y, z: p.z, yaw: p.yaw, down: p.mode === 'down' }, p);
      }
    }
    c.people = c.people.filter((p) => p.chunk !== k);
    if (c.away) c.away = c.away.filter((p) => p.chunk !== k);
    for (const s of this.shelters) if (s.chunk === k) s.used = 0;
    c.groups = c.groups.filter((g) => g.chunk !== k);
  }

  spawn(k) {
    const c = this.crowd, W = this.W, F = this.F, prom = this.prom;
    const R = rng(k * 7919 + 101), rr = (a, b) => a + R() * (b - a), pick = (l) => l[(R() * l.length) | 0];
    const s0 = k * CH, s1 = s0 + CH, list = [], groups = [];
    this.active.set(k, { s0, s1 });
    const budget = () => c.people.length + list.length < this.capacity - 8;
    const D = this.density, cnt = (x) => { const v = x * D; return Math.floor(v) + (R() < v - Math.floor(v) ? 1 : 0); }, cnt0 = cnt;
    const at = (s, u) => F.at(s, u, {});
    const add = (zone, s, u, o = {}) => {
      const p0 = at(s, u);
      const p = { zone, x: p0.x, z: p0.z, yaw: o.yaw ?? (R() < 0.5 ? Math.atan2(p0.tx, p0.tz) : Math.atan2(-p0.tx, -p0.tz)), mode: 'stand', spd: 0, v: o.v ?? rr(1.15, 1.6), timer: rr(0, 6), path: [], hp: 3, chunk: k, fi: p0.i, ...o };
      list.push(p); return p;
    };
    const man = () => pick(MEN), woman = () => pick(WOMEN);
    const couple = (zone, s, u, o = {}) => {
      const a = add(zone, s, u, { tpl: man(), v: rr(1.0, 1.25), ...o });
      const b = add('follow', s + 0.5, u, { tpl: woman(), lead: a, side: 1, yaw: a.yaw, mode: a.mode === 'sit' ? 'sit' : 'follow', act: a.act, timer: 1e9, ar: a.ar, b: a.b, y: a.mode === 'sit' ? a.y : undefined });
      a.mate = b; return a;
    };
    const family = (zone, s, u, o = {}) => {
      const a = couple(zone, s, u, { v: rr(0.9, 1.1), ...o }); a.fam = 1;   // no children in the crowd
    };
    const group = (s, u, n, o = {}) => {
      const p0 = at(s, u), G = { x: p0.x, z: p0.z, mem: [], spk: 0, t: rr(1, 5), sit: !!o.sit, chunk: k }; const a0 = rr(0, 6.28);
      for (let j = 0; j < n; j++) {
        const a = a0 + j / n * 6.28 + rr(-0.25, 0.25), r = (o.sit ? 0.8 : 0.58) + rr(0, 0.15) + n * 0.04;
        const q = { zone: 'group', x: G.x + Math.cos(a) * r, z: G.z + Math.sin(a) * r, G, mode: o.sit ? 'sit' : 'stand', timer: 1e9, act: o.sit ? 'sitG' : 'idle', tpl: R() < (o.mixed ?? 0.3) ? woman() : man(), spd: 0, v: rr(1.15, 1.6), path: [], hp: 3, chunk: k, fi: p0.i, ...o.p };
        q.look = q.yaw = Math.atan2(G.x - q.x, G.z - q.z); q.home = { x: q.x, z: q.z }; G.mem.push(q); list.push(q);
      }
      groups.push(G); return G;
    };

    // ---- promenade ----
    const promS = () => { const s = rr(s0, s1); return prom.runAt(s) && !prom.inOpen(s, 1.5) ? s : null; };
    const hasProm = prom.runs.some((r) => r.s1 > s0 && r.s0 < s1);
    if (hasProm) {
      const b = busyAt((s0 + s1) / 2), P = { ar: 'prom' };
      // env-life: spawned for the evening peak (packed chowpati); crowd.envTick keeps home whoever is not out at this hour
      const cnt = (x) => cnt0(x * (1 + 0.8 * b));
      const lane = () => rr(LANE0, LANE1);
      let s;
      for (let n = cnt(3 + 10 * b); n-- > 0 && budget();) if ((s = promS()) !== null) add('prom', s, lane(), { mode: R() < 0.7 ? 'walk' : 'stand', ...P });
      for (let n = cnt(1 + 3.5 * b); n-- > 0 && budget();) if ((s = promS()) !== null) couple('prom', s, lane(), { mode: 'walk', ...P });
      for (let n = cnt(0.4 + 1.8 * b); n-- > 0 && budget();) if ((s = promS()) !== null) family('prom', s, lane(), { mode: 'walk', ...P });
      for (let n = cnt(0.5 + 2.2 * b); n-- > 0 && budget();) if ((s = promS()) !== null) group(s, rr(PU0 + 1.4, PU0 + 2.4), 2 + ((R() * 3) | 0), { p: P });
      for (let n = cnt(0.4 + 1.4 * b); n-- > 0 && budget();) if ((s = promS()) !== null) add('prom', s, rr(LANE0, PU1 - 1.4), { mode: 'stand', phone: 1, act: pick(['phone', 'pace', 'phoneI']), timer: rr(15, 60), ...P });
      for (let n = cnt(1 + 3.5 * b); n-- > 0 && budget();) if ((s = promS()) !== null) {
        const ry = this.riverYaw(s);
        for (let j = 0, m = 1 + ((R() * 3) | 0); j < m; j++) { const lean = R() < 0.4; add('rail', s + j * 0.62, lean ? RAIL_STAND + 0.12 : RAIL_STAND - R() * 0.25, { yaw: lean ? ry : ry + rr(-0.35, 0.35), act: lean ? 'rail' : 'idle', timer: rr(6, 40), ...P }); }
      }
      for (let n = cnt(0.5 + 1.5 * b); n-- > 0 && budget();) if ((s = promS()) !== null) couple('rail', s, RAIL_STAND - 0.1, { yaw: this.riverYaw(s), timer: rr(10, 50), ...P });
      if (b > 0.5 && budget() && (s = promS()) !== null) {
        const ry = this.riverYaw(s);
        add('rail', s, RAIL_STAND - 0.45, { yaw: ry - 1.12, look: ry - 1.12, tpl: TEEN, act: 'selfie', timer: rr(14, 36), ...P });
        add('rail', s + 0.64, RAIL_STAND - 0.85, { yaw: ry - 0.95, look: ry - 0.95, tpl: TEEN, act: 'idle', timer: rr(15, 43), ...P });
        add('rail', s - 0.65, RAIL_STAND - 0.8, { yaw: ry - 1.2, look: ry - 1.2, tpl: 4, act: 'idle', timer: rr(12, 40), ...P });
      }
      if (R() < 0.5 * D && budget() && (s = promS()) !== null) add('jog', s, rr(LANE0, LANE1), { v: rr(3.1, 3.7), mode: 'walk', ...P });
      // env-life: the dawn joggers and walkers (only out in the morning: crowd.hourMix keeps them home otherwise)
      for (let n = cnt(1 + 2 * b); n-- > 0 && budget();) if ((s = promS()) !== null) add('jog', s, rr(LANE0, LANE1), { v: rr(2.8, 3.6), mode: 'walk', ...P });
      // benches: couples and singles sitting, facing the walk
      for (const bn of prom.benches) {
        if (bn.s < s0 || bn.s >= s1 || R() > (0.25 + 0.6 * b) * D || !budget()) continue;
        const seatY = PY + 0.45 - SEAT, sx = (d) => bn.s + d;
        const o = { yaw: bn.yaw, look: bn.yaw, mode: 'sit', y: seatY, timer: rr(30, 140), ...P };
        if (R() < 0.5) {
          const a = add('bench', sx(-0.42), PU1 - 1.0, { ...o, act: 'sitC', tpl: man() });
          // the mate gets up a moment after the lead, then follows (zone 'follow')
          a.mate = add('follow', sx(0.42), PU1 - 1.0, { ...o, act: 'sitC', tpl: woman(), lead: a, side: 1, timer: o.timer + 0.4 });
        } else add('bench', sx(rr(-0.5, 0.5)), PU1 - 1.0, { ...o, act: pick(['sitC', 'sitI']), tpl: R() < 0.7 ? man() : woman() });
      }
    }
    // ---- thelas: keeper + customers ----
    for (const st of this.P.stalls) {
      if (st.s < s0 || st.s >= s1 || !budget()) continue;
      const P = st.kind === 'prom' ? { ar: 'prom' } : st.kind === 'band' ? { ar: 'band', b: st.band } : { ar: 'ghat', g: st.ghat.g };
      const kp = st.chow ? stallLocal(st, 0.58, rr(-0.45, 0.45)) : local(st, 1.26, -0.77);
      const keeper = { zone: 'keeper', x: kp.x, z: kp.z, yaw: st.face + Math.PI, face: st.face + Math.PI, act: 'serve', timer: rr(3, 12), mode: 'stand', spd: 0, v: 1.2, path: [], hp: 3, chunk: k, fi: F.near(kp.x, kp.z, -1, this._f).i, tpl: man(), home: { x: kp.x, z: kp.z }, ...P };
      list.push(keeper);
      const nc = st.chow ? 0.3 + 1.1 * (st.kind === 'prom' ? busyAt(st.s) : 0.6) : 1 + 2.5 * (st.kind === 'prom' ? busyAt(st.s) : 0.8);
      for (let j = 0, n = cnt(nc); j < n && budget(); j++) {
        const q = local(st, -rr(st.chow ? 1.2 : 1.4, st.chow ? 2.2 : 2.5), rr(-1.1, 1.1));
        list.push({ zone: 'stall', x: q.x, z: q.z, yaw: st.face + rr(-0.5, 0.5), face: st.face, timer: rr(2, 20), mode: 'stand', spd: 0, v: rr(1.1, 1.5), path: [], hp: 3, chunk: k, fi: keeper.fi, keeper, ...P });
      }
    }
    // ---- digha2: people on the plastic chairs of the seating bays, balloon sellers ----
    for (const ch of this.P.chairs || []) {
      if (ch.s < s0 || ch.s >= s1 || R() > 0.2 + 0.4 * busyAt(ch.s) || !budget()) continue;
      list.push({ zone: 'chair', x: ch.x, z: ch.z, y: PY + 0.44 - SEAT, yaw: ch.face, look: ch.face, mode: 'sit', act: R() < 0.6 ? 'sitC' : 'sitI', timer: rr(40, 160), spd: 0, v: rr(1.1, 1.4), path: [], hp: 3, chunk: k, fi: F.near(ch.x, ch.z, -1, this._f).i, ar: 'prom', tpl: R() < 0.35 ? woman() : man() });
    }
    for (const b of this.P.sellers || []) {
      if (b.s < s0 || b.s >= s1 || !budget()) continue;
      const a = F.at(b.s + 0.45, b.u, {});
      list.push({ zone: 'keeper', x: a.x, z: a.z, yaw: a.yaw + Math.PI, face: a.yaw + Math.PI, act: 'idle', timer: rr(3, 12), mode: 'stand', spd: 0, v: 1.2, path: [], hp: 3, chunk: k, fi: a.i, tpl: man(), home: { x: a.x, z: a.z }, ar: 'prom' });
    }
    // ---- donut spectators ----
    for (const d of this.P.drift) {
      if (d.s < s0 || d.s >= s1) continue;
      for (let j = 0, n = cnt(18); j < n && budget(); j++) {
        const a = rr(0, Math.PI * 2), r = d.r + rr(5, 9), x = d.x + Math.cos(a) * r, z = d.z + Math.sin(a) * r;
        const f = this.F.near(x, z, -1, {});
        list.push({ zone: 'watch', x, z, d, yaw: Math.atan2(-Math.cos(a), -Math.sin(a)), timer: rr(3, 20), mode: 'stand', spd: 0, v: rr(1.15, 1.6), path: [], hp: 3, chunk: k, fi: f.i, ar: 'band', b: d.band });
      }
    }
    // ---- river bands (Digha bank, Gandhi Ghat) ----
    for (const B of this.P.bands) {
      const a0 = Math.max(s0, B.s0 + 2), a1 = Math.min(s1, B.s1 - 2);
      if (a1 - a0 < 4) continue;
      const fr = (a1 - a0) / CH * B.busy, P = { ar: 'band', b: B };
      const pos = (lo0 = 2, hi0 = 4) => {
        for (let tries = 0; tries < 6; tries++) {
          const s = rr(a0, a1), [lo, hi] = this.P.bandU(B, s);
          if (hi - lo < lo0 + hi0 + 1) continue;
          const u = rr(lo + lo0, hi - hi0), p = at(s, u);
          if (this.P.drift.some((d) => Math.hypot(d.x - p.x, d.z - p.z) < d.r + 4.5) || this.W.inHouse(p.x, p.z)) continue;
          return [s, u];
        }
        return null;
      };
      let q;
      for (let n = cnt(6 * fr); n-- > 0 && budget();) if ((q = pos())) add('sand', q[0], q[1], { mode: R() < 0.6 ? 'walk' : 'stand', yaw: rr(-3, 3), ...P });
      for (let n = cnt(3 * fr); n-- > 0 && budget();) if ((q = pos())) couple('sand', q[0], q[1], { mode: 'walk', ...P });
      for (let n = cnt(1.5 * fr); n-- > 0 && budget();) if ((q = pos())) family('sand', q[0], q[1], { mode: 'walk', ...P });
      for (let n = cnt(2.5 * fr); n-- > 0 && budget();) if ((q = pos(5, 3))) couple('sandsit', q[0], q[1], { mode: 'sit', act: 'sitG', yaw: this.riverYaw(q[0]) + rr(-0.3, 0.3), timer: 1e9, ...P });
      for (let n = cnt(2 * fr); n-- > 0 && budget();) if ((q = pos())) group(q[0], q[1], 3 + ((R() * 3) | 0), { sit: true, p: P });
      for (let n = cnt(1.5 * fr); n-- > 0 && budget();) if ((q = pos())) group(q[0], q[1], 2 + ((R() * 3) | 0), { p: P });
      for (let n = cnt(1.5 * fr); n-- > 0 && budget();) if ((q = pos())) add('sand', q[0], q[1], { mode: 'stand', phone: 1, act: pick(['phone', 'pace', 'phoneI', 'crouch']), timer: rr(15, 50), ...P });
      for (let n = cnt(5 * fr); n-- > 0 && budget();) {
        const s = rr(a0, a1), [lo, hi] = this.P.bandU(B, s); if (hi - lo < 4) continue;
        add('water', s, hi - rr(0, 1.2), { yaw: this.riverYaw(s) + rr(-0.4, 0.4), timer: rr(5, 30), ...P });
      }
    }
    // ---- ghat steps ----
    for (const q of this.P.ghats) {
      if (q.s < s0 || q.s >= s1) continue;
      const g = q.g, gy = Math.atan2(g.fx, g.fz), P = { ar: 'ghat', g };
      const gp = (d, w) => ({ x: g.ex + g.fx * d + g.ux * w, z: g.ez + g.fz * d + g.uz * w });
      for (let j = 0; j < cnt(34) && budget(); j++) {
        const st = (R() * Math.max(1, g.STEPS - 2)) | 0, w = rr(-g.W / 2 + 1.5, g.W / 2 - 1.5);
        if (g.kind === 'elevated' && R() < 0.5) {   // on the platform by the viaduct
          const p = gp(rr(g.dMin, -1.5), w); list.push({ zone: 'ghat', ...p, yaw: gy + rr(-0.8, 0.8), timer: rr(4, 40), mode: 'stand', spd: 0, v: 1.2, path: [], hp: 3, chunk: k, fi: q.i, ...P });
        } else if (R() < 0.6) {
          const p = gp((st + 0.6) * g.RUN, w);
          list.push({ zone: 'ghat', ...p, yaw: gy + rr(-0.35, 0.35), mode: 'sit', act: R() < 0.65 ? 'sitC' : 'sitI', y: (this.W.groundAt(p.x, p.z) ?? 0) - SEAT + 0.42, timer: rr(25, 120), spd: 0, v: 1.2, path: [], hp: 3, chunk: k, fi: q.i, ...P });
        } else { const p = gp((st + 0.5) * g.RUN, w); list.push({ zone: 'ghat', ...p, yaw: gy + rr(-0.5, 0.5), timer: rr(4, 40), mode: 'stand', spd: 0, v: 1.2, path: [], hp: 3, chunk: k, fi: q.i, ...P }); }
      }
    }

    // ---- finish: defaults, then nudge people off furniture and off each other ----
    for (const p of list) {
      p.stateKey = 'person:' + k + ':' + p.zone + ':' + Math.round(p.x*10) + ':' + Math.round(p.z*10);
      c.initPerson(p, W);
    }
    const placed = [];
    for (const p of [...list].sort((a, b) => (a.mode === 'sit' ? 0 : 1) - (b.mode === 'sit' ? 0 : 1))) {
      if (p.mode !== 'sit' && p.zone !== 'follow') {
        const x0 = p.x, z0 = p.z, a = F.at(F.near(x0, z0, p.fi, this._f).s, 0, this._a), tx = a.tx, tz = a.tz;
        for (let j = 0; j < 14; j++) {
          const d = 0.75 * Math.ceil(j / 2) * (j % 2 ? 1 : -1);
          p.x = x0 + tx * d; p.z = z0 + tz * d;
          if (W.near(p.z).some((w) => circleOBB(p.x, p.z, 0.43, w))) continue;
          if (placed.some((q) => Math.abs(q.y - p.y) < 0.85 && Math.hypot(q.x - p.x, q.z - p.z) < 0.7)) continue;
          break;
        }
        if (p.home) { p.home.x += p.x - x0; p.home.z += p.z - z0; }
        if (p.x !== x0 || p.z !== z0) p.y = W.heightAt(p.x, p.z, p.y);
      }
      placed.push(p);
    }
    for (const p of list) {
      const saved = W.state.get(p.stateKey);
      if (!saved) continue;
      p.hp = saved.hp; p.x = saved.x; p.y = saved.y; p.z = saved.z; p.yaw = saved.yaw;
      if (saved.down) { p.mode = 'down'; p.timer = 2; }
    }
    c.people.push(...list); c.groups.push(...groups);
    c.envFresh = true;   // env-life: crowd.envTick decides who of them is out at this hour before they are drawn
  }

  // ---------- zones ----------
  areaOf(p) { const q = p.zone === 'follow' && p.lead ? p.lead : p; return q; }
  clamp(p) {
    if (p.cityWalk) { this.cityWalkers.constrain(p); return; }
    if (p.mode === 'sit' || p.zone === 'road') return;
    const q = this.areaOf(p), F = this.F, f = F.near(p.x, p.z, p.fi, this._f);
    if (f.i < 0) return;
    p.fi = f.i;
    let ar = q.ar;
    if (ar === 'stairs' && q.zone !== 'stairs') ar = q.ar = q.zone === 'sand' || q.zone === 'water' ? 'band' : 'prom';
    let s = f.s, u = f.u, ch = false;
    if (ar === 'prom') {
      const run = this.prom.runAt(s) || this.prom.runs.reduce((a, r) => (Math.min(Math.abs(r.s0 - s), Math.abs(r.s1 - s)) < Math.min(Math.abs(a.s0 - s), Math.abs(a.s1 - s)) ? r : a));
      if (s < run.s0 + 1) { s = run.s0 + 1; ch = true; } else if (s > run.s1 - 1) { s = run.s1 - 1; ch = true; }
      if (u < PU0 + 0.35) { u = PU0 + 0.35; ch = true; } else if (u > PU1 - LEDGE - 0.25) { u = PU1 - LEDGE - 0.25; ch = true; }
    } else if (ar === 'stairs') {
      const st = q.st, h = STAIR_W / 2 - 0.4;
      if (u > PU1 - LEDGE - 0.5 && u < STAIR_END + 1.5) { if (s < st.s - h) { s = st.s - h; ch = true; } else if (s > st.s + h) { s = st.s + h; ch = true; } }
      if (u < PU0 + 0.35) { u = PU0 + 0.35; ch = true; }
    } else if (ar === 'band') {
      const B = q.b; if (!B) return;
      if (s < B.s0 + 1) { s = B.s0 + 1; ch = true; } else if (s > B.s1 - 1) { s = B.s1 - 1; ch = true; }
      const [lo, hi] = this.P.bandU(B, s);
      if (u < lo) { u = lo; ch = true; } else if (u > hi) { u = hi; ch = true; }
    } else if (ar === 'ghat') {
      const g = q.g; if (!g) return;
      const dx = p.x - g.ex, dz = p.z - g.ez; let d = dx * g.fx + dz * g.fz, w = dx * g.ux + dz * g.uz, c2 = false;
      const wm = g.W / 2 - 0.6; if (w > wm) { w = wm; c2 = true; } else if (w < -wm) { w = -wm; c2 = true; }
      if (d > g.dMax) { d = g.dMax; c2 = true; } else if (d < g.dMin) { d = g.dMin; c2 = true; }
      if (c2) { p.x = g.ex + g.fx * d + g.ux * w; p.z = g.ez + g.fz * d + g.uz * w; }
      return;
    }
    if (ch) { const a = F.at(s, u, this._a); p.x = a.x; p.z = a.z; }
    if (ar === 'band' && p.zone !== 'watch') {
      for (const d of this.P.drift) {
        const dx = p.x - d.x, dz = p.z - d.z, r = d.r + 4.5, l = Math.hypot(dx, dz);
        if (l < r && l > 0.01) { p.x = d.x + dx / l * r; p.z = d.z + dz / l * r; if (p.mode === 'walk') p.path.length = 0; }
      }
    }
  }
  toRail(p) {
    const f = this.F.near(p.x, p.z, p.fi, this._f); if (f.i < 0) return;
    p.look = this.riverYaw(f.s);
    if (p.ar === 'prom') { const a = this.F.at(f.s, RAIL_STAND + 0.12, this._a); p.x = a.x; p.z = a.z; }
  }
  standY(p) { return (this.W.walkAt || this.W.heightAt)(p.x, p.z, p.y); }

  // promenade walk from s to s2 in 20 m legs at lane u (keeps the path on the curve)
  promPath(s, s2, u) {
    const out = [], n = Math.max(1, Math.ceil(Math.abs(s2 - s) / 20));
    for (let j = 1; j <= n; j++) { const a = this.F.at(s + (s2 - s) * j / n, u, {}); out.push({ x: a.x, z: a.z }); }
    return out;
  }
  decide(p, { go, stand }) {
    if (p.cityWalk) {
      this.cityWalkers.decide(p, { go, stand }, this.R);
      return true;
    }
    const F = this.F, rr = (a, b) => this.rr(a, b), R = () => this.R();
    const f = F.near(p.x, p.z, p.fi, {}); if (f.i < 0) return false;
    p.fi = f.i;
    const pt = (s, u) => { const a = F.at(s, u, {}); return { x: a.x, z: a.z }; };
    const dirOf = () => (Math.cos(p.yaw - this.roadYaw(f.s)) >= 0 ? 1 : -1);
    switch (p.zone) {
      case 'bench': p.zone = 'prom'; return this.decide(p, { go, stand });
      case 'chair': p.zone = 'stall'; p.face = p.yaw; return this.decide(p, { go, stand });   // digha2: got up, hangs about the stalls
      case 'prom': {
        const st = this.prom.stairs.find((q) => Math.abs(q.s - f.s) < 70 && q.band);
        if (st && R() < 0.18) {
          const ds = rr(-0.6, 0.6), [lo, hi] = this.P.bandU(st.band, st.s);
          p.zone = 'stairs'; p.ar = 'stairs'; p.st = st; p.b = st.band; p.after = 'sand';
          go([pt(st.s + ds, PU1 - LEDGE - 0.6), pt(st.s + ds, PU1 + 0.4), pt(st.s + ds, STAIR_END + 1.6), pt(st.s + rr(-20, 20), Math.min(hi - 3, lo + rr(4, 25)))]);
          return true;
        }
        if (R() < 0.35) { stand(2, 9, R() < 0.5 ? this.riverYaw(f.s) : p.yaw); return true; }
        const run = this.prom.runAt(f.s); if (!run) { stand(3, 8); return true; }
        const dir = R() < 0.8 ? dirOf() : -dirOf();
        const s2 = Math.max(run.s0 + 4, Math.min(run.s1 - 4, f.s + dir * rr(15, 70)));
        go(this.promPath(f.s, s2, rr(LANE0, LANE1)));
        return true;
      }
      case 'rail':
        if (R() < 0.75) { stand(8, 40, this.riverYaw(f.s) + rr(-0.4, 0.4)); return true; }
        go([pt(f.s + rr(-8, 8), RAIL_STAND - 0.1)]); return true;
      case 'jog': {
        const run = this.prom.runAt(f.s); if (!run) { stand(2, 5); return true; }
        let s2 = f.s + dirOf() * 200;
        if (s2 > run.s1 - 5 || s2 < run.s0 + 5) s2 = f.s - dirOf() * 200;
        go(this.promPath(f.s, Math.max(run.s0 + 5, Math.min(run.s1 - 5, s2)), rr(LANE0, LANE1))); return true;
      }
      case 'stall':
        if (R() < 0.8) { stand(4, 18, p.face + rr(-0.5, 0.5)); return true; }
        go([{ x: p.x + rr(-0.6, 0.6), z: p.z + rr(-0.6, 0.6) }]); return true;
      case 'keeper':
        if (p.home && Math.hypot(p.home.x - p.x, p.home.z - p.z) > 0.6) { go([{ x: p.home.x, z: p.home.z }]); return true; }
        p.mode = 'stand'; p.act = p.lastServed ? (R() < 0.55 ? 'talkI' : 'idle') : 'serve';
        p.lastServed = p.act === 'serve'; p.timer = rr(2.5, 7); p.look = p.face + rr(-0.22, 0.22);
        return true;
      case 'stairs':   // reached the end of a stair walk without a follow-up zone
        p.zone = f.u > STAIR_END ? 'sand' : 'prom'; p.ar = p.zone === 'sand' ? 'band' : 'prom';
        stand(1, 3); return true;
      case 'sand': {
        const B = p.b; if (!B) { stand(3, 9); return true; }
        const r = R(), [lo, hi] = this.P.bandU(B, f.s);
        if (r < 0.1 && B.stairs.length) {
          const st = B.stairs.reduce((a, b) => (Math.abs(b.s - f.s) < Math.abs(a.s - f.s) ? b : a)), ds = rr(-0.6, 0.6);
          p.zone = 'stairs'; p.ar = 'stairs'; p.st = st; p.after = 'prom';
          go([pt(st.s + ds, STAIR_END + 1.6), pt(st.s + ds, PU1 + 0.3), pt(st.s + ds, PU1 - LEDGE - 0.7), pt(st.s + rr(-10, 10), rr(LANE0, LANE1))]);
          return true;
        }
        if (r < 0.22) { go([pt(f.s + rr(-15, 15), hi - rr(0, 1))]); p.after = 'water'; return true; }
        if (r < 0.45) { stand(3, 14, rr(-3, 3)); return true; }
        const s2 = Math.max(B.s0 + 3, Math.min(B.s1 - 3, f.s + rr(-30, 30))), [l2, h2] = this.P.bandU(B, s2);
        go([pt(s2, Math.max(l2 + 1, Math.min(h2 - 3, f.u + rr(-35, 35))))]); return true;
      }
      case 'water':
        if (R() < 0.8) { stand(6, 30, this.riverYaw(f.s) + rr(-0.5, 0.5)); return true; }
        p.zone = 'sand'; { const [lo, hi] = p.b ? this.P.bandU(p.b, f.s) : [f.u - 10, f.u]; go([pt(f.s + rr(-20, 20), Math.max(lo + 1, hi - rr(8, 30)))]); }
        return true;
      case 'kid': {
        if (R() < 0.25) { stand(1, 4, rr(-3, 3)); return true; }
        const B = p.b; if (!B) { stand(2, 5); return true; }
        const s2 = Math.max(B.s0 + 4, Math.min(B.s1 - 4, f.s + rr(-25, 25))), [l2, h2] = this.P.bandU(B, s2);
        go([pt(s2, Math.max(l2 + 3, Math.min(h2 - 3, f.u + rr(-25, 25))))]); return true;
      }
      case 'ghat': {
        const g = p.g; if (!g) { stand(5, 20); return true; }
        const gy = Math.atan2(g.fx, g.fz);
        if (R() < 0.2) {
          const d = rr(g.go[0], g.go[1]), w = Math.max(-g.W / 2 + 1, Math.min(g.W / 2 - 1, (p.x - g.ex) * g.ux + (p.z - g.ez) * g.uz + rr(-4, 4)));
          go([{ x: g.ex + g.fx * d + g.ux * w, z: g.ez + g.fz * d + g.uz * w }]); return true;
        }
        stand(6, 30, gy + rr(-0.5, 0.5)); return true;
      }
      case 'road': {
        // dragged out of a vehicle: off the carriageway to the promenade, or to the shoulder and wait
        const r = this.W.index.query(p.x, p.z, 30, -1, {});
        if (r && r.ci === 0 && this.prom.runAt(f.s) && p.y > -2) { p.after = 'prom'; p.ar = 'prom'; go([pt(f.s + rr(-3, 3), PU0 + rr(0.8, 2.2))], rr(1.3, 1.6)); return true; }
        if (r && !p.toShoulder) {
          p.toShoulder = true;
          const Fc = r.ci === 0 ? F : this.P.Fw, g = Fc.near(p.x, p.z, -1, {}), a = Fc.at(g.s, 6.5, {});
          go([{ x: a.x, z: a.z }], rr(1.3, 1.6)); return true;
        }
        stand(4, 9); return true;
      }
    }
    return false;
  }
}
