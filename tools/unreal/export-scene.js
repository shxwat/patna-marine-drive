import * as THREE from 'three';
import { GLTFExporter } from '../node_modules/three/examples/jsm/exporters/GLTFExporter.js';
import { mergeGeometries } from '../../lib/addons/BufferGeometryUtils.js';
import { A, loadAll } from '../../src/core/assets.js';
import { build, loadData, PLACES } from '../../src/locations/patna-junction/index.js';
import { stationProps } from '../../src/locations/patna-junction/life.js';
import { templeTrees } from '../../src/locations/patna-junction/forecourt.js';
import { streetTreeLocations } from './planting.js';
import { BOTANY, barkMaterial } from '../../src/realmap/botany.js';
import { plantCards } from '../../src/realmap/trees.js';
import { exportCity } from './city.js';
import { stageTraffic } from './traffic.js';

const CELL_METRES = 200;
const FRAME = [-230, -320, 360, 345];
const TEXTURE_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap'];
const nodeName = (value) => value.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '');
const tileIndex = (value) => (value < 0 ? 'm' : 'p') + Math.abs(value);

function readSurface(mesh) {
  const category = mesh.name.startsWith('tile ') ? mesh.name.split(' ').at(-1) : null;
  if (['street', 'road', 'deck', 'link', 'marked', 'junction'].includes(category)) return category;
  if (mesh.name === 'Ganga river' || mesh.name === 'city ponds') return 'water';
  if (mesh.name.startsWith('floodplain ') || mesh.userData.nativeTerrain) return 'terrain';
  if (category === 'conc') return 'concrete';
  if (mesh.name === 'pj ground') return 'ground';
  if (mesh.name === 'Station and Mandir plaza') return 'pavers';
  return '';
}

function portableMaterial(source, surface, materials, prefix = '') {
  const key = source.uuid + ':' + surface + ':' + prefix;
  if (materials.has(key)) return materials.get(key);
  const material = source.isMeshStandardMaterial ? source.clone() : new THREE.MeshStandardMaterial({
    color: source.color ?? 0xffffff, map: source.map ?? null, side: source.side,
    transparent: source.transparent, opacity: source.opacity, alphaTest: source.alphaTest,
  });
  const namedSurface = { road: 'NativeRoad', deck: 'NativeDeck', concrete: 'NativeConcrete', water: 'RiverWater' };
  material.name = prefix + nodeName(namedSurface[surface] || source.name || surface || 'PatnaSurface') + '_' + materials.size;
  if (prefix === 'TrafficPaint_') material.color.setRGB(1, 1, 1);
  material.vertexColors = true;
  material.userData = {};
  material.bumpMap = null;
  material.bumpScale = 1;
  if (['street', 'road', 'deck', 'link', 'marked', 'junction'].includes(surface)) {
    if (surface !== 'street') {
      material.map = A.tex.rx.asphalt.map;
      material.color.setRGB(1, 1, 1);
    }
    material.normalMap = A.tex.rx.asphalt.nor;
    material.normalScale.setScalar(0.42);
    material.roughnessMap = A.tex.rx.asphalt.rough;
  }
  if (surface === 'water') {
    material.color.setHex(0x50676d);
    material.normalMap = A.tex.roadside.waterNormal;
    material.normalScale.setScalar(0.19);
    material.metalness = 0.12;
    material.roughness = 0.32;
    material.transparent = false;
    material.opacity = 1;
  }
  const set = { concrete: A.tex.concrete, pavers: A.tex.pavers, ground: A.tex.rx.soil, terrain: A.tex.rx.soil }[surface];
  if (set) {
    material.map = set.map;
    material.normalMap = set.nor;
    material.normalScale.setScalar(surface === 'pavers' ? 0.52 : 0.38);
    material.roughnessMap = surface === 'pavers' ? null : set.rough;
    if (surface === 'pavers') material.roughness = 0.95;
    material.color.setRGB(1, 1, 1);
  }
  for (const slot of TEXTURE_SLOTS) {
    if (material[slot] && !material[slot].image?.width) material[slot] = null;
  }
  materials.set(key, material);
  return material;
}

