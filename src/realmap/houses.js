// Real OSM / Microsoft footprints dressed as Patna houses (the same facade atlas, paints and roof clutter
// as the compact world's mohalla, src/world/city-houses.js), streamed by distance:
//  - far LOD (all footprints, built once in city.js): one quad per wall with a repeating facade, inset a
//    little so the near version covers it without any swap;
//  - near detail (tiles of TILE m around the camera, built on demand and disposed again): every real wall
//    split into whole bays fitted to its length, one atlas cell per bay and storey (windows with parallax
//    rooms behind the glass, shops on street fronts, blank party walls where houses touch), chhajjas, sills,
//    slab bands, corner piers, balconies, parapets, stair rooms, water tanks, rebar, clothes lines and a
//    soft contact shadow on the ground.
import * as THREE from 'three';
import { rng } from '../core/geo.js';
import { FOOTPATH, streetWidth } from './network.js';
import { HouseKit, FH, PLINTH, houseMaterials, paintFor } from '../world/city-houses.js';
import { CELL, cellUV } from '../world/city-atlas.js';
import { GROUND } from './data.js';

export const TILE = 160;

// signed area in (x, z); footprints from tools/osm/build.mjs are counter-clockwise (positive)
export function areaOf(pts) { let a = 0; for (let i = 0, n = pts.length; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; }
export function centroid(pts) { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length]; }
export function pointIn(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; }
  return c;
}
const hash2 = (x, z) => { const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return s - Math.floor(s); };

// Building spec, decided once per footprint (deterministic from its position) so the far LOD and the
// near detail agree: storeys, kind, paint, parapet. Heights snap to whole storeys.
export function specFor(b, landmark) {
  if (b.spec) return b.spec;
  const [cx, cz] = centroid(b.pts);
  const R = rng((Math.floor(cx * 10) * 73856093) ^ (Math.floor(cz * 10) * 19349663));
  const area = Math.abs(areaOf(b.pts));
  let floors = Math.max(1, Math.min(18, Math.round((b.h - 0.9) / FH)));
  // Microsoft heights are estimates: break up runs of equal heights a little (Patna: 2-5 storeys, mostly 3-4)
  if (b.hsrc ? b.hsrc === 'estimated' : (!b.osm || !b.tagged)) { const r = R(); if (area < 40) floors = Math.min(floors, 2); else if (r < 0.18) floors = Math.max(1, floors - 1); else if (r > 0.86 && floors < 6) floors++; }
  let kind = 'plaster';
  const kr = R();
  if (b.type === 4 || b.type === 7 || (area < 22 && floors === 1)) kind = 'shed';
  else if (b.type === 5) kind = 'temple';
  else if (b.type === 6 || landmark) kind = 'inst';
  else if (b.type === 2 || (floors >= 6 && area > 180)) kind = 'apt';
  else if (kr < 0.14) kind = 'brick';
  else if (kr < 0.22) kind = 'cement';
  if (kind === 'shed') floors = 1;
  const s = {
    floors, kind, paint: landmark?.paint ?? (kind === 'temple' ? (R() < 0.5 ? 0xf0e6d2 : 0xe9b26a) : paintFor(R)),
    parapet: kind === 'shed' ? 0 : kind === 'apt' || kind === 'inst' ? 1.0 : R() < 0.85 ? 0.85 + R() * 0.25 : 0,
    unfinished: kind !== 'apt' && kind !== 'inst' && kind !== 'temple' && R() < (kind === 'brick' ? 0.6 : kind === 'cement' ? 0.35 : 0.16),
    seed: (R() * 1e9) | 0, area,
  };
  if (s.unfinished) s.parapet = 0;
  s.top = PLINTH + floors * FH;
  b.h = s.top;
  b.spec = s;
  return s;
}

// ---------------------------------------------------------------- polygon house kit
class PolyKit extends HouseKit {
  constructor() { super({ ground: GROUND }); this.at(0, 0, 0); this.cx = 0; this.tiles = new Map(); }
  tile() {
    if (!this.T) this.T = { W: new KBuf(true), D: new KBuf(false), G: new KBuf(true), O: new AOBuf() };
    return this.T;
  }
}
class KBuf { constructor(uv) { this.P = []; this.N = []; this.C = []; this.U = uv ? [] : null; this.I = []; }
  get empty() { return this.I.length === 0; }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    if (this.U) g.setAttribute('uv', new THREE.Float32BufferAttribute(this.U, 2));
    g.setIndex(this.P.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(this.I, 1) : new THREE.Uint16BufferAttribute(this.I, 1));
    g.computeBoundingSphere();
    return g;
  }
}
// contact shadow strips on the ground (black, vertex alpha)
class AOBuf { constructor() { this.P = []; this.C = []; this.I = []; }
  get empty() { return this.I.length === 0; }
  quad(a, b, c, d, aIn, aOut) {
    const i = this.P.length / 3;
    this.P.push(...a, ...b, ...c, ...d);
    this.C.push(0, 0, 0, aIn, 0, 0, 0, aIn, 0, 0, 0, aOut, 0, 0, 0, aOut);
    this.I.push(i, i + 2, i + 1, i, i + 3, i + 2);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 4));
    g.setIndex(this.I); g.computeBoundingSphere();
    return g;
  }
}

const col = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
const pick = (R, a) => a[(R() * a.length) | 0];

