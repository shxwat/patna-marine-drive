// One footprint per building, none on a carriageway, on mapped water or inside a rebuilt landmark, and a far
// skyline that keeps off the roads and the water.
//   node tools/osm/tidy-city-buildings.mjs [--dry] [--keep]   (--keep: leave the replaced files for a running game)
// The city's footprints come from four datasets (OpenStreetMap, Microsoft ML Buildings, Google Open Buildings and
// the procedural infill). Where two of them detected the same house both were kept, so the game raised two boxes
// through each other. This pass works over every district at once (a duplicate often sits in the neighbouring
// district file), rasterised at 0.5 m:
//   - footprints are taken in order of trust: named / surveyed OSM, then detections with a measured height, then
//     detections with an estimated height, then the procedural infill; larger first within a rank
//   - one sharing more than 30% of its area with those already taken is dropped as a duplicate; one sharing less
//     is cut back along the other's nearest side (dropped if under half of it survives)
//   - a detection mostly on mapped water, or standing in a rebuilt landmark's ground plan, is dropped
//   - a footprint on a carriageway (the street's real width, footpath excluded) is cut back to the kerb line
//   - a machine detection wholly on park or pitch land is dropped (landmark-patch.js dropParkDetections)
//   - an outline that crosses itself is tidied (an OSM one else takes its hull, a detection is dropped);
//     every building's spec.area follows its footprint
// Then the far overview is rebuilt for every district: each footprint as its bounding box where that is clear of
// the carriageways and the water, else as up to 6 boxes (12 for a big one) that cover its plan and are, so the cold-district contacts and the
// distant skyline follow the real plan; the clusters are regrouped so that no cluster box spans a street. Signs
// whose wall was dropped go too.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { launch, openPage, ROOT } from '../headless.mjs';

const dry = process.argv.includes('--dry'), keep = process.argv.includes('--keep');
const chunks = path.join(ROOT, 'assets/osm/chunks'), out = path.join(ROOT, 'assets/osm/city/buildings');
const md = JSON.parse(fs.readFileSync(path.join(chunks, 'index.json')));
const city = JSON.parse(fs.readFileSync(path.join(out, 'index.json')));
const unpack = (dir, name) => JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, name))));
const pack = (stem, bytes) => {
  const bin = gzipSync(bytes, { level: 9 }), name = stem + '_' + createHash('sha256').update(bin).digest('hex').slice(0, 12) + '.gz';
  if (!dry) fs.writeFileSync(path.join(out, name), bin);
  return name;
};

// the districts as the game resolves them: a city file wins over the corridor file
const sources = new Map();
for (const t of md.tiles) if (t.buildings) sources.set(t.x + ':' + t.z, { x: t.x, z: t.z, dir: chunks, file: t.buildings });
for (const t of city.tiles) sources.set(t.x + ':' + t.z, t.buildings ? { x: t.x, z: t.z, dir: out, file: t.buildings, own: t } : null);
const tiles = [...sources.values()].filter(Boolean).map((s) => ({ ...s, key: s.x + ':' + s.z, rows: unpack(s.dir, s.file) }));
const info = unpack(out, city.city);   // signs, tanks, seed

