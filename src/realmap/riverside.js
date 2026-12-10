// [real-river] The river side of the real-scale map: stone-pitched embankment slope, ghats at their real
// positions (stairs from the road down to the sand / water, gates, chhatris, the Gandhi Ghat aarti
// platforms), the sandy floodplain and diara with seasonal fields, the Ganga channel bed, kans grass,
// the far bank's tree line, country boats and the sand that blows onto the road at Digha.
// Heights live in a 10 m grid (river-model.js) that replaces the 20 m Terrain in the river region, so
// everything here is walkable through terrain.at / groundAt.
import * as THREE from 'three';
import { A, pbrTop } from '../core/assets.js';
import * as TX from '../core/tex.js';
import { countryBoat, naavMaterial, naavBoatman, NAAV_DRAFT } from '../world/patna-props.js';   // [rx-water]
import { buildRiverLife } from './river-life.js';   // [rx-water]
import { tintPatch } from '../core/geo.js';   // [rx-water]
import { WET, WU, waterY as liveWaterY } from '../env/wet.js';   // [wet] seasonal level, rain-soaked sand
import { box, cyl, paint, merge, rng } from '../core/geo.js';
import { Tiles } from './batch.js';
import { GROUND, WATER_Y, CW_OUT, PARAPET } from './data.js';
import { RiverModel, G2 } from './river-model.js';
import { splatMaterial, pitchingMaterial as stonePitching, NOISE_GLSL } from '../render/ground-pbr.js';   // [rx-ground]
import { impostorCard, impostorMaterial, treeMatrix, pickSpecies, speciesTint } from './trees.js';   // [rx-ground]
import { promenadeAt, PU1 as PROM_U1, PY as PROM_Y, BANK_TOP, LEDGE as PROM_LEDGE } from './promenade.js';   // real-life

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const LON_M = 111320 * Math.cos(25.62 * Math.PI / 180);   // metres per degree east at lat0 (data.js frame)

// Ghats missing from the OSM extract: placed on the riverfront at their known longitude (approximate).
const EXTRA_GHATS = [
  { n: 'Bans Ghat', hi: 'बांस घाट', lon: 85.1290 },
  { n: 'Collectorate Ghat', hi: 'कलेक्टरेट घाट', lon: 85.1430 },
  { n: 'Kali Ghat', hi: 'काली घाट', lon: 85.1640 },
  { n: 'Gandhi Ghat', hi: 'गांधी घाट', lon: 85.1735, aarti: true },
  { n: 'Mahendru Ghat', hi: 'महेन्द्रू घाट', lon: 85.1815 },
];
const RENAME = { 'Ganga Ghat entranvr': ['LCT Ghat', 'एल.सी.टी. घाट'], Gaighat: ['Gai Ghat', 'गाय घाट'], 'Digha Ghat': ['Digha Ghat', 'दीघा घाट'], 'Dhobi Ghat': ['Dhobi Ghat', 'धोबी घाट'] };

// at-grade ghat: landing behind the parapet gap, then 40 steps down the 1:2 embankment
const AG = { UL: PARAPET + 0.15 + 2.5, N: 40, RUN: 0.5, Y0: 0.02, YB: -9.88, LAND: 6 };
AG.RISE = (AG.Y0 - AG.YB) / AG.N; AG.UB = AG.UL + AG.N * AG.RUN;
// ghat under the viaduct: platform at ground level from under the deck, then broad steps into the water
const EV = { U0: -8, U1: 16, N: 12, RUN: 1.1, RISE: 0.34, Y: GROUND + 0.3 };

// Snap the ghats onto the river side of the river-side carriageway.
// blocked(x, z): a ramp or street passes there. A ghat stays at its mapped place and is shaped round a road that
// runs along the foot of the bank (LCT Ghat at the Bans Ghat ramp's foot, Gai Ghat by its lane): `uMax` is where
// the road starts, out from the road edge; the flight ends there (steeper, without the sand landing) and a
// platform by the viaduct stops short of it. Only a ghat whose steps cannot fit at all moves, at most 60 m, and
// as a last resort to the nearest fully clear spot.
const MIN_RUN = 0.26;   // steepest at-grade flight (40 treads of 26 cm)
export function ghatSites(poiGhats, eb, blocked = () => false) {
  const out = [];
  const reach = (i) => (eb.b[i] === 1 ? 80 : 38);
  // first distance out from the road where a ramp / street crosses the ghat's width (Infinity = clear)
  const firstBlock = (i) => {
    const W = (eb.b[i] === 1 ? 44 : 14) / 2 + 1.5;
    for (let u = PARAPET + 1; u <= reach(i); u += 0.5) for (let w = -W; w <= W; w += 1.5) if (blocked(eb.x[i] + eb.nx[i] * u + eb.tx[i] * w, eb.z[i] + eb.nz[i] * u + eb.tz[i] * w)) return u;
    return Infinity;
  };
  const clear = (i) => {
    const W = (eb.b[i] === 1 ? 44 : 14) / 2 + 1.5;
    for (let u = PARAPET + 1; u <= reach(i); u += 3) for (let w = -W; w <= W; w += 3) if (blocked(eb.x[i] + eb.nx[i] * u + eb.tx[i] * w, eb.z[i] + eb.nz[i] * u + eb.tz[i] * w)) return false;
    return true;
  };
  // the shortest ghat that still works there: an at-grade flight at its steepest, a platform with two steps
  const fits = (i) => firstBlock(i) >= (eb.b[i] === 1 ? 20 : (promenadeAt(eb, i) ? PROM_U1 : AG.UL) + AG.N * MIN_RUN - 0.5);
  const add = (n, hi, i, extra = {}) => {
    i = Math.max(6, Math.min(eb.n - 7, i));
    if (!fits(i)) {
      let best = -1;
      for (let k = 1; best < 0; k++) {   // within 60 m of the mapped place
        const ahead = i + k < eb.n - 7 && eb.s[i + k] - eb.s[i] <= 60, back = i - k > 6 && eb.s[i] - eb.s[i - k] <= 60;
        if (!ahead && !back) break;
        for (const j of [i + k, i - k]) if (best < 0 && (j > i ? ahead : back) && eb.b[j] === eb.b[i] && fits(j)) best = j;
      }
      for (const lim of [150, 400]) {
        if (best >= 0) break;
        for (let k = 1; best < 0; k++) {
          const ahead = i + k < eb.n - 7 && eb.s[i + k] - eb.s[i] <= lim, back = i - k > 6 && eb.s[i] - eb.s[i - k] <= lim;
          if (!ahead && !back) break;
          for (const j of [i + k, i - k]) if (best < 0 && (j > i ? ahead : back) && eb.b[j] === eb.b[i] && clear(j)) best = j;
        }
        if (best >= 0) break;
      }
      if (best >= 0) i = best;
      // nowhere near has room for a flight: no ghat there (a gate onto steps that cannot fit would open the
      // parapet onto a sheer drop or leave an opening with nothing behind it)
      if (eb.b[i] !== 1 && !fits(i)) return;
    }
    const uMax = firstBlock(i);
    if (i < 30 || i > eb.n - 30) return;                     // beyond the road ends (turnaround pads)
    if (out.some((o) => Math.abs(o.s - eb.s[i]) < 260)) return;
    const elevated = eb.b[i] === 1;
    const W = extra.aarti ? 70 : elevated ? 44 : 14;
    out.push({ n, hi, i, s: eb.s[i], ox: eb.x[i], oz: eb.z[i], nx: eb.nx[i], nz: eb.nz[i], tx: eb.tx[i], tz: eb.tz[i], elevated, W, uMax, ...extra,
      x: eb.x[i] + eb.nx[i] * 20, z: eb.z[i] + eb.nz[i] * 20 });
  };
  for (const g of poiGhats) {
    if (!RENAME[g.n] && !/patna ghat/i.test(g.n)) continue;   // skip the railway line / the ghat west of the road end
    let bi = 0, bd = Infinity;
    for (let i = 0; i < eb.n; i++) { const d = (eb.x[i] - g.x) ** 2 + (eb.z[i] - g.z) ** 2; if (d < bd) { bd = d; bi = i; } }
    const [n, hi] = RENAME[g.n] || [g.n, g.hi || g.n];
    add(n, hi, bi, { osm: true });
  }
  for (const g of EXTRA_GHATS) {
    const z = (g.lon - 85.14) * LON_M;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < eb.n; i++) { const d = Math.abs(eb.z[i] - z); if (d < bd) { bd = d; bi = i; } }
    add(g.n, g.hi, bi, { approx: true, aarti: !!g.aarti });
  }
  out.sort((a, b) => a.s - b.s);
  return out;
}

// Options for road.js: the river-side slope is built here, and the parapet opens at the at-grade ghats.
export function riverRoadOptions(sites) {
  const ag = sites.filter((s) => !s.elevated);
  return {
    noRiverSlope: true,
    gap: (c, i) => {
      if (c.dir !== 1) return false;
      const x = (c.x[i] + c.x[i + 1]) / 2, z = (c.z[i] + c.z[i + 1]) / 2;
      return ag.some((g) => Math.abs((x - g.ox) * g.tx + (z - g.oz) * g.tz) < g.W / 2 + 2.3 && Math.abs((x - g.ox) * g.nx + (z - g.oz) * g.nz) < 30);
    },
  };
}

