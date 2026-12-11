// Real OSM building footprints (extruded), procedural infill along the real street grid where OSM has
// no footprints yet, real shop signboards on facades, the street network and rooftop water tanks.
import { roadFrame, STREET_WIDTHS, streetWidth, streetWidthKey } from './network.js';
import { streetKey } from './data.js';
import * as THREE from 'three';
import { Tiles } from './batch.js';
import { GROUND, ring } from './data.js';
import { rng } from '../core/geo.js';

const STOREY = 3.2;
// Authentic Patna facades: weathered chalk lime, dusty sandstone, muted ochre, raw cement, terracotta brick
const PALETTE = [0xd6cfc2, 0xcbbfaa, 0xc2a898, 0xcab6a6, 0xbeb492, 0xb29e7e, 0xaab4a4, 0xb4b89e, 0xa4b0b8, 0xb6aeb2, 0xc4b098, 0xa29d94, 0x9e6a52, 0x948f87];
const SHOP_COLS = [['#c8102e', '#ffffff'], ['#ffd400', '#1a1a1a'], ['#0b4f9c', '#ffffff'], ['#0f7b3f', '#ffffff'], ['#f26a1b', '#ffffff'], ['#ffffff', '#b0161d'], ['#5a1d7a', '#ffe680'], ['#111111', '#ffcc33']];

export class SpatialGrid {
  constructor(cell) { this.cell = cell; this.map = new Map(); }
  k(ix, iz) { return ix * 100003 + iz; }
  addBox(x0, z0, x1, z1, item) {
    const c = this.cell;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
      const k = this.k(i, j); let a = this.map.get(k); if (!a) this.map.set(k, a = []); a.push(item);
    }
  }
  around(x, z, r, out = new Set()) {
    const c = this.cell;
    for (let i = Math.floor((x - r) / c); i <= Math.floor((x + r) / c); i++) for (let j = Math.floor((z - r) / c); j <= Math.floor((z + r) / c); j++) {
      const a = this.map.get(this.k(i, j)); if (a) for (const it of a) out.add(it);
    }
    return out;
  }
}

export const insideFootprint = (pts, x, z) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
};

// ---------------------------------------------------------------- streets
export const STREET_W = STREET_WIDTHS;
export function decodeStreets(list, junctionStreets, widths) {
  return list.filter(([, , flat]) => !junctionStreets?.has(streetKey(flat)))
    .map(([cls, br, flat, name]) => {
      const s = { cls, br, pts: ring(flat), name }, w = widths && cls <= 2 && !br && widths[streetWidthKey(s.pts)];
      if (w) { s.w = w[0]; s.wsrc = w[1]; if (w[2]) s.ow = w[2]; }   // ow: one way along (1) or against (-1) pts
      return s;
    });
}
export function buildStreets(streets, T, groundAt) {
  const col = new THREE.Color();
  for (const s of streets) {
    if (s.br) continue; // Elevated ways are built by the bridge renderer.
    const w = streetWidth(s) / 2;
    col.setHex(s.cls <= 1 ? 0x26282e : s.cls <= 3 ? 0x2f3238 : 0x393c43);
    const frames = roadFrame(s.pts);
    const heights = s.pts.map(([x, z]) => groundAt(x, z) + 0.047 - s.cls * 0.004);
    const edge = (i, side) => [s.pts[i][0] + frames[i][0] * w * side,
      heights[i], s.pts[i][1] + frames[i][1] * w * side];
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const j = i + 1, [ax, az] = s.pts[i], [bx, bz] = s.pts[j];
      if (Math.hypot(bx - ax, bz - az) < 0.05) continue;
      T.get((ax + bx) / 2, (az + bz) / 2, 'street').quad(
        edge(i, 1), edge(i, -1), edge(j, -1), edge(j, 1), [0, 1, 0], null, col);
    }
  }
}

export { buildStreetSurface } from './street-surface.js';

export { insetRing } from './building-surface.js';
import { extrude } from './building-surface.js';
export function decodeBuildings(list) {
  return list.map(([type, hdm, tagged, flat, name]) => ({ type, h: hdm / 10, tagged, pts: ring(flat), name, osm: true }));
}

function bbox(pts) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; }

