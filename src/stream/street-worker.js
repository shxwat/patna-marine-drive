// Fetch and drape one offline tile at a time. A separate worker owns the map
// grid copy; transferred geometry and contact arrays belong to the main thread.
import { Tiles } from '../realmap/batch.js';
import { buildStreetSurface, indexStreetContacts } from '../realmap/street-surface.js';
import { gridHeight } from '../realmap/grid-height.js';
import { GROUND, Land } from '../realmap/data.js';

import * as THREE from '../../lib/three.module.min.js';
import { extrude } from '../realmap/building-surface.js';
import { maidanOutline, patchLandmarks, dropParkDetections } from '../realmap/landmark-patch.js';

async function unpack(url, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error('District download failed (' + res.status + ')');
  return new Response(res.body.pipeThrough(new DecompressionStream('gzip')));
}

let grid, land, river, maidan, courtModel;
const requests = new Map();
self.onmessage = async ({ data }) => {
  if (data.grid) {
    grid = data.grid; land = Object.assign(Object.create(Land.prototype), data.land);
    river = data.river;
    maidan = maidanOutline(land);
    courtModel = data.courtModel;
    return;
  }
  const { id, url } = data;
  if (data.cancel) { requests.get(id)?.abort(); return; }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  requests.set(id, controller);
  try {
    const [input, allBuildings, foliageBuffer] = await Promise.all([
      url ? unpack(url, controller.signal).then(r => r.arrayBuffer()) : null,
      data.buildings ? unpack(data.buildings, controller.signal).then(r => r.json()) : [],
      data.foliage ? unpack(data.foliage, controller.signal).then(r => r.arrayBuffer()) : new ArrayBuffer(0),
    ]);
    // procedural infill is flagged `estimated`: hidden entirely (drawn and solid alike) when the player turns it off
    const buildings = data.hideEstimated ? allBuildings.filter((b) => !b.estimated && !b.infill) : allBuildings;
    const soft = (x, z) => {
      const c = land.classAt(x, z);
      return c === 1 || c === 2 || c === 6 || river[Math.floor((x - grid.x0) / grid.G) * grid.nz + Math.floor((z - grid.z0) / grid.G)] === 1;
    };
    const tiles = new Tiles(data.size);
    let contact = null;
    if (input) {
      const { walk } = buildStreetSurface(input, tiles, (x, z) => gridHeight(grid, x, z), soft);
      contact = walk.values().next().value;
      if (contact) indexStreetContacts(contact,data.size);
    }
    patchLandmarks(buildings, maidan, courtModel);   // real landmark heights over the survey's estimates
    dropParkDetections(buildings, land);   // machine-detected 'buildings' standing on park lawns
    const color = new THREE.Color();
    for (const b of buildings) {
      if (b.visualReplacement) continue;
      let base = b.base ?? GROUND - .4;
      for (const [x, z] of b.pts) base = Math.min(base, gridHeight(grid, x, z) - .4);
      extrude(tiles, b, color.fromArray(b.color), base, b.noDetail ? 0 : .22);
    }
    const parts = [], buffers = [];
    for (const groups of tiles.map.values()) for (const [kind, batch] of groups) {
      const g = batch.geometry();
      const arrays = Object.fromEntries(Object.entries(g.attributes).map(([k, a]) => [k, a.array]));
      arrays.index = g.index.array;
      for (const a of Object.values(arrays)) buffers.push(a.buffer);
      parts.push({ kind, arrays, center: g.boundingSphere.center.toArray(), radius: g.boundingSphere.radius });
    }
    if (contact) buffers.push(contact.X.buffer, contact.Z.buffer, contact.layer.buffer, contact.tris.buffer, contact.indices.buffer, contact.offsets.buffer);
    buffers.push(foliageBuffer);
    self.postMessage({ id, parts, buildings, contact, foliage: new Float32Array(foliageBuffer) }, buffers);
  } catch (err) {
    self.postMessage({ id, error: err.message });
  } finally { clearTimeout(timeout); requests.delete(id); }
};
