// Patna mohalla behind the JP Ganga Path embankment: 1-3 storey plastered houses in faded colours,
// unplastered brick and half-built RCC frames, a few 4-6 storey apartments, parapets, stair-head rooms,
// black water tanks, rebar, chhajjas, balconies with steel grills, shop shutters, boundary walls with
// gates, tin sheds, brick piles and sand heaps. Laid out like the real riverfront mohalla seen from the
// road: wall-to-wall rows of attached houses with varied heights, narrow galis, apartments further back.
//
// Geometry is merged per z tile: one facade-atlas mesh, one plain detail mesh and one alpha grill mesh.
import * as THREE from 'three';
import * as C from '../core/config.js';
import { facadePatch } from '../render/house-pbr.js';
import { rng } from '../core/geo.js';
import { buildAtlas, cellUV, CELL, grillTexture } from './city-atlas.js';
import { insideMaidan, GOLGHAR } from './patna-props.js';

export const FH = 3.1, PLINTH = 0.45;
const col = new THREE.Color();

// Bihar house paints as they look after a few monsoons (the atlas plaster is near white, these tint it):
// a few off-whites and creams, then the distemper pastels every Patna mohalla has (salmon and baby pink,
// lemon and ochre yellow, pista and mint green, sky blue, lilac, peach), grey cement render left unpainted
// and the odd terracotta or turquoise house.
const PAINT = [
  [0xe4dcc6, 6], [0xe2d6b4, 5], [0xd9cfb8, 4], [0xdcd5c8, 3],                 // cream / off-white
  [0xe2b4a4, 4], [0xe8c3b8, 4], [0xd99b8a, 2], [0xdfa7a0, 2],                 // salmon / pink
  [0xe6cb7c, 4], [0xdcb766, 3], [0xe9dc9e, 3], [0xd4a85a, 1],                 // lemon / ochre
  [0xbcd2b0, 3], [0xc8d49c, 2], [0xa9c8b0, 2],                                // mint / pista
  [0xb0c6d4, 3], [0xc4d2dc, 2], [0x94b6c8, 1], [0x8fc0bb, 1],                 // sky blue / turquoise
  [0xcdbcd2, 2], [0xecc6a2, 3], [0xc48a6c, 1],                                // lilac / peach / terracotta
  [0xb3aea4, 4], [0xa8a399, 2],                                               // unpainted cement render
];
const PAINT_SUM = PAINT.reduce((a, p) => a + p[1], 0);
export function paintFor(r) {
  let k = r() * PAINT_SUM;
  for (const [c, w] of PAINT) { k -= w; if (k <= 0) return c; }
  return PAINT[0][0];
}

