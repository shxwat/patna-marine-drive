import * as THREE from 'three';
import { buildRealWorld, loadRealMap } from '../../src/locations/marine-drive/world.js';
import { cityTransform } from '../../src/locations/patna-junction/geo.js';
import { LAND_RGB } from '../../src/realmap/terrain.js';
import { buildAbutments } from '../../src/realmap/abutments.js';
import { PLACES } from '../../src/locations/patna-junction/index.js';

function readTile(worker, tile, size, id) {
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => data.error
      ? reject(new Error(tile.key + ': ' + data.error)) : resolve(data);
    worker.onerror = (event) => reject(new Error(event.message));
    worker.postMessage({ id, url: tile.url, buildings: tile.buildings, size });
  });
}

function geometryFrom(arrays) {
  const geometry = new THREE.BufferGeometry();
  for (const [name, array] of Object.entries(arrays)) {
    if (name === 'index') geometry.setIndex(new THREE.BufferAttribute(array, 1));
    else geometry.setAttribute(name, new THREE.BufferAttribute(array, name === 'uv' ? 2 : 3));
  }
  return geometry;
}

function sampleView(lane, distance) {
  const p = lane.sample(distance, {});
  const x = p.x - Math.sin(p.yaw) * 11, z = p.z - Math.cos(p.yaw) * 11;
  return { x, z, y: p.y + 4.8, yaw: p.yaw };
}

export async function exportCity({ add, progress, placementsOnly = false }) {
  const source = new THREE.Group();
  const osm = await loadRealMap(new URL('../../assets/osm/', import.meta.url).href);
  const world = await buildRealWorld(source, { low: true }, { osm, progress });
  world.setNight(0);
  const { origin } = cityTransform;
  const originY = world.terrainAt(origin.x, origin.z);
  const streetTiles = world.streetTiles;
  if (!streetTiles) throw new Error('Full Patna street bake is required');
  const river = world.lanePaths[0];
  let bailey, baileyDistance, maximumClearance = -1;
  for (const lane of world.baileyRoad?.routes ?? []) {
    if (lane.name !== 'Bailey Road through') continue;
    for (let distance = 12; distance < lane.len - 12; distance += 12) {
      const point = lane.sample(distance, {});
      const clearance = point.y - world.terrainAt(point.x, point.z);
      if (clearance <= maximumClearance) continue;
      bailey = lane;
      baileyDistance = distance;
      maximumClearance = clearance;
    }
  }
  const toLocal = ({ x, y, z, yaw }) => ({ x: x - origin.x, y: y - originY, z: z - origin.z, yaw });
  const views = [{ name: 'Ganga Path', ...toLocal(sampleView(river, river.len * 0.28)) }];
  if (bailey) views.push({ name: 'Bailey Road', ...toLocal(sampleView(bailey, baileyDistance)) });
  views.push({ name: 'Patna Junction', ...PLACES.forecourt });
  source.position.set(-origin.x, -originY, -origin.z);
  source.updateMatrixWorld(true);
  const streetlights = source.children.filter((mesh) => /streetlight (poles|heads)$/.test(mesh.name));
  for (const mesh of streetlights) add(mesh, 'StreetFurniture');
  if (placementsOnly) {
    streetTiles.worker.terminate();
    return { world, views };
  }
  const colors = LAND_RGB.map((rgb) => new THREE.Color().setRGB(...rgb.map((value) => value / 255), THREE.SRGBColorSpace));
  const lamp = /lamp|streetlight|mast|gantry/i;
  for (const mesh of source.children) {
    if (mesh.userData.districtProxy || streetlights.includes(mesh)) continue;
    if (mesh.name.startsWith('tile ') && mesh.material === streetTiles.materials.street) continue;
    if (mesh.isInstancedMesh && !lamp.test(mesh.name)) continue;
    if (mesh.isGroup) {
      // These static landmark groups live outside the streamed building tiles.
      if (/landmark|golghar|stupa|maidan|high court/i.test(mesh.name)) add(mesh, 'Landmarks');
      continue;
    }
    if (!mesh.isMesh) continue;
    const g = mesh.geometry;
    if (!mesh.name && !g.hasAttribute('color') && mesh.material.roughness === 1
      && g.hasAttribute('uv') && g.attributes.position.count >= 100) {
      const pos = g.attributes.position;
      const attr = new THREE.Float32BufferAttribute(new Float32Array(pos.count * 3), 3);
      for (let i = 0; i < pos.count; i++) {
        const color = colors[world.landClassAt(pos.getX(i), pos.getZ(i))] ?? colors[0];
        attr.setXYZ(i, color.r, color.g, color.b);
      }
      g.setAttribute('color', attr);
      mesh.userData.nativeTerrain = true;
    }
    if (/far bank trees|boatmen|wake|kans|shrubs|bushes|studs/i.test(mesh.name)) continue;
    const layer = /river|pond/i.test(mesh.name) ? 'Water'
      : mesh.name.startsWith('floodplain ') || mesh.userData.nativeTerrain ? 'Terrain' : 'City';
    add(mesh, layer);
  }
  for (const mesh of buildAbutments(world.cws).meshes) {
    mesh.matrixWorld.copy(source.matrixWorld);
    add(mesh, 'City');
    mesh.geometry.dispose();
  }
  const worker = streetTiles.worker;
  if (!worker) throw new Error('No worker for the baked districts');
  const tiles = streetTiles.tiles.filter((tile) => tile.url || tile.buildings);
  let buildings = 0, roadTiles = 0;
  try {
    for (const [index, tile] of tiles.entries()) {
      const { parts, buildings: records } = await readTile(worker, tile, streetTiles.size, index + 1);
      buildings += records.length;
      if (tile.url) roadTiles++;
      for (const { kind, arrays } of parts) {
        const mesh = new THREE.Mesh(geometryFrom(arrays), streetTiles.materials[kind]);
        mesh.name = 'tile ' + tile.key + ' ' + kind;
        mesh.matrixWorld.copy(source.matrixWorld);
        add(mesh, kind === 'bld' ? 'CityBlocks' : 'CityStreets');
        mesh.geometry.dispose();
      }
      if ((index + 1) % 80 === 0) progress('Preparing district ' + (index + 1) + ' of ' + tiles.length);
    }
  } finally {
    worker.terminate();
  }
  return { world, views, stats: { roadTiles, buildings, riverKm: world.stats.roadKm, originY } };
}
