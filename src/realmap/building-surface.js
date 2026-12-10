import * as THREE from '../../lib/three.module.min.js';
import { GROUND } from './data.js';
const V_PER_M = 1 / (8 * 3.2);
const BAY_WIDTHS = [3.15, 3.55, 3.9, 4.25];
const plainUV = Array.from({ length: 4 }, () => [0.007, 0.99]);

function terraceLip(batch, ax, az, bx, bz, top, parapet, normal, color) {
  const x = normal[0] * .16, z = normal[2] * .16, y = top + parapet;
  const a = [ax, y, az], b = [bx, y, bz], c = [bx - x, y, bz - z], d = [ax - x, y, az - z];
  batch.quad(a, b, c, d, [0, 1, 0], plainUV, color);
  batch.quad(d, c, [c[0], top, c[2]], [d[0], top, d[2]], [-normal[0], 0, -normal[2]], plainUV, color);
}
// ---------------------------------------------------------------- buildings
// rec: { pts (CCW), h, type, name, osm }
// far LOD: one quad per wall, whole bays per wall (no stretching), inset `inset` m so the near detail
// (src/realmap/houses.js, built at the true footprint) covers it without a swap
export function insetRing(pts, d) {
  const n = pts.length; if (!d) return pts;
  const out = [];
  for (let i = 0; i < n; i++) {
    const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
    const l1 = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, l2 = Math.hypot(q[0] - c[0], q[1] - c[1]) || 1;
    // outward normals of the two edges (CCW): (dz, -dx)
    const n1x = (c[1] - p[1]) / l1, n1z = -(c[0] - p[0]) / l1, n2x = (q[1] - c[1]) / l2, n2z = -(q[0] - c[0]) / l2;
    let mx = n1x + n2x, mz = n1z + n2z; const ml = Math.hypot(mx, mz);
    if (ml < 1e-3) { out.push(c); continue; }
    mx /= ml; mz /= ml; const k = Math.min(3, 1 / Math.max(0.35, mx * n1x + mz * n1z));
    out.push([c[0] - mx * d * k, c[1] - mz * d * k]);
  }
  return out;
}
export function extrude(T, b, col, base = GROUND - 0.4, inset = 0) {
  const pts = insetRing(b.pts, inset), n = pts.length, top = GROUND + b.h - (inset ? 0.06 : 0);
  let cx = 0, cz = 0; for (const p of pts) { cx += p[0]; cz += p[1]; } cx /= n; cz /= n;
  const B = T.get(cx, cz, 'bld');
  const parapet = b.spec ? Math.max(0, b.spec.parapet - 0.08) : b.type === 4 || b.type === 7 ? 0 : 0.9;
  const seed = (Math.imul(Math.floor(cx * 2), 73856093) ^ Math.imul(Math.floor(cz * 2), 19349663)) >>> 0;
  const bayWidth = BAY_WIDTHS[(seed >>> 7) & 3], rowOffset = ((seed >>> 12) & 7) / 8;
  const terrace = parapet >= .35 && b.h >= 5.5 &&
    ((cx - 33) ** 2 + (cz + 53) ** 2 < 190 ** 2 || (cx + 1780) ** 2 + (cz + 340) ** 2 < 210 ** 2);
  const coping = terrace ? col.clone().multiplyScalar(.68) : null;
  for (let i = 0; i < n; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n], L = Math.hypot(bx - ax, bz - az);
    if (L < 0.05) continue;
    const bays = Math.max(1, Math.round(L / bayWidth)), u0 = ((seed + i * 3) & 7) / 8, u1 = u0 + bays / 8;
    const want = [(bz - az) / L, 0, -(bx - ax) / L];     // outward for CCW (x, z)
    const v0 = rowOffset + (base - GROUND) * V_PER_M, v1 = rowOffset + (top + parapet - GROUND) * V_PER_M;
    const wallTop = terrace ? top : top + parapet;
    const vTop = terrace ? v1 - parapet * V_PER_M : v1;
    B.quad([ax, base, az], [bx, base, bz], [bx, wallTop, bz], [ax, wallTop, az], want, [[u0, v0], [u1, v0], [u1, vTop], [u0, vTop]], col);
    if (terrace) {
      B.quad([ax, top, az], [bx, top, bz], [bx, top + parapet, bz], [ax, top + parapet, az], want, plainUV, coping);
      terraceLip(B, ax, az, bx, bz, top, parapet, want, coping);
    }
  }
  // ground-floor shop fronts (shutters / open shops) on commercial buildings
  if (b.type === 3 || b.shop) {
    const S = T.get(cx, cz, 'shop'); let u = 0;
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n], L = Math.hypot(bx - ax, bz - az);
      if (L < 3) continue;
      const ox = (bz - az) / L * 0.06, oz = -(bx - ax) / L * 0.06, y0 = GROUND, y1 = GROUND + 3.0;
      const u0 = u + (b.seed || 0), u1 = u0 + L / 3.6; u = u1;
      S.quad([ax + ox, y0, az + oz], [bx + ox, y0, bz + oz], [bx + ox, y1, bz + oz], [ax + ox, y1, az + oz], [ox, 0, oz], [[u0 / 4, 0], [u1 / 4, 0], [u1 / 4, 1], [u0 / 4, 1]]);
    }
  }
  // flat roof (slightly darker; uv points at a window-free texel)
  const contour = pts.map((p) => new THREE.Vector2(p[0], p[1]));
  let tris;
  try { tris = THREE.ShapeUtils.triangulateShape(contour, []); } catch { tris = []; }
  const rc = col.clone().multiplyScalar(b.type === 4 ? 0.7 : 0.82);
  const i0 = B.count;
  for (const p of pts) B.vert(p[0], top, p[1], 0, 1, 0, 0.004, 0.992, rc);
  for (const [a, bb, c] of tris) {
    const A = pts[a], Bp = pts[bb], Cp = pts[c];
    const ny = (Bp[1] - A[1]) * (Cp[0] - A[0]) - (Bp[0] - A[0]) * (Cp[1] - A[1]);
    if (ny > 0) B.idx.push(i0 + a, i0 + bb, i0 + c); else B.idx.push(i0 + a, i0 + c, i0 + bb);
  }
  return [cx, cz];
}