export class Buf {
  constructor(uv) { this.P = []; this.N = []; this.C = []; this.U = uv ? [] : null; this.I = []; }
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

// Builds houses into tiled buffers. Coordinates inside a house: +x = front, z = along the front, y up from the ground.
export class HouseKit {
  constructor({ ground = -C.EMB, tile = 400, detailTile = 200 } = {}) {
    this.ground = ground; this.tileLen = tile; this.detailLen = detailTile;
    this.tiles = new Map();
    this.tx = 0; this.tz = 0; this.c = 1; this.s = 0;
  }
  tile(z, near) {
    const kw = (near ? 'n' : 'f') + Math.floor(z / (near ? this.tileLen : this.tileLen * 3));
    const kd = 'd' + Math.floor(z / this.detailLen);
    if (!this.tiles.has(kw)) this.tiles.set(kw, { kind: 'walls', near, b: new Buf(true) });
    if (!this.tiles.has(kd)) this.tiles.set(kd, { kind: 'detail', near: true, b: new Buf(false), g: new Buf(true) });
    return { W: this.tiles.get(kw).b, D: this.tiles.get(kd).b, G: this.tiles.get(kd).g };
  }
  at(x, z, yaw) { this.tx = x; this.tz = z; this.c = Math.cos(yaw); this.s = Math.sin(yaw); }
  // local -> world
  _p(b, x, y, z) { b.P.push(this.tx + x * this.c + z * this.s, this.ground + y, this.tz - x * this.s + z * this.c); }
  _n(b, x, y, z) { b.N.push(x * this.c + z * this.s, y, -x * this.s + z * this.c); }
  quad(b, pts, n, uv, c) {
    const i = b.P.length / 3;
    for (const p of pts) { this._p(b, p[0], p[1], p[2]); this._n(b, n[0], n[1], n[2]); b.C.push(c.r, c.g, c.b); }
    if (b.U) b.U.push(...(uv || [0, 0, 1, 0, 1, 1, 0, 1]));
    b.I.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  // vertical face seen from outside: L = left end, R = right end ([x, z]); cell from the atlas
  face(b, L, R, y0, y1, cell, c, v0 = 0, v1 = 1, out = 0) {
    const rx = R[0] - L[0], rz = R[1] - L[1], len = Math.hypot(rx, rz) || 1;
    const nx = -rz / len, nz = rx / len, ox = nx * out, oz = nz * out;
    const [u0, vb, u1, vt] = cellUV(cell, v0, v1);
    this.quad(b, [[L[0] + ox, y0, L[1] + oz], [R[0] + ox, y0, R[1] + oz], [R[0] + ox, y1, R[1] + oz], [L[0] + ox, y1, L[1] + oz]],
      [nx, 0, nz], [u0, vb, u1, vb, u1, vt, u0, vt], c);
  }
  // the same, split into ~3.2 m pieces so the cell is not stretched
  faceS(b, L, R, y0, y1, cell, c, v0 = 0, v1 = 1, out = 0) {
    const n = Math.max(1, Math.round(Math.hypot(R[0] - L[0], R[1] - L[1]) / 3.2));
    for (let k = 0; k < n; k++) {
      const a = k / n, e = (k + 1) / n;
      this.face(b, [L[0] + (R[0] - L[0]) * a, L[1] + (R[1] - L[1]) * a], [L[0] + (R[0] - L[0]) * e, L[1] + (R[1] - L[1]) * e], y0, y1, cell, c, v0, v1, out);
    }
  }
  // oriented box: centre, horizontal axis u (unit), half sizes along u, up, and w = n(u)
  obox(b, cx, cy, cz, ux, uz, hu, hv, hw, c, bottom = false) {
    const wx = -uz, wz = ux;
    const P = (a, v, w) => [cx + ux * hu * a + wx * hw * w, cy + hv * v, cz + uz * hu * a + wz * hw * w];
    const F = (p, n) => this.quad(b, p, n, null, c);
    F([P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1)], [wx, 0, wz]);
    F([P(1, -1, -1), P(-1, -1, -1), P(-1, 1, -1), P(1, 1, -1)], [-wx, 0, -wz]);
    F([P(1, -1, 1), P(1, -1, -1), P(1, 1, -1), P(1, 1, 1)], [ux, 0, uz]);
    F([P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1)], [-ux, 0, -uz]);
    F([P(-1, 1, 1), P(1, 1, 1), P(1, 1, -1), P(-1, 1, -1)], [0, 1, 0]);
    if (bottom) F([P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1)], [0, -1, 0]);
  }
  box(b, cx, cy, cz, hx, hy, hz, c, bottom) { this.obox(b, cx, cy, cz, 0, -1, hz, hy, hx, c, bottom); }
  cyl(b, cx, cy, cz, r, h, seg, c, cap = true) {
    for (let k = 0; k < seg; k++) {
      const a0 = k / seg * Math.PI * 2, a1 = (k + 1) / seg * Math.PI * 2, am = (a0 + a1) / 2;
      const x0 = Math.cos(a0) * r, z0 = Math.sin(a0) * r, x1 = Math.cos(a1) * r, z1 = Math.sin(a1) * r;
      this.quad(b, [[cx + x1, cy, cz + z1], [cx + x0, cy, cz + z0], [cx + x0, cy + h, cz + z0], [cx + x1, cy + h, cz + z1]], [Math.cos(am), 0, Math.sin(am)], null, c);
    }
    if (!cap) return;
    const i = b.P.length / 3;
    this._p(b, cx, cy + h, cz); this._n(b, 0, 1, 0); b.C.push(c.r, c.g, c.b);
    for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI * 2; this._p(b, cx + Math.cos(a) * r, cy + h, cz + Math.sin(a) * r); this._n(b, 0, 1, 0); b.C.push(c.r, c.g, c.b); }
    for (let k = 0; k < seg; k++) b.I.push(i, i + 2 + k, i + 1 + k);
  }
  hquad(b, x0, z0, x1, z1, y, c) { this.quad(b, [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]], [0, 1, 0], null, c); }

  // ---------------------------------------------------------------- one house
  house(h, R) {
    const { W, D, G } = this.tile(h.z, h.near);
    this.at(h.x, h.z, h.yaw);
    const hx = h.d / 2, hz = h.w / 2, near = h.near;
    const wall = col.set(h.paint).clone();
    const dark = wall.clone().multiplyScalar(0.8);
    const white = new THREE.Color(1, 1, 1);
    const concrete = new THREE.Color(0x9a958b).multiplyScalar(0.85 + R() * 0.25);
    const brickHouse = h.kind === 'brick', cementHouse = h.kind === 'cement', apt = h.kind === 'apt';
    const tint = brickHouse || cementHouse ? white : wall;
    const finished = h.floors - (h.open ? 1 : 0);
    const topY = PLINTH + finished * FH;                   // roof slab of the last finished storey
    const storeyY = (f) => f === 0 ? 0 : PLINTH + f * FH;
    const winA = CELL.win[(R() * CELL.win.length) | 0], winB = R() < 0.6 ? winA : CELL.win[(R() * CELL.win.length) | 0];
    const sideA = CELL.side[(R() * CELL.side.length) | 0], sideB = CELL.side[(R() * CELL.side.length) | 0];
    const plain = CELL.side[(R() * 4) | 0];
    const aptCell = CELL.apt[(R() * 4) | 0];
    const brickFloors = brickHouse ? 99 : h.halfBrick ? finished - 1 : 99;   // upper storey left unplastered
    const faces = [
      { L: [hx, hz], R: [hx, -hz], role: 'front' },
      { L: [-hx, -hz], R: [-hx, hz], role: h.backOpen ? 'front2' : 'back' },
      { L: [-hx, hz], R: [hx, hz], role: 'side' },
      { L: [hx, -hz], R: [-hx, -hz], role: 'side' },
    ];
    const nb = Math.max(1, Math.round(h.w / (h.coarse ? 6.4 : 3.2)));
    const doorBay = (R() * nb) | 0;
    const balconyF = h.balcony && finished > 1;
    const pick = (a) => a[(R() * a.length) | 0];
    for (const fc of faces) {
      const len = Math.hypot(fc.R[0] - fc.L[0], fc.R[1] - fc.L[1]);
      const front = fc.role === 'front' || fc.role === 'front2';
      const n = fc.role === 'front' ? nb : fc.role === 'side' && h.coarse ? 1 : Math.max(1, Math.round(len / (near ? 3.2 : 6.4)));
      const ux = (fc.R[0] - fc.L[0]) / len, uz = (fc.R[1] - fc.L[1]) / len, nx = -uz, nz = ux;
      for (let f = 0; f < finished; f++) {
        const y0 = storeyY(f), y1 = PLINTH + (f + 1) * FH;
        const isBrick = f >= brickFloors || brickHouse;
        for (let k = 0; k < n; k++) {
          const t0 = k / n, t1 = (k + 1) / n;
          const L = [fc.L[0] + (fc.R[0] - fc.L[0]) * t0, fc.L[1] + (fc.R[1] - fc.L[1]) * t0];
          const Rr = [fc.L[0] + (fc.R[0] - fc.L[0]) * t1, fc.L[1] + (fc.R[1] - fc.L[1]) * t1];
          let cell, window = false, c = isBrick || cementHouse ? white : wall;
          if (fc.role === 'front') {
            if (apt) { cell = f === 0 ? (h.shop ? CELL.aptShop : CELL.aptStair) : (k === doorBay && f > 0 ? CELL.aptStair : aptCell); window = f > 0 && k !== doorBay; }
            else if (isBrick) { cell = f === 0 ? (k === doorBay ? CELL.brickDoor : CELL.brickGrill) : (R() < 0.5 ? CELL.brickWin : CELL.brickGrill); window = true; }
            else if (cementHouse) { cell = f === 0 && k === doorBay ? CELL.door : CELL.cementWin; window = true; }
            else if (f === 0) {
              if (h.shop && k !== doorBay) cell = R() < 0.55 ? pick(CELL.shopOpen) : pick(CELL.shopShut);
              else if (k === doorBay) cell = R() < 0.7 ? CELL.door : CELL.stairOpen;
              else { cell = R() < 0.7 ? CELL.groundWin : CELL.posters; window = cell === CELL.groundWin; }
            } else if (balconyF && f >= 1) { cell = k === doorBay ? CELL.balconyDoor : (k % 2 ? winA : winB); window = cell !== CELL.balconyDoor; }
            else { cell = k % 2 ? winA : winB; window = true; }
          } else if (fc.role === 'front2' || fc.role === 'back') {
            const r = R();
            if (apt) cell = r < 0.7 ? aptCell : CELL.aptSide;
            else if (isBrick) cell = r < 0.5 ? CELL.brickWin : CELL.brick;
            else if (cementHouse) cell = r < 0.5 ? CELL.cementWin : CELL.cement;
            else cell = r < 0.35 ? pick(CELL.sideWin) : r < 0.55 ? CELL.bathroom : r < 0.75 ? winA : sideA;
            window = fc.role === 'front2' && cell !== sideA && cell !== CELL.brick && cell !== CELL.cement;
          } else {
            if (apt) cell = CELL.aptBlank;
            else if (isBrick) cell = R() < 0.85 ? CELL.brickPlain : CELL.brickWin;
            else if (cementHouse) cell = CELL.cement;
            else cell = R() < (near ? 0.14 : 0) ? pick(CELL.sideWin) : (R() < 0.6 ? sideA : sideB);
          }
          this.face(W, L, Rr, y0, y1, cell, c, f === 0 ? -PLINTH / FH : 0, 1);
          if (!near || !window) continue;
          const mx = (L[0] + Rr[0]) / 2, mz = (L[1] + Rr[1]) / 2, bw = len / n;
          const sun = isBrick ? concrete : dark;
          // chhajja (sunshade slab) over the window
          const lint = (f === 0 ? PLINTH : y0) + 2.32;
          if (!(apt && R() < 0.5)) this.obox(D, mx + nx * 0.28, lint, mz + nz * 0.28, ux, uz, Math.min(bw * 0.36, 0.95), 0.045, 0.28, sun, true);
          // desert cooler hung in a window
          if (f > 0 && !balconyF && R() < 0.09) {
            const cc = col.setHex([0x9c9a8e, 0x7d8a8c, 0x8b6d4e, 0xb9b3a2][(R() * 4) | 0]).clone();
            this.obox(D, mx + nx * 0.36, y0 + 1.45, mz + nz * 0.36, ux, uz, 0.42, 0.45, 0.34, cc, true);
            this.obox(D, mx + nx * 0.72, y0 + 1.45, mz + nz * 0.72, ux, uz, 0.36, 0.38, 0.02, cc.clone().multiplyScalar(0.6));
          }
        }
        // shop floor: continuous sunshade over the shutters
        if (fc.role === 'front' && f === 0 && h.shop && near && !apt) this.obox(D, (fc.L[0] + fc.R[0]) / 2 + nx * 0.5, 2.85, (fc.L[1] + fc.R[1]) / 2 + nz * 0.5, ux, uz, len / 2, 0.06, 0.5, dark, true);
        // balcony along the front: slab, solid parapet, sometimes a grill cage up to the next slab
        if (fc.role === 'front' && balconyF && f >= 1 && near) {
          const mx = (fc.L[0] + fc.R[0]) / 2, mz = (fc.L[1] + fc.R[1]) / 2, half = len / 2 - 0.15, dep = 1.05;
          this.obox(D, mx + nx * dep / 2, y0 - 0.07, mz + nz * dep / 2, ux, uz, half, 0.09, dep / 2, dark, true);
          const pl = [mx - ux * half + nx * dep, mz - uz * half + nz * dep], pr = [mx + ux * half + nx * dep, mz + uz * half + nz * dep];
          // outward-facing parapet face uses the plaster band; sides and top are plain
          this.faceS(W, [pl[0], pl[1]], [pr[0], pr[1]], y0, y0 + 0.95, plain, tint, 0, 0.3);
          this.obox(D, mx + nx * (dep - 0.06), y0 + 0.97, mz + nz * (dep - 0.06), ux, uz, half, 0.03, 0.08, dark);
          for (const s of [-1, 1]) this.obox(D, mx + ux * s * half + nx * dep / 2, y0 + 0.47, mz + uz * s * half + nz * dep / 2, nx, nz, dep / 2, 0.47, 0.06, wall);
          this.obox(D, mx + nx * (dep - 0.07), y0 + 0.47, mz + nz * (dep - 0.07), ux, uz, half, 0.47, 0.05, wall);
          if (h.cage) {
            const u0 = 0, u1 = half * 2 / 1.0, v1 = (FH - 1.1) / 1.0;
            const yA = y0 + 1.0, yB = y0 + FH - 0.12;
            this.quad(G, [[pl[0], yA, pl[1]], [pr[0], yA, pr[1]], [pr[0], yB, pr[1]], [pl[0], yB, pl[1]]], [nx, 0, nz], [u0, 0, u1, 0, u1, v1, u0, v1], col.setHex(0xffffff));
          }
        }
      }
      // roof slab lip (RCC edge) on finished houses
      if (near && !brickHouse) this.obox(D, (fc.L[0] + fc.R[0]) / 2 + nx * 0.06, topY - 0.06, (fc.L[1] + fc.R[1]) / 2 + nz * 0.06, ux, uz, len / 2 + 0.06, 0.07, 0.07, dark, true);
      // parapet: outer band on the facade plaster, inner face, cap
      if (h.parapet) {
        const ph = h.parapet;
        this.faceS(W, fc.L, fc.R, topY, topY + ph, brickHouse ? CELL.brickPlain : apt ? CELL.aptBlank : plain, tint, 0, ph / 3.2);
        if (near) {
          const iL = [fc.L[0] - nx * 0.18 + ux * 0.18, fc.L[1] - nz * 0.18 + uz * 0.18], iR = [fc.R[0] - nx * 0.18 - ux * 0.18, fc.R[1] - nz * 0.18 - uz * 0.18];
          this.faceS(W, iR, iL, topY, topY + ph, CELL.parapetIn, tint, 0, ph / 3.2);
          this.obox(D, (fc.L[0] + fc.R[0]) / 2 - nx * 0.09, topY + ph + 0.03, (fc.L[1] + fc.R[1]) / 2 - nz * 0.09, ux, uz, len / 2, 0.03, 0.11, dark);
        }
      }
    }
    // roof slab top
    this.hquad(D, -hx, -hz, hx, hz, topY + 0.005, concrete);
    // columns, open frame storey, rebar
    const cols = [];
    if (h.rebar || h.open) {
      const nxC = Math.max(1, Math.round(h.d / 3.6)), nzC = Math.max(1, Math.round(h.w / 3.6));
      for (let i = 0; i <= nxC; i++) for (let j = 0; j <= nzC; j++) {
        if (i > 0 && i < nxC && j > 0 && j < nzC) continue;
        cols.push([-hx + 0.15 + (h.d - 0.3) * i / nxC, -hz + 0.15 + (h.w - 0.3) * j / nzC]);
      }
    }
    let colTop = topY;
    if (h.open && near) {
      colTop = topY + FH;
      for (const [x, z] of cols) this.box(D, x, topY + FH / 2, z, 0.15, FH / 2, 0.15, concrete);
      if (h.open === 2) {   // slab cast, walls not yet: a few courses of brick on the front
        this.hquad(D, -hx, -hz, hx, hz, colTop + 0.005, concrete);
        this.box(D, 0, colTop - 0.08, 0, hx, 0.08, hz, concrete, true);
        this.faceS(W, [hx, hz], [hx, -hz], topY, topY + 1.1, CELL.brickPlain, white, 0, 0.34);
        colTop += 0.16;
      } else {
        // walls half up in brick
        this.faceS(W, [-hx, hz], [hx, hz], topY, topY + 1.6, CELL.brickPlain, white, 0, 0.5);
        this.faceS(W, [hx, -hz], [-hx, -hz], topY, topY + 1.6, CELL.brickPlain, white, 0, 0.5);
      }
    } else if (h.open) colTop = topY;
    if ((h.rebar || h.open === 1) && near) {
      const rust = col.setHex(0x5b3d2a).clone();
      for (const [x, z] of cols) {
        if (!h.open) this.box(D, x, colTop + 0.15, z, 0.15, 0.15, 0.15, concrete);
        const y = colTop + (h.open ? 0 : 0.3), len = 0.7 + R() * 0.7;
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.cyl(D, x + a * 0.09, y, z + b * 0.09, 0.016, len * (0.85 + R() * 0.3), 3, rust, false);
      }
    }
    // stair-head room (mumty) with its door and the water tanks
    let tankY = topY, tankX = -hx + 1.2, tankZ = hz - 1.2;
    if (h.mumty && !h.open) {
      const mw = Math.min(h.w - 0.6, 2.9), md = Math.min(h.d - 0.6, 3.1), mh = 2.5;
      const cx = -hx + md / 2 + 0.2, cz = (R() < 0.5 ? 1 : -1) * (hz - mw / 2 - 0.2);
      const a = cx - md / 2, b = cx + md / 2, c0 = cz - mw / 2, c1 = cz + mw / 2;
      const mc = brickHouse ? CELL.brickPlain : plain;
      this.face(W, [b, c1], [b, c0], topY, topY + mh, brickHouse ? CELL.brickDoor : CELL.stairOpen, tint, 0, mh / 3.2);
      this.face(W, [a, c0], [a, c1], topY, topY + mh, mc, tint, 0, mh / 3.2);
      this.face(W, [a, c1], [b, c1], topY, topY + mh, mc, tint, 0, mh / 3.2);
      this.face(W, [b, c0], [a, c0], topY, topY + mh, mc, tint, 0, mh / 3.2);
      this.box(D, cx, topY + mh + 0.05, cz, md / 2 + 0.1, 0.06, mw / 2 + 0.1, concrete, true);
      tankY = topY + mh + 0.11; tankX = cx; tankZ = cz;
    }
    if (h.tanks && !(h.open === 1)) {
      const black = col.setHex(0x171716).clone();
      for (let k = 0; k < h.tanks; k++) {
        const r = 0.5 + R() * 0.2, th = 0.95 + R() * 0.35;
        const ox = tankX + (k ? 0 : 0), oz = tankZ + (k ? (tankZ > 0 ? -1 : 1) * 1.25 : 0);
        let y = tankY + (h.open === 2 ? FH + 0.16 : 0);
        if (h.stand && near) {   // steel stand
          for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.box(D, ox + a * r * 0.7, y + 0.6, oz + b * r * 0.7, 0.03, 0.6, 0.03, col.setHex(0x3a3d3b));
          y += 1.2;
        }
        this.cyl(D, ox, y, oz, r, th, near ? 9 : 6, black);
        if (near) this.cyl(D, ox, y + th, oz, r * 0.35, 0.12, 6, black);
      }
    }
    // front yard: boundary wall with a steel gate
    if (h.yard && near) this.yardWall(W, D, hx, hz, h.yard, tint, dark, brickHouse || R() < 0.3);
    // tin shed in front (shops, cattle, workshops)
    if (h.shed && near) {
      const sw = Math.min(h.w - 0.4, 3 + R() * 4), sd = 2.2 + R() * 0.8, sz = (R() - 0.5) * (h.w - sw);
      const tinCell = R() < 0.25 ? CELL.tinBlue : CELL.tin, y0 = 2.75, y1 = 2.25;
      const zA = sz - sw / 2, zB = sz + sw / 2;
      const top = [[hx, y0, zB], [hx + sd, y1, zB], [hx + sd, y1, zA], [hx, y0, zA]];
      const [u0, vb, u1, vt] = cellUV(tinCell);
      const sl = Math.hypot(sd, y0 - y1), nY = sd / sl, nX = (y0 - y1) / sl;
      this.quad(W, top, [nX, nY, 0], [u0, vb, u0, vt, u1, vt, u1, vb], white);
      this.quad(W, [top[3], top[2], top[1], top[0]], [-nX, -nY, 0], [u1, vb, u1, vt, u0, vt, u0, vb], white);
      const post = col.setHex(0x4a4642).clone();
      for (const z of [zA + 0.1, zB - 0.1]) this.box(D, hx + sd - 0.1, y1 / 2, z, 0.04, y1 / 2, 0.04, post);
    }
  }
  yardWall(W, D, hx, hz, s, tint, dark, brick) {
    const H = 1.7, v = H / 3.2, x = hx + s, gate = Math.min(3.2, hz * 2 - 1.2), gz = 0;
    const cell = brick ? CELL.bwallBrick : CELL.bwall, c = brick ? new THREE.Color(1, 1, 1) : tint;
    const g0 = gz - gate / 2, g1 = gz + gate / 2;
    // front wall, both sides of the gate (outside then inside faces)
    for (const [za, zb] of [[-hz, g0], [g1, hz]]) {
      if (zb - za < 0.2) continue;
      this.faceS(W, [x, zb], [x, za], 0, H, cell, c, 0, v);
      this.faceS(W, [x - 0.23, za], [x - 0.23, zb], 0, H, cell, c, 0, v);
      this.box(D, x - 0.115, H + 0.04, (za + zb) / 2, 0.16, 0.04, (zb - za) / 2, dark);
    }
    // gate leaves and pillars
    this.face(W, [x - 0.1, g1], [x - 0.1, g0], 0, 1.95, CELL.gate, new THREE.Color(1, 1, 1), 0, 0.62);
    this.face(W, [x - 0.12, g0], [x - 0.12, g1], 0, 1.95, CELL.gate, new THREE.Color(1, 1, 1), 0, 0.62);
    for (const z of [g0, g1]) this.box(D, x - 0.115, 1.05, z, 0.2, 1.05, 0.2, dark);
    // returns back to the house
    for (const sgn of [-1, 1]) {
      const z = sgn * (hz - 0.12);
      if (sgn > 0) { this.face(W, [hx, z + 0.12], [x, z + 0.12], 0, H, cell, c, 0, v); this.face(W, [x, z - 0.11], [hx, z - 0.11], 0, H, cell, c, 0, v); }
      else { this.face(W, [x, z - 0.12], [hx, z - 0.12], 0, H, cell, c, 0, v); this.face(W, [hx, z + 0.11], [x, z + 0.11], 0, H, cell, c, 0, v); }
      this.box(D, (hx + x) / 2, H + 0.04, z, s / 2, 0.04, 0.16, dark);
    }
  }
  // a stack of bricks (construction site) and a heap of sand
  bricks(x, z, yaw, w, d, h) {
    const { W } = this.tile(z, true); this.at(x, z, yaw);
    const white = new THREE.Color(0.95, 0.9, 0.86), v = h / 3.2;
    const fs = [[[d / 2, w / 2], [d / 2, -w / 2]], [[-d / 2, -w / 2], [-d / 2, w / 2]], [[-d / 2, w / 2], [d / 2, w / 2]], [[d / 2, -w / 2], [-d / 2, -w / 2]]];
    for (const [L, R] of fs) this.face(W, L, R, 0, h, CELL.brickPlain, white, 0, v);
    const [u0, vb, u1] = cellUV(CELL.brickPlain);
    this.quad(W, [[-d / 2, h, w / 2], [d / 2, h, w / 2], [d / 2, h, -w / 2], [-d / 2, h, -w / 2]], [0, 1, 0], [u0, vb, u1, vb, u1, vb + 0.02, u0, vb + 0.02], white);
  }
  heap(x, z, r, h, hex, seg = 9) {
    const { D } = this.tile(z, true); this.at(x, z, 0);
    const c = col.setHex(hex).clone(), i = D.P.length / 3;
    this._p(D, 0, h, 0); this._n(D, 0, 1, 0); D.C.push(c.r, c.g, c.b);
    for (let k = 0; k <= seg; k++) {
      const a = k / seg * Math.PI * 2, rr = r * (0.8 + 0.2 * Math.sin(k * 2.3 + x));
      this._p(D, Math.cos(a) * rr, 0, Math.sin(a) * rr); const sl = h / r; this._n(D, Math.cos(a), 1 / Math.max(0.3, sl), Math.sin(a));
      D.C.push(c.r * 0.92, c.g * 0.92, c.b * 0.92);
    }
    for (let k = 0; k < seg; k++) D.I.push(i, i + 2 + k, i + 1 + k);
  }

  // ---------------------------------------------------------------- meshes
  finish(scene, W, { onNight, low = false, shadowNear = true } = {}) {
    const { wallMat, detailMat, grillMat, night } = houseMaterials(this.ground, { low });
    onNight?.(night);
    const meshes = [];
    for (const t of this.tiles.values()) {
      if (t.kind === 'walls' && !t.b.empty) {
        const m = new THREE.Mesh(t.b.geometry(), wallMat); m.name = 'Mohalla houses';
        m.receiveShadow = true; m.castShadow = t.near && shadowNear && !low; scene.add(m); meshes.push(m);
      }
      if (t.kind === 'detail') {
        if (!t.b.empty) {
          const m = new THREE.Mesh(t.b.geometry(), detailMat); m.name = 'Mohalla details';
          m.receiveShadow = true; m.castShadow = shadowNear && !low; scene.add(m); W.sceneryPatch(m, low ? 200 : 320); meshes.push(m);
        }
        if (!t.g.empty && !low) {
          const m = new THREE.Mesh(t.g.geometry(), grillMat); m.name = 'Balcony grills';
          scene.add(m); W.sceneryPatch(m, 170); meshes.push(m);
        }
      }
    }
    return meshes;
  }
}