// Occupancy (4 m cells) used to keep infill off OSM buildings, streets, water, parks and the Ganga Path
class Occ {
  constructor() { this.s = new Set(); }
  k(x, z) { return Math.floor(x / 4) * 100003 + Math.floor(z / 4); }
  has(x, z) { return this.s.has(this.k(x, z)); }
  mark(x, z) { this.s.add(this.k(x, z)); }
  markPoly(pts, pad = 0) {
    const [x0, z0, x1, z1] = bbox(pts);
    for (let x = Math.floor((x0 - pad) / 4) * 4 + 2; x < x1 + pad; x += 4) for (let z = Math.floor((z0 - pad) / 4) * 4 + 2; z < z1 + pad; z += 4) if (pad > 0 || insideFootprint(pts, x, z)) this.mark(x, z);
  }
  markSeg(ax, az, bx, bz, w) {
    const L = Math.hypot(bx - ax, bz - az), n = Math.ceil(L / 2);
    for (let i = 0; i <= n; i++) { const t = i / Math.max(1, n), x = ax + (bx - ax) * t, z = az + (bz - az) * t; for (let a = -w; a <= w; a += 2) for (let b = -w; b <= w; b += 2) this.mark(x + a, z + b); }
  }
  free(pts) {
    const [x0, z0, x1, z1] = bbox(pts);
    for (let x = Math.floor(x0 / 4) * 4 + 2; x < x1; x += 4) for (let z = Math.floor(z0 / 4) * 4 + 2; z < z1; z += 4) if (insideFootprint(pts, x, z) && this.has(x, z)) return false;
    return true;
  }
}

const rect = (cx, cz, ux, uz, w, d) => { // w along (ux,uz), d along its left normal; CCW in (x, z)
  const nx = -uz, nz = ux, hw = w / 2;
  const p = [[cx - ux * hw, cz - uz * hw], [cx + ux * hw, cz + uz * hw], [cx + ux * hw + nx * d, cz + uz * hw + nz * d], [cx - ux * hw + nx * d, cz - uz * hw + nz * d]];
  let a = 0; for (let i = 0; i < 4; i++) { const A = p[i], B = p[(i + 1) % 4]; a += A[0] * B[1] - B[0] * A[1]; }
  return a < 0 ? p.reverse() : p;
};

// Procedural infill: plots along real streets on both sides, then a jittered lattice filling blocks
// on the city side. Never on OSM buildings, streets, water, parks, maidans or within 40 m of the Ganga Path.
export function infill({ buildings, streets, land, road, R, citySide, maxDist = 650 }) {
  const occ = new Occ();
  for (const b of buildings) occ.markPoly(b.pts);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) occ.markSeg(s.pts[i][0], s.pts[i][1], s.pts[i + 1][0], s.pts[i + 1][1], STREET_W[s.cls] / 2 + 1);
  const blocked = (x, z) => {
    if (occ.has(x, z)) return true;
    const c = land.classAt(x, z); if (c && c !== 7 && c !== 6) return true;
    const q = road.query(x, z, 44); return !!q;
  };
  const out = [];
  const tryPlace = (pts, type) => {
    for (const [x, z] of pts) if (blocked(x, z)) return false;
    if (!occ.free(pts)) return false;
    let cx = 0, cz = 0; for (const p of pts) { cx += p[0]; cz += p[1]; } cx /= 4; cz /= 4;
    if (blocked(cx, cz)) return false;
    occ.markPoly(pts);
    // Patna mix: mostly 2-4 storeys, some single-storey, a few 5-storey blocks
    const r = R(), storeys = r < 0.1 ? 1 : r < 0.4 ? 2 : r < 0.72 ? 3 : r < 0.92 ? 4 : 5;
    out.push({ pts, h: storeys * STOREY + 0.9, type, osm: false });
    return true;
  };
  // 1) street frontage
  for (const s of streets) {
    if (s.cls > 4) continue;
    const off = STREET_W[s.cls] / 2 + 1.2;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], L = Math.hypot(bx - ax, bz - az);
      if (L < 8) continue;
      const mq = road.query((ax + bx) / 2, (az + bz) / 2, maxDist + 50); if (!mq) continue;
      const ux = (bx - ax) / L, uz = (bz - az) / L;
      for (const side of [1, -1]) {
        let t = 3 + R() * 3;
        while (t < L - 4) {
          const w = 5 + R() * 5, d = 10 + R() * 8;
          const px = ax + ux * (t + w / 2) + (-uz) * off * side, pz = az + uz * (t + w / 2) + ux * off * side;
          // rect grows along its left normal; for the right side flip the direction
          const pts = side > 0 ? rect(px, pz, ux, uz, w, d) : rect(px, pz, -ux, -uz, w, d);
          tryPlace(pts, s.cls <= 2 && R() < 0.55 ? 3 : 1);
          t += w + (R() < 0.12 ? 2 + R() * 5 : 0.15);
        }
      }
    }
  }
  // 2) block fill on the city side, oriented to the nearest street
  const sg = new SpatialGrid(60);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) {
    const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1];
    sg.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz]);
  }
  const zs = road.zRange, step = 13;
  for (let z = zs[0]; z < zs[1]; z += step) for (let x = road.xRange[0]; x < road.xRange[1]; x += step) {
    const jx = x + (R() - 0.5) * 6, jz = z + (R() - 0.5) * 6;
    const q = road.query(jx, jz, maxDist); if (!q || q.d < 44) continue;
    if (!citySide(q)) continue;
    if (blocked(jx, jz)) continue;
    // orientation from the nearest street segment
    let best = null, bd = 1e9;
    for (const [ax, az, bx, bz] of sg.around(jx, jz, 60)) {
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz; if (L2 < 0.25) continue;
      const t = Math.max(0, Math.min(1, ((jx - ax) * dx + (jz - az) * dz) / L2));
      const d = Math.hypot(jx - ax - dx * t, jz - az - dz * t); if (d < bd) { bd = d; best = [dx, dz]; }
    }
    if (!best || bd > 90) continue;      // no street nearby: leave it open (fields, maidans, campuses)
    const L = Math.hypot(best[0], best[1]); if (L < 0.5) continue;
    const ux = best[0] / L, uz = best[1] / L;
    const w = 7 + R() * 5, d = 9 + R() * 6;
    tryPlace(rect(jx - (-uz) * d / 2, jz - ux * d / 2, ux, uz, w, d), 1);
  }
  return out;
}