// ------------------------------------------------------------------------------------------------
export function buildRiverside(scene, { land, terrain, eb, sites, stream, quality = {}, R = rng(20251205), band = {} }) {
  const t0 = performance.now();
  const M = new RiverModel(land, eb);
  const { NX, NZ, H, D } = M;
  const add = (m, range) => { scene.add(m); if (range) stream.add(m, range); return m; };
  const rr = (a, b) => a + R() * (b - a);
  const local = (g, x, z) => ({ u: (x - g.ox) * g.nx + (z - g.oz) * g.nz, w: (x - g.ox) * g.tx + (z - g.oz) * g.tz });
  const P = (g, u, w, y) => [g.ox + g.nx * u + g.tx * w, y, g.oz + g.nz * u + g.tz * w];

  // ---------- carve the water up to the steps of the ghats under the viaduct ----------
  for (const g of sites) {
    if (!g.elevated) continue;
    // the platform runs out from under the viaduct to the river's edge (polygon edge straight out)
    let uw = 400;
    for (let u = 8; u < 400; u += 4) { const x = g.ox + g.nx * u, z = g.oz + g.nz * u; if (M.sample(D, x, z) > -6) { uw = u; break; } }
    // (sand in front, as at Collectorate Ghat in the dry season: a short flight down onto the sand)
    g.U0 = EV.U0; g.U1 = uw > 120 ? EV.U1 : Math.max(EV.U1, uw - 4); g.N = uw > 120 ? 2 : EV.N;
    // a road along the foot of the bank (ghatSites uMax): the platform stops short of it, two steps down onto
    // the sand, and the river is not carved up to the steps across the road
    if (g.U1 + g.N * EV.RUN > g.uMax - 0.5) { g.N = 2; g.U1 = Math.max(8, Math.min(g.U1, g.uMax - 0.5 - 2 * EV.RUN)); g.short = true; }
    // where the viaduct stands out in the river bed, the ghat is on the city bank behind it, stepping down towards the deck
    let ub = 0;
    for (let u = 0; u > -400; u -= 4) { const x = g.ox + g.nx * u, z = g.oz + g.nz * u; if (M.sample(D, x, z) < -4) { ub = u; break; } }
    if (ub < -14) { g.U0 = ub - 12; g.U1 = ub + 3; g.bank = true; }
    const r = g.W / 2 + 200;
    const i0 = Math.max(0, Math.floor((g.ox - r - M.x0) / G2)), i1 = Math.min(NX - 1, Math.ceil((g.ox + r - M.x0) / G2));
    const j0 = Math.max(0, Math.floor((g.oz - r - M.z0) / G2)), j1 = Math.min(NZ - 1, Math.ceil((g.oz + r - M.z0) / G2));
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = i * NZ + j; if (!M.R[k]) continue;
      const { u, w } = local(g, M.x0 + i * G2, M.z0 + j * G2), aw = Math.abs(w);
      if (g.bank) continue;
      if (u > g.U0 - 2 && u < g.U1 + 1 && aw < g.W / 2 + 2) { H[k] = Math.min(H[k], EV.Y - 0.15); continue; }
      if (g.short) continue;
      if (u < g.U1 - 2 || u > g.U1 + 170) continue;
      const wt = smooth(g.W / 2 + 40, g.W / 2 + 4, aw) * smooth(g.U1 + 170, g.U1 + 90, u) * smooth(-45, -12, D[k]);
      const target = WATER_Y - 0.6 - (u - g.U1) * 0.05;
      H[k] = H[k] + (Math.min(H[k], target) - H[k]) * wt;
    }
  }

  // ---------- hand the river region to the 20 m Terrain ----------
  const TNZ = terrain.nz, TNX = terrain.nx;
  const mine = new Uint8Array(TNX * TNZ);
  for (let I = 0; I + 1 < TNX; I++) for (let J = 0; J + 1 < TNZ; J++) {
    let all = 1;
    for (let a = 0; a <= 2 && all; a++) for (let b = 0; b <= 2; b++) { const i = 2 * I + a, j = 2 * J + b; if (i >= NX || j >= NZ || !M.R[i * NZ + j]) { all = 0; break; } }
    mine[I * TNZ + J] = all;
  }
  for (let I = 0; I < TNX; I++) for (let J = 0; J < TNZ; J++) {
    const i = 2 * I, j = 2 * J; if (i >= NX || j >= NZ) continue;
    const k = i * NZ + j; if (M.R[k]) terrain.h[I * TNZ + J] = H[k];
  }
  // where the coarse terrain draws a cell, the fine nodes on its edges follow its straight edges
  const TH = terrain.h;
  for (let I = 0; I + 1 < TNX; I++) for (let J = 0; J + 1 < TNZ; J++) {
    if (mine[I * TNZ + J]) continue;
    const a = TH[I * TNZ + J], b = TH[(I + 1) * TNZ + J], c = TH[I * TNZ + J + 1], d = TH[(I + 1) * TNZ + J + 1];
    const set = (i, j, v) => { if (i < NX && j < NZ) H[i * NZ + j] = v; };
    set(2 * I + 1, 2 * J, (a + b) / 2); set(2 * I + 1, 2 * J + 2, (c + d) / 2);
    set(2 * I, 2 * J + 1, (a + c) / 2); set(2 * I + 2, 2 * J + 1, (b + d) / 2);
  }
  const fineAt = (x, z) => {
    const fx = (x - M.x0) / G2, fz = (z - M.z0) / G2;
    const i = Math.max(0, Math.min(NX - 2, Math.floor(fx))), j = Math.max(0, Math.min(NZ - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - i)), tz = Math.max(0, Math.min(1, fz - j));
    const a = H[i * NZ + j], b = H[(i + 1) * NZ + j], c = H[i * NZ + j + 1], d = H[(i + 1) * NZ + j + 1];
    if (tx + tz <= 1) return a + (b - a) * tx + (c - a) * tz;
    return d + (c - d) * (1 - tx) + (b - d) * (1 - tz);
  };
  const isMine = (x, z) => {
    const I = Math.floor((x - terrain.x0) / terrain.G), J = Math.floor((z - terrain.z0) / terrain.G);
    return I >= 0 && J >= 0 && I < TNX - 1 && J < TNZ - 1 && mine[I * TNZ + J] === 1;
  };
  const baseAt = terrain.at.bind(terrain);
  terrain.at = (x, z) => (isMine(x, z) ? fineAt(x, z) : baseAt(x, z));
  const groundY = (x, z) => terrain.at(x, z);
  const wet = (x, z) => M.inR(x, z) && groundY(x, z) < liveWaterY(WATER_Y) - 0.45;   // [wet] follows the season

  // ---------- floodplain / diara / channel bed mesh (1 km tiles, 10 m grid) ----------
  const fieldMat = floodplainMaterial();
  // [rx-ground] per-vertex layer weights for the PBR splat: (sand, wet sand / silt, grass, channel mud)
  const gwAt = (x, z, d, dr, mainK) => {
    const s = d - M.beach(x, z);
    const n2 = 0.5 + 0.5 * Math.sin(x * 0.0093 + z * 0.0051 + Math.sin(z * 0.0031) * 2) * Math.sin(z * 0.0079 - x * 0.0047);
    let grass = smooth(0.55, 0.85, n2) * smooth(30, 60, dr) * smooth(-20, -60, s) * 0.6;
    grass = Math.max(grass, (mainK ? 0.25 * smooth(700, 1600, dr) : 0.8) * smooth(-30, -160, s));
    const wet = smooth(-16, -1, s), mud = smooth(1, 8, s);
    return [Math.max(0.05, 1 - grass - wet), wet, grass, mud];
  };
  // field strips run out from the embankment towards the river: the road normal, on a smooth 200 m lattice
  const BL = 200, BX = Math.ceil((land.x1 - land.x0) / BL) + 1, BZ = Math.ceil((land.z1 - land.z0) / BL) + 1, bdir = new Float32Array(BX * BZ * 2);
  for (let a = 0; a < BX; a++) for (let b = 0; b < BZ; b++) {
    const x = land.x0 + a * BL, z = land.z0 + b * BL; let bi = 0, bd = Infinity;
    for (let i = 0; i < eb.n; i += 8) { const d = (eb.x[i] - x) ** 2 + (eb.z[i] - z) ** 2; if (d < bd) { bd = d; bi = i; } }
    bdir[(a * BZ + b) * 2] = eb.nx[bi]; bdir[(a * BZ + b) * 2 + 1] = eb.nz[bi];
  }
  const gradDir = (x, z) => {
    const fa = (x - land.x0) / BL, fb = (z - land.z0) / BL, a = Math.min(BX - 2, Math.floor(fa)), b = Math.min(BZ - 2, Math.floor(fb)), ta = fa - a, tb = fb - b;
    let dx = 0, dz = 0;
    for (const [da, db, w] of [[0, 0, (1 - ta) * (1 - tb)], [1, 0, ta * (1 - tb)], [0, 1, (1 - ta) * tb], [1, 1, ta * tb]]) { const o = ((a + da) * BZ + b + db) * 2; dx += bdir[o] * w; dz += bdir[o + 1] * w; }
    const L = Math.hypot(dx, dz) || 1; return [dx / L, dz / L];
  };
  const PER = 50;   // 20 m cells per 1 km tile
  const FP_KEEP = band.floodplain ?? 3200, FP_FINE = band.floodplainFine ?? 1400;   // metres from the road (location band)
  const floodTiles = [];
  for (let TI = 0; TI * PER < TNX - 1; TI++) for (let TJ = 0; TJ * PER < TNZ - 1; TJ++) {
    const I0 = TI * PER, J0 = TJ * PER, I1 = Math.min(TNX - 1, I0 + PER), J1 = Math.min(TNZ - 1, J0 + PER);
    // Use the 20 m grid for distant tiles and omit terrain beyond the floodplain band.
    let dNear = Infinity;
    for (const a of [I0, (I0 + I1) >> 1, I1]) for (const b of [J0, (J0 + J1) >> 1, J1]) {
      dNear = Math.min(dNear, M.dRoad[Math.min(NX - 1, 2 * a) * NZ + Math.min(NZ - 1, 2 * b)]);
    }
    if (dNear < FP_KEEP) floodTiles.push({ TI, TJ, I0, J0, I1, J1, coarse: dNear > FP_FINE });
  }
  const averageEdge = (a, mid, b) => { H[mid] = (H[a] + H[b]) / 2; };
  for (const { I0, J0, I1, J1, coarse } of floodTiles) {
    if (!coarse) continue;
    // Match the entire coarse tile to its two rendered triangles per cell.
    // The fine tiles share these samples at their edges.
    for (let I = I0; I < I1; I++) for (let J = J0; J < J1; J++) {
      if (!mine[I * TNZ + J]) continue;
      const p = 2 * I * NZ + 2 * J, q = p + 2 * NZ, r = p + 2, t = q + 2;
      averageEdge(p, p + 1, r);
      averageEdge(q, q + 1, t);
      averageEdge(p, p + NZ, q);
      averageEdge(r, r + NZ, t);
      averageEdge(q, p + NZ + 1, r);
    }
  }
  let fpTris = 0;
  for (const { TI, TJ, I0, J0, I1, J1, coarse } of floodTiles) {
    const i0 = 2 * I0, j0 = 2 * J0, i1 = Math.min(NX - 1, 2 * I1), j1 = Math.min(NZ - 1, 2 * J1), Wd = j1 - j0 + 1;
    const remap = new Int32Array((i1 - i0 + 1) * Wd).fill(-1), pos = [], col = [], fld = [], idx = [];
    const vert = (i, j) => {
      const l = (i - i0) * Wd + (j - j0); if (remap[l] >= 0) return remap[l];
      const k = i * NZ + j, x = M.x0 + i * G2, z = M.z0 + j * G2, h = H[k], d = D[k], dr = M.dRoad[k];
      pos.push(x, h, z);
      col.push(...gwAt(x, z, d, dr, M.main[k]));   // [rx-ground]
      const patch = smooth(-0.2, 0.25, Math.sin(x * 0.0041 - z * 0.0023 + 0.6) * Math.sin(z * 0.0029 + x * 0.0011) + 0.15);
      const fm = smooth(-70, -150, d) * smooth(34, 60, dr) * patch;
      const [dx, dz] = fm > 0.01 ? gradDir(x, z) : [1, 0];
      fld.push(fm, dx, dz);
      return (remap[l] = pos.length / 3 - 1);
    };
    for (let I = I0; I < I1; I++) for (let J = J0; J < J1; J++) {
      if (!mine[I * TNZ + J]) continue;
      if (coarse) {
        const i = 2 * I, j = 2 * J, i2 = Math.min(i1, i + 2), j2 = Math.min(j1, j + 2);
        const p = vert(i, j), q = vert(i2, j), r = vert(i, j2), s = vert(i2, j2);
        idx.push(p, r, q, s, q, r);
        continue;
      }
      for (let a = 0; a < 2; a++) for (let b = 0; b < 2; b++) {
        const i = 2 * I + a, j = 2 * J + b;
        const p = vert(i, j), q = vert(i + 1, j), r = vert(i, j + 1), s = vert(i + 1, j + 1);
        idx.push(p, r, q, s, q, r);
      }
    }
    if (!idx.length) continue;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('gw', new THREE.Float32BufferAttribute(col, 4));   // [rx-ground] splat weights
    g.setAttribute('fld', new THREE.Float32BufferAttribute(fld, 3));
    g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeVertexNormals(); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, fieldMat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'floodplain ' + TI + ':' + TJ;
    add(m, FP_KEEP); fpTris += idx.length / 3;
  }

  // ---------- stone-pitched embankment slope on the river side ----------
  const agSites = sites.filter((s) => !s.elevated);
  const inGhat = (x, z, pad) => agSites.some((g) => { const l = local(g, x, z); return Math.abs(l.w) < g.W / 2 + pad && Math.abs(l.u) < 40; });
  // Built once the junction ramps are known (index.js calls it with their surface): a ramp that runs down the river
  // side of the embankment (Gandhi Maidan, Bans Ghat) is cut into the slope, and the pitching held at the slope's
  // level stood up to 0.9 m above the ramp's lower end. lowerAt(x, z) is the height the pitching must stay under
  // there (a ramp's asphalt less a little, rising 1:1 from its edge as a pitched cutting face), or Infinity.
  const buildPitching = (lowerAt = () => Infinity) => {
    const ST = new Tiles(500);
    const Q = (i, u, y) => [eb.x[i] + eb.nx[i] * u, y, eb.z[i] + eb.nz[i] * u];
    const u0 = PARAPET + 0.15, u1 = u0 + 20, u2 = u1 + 2.6, ROWS = 10;
    for (let i = 0; i + 1 < eb.n; i++) {
      if (eb.b[i] === 1 || eb.b[i + 1] === 1) continue;
      const j = i + 1, mx = (eb.x[i] + eb.x[j]) / 2, mz = (eb.z[i] + eb.z[j]) / 2;
      if (inGhat(mx, mz, 0.6)) continue;
      const v0 = eb.s[i] / 2.5, v1 = eb.s[j] / 2.5, up = [eb.nx[i], 2, eb.nz[i]];
      const B = ST.get(mx, mz, 'pitch');
      // real-life: where the promenade runs, the pitching starts under its outer edge (steeper, same toe)
      const pr = promenadeAt(eb, i) && promenadeAt(eb, j), ua = pr ? PROM_U1 : u0, ya = pr ? BANK_TOP : -0.4, ta = pr ? 3 : 0;
      // the slope in rows across, each corner pushed under a ramp that cuts through it
      const at = (k, f) => { const u = ua + (u1 - ua) * f, p = Q(k, u, ya + (-10.3 - ya) * f); p[1] = Math.min(p[1], lowerAt(p[0], p[2])); return p; };
      const tex = (f) => ta + (8.9 - ta) * f;
      let rows = 1;   // one quad across unless a ramp cuts this stretch
      for (let r = 0; r <= ROWS && rows === 1; r++) for (const k of [i, j]) { const f = r / ROWS, p = Q(k, ua + (u1 - ua) * f, 0); if (lowerAt(p[0], p[2]) < ya + (-10.3 - ya) * f) rows = ROWS; }
      for (let r = 0; r < rows; r++) {
        const f0 = r / rows, f1 = (r + 1) / rows;
        B.quad(at(i, f0), at(j, f0), at(j, f1), at(i, f1), up, [[tex(f0), v0], [tex(f0), v1], [tex(f1), v1], [tex(f1), v0]]);
      }
      B.quad(Q(i, u1, -10.3), Q(j, u1, -10.3), Q(j, u2, -11.6), Q(i, u2, -11.6), up, [[8.9, v0], [8.9, v1], [10.1, v1], [10.1, v0]]);
    }
    const pitchMat = stonePitching({ waterY: WATER_Y, level: WU.uWetLvl });   // [polish3] waterline follows the season   // [rx-ground] real stone pitching PBR, world-scaled
    for (const m of ST.meshes({ pitch: pitchMat })) add(m, 2600);
  };

  // ---------- ghats ----------
  const GT = new Tiles(500), props = [], boards = [];
  const cStone = new THREE.Color(0xcdbb9a), cStoneD = new THREE.Color(0xb3a283), cWall = new THREE.Color(0xc2a77f), cPlat = new THREE.Color(0xd2c4a6);
  // [polish3] uv carries (wear edge, across): x = 1 at a step's nosing / a riser's top edge, y = w / (W/2) on the
  // treads (worn smooth in the middle where people walk), 1.6 on walls; ghatStoneMaterial() reads them.
  const treads = [];
  const stepsAt = (B, g, u0, y0, N, run, rise, W) => {
    for (let k = 0; k < N; k++) {
      const y = y0 - (k + 1) * rise, a = u0 + k * run, b = a + run, c = k % 2 ? cStone : cStoneD;
      B.quad(P(g, a, -W / 2, y), P(g, a, W / 2, y), P(g, b, W / 2, y), P(g, b, -W / 2, y), [0, 1, 0], [[0, -1], [0, 1], [1, 1], [1, -1]], c);
      B.quad(P(g, a, -W / 2, y + rise), P(g, a, W / 2, y + rise), P(g, a, W / 2, y), P(g, a, -W / 2, y), [g.nx, 0, g.nz], [[1, -1], [1, 1], [0, 1], [0, -1]], cStoneD);
      treads.push({ g, a, b, y, W, k, N });
    }
    // the body of the flight is solid: a soffit just under the inner corners of the treads (seen from under the
    // bank or the deck), so the steps never read as slats with daylight between them
    const e = u0 + N * run, ya = y0 - rise - 0.25, yb = y0 - (N + 1) * rise - 0.25, dn = rise / Math.hypot(rise, run);
    B.quad(P(g, u0, -W / 2, ya), P(g, u0, W / 2, ya), P(g, e, W / 2, yb), P(g, e, -W / 2, yb), [-g.nx * dn, -run / Math.hypot(rise, run), -g.nz * dn], [[0, 1.6], [0, 1.6], [0, 1.6], [0, 1.6]], cStoneD);
  };
  const slab = (B, g, ua, ub, wa, wb, y, yb, c) => {   // box in the ghat frame (top + 4 sides)
    const h = Math.max(1, g.W / 2), top = [[0, wa / h], [0, wb / h], [0, wb / h], [0, wa / h]], side = [[1, 1.6], [1, 1.6], [0, 1.6], [0, 1.6]];
    B.quad(P(g, ua, wa, y), P(g, ua, wb, y), P(g, ub, wb, y), P(g, ub, wa, y), [0, 1, 0], top, c);
    B.quad(P(g, ua, wa, y), P(g, ua, wb, y), P(g, ua, wb, yb), P(g, ua, wa, yb), [-g.nx, 0, -g.nz], side, cStoneD);
    B.quad(P(g, ub, wa, y), P(g, ub, wb, y), P(g, ub, wb, yb), P(g, ub, wa, yb), [g.nx, 0, g.nz], side, cStoneD);
    B.quad(P(g, ua, wa, y), P(g, ub, wa, y), P(g, ub, wa, yb), P(g, ua, wa, yb), [-g.tx, 0, -g.tz], side, cStoneD);
    B.quad(P(g, ua, wb, y), P(g, ub, wb, y), P(g, ub, wb, yb), P(g, ua, wb, yb), [g.tx, 0, g.tz], side, cStoneD);
  };
  // sloping side wall (cheek) from (ua, ya) to (ub, yb) at w in [wa, wb]
  const cheek = (B, g, ua, ya, ub, yb, wa, wb, bottom) => {
    const top = [[0.6, 1.6], [0.6, 1.6], [0.6, 1.6], [0.6, 1.6]], side = [[1, 1.6], [1, 1.6], [0, 1.6], [0, 1.6]];
    B.quad(P(g, ua, wa, ya), P(g, ua, wb, ya), P(g, ub, wb, yb), P(g, ub, wa, yb), [g.nx * 0.3, 1, g.nz * 0.3], top, cWall);
    for (const w of [wa, wb]) B.quad(P(g, ua, w, ya), P(g, ub, w, yb), P(g, ub, w, bottom), P(g, ua, w, bottom), [g.tx * Math.sign(w), 0, g.tz * Math.sign(w)], side, cWall);
    B.quad(P(g, ub, wa, yb), P(g, ub, wb, yb), P(g, ub, wb, bottom), P(g, ub, wa, bottom), [g.nx, 0, g.nz], side, cWall);
  };
  const ob = (g, u, w) => ({ x: g.ox + g.nx * u + g.tx * w, z: g.oz + g.nz * u + g.tz * w });
  // Footing: the lowest ground (sand, silt or the channel bed under the water) under a ghat-frame box, less a
  // margin, so slabs, walls and plinths always reach down into the ground at every river level, never hover.
  const footY = (g, ua, ub, wa, wb, yb) => {
    let m = Infinity;
    const nu = Math.max(1, Math.ceil(Math.abs(ub - ua) / 2)), nw = Math.max(1, Math.ceil(Math.abs(wb - wa) / 2));
    for (let a = 0; a <= nu; a++) for (let b = 0; b <= nw; b++) { const o = ob(g, ua + (ub - ua) * a / nu, wa + (wb - wa) * b / nw); m = Math.min(m, groundY(o.x, o.z)); }
    return Math.min(yb, m - 0.4);
  };
  // a square plinth from the ground up to y (props standing on the sand beside the landing)
  const plinth = (x, z, half, y, col) => {
    let m = Infinity;
    for (const a of [-1, 0, 1]) for (const b of [-1, 0, 1]) m = Math.min(m, groundY(x + a * half, z + b * half));
    if (m < y - 0.02) props.push(paint(box(half * 2, y - m + 0.4, half * 2, x, (y + m - 0.4) / 2, z), col));
  };
  const yawOf = (g) => Math.atan2(g.nx, g.nz);
  const chhatri = (g, u, w, y, s = 1) => {
    const { x, z } = ob(g, u, w), parts = [];
    plinth(x, z, 1.7 * s, y, 0xc9b08a);
    parts.push(paint(box(3.4 * s, 0.5, 3.4 * s, x, y + 0.25, z), 0xc9b08a));
    for (const a of [-1, 1]) for (const b of [-1, 1]) parts.push(paint(cyl(0.13 * s, 0.16 * s, 2.5 * s, 8, x + a * 1.3 * s, y + 0.5 + 1.25 * s, z + b * 1.3 * s), 0xeee4d0));
    parts.push(paint(box(3.3 * s, 0.28 * s, 3.3 * s, x, y + 0.5 + 2.5 * s + 0.14 * s, z), 0xe2d4ba));
    const dome = new THREE.SphereGeometry(1.45 * s, 14, 7, 0, Math.PI * 2, 0, Math.PI / 2); dome.translate(x, y + 0.5 + 2.78 * s, z);
    parts.push(paint(dome, 0xf1e8d8));
    parts.push(paint(cyl(0.05, 0.12, 0.7 * s, 6, x, y + 0.5 + 4.5 * s, z), 0xb88a3a));
    props.push(...parts);
  };
  const flag = (g, u, w, y, h = 7) => {
    const { x, z } = ob(g, u, w), gy = Math.min(y, groundY(x, z) - 0.3);
    props.push(paint(cyl(0.05, 0.07, h + y - gy, 6, x, (gy + y + h) / 2, z), 0x8a7a64));
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute([0, h, 0, 0, h - 0.9, 0, 1.4, h - 0.3, 0.15], 3)); f.computeVertexNormals();
    f.rotateY(yawOf(g) + 1.2); f.translate(x, y, z);
    props.push(paint(f, 0xe8781e));
  };
  const temple = (g, u, w, y) => {   // small shikhara shrine
    const { x, z } = ob(g, u, w);
    plinth(x, z, 1.5, y, 0xb59a78);
    props.push(paint(box(3, 0.4, 3, x, y + 0.2, z), 0xb59a78), paint(box(2.2, 2.2, 2.2, x, y + 1.5, z), 0xefe2c8));
    const sh = new THREE.ConeGeometry(1.45, 3.2, 8, 1); sh.translate(x, y + 4.2, z); props.push(paint(sh, 0xe9d3b0));
    props.push(paint(cyl(0.18, 0.28, 0.3, 8, x, y + 5.95, z), 0xc0943e));
    props.push(paint(box(0.8, 1.3, 0.06, x + g.nx * 1.12, y + 1.1, z + g.nz * 1.12, yawOf(g)), 0x3a2a20));
    flag(g, u, w + 1.6, y + 2.6, 3.5);
  };
  const board = (g, u, w, y, wide, faceRoad) => {
    const t = TX.signTexture([g.hi, g.n.toUpperCase()], { w: 512, h: 170, bg: '#1b4e77', font: (i) => (i ? 'bold 50px Arial' : 'bold 54px "Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif') });
    const pl = new THREE.PlaneGeometry(wide, wide * 170 / 512);
    pl.rotateY(yawOf(g) + (faceRoad ? Math.PI : 0));
    const { x, z } = ob(g, u, w); pl.translate(x, y, z);
    boards.push(new THREE.Mesh(pl, new THREE.MeshStandardMaterial({ map: t, roughness: 0.7 })));
  };
  const zones = [];
  for (const g of sites) {
    const B = GT.get(g.ox, g.oz, 'ghat'), W = g.W;
    if (!g.elevated) {
      // real-life: on the promenade the landing is the paving itself and the steps start at its railing
      const pr = g.prom = promenadeAt(eb, g.i);
      const UL = g.UL = pr ? PROM_U1 : AG.UL, Y0 = g.Y0 = pr ? PROM_Y : AG.Y0;
      // a road along the foot of the bank (ghatSites uMax): the flight ends at its edge, steeper, onto the
      // road's level, and the road is the landing (no slab, chhatri or shrine on it)
      g.UB = AG.UB; g.YB = AG.YB; g.LAND = AG.LAND;
      if (g.uMax + 0.5 < AG.UB + AG.LAND + 1) {
        g.UB = Math.min(AG.UB, g.uMax + 0.5); g.LAND = 0;
        let lo = Infinity; for (let w = -W / 2; w <= W / 2; w += 1) for (const du of [0, 0.6]) { const o = ob(g, g.UB + du, w); lo = Math.min(lo, groundY(o.x, o.z)); }
        g.YB = Math.min(AG.YB + 3, lo + 0.05);
      }
      g.RUN = (g.UB - UL) / AG.N; g.RISE = (Y0 - g.YB) / AG.N;
      const gU = pr ? PROM_U1 - 0.3 : PARAPET - 0.1, gY = pr ? PROM_Y : 1.12;
      // landing through the parapet gap, steps down the embankment, landing on the sand
      if (!pr) slab(B, g, CW_OUT, UL, -W / 2, W / 2, Y0, -0.6, cPlat);   // real-life: else the promenade paving is the landing
      stepsAt(B, g, UL, Y0, AG.N, g.RUN, g.RISE, W);
      if (g.LAND) slab(B, g, g.UB, g.UB + g.LAND, -W / 2 - 0.6, W / 2 + 0.6, g.YB, footY(g, g.UB, g.UB + g.LAND, -W / 2 - 0.6, W / 2 + 0.6, -10.7), cPlat);
      else {   // the foot of the flight: a riser down to the road
        const yToe = footY(g, g.UB - 0.5, g.UB + 0.5, -W / 2, W / 2, g.YB - 0.3);
        B.quad(P(g, g.UB, -W / 2, g.YB), P(g, g.UB, W / 2, g.YB), P(g, g.UB, W / 2, yToe), P(g, g.UB, -W / 2, yToe), [g.nx, 0, g.nz], [[1, 1.6], [1, 1.6], [0, 1.6], [0, 1.6]], cStoneD);
      }
      for (const sd of [-1, 1]) {
        const wa = sd * W / 2, wb = sd * (W / 2 + 0.6);
        const lo = Math.min(wa, wb), hi = Math.max(wa, wb);
        // piers continuing the parapet (wide enough to cover the parapet's 4 m cut), then the cheek wall
        if (pr) {   // real-life: piers end the promenade railing on both sides of the opening
          const pa = sd > 0 ? W / 2 : -W / 2 - 1.4, pb = sd > 0 ? W / 2 + 1.4 : -W / 2;
          slab(B, g, PROM_U1 - PROM_LEDGE - 0.15, PROM_U1 + 0.02, pa, pb, PROM_Y + 0.9, footY(g, PROM_U1 - PROM_LEDGE - 0.15, PROM_U1 + 0.02, pa, pb, BANK_TOP - 0.3), cWall);
          cheek(B, g, PROM_U1 + 0.02, PROM_Y + 0.9, g.UB, g.YB + 0.9, lo, hi, footY(g, PROM_U1, g.UB, lo, hi, -10.6));
        } else {
          const pa = sd > 0 ? W / 2 : -W / 2 - 4.6, pb = sd > 0 ? W / 2 + 4.6 : -W / 2;
          slab(B, g, CW_OUT - 0.05, PARAPET + 0.3, pa, pb, 1.12, footY(g, CW_OUT, PARAPET + 0.3, pa, pb, -0.5), cWall);
          cheek(B, g, PARAPET + 0.3, 1.12, g.UB, g.YB + 0.9, lo, hi, footY(g, PARAPET + 0.3, g.UB, lo, hi, -10.6));
        }
        // gate pillars on the piers + lintel with the name board
        const { x, z } = ob(g, gU, sd * (W / 2 + (pr ? 0.7 : 1.2)));
        const pY = pr ? PROM_Y + 0.9 : gY;
        props.push(paint(box(1.0, 5.2, 1.0, x, pY + 2.6, z, yawOf(g)), 0xe6d8c0), paint(box(1.3, 0.5, 1.3, x, pY + 5.45, z, yawOf(g)), 0xd07a2a));
      }
      // lintel spans the gap along the ghat's tangent (box local X -> tangent under yawOf), outer faces flush with
      // the pillars' outer faces, top flush with the pillar tops under the caps
      const L = ob(g, gU, 0), lY = (pr ? PROM_Y + 0.9 : gY) + 4.75;
      props.push(paint(box(W + (pr ? 2.4 : 3.4), 0.9, 0.8, L.x, lY, L.z, yawOf(g)), 0xe6d8c0));
      board(g, gU - 0.45, 0, lY, Math.min(9, W * 0.6), true);
      board(g, gU + 0.45, 0, lY, Math.min(9, W * 0.6), false);
      const yb = g.YB;
      if (g.LAND) {
        chhatri(g, g.UB + 3, W / 2 + 4.5, yb - 0.1);
        if (/Digha/.test(g.n)) temple(g, g.UB + 4, -W / 2 - 5, yb - 0.1); else flag(g, g.UB + 2, -W / 2 - 2, yb);
      }
      zones.push({ ...g, reach: (g.UB + g.LAND + g.W) ** 2, kind: 'grade', ex: ob(g, g.UB, 0).x, ez: ob(g, g.UB, 0).z,
        top: UL, run: g.RUN, rise: g.RISE, steps: AG.N, y0: Y0, land: [g.UB, g.UB + g.LAND], landY: g.YB });   // real-life: step frame for the crowd
    } else {
      // ground-level ghat beside / under the viaduct: platform, broad steps into the Ganga, retaining walls
      slab(B, g, g.U0, g.U1, -W / 2, W / 2, EV.Y, footY(g, g.U0, g.U1, -W / 2, W / 2, EV.Y - 0.9), cPlat);
      stepsAt(B, g, g.U1, EV.Y, g.N, EV.RUN, EV.RISE, W);
      const uEnd = g.U1 + g.N * EV.RUN, yEnd = EV.Y - g.N * EV.RISE;
      // the foot of the flight: a wall from the last tread down into the sand / bed in front of it
      const yToe = footY(g, uEnd - 1, uEnd + 1, -W / 2, W / 2, yEnd - 0.5);
      B.quad(P(g, uEnd, -W / 2, yEnd), P(g, uEnd, W / 2, yEnd), P(g, uEnd, W / 2, yToe), P(g, uEnd, -W / 2, yToe), [g.nx, 0, g.nz], [[1, 1.6], [1, 1.6], [0, 1.6], [0, 1.6]], cStoneD);
      for (const sd of [-1, 1]) {
        const lo = sd > 0 ? W / 2 : -W / 2 - 0.9, hi = sd > 0 ? W / 2 + 0.9 : -W / 2;
        slab(B, g, g.U0, g.U1, lo, hi, EV.Y + 0.75, footY(g, g.U0, g.U1, lo, hi, EV.Y - 1.5), cWall);
        cheek(B, g, g.U1, EV.Y + 0.75, uEnd, yEnd + 1.2, lo, hi, footY(g, g.U1, uEnd, lo, hi, yEnd - 1.5));
      }
      // gate at the landward end, name board, shrines and a flag
      for (const sd of [-1, 1]) {
        const { x, z } = ob(g, g.U0 + 2, sd * 7);
        props.push(paint(box(1.0, 5.2, 1.0, x, EV.Y + 2.6, z, yawOf(g)), 0xe6d8c0), paint(box(1.3, 0.5, 1.3, x, EV.Y + 5.45, z, yawOf(g)), 0xd07a2a));
      }
      const L = ob(g, g.U0 + 2, 0);
      props.push(paint(box(15, 0.9, 0.8, L.x, EV.Y + 4.75, L.z, yawOf(g)), 0xe6d8c0));
      board(g, g.U0 + 1.55, 0, EV.Y + 4.75, 8, true);
      board(g, g.U0 + 2.45, 0, EV.Y + 4.75, 8, false);
      chhatri(g, g.U1 - 4, -W / 2 + 3, EV.Y);
      chhatri(g, g.U1 - 4, W / 2 - 3, EV.Y, 0.8);
      flag(g, g.U1 - 1, W / 2 - 7, EV.Y, 8);
      if (g.aarti) {
        // NIT / Gandhi Ghat evening Ganga aarti: a row of raised platforms (chowki) with canopies and lamp stands
        const n = 7;
        for (let k = 0; k < n; k++) {
          const w = (k - (n - 1) / 2) * 7.5, { x, z } = ob(g, g.U1 - 2.4, w), yy = EV.Y, yaw = yawOf(g);
          props.push(paint(box(2.8, 0.8, 2.8, x, yy + 0.4, z, yaw), 0xc9a27a), paint(box(3.0, 0.08, 3.0, x, yy + 0.84, z, yaw), 0xb0322a));
          for (const a of [-1, 1]) for (const b of [-1, 1]) {
            const px = x + (g.nx * a + g.tx * b) * 1.3, pz = z + (g.nz * a + g.tz * b) * 1.3;
            props.push(paint(cyl(0.05, 0.05, 2.6, 6, px, yy + 0.88 + 1.3, pz), 0xd8b45a));
          }
          const roof = new THREE.ConeGeometry(2.15, 1.1, 4, 1); roof.rotateY(Math.PI / 4 + yaw); roof.translate(x, yy + 0.88 + 2.6 + 0.55, z);
          props.push(paint(roof, k % 2 ? 0xd8662a : 0xc4342c));
          // brass lamp stand (multi-tier aarti lamp) and a conch stand
          props.push(paint(cyl(0.22, 0.3, 0.12, 10, x, yy + 0.94, z), 0xb08a3a), paint(cyl(0.04, 0.05, 1.0, 6, x, yy + 1.5, z), 0xb08a3a));
          for (let t = 0; t < 3; t++) props.push(paint(cyl(0.32 - t * 0.08, 0.26 - t * 0.07, 0.06, 10, x, yy + 1.35 + t * 0.28, z), 0xc89a3e));
        }
        // the aarti stage backdrop (white arched screen) at the landward edge
        const S = ob(g, g.U0 + 6, 0);
        props.push(paint(box(30, 0.5, 4, S.x, EV.Y + 0.25, S.z, yawOf(g)), 0xd9c9a8));
        for (let k = -3; k <= 3; k++) { const p = ob(g, g.U0 + 5, k * 4.6); props.push(paint(box(0.5, 4.2, 0.5, p.x, EV.Y + 2.6, p.z), 0xf1e8d8)); }
        props.push(paint(box(29, 0.7, 0.7, S.x - g.nx, EV.Y + 5, S.z - g.nz, yawOf(g)), 0xf1e8d8));
      }
      zones.push({ ...g, reach: (g.U1 + g.N * EV.RUN + g.W) ** 2, kind: 'elevated', ex: ob(g, g.U1, 0).x, ez: ob(g, g.U1, 0).z,
        top: g.U1, run: EV.RUN, rise: EV.RISE, steps: g.N, y0: EV.Y, land: [g.U0, g.U1], landY: EV.Y });   // real-life: step frame for the crowd
    }
  }
  // ---------- [polish3] offerings and litter on the lower steps, steel pipe railings down the flights ----------
  {
    const up = new THREE.Vector3(0, 1, 0), dv = new THREE.Vector3(), qq = new THREE.Quaternion();
    const rails = [];
    const pipe = (a, b, r = 0.024) => {
      dv.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const L = dv.length(); if (L < 1e-3) return;
      const c = new THREE.CylinderGeometry(r, r, L, 6, 1, true);
      c.applyQuaternion(qq.setFromUnitVectors(up, dv.normalize())); c.translate((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
      rails.push(paint(c, 0xc9cdd0));
    };
    for (const z of zones) {
      // the nosing line of the flight and the tread under a point
      const top = z.top, run = z.run, rise = z.rise, n = z.steps, y0 = z.y0, end = top + n * run;
      const nose = (u) => y0 - Math.max(0, Math.min(n, (u - top) / run)) * rise;
      const tread = (u) => (u < top ? y0 : u >= end ? y0 - n * rise : y0 - (Math.floor((u - top) / run) + 1) * rise);
      const cnt = Math.max(1, Math.round(z.W / 16) - 1);
      for (let r = 0; r < cnt; r++) {
        const w = (r + 1) * z.W / (cnt + 1) - z.W / 2, u0 = top + 0.5, u1 = end + (z.kind === 'grade' && z.LAND ? 2.5 : -0.3);
        const posts = []; for (let u = u0; u <= u1 + 1e-3; u += Math.min(2.4, (u1 - u0) / Math.max(1, Math.round((u1 - u0) / 2.4)))) posts.push(u);
        const pt = (u, dy) => { const p = ob(z, u, w); return [p.x, Math.max(nose(u), tread(u)) + dy, p.z]; };
        for (const u of posts) { const p = ob(z, u, w), yb = tread(u); pipe([p.x, yb, p.z], [p.x, Math.max(nose(u), yb) + 0.98, p.z], 0.03); }
        for (let k = 0; k + 1 < posts.length; k++) for (const dy of [0.95, 0.5]) pipe(pt(posts[k], dy), pt(posts[k + 1], dy), dy > 0.9 ? 0.026 : 0.018);
      }
    }
    if (rails.length) {
      const rm = new THREE.Mesh(merge(rails), new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.38 }));
      rm.castShadow = true; rm.receiveShadow = true; rm.name = 'ghat railings'; add(rm, 900);
    }
    // marigold heaps and garlands, leaf bowls (dona), clay diyas, coconuts and wrappers left after the puja
    const lit = [];
    const MARI = [0xf08a10, 0xf5b616, 0xd9531a, 0xe8a020];
    const item = (x, y, z) => {
      const r = R(), yaw = R() * 6.283;
      if (r < 0.26) { for (let k = 0; k < 6; k++) lit.push(paint(new THREE.IcosahedronGeometry(0.04 + R() * 0.015, 0).translate(x + rr(-0.12, 0.12), y + 0.03 + (k > 3 ? 0.04 : 0), z + rr(-0.12, 0.12)), MARI[k % 4])); }
      else if (r < 0.4) lit.push(paint(new THREE.TorusGeometry(0.15, 0.028, 4, 12).rotateX(Math.PI / 2).scale(1, 1, 0.55 + R() * 0.4).rotateY(yaw).translate(x, y + 0.025, z), MARI[(R() * 4) | 0]));
      else if (r < 0.6) lit.push(paint(cyl(0.1, 0.07, 0.035, 8, x, y + 0.018, z), R() < 0.5 ? 0x6b7a3a : 0x9a8a5a));
      else if (r < 0.72) lit.push(paint(cyl(0.045, 0.03, 0.03, 8, x, y + 0.015, z), 0x9c4e2a));
      else if (r < 0.8) lit.push(paint(new THREE.IcosahedronGeometry(0.085, 1).scale(1, 0.85, 1).translate(x, y + 0.07, z), 0x6a4a2a));
      else lit.push(paint(box(0.12 + R() * 0.08, 0.006, 0.08 + R() * 0.05, x, y + 0.004, z, yaw), [0xe9e6dc, 0x3a6ab0, 0xd04a7a, 0xb9bcc0, 0xe2c23a][(R() * 5) | 0]));
    };
    for (const t of treads) {
      if (t.k < t.N * 0.3) continue;
      const p = (t.k / t.N) * (t.g.aarti ? 1.4 : 1) * 1.1 * t.W / 14;
      for (let q = R() * 1.2; q < p; q += 1) { const o = ob(t.g, rr(t.a + 0.08, t.b - 0.12), rr(-t.W / 2 + 0.3, t.W / 2 - 0.3)); item(o.x, t.y, o.z); }
    }
    for (const z of zones) {   // the landing on the sand / the platform at the head of the flight
      const [la, lb] = z.land, n = lb - la > 1 ? Math.round(z.W * 0.7) : 0;
      for (let k = 0; k < n; k++) { const o = ob(z, rr(la + 0.3, lb - 0.3), rr(-z.W / 2 + 0.5, z.W / 2 - 0.5)); item(o.x, z.landY, o.z); }
    }
    if (lit.length) {
      const lm = new THREE.Mesh(merge(lit), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
      lm.receiveShadow = true; lm.name = 'ghat offerings'; add(lm, 260);
    }
  }
  const ghatMat = ghatStoneMaterial();   // [polish3] weathered steps: stains, worn nosings, silt and algae at today's waterline
  for (const m of GT.meshes({ ghat: ghatMat })) { m.castShadow = true; add(m, 2400); }
  if (props.length) {
    const pm = new THREE.Mesh(merge(props), pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), A.tex.wall, 1.8, { k: 0.45, wall: true }));
    pm.castShadow = pm.receiveShadow = true; add(pm);
  }
  for (const b of boards) add(b, 1500);

  // walkable ghat heights (null = not on a ghat)
  const ghatAt = (x, z) => {
    for (const g of zones) {
      const dx = x - g.ox, dz = z - g.oz; if (dx * dx + dz * dz > g.reach) continue;
      const u = dx * g.nx + dz * g.nz, w = Math.abs(dx * g.tx + dz * g.tz);
      if (g.kind === 'grade') {
        if (w > g.W / 2 || u < PARAPET + 0.15 || u > g.UB + g.LAND) continue;
        if (u < g.UL) return g.Y0;
        if (u >= g.UB) return g.LAND ? g.YB : null;
        return g.Y0 - (Math.floor((u - g.UL) / g.RUN) + 1) * g.RISE;
      }
      if (w > g.W / 2 + 0.9 || u < g.U0 || u > g.U1 + g.N * EV.RUN) continue;
      if (w > g.W / 2) return u < g.U1 ? EV.Y + 0.75 : null;
      if (u < g.U1) return EV.Y;
      return EV.Y - (Math.floor((u - g.U1) / EV.RUN) + 1) * EV.RISE;
    }
    return null;
  };
  // walkers may step off the deck through the parapet gap of an at-grade ghat
  const gateAt = (x, z) => {
    for (const g of zones) {
      if (g.kind !== 'grade') continue;
      const dx = x - g.ox, dz = z - g.oz; if (dx * dx + dz * dz > 6400) continue;
      const u = dx * g.nx + dz * g.nz, w = Math.abs(dx * g.tx + dz * g.tz);
      if (w < g.W / 2 - 0.4 && u > CW_OUT - 2 && u < g.UB + g.LAND) return true;
    }
    return false;
  };

  // ---------- sand blown onto the road at Digha ----------
  {
    const pos = [], col = [], idx = [];
    for (let i = 0; i + 1 < eb.n && eb.s[i] < 3150 && false; i++) {   // [rx-road] the Digha drifts are drawn by the road shader now (road-look.js)
      if (eb.b[i] === 1) continue;
      const s = eb.s[i];
      // wind-blown drifts banked against the parapet, now and then fanning out over the slow lane
      const wd = 0.7 + 3.4 * Math.max(0, Math.sin(s * 0.0137) * Math.sin(s * 0.0041 + 1)) ** 1.5 + 1.8 * Math.max(0, Math.sin(s * 0.071 + 0.4)) ** 4;
      const base = pos.length / 3;
      for (const [u, a] of [[CW_OUT - 0.02, 0.97], [CW_OUT - wd * 0.55, 0.8], [CW_OUT - wd, 0]]) {
        pos.push(eb.x[i] + eb.nx[i] * u, 0.035, eb.z[i] + eb.nz[i] * u); col.push(1, 1, 1, a);
      }
      if (i > 0 && eb.b[i - 1] !== 1 && base >= 3) for (let k = 0; k < 2; k++) idx.push(base - 3 + k, base - 3 + k + 1, base + k, base + k, base - 3 + k + 1, base + k + 1);
    }
    if (idx.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(new Float32Array(pos.length).map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
      g.setIndex(idx); g.computeBoundingSphere();
      const m = pbrTop(new THREE.MeshStandardMaterial({ color: 0xcdb48c, vertexColors: true, transparent: true, depthWrite: false, roughness: 1, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), A.tex.sand, 3, { k: 0.7, nor: 0.4 });
      const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 1; mesh.receiveShadow = true; add(mesh);
    }
  }

  // ---------- kans grass on the sand (instanced clumps in 250 m chunks, streamed) ----------
  let kansCount = 0;
  const kansItems = [];
  {
    const clump = kansClump(R), mat = new THREE.MeshStandardMaterial({ roughness: 0.98, side: THREE.DoubleSide, vertexColors: true });
    const chunks = new Map(), max = quality.low ? 16000 : 45000;
    const prob = quality.low ? 0.45 : 1;
    for (let i = 0; i < NX; i += 1) for (let j = 0; j < NZ; j += 1) {
      const k = i * NZ + j; if (!M.R[k]) continue;
      const dr = M.dRoad[k]; if (dr < 24 || dr > 1700) continue;
      const x = M.x0 + i * G2, z = M.z0 + j * G2, s = D[k] - M.beach(x, z);
      if (s > -8) continue;
      if (inGhat(x, z, 6)) continue;
      const kn = 0.5 + 0.5 * Math.sin(x * 0.023 + z * 0.017 + Math.sin(z * 0.009) * 2) * Math.sin(z * 0.019 - x * 0.011 + 0.7);
      const patchF = smooth(-0.2, 0.25, Math.sin(x * 0.0041 - z * 0.0023 + 0.6) * Math.sin(z * 0.0029 + x * 0.0011) + 0.15);
      const field = smooth(-70, -150, D[k]) * smooth(34, 60, dr) * patchF;
      let p = smooth(0.62, 0.9, kn) * (1 - field) * 0.75;
      p += smooth(24, 30, dr) * (1 - smooth(60, 110, dr)) * 0.3 * kn;      // a fringe at the foot of the embankment
      p += (1 - smooth(-30, -10, s)) * smooth(-60, -30, s) * 0.25;          // and along the top of the river bank
      if (R() > p * prob) continue;
      const cx = Math.floor(x / 250), cz = Math.floor(z / 250), key = cx + ':' + cz;
      let c = chunks.get(key); if (!c) chunks.set(key, c = []);
      const n = 2 + (R() * 3 | 0);   // [rx-ground] bigger clumps, fewer of them
      for (let q = 0; q < n; q++) { const px = x + rr(-5, 5), pz = z + rr(-5, 5); c.push([px, groundY(px, pz), pz, rr(0.8, 1.25)]); }
    }
    let total = 0; for (const c of chunks.values()) total += c.length;
    const keep = Math.min(1, max / Math.max(1, total)), o = new THREE.Object3D();
    for (const [key, list0] of chunks) {
      const list = keep < 1 ? list0.filter(() => R() < keep) : list0; if (!list.length) continue;
      const im = new THREE.InstancedMesh(clump, mat, list.length);
      let sx = 0, sz = 0;
      list.forEach(([x, y, z, s], i) => { o.position.set(x, y - 0.05, z); o.rotation.set(0, R() * 6.28, 0); o.scale.set(s, s * rr(0.85, 1.3), s); o.updateMatrix(); im.setMatrixAt(i, o.matrix); sx += x; sz += z; });
      const cx = sx / list.length, cz = sz / list.length;
      im.castShadow = false; im.receiveShadow = true; im.name = 'kans ' + key;
      im.computeBoundingSphere();
      scene.add(im);
      stream.items.push({ mesh: im, range: 420, c: new THREE.Vector3(cx, 0, cz), r: 180 });
      kansItems.push([im, cx, cz]);
      kansCount += list.length;
    }
  }

  // ---------- the far bank and diara islands: tree line and village groves (impostor cards) ----------
  let treeCount = 0;
  {
    const spots = [], max = quality.low ? 3500 : 9000;
    for (let i = 0; i < NX; i += 2) for (let j = 0; j < NZ; j += 2) {
      const k = i * NZ + j; if (!M.R[k]) continue;
      const dr = M.dRoad[k]; if (dr < 450 || dr > 3700) continue;
      const x = M.x0 + i * G2 + rr(-9, 9), z = M.z0 + j * G2 + rr(-9, 9), d = D[k], s = d - M.beach(x, z);
      if (s > -25 || M.main[k]) continue;   // trees on the islands and the far bank, the floodplain below the road stays open
      const vn = 0.5 + 0.5 * Math.sin(x * 0.0061 + z * 0.0043 + 1.1) * Math.sin(z * 0.0057 - x * 0.0031);
      const line = smooth(-30, -60, s) * (1 - smooth(-200, -320, s)) * 0.3;
      const grove = smooth(-260, -400, s) * smooth(0.62, 0.8, vn) * 0.55;
      if (R() < line + grove + 0.004) spots.push([x, groundY(x, z), z, rr(1.1, 1.8)]);
    }
    if (spots.length > max) { for (let i = spots.length - 1; i > 0; i--) { const j = (R() * (i + 1)) | 0; [spots[i], spots[j]] = [spots[j], spots[i]]; } spots.length = max; }
    const card = impostorCard(), im = impostorMaterial('river', 0xd4d8c4);   // [rx-ground] neem impostor
    const byZ = new Map();
    for (const s of spots) { const bz = Math.floor(s[2] / 2500); let a = byZ.get(bz); if (!a) byZ.set(bz, a = []); a.push(s); }
    for (const list of byZ.values()) {
      const mesh = new THREE.InstancedMesh(card, im, list.length);
      list.forEach(([x, y, z, s], i) => { const k = pickSpecies(R()); mesh.setMatrixAt(i, treeMatrix(x, y - 0.2, z, s * 0.85, k, R() * 6.28)); mesh.setColorAt(i, speciesTint(k)); });
      mesh.computeBoundingSphere(); mesh.name = 'far bank trees'; scene.add(mesh);
    }
    treeCount = spots.length;
  }

  // ---------- country boats: pulled up at the ghats, and rowing on the channel ----------
  const boats = [];
  {
    for (const g of zones) {
      // the waterline straight out from the ghat
      let wl = null;
      for (let u = 12; u < 3200; u += 4) { const p = ob(g, u, 0); if (groundY(p.x, p.z) < WATER_Y - 0.12) { wl = u; break; } }
      if (wl === null) continue;
      for (let k = 0; k < 3; k++) {
        const w = (k - 1) * 4.2 + (g.W / 2 + 6) * (k === 2 ? 1 : 0.0) + rr(-0.6, 0.6), p = ob(g, wl + 1.5, w + (g.elevated ? g.W / 2 + 8 : 0));
        boats.push({ x: p.x, z: p.z, yaw: yawOf(g) + rr(-0.25, 0.25), v: 0, beached: true, ph: R() * 6 });
      }
      for (let k = 0; k < 3; k++) {
        const p = ob(g, wl + rr(40, 360), rr(-300, 300));
        if (!wet(p.x, p.z)) continue;
        const dir = R() < 0.5 ? 1 : -1;
        boats.push({ x: p.x, z: p.z, ox: p.x, oz: p.z, dx: g.tx * dir, dz: g.tz * dir, v: rr(1.2, 3.2), ph: R() * 6 });
      }
    }
  }
  // [rx-water] PBR plank boats floating at their draft, boatmen poling the moving ones (and sitting in
  // some pulled-up ones), soft V wakes behind the moving boats, hyacinth and flotsam drifting on the current
  const boatMesh = new THREE.InstancedMesh(countryBoat(), naavMaterial(), Math.max(1, boats.length));
  boatMesh.count = boats.length; boatMesh.frustumCulled = false; boatMesh.castShadow = true; boatMesh.receiveShadow = true; boatMesh.name = 'country boats';
  boatMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(boatMesh);
  const moving = boats.filter((b) => !b.beached), sitters = boats.filter((b) => b.beached && R() < 0.4);
  const shirts = [0xe9e4d6, 0x8e9aa6, 0x6d4f3a, 0xc9b27a, 0x7c8c6a, 0xb8b0a2, 0x9b5a3c];
  const crewMat = tintPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), 'naav-crew');
  const crew = [[naavBoatman(true), moving], [naavBoatman(false), sitters]].map(([geo, list], k) => {
    const m = new THREE.InstancedMesh(geo, crewMat, Math.max(1, list.length));
    m.count = list.length; m.frustumCulled = false; m.castShadow = true; m.userData.noReflect = true; m.name = k ? 'boatmen (sitting)' : 'boatmen (poling)';
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.Color();
    list.forEach((b, i) => {
      b.crewKind = k;
      col.setHex(shirts[Math.floor(R() * shirts.length)]);
      b.crewColor = [col.r, col.g, col.b];
      m.setColorAt(i, col);
    });
    scene.add(m); return m;
  });
  const wake = new THREE.InstancedMesh(new THREE.PlaneGeometry(5.5, 18).rotateX(-Math.PI / 2).translate(0, 0, -9),
    new THREE.MeshBasicMaterial({ map: TX.wakeTexture(), color: 0xb4ab98, opacity: 0.32, transparent: true, depthWrite: false }), Math.max(1, moving.length));
  wake.count = moving.length; wake.frustumCulled = false; wake.renderOrder = 1; wake.userData.noReflect = true; wake.name = 'country boat wakes';
  wake.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(wake);
  const life = buildRiverLife(scene, { model: M, waterY: WATER_Y, quality, level: () => WET.level });   // [wet] floats on today's level
  const bo = new THREE.Object3D(), bFrustum = new THREE.Frustum(), bProj = new THREE.Matrix4(), bSph = new THREE.Sphere();
  const uploadInst = (mesh, n, withCol = false) => {
    mesh.count = n;
    mesh.visible = n > 0;
    if (!n) return;
    mesh.instanceMatrix.clearUpdateRanges();
    mesh.instanceMatrix.addUpdateRange(0, n * 16);
    mesh.instanceMatrix.needsUpdate = true;
    if (withCol && mesh.instanceColor) {
      mesh.instanceColor.clearUpdateRanges();
      mesh.instanceColor.addUpdateRange(0, n * 3);
      mesh.instanceColor.needsUpdate = true;
    }
  };
  const placeBoats = (t, dt, camera = null) => {
    let bi = 0, wi = 0;
    const ci = [0, 0];
    if (camera) {
      camera.updateMatrixWorld();
      bFrustum.setFromProjectionMatrix(bProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    }
    const camX = camera ? camera.position.x : 0, camZ = camera ? camera.position.z : 0;
    const WY = liveWaterY(WATER_Y), chop = 1 + Math.min(1.5, WET.windSpeed / 6);   // [wet] the river's level today, wind chop
    for (let i = 0; i < boats.length; i++) {
      const b = boats[i];
      if (!b.beached && dt) {
        const nx = b.x + b.dx * b.v * dt, nz = b.z + b.dz * b.v * dt;
        if (!wet(nx + b.dx * 6, nz + b.dz * 6) || Math.hypot(nx - b.ox, nz - b.oz) > 700) { b.dx = -b.dx; b.dz = -b.dz; }
        else { b.x = nx; b.z = nz; }
      }
      if (camera) {
        const d2 = (b.x - camX) ** 2 + (b.z - camZ) ** 2;
        if (d2 > 1400 * 1400) continue;
        bSph.center.set(b.x, WY, b.z); bSph.radius = 7;
        if (d2 > 120 * 120 && !bFrustum.intersectsSphere(bSph)) continue;
      }
      const gy = groundY(b.x, b.z), afloat = gy < WY - NAAV_DRAFT - 0.05;
      // afloat: keel NAAV_DRAFT under the surface, bobbing; pulled up: resting on the sand, a little nose-up
      const y = afloat ? WY - NAAV_DRAFT + Math.sin(t * 1.3 + b.ph) * (b.beached ? 0.02 : 0.045) * chop : Math.max(WY - NAAV_DRAFT, gy - 0.04);
      bo.position.set(b.x, y, b.z);
      const roll = afloat ? Math.sin(t * 1.1 + b.ph) * (b.beached ? 0.015 : 0.035) * chop : 0.03;
      bo.rotation.set(afloat ? Math.sin(t * 0.9 + b.ph) * 0.02 : -0.04, b.beached ? b.yaw : Math.atan2(b.dx, b.dz), roll);
      bo.updateMatrix(); boatMesh.setMatrixAt(bi++, bo.matrix);
      if (b.crewKind !== undefined) {
        const ck = b.crewKind, idx = ci[ck]++;
        crew[ck].setMatrixAt(idx, bo.matrix);
        const arr = crew[ck].instanceColor.array, cc = b.crewColor;
        arr[idx * 3] = cc[0]; arr[idx * 3 + 1] = cc[1]; arr[idx * 3 + 2] = cc[2];
      }
      if (!b.beached) {
        bo.position.y = WY + 0.02; bo.rotation.set(0, Math.atan2(b.dx, b.dz), 0); bo.scale.setScalar(0.6 + b.v * 0.18);
        bo.updateMatrix(); wake.setMatrixAt(wi++, bo.matrix); bo.scale.setScalar(1);
      }
    }
    uploadInst(boatMesh, bi);
    uploadInst(wake, wi);
    uploadInst(crew[0], ci[0], true);
    uploadInst(crew[1], ci[1], true);
  };
  placeBoats(0, 0);
  let lastT = 0;
  const update = (t, camera = null) => {
    const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
    placeBoats(t, dt, camera);
    life.update(t, camera);
    if (camera && !quality.low) {
      const cx = camera.position.x, cz = camera.position.z;
      for (let i = 0; i < kansItems.length; i++) {
        const k = kansItems[i];
        k[0].castShadow = k[0].visible && ((k[1] - cx) ** 2 + (k[2] - cz) ** 2) < 160 * 160;
      }
    }
  };

  // minimap: the river region in its real dry-season colours (sand, fields, the wet channel)
  const paintMinimap = (g2, L) => {
    const Lw = L.w, Lh = L.h, img = g2.getImageData(0, 0, Lh, Lw), px = img.data;
    for (let r = 0; r < Lh; r++) for (let c = 0; c < Lw; c++) {
      const x = L.x1 - (r + 0.5) * L.cell, z = L.z0 + (c + 0.5) * L.cell;
      const i = Math.round((x - M.x0) / G2), j = Math.round((z - M.z0) / G2);
      if (i < 0 || j < 0 || i >= NX || j >= NZ) continue;
      const k = i * NZ + j; if (!M.R[k]) continue;
      const h = H[k], o = (c * Lh + (Lh - 1 - r)) * 4;
      let col = h < WATER_Y - 0.05 ? [22, 56, 74] : M.main[k] ? [120, 108, 82] : [86, 92, 62];
      if (h >= WATER_Y - 0.05 && D[k] < -90 && M.dRoad[k] > 45 && Math.sin(x * 0.0041 - z * 0.0023 + 0.6) * Math.sin(z * 0.0029 + x * 0.0011) + 0.15 > 0.02) col = [66, 84, 50];
      px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2];
    }
    g2.putImageData(img, 0, 0);
  };

  const stats = { ms: Math.round(performance.now() - t0), ghats: zones.length, fpTris, kans: kansCount, trees: treeCount, boats: boats.length };
  console.info('[realmap river]', JSON.stringify(stats), zones.map((z) => z.n + (z.approx ? '~' : '') + '@' + Math.round(z.s) + (z.kind === 'elevated' ? '[' + Math.round(z.U0) + ',' + Math.round(z.U1) + (z.bank ? ' bank' : '') + ']' : '')).join(', '));
  // [rx-ground] grass share of the floodplain splat at a point (3D grass density); 0 off the floodplain mesh
  const grassAt = (x, z) => {
    if (!isMine(x, z)) return -1;
    if (groundY(x, z) < WATER_Y + 0.3) return 0;
    const k = M.idx(x, z); if (k < 0 || k >= D.length) return 0;
    const [sd, , gr] = gwAt(x, z, D[k], M.dRoad[k], M.main[k]);
    return gr / (sd + gr + 1e-3);
  };
  return { model: M, zones, paintMinimap, buildPitching, cellMask: mine, skipCell: (i, j) => mine[i * TNZ + j] === 1, ghatAt, gateAt, update, stats, wet, grassAt };
}