// ctx: { R, role(ax, az, bx, bz, nx, nz) -> { role: 'party'|'street'|'open', cls, near } , groundAt }
function polyHouse(K, b, ctx) {
  const s = specFor(b), R = rng(s.seed);
  const { W, D, G, O } = K.tile();
  let pts = b.pts;
  if (areaOf(pts) < 0) pts = pts.slice().reverse();
  const n = pts.length;
  const [cx, cz] = centroid(pts);
  const wall = new THREE.Color(s.paint), dark = wall.clone().multiplyScalar(0.8);
  const concrete = new THREE.Color(0x9a958b).multiplyScalar(0.85 + R() * 0.25);
  const kind = s.kind, gallery = kind === 'gallery', apt = kind === 'apt' || kind === 'inst' || gallery, brick = kind === 'brick', cement = kind === 'cement', shed = kind === 'shed';
  const tint = brick || cement ? WHITE : wall;
  const floors = s.floors, topY = s.top;
  const winA = pick(R, CELL.win), winB = R() < 0.6 ? winA : pick(R, CELL.win);
  const sideA = pick(R, CELL.side), sideB = pick(R, CELL.side), plain = CELL.side[(R() * 4) | 0];
  const aptCell = kind === 'inst' ? CELL.apt[R() < 0.5 ? 0 : 2] : CELL.apt[(R() * 4) | 0];
  const halfBrick = kind === 'plaster' && floors > 1 && R() < 0.18;
  const balcony = !shed && !brick && floors > 1 && R() < 0.45, cage = balcony && R() < 0.45;
  const shopHouse = b.type === 3 || b.shop;
  // lowest ground under the footprint: the plinth reaches down to it
  let base = 0; for (const [x, z] of pts) base = Math.min(base, ctx.groundAt(x, z) - GROUND);
  base -= 0.35;
  const exposedEdges = [];
  for (let i = 0; i < n; i++) {
    const A_ = pts[i], B_ = pts[(i + 1) % n];
    const L = Math.hypot(B_[0] - A_[0], B_[1] - A_[1]); if (L < 0.25) continue;
    const ux = (B_[0] - A_[0]) / L, uz = (B_[1] - A_[1]) / L, nx = uz, nz = -ux;   // outward (CCW)
    const ex = ctx.role(A_[0], A_[1], B_[0], B_[1], nx, nz, L);
    const role = ex.role;
    // viewer-left / right ends of the wall seen from outside
    const Lp = B_, Rp = A_;
    const nb = L < 1.7 ? 1 : Math.max(1, Math.round(L / 3.2));
    const door = (R() * nb) | 0;
    const shops = role === 'street' && !apt && !brick && !shed && (shopHouse || (ex.cls <= 2 ? R() < 0.7 : ex.cls <= 3 ? R() < 0.35 : R() < 0.12));
    const balc = balcony && role === 'street' && nb >= 2;
    const lane = ex.lane;   // a neighbour close in front (gali): darker, fewer windows
    if (role !== 'party') exposedEdges.push({ A: A_, B: B_, L, ux, uz, nx, nz, role });
    // plinth band down to the ground
    K.face(W, Lp, Rp, base, PLINTH * 0.6, CELL.cement, WHITE, 0, (PLINTH * 0.6 - base) / 3.2);
    for (let f = 0; f < floors; f++) {
      const y0 = f === 0 ? PLINTH * 0.6 : PLINTH + f * FH, y1 = PLINTH + (f + 1) * FH;
      const isBrick = brick || (halfBrick && f === floors - 1);
      for (let k = 0; k < nb; k++) {
        const t0 = k / nb, t1 = (k + 1) / nb;
        const bl = [Lp[0] + (Rp[0] - Lp[0]) * t0, Lp[1] + (Rp[1] - Lp[1]) * t0], br = [Lp[0] + (Rp[0] - Lp[0]) * t1, Lp[1] + (Rp[1] - Lp[1]) * t1];
        let cell, win = false, c = isBrick || cement ? WHITE : wall;
        if (gallery) cell = CELL.aptBlank;   // a museum's closed panelled walls (Bihar Museum's corten)
        else if (nb === 1 && L < 1.7) cell = isBrick ? CELL.brickPlain : apt ? CELL.aptBlank : plain;
        else if (shed) cell = R() < 0.7 ? CELL.cement : (R() < 0.5 ? CELL.tin : CELL.brickPlain);
        else if (role === 'party') cell = isBrick ? CELL.brickPlain : cement ? CELL.cement : apt ? CELL.aptBlank : (R() < 0.6 ? sideA : sideB);
        else if (role === 'street') {
          if (apt) { cell = f === 0 ? (shops || R() < 0.3 ? CELL.aptShop : CELL.aptStair) : (k === door && kind === 'apt' ? CELL.aptStair : aptCell); win = f > 0 && cell === aptCell; }
          else if (isBrick) { cell = f === 0 ? (k === door ? CELL.brickDoor : CELL.brickGrill) : (R() < 0.5 ? CELL.brickWin : CELL.brickGrill); win = true; }
          else if (cement) { cell = f === 0 && k === door ? CELL.door : CELL.cementWin; win = true; }
          else if (f === 0) {
            if (shops && k !== door) cell = R() < 0.55 ? pick(R, CELL.shopOpen) : pick(R, CELL.shopShut);
            else if (k === door) cell = R() < 0.7 ? CELL.door : CELL.stairOpen;
            else { cell = R() < 0.7 ? CELL.groundWin : CELL.posters; win = cell === CELL.groundWin; }
          } else if (balc) { cell = k === door ? CELL.balconyDoor : (k % 2 ? winA : winB); win = cell !== CELL.balconyDoor; }
          else { cell = k % 2 ? winA : winB; win = true; }
        } else {   // open side / back
          const r = R();
          if (apt) { cell = r < 0.75 ? aptCell : CELL.aptSide; win = cell === aptCell; }
          else if (isBrick) { cell = r < 0.5 ? CELL.brickWin : CELL.brick; }
          else if (cement) cell = r < 0.5 ? CELL.cementWin : CELL.cement;
          else if (f === 0 && lane) cell = r < 0.2 ? CELL.door : r < 0.5 ? CELL.posters : sideA;
          else { cell = r < (lane ? 0.25 : 0.4) ? pick(R, CELL.sideWin) : r < 0.55 ? CELL.bathroom : r < (lane ? 0.62 : 0.8) ? winA : sideA; win = cell === winA; }
        }
        const v0 = f === 0 ? (PLINTH * 0.6 - PLINTH) / FH : 0;
        K.face(W, bl, br, y0, y1, cell, c, v0, 1);
        // contact AO: darken the plaster tint toward the foot of the ground floor (lanes darker)
        if (f === 0) { const k0 = W.C.length - 12, a = lane || role === 'party' ? 0.62 : 0.78; for (let q = 0; q < 6; q++) W.C[k0 + q] *= a; }
        if (!win) continue;
        const mx = (bl[0] + br[0]) / 2, mz = (bl[1] + br[1]) / 2, bw = L / nb;
        const sun = isBrick || cement ? concrete : dark;
        const lint = (f === 0 ? PLINTH : y0) + 2.32;
        if (!(apt && R() < 0.4)) K.obox(D, mx + nx * 0.3, lint, mz + nz * 0.3, ux, uz, Math.min(bw * 0.38, 1.0), 0.05, 0.3, sun, true);
        if (f > 0 && R() < 0.07) {   // desert cooler hung in the window
          const cc = col.setHex([0x9c9a8e, 0x7d8a8c, 0x8b6d4e, 0xb9b3a2][(R() * 4) | 0]).clone();
          K.obox(D, mx + nx * 0.36, y0 + 1.45, mz + nz * 0.36, ux, uz, 0.42, 0.45, 0.34, cc, true);
        } else if (f > 0 && R() < 0.06) {   // split AC outdoor unit
          K.obox(D, mx + ux * bw * 0.32 + nx * 0.22, y0 + 0.55, mz + uz * bw * 0.32 + nz * 0.22, ux, uz, 0.4, 0.28, 0.16, col.setHex(0xd9d6cc).clone(), true);
        }
      }
      if (f > 0 && role !== 'party' && !shed) {   // floor slab band
        K.obox(D, (Lp[0] + Rp[0]) / 2 + nx * 0.04, PLINTH + f * FH - 0.04, (Lp[1] + Rp[1]) / 2 + nz * 0.04, ux, uz, L / 2 + 0.04, 0.08, 0.06, brick ? concrete : dark, true);
      }
      // shop sunshade along the street front
      if (f === 0 && shops) K.obox(D, (Lp[0] + Rp[0]) / 2 + nx * 0.5, 2.85, (Lp[1] + Rp[1]) / 2 + nz * 0.5, ux, uz, L / 2, 0.06, 0.5, dark, true);
      // balcony slab, parapet and grill cage
      if (balc && f >= 1) {
        const mx = (Lp[0] + Rp[0]) / 2, mz = (Lp[1] + Rp[1]) / 2, half = Math.min(L / 2 - 0.2, 3.2 + R() * 2), dep = 1.05;
        const y = PLINTH + f * FH;
        K.obox(D, mx + nx * dep / 2, y - 0.07, mz + nz * dep / 2, ux, uz, half, 0.09, dep / 2, dark, true);
        K.obox(D, mx + nx * (dep - 0.06), y + 0.47, mz + nz * (dep - 0.06), ux, uz, half, 0.47, 0.06, wall, true);
        K.obox(D, mx + nx * (dep - 0.06), y + 0.97, mz + nz * (dep - 0.06), ux, uz, half + 0.02, 0.03, 0.09, dark);
        for (const sg of [-1, 1]) K.obox(D, mx + ux * sg * half + nx * dep / 2, y + 0.47, mz + uz * sg * half + nz * dep / 2, nx, nz, dep / 2, 0.47, 0.06, wall);
        if (cage) {
          const pl = [mx + ux * half + nx * dep, mz + uz * half + nz * dep], pr = [mx - ux * half + nx * dep, mz - uz * half + nz * dep];
          const yA = y + 1.0, yB = y + FH - 0.12, u1 = half * 2;
          K.quad(G, [[pl[0], yA, pl[1]], [pr[0], yA, pr[1]], [pr[0], yB, pr[1]], [pl[0], yB, pl[1]]], [nx, 0, nz], [0, 0, u1, 0, u1, yB - yA, 0, yB - yA], WHITE);
        }
      }
    }
    // roof slab lip, parapet (outer band, inner face, cap)
    if (role !== 'party' && !shed) K.obox(D, (Lp[0] + Rp[0]) / 2 + nx * 0.07, topY - 0.07, (Lp[1] + Rp[1]) / 2 + nz * 0.07, ux, uz, L / 2 + 0.07, 0.08, 0.08, brick ? concrete : dark, true);
    if (s.parapet) {
      const ph = s.parapet;
      K.faceS(W, Lp, Rp, topY, topY + ph, brick ? CELL.brickPlain : apt ? CELL.aptBlank : plain, tint, 0, ph / 3.2);
      const iL = [Lp[0] - nx * 0.18, Lp[1] - nz * 0.18], iR = [Rp[0] - nx * 0.18, Rp[1] - nz * 0.18];
      K.faceS(W, iR, iL, topY, topY + ph, CELL.parapetIn, tint, 0, ph / 3.2);
      K.obox(D, (Lp[0] + Rp[0]) / 2 - nx * 0.09, topY + ph + 0.03, (Lp[1] + Rp[1]) / 2 - nz * 0.09, ux, uz, L / 2 + 0.05, 0.03, 0.12, dark);
    }
    // ground contact shadow
    if (role !== 'party') {
      const ga = ctx.groundAt(A_[0], A_[1]) + 0.05, gb = ctx.groundAt(B_[0], B_[1]) + 0.05, w = lane ? 1.0 : 1.7;
      O.quad([A_[0], ga, A_[1]], [B_[0], gb, B_[1]], [B_[0] + nx * w, gb, B_[1] + nz * w], [A_[0] + nx * w, ga, A_[1] + nz * w], lane ? 0.5 : 0.42, 0);
    }
  }
  // corner piers (RCC columns standing slightly proud) on exposed corners
  if (!shed && !apt) for (let i = 0; i < n; i++) {
    const p = pts[i], prev = pts[(i + n - 1) % n], next = pts[(i + 1) % n];
    const ax = p[0] - prev[0], az = p[1] - prev[1], bx = next[0] - p[0], bz = next[1] - p[1];
    if (ax * bz - az * bx < 0) continue;   // reflex corner
    const L = Math.hypot(bx, bz); if (L < 1.5) continue;
    if (ctx.party(p[0] + (bz / L - ax / Math.hypot(ax, az)) * 0.6, p[1] + (-bx / L - az / Math.hypot(ax, az)) * 0.6)) continue;
    K.obox(D, p[0], topY / 2 + 0.1, p[1], bx / L, bz / L, 0.12, topY / 2 - 0.1, 0.12, brick ? concrete : wall.clone().multiplyScalar(0.93));
  }
  // roof slab (triangulated footprint)
  const rt = 0.42 + R() * 0.33, roofTone = R() < 0.05 ? wall.clone().lerp(new THREE.Color(0.6, 0.6, 0.6), 0.5).multiplyScalar(0.8) : new THREE.Color(rt * 0.9, rt * (0.93 + R() * 0.03), rt * (0.97 + R() * 0.05));
  roof(K, W, pts, topY, shed, roofTone);
  if (shed) return;
  if (kind === 'temple') { shikhara(K, D, cx, cz, Math.sqrt(s.area) * 0.32, topY, wall); return; }
  // roof clutter: stair room (mumty), water tanks, rebar on unfinished houses, clothes line
  const ed = exposedEdges.length ? exposedEdges : [{ ux: 1, uz: 0 }];
  let lon = ed[0]; for (const e of ed) if (e.L > (lon.L || 0)) lon = e;
  const ux = lon.ux ?? 1, uz = lon.uz ?? 0, wx = -uz, wz = ux;
  const fits = (x, z, hu, hw) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].every(([a, c]) => pointIn(pts, x + ux * hu * a + wx * hw * c, z + uz * hu * a + wz * hw * c));
  const spot = (hu, hw) => {
    for (let k = 0; k < n; k++) { const t = 0.5 + R() * 0.15, x = cx + (pts[k][0] - cx) * t, z = cz + (pts[k][1] - cz) * t; if (fits(x, z, hu + 0.3, hw + 0.3)) return [x, z]; }
    return fits(cx, cz, hu + 0.3, hw + 0.3) ? [cx, cz] : null;
  };
  let tankAt = null, tankY = topY;
  // barsati: a set-back room built later on part of the terrace (one storey, windows, its own slab)
  if (!s.unfinished && !apt && kind !== 'inst' && floors >= 2 && s.area > 70 && R() < 0.32) {
    const hu = Math.min(4.2, 1.8 + R() * 2.6), hw = Math.min(3.2, 1.6 + R() * 1.8), p = spot(hu, hw);
    if (p) {
      const [mx, mz] = p, P = (a, c) => [mx + ux * hu * a + wx * hw * c, mz + uz * hu * a + wz * hw * c];
      const y0 = topY, y1 = topY + FH - PLINTH;
      const wc = brick ? CELL.brickWin : cement ? CELL.cementWin : winA, pc = brick ? CELL.brickPlain : cement ? CELL.cement : plain;
      const side = (L, Rr, cellA, cellB) => {
        const len = Math.hypot(Rr[0] - L[0], Rr[1] - L[1]), nb = Math.max(1, Math.round(len / 3.2));
        for (let k = 0; k < nb; k++) {
          const a = k / nb, e = (k + 1) / nb;
          K.face(W, [L[0] + (Rr[0] - L[0]) * a, L[1] + (Rr[1] - L[1]) * a], [L[0] + (Rr[0] - L[0]) * e, L[1] + (Rr[1] - L[1]) * e], y0, y1, (k + nb) % 2 ? cellA : cellB, tint, 0, (y1 - y0) / FH);
        }
      };
      side(P(-1, 1), P(1, 1), wc, pc); side(P(1, -1), P(-1, -1), pc, wc);
      side(P(1, 1), P(1, -1), brick ? CELL.brickDoor : CELL.door, wc); side(P(-1, -1), P(-1, 1), pc, pc);
      K.obox(D, mx, y1 + 0.05, mz, ux, uz, hu + 0.15, 0.07, hw + 0.15, concrete, true);
      if (R() < 0.6) {   // chhajja over the door side
        const q = P(1, 0); K.obox(D, q[0] + ux * 0.35, y1 - 0.75, q[1] + uz * 0.35, ux, uz, 0.35, 0.04, hw * 0.6, concrete, true);
      }
      tankAt = [mx, mz]; tankY = y1 + 0.12;
    }
  }
  if (!tankAt && !s.unfinished && floors > 1 && s.area > 30 && R() < (apt ? 0.9 : 0.62)) {
    const hu = 1.5, hw = 1.35, mh = 2.5, p = spot(hu, hw);
    if (p) {
      const [mx, mz] = p, P = (a, c) => [mx + ux * hu * a + wx * hw * c, mz + uz * hu * a + wz * hw * c];
      const mc = brick ? CELL.brickPlain : plain;
      K.face(W, P(-1, 1), P(1, 1), topY, topY + mh, mc, tint, 0, mh / 3.2);
      K.face(W, P(1, -1), P(-1, -1), topY, topY + mh, mc, tint, 0, mh / 3.2);
      K.face(W, P(1, 1), P(1, -1), topY, topY + mh, brick ? CELL.brickDoor : CELL.stairOpen, tint, 0, mh / 3.2);
      K.face(W, P(-1, -1), P(-1, 1), topY, topY + mh, mc, tint, 0, mh / 3.2);
      K.obox(D, mx, topY + mh + 0.05, mz, ux, uz, hu + 0.12, 0.06, hw + 0.12, concrete, true);
      tankAt = [mx, mz]; tankY = topY + mh + 0.11;
    }
  }
  const tanks = s.unfinished ? (R() < 0.3 ? 1 : 0) : apt ? 2 + ((R() * 3) | 0) : R() < 0.82 ? (R() < 0.25 ? 2 : 1) : 0;
  const black = col.setHex(0x171716).clone();
  for (let k = 0; k < tanks; k++) {
    let p = tankAt && k < 2 ? [tankAt[0] + wx * (k ? 1.2 : -0.1) * (k ? 1 : 0), tankAt[1] + wz * (k ? 1.2 : 0)] : spot(0.8, 0.8);
    if (!p) continue;
    let y = tankAt && k < 2 ? tankY : topY;
    const r = 0.5 + R() * 0.2, th = 0.95 + R() * 0.35;
    if (!(tankAt && k < 2) && R() < 0.4) { for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.box(D, p[0] + a * r * 0.7, y + 0.6, p[1] + c * r * 0.7, 0.03, 0.6, 0.03, col.setHex(0x3a3d3b)); y += 1.2; }
    K.cyl(D, p[0], y, p[1], r, th, 9, R() < 0.12 ? col.setHex(0xd8d4c8).clone() : black);
    K.cyl(D, p[0], y + th, p[1], r * 0.35, 0.12, 6, black);
  }
  // Big footprints are usually a row of separate houses (or a large block) under one outline: split the
  // terrace into plots with low dividing walls, each plot with its own tanks, sometimes a stair room.
  if (!s.unfinished && kind !== 'temple' && s.area > 150) plots(K, D, W, R, pts, { ux, uz, wx, wz, topY, apt, tint, wall, dark, concrete, plain, brick, black, parapet: s.parapet });
  if (s.unfinished) {   // the next storey begun: bare RCC columns (sometimes a full open frame) with rusty rebar
    const rust = col.setHex(0x5b3d2a).clone(), frame = floors >= 1 && s.area < 400 && R() < 0.42;
    const colH = frame ? FH - 0.1 : 0.3, cps = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n], x = p[0] + (cx - p[0]) * 0.04, z = p[1] + (cz - p[1]) * 0.04;
      cps.push([x, z]);
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);   // long walls get columns in between too
      if (frame) for (let k = 1, m = Math.round(L / 3.6); k < m; k++) { const t = k / m; cps.push([p[0] + (q[0] - p[0]) * t + (cx - p[0]) * 0.04, p[1] + (q[1] - p[1]) * t + (cz - p[1]) * 0.04]); }
    }
    for (const [x, z] of cps) {
      K.box(D, x, topY + colH / 2, z, 0.15, colH / 2, 0.15, concrete);
    }
    if (frame) {   // brick walls half way up between the columns on some sides, a few courses on others
      for (const e of exposedEdges) {
        const r = R(); if (r < 0.3) continue;
        const h = r < 0.65 ? 0.5 + R() * 0.5 : 1.2 + R() * 0.8;
        const iL = [e.B[0] - e.nx * 0.05, e.B[1] - e.nz * 0.05], iR = [e.A[0] - e.nx * 0.05, e.A[1] - e.nz * 0.05];
        K.faceS(W, iL, iR, topY, topY + h, CELL.brickPlain, WHITE, 0, h / 3.2);
        K.faceS(W, [iR[0] - e.nx * 0.2, iR[1] - e.nz * 0.2], [iL[0] - e.nx * 0.2, iL[1] - e.nz * 0.2], topY, topY + h, CELL.brickPlain, WHITE, 0, h / 3.2);
      }
    }
  }
  if (R() < 0.3 && s.area > 40) {   // clothes line with washing
    const p = spot(2.2, 0.3);
    if (p) {
      const pole = col.setHex(0x55575a).clone(), a = [p[0] - ux * 2.2, p[1] - uz * 2.2], b2 = [p[0] + ux * 2.2, p[1] + uz * 2.2];
      for (const q of [a, b2]) K.box(D, q[0], topY + 0.9, q[1], 0.025, 0.9, 0.025, pole);
      K.obox(D, p[0], topY + 1.75, p[1], ux, uz, 2.2, 0.008, 0.008, pole);
      for (let k = 0; k < 5; k++) {
        if (R() < 0.3) continue;
        const t = -1.8 + k * 0.9, h = 0.5 + R() * 0.5;
        K.obox(D, p[0] + ux * t, topY + 1.75 - h / 2, p[1] + uz * t, ux, uz, 0.3 + R() * 0.15, h / 2, 0.01, col.setHSL(R(), 0.35 + R() * 0.4, 0.35 + R() * 0.35).clone());
      }
    }
  }
  if (R() < 0.3) {   // dish antenna on a short mast
    const p = spot(0.4, 0.4);
    if (p) { K.box(D, p[0], topY + 0.5, p[1], 0.03, 0.5, 0.03, col.setHex(0x444444)); K.cyl(D, p[0], topY + 0.95, p[1], 0.32, 0.05, 8, col.setHex(0xd6d3cc)); }
  }
}