const { browser, context } = await launch({ width: 480, height: 320 });
let result;
try {
  const { page } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => !!window.__game?.world?.streetTiles, null, { timeout: 180000 });
  result = await page.evaluate(async ({ tiles, info }) => {
    const at = (p) => new URL(p, location.href).href;
    const [G, N, LP] = await Promise.all([import(at('tools/osm/city-geometry.js')), import(at('src/realmap/network.js')), import(at('src/realmap/landmark-patch.js'))]);
    const { R, cellsOf, cellKey, areaOf, boxOf, clipHalfPlane, convexHull, cleanRing, selfIntersects, coverRects } = G;
    const g = window.__game, W = g.world;
    const road = G.carriageways(W.streets, N.streetWidth, 5);   // every drawn street, the pedestrian ones too
    // far boxes keep off the roads and off the water (mapped water, and the river where the game draws it)
    const dry = (x, z) => W.landClassAt(x, z) !== 1 && !W.river?.wet?.(x, z);
    const boxClear = (x0, z0, x1, z1, step = 1.5) => {
      if (!road.boxClear(x0, z0, x1, z1, step)) return false;
      const nx = Math.max(1, Math.ceil((x1 - x0) / 4)), nz = Math.max(1, Math.ceil((z1 - z0) / 4));
      for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) if (!dry(x0 + (x1 - x0) * i / nx, z0 + (z1 - z0) * j / nz)) return false;
      return true;
    };
    const landmark = G.landmarkCells(g.scene);
    const stats = { buildings: 0, duplicates: 0, trimmedOverlap: 0, droppedOverlap: 0, water: 0, landmark: 0, park: 0, trimmedRoad: 0, droppedRoad: 0, badRing: 0, specArea: 0, boxes: 0, boxesShrunk: 0, boxesHidden: 0, uncovered: 0, signs: 0 };
    const land = { classAt: (x, z) => W.landClassAt(x, z), cell: W.streetTiles.workerInit.land.cell };   // as the street worker sees it

    const B = [];
    tiles.forEach((t, ti) => t.rows.forEach((b, ri) => { if (b.pts?.length > 2) B.push({ b, ti, ri }); }));
    stats.buildings = B.length;
    const rank = (b) => b.name || b.landmark ? 5 : b.src === 'OpenStreetMap' || (!b.src && b.tagged < 2) ? 4
      : b.infill || b.src === 'procedural' || b.osm === false ? 1 : b.hsrc === 'estimated' ? 2 : 3;
    for (const e of B) { e.rank = rank(e.b); e.cells = cellsOf(e.b.pts); e.area = e.cells.length / 2 * R * R; }
    B.sort((p, q) => q.rank - p.rank || q.area - p.area);

    // the footprint holding each cell (index into B, -1 free), in 200 m blocks of cells
    const BLOCK = Math.round(200 / R), blocks = new Map();
    const owner = {
      block(i, j, make) {
        const k = Math.floor(i / BLOCK) * 100003 + Math.floor(j / BLOCK);
        let b = blocks.get(k); if (!b && make) { b = new Int32Array(BLOCK * BLOCK).fill(-1); blocks.set(k, b); }
        return b;
      },
      get(i, j) { const b = this.block(i, j, false); return b ? b[((i % BLOCK + BLOCK) % BLOCK) * BLOCK + (j % BLOCK + BLOCK) % BLOCK] : -1; },
      claim(i, j, v) { const b = this.block(i, j, true), k = ((i % BLOCK + BLOCK) % BLOCK) * BLOCK + (j % BLOCK + BLOCK) % BLOCK; if (b[k] < 0) b[k] = v; },
    };
    const overlapWith = (cells) => {
      const by = new Map(); let n = 0;
      for (let k = 0; k < cells.length; k += 2) {
        const o = owner.get(cells[k], cells[k + 1]);
        if (o >= 0) { n++; by.set(o, (by.get(o) || 0) + 1); }
      }
      return { area: n * R * R, by };
    };
    const tolerance = (area) => Math.max(1.5, area * 0.06);   // shared party walls and survey jitter
    // the cut that keeps most of `pts` off the hull of `other`: the outside of one of its sides, 0.1 m clear
    const cutAway = (pts, other) => {
      const hull = convexHull(other), sgn = areaSigned(hull) > 0 ? 1 : -1;
      let best = null, bestArea = 0;
      for (let i = 0; i < hull.length; i++) {
        const [ax, az] = hull[i], [bx, bz] = hull[(i + 1) % hull.length], len = Math.hypot(bx - ax, bz - az);
        if (len < 0.5) continue;
        const nx = sgn * (bz - az) / len, nz = -sgn * (bx - ax) / len;   // outward
        const kept = clipHalfPlane(pts, ax + nx * 0.1, az + nz * 0.1, nx, nz);
        if (kept.length > 2) { const a = areaOf(kept); if (a > bestArea) { bestArea = a; best = kept; } }
      }
      return best;
    };
    // shoelace: positive when the ring runs counter-clockwise in (x, z)
    const areaSigned = (pts) => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; return a / 2; };
    const wetShare = (cells) => {
      let n = 0, w = 0;
      for (let k = 0; k < cells.length; k += 8) { n++; if (W.landClassAt((cells[k] + 0.5) * R, (cells[k + 1] + 0.5) * R) === 1) w++; }
      return n ? w / n : 0;
    };
    const inLandmark = (cells) => { let n = 0; for (let k = 0; k < cells.length; k += 2) if (landmark.has(cellKey(cells[k], cells[k + 1]))) n++; return n * R * R; };
    const onRoad = (cells) => {
      let n = 0, seg = null;
      for (let k = 0; k < cells.length; k += 2) { const s = road.at((cells[k] + 0.5) * R, (cells[k + 1] + 0.5) * R, 0.3); if (s) { n++; seg ||= s; } }
      return { area: n * R * R, seg };
    };
    // cut a footprint back to the kerb line of the segment it stands on (0.4 m clear), on its own side
    const kerbCut = (pts, s) => {
      const c = pts.reduce(([x, z], [a, b]) => [x + a / pts.length, z + b / pts.length], [0, 0]);
      const ux = s.dx / s.len, uz = s.dz / s.len; let nx = -uz, nz = ux;
      if ((c[0] - s.ax) * nx + (c[1] - s.az) * nz < 0) { nx = -nx; nz = -nz; }
      const kept = clipHalfPlane(pts, s.ax + nx * (s.half + 0.4), s.az + nz * (s.half + 0.4), nx, nz);
      return kept.length > 2 ? kept : null;
    };
    const drop = (e) => { e.dropped = e.b.dropped = true; tiles[e.ti].dirty = true; };
    const reshape = (e, pts) => { e.b.pts = cleanRing(pts); e.cells = cellsOf(e.b.pts); e.area = e.cells.length / 2 * R * R; tiles[e.ti].dirty = true; e.reshaped = true; };

    for (let idx = 0; idx < B.length; idx++) {
      const e = B[idx], area0 = e.area;
      if (e.rank < 4 && wetShare(e.cells) > 0.5) { drop(e); stats.water++; continue; }
      if (e.rank < 5 && inLandmark(e.cells) > Math.max(1, e.area * 0.05)) { drop(e); stats.landmark++; continue; }
      if (LP.dropParkDetections([e.b], land)) { drop(e); stats.park++; continue; }
      let ov = overlapWith(e.cells);
      // a large detection drawn over a smaller, more trusted footprint swallows it while sharing little of its own area
      const engulfs = [...ov.by].some(([o, n]) => n * R * R > Math.max(1.5, B[o].area * 0.3));
      if (ov.area > tolerance(e.area) || engulfs) {
        if (ov.area > e.area * 0.3) { drop(e); stats.duplicates++; continue; }
        // cut back along the sides of the footprints it runs into, largest share first
        let pts = e.b.pts;
        for (const [o] of [...ov.by].sort((p, q) => q[1] - p[1])) { const kept = pts && cutAway(pts, B[o].b.pts); if (kept) pts = kept; }
        const cells = pts ? cellsOf(pts) : [], area = cells.length / 2 * R * R;
        const after = pts && overlapWith(cells);
        if (!pts || area < Math.max(12, area0 * 0.5) || after.area > tolerance(area) || [...after.by].some(([o, n]) => n * R * R > Math.max(1.5, B[o].area * 0.3))) { drop(e); stats.droppedOverlap++; continue; }
        reshape(e, pts); stats.trimmedOverlap++;
      }
      if (!e.b.name && !e.b.landmark) {
        for (let pass = 0; pass < 3; pass++) {
          const r = onRoad(e.cells);
          if (r.area <= 2) break;
          const pts = kerbCut(e.b.pts, r.seg), cells = pts ? cellsOf(pts) : [], area = cells.length / 2 * R * R;
          if (!pts || area < Math.max(12, area0 * 0.5)) { drop(e); stats.droppedRoad++; break; }
          reshape(e, pts); if (pass === 0) stats.trimmedRoad++;
        }
        if (e.dropped) continue;
        if (onRoad(e.cells).area > 2) { drop(e); stats.droppedRoad++; continue; }
      }
      // an outline that crosses itself (a cut, or a machine detection traced that way) triangulates into slivers
      // across the street: tidy it, else an OSM building keeps its hull and a detection goes
      if (e.b.pts.length < 3 || selfIntersects(e.b.pts)) {
        const clean = cleanRing(e.b.pts);
        if (clean.length > 2 && !selfIntersects(clean)) reshape(e, clean);
        else if (e.rank >= 4) reshape(e, convexHull(e.b.pts));
        else { drop(e); stats.badRing++; continue; }
      }
      for (let k = 0; k < e.cells.length; k += 2) owner.claim(e.cells[k], e.cells[k + 1], idx);
    }

    // every kept footprint's spec (storeys, roof details) follows its footprint's real area
    const kept = B.filter((e) => !e.dropped);
    // What the game's landmark patch (landmark-patch.js) does to each footprint when its district loads: the ones it
    // removes (the maidan, cleared landmark grounds, Golghar park) or replaces with a model (the High Court).
    // A removed one gets no far box; a replaced one keeps one bounding box, which patchOverview recognises and hides.
    const maidan = LP.maidanOutline(land), patched = new Map();
    for (const e of kept) {
      const list = patched.get(e.ti) || []; patched.set(e.ti, list);
      list.push({ e, pts: e.b.pts, name: e.b.name, h: e.b.h, spec: { ...e.b.spec } });
    }
    for (const list of patched.values()) {
      const all = list.slice();
      LP.patchLandmarks(list, maidan, true);
      const left = new Set(list);
      for (const c of all) { if (!left.has(c)) c.e.removed = true; else if (c.visualReplacement) c.e.special = true; }
    }
    for (const e of kept) {
      const area = areaOf(e.b.pts);
      if (e.b.spec && Math.abs(e.b.spec.area - area) > Math.max(0.5, area * 0.02)) { e.b.spec.area = Math.round(area * 100) / 100; tiles[e.ti].dirty = true; stats.specArea++; }
    }
    // the far overview: the footprint as boxes that cover it and stand clear of the roads and the water
    const overview = [];
    const shrink = (b, cx, cz) => {
      for (const s of [1, 0.85, 0.7, 0.55, 0.4, 0.25]) {
        const q = [cx - (cx - b[0]) * s, cz - (cz - b[1]) * s, cx + (b[2] - cx) * s, cz + (b[3] - cz) * s];
        if (boxClear(...q, 1)) { if (s < 1) stats.boxesShrunk++; return q; }
      }
      return null;
    };
    let cellsAll = 0, cellsCovered = 0;
    for (const e of kept) {
      const t = tiles[e.ti], id = t.x << 16 | t.z & 65535, whole = boxOf(e.b.pts);
      let boxes = [];
      // its bounding box, as before, wherever that (or that drawn in by up to a metre) is off the roads
      const covers = (q) => { let n = 0, k = 0; for (; k < e.cells.length; k += 8) { const x = (e.cells[k] + 0.5) * R, z = (e.cells[k + 1] + 0.5) * R; if (x >= q[0] && x <= q[2] && z >= q[1] && z <= q[3]) n++; } return n >= Math.ceil(k / 8) * 0.8; };
      const inset = [0, 0.5, 1].map((d) => [whole[0] + d, whole[1] + d, whole[2] - d, whole[3] - d]).find((q) => q[2] - q[0] > 1 && q[3] - q[1] > 1 && covers(q) && boxClear(...q, 1));
      if (e.removed) continue;   // the game takes it away whenever its district loads: no far box either
      if (e.special) boxes = [whole];
      else if (inset) boxes = [inset];
      else {
        const { rects } = coverRects(e.cells, e.area > 400 ? 12 : 6, 0.5, 2);   // up to 6 boxes (12 for a big one) on a 1 m grid
        for (const r of rects) { const q = shrink(r, (r[0] + r[2]) / 2, (r[1] + r[3]) / 2); if (q) boxes.push(q); }
        if (!boxes.length) {
          let cx = 0, cz = 0; for (let k = 0; k < e.cells.length; k += 2) { cx += e.cells[k]; cz += e.cells[k + 1]; }
          const n = e.cells.length / 2 || 1, q = shrink(whole, (cx / n + 0.5) * R, (cz / n + 0.5) * R);
          if (q) boxes.push(q);
        }
      }
      if (!boxes.length) {
        // no box of it stands clear of the roads: a machine detection there is a misplaced one and goes
        if (e.rank < 4) { drop(e); stats.droppedRoad++; continue; }
        stats.boxesHidden++; (stats.hiddenAt ||= []).push(whole.map((v) => Math.round(v)));
        continue;
      }
      // how much of the footprint the boxes cover (a sample of its cells)
      for (let k = 0; k < e.cells.length; k += 16) {
        const x = (e.cells[k] + 0.5) * R, z = (e.cells[k + 1] + 0.5) * R; cellsAll++;
        if (boxes.some((q) => x >= q[0] && x <= q[2] && z >= q[1] && z <= q[3])) cellsCovered++;
      }
      e.boxes = boxes; stats.boxes += boxes.length;
      for (const q of boxes) overview.push(...q.map((v) => Math.round(v * 10)), Math.round(e.b.h * 10), id);
    }
    stats.uncovered = +(1 - cellsCovered / Math.max(1, cellsAll)).toFixed(4);
    // a shop sign whose wall was dropped would hang in the air: keep the ones within 0.8 m of a kept footprint's edge
    const edges = new Map(), ek = (x, z) => Math.floor(x / 20) * 100003 + Math.floor(z / 20);
    for (const e of kept) if (!e.removed && !e.dropped) for (let i = 0; i < e.b.pts.length; i++) {
      const a = e.b.pts[i], c = e.b.pts[(i + 1) % e.b.pts.length];
      for (const k of new Set([ek(a[0], a[1]), ek(c[0], c[1]), ek((a[0] + c[0]) / 2, (a[1] + c[1]) / 2)])) { if (!edges.has(k)) edges.set(k, []); edges.get(k).push(a, c); }
    }
    const onWall = (x, z) => {
      for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) {
        const list = edges.get((Math.floor(x / 20) + dx) * 100003 + Math.floor(z / 20) + dz) || [];
        for (let i = 0; i < list.length; i += 2) {
          const [ax, az] = list[i], [bx, bz] = list[i + 1], vx = bx - ax, vz = bz - az, L2 = vx * vx + vz * vz || 1;
          const t = Math.max(0, Math.min(1, ((x - ax) * vx + (z - az) * vz) / L2));
          if (Math.hypot(x - ax - vx * t, z - az - vz * t) < 0.8) return true;
        }
      }
      return false;
    };
    const nearModel = (x, z) => { for (let dx = -4; dx <= 4; dx++) for (let dz = -4; dz <= 4; dz++) if (landmark.has(cellKey(Math.floor(x / R) + dx, Math.floor(z / R) + dz))) return true; return false; };
    const signs = info.signs.filter((sg) => { const x = sg.x - (sg.nx || 0) * 0.18, z = sg.z - (sg.nz || 0) * 0.18; return onWall(x, z) || nearModel(x, z); });
    stats.signs = info.signs.length - signs.length;
    // clusters: per district, the boxes in each 120 m cell merged greedily while the merged box stays off the roads
    const clusters = [], groups = new Map();
    for (const e of kept) for (const b of e.boxes || []) {
      const t = tiles[e.ti], id = t.x << 16 | t.z & 65535;
      const key = id + ':' + Math.floor((b[0] + b[2]) / 120) + ':' + Math.floor((b[1] + b[3]) / 120);
      if (!groups.has(key)) groups.set(key, { id, list: [] });
      groups.get(key).list.push([...b, e.b.h]);
    }
    const errors = new Map();
    for (const { id, list } of groups.values()) {
      const merged = [];
      for (const b of list.sort((p, q) => p[0] - q[0] || p[1] - q[1])) {
        let into = null;
        for (const c of merged) {
          const m = [Math.min(c[0], b[0]), Math.min(c[1], b[1]), Math.max(c[2], b[2]), Math.max(c[3], b[3])];
          if (boxClear(m[0], m[1], m[2], m[3], 3)) { into = c; c[0] = m[0]; c[1] = m[1]; c[2] = m[2]; c[3] = m[3]; c[4] = Math.max(c[4], b[4]); break; }
        }
        if (!into) merged.push(b.slice());
      }
      for (const c of merged) {
        clusters.push(...c.slice(0, 4).map((v) => Math.round(v * 10)), Math.round(c[4] * 10), id);
      }
      // the district's horizontal error, as district-clusters.mjs measures it: its largest single box
      for (const b of list) errors.set(id, Math.max(errors.get(id) || 0, Math.hypot(b[2] - b[0], b[3] - b[1])));
    }
    const changed = tiles.map((t, ti) => t.dirty ? { ti, rows: t.rows.filter((b) => !b.dropped) } : null).filter(Boolean);
    return { stats, changed, overview, clusters, errors: [...errors], signs };
  }, { tiles, info });
} finally { await browser.close(); }