// One material set for every house tile (compact mohalla and the real map's streamed tiles):
// walls = facade atlas (windows, doors, shops, signboards) over world-space PBR plaster / brick / concrete /
// shutter scans with shader weathering (src/render/house-pbr.js); details = the same plaster on chhajjas, bands,
// piers and parapet caps; grills = alpha-tested steel.
export function houseMaterials(ground, { low = false } = {}) {
  const atlas = buildAtlas({ low });
  const wallMat = new THREE.MeshStandardMaterial({ map: atlas.map, emissiveMap: atlas.emissive, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: 0.9 });
  facadePatch(wallMat, 'wall', { ground, storey: FH, plinth: PLINTH, surf: atlas.surf, low });
  patchWalls(wallMat, ground);
  const detailMat = facadePatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), 'detail', { ground, storey: FH, plinth: PLINTH, low });
  const grillMat = new THREE.MeshStandardMaterial({ map: grillTexture(), alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, color: 0x1f2422, roughness: 0.5, metalness: 0.45 });
  const night = (n) => { wallMat.emissiveIntensity = n * 0.55; wallMat.userData.uRoomDay.value = 1 - n; };
  return { wallMat, detailMat, grillMat, night, atlas };
}

// Windows: where the atlas glass is clear (emissive alpha = room mask) a parallax room is ray-cast behind
// the window: back wall, side walls, floor and ceiling at real depth, a curtain and a random tint per room.
// Random windows are lit at night. (Surfaces and weathering: facadePatch in src/render/house-pbr.js.)
export function patchWalls(mat, ground) {
  const prev = mat.onBeforeCompile;
  const uRoomDay = mat.userData.uRoomDay = { value: 1 };
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uRoomDay = uRoomDay;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float uRoomDay;
        float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        // ray-cast a 1 x 1 x D room (cell units) from p on the glass along d (z = into the wall)
        vec4 roomCast(vec2 p, vec3 d, float h) {
          const float D = 0.85;
          float tx = d.x > 0. ? (1. - p.x) / max(d.x, 1e-4) : p.x / max(-d.x, 1e-4);
          float ty = d.y > 0. ? (1. - p.y) / max(d.y, 1e-4) : p.y / max(-d.y, 1e-4);
          float tz = D / max(d.z, 1e-4);
          float t = min(min(tx, ty), tz);
          vec3 q = vec3(p, 0.) + d * t;
          vec3 wallC = mix(vec3(.78, .74, .64), vec3(.62, .72, .70), step(.55, h)) * mix(.75, 1.05, fract(h * 7.3));
          wallC = mix(wallC, vec3(.80, .62, .55), step(.85, fract(h * 3.1)));
          vec3 c;
          if (t == tz) {             // back wall: almirah / door / calendar silhouettes
            c = wallC * .62;
            float k = fract(h * 13.7);
            if (k < .4 && q.x > .12 && q.x < .42 && q.y < .7) c = vec3(.30, .26, .22) * (k < .2 ? 1. : .7);
            else if (k > .7 && q.x > .58 && q.x < .82 && q.y < .78) c = vec3(.22, .18, .15);
            if (abs(q.x - .5 - (k - .5) * .4) < .06 && abs(q.y - .62) < .08) c = vec3(.75, .70, .62);
          } else if (t == ty) {
            c = d.y > 0. ? wallC * .95 + .06 : mix(vec3(.30, .27, .24), vec3(.44, .40, .36), step(.5, fract(h * 5.9)));
            if (d.y > 0. && abs(q.z - .45) < .025 && abs(q.x - .5) < .3) c = vec3(1.4);   // tube light
          } else c = wallC * .8;
          float shade = mix(1., .55, q.z / D);
          // curtain just behind the glass (cotton print with folds), drawn aside on one or both sides
          float tc = .07 / max(d.z, 1e-4); vec2 cp = p + d.xy * tc;
          float cw = fract(h * 21.1), side = fract(h * 4.7);
          float cov = side < .4 ? step(cp.x, cw * .7) : side < .75 ? step(1. - cw * .7, cp.x) : step(cp.x, cw * .35) + step(1. - cw * .35, cp.x);
          if (cov > 0. && cp.y > .05 && cp.y < 1.) {
            vec3 cc = vec3(.62 + .3 * fract(h * 31.), .35 + .3 * fract(h * 17.), .25 + .35 * fract(h * 11.));
            float fold = .7 + .3 * sin(cp.x * 62. + sin(cp.y * 5.) * .8);
            float print = step(.5, fract(cp.x * 18. + floor(cp.y * 9.) * .5)) * step(.5, fract(cp.y * 9.)) * .12;
            return vec4(cc * fold * (1. - print), 1.);
          }
          return vec4(c * shade, shade);
        }
        vec3 roomCol = vec3(0.); float roomM = 0.;`)
      .replace('#include <color_fragment>', `
        #ifdef USE_EMISSIVEMAP
        roomM = texture2D(emissiveMap, vEmissiveMapUv).a;
        if (roomM > 0.02 && abs(vWN.y) < 0.5) {
          vec3 nW = normalize(vec3(vWN.x, 0., vWN.z)), tW = vec3(nW.z, 0., -nW.x);
          vec2 f = vec2(fract(vMapUv.x * 8.), 1. - fract(vMapUv.y * 8.));
          vec3 V = normalize(vPW - cameraPosition);
          vec3 d = vec3(dot(V, tW), V.y * 1.03, -dot(V, nW));
          float along = dot(vPW, tW);
          float h = cHash(vec2(floor((along - f.x * 3.2) / 3.2 + .5) + nW.x * 17. + nW.z * 5., floor((vPW.y - f.y * 3.1) / 3.1 + .5)));
          vec4 rc = roomCast(f, d, h);
          float fres = pow(1. - clamp(-dot(V, nW), 0., 1.), 4.);
          // dusty glass: a faint grime film toward the frame, sky reflection at grazing angles
          vec2 e = min(f, 1. - f);
          roomCol = mix(rc.rgb, vec3(.55, .62, .66), fres * .5) * (.86 + .14 * cHash(floor(f * 40.))) * mix(.72, 1., smoothstep(0., .1, min(e.x, e.y)));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.02), roomM * .9);
        }
        #endif`)
      .replace('#include <emissivemap_fragment>', `{
        vec4 emC = texture2D(emissiveMap, vEmissiveMapUv);
        float lit = step(.35, cHash(floor(vPW.xz / 2.7) + floor(vPW.y / 3.1) * vec2(7.13, 3.71)));
        float lk = cHash(floor(vPW.xz / 2.7) * 1.31 + floor(vPW.y / 3.1) * vec2(2.9, 5.3));
        vec3 bulb = lk < .62 ? vec3(1., .47, .20) : vec3(1., .81, .64);
        bulb *= mix(.5, 1.26, lk);
        totalEmissiveRadiance *= emC.rgb * bulb * lit * mix(1., .4 + 1.4 * dot(roomCol, vec3(.33)), roomM);
        totalEmissiveRadiance += roomCol * roomM * .3 * uRoomDay; }`)
      .replace('#include <metalnessmap_fragment>', `roughnessFactor = mix(roughnessFactor, .08, roomM * .9);
        #include <metalnessmap_fragment>`);
  };
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => key + '|mohalla';
  return mat;
}