// interval(s) of the line p + d t inside the polygon
function clipLine(pts, px, pz, dx, dz) {
  const ts = [];
  for (let i = 0, n = pts.length; i < n; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n], ex = bx - ax, ez = bz - az;
    const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - px) * ez - (az - pz) * ex) / den, u = ((ax - px) * dz - (az - pz) * dx) / den;
    if (u >= 0 && u < 1) ts.push(t);
  }
  ts.sort((a, b) => a - b);
  const out = []; for (let i = 0; i + 1 < ts.length; i += 2) out.push([ts[i], ts[i + 1]]);
  return out;
}

function plots(K, D, W, R, pts, o) {
  const { ux, uz, wx, wz, topY, apt } = o;
  let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
  for (const [x, z] of pts) { const u = x * ux + z * uz, w = x * wx + z * wz; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
  const at = (u, w) => [ux * u + wx * w, uz * u + wz * w];
  const tank = (x, z, y) => {
    const r = 0.45 + R() * 0.25, th = 0.9 + R() * 0.4;
    if (R() < 0.3) { for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) K.box(D, x + a * r * 0.7, y + 0.5, z + c * r * 0.7, 0.03, 0.5, 0.03, col.setHex(0x3a3d3b)); y += 1.0; }
    K.cyl(D, x, y, z, r, th, 8, R() < 0.1 ? col.setHex(0xd8d4c8).clone() : o.black);
    K.cyl(D, x, y + th, z, r * 0.35, 0.1, 6, o.black);
  };
  const inside = (x, z, m) => pointIn(pts, x, z) && pointIn(pts, x + ux * m, z + uz * m) && pointIn(pts, x - ux * m, z - uz * m) && pointIn(pts, x + wx * m, z + wz * m) && pointIn(pts, x - wx * m, z - wz * m);
  // plot widths along the long axis: houses 5-9 m wide, apartment blocks keep one terrace with many tanks
  const cuts = [];
  if (!apt) for (let u = u0 + 5 + R() * 4; u < u1 - 4; u += 5 + R() * 4) cuts.push(u);
  const wallC = o.dark.clone().multiplyScalar(0.95);
  for (const u of cuts) {
    const [px, pz] = at(u, 0);
    const h = o.parapet ? 0.75 + R() * 0.4 : 0.2 + R() * 0.5;
    for (const [t0, t1] of clipLine(pts, px, pz, wx, wz)) {
      if (t1 - t0 < 1.5) continue;
      const a = t0 + 0.15, b = t1 - 0.15, m = (a + b) / 2;
      K.obox(D, px + wx * m, topY + h / 2, pz + wz * m, wx, wz, (b - a) / 2, h / 2, 0.1, R() < 0.5 ? wallC : o.concrete);
    }
  }
  // per plot: tanks near the back, sometimes a stair room, clothes line, dish
  const edges = [u0, ...cuts, u1];
  for (let i = 0; i + 1 < edges.length; i++) {
    const ua = edges[i], ub = edges[i + 1], um = (ua + ub) / 2;
    const [px, pz] = at(um, 0);
    for (const [t0, t1] of clipLine(pts, px, pz, wx, wz)) {
      if (t1 - t0 < 4) continue;
      const nT = apt ? Math.max(1, Math.round((t1 - t0) / 6)) : 1 + (R() < 0.3 ? 1 : 0);
      if (R() < (apt ? 0.95 : 0.8)) for (let k = 0; k < nT; k++) {
        const t = apt ? t0 + (t1 - t0) * (k + 0.5) / nT : (R() < 0.5 ? t0 + 1.4 + k * 1.3 : t1 - 1.4 - k * 1.3);
        const x = px + wx * t + ux * (R() - 0.5) * (ub - ua) * 0.4, z = pz + wz * t + uz * (R() - 0.5) * (ub - ua) * 0.4;
        if (inside(x, z, 0.9)) tank(x, z, topY);
      }
      if (!apt && R() < 0.35 && ub - ua > 4.5 && t1 - t0 > 7) {   // stair room
        const hu = Math.min(1.4, (ub - ua) / 2 - 0.4), hw = 1.3, mh = 2.5, t = t0 + (t1 - t0) * (0.3 + R() * 0.4);
        const mx = px + wx * t, mz = pz + wz * t;
        if (inside(mx, mz, 2.0)) {
          const P = (a, c) => [mx + ux * hu * a + wx * hw * c, mz + uz * hu * a + wz * hw * c], mc = o.brick ? CELL.brickPlain : o.plain;
          K.face(W, P(-1, 1), P(1, 1), topY, topY + mh, mc, o.tint, 0, mh / 3.2);
          K.face(W, P(1, -1), P(-1, -1), topY, topY + mh, R() < 0.5 ? CELL.stairOpen : mc, o.tint, 0, mh / 3.2);
          K.face(W, P(1, 1), P(1, -1), topY, topY + mh, mc, o.tint, 0, mh / 3.2);
          K.face(W, P(-1, -1), P(-1, 1), topY, topY + mh, mc, o.tint, 0, mh / 3.2);
          K.obox(D, mx, topY + mh + 0.05, mz, ux, uz, hu + 0.12, 0.06, hw + 0.12, o.concrete, true);
          if (R() < 0.6) tank(mx, mz, topY + mh + 0.11);
        }
      }
      if (R() < 0.18 && t1 - t0 > 6) {   // clothes line across the plot
        const t = t0 + (t1 - t0) * (0.3 + R() * 0.4), x = px + wx * t, z = pz + wz * t, hl = Math.min(2, (ub - ua) / 2 - 0.5);
        if (hl > 1 && inside(x, z, hl)) {
          const pole = col.setHex(0x55575a).clone();
          for (const sg of [-1, 1]) K.box(D, x + ux * hl * sg, topY + 0.9, z + uz * hl * sg, 0.025, 0.9, 0.025, pole);
          K.obox(D, x, topY + 1.75, z, ux, uz, hl, 0.008, 0.008, pole);
          for (let q = -hl + 0.4; q < hl - 0.3; q += 0.75) if (R() < 0.7) { const hh = 0.4 + R() * 0.5; K.obox(D, x + ux * q, topY + 1.75 - hh / 2, z + uz * q, ux, uz, 0.25 + R() * 0.12, hh / 2, 0.01, col.setHSL(R(), 0.35 + R() * 0.4, 0.35 + R() * 0.35).clone()); }
        }
      }
    }
  }
}

