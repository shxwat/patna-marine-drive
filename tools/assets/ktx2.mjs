// GPU-compressed textures: node tools/assets/ktx2.mjs [--force] [--only=<substring>]
//
// Every stand-alone JPEG the game samples as a plain 2D texture is encoded as KTX2 / Basis ETC1S next to
// the original (foo.jpg -> foo.ktx2). On the GPU it is transcoded to BC7 / ASTC / ETC2 (1 byte per texel
// instead of 4, so a 2048² map with mips goes from 21 MB to 5.3 MB of video memory) and it uploads without
// a JPEG decode or a mipmap pass on the main thread. ETC1S keeps the download about the size of the JPEG;
// UASTC was measured at 4-5x the JPEG for these noisy scans, so it is not used.
//
// Each result is checked against its source in a headless Chromium (PSNR on screen at half and at 1/8
// size, i.e. as the texture is seen when minified) and only kept if it passes the gate below. Kept files
// are listed in assets/tex/ktx2.json; the game (src/core/asset-cache.js) loads the .ktx2 only for listed
// files, so a rejected or missing encode silently falls back to the JPEG.
//
// Needs `npm install` in tools/ (ktx2-encoder bundles the Basis Universal encoder as wasm: no native tools).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import sharp from 'sharp';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const KIND = (file) => (/(_nor|_n\.|normal)/i.test(path.basename(file)) ? 'normal' : /(_rough|_arm|_h\.|alpha)/i.test(path.basename(file)) ? 'data' : 'color');