function portableGeometry(source, range, matrix, surface, tint) {
  const position = source.getAttribute('position');
  const normal = source.getAttribute('normal');
  const color = source.getAttribute('color');
  const uv = source.getAttribute('uv');
  const uv1 = source.getAttribute('uv1');
  const index = source.getIndex();
  const count = range.count;
  const geometry = new THREE.BufferGeometry();
  const coordinates = new Map(), vertices = [], faces = [];
  const mirrored = matrix.determinant() < 0;
  for (let i = 0; i < count; i++) {
    const corner = i % 3;
    const offset = mirrored && corner ? i + (corner === 1 ? 1 : -1) : i;
    const v = index ? index.getX(range.start + offset) : range.start + offset;
    if (!coordinates.has(v)) {
      coordinates.set(v, vertices.length);
      vertices.push(v);
    }
    faces.push(coordinates.get(v));
  }
  const out = {};
  for (const [key, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2], ['uv1', 2]]) {
    out[key] = new THREE.BufferAttribute(new Float32Array(size * vertices.length), size);
    geometry.setAttribute(key, out[key]);
  }
  geometry.setIndex(faces);
  const p = new THREE.Vector3(), n = new THREE.Vector3();
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(matrix);
  const metresPerTile = { street: 1.96, road: 1.96, deck: 1.96, link: 1.96, marked: 1.96,
    junction: 1.96, concrete: 2, pavers: 1.88, ground: 3, terrain: 3, water: 16 }[surface];
  const first = new THREE.Vector3().fromBufferAttribute(position, vertices[0]).applyMatrix4(matrix);
  const originU = metresPerTile ? Math.floor(first.x / metresPerTile) : 0;
  const originV = metresPerTile ? Math.floor(first.z / metresPerTile) : 0;
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    p.fromBufferAttribute(position, v).applyMatrix4(matrix);
    if (normal) n.fromBufferAttribute(normal, v).applyNormalMatrix(normalMatrix);
    if (!normal || n.lengthSq() < 0.5) n.set(0, 1, 0);
    out.position.setXYZ(i, p.x, p.y, p.z);
    out.normal.setXYZ(i, n.x, n.y, n.z);
    const rgb = surface === 'pavers' && n.y > 0.8 ? [0.88, 0.87, 0.84]
      : color ? [color.getX(v), color.getY(v), color.getZ(v)] : [1, 1, 1];
    out.color.setXYZ(i, rgb[0] * tint.r, rgb[1] * tint.g, rgb[2] * tint.b);
    const u = uv?.getX(v) ?? 0, texV = uv?.getY(v) ?? 0;
    const vertical = surface === 'concrete' && Math.abs(n.y) < 0.5;
    const projU = vertical && Math.abs(n.x) > Math.abs(n.z) ? p.z / metresPerTile - originV : p.x / metresPerTile - originU;
    const projV = vertical ? p.y / metresPerTile : p.z / metresPerTile - originV;
    out.uv.setXY(i, metresPerTile ? projU : u, metresPerTile ? projV : texV);
    const useSourceUV = surface === 'road' || surface === 'deck' || surface === 'concrete';
    out.uv1.setXY(i, useSourceUV ? u : uv1?.getX(v) ?? u, useSourceUV ? -texV : uv1?.getY(v) ?? texV);
  }
  return geometry;
}

