// Add a corridor's building footprints to the streamed city without rebaking the rest of it.
//   node tools/osm/fetch-location.mjs bailey-road && node tools/osm/fetch-msb.mjs --loc bailey-road
//   node tools/osm/build-location.mjs bailey-road && mv assets/locations/bailey-road/map.json tools/osm/cache/bailey-road/
//   node tools/osm/corridor-buildings.mjs bailey-road
// Central Patna uses the same ID in fetch, bake and merge, with no map.json move needed.
// The corridor's map.json is already in the city frame (lat0/lon0 = 25.62 N 85.14 E, tools/osm/locations.mjs).
// Its footprints go through the game's own pipeline in a headless page (street clearance, specs, landmark
// heights, colour and base exactly as the Marine Drive bake does them), skip anything that overlaps a building
// already in the city, and are merged into the 500 m district tiles under assets/osm/city/buildings/; the far
// overview and the clusters are rewritten for the districts that changed. Districts that only the Marine Drive
// bake had are copied in first, so a district file always holds every building in it.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { launch, openPage, ROOT } from '../headless.mjs';
import { LOCATIONS, locationFromArgs } from './locations.mjs';
import { bakeClusters } from './district-clusters.mjs';
import { LANDMARK_ZONES } from '../../src/realmap/landmark-patch.js';

const id = process.argv[2];
const LOC = LOCATIONS[id];
if (!LOC || LOC.lat0 !== 25.62 || LOC.lon0 !== 85.14) { console.error('usage: corridor-buildings.mjs <location in the city frame>'); process.exit(1); }
const { cacheDir } = locationFromArgs(['--loc', id]);
const map = JSON.parse(fs.readFileSync(path.join(cacheDir, 'map.json')));
const chunks = path.join(ROOT, 'assets/osm/chunks'), out = path.join(ROOT, 'assets/osm/city/buildings');
const md = JSON.parse(fs.readFileSync(path.join(chunks, 'index.json')));
const city = JSON.parse(fs.readFileSync(path.join(out, 'index.json')));
const unpack = (dir, name) => JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, name))));
const pack = (stem, bytes) => {
  const bin = gzipSync(bytes, { level: 9 }), name = stem + '_' + createHash('sha256').update(bin).digest('hex').slice(0, 12) + '.gz';
  fs.writeFileSync(path.join(out, name), bin); return name;
};
const SIZE = md.size;
const keyOf = (x, z) => Math.floor(x / SIZE) + ':' + Math.floor(z / SIZE);
const center = (pts) => pts.reduce(([x, z], [a, b]) => [x + a / pts.length, z + b / pts.length], [0, 0]);
const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
const bbox = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; };

// ---------------------------------------------------------------- the game's pipeline, in a page
const { browser, context } = await launch({ width: 480, height: 320 });
let rows;
try {
  const { page } = await openPage(context, '?capture&loc=marine-drive&q=low&ktx2=0&warm=0');
  await page.waitForFunction(() => !!window.__game?.world, null, { timeout: 180000 });
  rows = await page.evaluate(async (records) => {
    const at = (p) => new URL(p, location.href).href;
    const [C, N, H, D, G, L] = await Promise.all(['src/realmap/city.js', 'src/realmap/network.js', 'src/realmap/houses.js', 'src/realmap/data.js', 'src/core/geo.js', 'src/realmap/landmark-patch.js'].map((p) => import(at(p))));
    const osm = await D.loadOSM(undefined, true);
    const streets = C.decodeStreets(osm.streets, new Set(osm.road.links.map((l) => l.streetKey).filter(Boolean)));
    const all = C.decodeBuildings(records);
    // a landmark campus's main outline is kept whole: its internal drives are not public lanes
    const box = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return (x1 - x0) * (z1 - z0); };
    const cen = (pts) => pts.reduce(([x, z], [a, b]) => [x + a / pts.length, z + b / pts.length], [0, 0]);
    const whole = all.filter((b) => { const [cx, cz] = cen(b.pts); return L.LANDMARK_ZONES.some((Z) => Z.replace && Math.hypot(cx - Z.x, cz - Z.z) < Z.r && box(b.pts) > 4000); });
    const list = all.filter((b) => !whole.includes(b));
    const moved = N.clearLanes(list, streets);
    const onRoad = N.clearOfRoads(list, osm.road.links || [], streets);
    const keep = list.filter((b) => !onRoad.has(b)).concat(whole);
    const W = window.__game.world, R = G.rng(9077);
    const land = new D.Land(osm.land);
    for (let i = keep.length - 1; i >= 0; i--) {
      const [x, z] = cen(keep[i].pts);
      if (land.classAt(x, z) === 1) keep.splice(i, 1);
      else H.specFor(keep[i]);
    }
    L.patchLandmarks(keep, L.maidanOutline(land));
    const col = { r: 0, g: 0, b: 0 }, lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    for (const b of keep) {
      const s = b.spec, hex = s.kind === 'shed' ? 0x9a978f : s.kind === 'brick' ? 0xb27a5c : s.kind === 'cement' ? 0xa9a59d : s.paint, k = 0.9 + R() * 0.14;
      col.r = lin(((hex >> 16) & 255) / 255) * k; col.g = lin(((hex >> 8) & 255) / 255) * k; col.b = lin((hex & 255) / 255) * k;
      b.seed = Math.floor(R() * 4);
      let base = -10.4; for (const [x, z] of b.pts) base = Math.min(base, (W.groundAt?.(x, z) ?? -10) - 0.4);
      b.color = [col.r, col.g, col.b]; b.base = base;
      delete b.bb; delete b.rec; delete b.box;
    }
    return { keep, stats: { in: records.length, onRoad: onRoad.size, moved } };
  }, map.buildings);
} finally { await browser.close(); }
console.log(`${rows.stats.in} footprints, ${rows.stats.onRoad} on roads dropped, lanes ${JSON.stringify(rows.stats.moved)}`);