// ---------------------------------------------------------------- default world layout
// x of the front line of houses (behind the mud belt) and how deep the detailed mohalla goes
export const FRONT_X = -57, FAR_X = -520;
const Z0 = -1900, Z1 = 1900;

function blockedAt(x, z, r) {
  if (Math.abs(z - C.SETU_Z) < 19 + r) return true;
  if (Math.abs(z + C.ZEND) < 17 + r) return true;                         // Atal Path flyover
  if (Math.abs(x - GOLGHAR.x) < 23 + r && Math.abs(z - GOLGHAR.z) < 25 + r) return true;
  if (insideMaidan(x, z, 6 + r)) return true;
  if (x > C.PMCH_RAMP.end - 13 - r && Math.abs(z - C.pmchZ(Math.max(x, C.PMCH_RAMP.end))) < 15 + r) return true;
  return false;
}

// occupancy raster (1 m) over the detailed zone
class Occ {
  constructor() { this.x0 = FAR_X - 40; this.x1 = FRONT_X + 2; this.z0 = Z0 - 20; this.nx = Math.ceil(this.x1 - this.x0); this.nz = Math.ceil(Z1 - Z0 + 40); this.a = new Uint8Array(this.nx * this.nz); }
  cells(x, z, hw, hl, yaw, pad, fn) {
    const c = Math.cos(yaw), s = Math.sin(yaw), ex = Math.abs(c) * (hw + pad) + Math.abs(s) * (hl + pad), ez = Math.abs(s) * (hw + pad) + Math.abs(c) * (hl + pad);
    for (let i = Math.floor(x - ex - this.x0); i <= Math.ceil(x + ex - this.x0); i++) for (let j = Math.floor(z - ez - this.z0); j <= Math.ceil(z + ez - this.z0); j++) {
      if (i < 0 || j < 0 || i >= this.nx || j >= this.nz) continue;
      const px = i + this.x0 + 0.5 - x, pz = j + this.z0 + 0.5 - z;
      const u = px * c - pz * s, w = px * s + pz * c;
      if (Math.abs(u) <= hw + pad && Math.abs(w) <= hl + pad) if (fn(i * this.nz + j)) return true;
    }
    return false;
  }
  free(x, z, hw, hl, yaw, pad = 0, tol = 0) {
    let hit = 0, all = 0;
    this.cells(x, z, hw, hl, yaw, pad, (k) => { all++; if (this.a[k]) hit++; return !tol && hit > 0; });
    return hit <= tol * all;
  }
  taken(x, z) { const i = Math.floor(x - this.x0), j = Math.floor(z - this.z0); return i >= 0 && j >= 0 && i < this.nx && j < this.nz && this.a[i * this.nz + j] === 1; }
  mark(x, z, hw, hl, yaw, v = 1) { this.cells(x, z, hw, hl, yaw, 0, (k) => { if (!this.a[k] || v === 1) this.a[k] = v; }); }
}