function addMesh(mesh, layer, buckets, materials, city = false) {
  const geometry = mesh.geometry;
  if (!mesh.isMesh || mesh.isSkinnedMesh || !geometry?.attributes.position) return;
  if (mesh.name.includes('|far') || mesh.name.startsWith('train:')) return;
  if (layer === 'LocalInfrastructure' && / (street|bld)$/.test(mesh.name)) return;
  if (mesh.isInstancedMesh && mesh.count > 100 && geometry.attributes.position.count > 1500) return;
  const surface = readSurface(mesh);
  const count = geometry.index?.count ?? geometry.attributes.position.count;
  const ranges = Array.isArray(mesh.material) ? geometry.groups : [{ start: 0, count, materialIndex: 0 }];
  if (!geometry.boundingBox) geometry.computeBoundingBox();
  const centre = geometry.boundingBox.getCenter(new THREE.Vector3());
  const matrix = new THREE.Matrix4(), instance = new THREE.Matrix4();
  const point = new THREE.Vector3(), tint = new THREE.Color();
  for (let i = 0, n = mesh.isInstancedMesh ? mesh.count : 1; i < n; i++) {
    matrix.copy(mesh.matrixWorld);
    tint.setRGB(1, 1, 1);
    if (mesh.isInstancedMesh) {
      mesh.getMatrixAt(i, instance);
      matrix.multiply(instance);
      if (mesh.instanceColor) mesh.getColorAt(i, tint);
    }
    point.copy(centre).applyMatrix4(matrix);
    if (!Number.isFinite(point.x + point.y + point.z)) throw new Error('Invalid position in ' + mesh.name);
    const tileSize = city ? 500 : CELL_METRES;
    const x = tileIndex(Math.floor(point.x / tileSize)), z = tileIndex(Math.floor(point.z / tileSize));
    const bounds = geometry.boundingBox.clone().applyMatrix4(matrix);
    const inDistrict = bounds.max.x >= FRAME[0] && bounds.min.x <= FRAME[2] &&
      bounds.max.z >= FRAME[1] && bounds.min.z <= FRAME[3];
    if (!city && !inDistrict && !mesh.name.endsWith(' bld')) continue;
    const key = layer + '_' + x + '_' + z;
    const fileGroup = city && !['Landmarks', 'StreetFurniture'].includes(layer)
      ? layer + '_' + tileIndex(Math.floor(point.x / 2500)) + '_' + tileIndex(Math.floor(point.z / 2500))
      : layer === 'Rail' ? key : layer;
    if (!buckets.has(fileGroup)) buckets.set(fileGroup, new Map());
    const cells = buckets.get(fileGroup);
    if (!cells.has(key)) cells.set(key, new Map());
    const tile = cells.get(key);
    for (const range of ranges) {
      const source = Array.isArray(mesh.material) ? mesh.material[range.materialIndex] : mesh.material;
      if (!source?.visible || !range.count || range.count % 3 || range.start + range.count > count) continue;
      if (!source.isMeshStandardMaterial && !source.isMeshBasicMaterial && !source.isMeshLambertMaterial) continue;
      const material = portableMaterial(source, surface, materials);
      if (!tile.has(material)) tile.set(material, []);
      tile.get(material).push(portableGeometry(geometry, range, matrix, surface, tint));
    }
  }
}

function collect(root, layer, buckets, materials, city = false) {
  if (root.isLOD) {
    if (root.levels.length) collect(root.levels[0].object, layer, buckets, materials, city);
    return;
  }
  if (!root.visible && !city) return;
  addMesh(root, layer, buckets, materials, city);
  for (const child of root.children) collect(child, layer, buckets, materials, city);
}

