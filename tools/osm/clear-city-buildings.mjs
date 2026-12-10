// Keep every street in the streamed city clear of building footprints.
//   node tools/osm/clear-city-buildings.mjs [augment.json]
// With an augment file (tools/osm/real-buildings.py), real heights, real footprints and the infill decisions
// are applied first, each building recording its footprint source (`src`) and height source (`hsrc`).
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
const augment = process.argv[2] ? JSON.parse(fs.readFileSync(process.argv[2])).districts : null;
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
const changed = new Map(), totals = { moved: 0, split: 0, trimmed: 0, dropped: 0, onRoad: 0, heights: 0, added: 0, infillDropped: 0, authored: 0 };
try {
  const { page } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => !!window.__game?.world?.streets, null, { timeout: 180000 });
  await page.evaluate(async () => {
    const at = (p) => new URL(p, location.href).href;
    const [N, L, H] = await Promise.all(['src/realmap/network.js', 'src/realmap/landmark-patch.js', 'src/realmap/houses.js'].map((p) => import(at(p))));
    const W = window.__game.world;
    const streets = W.streets.filter((s) => !s.br && s.pts?.length > 1).map((s) => ({ cls: s.cls, br: 0, pts: s.pts.map(([x, z]) => [x, z]) }));
    const links = W.osm?.road?.links || [];
    const area = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return (x1 - x0) * (z1 - z0); };
    const cen = (pts) => pts.reduce(([x, z], [a, b]) => [x + a / pts.length, z + b / pts.length], [0, 0]);
    const lin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
    let seed = 9077; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const finish = (b) => {   // spec, colour and base exactly as corridor-buildings.mjs bakes them
      delete b.spec; H.specFor(b);
      const s = b.spec, hex = s.kind === 'shed' ? 0x9a978f : s.kind === 'brick' ? 0xb27a5c : s.kind === 'cement' ? 0xa9a59d : s.paint, k = 0.9 + R() * 0.14;
      b.color = [lin(((hex >> 16) & 255) / 255) * k, lin(((hex >> 8) & 255) / 255) * k, lin((hex & 255) / 255) * k];
      b.seed = Math.floor(R() * 4);
      let base = -10.4; for (const [x, z] of b.pts) base = Math.min(base, (W.groundAt?.(x, z) ?? -10) - 0.4);
      b.base = base;
    };
    // Authored and open ground an Overture detection must not fill: the Patna Junction tracks, platforms, station
    // and forecourt (their sheds and canopies, and parked buses, read as buildings from above), the landmark sites,
    // Golghar Park, and park / pitch land (Gandhi Maidan and the other open grounds)
    const [FC, PJ, rail] = await Promise.all([import(at('src/locations/patna-junction/forecourt.js')), import(at('src/locations/patna-junction/geo.js')),
      fetch(at('assets/locations/patna-junction/rail.json')).then((r) => r.json())]);
    const { origin, scaleZ } = PJ.cityTransform;
    const segDist = (x, z, p) => { let d = Infinity; for (let i = 0; i + 3 < p.length; i += 2) { const ax = p[i], az = p[i + 1], dx = p[i + 2] - ax, dz = p[i + 3] - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))); d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t)); } return d; };
    const station = [rail.station?.p, rail.building?.p].filter(Boolean);
    const authored = (x, z) => {
      const lx = x - origin.x, lz = (z - origin.z) / scaleZ;
      if (Math.abs(lx) < 1500 && Math.abs(lz) < 1500) {
        if (FC.forecourtContains(lx, lz, 6)) return true;
        if (rail.tracks.some((t) => segDist(lx, lz, t.p) < 30) || rail.platforms.some((t) => segDist(lx, lz, t.p) < 14)) return true;
        if (station.some((p) => segDist(lx, lz, p.concat(p.slice(0, 2))) < 10 || insideFlat(p, lx, lz))) return true;
      }
      if (L.LANDMARK_CLEAR.some((c) => Math.hypot(x - c.x, z - c.z) < c.r + 10) || L.LANDMARK_ZONES.some((Z) => Math.hypot(x - Z.x, z - Z.z) < Z.r)) return true;
      const cls = W.landClassAt(x, z);
      return L.inGolgharPark(x, z) || cls === 4 || cls === 5;
    };
    const insideFlat = (p, x, z) => { let c = false; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) { const xi = p[i], zi = p[i + 1], xj = p[j], zj = p[j + 1]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    const SRC = (b) => b.infill || b.osm === false ? 'procedural' : b.tagged >= 2 ? 'Microsoft ML Buildings' : 'OpenStreetMap';
    window.__augment = (rows, aug) => {
      const stats = { heights: 0, added: 0, dropped: 0, authored: 0 };
      for (const b of rows) b.src ||= SRC(b);
      for (const [i, h, hsrc] of aug.set) {
        const b = rows[i]; b.hsrc = hsrc;
        if (h != null && Math.abs(h - b.h) > 0.5) { b.h = h; finish(b); stats.heights++; }
      }
      for (const b of rows) if (b.infill) b.estimated = true;
      const drop = new Set(aug.drop.map((i) => rows[i]));
      for (const a of aug.add) {
        const [cx, cz] = cen(a.pts), cls = W.landClassAt(cx, cz);
        if (cls === 1 || cls === 2) continue;   // a detection on the river or a sandbank
        if (a.pts.some(([x, z]) => authored(x, z)) || authored(cx, cz)) { stats.authored++; continue; }
        const area = Math.abs(a.pts.reduce((s, p, i) => { const q = a.pts[(i + 1) % a.pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
        const est = (area < 45 ? 1 + Math.floor(R() * 2) : 2 + Math.floor(R() * 3.2)) * 3.2 + 0.9;
        const b = { type: 0, h: a.h ?? est, tagged: a.hsrc === 'recorded' ? 1 : 2, pts: a.pts, osm: a.src === 'OpenStreetMap', src: a.src, ovt: a.id, hsrc: a.hsrc };
        finish(b); rows.push(b); stats.added++;
      }
      stats.dropped = drop.size;
      return { rows: rows.filter((b) => !drop.has(b)), stats };
    };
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
    const before = unpack(src.dir, src.file), aug = augment?.[key];
    const { rows, stats } = await page.evaluate(({ rows, aug }) => {
      let a = null; if (aug) { a = window.__augment(rows, aug); rows = a.rows; }
      const c = window.__clear(rows);
      return a ? { rows: c.rows, stats: { ...c.stats, heights: a.stats.heights, added: a.stats.added, infillDropped: a.stats.dropped, authored: a.stats.authored } } : c;
    }, { rows: structuredClone(before), aug });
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