export function buildBuildings(list, T, R, groundAt = null, inset = 0, baking = false) {
  const col = new THREE.Color(), tanks = [];
  for (const b of list) {
    if (b.visualReplacement) continue;
    if (b.spec) col.setHex(b.spec.kind === 'shed' ? 0x9a978f : b.spec.kind === 'brick' ? 0xb27a5c : b.spec.kind === 'cement' ? 0xa9a59d : b.spec.paint);
    else col.setHex(b.type === 5 ? (R() < 0.5 ? 0xf0e6d2 : 0xe6b36a) : b.type === 4 ? 0x9a978f : PALETTE[(R() * PALETTE.length) | 0]);
    col.multiplyScalar(0.9 + R() * 0.14);
    b.seed = Math.floor(R() * 4);
    let base = GROUND - 0.4; if (groundAt) for (const [x, z] of b.pts) base = Math.min(base, groundAt(x, z) - 0.4);
    if (baking) { b.color = col.toArray(); b.base = base; }
    const [cx, cz] = extrude(T, b, col, base, b.noDetail ? 0 : inset);
    if ((b.noDetail || !inset) && (b.type === 0 || b.type === 1 || b.type === 2) && R() < 0.62 && insideFootprint(b.pts, cx, cz)) tanks.push([cx + (R() - 0.5) * 2, GROUND + b.h, cz + (R() - 0.5) * 2]);
  }
  return tanks;
}

