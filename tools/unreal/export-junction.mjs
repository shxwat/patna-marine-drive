import fs from 'node:fs/promises';
import path from 'node:path';
import { launch, openPage } from '../headless.mjs';
import { cityFoliage } from './city-foliage.mjs';

async function readStats(files, changed, staging, destination) {
  const stats = { meshes: 0, triangles: 0, materials: 0 };
  const materials = new Set();
  for (const name of files) {
    const handle = await fs.open(path.join(changed.includes(name) ? staging : destination, name), 'r');
    try {
      const header = Buffer.alloc(20);
      await handle.read(header, 0, header.length, 0);
      const json = Buffer.alloc(header.readUInt32LE(12));
      await handle.read(json, 0, json.length, header.length);
      const gltf = JSON.parse(json.toString('utf8'));
      stats.meshes += gltf.meshes.length;
      for (const mesh of gltf.meshes) {
        for (const primitive of mesh.primitives) stats.triangles += gltf.accessors[primitive.indices].count / 3;
      }
      for (const material of gltf.materials) materials.add(material.name);
    } finally {
      await handle.close();
    }
  }
  stats.materials = materials.size;
  return stats;
}

const args = process.argv.slice(2);
const placementsOnly = args.includes('--placements-only');
const destination = path.resolve(args.find((arg) => !arg.startsWith('--')) || 'unreal/PatnaSimulation/Import');
const metadataPath = path.join(destination, 'PatnaJunction.json');
const previous = placementsOnly && JSON.parse(await fs.readFile(metadataPath, 'utf8'));
await fs.mkdir(destination, { recursive: true });
const staging = await fs.mkdtemp(path.join(destination, '.export-'));
const { browser, context } = await launch({ width: 480, height: 270 });

try {
  const { page, errors } = await openPage(context, 'tools/unreal/export-junction.html?ktx2=0');
  page.on('console', (entry) => {
    if (['warning', 'error'].includes(entry.type()) || entry.text().startsWith('[unreal]')) {
      console.error(entry.text());
    }
  });
  await page.route('http://game.local/__unreal_export__/**', async (route) => {
    const url = new URL(route.request().url());
    const name = url.pathname.split('/').at(-1);
    const offset = Number(url.searchParams.get('offset'));
    const body = route.request().postDataBuffer();
    if (!/^[A-Za-z0-9_]+\.glb$/.test(name) || !Number.isSafeInteger(offset) || offset < 0 || !body?.length) {
      return route.fulfill({ status: 400, body: 'Invalid GLB upload' });
    }
    const output = path.join(staging, name);
    if (offset === 0 && body.toString('ascii', 0, 4) === 'glTF') {
      await fs.writeFile(output, body);
    } else if (offset > 0 && (await fs.stat(output)).size === offset) {
      await fs.appendFile(output, body);
    } else {
      return route.fulfill({ status: 409, body: 'Unexpected GLB chunk offset' });
    }
    await route.fulfill({ status: 200, body: 'OK' });
  });
  await page.waitForFunction(() => typeof window.exportJunction === 'function', { timeout: 15000 });
  const metadata = await page.evaluate((placements) => window.exportJunction(placements), placementsOnly);
  const updatedFiles = metadata.files;
  if (placementsOnly) {
    metadata.files = [...new Set([...previous.files, ...updatedFiles])];
    metadata.city = previous.city;
    const trees = previous.instances.filter((item) => item.mesh.startsWith('Tree_') && !item.city);
    metadata.instances.push(...trees);
    metadata.trees = trees.length;
    metadata.stats = await readStats(metadata.files, updatedFiles, staging, destination);
  }
  if (metadata.city) {
    const extraTrees = await cityFoliage(metadata.city.originY);
    metadata.instances.push(...extraTrees);
    metadata.trees += extraTrees.length;
  }
  const fatal = errors.filter((problem) => problem.startsWith('pageerror'));
  if (fatal.length) throw new Error(fatal.join('\n'));
  for (const file of updatedFiles) {
    await fs.rename(path.join(staging, file), path.join(destination, file));
  }
  const stagedMetadata = path.join(staging, 'PatnaJunction.json');
  await fs.writeFile(stagedMetadata, JSON.stringify(metadata, null, 2) + '\n');
  await fs.rename(stagedMetadata, metadataPath);
  const { files, stats, parkedVehicles, streetVehicles, trees } = metadata;
  console.log(JSON.stringify({ files, stats, parkedVehicles, streetVehicles, trees, destination }, null, 2));
} finally {
  await browser.close();
  await fs.rm(staging, { recursive: true, force: true });
}