// ---------------------------------------------------------------- merge into the districts
const cityTiles = new Map(city.tiles.map((t) => [t.x + ':' + t.z, t]));
const mdTiles = new Map(md.tiles.map((t) => [t.x + ':' + t.z, t]));
const existing = new Map();   // key -> rows already in the city there
const rowsAt = (key) => {
  if (!existing.has(key)) {
    const ct = cityTiles.get(key), mt = mdTiles.get(key);
    existing.set(key, ct ? (ct.buildings ? unpack(out, ct.buildings) : []) : mt?.buildings ? unpack(chunks, mt.buildings) : []);
  }
  return existing.get(key);
};
const added = new Map(), touchedByReplace = new Set();
let overlap = 0;
for (const b of rows.keep) {
  const [cx, cz] = center(b.pts), key = keyOf(cx, cz), [x0, z0, x1, z1] = bbox(b.pts);
  // anything already there wins (the Ganga Path band and Patna Junction were baked with their own sources)
  const near = [key, ...[[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dz]) => keyOf(cx + dx * 40, cz + dz * 40))];
  const clash = [...new Set(near)].some((k) => rowsAt(k).some((o) => {
    const [a0, b0, a1, b1] = o.bb ||= bbox(o.pts);
    if (a1 < x0 || a0 > x1 || b1 < z0 || b0 > z1) return false;
    const [ox, oz] = center(o.pts);
    return inside(o.pts, cx, cz) || inside(b.pts, ox, oz) || o.pts.some(([x, z]) => inside(b.pts, x, z)) || b.pts.some(([x, z]) => inside(o.pts, x, z));
  }));
  // a landmark campus's own outline replaces the fragments another bake left of it (the High Court, cut up by
  // the junction bake's lane clearance)
  const owner = LANDMARK_ZONES.find((Z) => Z.replace && Math.hypot(cx - Z.x, cz - Z.z) < Z.r && (x1 - x0) * (z1 - z0) > 4000);
  if (clash && owner) {
    for (const k of new Set(near)) { const l = rowsAt(k); for (let i = l.length - 1; i >= 0; i--) { const o = l[i], [ox, oz] = center(o.pts); if (inside(b.pts, ox, oz)) { l.splice(i, 1); touchedByReplace.add(k); } } }
  } else if (clash) { overlap++; continue; }
  if (!added.has(key)) added.set(key, []);
  added.get(key).push(b);
}
const touched = new Set([...added.keys(), ...touchedByReplace]);
const ids = new Set([...touched].map((k) => { const [x, z] = k.split(':').map(Number); return (x << 16) | (z & 65535); }));
const overview = [];
const oldBounds = gunzipSync(fs.readFileSync(path.join(out, city.overview)));
for (let i = 0; i < oldBounds.length; i += 24) if (!ids.has(oldBounds.readInt32LE(i + 20))) overview.push(oldBounds.subarray(i, i + 24));
let total = 0;
for (const key of touched) {
  const [x, z] = key.split(':').map(Number);
  const list = rowsAt(key).concat(added.get(key) || []);
  for (const r of list) delete r.bb;
  total += (added.get(key) || []).length;
  const file = pack('city_' + x + '_' + z, JSON.stringify(list));
  const t = cityTiles.get(key);
  if (t) t.buildings = file; else { const nt = { x, z, buildings: file }; city.tiles.push(nt); cityTiles.set(key, nt); }
  for (const row of list) {
    const [a0, b0, a1, b1] = bbox(row.pts);
    overview.push(Buffer.from(Int32Array.from([...[a0, b0, a1, b1, row.h].map((n) => Math.round(n * 10)), (x << 16) | (z & 65535)]).buffer));
  }
}
const bounds = Buffer.concat(overview);
city.overview = pack('overview', bounds);
bakeClusters(city, bounds, out);
console.log(`${total} buildings added in ${touched.size} districts (${overlap} overlapped existing ones)`);