function houseSpec(R, x, z, yaw, w, d, near, deep) {
  const r = R();
  // the real riverfront mohalla: mostly 3-5 storeys, wall to wall
  let floors = r < 0.06 ? 1 : r < 0.2 ? 2 : r < 0.52 ? 3 : r < 0.82 ? 4 : r < 0.95 ? 5 : 6;
  if (w * d < 40) floors = Math.min(floors, 3);
  const kr = R();
  const kind = kr < 0.07 ? 'brick' : kr < 0.12 ? 'cement' : 'plaster';
  const h = {
    x, z, yaw, w, d, near, floors, kind, paint: paintFor(R), coarse: deep,
    halfBrick: kind === 'plaster' && floors > 1 && R() < 0.1,
    open: 0, rebar: false, parapet: 0, mumty: false, tanks: 0, stand: false, balcony: false, cage: false, shop: false, yard: 0, shed: false,
  };
  const unfinished = R() < (h.kind === 'brick' ? 0.55 : 0.15);
  if (unfinished) { if (R() < 0.45 && h.floors > 1) h.open = R() < 0.6 ? 1 : 2; else h.rebar = true; }
  if (!h.rebar && h.open !== 1) h.parapet = R() < 0.85 ? 0.85 + R() * 0.25 : 0;
  h.mumty = !h.open && floors > 1 && R() < 0.6;
  h.tanks = h.open === 1 ? 0 : R() < 0.8 ? (R() < 0.25 ? 2 : 1) : 0;
  h.stand = !h.mumty && R() < 0.35;
  h.balcony = h.kind !== 'brick' && h.floors > 1 && R() < 0.5;
  h.cage = h.balcony && R() < 0.45;
  return h;
}

