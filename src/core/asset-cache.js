// Shared, reference-counted assets (the AssetCacheAPI of src/stream/api.js) and the loaders behind them.
//
//   assetCache.acquire(url, { kind })  first call loads, later calls share the same promise / object
//   assetCache.release(url)            last release disposes the GPU copy after a grace period, so a chunk
//                                      that unloads and comes straight back does not upload again
//   assetCache.peek(url)               the asset if it is loaded (no reference taken)
//   assetCache.stats()                 { textures, geometries, gpuMB, refs, entries, pending }
//
// kinds: 'texture' (JPEG / PNG / WebP, or its KTX2 twin when tools/assets/ktx2.mjs kept one), 'ktx2',
// 'gltf' (Draco, Meshopt and KTX2 textures inside), 'json', 'bin' (ArrayBuffer; .gz is gunzipped).
// The kind is guessed from the extension when it is left out.
//
// texture(url, opts) is the synchronous form for code that builds materials before pixels arrive (like
// THREE.TextureLoader.load): it returns the texture at once and fills it in when the data is there.
import * as THREE from 'three';
import { DRACOLoader } from '../../lib/addons/DRACOLoader.js';
import { GLTFLoader } from '../../lib/addons/GLTFLoader.js';
import { KTX2Loader } from '../../lib/addons/KTX2Loader.js';
import { MeshoptDecoder } from '../../lib/addons/libs/meshopt_decoder.module.js';
import { isIOS } from './settings.js';

const ROOT = new URL('../../', import.meta.url).href;
const GRACE_MS = 8000;
const workers = isIOS ? 1 : Math.max(2, Math.min(4, (navigator.hardwareConcurrency || 4) - 1));

// ---------------------------------------------------------------- loaders (one of each, shared)
export const dracoLoader = new DRACOLoader().setDecoderPath(ROOT + 'lib/draco/').setDecoderConfig({ type: 'wasm' }).setWorkerLimit(workers);
export const ktx2Loader = new KTX2Loader().setTranscoderPath(ROOT + 'lib/basis/').setWorkerLimit(Math.min(2, workers));
export const gltfLoader = new GLTFLoader().setDRACOLoader(dracoLoader).setKTX2Loader(ktx2Loader).setMeshoptDecoder(MeshoptDecoder);
const imageLoader = new THREE.TextureLoader();

// KTX2Loader must know the GPU's compressed formats before it transcodes anything: the renderer is
// handed over once (assets.js loadAll); KTX2 loads queued before that wait for it.
let setRenderer;
const rendererReady = new Promise((resolve) => { setRenderer = resolve; });
let supported = false;
export function initAssetCache(renderer) {
  if (supported) return;
  ktx2Loader.detectSupport(renderer);
  const c = ktx2Loader.workerConfig || {};
  supported = !!(c.astcSupported || c.bptcSupported || c.etc2Supported || c.dxtSupported || c.etc1Supported || c.pvrtcSupported);
  setRenderer(renderer);
}

// Textures with a KTX2 twin that passed the quality gate (tools/assets/ktx2.mjs). Keys are paths under
// assets/. ?ktx2=0 turns them off (A/B comparisons).
const manifest = new URLSearchParams(location.search).get('ktx2') === '0' ? {}
  : await fetch(ROOT + 'assets/tex/ktx2.json').then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
const ASSETS = ROOT + 'assets/';
function ktx2Twin(url) {
  const href = new URL(url, ROOT).href;
  if (!href.startsWith(ASSETS)) return null;
  const entry = manifest[href.slice(ASSETS.length)];
  return entry ? href.replace(/[^/]+$/, entry.ktx2) : null;
}
export const hasKTX2 = (url) => !!ktx2Twin(url);

// ---------------------------------------------------------------- GPU memory estimates
export function textureBytes(t) {
  if (!t) return 0;
  if (t.isCompressedTexture) return (t.mipmaps || []).reduce((a, m) => a + (m.data?.byteLength || 0), 0);
  const img = t.image || {}, w = img.width || 0, h = img.height || 0, d = img.depth || 1;
  const bpp = t.type === THREE.FloatType ? 16 : t.type === THREE.HalfFloatType ? 8 : 4;
  return w * h * d * bpp * (t.generateMipmaps && t.minFilter !== THREE.LinearFilter && t.minFilter !== THREE.NearestFilter ? 4 / 3 : 1);
}
const geometryBytes = (g) => Object.values(g.attributes).reduce((a, x) => a + (x.array?.byteLength || 0), 0) + (g.index?.array.byteLength || 0);
function sceneResources(root) {
  const textures = new Set(), geometries = new Set(), materials = new Set();
  root.traverse((o) => {
    if (o.geometry) geometries.add(o.geometry);
    for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) {
      materials.add(m);
      for (const v of Object.values(m)) if (v?.isTexture) textures.add(v);
    }
  });
  return { textures, geometries, materials };
}