// [polish3] Ghat steps and walls: old plastered concrete and brick, sun-bleached and stained, the nosings worn
// pale and chipped, a smoother trodden band down the middle, rain streaks on the walls, a crust of grey river
// silt below the last flood line and slimy green-black algae at today's water level (WU.uWetLvl).
function ghatStoneMaterial() {
  const t = A.tex.wall, m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { gtD: { value: t.map }, gtN: { value: t.nor }, uWetLvl: WU.uWetLvl, uWetW: WU.uWetW });
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTP; varying vec3 vTN; varying vec2 vTU;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvTP = (modelMatrix * vec4(transformed, 1.0)).xyz; vTN = normalize(mat3(modelMatrix) * objectNormal); vTU = uv;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTP; varying vec3 vTN; varying vec2 vTU; uniform sampler2D gtD, gtN; uniform float uWetLvl, uWetW;
        float tR; vec3 tNW;
        ${NOISE_GLSL}`)
      .replace('#include <map_fragment>', `
        vec3 nn = normalize(vTN); bool flat_ = nn.y > .6;
        vec3 ta = flat_ ? vec3(1, 0, 0) : normalize(vec3(-nn.z, 0., nn.x)), tb = flat_ ? vec3(0, 0, 1) : vec3(0, 1, 0);
        vec2 tuv = vec2(dot(vTP, ta), dot(vTP, tb)) / 1.8;
        vec3 tc = mix(texture2D(gtD, tuv).rgb, texture2D(gtD, tuv * .31 + .17).rgb, .4);
        vec3 tn = texture2D(gtN, tuv).xyz * 2. - 1.;
        tNW = normalize(nn + (ta * tn.x + tb * tn.y) * .7);
        vec3 gc = diffuseColor.rgb * (.45 + 1.25 * tc);
        float edge = vTU.x, acr = abs(vTU.y), wall = step(1.5, acr);
        // flags of the platforms and treads (1.2 m, dark joints), step to step: patched concrete never matches
        vec2 fp = vec2(dot(vTP, ta), dot(vTP, tb)) / vec2(1.2, flat_ ? 1.2 : 30.);
        vec2 fj = abs(fract(fp) - .5);
        float joint = flat_ ? smoothstep(.485, .497, max(fj.x, fj.y)) : 0.;
        float slabH = gHash(floor(fp) + floor(vTP.y * 3.) * 7.1);
        gc *= (.86 + .22 * slabH) * (1. - joint * .45);
        // broad grime and dark weathering patches, mortar-brown in the hollows
        float f1 = gFbm(vTP.xz * .23 + vTP.y * .3), f2 = gFbm(vec2(dot(vTP, ta), vTP.y) * vec2(3., .25)), f3 = gFbm(vTP.xz * .045 + 11.);
        gc *= .8 + .35 * f3;
        gc = mix(gc, gc * vec3(.6, .56, .5), smoothstep(.45, .75, f1) * .8);
        // rain streaks running down walls and risers
        if (!flat_) gc *= 1. - smoothstep(.55, .85, f2) * .28;
        // worn nosings and riser tops: chipped, paler, the aggregate showing
        float fn0 = gNoise(vTP.xz * 3.1);
        float nose = smoothstep(.8, 1., edge) * (1. - wall);
        float chip = smoothstep(.45, .7, gNoise(vTP.xz * 9. + vTP.y * 5.)) * nose;
        gc = mix(gc, gc * 1.18 + .03, nose * .55);
        gc = mix(gc, vec3(.48, .45, .4), chip * .5);
        // the trodden middle of a flight: smoother, a little paler; dust in the corners and at the sides
        float trod = (1. - smoothstep(.2, .7, acr)) * (1. - wall) * (flat_ ? 1. : .4);
        gc = mix(gc, gc * 1.08, trod * .5);
        float dust = smoothstep(.75, 1., acr) * (1. - wall) * (flat_ ? 1. : 0.);
        gc = mix(gc, vec3(.6, .55, .46), dust * .35);
        // blown river sand and trodden mud drifting over the flats, darker oil / water stains
        float sandP = smoothstep(.5, .8, gFbm(vTP.xz * .11 + 23.)) * (flat_ ? 1. : 0.) * (1. - trod * .6);
        gc = mix(gc, vec3(.66, .58, .45) * (.9 + .2 * fn0), sandP * .55);
        gc *= 1. - smoothstep(.62, .82, gFbm(vTP.xz * .5 + 41.)) * .22;
        // river: grey-brown silt crust below the last flood line, damp then slimy algae at today's level
        float lvl = ${WATER_Y.toFixed(2)} + uWetLvl, h = vTP.y - lvl, fn = gFbm(vTP.xz * .6 + vTP.y);
        float silt = smoothstep(${(WATER_Y + 4.8).toFixed(2)} + fn * .5, ${(WATER_Y + 3.6).toFixed(2)}, vTP.y) * smoothstep(-.2, .9, h);
        gc = mix(gc, vec3(.46, .42, .35) * (.8 + .4 * fn), silt * (flat_ ? .55 : .4) * (.6 + .4 * fn));
        float fl = smoothstep(.08, 0., abs(vTP.y - ${(WATER_Y + 4.2).toFixed(2)} - (fn - .5) * .3));   // the flood's tide mark
        gc *= 1. - fl * .18;
        float damp = 1. - smoothstep(.1, .7 + fn * .5, h);
        float alg = (1. - smoothstep(.0, .35 + fn * .45, h)) * smoothstep(-2.5, -.2, h);
        gc *= 1. - damp * .32;
        gc = mix(gc, vec3(.13, .16, .085) * (.7 + .6 * fn), alg * .75);
        gc *= 1. - uWetW * .25;
        diffuseColor.rgb = gc;
        tR = clamp(.93 - trod * .2 - nose * .05 - damp * .35 - alg * .2 - uWetW * .4 + (f1 - .5) * .1, .28, 1.);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = tR;')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(tNW, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'ghatStone1';
  return m;
}