function collectVehicles(parked, buckets, materials) {
  const cells = new Map();
  const matrix = new THREE.Matrix4();
  const white = new THREE.Color(0xffffff);
  const paintable = new Set(parked.filter(({ col }) => col !== undefined).map(({ variant }) => variant));
  for (const variant of new Set(parked.map((vehicle) => vehicle.variant))) {
    const grouped = new Map();
    for (const part of A.veh[variant].parts) {
      if (part.rider) continue;
      const paint = paintable.has(variant) && !part.wheel
        && (part.mat.userData.paint || /body|^primary(?:_|$)/i.test(part.mat.name));
      const material = portableMaterial(part.mat, '', materials, paint ? 'TrafficPaint_' : 'Traffic_');
      if (!grouped.has(material)) grouped.set(material, []);
      const count = part.geo.index?.count ?? part.geo.attributes.position.count;
      grouped.get(material).push(portableGeometry(part.geo, { start: 0, count }, matrix, '', white));
    }
    cells.set('Vehicle_' + variant, grouped);
  }
  if (cells.size) buckets.set('Vehicles', cells);
  return parked.map(({ x, y, z, yaw, variant, col }) => ({
    mesh: 'Vehicle_' + variant, x, y: y + 0.02, z, yaw,
    color: col === undefined ? undefined : new THREE.Color(col).toArray(),
  }));
}

async function collectFoliage(world, buckets, materials) {
  const cells = new Map();
  const leafTexture = plantCards();
  const bark = barkMaterial();
  await Promise.all([leafTexture, bark.map].map(texture => {
    if (texture.image?.width) return;
    return new Promise((resolve, reject) => {
      const images = new THREE.LoadingManager(resolve, undefined, reject);
      new THREE.ImageLoader(images).load(texture === leafTexture
        ? new URL('../../assets/tex/trees/plant_cards.webp', import.meta.url).href
        : new URL('../../assets/tex/trees/tree_a_branch_diff.jpg', import.meta.url).href, image => {
        texture.image = image;
      });
    });
  }));
  bark.name = 'Patna bark';
  const leaves = new THREE.MeshStandardMaterial({
    name: 'Patna leaf sprays', map: leafTexture, alphaTest: 0.45,
    side: THREE.DoubleSide, roughness: 0.94, vertexColors: true,
  });
  const streetTrees = streetTreeLocations(world, FRAME, templeTrees);
  const allTrees = [...templeTrees, ...streetTrees];
  const identity = new THREE.Matrix4(), white = new THREE.Color(0xffffff);
  const species = ['peepal', 'peepal', 'ashoka', 'eucalyptus'];
  for (const name of new Set(allTrees.map((tree) => species[tree[3]]))) {
    const kit = BOTANY[name];
    const { wood, leaves: leafGeometry } = kit.build(kit.seed);
    const uv = leafGeometry.attributes.uv, cell = leafGeometry.attributes.cellFix;
    for (let i = 0; i < uv.count; i++) {
      const atlasCell = cell.getX(i);
      const u = THREE.MathUtils.clamp(uv.getX(i), 0.012, 0.988);
      const v = THREE.MathUtils.clamp(uv.getY(i), 0.01, 0.99);
      uv.setXY(i, (atlasCell % 4 + u) / 4, (v - Math.floor(atlasCell / 4)) / 2 + 0.5);
    }
    const grouped = new Map();
    for (const [geometry, material] of [[wood, bark], [leafGeometry, leaves]]) {
      const range = { start: 0, count: geometry.index.count };
      grouped.set(portableMaterial(material, '', materials),
        [portableGeometry(geometry, range, identity, '', white)]);
      geometry.dispose();
    }
    cells.set('Tree_' + name, grouped);
  }
  buckets.set('Foliage', cells);
  return allTrees.map(([x, z, scale, kind], i) => ({
    mesh: 'Tree_' + species[kind], x, y: world.groundAt(x, z), z, yaw: i * 2.399963, scale,
  }));
}