// ---------------------------------------------------------------- loading
const kindOf = (url) => {
  const ext = url.split('?')[0].split('.').pop().toLowerCase();
  return ext === 'glb' || ext === 'gltf' ? 'gltf' : ext === 'ktx2' ? 'ktx2' : ext === 'json' ? 'json' : /^(jpe?g|png|webp|avif)$/.test(ext) ? 'texture' : 'bin';
};
async function loadKTX2(url) {
  await rendererReady;
  return ktx2Loader.loadAsync(url);
}
// Copy a decoded KTX2 texture into an existing (still empty) CompressedTexture, keeping the sampler
// settings the caller chose (wrap, anisotropy, colour space, repeat).
function adopt(target, loaded) {
  target.image = loaded.image; target.mipmaps = loaded.mipmaps;
  target.format = loaded.format; target.type = loaded.type;
  target.generateMipmaps = false;
  if (loaded.mipmaps.length < 2 && target.minFilter !== THREE.LinearFilter && target.minFilter !== THREE.NearestFilter) target.minFilter = THREE.LinearFilter;
  target.needsUpdate = true;
  return target;
}
// The texture object is handed out right away; `.userData.ready` resolves when the pixels are in.
function makeTexture(url) {
  const twin = ktx2Twin(url);
  if (twin) {
    const t = new THREE.CompressedTexture(null, 0, 0); t.flipY = false; t.userData.src = url; t.userData.ktx2 = twin;
    t.userData.ready = loadKTX2(twin).then((k) => {
      if (!supported) throw new Error('no compressed formats');
      return adopt(t, k);
    }).catch((e) => {
      // no compressed format on this GPU or a bad file: the original image, same object for the caller
      console.warn('[assets] ktx2 fallback', twin, e?.message);
      return fillFromImage(t, url);
    });
    return t;
  }
  let done; const ready = new Promise((resolve) => { done = resolve; });
  const t = imageLoader.load(url, () => done(t), undefined, () => done(t)); t.userData.src = url; t.userData.ready = ready;
  return t;
}
// Fallback for a CompressedTexture placeholder (GPU without any compressed format, or a broken file):
// the caller already holds this object, so it becomes an ordinary image texture in place.
async function fillFromImage(t, url) {
  const img = await imageLoader.loadAsync(url);
  Object.setPrototypeOf(t, THREE.Texture.prototype);
  t.isCompressedTexture = false; t.mipmaps = []; t.source = img.source;
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType; t.flipY = true; t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------- the cache
const entries = new Map();   // key -> { kind, refs, promise, value, timer, bytes, geometries }
const norm = (url) => new URL(url, ROOT).href;
function load(key, kind) {
  switch (kind) {
    case 'texture': { const t = makeTexture(key); return t.userData.ready.then(() => t); }
    case 'ktx2': return loadKTX2(key);
    case 'gltf': return gltfLoader.loadAsync(key);
    case 'json': return fetch(key).then((r) => { if (!r.ok) throw new Error('missing ' + key); return r.json(); });
    default: return fetch(key).then(async (r) => {
      if (!r.ok) throw new Error('missing ' + key);
      return key.endsWith('.gz') ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : r.arrayBuffer();
    });
  }
}
function account(entry, value) {
  entry.value = value; entry.bytes = 0; entry.textures = 0; entry.geometries = 0;
  if (value?.isTexture) { entry.bytes = textureBytes(value); entry.textures = 1; }
  else if (value?.scene) {
    const r = sceneResources(value.scene);
    entry.textures = r.textures.size; entry.geometries = r.geometries.size;
    for (const t of r.textures) entry.bytes += textureBytes(t);
    for (const g of r.geometries) entry.bytes += geometryBytes(g);
  }
}
function dispose(entry) {
  const v = entry.value;
  if (v?.isTexture) v.dispose();
  else if (v?.scene) {
    const r = sceneResources(v.scene);
    r.textures.forEach((t) => t.dispose()); r.geometries.forEach((g) => g.dispose()); r.materials.forEach((m) => m.dispose());
  }
}

export const assetCache = {
  acquire(url, { kind, priority = 0 } = {}) {
    const key = norm(url);
    let e = entries.get(key);
    if (!e) {
      e = { kind: kind || kindOf(key), refs: 0, priority, value: null, bytes: 0, textures: 0, geometries: 0 };
      e.promise = load(key, e.kind).then((v) => { account(e, v); return v; }, (err) => { entries.delete(key); throw err; });
      entries.set(key, e);
    }
    if (e.timer) { clearTimeout(e.timer); e.timer = null; }
    e.refs++;
    return e.promise;
  },
  release(url) {
    const key = norm(url), e = entries.get(key);
    if (!e || e.refs <= 0) return;
    if (--e.refs > 0) return;
    e.timer = setTimeout(() => {
      if (e.refs > 0) return;
      entries.delete(key);
      e.promise.then(() => dispose(e), () => {});
    }, GRACE_MS);
  },
  peek(url) { return entries.get(norm(url))?.value ?? null; },
  stats() {
    let textures = 0, geometries = 0, bytes = 0, refs = 0, pending = 0;
    for (const e of entries.values()) { textures += e.textures; geometries += e.geometries; bytes += e.bytes; refs += e.refs; if (!e.value) pending++; }
    return { textures, geometries, gpuMB: +(bytes / 2 ** 20).toFixed(1), refs, entries: entries.size, pending };
  },
};
export default assetCache;

// Synchronous texture handle (drop-in for THREE.TextureLoader().load(url)): shared and reference
// counted like acquire(), the returned object is filled in when the data arrives. Callers may set
// wrap / colour space / anisotropy / repeat on it right away.
export function texture(url, { srgb = false, repeat = false, anisotropy } = {}) {
  const key = norm(url);
  let e = entries.get(key);
  if (!e) {
    const t = makeTexture(key);
    e = { kind: 'texture', refs: 0, priority: 0, value: null, bytes: 0, textures: 0, geometries: 0, handle: t };
    e.promise = t.userData.ready.then(() => { account(e, t); return t; });
    entries.set(key, e);
  }
  if (e.timer) { clearTimeout(e.timer); e.timer = null; }
  e.refs++;
  const t = e.handle || e.value;
  if (!t) return null;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (anisotropy) t.anisotropy = anisotropy;
  return t;
}