if (!isMainThread) {
  const { encodeToKTX2 } = await import('ktx2-encoder');
  const imageDecoder = async (buffer) => {
    const { data, info } = await sharp(buffer).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    return { data: new Uint8Array(data), width: info.width, height: info.height };
  };
  parentPort.on('message', async (file) => {
    globalThis.__KTX2_DEBUG__ = false;
    const kind = KIND(file), color = kind === 'color';
    const out = await encodeToKTX2(fs.readFileSync(file), {
      imageDecoder, isUASTC: false, qualityLevel: 255, compressionLevel: 2, generateMipmap: true,
      // TextureLoader flips JPEGs (flipY); compressed textures cannot be flipped on upload, so flip here
      isYFlip: true, isNormalMap: kind === 'normal', isPerceptual: color, isSetKTX2SRGBTransferFunc: color,
    });
    fs.writeFileSync(file.replace(/\.(jpe?g|png|webp)$/i, '.ktx2'), out);
    parentPort.postMessage({ file, bytes: out.byteLength });
  });
} else {
  const args = process.argv.slice(2), force = args.includes('--force');
  const only = args.find((a) => a.startsWith('--only='))?.slice(7);
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  // houses/ and the ground layer scans are packed into texture arrays at runtime; city/ is not used;
  // trees/ are sampled with flipY off by glTF UVs and as an alpha mask
  const skip = (rel) => /^assets\/tex\/(houses|city|trees)\//.test(rel) || /^assets\/tex\/ground\/(?!coral_stone)/.test(rel);
  const files = [];
  for (const file of walk(path.join(ROOT, 'assets/tex')).filter((f) => /\.jpe?g$/i.test(f))) {
    const rel = path.relative(ROOT, file);
    if (skip(rel) || (only && !rel.includes(only))) continue;
    const { width = 0 } = await sharp(file).metadata();
    if (width < 1024) continue;   // small maps gain little and ETC1S blocks show most on them
    files.push(file);
  }
  const manifestFile = path.join(ROOT, 'assets/tex/ktx2.json');
  const manifest = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : {};
  const todo = files.filter((f) => force || !fs.existsSync(f.replace(/\.jpe?g$/i, '.ktx2')));
  console.log(`${files.length} textures, ${todo.length} to encode`);

  // ---------------------------------------------------------------- encode (one wasm encoder per core)
  const threads = Math.max(1, Math.min(todo.length, os.cpus().length - 2));
  await new Promise((resolve) => {
    if (!todo.length) return resolve();
    let next = 0, done = 0;
    for (let i = 0; i < threads; i++) {
      const worker = new Worker(fileURLToPath(import.meta.url), { workerData: {} });
      const feed = () => { if (next < todo.length) worker.postMessage(todo[next++]); else worker.terminate(); };
      worker.on('message', ({ file, bytes }) => {
        console.log(`  encoded ${path.relative(ROOT, file)}  ${(fs.statSync(file).size / 1e3).toFixed(0)}k -> ${(bytes / 1e3).toFixed(0)}k`);
        if (++done === todo.length) resolve();
        feed();
      });
      feed();
    }
  });

  // ---------------------------------------------------------------- quality gate (real GPU transcode)
  const { launch, openPage } = await import('../headless.mjs');
  const { browser, context } = await launch({ width: 1100, height: 1100 });
  const html = `<script type="importmap">{"imports":{"three":"/lib/three.module.min.js"}}</script><script type="module">
    import * as THREE from 'three';
    import { KTX2Loader } from '/lib/addons/KTX2Loader.js';
    const r = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
    const k2 = new KTX2Loader().setTranscoderPath('/lib/basis/').detectSupport(r);
    const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2); cam.position.z = 1;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial()); scene.add(mesh);
    const grab = (tex, size, srgb) => { tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; mesh.material.map = tex; mesh.material.needsUpdate = true;
      r.setSize(size, size); r.render(scene, cam); const gl = r.getContext(), px = new Uint8Array(size * size * 4); gl.readPixels(0, 0, size, size, gl.RGBA, gl.UNSIGNED_BYTE, px); return px; };
    const psnr = (a, b) => { let s = 0, n = 0; for (let i = 0; i < a.length; i += 4) for (let c = 0; c < 3; c++) { const d = a[i + c] - b[i + c]; s += d * d; n++; } return 10 * Math.log10(65025 / Math.max(s / n, 1e-9)); };
    window.check = async (src, ktx, srgb, w) => {
      const a = await new THREE.TextureLoader().loadAsync(src), b = await k2.loadAsync(ktx);
      const out = { half: +psnr(grab(a, w / 2, srgb), grab(b, w / 2, srgb)).toFixed(1), eighth: +psnr(grab(a, w / 8, srgb), grab(b, w / 8, srgb)).toFixed(1), format: b.format };
      a.dispose(); b.dispose(); return out;
    };
    window.ready = true;</script>`;
  const { page, errors } = await openPage(context, '__ktx2gate.html');   // serves the checkout; the route below supplies this page
  await page.route('http://game.local/__ktx2gate.html', (route) => route.fulfill({ contentType: 'text/html', body: html }));
  await page.goto('http://game.local/__ktx2gate.html');
  await page.waitForFunction('window.ready');
  // Normal / roughness maps are data and shade through lighting, which hides most block error; colour
  // maps are seen directly. Thresholds are PSNR (dB) against the JPEG as the game shows it today.
  const GATE = { color: [33, 36], normal: [33, 36], data: [33, 36] };
  if (args.includes('--report')) for (const k in GATE) GATE[k] = [0, 0];   // measure only, keep everything
  let jpg = 0, ktx = 0, gpuBefore = 0, gpuAfter = 0;
  for (const file of files) {
    const rel = path.relative(ROOT, file), out = file.replace(/\.jpe?g$/i, '.ktx2');
    if (!fs.existsSync(out)) continue;
    const kind = KIND(file), { width, height } = await sharp(file).metadata();
    const q = await page.evaluate(([a, b, s, w]) => window.check(a, b, s, w), ['/' + rel, '/' + path.relative(ROOT, out), kind === 'color', width]);
    const [half, eighth] = GATE[kind], keep = q.half >= half && q.eighth >= eighth;
    console.log(`${keep ? 'keep' : 'DROP'} ${rel.padEnd(52)} ${kind.padEnd(6)} psnr half ${q.half} / eighth ${q.eighth}`);
    const key = rel.replace(/^assets\//, '');
    if (keep) {
      manifest[key] = { ktx2: path.basename(out), psnr: [q.half, q.eighth], bytes: fs.statSync(out).size };
      jpg += fs.statSync(file).size; ktx += fs.statSync(out).size;
      gpuBefore += width * height * 4 * 4 / 3; gpuAfter += width * height * 4 / 3;
    } else { delete manifest[key]; fs.rmSync(out); }
  }
  if (errors.length) console.log(errors.join('\n'));
  await browser.close();
  const scanned = new Set(files.map((f) => path.relative(ROOT, f).replace(/^assets\//, '')));
  for (const key of Object.keys(manifest)) if (!scanned.has(key) && !only) delete manifest[key];
  fs.writeFileSync(manifestFile, JSON.stringify(Object.fromEntries(Object.entries(manifest).sort()), null, 1) + '\n');
  console.log(`kept ${Object.keys(manifest).length}: download ${(jpg / 1e6).toFixed(2)} -> ${(ktx / 1e6).toFixed(2)} MB, GPU ${(gpuBefore / 2 ** 20).toFixed(0)} -> ${(gpuAfter / 2 ** 20).toFixed(0)} MB`);
}