export function buildTanks(tanks) {
  const g = new THREE.CylinderGeometry(0.62, 0.62, 1.25, 10); g.translate(0, 0.62, 0);
  const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0x1b1c1e, roughness: 0.6 }), tanks.length);
  const o = new THREE.Object3D();
  tanks.forEach(([x, y, z], i) => { o.position.set(x, y, z); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  return m;
}

// ---------------------------------------------------------------- signboards
// Places a sign with the real OSM name on the facade nearest each POI, facing the closest street.
// POIs with no footprint nearby get a small two-storey shop building at their real location.
export function placeSigns(pois, buildings, streetGrid, R) {
  const grid = new SpatialGrid(40);
  buildings.forEach((b) => { const [x0, z0, x1, z1] = bbox(b.pts); grid.addBox(x0, z0, x1, z1, b); });
  const extra = [], signs = [];
  const nearestStreetDir = (x, z) => {
    let best = null, bd = 1e9;
    for (const [ax, az, bx, bz] of streetGrid.around(x, z, 80)) {
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      const px = ax + dx * t, pz = az + dz * t, d = Math.hypot(x - px, z - pz); if (d < bd) { bd = d; best = [px - x, pz - z, d]; }
    }
    return best;
  };
  const used = new Map();
  for (const p of pois) {
    if (p.v === 'yes' && p.k === 'building') continue;
    const st = nearestStreetDir(p.x, p.z);
    let pick = null, ps = 1e9;
    for (const b of grid.around(p.x, p.z, 30)) {
      const pts = b.pts, n = pts.length;
      for (let i = 0; i < n; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n], L = Math.hypot(bx - ax, bz - az);
        if (L < 3.2) continue;
        const ux = (bx - ax) / L, uz = (bz - az) / L, nx = uz, nz = -ux;
        const t = Math.max(1.4, Math.min(L - 1.4, (p.x - ax) * ux + (p.z - az) * uz));
        const qx = ax + ux * t, qz = az + uz * t, d = Math.hypot(p.x - qx, p.z - qz);
        let score = d;
        if (st && st[2] > 0.5) { const sx = (p.x + st[0]) - qx, sz = (p.z + st[1]) - qz, sl = Math.hypot(sx, sz) || 1; score -= 8 * (sx * nx + sz * nz) / sl; }
        const k = b; const crowd = (used.get(k) || 0); score += crowd * 3;
        if (d < 30 && score < ps) { ps = score; pick = { b, ax, az, ux, uz, nx, nz, L, t }; }
      }
    }
    if (!pick) {
      // no mapped footprint: a small shop at the real spot, front to the street
      let fx = 1, fz = 0;
      if (st && st[2] > 0.5) { fx = st[0] / st[2]; fz = st[1] / st[2]; }
      const ux = fz, uz = -fx;           // along the street
      const w = 7, d = 8;
      const pts = rect(p.x - fx * d / 2, p.z - fz * d / 2, ux, uz, w, d);
      const b = { pts, h: 2 * STOREY + 0.9, type: 3, osm: false, shop: true };
      extra.push(b);
      // find its street-facing edge
      for (let i = 0; i < 4; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % 4], L = Math.hypot(bx - ax, bz - az), eux = (bx - ax) / L, euz = (bz - az) / L;
        if (euz * fx - eux * fz > 0.7) { pick = { b, ax, az, ux: eux, uz: euz, nx: euz, nz: -eux, L, t: L / 2 }; break; }
      }
      if (!pick) continue;
    }
    used.set(pick.b, (used.get(pick.b) || 0) + 1);
    const slot = used.get(pick.b) - 1;
    const width = Math.min(pick.L - 0.6, Math.max(3.2, 2 + p.n.length * 0.46), 11);
    let t = Math.max(width / 2 + 0.2, Math.min(pick.L - width / 2 - 0.2, pick.t));
    const x = pick.ax + pick.ux * t + pick.nx * 0.18, z = pick.az + pick.uz * t + pick.nz * 0.18;
    const yBase = GROUND + 3.1 + slot * 1.7;
    if (yBase + 1.2 > GROUND + pick.b.h) continue;
    signs.push({ p, x, z, y: yBase, w: width, h: 1.5, nx: pick.nx, nz: pick.nz, col: colourFor(p, R) });
  }
  return { signs, extra };
}

function colourFor(p, R) {
  if (/bank|atm/.test(p.v)) return ['#0b3a75', '#ffffff'];
  if (/hospital|clinic|pharmacy|doctors|dentist|chemist/.test(p.v)) return ['#ffffff', '#0b7a3b'];
  if (/school|college|university|kindergarten|library/.test(p.v)) return ['#7a1b12', '#fff3cf'];
  if (/restaurant|fast_food|cafe|sweets|confectionery|bakery/.test(p.v)) return ['#f26a1b', '#ffffff'];
  if (/place_of_worship/.test(p.v)) return ['#e88a12', '#ffffff'];
  if (/hotel|guest_house/.test(p.v)) return ['#2b1a4f', '#ffd66b'];
  return SHOP_COLS[(R() * SHOP_COLS.length) | 0];
}

