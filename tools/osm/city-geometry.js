// Plan-view geometry shared by the building tools (tools/building-audit.mjs, tools/osm/tidy-city-buildings.mjs).
// Runs inside the game page: footprints are rasterised at R metres, the carriageways come from the streets as the
// game decodes them (their real width, s.w, else their class width), and the rebuilt landmarks from their meshes.
export const R = 0.5;

export function inside(pts, x, z) {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
export function boxOf(pts) {
  let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
  for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return [x0, z0, x1, z1];
}
export function areaOf(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  return Math.abs(a) / 2;
}
// cell indices (x / R, z / R floored) of the cells whose centres fall inside the footprint, packed in pairs
export function cellsOf(pts) {
  const [x0, z0, x1, z1] = boxOf(pts), out = [];
  for (let i = Math.floor(x0 / R); i * R < x1; i++) {
    const x = (i + 0.5) * R;
    for (let j = Math.floor(z0 / R); j * R < z1; j++) if (inside(pts, x, (j + 0.5) * R)) out.push(i, j);
  }
  return out;
}
export const cellKey = (i, j) => i * 1048576 + j;

// keep the part of a polygon on the side of the line through (px, pz) with normal (nx, nz) where
// (x - px) * nx + (z - pz) * nz >= 0
export function clipHalfPlane(pts, px, pz, nx, nz) {
  const out = [], s = ([x, z]) => (x - px) * nx + (z - pz) * nz;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], sa = s(a), sb = s(b);
    if (sa >= 0) out.push(a);
    if ((sa >= 0) !== (sb >= 0)) { const t = sa / (sa - sb); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
}
export function convexHull(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], hi = [];
  for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.reverse()) { while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop(); hi.push(q); }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

// The at-grade carriageways (bridges and flyover decks excluded: buildings stand under them), indexed on 40 m cells.
// at(x, z, margin) is the segment whose carriageway, shrunk by margin, contains the point, or null.
export function carriageways(streets, widthOf, maxCls = 4) {
  const grid = new Map();
  for (const s of streets) {
    if (s.br || !s.pts || s.pts.length < 2 || s.cls > maxCls) continue;
    const half = widthOf(s) / 2;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
      if (len < 0.05) continue;
      const seg = { ax, az, bx, bz, dx, dz, len, half, name: s.name || '', cls: s.cls };
      for (let gx = Math.floor((Math.min(ax, bx) - half) / 40); gx <= Math.floor((Math.max(ax, bx) + half) / 40); gx++)
        for (let gz = Math.floor((Math.min(az, bz) - half) / 40); gz <= Math.floor((Math.max(az, bz) + half) / 40); gz++) {
          const k = gx * 100003 + gz; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(seg);
        }
    }
  }
  const at = (x, z, margin = 0.3) => {
    for (const g of grid.get(Math.floor(x / 40) * 100003 + Math.floor(z / 40)) || []) {
      const t = Math.max(0, Math.min(1, ((x - g.ax) * g.dx + (z - g.az) * g.dz) / (g.len * g.len)));
      if (Math.hypot(x - g.ax - g.dx * t, z - g.az - g.dz * t) < g.half - margin) return g;
    }
    return null;
  };
  // true when no point of the axis-aligned box (sampled every `step` m, edges included) is on a carriageway
  const boxClear = (x0, z0, x1, z1, step = 1.5, margin = 0.2) => {
    const nx = Math.max(1, Math.ceil((x1 - x0) / step)), nz = Math.max(1, Math.ceil((z1 - z0) / step));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) if (at(x0 + (x1 - x0) * i / nx, z0 + (z1 - z0) * j / nz, margin)) return false;
    return true;
  };
  return { at, boxClear };
}

// The ground plans of the rebuilt landmarks: every triangle of their meshes projected to the ground and rasterised
// (walls, canopies and overhangs included), as a set of cellKey()s.
export const LANDMARK_MESH = /^(Sabhyata Dwar|Biscomaun Bhawan|Gyan Bhawan|Bapu Sabhagar|Shri Krishna Memorial Hall|Kargil Chowk|Gandhi statue|dome_stone)/;
export function landmarkCells(scene) {
  const cells = new Map();   // cellKey -> landmark name
  const mark = (x, z, name) => cells.set(cellKey(Math.floor(x / R), Math.floor(z / R)), name);
  scene.updateMatrixWorld(true);
  scene.traverse((o) => {
    if (!o.isMesh || !LANDMARK_MESH.test(o.name || '') && !LANDMARK_MESH.test(o.parent?.name || '')) return;
    const pos = o.geometry.attributes.position, idx = o.geometry.index, e = o.matrixWorld.elements, name = o.name;
    const P = (k) => { const x = pos.getX(k), y = pos.getY(k), z = pos.getZ(k); return [e[0] * x + e[4] * y + e[8] * z + e[12], e[2] * x + e[6] * y + e[10] * z + e[14]]; };
    const n = idx ? idx.count : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const a = P(idx ? idx.getX(t) : t), b = P(idx ? idx.getX(t + 1) : t + 1), c = P(idx ? idx.getX(t + 2) : t + 2);
      // the edges (a wall seen from above is a line), then the interior
      for (const [p, q] of [[a, b], [b, c], [c, a]]) {
        const steps = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (R * 0.5));
        for (let s = 0; s <= steps; s++) mark(p[0] + (q[0] - p[0]) * s / (steps || 1), p[1] + (q[1] - p[1]) * s / (steps || 1), name);
      }
      const [x0, z0, x1, z1] = boxOf([a, b, c]);
      if ((x1 - x0) * (z1 - z0) < R * R) continue;
      const tri = [a, b, c];
      for (let i = Math.floor(x0 / R); i * R < x1; i++) for (let j = Math.floor(z0 / R); j * R < z1; j++)
        if (inside(tri, (i + 0.5) * R, (j + 0.5) * R)) cells.set(cellKey(i, j), name);
    }
  });
  return cells;
}