// Is (x, z) under a house or a walled plot? Trees and props use it to stay in the open.
export let cityBlocked = () => false;

export function buildDefaultCity(scene, W, quality, { onNight } = {}) {
  const R = rng(4417), kit = new HouseKit({ ground: -C.EMB });
  const occ = new Occ();
  const houses = [], galis = [];
  const DETAIL_ROWS = quality.low ? 2 : 4, COLLIDE_X = FRONT_X - 110;
  let x = FRONT_X;
  for (let row = 0; x > FAR_X; row++) {
    const deep = x < FRONT_X - 150;
    const d = 10 + R() * 6 + (deep ? R() * 6 : 0);
    const faceBack = row % 2 === 1;          // rows stand back to back; the second faces the gali behind it
    const near = row < DETAIL_ROWS;
    let nextGali = Z0 + R() * 60;
    for (let z = Z0; z < Z1;) {
      if (z > nextGali) {                     // cross lane
        const gw = 2.4 + R() * 1.8;
        if (row === 0) galis.push({ z: z + gw / 2, w: gw });
        z += gw; nextGali = z + 40 + R() * 60; continue;
      }
      const apt = row >= 5 && R() < (deep ? 0.12 : 0.06);
      const w = apt ? 15 + R() * 12 : 4.5 + R() * 5.5;
      // irregular front line: each house sits a little forward or back
      const back = row === 0 ? R() * 1.6 : R() * 1.0;
      let hd = (apt ? Math.min(d + 4, 22) : d) - back;
      const cx = faceBack ? x - (apt ? Math.min(d + 4, 22) : d) + hd / 2 + back * 0 : x - back - hd / 2;
      const cz = z + w / 2;
      if (blockedAt(cx, cz, Math.max(w, hd) / 2)) { z += w; continue; }
      if (R() < 0.025 && !apt) {               // vacant walled plot
        plot(kit, W, R, cx, cz, w, hd, x > COLLIDE_X);
        occ.mark(cx, cz, hd / 2, w / 2, 0); z += w; continue;
      }
      const h = houseSpec(R, cx, cz, faceBack ? Math.PI : 0, w, hd, near, deep);
      if (apt) { h.kind = 'apt'; h.floors = 6 + ((R() * 5) | 0); h.paint = paintFor(R); h.open = 0; h.rebar = false; h.parapet = 1; h.halfBrick = false; }
      if (row === 0) {
        h.shop = h.kind !== 'brick' && R() < 0.28;
        if (!h.shop && R() < 0.3 && w > 5) { h.yard = 2.2 + R() * 1.5; h.d -= h.yard; h.x -= h.yard / 2; }
        h.shed = !h.yard && R() < (h.shop ? 0.35 : 0.1);
        if (R() < 0.25) h.floors = Math.max(1, h.floors - 1);
      } else if (row < 4) h.shop = R() < 0.1;
      if (!near) { h.balcony = h.balcony && !deep; h.cage = false; h.yard = 0; h.shed = false; }
      kit.house(h, R); houses.push(h);
      occ.mark(cx, cz, hd / 2, w / 2, 0);
      if (x > COLLIDE_X) W.addOBB(cx, cz, hd / 2, w / 2, 0);
      z += w;
    }
    x -= d + (faceBack ? 2.6 + R() * 1.6 : 0);
    if (row === 1 || row === 3) x -= 2;  // a little wider lane behind the first blocks
  }
  // bricks and sand by the half-built houses of the front row
  for (const h of houses) {
    if (!h.near || !(h.open || h.rebar) || h.x < FRONT_X - 20 || R() < 0.4) continue;
    const fx = FRONT_X + 1.4 + R() * 1.5, fz = h.z + (R() - 0.5) * h.w * 0.6;
    if (R() < 0.6) kit.bricks(fx, fz, (R() - 0.5) * 0.3, 1.4 + R() * 1.2, 0.9 + R() * 0.5, 0.6 + R() * 0.5);
    else kit.heap(fx, fz, 1.1 + R() * 0.7, 0.6 + R() * 0.4, R() < 0.5 ? 0xb7a27e : 0x8f8b84);
  }
  cityBlocked = (px, pz) => occ.taken(px, pz);
  const meshes = kit.finish(scene, W, { onNight, low: quality.low });
  return { houses, galis, meshes, occ };
}

function plot(kit, W, R, x, z, w, d, collide) {
  kit.at(x, z, 0);
  const { W: Wb } = kit.tile(z, true), white = new THREE.Color(1, 1, 1), H = 1.3 + R() * 0.6, v = H / 3.2;
  const hx = d / 2, hz = w / 2;
  const fs = [[[hx, hz], [hx, -hz]], [[-hx, -hz], [-hx, hz]], [[-hx, hz], [hx, hz]], [[hx, -hz], [-hx, -hz]]];
  for (const [L, Rr] of fs) { kit.faceS(Wb, L, Rr, 0, H, CELL.bwallBrick, white, 0, v); kit.faceS(Wb, [Rr[0] * 0.95, Rr[1] * 0.95], [L[0] * 0.95, L[1] * 0.95], 0, H, CELL.brickPlain, white, 0, v); }
  kit.heap(x, z, 1.5 + R(), 0.5 + R() * 0.4, 0x6d5d4c);
  if (collide) W.addOBB(x, z, hx, hz, 0);
}