// Text atlases (2048 x 2048, 64 boards of 512 x 128 each) and one merged mesh per atlas.
export function buildSignMeshes(signs) {
  const meshes = [], PER = 64;
  for (let a = 0; a < signs.length; a += PER) {
    const list = signs.slice(a, a + PER);
    const c = document.createElement('canvas'); c.width = 2048; c.height = 2048;
    const g = c.getContext('2d');
    const pos = [], nor = [], uv = [], idx = [];
    list.forEach((s, k) => {
      const col = k % 4, row = (k / 4) | 0, X = col * 512, Y = row * 128;
      const [bg, fg] = s.col;
      g.fillStyle = bg; g.fillRect(X, Y, 512, 128);
      g.strokeStyle = fg; g.globalAlpha = 0.5; g.lineWidth = 4; g.strokeRect(X + 6, Y + 6, 500, 116); g.globalAlpha = 1;
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
      const name = s.p.n.toUpperCase(), hi = s.p.hi;
      const fit = (txt, max, size, weight = 'bold', fam = '"Helvetica Neue", Arial, sans-serif') => {
        let f = size; g.font = `${weight} ${f}px ${fam}`;
        while (g.measureText(txt).width > max && f > 14) { f -= 2; g.font = `${weight} ${f}px ${fam}`; }
      };
      if (hi) {
        fit(name, 480, 50); g.fillText(name, X + 256, Y + 44);
        fit(hi, 480, 38, 'bold', '"Kohinoor Devanagari", "Noto Sans Devanagari", sans-serif'); g.fillText(hi, X + 256, Y + 96);
      } else { fit(name, 480, 64); g.fillText(name, X + 256, Y + 66); }
      // geometry: quad facing (nx, nz)
      const ux = s.nz, uz = -s.nx;   // left-to-right for a viewer facing the sign (looking along -n)
      const hw = s.w / 2, y0 = s.y, y1 = s.y + s.h;
      const i0 = pos.length / 3;
      pos.push(s.x - ux * hw, y0, s.z - uz * hw, s.x + ux * hw, y0, s.z + uz * hw, s.x + ux * hw, y1, s.z + uz * hw, s.x - ux * hw, y1, s.z - uz * hw);
      for (let q = 0; q < 4; q++) nor.push(s.nx, 0, s.nz);
      const u0 = X / 2048 + 0.002, u1 = (X + 512) / 2048 - 0.002, v1 = 1 - Y / 2048 - 0.002, v0 = 1 - (Y + 128) / 2048 + 0.002;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      // front face toward the normal: (b-a)x(c-a) must point along n
      const ax = ux * 2 * hw, az = uz * 2 * hw;       // b - a
      const ny = 0, cr = [ /* (b-a) x (0,1,0) */ -az, 0, ax];
      void ny;
      if (cr[0] * s.nx + cr[2] * s.nz > 0) idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3); else idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.6, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    meshes.push(new THREE.Mesh(geo, m));
  }
  return meshes;
}

// Shop-front strip texture: 4 bays per repeat, a mix of rolling shutters and lit open shops.
export function shopTextures() {
  const W = 1024, H = 256, c = document.createElement('canvas'); c.width = W; c.height = H;
  const e = document.createElement('canvas'); e.width = W; e.height = H;
  const g = c.getContext('2d'), ge = e.getContext('2d');
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  const goods = ['#c43b2c', '#e0b03a', '#2f6db0', '#3c8f4a', '#d77a2a', '#8e3d8e', '#f2efe6'];
  for (let k = 0; k < 4; k++) {
    const X = k * 256;
    g.fillStyle = '#5a5650'; g.fillRect(X, 0, 256, H);              // pillars / lintel
    g.fillStyle = '#3e3b37'; g.fillRect(X, 0, 256, 30);
    const open = k === 1 || k === 3;
    if (!open) {
      for (let y = 34; y < H - 6; y += 6) { g.fillStyle = y % 12 ? '#8c8f92' : '#73767a'; g.fillRect(X + 12, y, 232, 6); }
      g.fillStyle = 'rgba(0,0,0,.25)'; g.fillRect(X + 12, H - 14, 232, 8);
    } else {
      g.fillStyle = '#2a2420'; g.fillRect(X + 12, 34, 232, H - 40);
      for (let r = 0; r < 4; r++) for (let q = 0; q < 9; q++) { g.fillStyle = goods[(r * 3 + q * 5 + k) % goods.length]; g.fillRect(X + 18 + q * 25, 44 + r * 46, 20, 34); }
      ge.fillStyle = '#ffd9a0'; ge.globalAlpha = 0.75; ge.fillRect(X + 12, 34, 232, H - 40); ge.globalAlpha = 1;
      g.fillStyle = 'rgba(255,240,200,.15)'; g.fillRect(X + 12, 34, 232, 10);
    }
  }
  const mk = (cv) => { const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8; return t; };
  return { map: mk(c), emissive: mk(e) };
}
