// node tools/pedestrians/scans/pack.mjs .captures/scan-review/raw [scan-id]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTTextureWebP } from '@gltf-transform/extensions';
import { draco } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const here = path.dirname(fileURLToPath(import.meta.url));
const destination = path.resolve(here, '../../../assets/pedestrians/scans');
const [, , input, ...selection] = process.argv;
if (!input) throw new Error('Provide the directory with Blender exports.');
const sources = JSON.parse(await readFile(path.join(here, 'sources.json'), 'utf8'));
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(),
  'draco3d.encoder': await draco3d.createEncoderModule(),
});
await mkdir(destination, { recursive: true });

for (const { id } of sources) {
  if (selection.length && !selection.includes(id)) continue;
  const doc = await io.read(path.join(input, id + '.glb'));
  doc.createExtension(EXTTextureWebP).setRequired(true);
  for (const material of doc.getRoot().listMaterials()) {
    const detailed = material.getName() === 'PhotogrammetryLOD1';
    const tex = material.getBaseColorTexture();
    tex.setImage(await sharp(tex.getImage())
      .resize(detailed ? 4096 : 1536, detailed ? 4096 : 1536, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: detailed ? 93 : 85, effort: 5 }).toBuffer());
    tex.setMimeType('image/webp').setName(id + (detailed ? '-capture-4k' : '-capture-lod'));
    material.setMetallicFactor(0).setRoughnessFactor(.79);
  }
  await doc.transform(draco({ quantizePosition: 16, quantizeNormal: 12, quantizeTexcoord: 14, quantizeGeneric: 15 }));
  await io.write(path.join(destination, id + '.glb'), doc);
}
const roster = sources.map(({ id, pose, neck }, i) => ({
  id, pose, neck, role: ['everyday', 'elder', 'office', 'everyday', 'elder'][i],
  // Gender is for crowd selection only. The original HSR0081 demographics are inconsistent with the pose package.
  gender: [0, 1, 0, 0, 0][i], palettes: [null], card: [4, 5, 4, 4, 2][i],
}));
await writeFile(path.join(destination, 'roster.json'), JSON.stringify(roster, null, 2) + '\n');