export async function exportJunction(placementsOnly = false) {
  const renderer = new THREE.WebGLRenderer();
  try {
    const quality = { high: true };
    console.info('[unreal] Loading source textures and models');
    const [data] = await Promise.all([loadData(), loadAll(renderer, quality, undefined, true)]);
    const source = new THREE.Scene();
    const world = await build(source, { data, quality, progress: (label) => console.info('[unreal] ' + label) });
    if (!world.stats.landmarks || !world.stats.rail) throw new Error('Station, temple, and rail source geometry is required');
    world.setNight(0);
    world.updateScenery({ position: new THREE.Vector3(PLACES.forecourt.x, 0, PLACES.forecourt.z) });
    world.treeFocus(PLACES.forecourt.x, PLACES.forecourt.z);
    const dressing = new THREE.Group();
    dressing.name = 'Junction dressing';
    world.sceneryRow = () => () => {};
    stationProps(dressing, world, undefined, { drawParked: false });
    source.add(dressing);
    source.updateMatrixWorld(true);

    const buckets = new Map(), materials = new Map();
    if (!placementsOnly) {
      for (const root of source.children) {
        const layer = root.name === 'patna-junction-rail' ? 'Rail' : root.name === 'pj forecourt' ? 'Forecourt'
          : root.name === 'patna-junction landmarks' ? 'Landmarks' : root.name === 'pj ground' ? 'Ground'
          : root === dressing ? 'Dressing' : root.name === 'patna-junction city' ? 'LocalInfrastructure' : 'Streets';
        if (layer === 'Ground') continue;
        if (layer === 'Landmarks') {
          for (const landmark of root.children) collect(landmark, nodeName(landmark.name || layer), buckets, materials);
        } else collect(root, layer, buckets, materials);
      }
    }
    const city = await exportCity({
      add(mesh, layer) { collect(mesh, layer, buckets, materials, true); },
      progress: (label) => console.info('[unreal] ' + label),
      placementsOnly,
    });
    const { cars, parkedCount } = stageTraffic(city.world, world);
    const parked = collectVehicles(cars, buckets, materials);
    const foliage = placementsOnly ? [] : await collectFoliage(world, buckets, materials);
    const files = [], stats = { meshes: 0, triangles: 0, materials: materials.size };
    for (const [layer, cells] of buckets) {
      const output = new THREE.Scene();
      for (const [name, tile] of cells) {
        const groups = [], slots = [];
        for (const [material, pieces] of tile) {
          groups.push(mergeGeometries(pieces));
          slots.push(material);
          for (const piece of pieces) piece.dispose();
        }
        tile.clear();
        if (!groups.length) continue;
        const mesh = new THREE.Mesh(mergeGeometries(groups, true), slots);
        mesh.name = name;
        stats.meshes++;
        stats.triangles += mesh.geometry.index.count / 3;
        output.add(mesh);
        for (const group of groups) group.dispose();
      }
      if (!output.children.length) continue;
      const file = layer + '.glb';
      console.info('[unreal] Writing ' + file + ' (' + output.children.length + ' batches)');
      const buffer = await new GLTFExporter().parseAsync(output, { binary: true, maxTextureSize: /^(station|mahavir_mandir|Foliage)$/.test(layer) ? 2048 : 1024 });
      const transfer = 4 * 1024 * 1024;
      for (let offset = 0; offset < buffer.byteLength; offset += transfer) {
        const body = new Uint8Array(buffer, offset, Math.min(transfer, buffer.byteLength - offset));
        const result = await fetch('/__unreal_export__/' + file + '?offset=' + offset, { method: 'PUT', body });
        if (!result.ok) throw new Error(await result.text());
      }
      for (const mesh of output.children) mesh.geometry.dispose();
      cells.clear();
      files.push(file);
    }
    if (!placementsOnly && (!stats.meshes || !stats.triangles)) throw new Error('The export contains no district geometry');
    return { source: data.meta.src, origin: [data.meta.lat0, data.meta.lon0], frame: FRAME, files,
      spawn: PLACES.forecourt, station: PLACES.station, temple: PLACES['mahavir-mandir'],
      parkedVehicles: parkedCount, streetVehicles: parked.length - parkedCount, trees: foliage.length,
      city: city?.stats, views: city?.views, instances: [...parked, ...foliage], stats };
  } finally {
    renderer.dispose();
  }
}
