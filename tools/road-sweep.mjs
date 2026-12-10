// Every at-grade street in the streamed city, tile by tile: once a district's detail is published, nothing
// solid stands on the carriageway centreline and no building footprint covers it.
//   node tools/road-sweep.mjs [out.jsonl]
// Samples every 10 m on main roads (classes 0-2) and every 20 m on mohalla streets (class 3), from the
// streets exactly as the game decodes them. Exits 1 if any building stands on a street. Other solids are
// listed but allowed: a two-way road's OSM centreline is its median, so median kerbs and flyover piers
// legitimately sit on it.
import fs from 'node:fs';
import { launch, openPage } from './headless.mjs';

const outFile = process.argv[2];
const out = outFile ? fs.createWriteStream(outFile) : null;
const { browser, context } = await launch({ width: 640, height: 360 });
let buildings = 0, solids = 0, samples = 0, unpublished = 0;
try {
  const { page, errors } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => window.__game?.world?.streets, null, { timeout: 180000 });
  const keys = await page.evaluate(() => {
    const W = window.__game.world, size = W.streetTiles.size, tiles = new Map();
    for (const s of W.streets) {
      if (s.br || s.cls > 3 || !s.pts || s.pts.length < 2) continue;
      const step = s.cls <= 2 ? 10 : 20;
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], n = Math.max(1, Math.floor(Math.hypot(bx - ax, bz - az) / step));
        for (let j = 0; j < n; j++) {
          const t = (j + .5) / n, x = ax + (bx - ax) * t, z = az + (bz - az) * t, key = Math.floor(x / size) + ':' + Math.floor(z / size);
          if (!W.streetTiles.byKey.has(key)) continue;
          if (!tiles.has(key)) tiles.set(key, []);
          tiles.get(key).push([x, z, s.cls, s.name || '']);
        }
      }
    }
    window.__sweep = tiles;
    return [...tiles.keys()];
  });
  for (const key of keys) {
    const r = await page.evaluate(async (key) => {
      const g = window.__game, W = g.world, tile = W.streetTiles.byKey.get(key), list = window.__sweep.get(key);
      const [x, z] = list[list.length >> 1], y0 = W.terrainAt(x, z);
      g.setSceneryFocus({ x, z, y: y0 });
      g.camera.position.set(x, y0 + 9, z - 7); g.camera.lookAt(x, y0, z + 15);
      const deadline = performance.now() + 25000;
      while (!tile.published && performance.now() < deadline) { g.draw(); await new Promise(requestAnimationFrame); }
      const hits = [];
      for (const [sx, sz, cls, name] of list) {
        const y = W.terrainAt(sx, sz), house = W.containsBuilding(sx, sz, .3);
        if (house || W.bounds(sx, sz, .35, false, sx, y + .045)) hits.push([Math.round(sx * 10) / 10, Math.round(sz * 10) / 10, cls, name, house ? 'building' : 'solid']);
      }
      return { key, published: tile.published === true, samples: list.length, hits };
    }, key);
    samples += r.samples; if (!r.published) unpublished++;
    for (const h of r.hits) { if (h[4] === 'building') { buildings++; console.log('building on street', key, JSON.stringify(h)); } else solids++; }
    out?.write(JSON.stringify(r) + '\n');
  }
  console.log(JSON.stringify({ tiles: keys.length, samples, unpublished, buildings, otherSolids: solids }));
  if (buildings || unpublished) process.exitCode = 1;
  if (errors.length) { console.error(errors.join('\n')); process.exitCode = 1; }
} finally { out?.end(); await browser.close(); }
