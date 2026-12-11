// node tools/pedestrians/pack.mjs /tmp/patna-npc-raw
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, draco, prune, simplify, simplifyPrimitive, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import draco3d from 'draco3dgltf';
import sharp from 'sharp';

const folder = path.dirname(fileURLToPath(import.meta.url));
const [input, ...options] = process.argv.slice(2);
if (!input) throw new Error('Pass the directory of GLBs exported by Blender.');
const adults = options.includes('--adults');
const selection = options.filter(arg => arg !== '--adults');
const output = path.resolve(folder, adults ? '../../assets/pedestrians/adults' : '../../assets/pedestrians');
const manifest = adults ? 'adults/people.json' : 'people.json';
const people = JSON.parse(await readFile(path.join(folder, manifest), 'utf8'));
await mkdir(output, { recursive: true });
if (!selection.length) {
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

function compactMeshes(doc) {
  const root = doc.getRoot();
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (!mesh || !node.getSkin()) continue;
    node.setExtras({ crowdDetail: 1 });
    const name = node.getName();
    const nearRatio = name === 'Shoes' ? .46 : name === 'Trousers' ? .68 : 1;
    if (nearRatio < 1) {
      for (const primitive of mesh.listPrimitives()) {
        simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: nearRatio, error: .003 });
      }
    }
    if (['Lashes', 'Hairline strands'].includes(name)) continue;
    const compact = doc.createMesh(mesh.getName() + ' compact');
    for (const source of mesh.listPrimitives()) {
      const primitive = source.clone();
      for (const target of primitive.listTargets()) primitive.removeTarget(target);
      simplifyPrimitive(primitive, { simplifier: MeshoptSimplifier, ratio: .35, error: .008 });
      compact.addPrimitive(primitive);
    }
    const lod = doc.createNode(node.getName() + ' compact').setMesh(compact).setSkin(node.getSkin())
      .setMatrix(node.getMatrix()).setExtras({ crowdDetail: 2 });
    const parent = node.getParentNode() ?? root.listScenes().find(scene => scene.listChildren().includes(node));
    parent.addChild(lod);
  }
}

async function hairColour(texture, grayAmount) {
  const rgba = await sharp(texture.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  for (let i = 0; i < rgba.data.length; i += 4) {
    const brightness = rgba.data[i] * .21 + rgba.data[i + 1] * .72 + rgba.data[i + 2] * .07;
    const x = (i / 4) % rgba.info.width;
    const strand = .58 + .42 * Math.sin(x * 1.9 + Math.sin(x * .1) * 1.4);
    const tone = brightness * .67 + (215 - brightness) * grayAmount * strand * .87;
    rgba.data[i] = tone * 1.04;
    rgba.data[i + 1] = tone;
    rgba.data[i + 2] = tone * .95;
  }
  texture.setImage(await sharp(rgba.data, { raw: rgba.info }).png().toBuffer());
}

async function beardShadow(texture, age) {
  const rgba = await sharp(texture.getImage()).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = rgba.info;
  for (let y = Math.floor(height * .426); y < height * .604; y++) {
    const across = (y / height - .514) / .088;
    for (let x = Math.floor(width * .857); x < width * .997; x++) {
      const u = x / width;
      const above = Math.exp(-(((u - .891 - across * across * .023) / .014) ** 2));
      const below = Math.exp(-(((u - .961 + across * across * .034) / .029) ** 2));
      const taper = Math.max(0, 1 - across * across) ** 1.9;
      const intensity = (above + below * (.29 + .66 * age)) * taper;
      const seed = ((Math.imul(x + 663, y + 1087) ^ Math.imul(x + y, 1047031)) >>> 0) % 173;
      const speck = seed < 69 ? 1 : .18;
      const at = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const bristle = seed % 8 === 0 && age > .8 ? 169 : [55, 43, 36][c];
        rgba.data[at + c] += (bristle - rgba.data[at + c]) * intensity * speck * (.33 + age * .17);
      }
    }
  }
  texture.setImage(await sharp(rgba.data, { raw: rgba.info }).png().toBuffer());
}

for (const person of people.filter(({ id }) => !selection.length || selection.includes(id))) {
  const doc = await io.read(path.join(input, person.id + '.glb'));
  const root = doc.getRoot();
  for (const mat of root.listMaterials()) {
    const name = mat.getName();
    const alpha = name === 'NPC_Eyebrows' || name === 'NPC_Hair' || name === 'NPC_Lashes' || name === 'NPC_Hairline';
    mat.setAlphaMode(alpha ? 'MASK' : 'OPAQUE').setAlphaCutoff(name === 'NPC_Hair' ? .43 : .35);
    if (name === 'NPC_Skin') mat.setBaseColorFactor([...person.tone, 1]);
    if (adults) {
      if (name === 'NPC_Skin' && person.stubble) await beardShadow(mat.getBaseColorTexture(), person.age);
      if (name === 'NPC_Hair') await hairColour(mat.getBaseColorTexture(), person.gray);
      if (alpha) mat.setDoubleSided(true).setAlphaCutoff(name === 'NPC_Hair' ? .38 : .32);
      continue;
    }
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
  await doc.transform(weld());
  if (adults) {
    compactMeshes(doc);
    await doc.transform(prune({ keepLeaves: true }));
  } else {
    await doc.transform(simplify({ simplifier: MeshoptSimplifier, ratio: .55, error: .0015 }));
  }
  await doc.transform(
    dedup(),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: adults ? [2048, 2048] : [1024, 1024], quality: adults ? 91 : 83, slots: /baseColorTexture/ }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: adults ? [1024, 1024] : [512, 512], quality: adults ? 90 : 82, slots: /normalTexture|metallicRoughnessTexture/ }),
  );
  for (const tex of root.listTextures()) {
    const bytes = tex.getImage();
    tex.setName('npc-' + createHash('sha256').update(bytes).digest('hex').slice(0, 24));
  }
  // Draco preserves morph accessors and leaves the glTF loader's joint naming intact.
  await doc.transform(draco({ quantizePosition: adults ? 16 : 14, quantizeNormal: 11, quantizeTexcoord: 13,
    quantizeGeneric: 14 }));
  await io.write(path.join(output, person.id + '.glb'), doc);
  console.log(person.id);
}
