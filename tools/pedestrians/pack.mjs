// node tools/pedestrians/pack.mjs /tmp/patna-npc-raw
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, draco, simplify, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const folder = path.dirname(fileURLToPath(import.meta.url));
const output = path.resolve(folder, '../../assets/pedestrians');
const input = process.argv[2];
if (!input) throw new Error('Pass the directory of GLBs exported by Blender.');
const people = JSON.parse(await readFile(path.join(folder, 'people.json'), 'utf8'));
await mkdir(output, { recursive: true });
if (!process.argv[3]) {
  const roster = people.map(({ id, role, gender, palettes, card }) => ({ id, role, gender, palettes, card }));
  await writeFile(path.join(output, 'roster.json'), JSON.stringify(roster, null, 2) + '\n');
}
await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({
  'draco3d.decoder': await draco3d.createDecoderModule(), 'draco3d.encoder': await draco3d.createEncoderModule(),
});

const chestMarks = {
  female_casualsuit01: [[.792, .233, .089, .086, -.148, 0]],
  female_casualsuit02: [[.792, .233, .089, .086, -.148, 0]],
  male_casualsuit02: [[.560, .170, .078, .080, 0, .134]],
  male_casualsuit04: [[.560, .170, .078, .080, 0, .134]],
  male_casualsuit06: [[.532, .161, .102, .057, 0, .1], [.245, .137, .052, .04, 0, .08], [.743, .164, .022, .033, -.028, .044]],
};

async function removeChestMarks(texture, marks) {
  const source = await sharp(texture.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = source.info;
  const output = Buffer.from(source.data);
  // Transfer fabric detail from the same UV island and feather its boundary.
  for (const [cx, cy, rx, ry, dx, dy] of marks) {
    for (let y = Math.ceil((cy - ry) * height); y < (cy + ry) * height; y++) {
      for (let x = Math.ceil((cx - rx) * width); x < (cx + rx) * width; x++) {
        const radius = Math.hypot((x / width - cx) / rx, (y / height - cy) / ry);
        const mix = Math.max(0, Math.min(1, (1 - radius) * 5));
        const at = (y * width + x) * 4;
        const from = ((y + Math.round(dy * height)) * width + x + Math.round(dx * width)) * 4;
        for (let c = 0; c < 3; c++) output[at + c] = source.data[at + c] * (1 - mix) + source.data[from + c] * mix;
      }
    }
  }
  texture.setImage(await sharp(output, { raw: source.info }).png().toBuffer());
}

for (const person of people.filter(({ id }) => !process.argv[3] || id === process.argv[3])) {
  const doc = await io.read(path.join(input, person.id + '.glb'));
  const root = doc.getRoot();
  for (const mat of root.listMaterials()) {
    const name = mat.getName();
    const alpha = name === 'NPC_Eyebrows' || name === 'NPC_Hair';
    mat.setAlphaMode(alpha ? 'MASK' : 'OPAQUE').setAlphaCutoff(name === 'NPC_Hair' ? .43 : .35);
    if (name === 'NPC_Skin') mat.setBaseColorFactor([...person.tone, 1]);
    if (name === 'NPC_Hair' && person.role === 'elder') {
      const tex = mat.getBaseColorTexture();
      const rgba = await sharp(tex.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
      for (let i = 0; i < rgba.data.length; i += 4) {
        const gray = rgba.data[i] * .21 + rgba.data[i + 1] * .72 + rgba.data[i + 2] * .07;
        for (let c = 0; c < 3; c++) rgba.data[i + c] = gray + (255 - gray) * (.16 + (gray % 31) * .012);
      }
      tex.setImage(await sharp(rgba.data, { raw: rgba.info }).png().toBuffer());
    }
    if (name === 'NPC_Hair' && person.role !== 'elder') mat.setBaseColorFactor([.17, .145, .13, 1]);
    if (name === 'NPC_Wardrobe' && chestMarks[person.clothes]) {
      await removeChestMarks(mat.getBaseColorTexture(), chestMarks[person.clothes]);
    }
    if (name === 'NPC_Wardrobe' && person.role === 'police') {
      const tex = mat.getBaseColorTexture();
      // Recolour the textured work uniform, preserving buttons, folds and seams.
      tex.setImage(await sharp(tex.getImage()).removeAlpha().grayscale().normalise().linear(.35, 134).toColourspace('srgb').png().toBuffer());
    }
  }
  await doc.transform(
    weld(),
    simplify({ simplifier: MeshoptSimplifier, ratio: .55, error: .0015 }),
    dedup(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], quality: 83, slots: /baseColorTexture/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [512, 512], quality: 82, slots: /normalTexture|metallicRoughnessTexture/ }),
  );
  for (const tex of root.listTextures()) {
    const bytes = tex.getImage();
    tex.setName('npc-' + createHash('sha256').update(bytes).digest('hex').slice(0, 24));
  }
  // Draco preserves morph accessors and leaves the glTF loader's joint naming intact.
  await doc.transform(draco({ quantizePosition: 14, quantizeNormal: 11, quantizeTexcoord: 13,
    quantizeGeneric: 14 }));
  await io.write(path.join(output, person.id + '.glb'), doc);
  console.log(person.id);
}
