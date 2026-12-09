// Download one playable location's OpenStreetMap extract (Overpass API) into tools/osm/cache/<id>/.
//   node tools/osm/fetch-location.mjs patna-junction [--force]
// Then `node tools/osm/build-location.mjs patna-junction` bakes it into assets/locations/<id>/.
// Data (c) OpenStreetMap contributors, ODbL 1.0. See CREDITS.md.
import fs from 'fs';
import path from 'path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
import { LOCATIONS } from './locations.mjs';
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const UA = 'ganga-sim-dev/1.0';
const id = process.argv[2], force = process.argv.includes('--force');
if (!LOCATIONS[id]) { console.error('usage: fetch-location.mjs <' + Object.keys(LOCATIONS).join('|') + '>'); process.exit(1); }
const B = (LOCATIONS[id].gameBbox || LOCATIONS[id].bbox).join(',');
const CACHE = path.join(HERE, 'cache', id);
fs.mkdirSync(CACHE, { recursive: true });
const LAYERS = {
  rail: `way[railway](${B}); node[railway](${B}); way[public_transport=platform](${B});`,
  streets: `way[highway](${B});`,
  buildings: `way[building](${B}); relation[building](${B}); way["building:part"](${B});`,
  poi: `nwr[name](${B}); node[place](${B});`,
  land: `nwr[landuse](${B}); nwr[leisure](${B}); nwr[natural](${B}); nwr[amenity~"^(parking|taxi|bus_station|fuel)$"](${B});`,
};
const OUT = { rail: 'geom', streets: 'geom', buildings: 'geom', poi: 'center tags', land: 'geom' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function overpass(q) {
  let wait = 8000;
  for (let attempt = 0; attempt < 9; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'data=' + encodeURIComponent(q), signal: AbortSignal.timeout(180000) });
      const text = await res.text();
      if (res.ok && text.trimStart().startsWith('{')) return text;
      console.warn(`  ${url} -> ${res.status} ${text.slice(0, 120).replace(/\s+/g, ' ')}`);
    } catch (e) { console.warn(`  ${url} -> ${e.message}`); }
    await sleep(wait); wait = Math.min(wait * 2, 120000);
  }
  throw new Error('Overpass failed');
}
for (const [name, body] of Object.entries(LAYERS)) {
  if (LOCATIONS[id].layers && !LOCATIONS[id].layers.includes(name)) continue;
  const file = path.join(CACHE, name + '.json');
  if (!force && fs.existsSync(file)) { console.log(`${name}: cached`); continue; }
  const text = await overpass(`[out:json][timeout:120];(${body});out ${OUT[name]};`);
  fs.writeFileSync(file, text);
  console.log(`${name}: ${JSON.parse(text).elements.length} elements`);
  await sleep(2000);
}
