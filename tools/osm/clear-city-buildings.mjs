// Keep every street in the streamed city clear of building footprints.
//   node tools/osm/clear-city-buildings.mjs
// District files come from two bakes (the Marine Drive corridor under assets/osm/chunks and the later
// city districts under assets/osm/city/buildings). Each was cleared against the streets it knew about,
// so a centreline restored or added afterwards (street-replacements.json, extra-streets.json) can run
// through a house. This pass takes the streets exactly as the running game decodes them, applies the
// game's own clearance (clearLanes, then clearOfRoads), and writes every district it changes into
// assets/osm/city/buildings, then the far overview and the clusters for those districts.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, gunzipSync } from 'node:zlib';
import { launch, openPage, ROOT } from '../headless.mjs';
import { bakeClusters } from './district-clusters.mjs';

const chunks = path.join(ROOT, 'assets/osm/chunks'), out = path.join(ROOT, 'assets/osm/city/buildings');
const md = JSON.parse(fs.readFileSync(path.join(chunks, 'index.json')));
const city = JSON.parse(fs.readFileSync(path.join(out, 'index.json')));
const unpack = (dir, name) => JSON.parse(gunzipSync(fs.readFileSync(path.join(dir, name))));
const pack = (stem, bytes) => {
  const bin = gzipSync(bytes, { level: 9 }), name = stem + '_' + createHash('sha256').update(bin).digest('hex').slice(0, 12) + '.gz';
  fs.writeFileSync(path.join(out, name), bin); return name;
};

// the districts as the game resolves them: a city file wins over the corridor file
const sources = new Map();
for (const t of md.tiles) if (t.buildings) sources.set(t.x + ':' + t.z, { x: t.x, z: t.z, dir: chunks, file: t.buildings });
for (const t of city.tiles) sources.set(t.x + ':' + t.z, t.buildings ? { x: t.x, z: t.z, dir: out, file: t.buildings, own: t } : null);

const { browser, context } = await launch({ width: 480, height: 320 });
const changed = new Map(), totals = { moved: 0, split: 0, trimmed: 0, dropped: 0, onRoad: 0 };
try {
  const { page } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => !!window.__game?.world?.streets, null, { timeout: 180000 });
  await page.evaluate(async () => {
    const at = (p) => new URL(p, location.href).href;
    const [N, L] = await Promise.all(['src/realmap/network.js', 'src/realmap/landmark-patch.js'].map((p) => import(at(p))));
    const W = window.__game.world;
    const streets = W.streets.filter((s) => !s.br && s.pts?.length > 1).map((s) => ({ cls: s.cls, br: 0, pts: s.pts.map(([x, z]) => [x, z]) }));
    const links = W.osm?.road?.links || [];
    const area = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return (x1 - x0) * (z1 - z0); };
    const cen = (pts) => pts.reduce(([x, z], [a, b]) => [x + a / pts.length, z + b / pts.length], [0, 0]);
    window.__clear = (rows) => {
      // a landmark campus's main outline stays whole (its drives are not public lanes), and so does a named
      // OSM building: its outline is surveyed, so a lane through it is a mapped passage, not a bad detection
      const whole = rows.filter((b) => {
        if (b.landmark || b.name) return true;
        const [cx, cz] = cen(b.pts);
        return L.LANDMARK_ZONES.some((Z) => Z.replace && Math.hypot(cx - Z.x, cz - Z.z) < Z.r && area(b.pts) > 4000);
      });
      const list = rows.filter((b) => !whole.includes(b));
      const r = N.clearLanes(list, streets);
      const onRoad = N.clearOfRoads(list, links, streets);
      return { rows: list.filter((b) => !onRoad.has(b)).concat(whole), stats: { ...r, onRoad: onRoad.size } };
    };
  });
  for (const [key, src] of sources) {
    if (!src) continue;
    const before = unpack(src.dir, src.file);
    const { rows, stats } = await page.evaluate((rows) => window.__clear(rows), before);
    for (const k of Object.keys(totals)) totals[k] += stats[k] || 0;
    if (JSON.stringify(rows) !== JSON.stringify(before)) changed.set(key, { ...src, rows, stats });
  }
} finally { await browser.close(); }

// write the changed districts, then the overview entries and clusters for them
const ids = new Set();
for (const [key, c] of changed) {
  const name = pack('city_' + c.x + '_' + c.z, JSON.stringify(c.rows));
  if (c.own) { if (c.own.buildings !== name) fs.rmSync(path.join(out, c.own.buildings), { force: true }); c.own.buildings = name; }
  else city.tiles.push({ x: c.x, z: c.z, buildings: name });
  ids.add(c.x << 16 | c.z & 65535);
  console.log(key, JSON.stringify(c.stats));
}
const old = gunzipSync(fs.readFileSync(path.join(out, city.overview))), overview = [];
for (let i = 0; i < old.length; i += 24) if (!ids.has(old.readInt32LE(i + 20))) overview.push(old.subarray(i, i + 24));
for (const c of changed.values()) for (const row of c.rows) {
  const xs = row.pts.map((p) => p[0]), zs = row.pts.map((p) => p[1]);
  const v = [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), row.h].map((n) => Math.round(n * 10));
  overview.push(Buffer.from(Int32Array.from([...v, c.x << 16 | c.z & 65535]).buffer));
}
const bounds = Buffer.concat(overview), oldOverview = city.overview, oldClusters = city.clusters;
city.overview = pack('overview', bounds);
bakeClusters(city, bounds, out);
for (const f of [oldOverview, oldClusters]) if (f !== city.overview && f !== city.clusters) fs.rmSync(path.join(out, f), { force: true });
console.log(changed.size, 'districts changed', JSON.stringify(totals));
