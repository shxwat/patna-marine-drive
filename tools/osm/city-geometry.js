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