// ------------------------------------------------------------------------------------------------
// [rx-ground] Sandy floodplain on the PBR splat (ground-pbr.js): dry river sand, wet sand and silt at the
// waterline, cracked silt pans where the flood left mud, dry grass, and seasonal field strips (tilled soil
// with furrows, or wheat / mustard / vegetable rows) running out from the embankment.
function floodplainMaterial() {
  const wy = (d) => (WATER_Y + d).toFixed(2);
  return splatMaterial(new THREE.MeshStandardMaterial({ roughness: 1 }), {
    key: 'realFloodplain2',
    vdecl: 'attribute vec4 gw; attribute vec3 fld; varying vec4 vGw; varying vec3 vFld;',
    vertex: 'vGw = gw; vFld = fld;',
    uniforms: { uWetLvl: WU.uWetLvl, uWetW: WU.uWetW },   // [wet]
    fdecl: 'varying vec4 vGw; varying vec3 vFld; float fSand; uniform float uWetLvl, uWetW;',
    weights: `
      vec2 p = vGW.xz;
      vec2 q = p + (vec2(gFbm(p * .011 + 3.), gFbm(p * .011 + 9.)) - .5) * 50.;
      float n1 = gFbm(q * .04 + 3.), n2 = gFbm(q * .13 + 11.), n3 = gFbm(q * .07 + 41.), n5 = gFbm(p * .8 + 2.);
      float sand = vGw.x, wetW = vGw.y, grass = vGw.z, mud = vGw.w;
      // grass patches: wander the vertex mask so a patch thins out through scattered tufts, with a straw halo
      float gHalo = sqrt(clamp(grass, 0., 1.)) * smoothstep(.25, .75, n3);
      grass = clamp(grass * (.5 + .9 * n3) - .1 + .2 * n2, 0., 1.);
      float hw = vGW.y - ${wy(0)};                           // height above the river
      // moisture: wet at the waterline, a damp darker band up to ~0.5 m, pale dry sand above; flood-line streaks
      float damp = 1. - smoothstep(.1, .45 + .35 * n2, hw + (n1 - .5) * .25);
      float streak = smoothstep(.75, .95, gNoise(vec2(hw * 9. + n2 * 2., dot(p, vec2(.004, .003)))));
      // silt left by the last flood: pale cracked crust in the low flats, damp mud in the hollows
      float silt = smoothstep(.5, .72, n1) * (.25 + wetW + damp * .5);
      w0 = vec4(0., silt * sand * 1.4, mud + damp * smoothstep(.55, .8, n2) * .5, sand * (.85 + .3 * n2));
      // dry grass on the sand: sparse tufts thinning out at the edges of each patch
      float tuft = smoothstep(.35, .7, n5 + grass * .45 - .15);
      w1 = vec4(wetW * 1.1 + damp * .55 + streak * damp * .4, grass * tuft * (.1 + .45 * smoothstep(.45, .75, n3)), 0., (grass * .35 + gHalo * .5) * (.5 + .7 * n5));
      // [wet] the wet band follows the river's level; ground the falling river left behind stays damp silt,
      // and rain darkens the sand everywhere
      float wlY = vGW.y - uWetLvl;
      gsWet = smoothstep(${wy(0.45)}, ${wy(0.03)}, wlY);
      gsWet = max(gsWet, smoothstep(${wy(0.15)}, ${wy(-0.4)}, vGW.y) * .75);
      gsWet = max(gsWet, uWetW * .7 * (.75 + .25 * n2));
      w1.x += gsWet * 2.;
      fSand = w0.w / (w0.x + w0.y + w0.z + w0.w + w1.x + w1.y + w1.z + w1.w + 1e-3);
      // footpaths and bicycle / tractor tracks from the ghats out to the fields and the boats
      gApplyPath(gPaths(p * 1.3, .35 * (1. - gsWet)) * (1. - damp * .6) * (1. - smoothstep(.2, .6, sand)), w0, w1);
      if (vFld.x > .01) gFields(p, normalize(vFld.yz + vec2(1e-4)), vFld.x, w0, w1);`,
    post: `
      // wind ripples on the dry sand, close up only. Crests run across one prevailing wind and are bent, thinned
      // and broken by smooth warps whose slope stays well below 1, so the spacing (~11 cm) and the direction drift
      // gently but never fold. (Multiplying the world position by a direction that itself varied, as before,
      // packed thousands of metres of phase into every turn of that direction: whirls of concentric rings.)
      float px = length(fwidth(vGW.xz));
      const float RK = 57.;                                          // radians per metre: 11 cm crests
      float rFade = 1. - smoothstep(.45, 1.2, RK * px * 1.3);        // gone well before a crest is two pixels wide
      float rip = 0.;
      vec2 rd = normalize(vec2(.8, .6));
      float ph = 0.;
      if (rFade > 0.) {
        vec2 wp = vGW.xz + (vec2(gFbm(vGW.xz * .025 + 5.), gFbm(vGW.xz * .025 + 17.)) - .5) * 6.;   // slow bends, a few degrees
        float sd = dot(wp, rd) + gNoise(vGW.xz * .7 + 3.) * .05;                                  // crest wobble
        ph = mod(sd, 6.2832 / RK * 4096.) * RK + gNoise(vGW.xz * 1.6) * 1.2;                     // exact period multiple: no seam
        // ripple fields: patches of crisp ripples, smoother sand between them, dying out on damp ground
        float field = smoothstep(.3, .65, gFbm(vGW.xz * .09 + 23.));
        rip = fSand * rFade * (1. - gsWet) * (.35 + .65 * field);
      }
      // asymmetric profile: gentle windward face, steeper lee face
      float slope = cos(ph) + .35 * cos(2. * ph + 1.2);
      gsN = normalize(gsN + vec3(rd.x, 0., rd.y) * slope * .2 * rip);
      diffuseColor.rgb *= 1. - gsPath * fSand * .1;`,
  });
}

