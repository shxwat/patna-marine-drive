// Packs the baked crowd animation (tools/bake-crowd-motion.html) for download:
//   node tools/assets/pack-motion.mjs [file]
// The bake writes every key as a 32-bit float. Here key times shared by the tracks of a clip are stored
// once, and rotations and positions become 16-bit steps from the previous key, which gzip then shrinks
// well. src/core/assets.js (loadMotion) reads both forms, so a fresh bake works before it is packed.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const file = process.argv[2] || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets/anims/crowd-motion.bin.gz');
const zipped = fs.readFileSync(file), raw = zlib.gunzipSync(zipped);
const data = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength);
const headerLength = new DataView(data).getUint32(0, true);
const manifest = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, headerLength)));
if (manifest.format === 2) { console.log('already packed'); process.exit(0); }
const samples = new Float32Array(data, 4 + Math.ceil(headerLength / 4) * 4);

const times = [], timeIndex = new Map(), tracks = [], steps = [];
let worst = 0;
for (const person of Object.values(manifest)) for (const clip of Object.values(person.clips)) for (const [binding, offset, count] of clip.tracks) {
  const width = binding.endsWith('.quaternion') ? 4 : 3;
  const keyTimes = samples.subarray(offset, offset + count), key = Buffer.from(keyTimes.buffer, keyTimes.byteOffset, keyTimes.byteLength).toString('latin1');
  if (!timeIndex.has(key)) { timeIndex.set(key, times.length); times.push(keyTimes); }
  const values = samples.subarray(offset + count, offset + count + count * width);
  let scale = 0; for (const v of values) scale = Math.max(scale, Math.abs(v));
  scale ||= 1;
  const whole = Int16Array.from(values, (v) => Math.round(v / scale * 32767));
  for (let i = 0; i < whole.length; i++) { worst = Math.max(worst, Math.abs(whole[i] * scale / 32767 - values[i]) / (width === 4 ? 1 : scale)); steps.push(i < width ? whole[i] : (whole[i] - whole[i - width]) << 16 >> 16); }
  tracks.push([offset, count, width, timeIndex.get(key), +scale.toPrecision(9)]);
}
const head = Buffer.from(JSON.stringify({ format: 2, total: samples.length, times: times.map((t) => t.length), tracks, people: manifest }));
const padded = Math.ceil(head.length / 4) * 4, timeCount = times.reduce((sum, t) => sum + t.length, 0);
const out = Buffer.alloc(4 + padded + timeCount * 4 + steps.length * 2);
out.writeUInt32LE(head.length, 0); head.copy(out, 4);
let o = 4 + padded;
for (const t of times) for (const v of t) { out.writeFloatLE(v, o); o += 4; }
for (const v of steps) { out.writeInt16LE(v, o); o += 2; }
const packed = zlib.gzipSync(out, { level: 9 });
fs.writeFileSync(file, packed);
console.log(`${tracks.length} tracks, ${times.length} shared key-time lists, largest rounding error ${worst.toExponential(1)}`);
console.log(`${(zipped.length / 1e6).toFixed(2)} MB -> ${(packed.length / 1e6).toFixed(2)} MB`);