function roof(K, W, pts, y, shed, tone = WHITE) {
  const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  let tris; try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { return; }
  const [u0, vb, u1, vt] = cellUV(shed ? CELL.tin : CELL.roof);
  const i0 = W.P.length / 3;
  for (const p of pts) {
    K._p(W, p[0], y + 0.01, p[1]); K._n(W, 0, 1, 0); W.C.push(tone.r, tone.g, tone.b);
    // one texel of the plain concrete cell: the scan detail is world-space in the shader (folding world
    // metres into the cell per vertex smeared the cell across big triangles)
    W.U.push((u0 + u1) / 2, (vb + vt) / 2);
  }
  for (const [a, b, c] of tris) {
    const A_ = pts[a], B_ = pts[b], C_ = pts[c];
    const ny = (B_[1] - A_[1]) * (C_[0] - A_[0]) - (B_[0] - A_[0]) * (C_[1] - A_[1]);
    if (ny > 0) W.I.push(i0 + a, i0 + b, i0 + c); else W.I.push(i0 + a, i0 + c, i0 + b);
  }
}

function shikhara(K, D, x, z, r, y, c) {
  r = Math.max(1.2, Math.min(r, 4)); const h = r * 2.6, top = new THREE.Color(0xe8902a);
  const P = [[x - r, z - r], [x + r, z - r], [x + r, z + r], [x - r, z + r]];
  for (let i = 0; i < 4; i++) {
    const a = P[i], b = P[(i + 1) % 4], mx = (a[0] + b[0]) / 2 - x, mz = (a[1] + b[1]) / 2 - z, L = Math.hypot(mx, mz);
    K.quad(D, [[a[0], y, a[1]], [b[0], y, b[1]], [x, y + h, z], [x, y + h, z]], [mx / L, 0.4, mz / L], null, i % 2 ? c : c.clone().multiplyScalar(0.9));
  }
  K.cyl(D, x, y + h - 0.2, z, 0.35, 0.6, 8, top);
  K.box(D, x, y + h + 1.2, z, 0.03, 0.9, 0.03, col.setHex(0x555555));
  K.obox(D, x + 0.4, y + h + 1.7, z, 1, 0, 0.4, 0.25, 0.01, top);
}