// A clipped ring without repeated points, zero-width spikes (a vertex whose neighbours coincide) or collinear
// back-and-forth runs, as Sutherland-Hodgman leaves where a concave footprint is cut into separate pieces.
export function cleanRing(pts) {
  let p = pts.slice();
  for (let changed = true; changed && p.length > 2;) {
    changed = false;
    const out = [];
    for (let i = 0; i < p.length; i++) {
      const a = out.length ? out[out.length - 1] : p[p.length - 1], b = p[i];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) { changed = true; continue; }
      out.push(b);
    }
    p = out;
    for (let i = 0; i < p.length && p.length > 2; i++) {
      const a = p[(i + p.length - 1) % p.length], b = p[i], c = p[(i + 1) % p.length];
      const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      const dot = (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]);
      if (Math.abs(cross) < 0.02 && (dot < 0 || Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.05 || Math.abs(cross) < 1e-6)) { p.splice(i, 1); i--; changed = true; }
    }
  }
  return p;
}
// true when two non-adjacent edges of the ring cross or touch
export function selfIntersects(pts) {
  const n = pts.length, cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const hit = (p1, p2, q1, q2) => {
    const d1 = cross(q1, q2, p1), d2 = cross(q1, q2, p2), d3 = cross(p1, p2, q1), d4 = cross(p1, p2, q2);
    return ((d1 > 0) !== (d2 > 0) || d1 === 0 || d2 === 0) && ((d3 > 0) !== (d4 > 0) || d3 === 0 || d4 === 0)
      && Math.min(p1[0], p2[0]) <= Math.max(q1[0], q2[0]) && Math.min(q1[0], q2[0]) <= Math.max(p1[0], p2[0])
      && Math.min(p1[1], p2[1]) <= Math.max(q1[1], q2[1]) && Math.min(q1[1], q2[1]) <= Math.max(p1[1], p2[1]);
  };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (hit(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
  }
  return false;
}
// Axis-aligned rectangles that together cover a rasterised footprint (cellsOf), for the far overview: a grid of
// S x S cells whose squares are at least `fill` footprint, merged greedily into the largest rectangles first, at
// most `max`.
// Returns [x0, z0, x1, z1] boxes in metres and the share of the footprint's cells they cover.
export function coverRects(cells, max = 12, fill = 0.6, S = 4) {
  let i0 = Infinity, j0 = Infinity, i1 = -Infinity, j1 = -Infinity;
  for (let k = 0; k < cells.length; k += 2) { i0 = Math.min(i0, cells[k]); i1 = Math.max(i1, cells[k]); j0 = Math.min(j0, cells[k + 1]); j1 = Math.max(j1, cells[k + 1]); }
  if (!cells.length) return { rects: [], covered: 0 };
  const NI = Math.floor((i1 - i0) / S) + 1, NJ = Math.floor((j1 - j0) / S) + 1, count = new Uint8Array(NI * NJ);
  for (let k = 0; k < cells.length; k += 2) count[Math.floor((cells[k] - i0) / S) * NJ + Math.floor((cells[k + 1] - j0) / S)]++;
  const on = new Uint8Array(NI * NJ);
  for (let q = 0; q < on.length; q++) on[q] = count[q] >= S * S * fill ? 1 : 0;
  const rects = []; let covered = 0;
  while (rects.length < max) {
    // the largest all-on rectangle (histogram method over rows)
    let best = null, bestArea = 0;
    const h = new Int32Array(NJ);
    for (let a = 0; a < NI; a++) {
      for (let b = 0; b < NJ; b++) h[b] = on[a * NJ + b] ? h[b] + 1 : 0;
      for (let b = 0; b < NJ; b++) {
        if (!h[b]) continue;
        let minH = h[b];
        for (let e = b; e < NJ && h[e]; e++) {
          minH = Math.min(minH, h[e]);
          const area = minH * (e - b + 1);
          if (area > bestArea) { bestArea = area; best = [a - minH + 1, b, a, e]; }
        }
      }
    }
    if (!best) break;
    const [a0, b0, a1, b1] = best;
    for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) { on[a * NJ + b] = 0; covered += count[a * NJ + b]; }
    // clamp the squares to the cells actually inside the footprint along the outer edges
    rects.push([(i0 + a0 * S) * R, (j0 + b0 * S) * R, Math.min((i0 + (a1 + 1) * S) * R, (i1 + 1) * R), Math.min((j0 + (b1 + 1) * S) * R, (j1 + 1) * R)]);
  }
  return { rects, covered: covered / (cells.length / 2) };
}