// [rx-ground] One kans (Saccharum spontaneum) clump: a tuft of arching leaf blades with tall culms,
// each carrying a big silky white-silver plume (a fan of feathery strands), 1.4 - 2.8 m tall.
function kansClump(R) {
  const parts = [];
  const leaf = () => {
    const a = R() * Math.PI * 2, L = 0.7 + R() * 0.8, w = 0.025 + R() * 0.015, arch = 0.3 + R() * 0.5, P = [], N = 5;
    for (let k = 0; k <= N; k++) { const t = k / N, h = L * Math.sin(t * 1.35) * 0.9, o = arch * t * t * L, ww = w * (1 - t * 0.9); P.push([o - ww * 0, h, -ww], [o, h, ww]); }
    const pos = [], idx = [];
    P.forEach((p) => pos.push(p[0], p[1], p[2]));
    for (let k = 0; k < N; k++) { const b = k * 2; idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.rotateY(a); g.computeVertexNormals();
    return paint(g.toNonIndexed(), R() < 0.5 ? 0x8a8a52 : 0xa49f68);
  };
  for (let j = 0; j < 14; j++) parts.push(leaf());
  for (let j = 0; j < 7; j++) {
    const x = (R() - 0.5) * 0.35, z = (R() - 0.5) * 0.35, h = 1.3 + R() * 1.4, lean = (R() - 0.5) * 0.35, ang = R() * Math.PI * 2;
    const st = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([x - 0.008, 0, z, x + 0.008, 0, z, x + lean, h, z], 3));
    st.computeVertexNormals(); parts.push(paint(st, 0x9a9466));
    // plume: 7 feathery strands fanning from the culm top
    for (let k = 0; k < 7; k++) {
      const a = ang + (k - 3) * 0.22, L = 0.35 + R() * 0.25, dx = Math.cos(a) * 0.1 + lean * 0.3, dz = Math.sin(a) * 0.1, w = 0.03;
      const px = x + lean, py = h - 0.1;
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([
        px - w * Math.sin(a), py, z + w * Math.cos(a), px + w * Math.sin(a), py, z - w * Math.cos(a), px + dx, py + L, z + dz,
      ], 3));
      g.computeVertexNormals(); parts.push(paint(g, R() < 0.6 ? 0xe4e0d4 : 0xcfc8b6));
    }
  }
  return merge(parts);
}