const { stats, changed, overview, clusters, errors, signs } = result;
for (const c of changed) {
  const t = tiles[c.ti], name = pack('city_' + t.x + '_' + t.z, JSON.stringify(c.rows));
  if (t.own) { if (t.own.buildings !== name && !dry && !keep) fs.rmSync(path.join(out, t.own.buildings), { force: true }); t.own.buildings = name; }
  else city.tiles.push({ x: t.x, z: t.z, buildings: name });
}
const oldOverview = city.overview, oldClusters = city.clusters, oldCity = city.city;
city.overview = pack('overview', Buffer.from(Int32Array.from(overview).buffer));
city.clusters = pack('clusters', Buffer.from(Int32Array.from(clusters).buffer));
city.city = pack('city', JSON.stringify({ ...info, signs }));
const err = new Map(errors);
for (const t of city.tiles) t.error = Math.ceil(err.get((t.x << 16) | (t.z & 65535)) || 8);
if (!dry) {
  if (!keep) for (const f of [oldOverview, oldClusters, oldCity]) if (f !== city.overview && f !== city.clusters && f !== city.city) fs.rmSync(path.join(out, f), { force: true });
  const file = path.join(out, 'index.json');
  fs.writeFileSync(file + '.tmp', JSON.stringify(city)); fs.renameSync(file + '.tmp', file);
}
console.log(JSON.stringify({ ...stats, districtsChanged: changed.length, overview: overview.length / 6, clusters: clusters.length / 6, dry }));