// ---------------------------------------------------------------- streaming manager
export function realHouses(scene, { buildings, groundAt, streets, streetCls, onNight, quality, extraShadow = true }) {
  const low = !!quality.low;
  const RANGE = low ? 230 : 330, DROP = RANGE + 160;
  // materials (one set for every tile)
  const { wallMat, detailMat, grillMat, night } = houseMaterials(GROUND, { low });
  const aoMat = new THREE.MeshBasicMaterial({ color: 0x000000, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  onNight(night);
  // sim14: a new tile's detail dissolves in over the far facade (screen-door, as the near trees do) instead
  // of popping (?dissolve=0 turns it off). The discard lives behind #ifdef DISSOLVE, so the shared materials
  // every settled tile draws with keep a discard-free program (early depth test intact). A fading mesh steps
  // through a fixed ladder of LEVELS pre-made fade materials per base material (one extra compiled program
  // per base, created once, no per-tile clones); each step holds its own constant uDissolve.
  const DISSOLVE = typeof location === 'undefined' || new URLSearchParams(location.search).get('dissolve') !== '0';
  const LEVELS = 6, FADE = 0.7;   // steps, seconds
  const dissolvable = (mat) => {
    const prev = mat.onBeforeCompile;
    mat.onBeforeCompile = (sh, r) => {
      prev.call(mat, sh, r);
      sh.uniforms.uDissolve = mat.fadeU || { value: 1 };
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uDissolve;')
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n#ifdef DISSOLVE\nif (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) > uDissolve) discard;\n#endif');
    };
  };
  const ladders = new Map();   // base material -> [fade materials, faintest first]
  const ladderFor = (base) => {
    let L = ladders.get(base);
    if (L) return L;
    L = [];
    for (let i = 0; i < LEVELS; i++) {
      const v = (i + 1) / (LEVELS + 1);
      let c;
      if (base === aoMat) { c = aoMat.clone(); c.opacity = v * aoMat.opacity; }
      else {
        const ud = base.userData; base.userData = {};   // Material.copy deep-copies userData through JSON: keep the shared uniforms out
        c = base.clone(); base.userData = ud; c.userData = ud;
        c.onBeforeCompile = base.onBeforeCompile; c.customProgramCacheKey = base.customProgramCacheKey;
        c.defines = { ...(base.defines || {}), DISSOLVE: '' };
        const shared = base.onBeforeCompile, U = { value: v };
        c.onBeforeCompile = (sh, r) => { shared.call(base, sh, r); sh.uniforms.uDissolve = U; };
      }
      c.base = base; L.push(c);
    }
    ladders.set(base, L);
    return L;
  };
  if (DISSOLVE) for (const m of [wallMat, detailMat, grillMat]) dissolvable(m);
  const fading = [];   // { m, base, t0 }
  const startFade = (m) => {
    if (!DISSOLVE) return;
    const base = m.material;
    m.material = ladderFor(base)[0]; fading.push({ m, base, t0: performance.now() / 1000 });
  };
  const stepFades = () => {
    if (!fading.length) return;
    const now = performance.now() / 1000;
    for (const [base, L] of ladders) if (base !== aoMat) for (const c of L) c.emissiveIntensity = base.emissiveIntensity;
    for (let i = fading.length - 1; i >= 0; i--) {
      const f = fading[i], k = (now - f.t0) / FADE;
      if (k >= 1 || !f.m.parent) { f.m.material = f.base; fading.splice(i, 1); }
      else f.m.material = ladders.get(f.base)[Math.min(LEVELS - 1, Math.floor(k * LEVELS))];
    }
  };

  // bucket footprints into tiles; spatial grid for party-wall tests
  const tiles = new Map(), grid = new Map(), G = 24;
  const gk = (i, j) => i * 100003 + j;
  const insert = (b) => {
    if (b.noDetail) return;
    const [cx, cz] = centroid(b.pts);
    const k = Math.floor(cx / TILE) + ':' + Math.floor(cz / TILE);
    let t = tiles.get(k); if (!t) tiles.set(k, t = { k, x: (Math.floor(cx / TILE) + 0.5) * TILE, z: (Math.floor(cz / TILE) + 0.5) * TILE, list: [], meshes: null });
    t.list.push(b);
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    b.bb = [x0, z0, x1, z1];
    for (let i = Math.floor(x0 / G); i <= Math.floor(x1 / G); i++) for (let j = Math.floor(z0 / G); j <= Math.floor(z1 / G); j++) { const q = gk(i, j); let a = grid.get(q); if (!a) grid.set(q, a = []); a.push(b); }
    return t;
  };
  buildings.forEach(insert);
  const party = (x, z, self) => {
    for (const b of grid.get(gk(Math.floor(x / G), Math.floor(z / G))) || []) {
      if (b === self) continue; const bb = b.bb;
      if (x < bb[0] || x > bb[2] || z < bb[1] || z > bb[3]) continue;
      if (pointIn(b.pts, x, z)) return true;
    }
    return false;
  };
  const role = (self) => (ax, az, bx, bz, nx, nz, L) => {
    const mx = (ax + bx) / 2, mz = (az + bz) / 2;
    // touching neighbour: probe 0.8 m out at three points along the wall
    let hits = 0;
    for (const t of [0.2, 0.5, 0.8]) if (party(ax + (bx - ax) * t + nx * 0.8, az + (bz - az) * t + nz * 0.8, self)) hits++;
    if (hits >= 2) return { role: 'party' };
    const lane = party(mx + nx * 3.2, mz + nz * 3.2, self);
    const st = streetCls(mx + nx * 2, mz + nz * 2, 9);
    if (st >= 0 && L > 2.5) return { role: 'street', cls: st, lane };
    return { role: 'open', lane };
  };

  // Sample each way continuously so short survey segments do not leave gaps in the pole line.
  const poleRows = new Map();
  for (const st of streets || []) {
    if (st.cls < 1 || st.cls > 4 || st.y || st.br) continue;
    const off = streetWidth(st) / 2 + FOOTPATH[st.cls] * .7 + .7;
    let next = 8, prev = null, index = 0;
    for (let i = 0; i + 1 < st.pts.length; i++) {
      const [ax, az] = st.pts[i], [bx, bz] = st.pts[i + 1];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < .05) continue;
      const ux = (bx - ax) / length, uz = (bz - az) / length;
      for (; next < length; next += 30) {
        const x = ax + ux * next - uz * off, z = az + uz * next + ux * off;
        if (streetCls(x, z, .25) !== -1 || Math.hypot(x + 1815, z + 325) < 165) { prev = null; continue; }
        const pole = { x, z, ux, uz, index: index++, prev };
        const key = Math.floor(x / TILE) + ':' + Math.floor(z / TILE);
        if (!poleRows.has(key)) poleRows.set(key, []);
        poleRows.get(key).push(pole);
        prev = pole;
      }
      next -= length;
    }
  }
  const poleC = new THREE.Color(0x8e8a82), wireC = new THREE.Color(0x1a1a1a), tfC = new THREE.Color(0x5d625e);
  const poles = (K, k) => {
    const rows = poleRows.get(k);
    if (!rows) return;
    const { D } = K.tile();
    const wires = [-.58, 0, .58];
    for (const { x, z, ux, uz, index, prev } of rows) {
      if (party(x, z, null)) continue;
      const g = groundAt(x, z) - GROUND;
      K.box(D, x, g + 4.16, z, .12, 4.28, .12, poleC);
      K.obox(D, x, g + 8.1, z, -uz, ux, .72, .06, .055, tfC);
      for (const w of wires) K.box(D, x - uz * w, g + 8.22, z + ux * w, .06, .095, .06, poleC);
      if (index % 5 === 2) K.obox(D, x + ux * .24, g + 5.9, z + uz * .24, ux, uz, .15, .28, .23, tfC);
      if (!prev || party(prev.x, prev.z, null)) continue;
      const fromY = groundAt(prev.x, prev.z) - GROUND + 8.31;
      for (const w of wires) {
        const sx = prev.x - prev.uz * w, sz = prev.z + prev.ux * w, ex = x - uz * w, ez = z + ux * w;
        const point = t => [sx + (ex - sx) * t, fromY + (g + 8.31 - fromY) * t - 3.6 * t * (1 - t), sz + (ez - sz) * t];
        for (let q = 0; q < 4; q++) {
          const [ax, ay, az] = point(q / 4), [bx, by, bz] = point((q + 1) / 4);
          const a = [ax, ay - .016, az], b = [bx, by - .016, bz], c = [bx, by + .016, bz], d = [ax, ay + .016, az];
          K.quad(D, [a, b, c, d], [-uz, 0, ux], null, wireC);
          K.quad(D, [b, a, d, c], [uz, 0, -ux], null, wireC);
        }
      }
    }
  };
  // A tile is built as a job that can stop after any house and carry on next frame: the houses, then the
  // poles, then one geometry per step. Its meshes join the scene one per frame, so their buffer uploads
  // are spread out too. The far facade stays visible until the detail is in.
  const K = new PolyKit();
  const PARTS = ['W', 'D', 'G', 'O'];
  const meshFor = (T, part) => {
    const B = T[part];
    if (B.empty || (part === 'G' && low)) return null;
    const m = new THREE.Mesh(B.geometry(), part === 'W' ? wallMat : part === 'D' ? detailMat : part === 'G' ? grillMat : aoMat);
    if (part === 'W') { m.receiveShadow = true; m.castShadow = !low && extraShadow; }
    else if (part === 'D') { m.receiveShadow = true; m.castShadow = !low; }
    else if (part === 'O') m.renderOrder = 1;
    m.matrixAutoUpdate = false; m.name = 'houses ' + K.job.t.k;
    return m;
  };
  // works on the current job until `until` (ms timestamp); true once the tile's meshes all exist
  const work = (until) => {
    const J = K.job, t = J.t;
    K.T = J.T;
    while (J.i < t.list.length) {
      const b = t.list[J.i++];
      polyHouse(K, b, { role: role(b), party: (x, z) => party(x, z, b), groundAt });
      if (performance.now() > until) { J.T = K.T; K.T = null; return false; }
    }
    if (!J.poles) { poles(K, t.k); J.poles = true; J.T = K.T; if (performance.now() > until) { K.T = null; return false; } }
    J.T = K.T; K.T = null;
    while (J.p < PARTS.length) {
      if (J.T) { const m = meshFor(J.T, PARTS[J.p]); if (m) J.out.push(m); }
      J.p++;
      if (J.p < PARTS.length && performance.now() > until) return false;
    }
    return true;
  };
  const show = [];   // [tile, mesh] waiting to join the scene, one per frame
  const begin = (t) => { K.job = { t, i: 0, poles: false, p: 0, T: null, out: [] }; };
  const drop = (t) => {
    for (const m of t.meshes) { scene.remove(m); m.geometry.dispose(); }
    t.meshes = null;
    for (let i = show.length - 1; i >= 0; i--) if (show[i][0] === t) show.splice(i, 1);
  };
  const list = [...tiles.values()];
  const last = new THREE.Vector3(Infinity, 0, Infinity), pending = [];
  let cursor = 0;
  const stats = { built: 0, live: 0 };
  const BUDGET = 2.5;   // ms of house building per frame
  return {
    stats, tiles: list,
    addBuildings(records) {
      const touched = new Set(records.map(insert));
      for (const tile of touched) {
        if (!tile) continue;
        if (tile.meshes) { drop(tile); stats.live--; }
        if (K.job?.t === tile) { for (const m of K.job.out) m.geometry.dispose(); K.job = null; }
      }
      list.length = 0;
      for (const tile of tiles.values()) list.push(tile);
      last.x = Infinity;
    },
    removeBuildings(records) {
      const removed = new Set(records), affected = new Set();
      for (const b of records) {
        if (!b.bb) continue;
        const [cx, cz] = centroid(b.pts);
        affected.add(Math.floor(cx / TILE) + ':' + Math.floor(cz / TILE));
        const [x0,z0,x1,z1] = b.bb;
        for (let i = Math.floor(x0/G); i <= Math.floor(x1/G); i++) for (let j = Math.floor(z0/G); j <= Math.floor(z1/G); j++) {
          const k = gk(i,j), cell = grid.get(k);
          if (!cell) continue;
          const at = cell.indexOf(b);
          if (at >= 0) cell.splice(at,1);
          if (!cell.length) grid.delete(k);
        }
      }
      for (const key of affected) {
        const tile = tiles.get(key);
        if (tile.meshes) { drop(tile); stats.live--; }
        if (K.job?.t === tile) { for (const m of K.job.out) m.geometry.dispose(); K.job = null; }
        tile.list = tile.list.filter(b => !removed.has(b));
        if (!tile.list.length) tiles.delete(key);
      }
      list.length = 0;
      for (const tile of tiles.values()) list.push(tile);
      last.x = Infinity;
    },
    update(cam, force = false) {
      if (force || (cam.x - last.x) ** 2 + (cam.z - last.z) ** 2 > 9) {
        last.copy(cam); pending.length = 0; cursor = 0;
        for (const tile of list) {
          const distance = Math.hypot(tile.x - cam.x, tile.z - cam.z);
          if (tile.meshes && distance > DROP) { drop(tile); stats.live--; }
          else if (!tile.meshes && distance < RANGE + TILE * 0.7 && tile !== K.job?.t) pending.push([distance, tile]);
        }
        pending.sort((a, b) => a[0] - b[0]);
        // a half-built tile that has fallen out of range is abandoned
        if (K.job && Math.hypot(K.job.t.x - cam.x, K.job.t.z - cam.z) > DROP) K.job = null;
      }
      const start = performance.now();
      stepFades();
      if (force) { for (const [, m] of show) scene.add(m); show.length = 0; }
      else if (show.length) { const [, m] = show.shift(); startFade(m); scene.add(m); }
      const until = force ? Infinity : start + (stats.live < 5 ? 6.0 : BUDGET);
      while (K.job || cursor < pending.length) {
        if (!K.job) begin(pending[cursor++][1]);
        if (!work(until)) break;
        const t = K.job.t, out = K.job.out; K.job = null;
        t.meshes = out; stats.built++; stats.live++;
        for (const m of out) if (force) scene.add(m); else show.push([t, m]);
        if (performance.now() > until) break;
      }
      if (!force) stats.maxMs = Math.max(stats.maxMs || 0, Math.round(performance.now() - start));
    },
  };
}
