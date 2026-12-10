import fs from 'node:fs/promises';
import { promisify } from 'node:util';
import { gunzip } from 'node:zlib';
import { cityTransform } from '../../src/locations/patna-junction/geo.js';
import { GROUND } from '../../src/realmap/data.js';

const unpack = promisify(gunzip);
const directory = new URL('../../assets/osm/chunks/', import.meta.url);
const species = ['peepal', 'peepal', 'ashoka', 'eucalyptus', 'peepal'];

export async function cityFoliage(originY = GROUND) {
  const { tiles } = JSON.parse(await fs.readFile(new URL('index.json', directory), 'utf8'));
  const { origin, scaleZ } = cityTransform;
  const trees = [], spacing = 14;
  const occupied = new Set();
  for (const tile of tiles) {
    if (!tile.low) continue;
    const rows = await unpack(await fs.readFile(new URL(tile.low, directory)));
    const count = rows.length / 80;
    const sample = Math.max(1, Math.floor(count / 18));
    for (let i = 0; i < count; i += sample) {
      const o = i * 80, kind = rows.readFloatLE(o);
      if (kind < 0 || kind >= species.length) continue;
      const x = rows.readFloatLE(o + 52) - origin.x, z = rows.readFloatLE(o + 60) - origin.z;
      if (Math.abs(x - 65) < 215 && Math.abs(z / scaleZ - 15) < 220) continue;
      const key = Math.round(x / spacing) + ':' + Math.round(z / spacing);
      if (occupied.has(key)) continue;
      occupied.add(key);
      const a = rows.readFloatLE(o + 4), b = rows.readFloatLE(o + 12);
      const scale = Math.min(1.3, Math.max(0.3, Math.hypot(a, b)));
      trees.push({ mesh: 'Tree_' + species[kind], x, y: rows.readFloatLE(o + 56) - originY, z, scale,
        yaw: Math.atan2(-b, a), city: true });
    }
  }
  return trees;
}
