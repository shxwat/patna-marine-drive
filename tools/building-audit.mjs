// Every footprint the streamed city raises, as the street worker raises it (landmark patch, park detections,
// visual replacements), checked against the others, the water, the carriageways and the landmark models.
//   node tools/building-audit.mjs [out.json]
// Rasterises at 0.5 m. Reports:
//   overlap     pairs of footprints sharing more than 4 m² (`dup`: more than 30% of the smaller one)
//   water       footprints with more than half their area on water (mapped water, or the drawn river)
//   carriageway footprints covering more than 2 m² of a street's carriageway (its width, not the footpath)
//   landmark    footprints inside a rebuilt landmark's ground plan (its meshes projected to the ground)
// Exits 1 when any `dup`, water, carriageway or landmark finding remains.
import fs from 'node:fs';
import { launch, openPage } from './headless.mjs';

const outFile = process.argv[2];
const { browser, context } = await launch({ width: 480, height: 320 });
try {
  const { page, errors } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => window.__game?.world?.streetTiles, null, { timeout: 180000 });
  const report = await page.evaluate(async () => {
    const at = (p) => new URL(p, location.href).href;
    const [L, N] = await Promise.all([import(at('src/realmap/landmark-patch.js')), import(at('src/realmap/network.js'))]);
    const W = window.__game.world, ST = W.streetTiles, init = ST.workerInit;
    const land = { classAt: (x, z) => W.landClassAt(x, z) };
    const maidan = L.maidanOutline(land);
    // the river where the game draws it (riverside.js: below the live water level inside the river model), and
    // mapped water elsewhere (ponds, tanks, side channels)
    const wet = (x, z) => W.landClassAt(x, z) === 1 || !!W.river?.wet?.(x, z);
    const unpack = async (url) => new Response((await fetch(url)).body.pipeThrough(new DecompressionStream('gzip'))).json();
    const B = [];
    for (const t of ST.tiles) {
      if (!t.buildings) continue;
      const rows = await unpack(t.buildings);
      L.patchLandmarks(rows, maidan, init.courtModel);
      L.dropParkDetections?.(rows, land);
      for (const b of rows) if (!b.visualReplacement && b.pts?.length > 2) { b.tile = t.key; B.push(b); }
    }
    const R = 0.5, C = 200;
    const box = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; };
    const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    // each footprint's cells: [x, z] centres at R
    const cellsOf = (b) => {
      const [x0, z0, x1, z1] = b.box, out = [];
      for (let x = Math.floor(x0 / R) * R + R / 2; x < x1; x += R) for (let z = Math.floor(z0 / R) * R + R / 2; z < z1; z += R) if (inside(b.pts, x, z)) out.push(x, z);
      return out;
    };
    const buckets = new Map();
    B.forEach((b, i) => {
      b.box = box(b.pts); b.cells = cellsOf(b); b.area = b.cells.length / 2 * R * R;
      for (let gx = Math.floor(b.box[0] / C); gx <= Math.floor(b.box[2] / C); gx++) for (let gz = Math.floor(b.box[1] / C); gz <= Math.floor(b.box[3] / C); gz++) {
        const k = gx + ':' + gz; if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i);
      }
    });
    // overlaps
    const pairs = new Map(), N2 = C / R;
    for (const [k, ids] of buckets) {
      const [gx, gz] = k.split(':').map(Number), own = new Int32Array(N2 * N2).fill(-1);
      for (const i of ids) {
        const c = B[i].cells;
        for (let n = 0; n < c.length; n += 2) {
          const a = Math.floor((c[n] - gx * C) / R), d = Math.floor((c[n + 1] - gz * C) / R);
          if (a < 0 || d < 0 || a >= N2 || d >= N2) continue;
          const o = own[a * N2 + d];
          if (o < 0) own[a * N2 + d] = i;
          else { const key = o + ',' + i; pairs.set(key, (pairs.get(key) || 0) + R * R); }
        }
      }
    }
    const desc = (b) => ({ tile: b.tile, src: b.src || '?', hsrc: b.hsrc || '?', h: Math.round(b.h * 10) / 10, area: Math.round(b.area), at: b.box.slice(0, 2).map((v) => Math.round(v)), landmark: b.landmark || undefined });
    const overlap = [];
    for (const [key, a] of pairs) {
      if (a <= 4) continue;
      const [i, j] = key.split(',').map(Number), frac = a / Math.max(1, Math.min(B[i].area, B[j].area));
      overlap.push({ a: Math.round(a), frac: Math.round(frac * 100) / 100, A: desc(B[i]), B: desc(B[j]) });
    }
    overlap.sort((p, q) => q.a - p.a);
    // water
    const water = [];
    for (const b of B) {
      let w = 0, n = 0; const c = b.cells;
      for (let k = 0; k < c.length; k += 8) { n++; if (wet(c[k], c[k + 1])) w++; }
      if (n && w / n > 0.5) water.push({ ...desc(b), wet: Math.round(w / n * 100) / 100 });
    }
    // carriageways (bridges and elevated roads excluded: houses stand under them)
    const segs = new Map();
    for (const s of W.streets) {
      if (s.br || !s.pts || s.pts.length < 2 || s.cls > 5) continue;
      const half = N.streetWidth(s) / 2;
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], seg = [ax, az, bx, bz, half, s.name || '', s.cls];
        for (let gx = Math.floor((Math.min(ax, bx) - half) / 40); gx <= Math.floor((Math.max(ax, bx) + half) / 40); gx++)
          for (let gz = Math.floor((Math.min(az, bz) - half) / 40); gz <= Math.floor((Math.max(az, bz) + half) / 40); gz++) {
            const k = gx + ':' + gz; if (!segs.has(k)) segs.set(k, []); segs.get(k).push(seg);
          }
      }
    }
    const onRoad = (x, z) => {
      for (const [ax, az, bx, bz, half, name, cls] of segs.get(Math.floor(x / 40) + ':' + Math.floor(z / 40)) || []) {
        const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
        if (Math.hypot(x - ax - dx * t, z - az - dz * t) < half - 0.3) return [name, cls];
      }
      return null;
    };
    const carriageway = [];
    for (const b of B) {
      if (b.landmark || b.name) continue;
      let n = 0, hit = null; const c = b.cells;
      for (let k = 0; k < c.length; k += 2) { const r = onRoad(c[k], c[k + 1]); if (r) { n++; hit = r; } }
      if (n * R * R > 2) carriageway.push({ ...desc(b), onRoad: n * R * R, street: hit[0], cls: hit[1] });
    }
    // the rebuilt landmarks' ground plans (their meshes projected to the ground)
    const G = await import(at('tools/osm/city-geometry.js')), plan = G.landmarkCells(window.__game.scene);
    const landmark = [];
    for (const b of B) {
      if (b.landmark) continue;
      let n = 0, model = ''; const c = b.cells;
      for (let k = 0; k < c.length; k += 2) { const m = plan.get(G.cellKey(Math.floor(c[k] / G.R), Math.floor(c[k + 1] / G.R))); if (m) { n++; model = m; } }
      if (n * R * R > 1) landmark.push({ ...desc(b), model, inside: n * R * R });
    }
    return {
      buildings: B.length,
      overlap: { pairs: overlap.length, dup: overlap.filter((o) => o.frac > 0.3).length, top: overlap.slice(0, 40) },
      water: { count: water.length, list: water },
      carriageway: { count: carriageway.length, list: carriageway.sort((p, q) => q.onRoad - p.onRoad) },
      landmark: { count: landmark.length, list: landmark },
    };
  });
  if (outFile) fs.writeFileSync(outFile, JSON.stringify(report, null, 1));
  const { buildings, overlap, water, carriageway, landmark } = report;
  console.log(JSON.stringify({ buildings, overlapPairs: overlap.pairs, duplicates: overlap.dup, water: water.count, carriageway: carriageway.count, landmark: landmark.count }));
  if (overlap.dup || water.count || carriageway.count || landmark.count) process.exitCode = 1;
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
} finally { await browser.close(); }
