import * as THREE from 'three';
import { isIOS } from './settings.js';
import { gltfLoader, initAssetCache, texture as sharedTexture } from './asset-cache.js';
import { mergeGeometries, mergeVertices } from '../../lib/addons/BufferGeometryUtils.js';
import { fallbackMotion, getBones, reach } from '../people/rig.js';
import * as SkeletonUtils from '../../lib/addons/SkeletonUtils.js';
import { loadPedestrianCast } from '../pedestrians/cast.js';
import { loadScanReview } from '../pedestrians/scan-review.js';
import { waterNormal } from './tex.js';
import { SCORPIO_S11, SCORPIO_S11_CABIN, Z_BLACK, finishScorpioS11 } from '../vehicles/scorpio-s11.js';
import { repaintModelPlate } from '../vehicles/plates.js';
import { FORTUNER_CABIN } from '../vehicles/car-interior.js';
import { loadFacadePBR } from '../render/house-pbr.js';   // rx-houses: PBR facade scans (texture arrays)
import { initPBRTextures } from '../realmap/pbr-textures.js';
import { lampKind, movingPart, buildAux, paintedLamps } from '../vehicles/vehicle-lamps.js';   // lights4

// Real assets: Indian traffic pack (traffic.glb), scanned/modelled Indian people (skinned),
// Mixamo clips (Xbot) retargeted onto them, Poly Haven PBR textures + HDRIs.

// Ambient Bihar fleet. Player-selectable models are listed separately.
export const VARIANTS = {
  hatch: ['Swift', 'Baleno', 'Alto', 'Swift', 'Alto', 'Baleno'],
  sedan: ['Creta', 'Brezza', 'Ertiga', 'Swift', 'Innova', 'Creta', 'Ertiga'],
  suv: ['Scorpio', 'Bolero', 'Scorpio', 'Bolero', 'ScorpioS11', 'Roxx', 'Scorpio', 'Innova', 'Brezza', 'ScorpioS11', 'Roxx', 'Scorpio'],
  auto: ['Auto', 'Erick', 'Auto', 'Erick', 'Auto'],
  bus: ['Bus'],
  truck: ['Truck'],
  bike: ['Motorbike_02', 'Motorbike_03'],
};
// The player's model (tools/assets/make-hero.mjs): built on the man_pattern body and rig.
export const HERO = { name: 'hero', body: 'man_pattern' };
export const AVATARS = ['man_tshirt', 'man_kurta', 'woman_saree', 'man_pattern', 'woman_office', 'man_plain', 'man_kurta2', 'teen'];

const ROOT = new URL('../../', import.meta.url).href;
// every model is Draco-compressed (tools/assets/optimize.mjs); geometry is decoded off the main thread.
// One shared GLTFLoader (src/core/asset-cache.js) that also reads Meshopt geometry and KTX2 textures.
export const loader = gltfLoader;
const generated = loader;
const tl = new THREE.TextureLoader();
export const A = { veh: {}, people: [], tex: {} };

function progress(msg) {
  const stage = document.getElementById('loadStage');
  if (stage) stage.textContent = msg;
}

// ---------- vehicles ----------
// Per variant: geometry grouped by material (body + wheels merged, vehicle space), head/tail light geos,
// wheel list for the drivable copy, dims.
const _cv = document.createElement('canvas'); _cv.width = _cv.height = 64;
const _cx = _cv.getContext('2d', { willReadFrequently: true });
// average colour of a (tiny, flat) texture image
function avgColor(img) {
  // Shrinking straight to 1×1 samples a handful of texels (a tyre could come out white from its lettering):
  // shrink to 64×64 and average every pixel instead.
  try {
    _cx.imageSmoothingQuality = 'high'; _cx.clearRect(0, 0, 64, 64); _cx.drawImage(img, 0, 0, 64, 64);
    const d = _cx.getImageData(0, 0, 64, 64).data; let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    const n = d.length / 4 * 255; return new THREE.Color().setRGB(r / n, g / n, b / n, THREE.SRGBColorSpace);
  }
  catch (e) { return new THREE.Color(0.5, 0.5, 0.5); }
}
// Flat-coloured parts collapse into one vertex-coloured material. Each vertex keeps its source
// material's roughness + metalness (attribute rm), so rubber stays matte and chrome stays chrome
// instead of every trim, tyre and seat sharing one half-metallic sheen.
export function solidPatch(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 rm; varying vec2 vRM;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRM = rm;');
  sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRM;')
    .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = vRM.x;')
    .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vRM.y;');
}
// Wheel parts carry their hub (wc.xyz) and outer radius (tyre). Everything past ~0.69 r from the hub
// is the tyre (rims end at ~0.6 r): rubber black and matte whatever the source atlas painted there
// (several models ship light-grey 'toy' tyres).
export function tyrePatch(sh) {
  sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float tyre; attribute vec4 wc; varying vec3 vHub;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvHub = vec3((position.yz - wc.yz) / max(tyre, 1e-3), tyre);');
  sh.fragmentShader = sh.fragmentShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vHub;')
    .replace('#include <color_fragment>', '#include <color_fragment>\nfloat vTyre = vHub.z > 0. ? smoothstep(.67, .71, length(vHub.xy)) : 0.;\ndiffuseColor.rgb = mix(diffuseColor.rgb, min(diffuseColor.rgb, vec3(.02)), vTyre);')
    .replace('#include <normal_fragment_begin>', 'roughnessFactor = mix(roughnessFactor, .86, vTyre); metalnessFactor = mix(metalnessFactor, 0., vTyre);\n#include <normal_fragment_begin>');
}
// Static (parked) wheel material: tyre band only, no spin.
const _tyreMats = new Map();
export function tyreMat(src) {
  if (!_tyreMats.has(src)) {
    const m = src.clone();
    m.onBeforeCompile = (sh) => { if (src.userData.solid) solidPatch(sh); tyrePatch(sh); };
    m.customProgramCacheKey = () => 'tyre-' + (src.customProgramCacheKey?.() || '');
    _tyreMats.set(src, m);
  }
  return _tyreMats.get(src);
}
const SOLID = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, envMapIntensity: 1, userData: { solid: true } });
SOLID.onBeforeCompile = solidPatch;
SOLID.customProgramCacheKey = () => 'solid-rm';
// Car glass: dark smoked tint. Real glass transmits most light head-on and turns into a mirror at
// grazing angles (Fresnel), so the opacity rises toward the silhouette of every pane.
const glassOptions = { color: 0x151b1f, roughness: 0.06, metalness: 0, transparent: true, opacity: 0.6, depthWrite: false, envMapIntensity: 1.45, forceSinglePass: true };
function glassPatch(sh) {
  sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `float gF = 1.0 - abs(dot(normalize(normal), normalize(vViewPosition)));
diffuseColor.a = mix(diffuseColor.a, 0.93, gF * gF * gF);
#include <opaque_fragment>`);
}
const GLASS = new THREE.MeshStandardMaterial(glassOptions);
GLASS.onBeforeCompile = glassPatch; GLASS.customProgramCacheKey = () => 'car-glass';
// Source models (mostly Sketchfab exports) carry nonsense PBR values: half-metallic tyres, leather and
// trims, and lamp lenses with roughness 1. Put each surface back to what it is physically.
const RUBBER = /(tire|tyre|rubber|sidewall|tread)/i, INTERIOR_NAME = /(^|_)int(_|\d|$)|interior|seat|lether|leather/i;
const METALLIC = /chrome|metal|steel|silver|alloy|rim|gold|alu|mirror|pedal/i;
const LENS = /light|lamp|indicator|reflector|lens|amber|foglight|revlight|breaklight/i;
function realMaterial(m) {
  if (!m || m.userData.real || m.userData.paint || m.isMeshBasicMaterial || m.metalness === undefined) return;
  m.userData.real = true;
  if (RUBBER.test(m.name) && !INTERIOR_NAME.test(m.name)) {
    if (m.map) m.color.multiplyScalar(0.45);
    else if (m.color.getHSL({}).l > 0.075) m.color.setRGB(0.016, 0.016, 0.017);   // ~#232324 sRGB: rubber, not grey plastic
    m.roughness = 0.86; m.metalness = 0; m.metalnessMap = null;
    if (m.clearcoat) m.clearcoat = 0;
    m.needsUpdate = true; return;
  }
  if (METALLIC.test(m.name) || m.metalnessMap) return;
  // lamp lenses are smooth moulded polycarbonate
  if (LENS.test(m.name)) { if (!m.roughnessMap && m.roughness > 0.4) m.roughness = 0.14; if (m.metalness > 0.3) m.metalness = 0.1; return; }
  // painted/plastic/leather parts exported half-metallic: dielectric
  if (m.metalness > 0.2 && m.metalness < 0.95) m.metalness = 0;
  // nothing on a car is a perfect diffuser: give flat 'roughness 1' atlases a satin sheen
  if (!m.roughnessMap && m.roughness > 0.9) m.roughness = 0.62;
}
const isGlass = (m) => !/tail|headlight|fog|lamp|mirror|cluster|compactor|windshield_text/i.test(m.name)
  && (!m.color || m.color.r < Math.max(m.color.g, m.color.b) * 1.6 + 0.10)
  && (/glass|windscreen|windshield|window/i.test(m.name) || m.transmission > 0.55 || m.name === 'aiStandardSurface41SG');
const tiny = (m) => !m.map || !m.map.image || (m.map.image.width || 0) <= 128;

// Per variant: geometry grouped by material (body + wheels merged, vehicle space), head/tail light geos,
// wheel list for the drivable copy, dims. Flat-coloured materials collapse into one vertex-coloured
// material so a car with 40 materials still draws in a few calls.
let _lampTex;
export function lampGlowMat() {
  if (!_lampTex) {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,.8)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); _lampTex = new THREE.CanvasTexture(c);
  }
  return new THREE.MeshBasicMaterial({ color: 0xffffff, map: _lampTex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
}
export function vehiclePartName(mesh, root) {
  for (let node = mesh; node && node !== root; node = node.parent) {
    const prefix = node.name.split('_')[0];
    if (/^(wheel\d+|head|tail|rider)$/.test(prefix)) return prefix;
  }
  return mesh.name.split('_')[0];
}

const RAY_MAT = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
function weld(g) {
  if (!g || g.index) return g;
  const w = mergeVertices(g, 1e-5);
  return w.attributes.position.count < g.attributes.position.count * 0.9 ? (g.dispose(), w) : g;
}
function prepVehicle(node, fix = {}) {
  node.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(node.matrixWorld).invert();
  const byMat = new Map(), head = [], tail = [], wheels = [], auxIn = [];
  const bike = /Motorbike|Activa|Bullet/.test(node.name);
  const box = new THREE.Box3();
  // traffic draws every material as its own instanced mesh: keep only the biggest textured ones,
  // the rest collapse to flat average colours (they are small: badges, lamps, trims, interior)
  const triN = new Map();
  node.traverse((o) => { if (o.isMesh) triN.set(o.material, (triN.get(o.material) || 0) + (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3); });
  const keepTex = new Set([...triN.entries()].filter(([m]) => m.map && !isGlass(m)).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([m]) => m));
  node.traverse((o) => {
    if (!o.isMesh) return;
    if (fix[o.material.name]) Object.assign(o.material, fix[o.material.name]), o.material.needsUpdate = o.material.userData.real = true;
    if (!isGlass(o.material)) realMaterial(o.material);
    const m = new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld);
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(m);
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    const nm = vehiclePartName(o, node);
    // lights4: indicator / fog / reverse lenses keep their own material and light up as signal lamps;
    // the rest of a head / tail cluster is the lamp itself
    const lk = movingPart(o, node) ? -1 : lampKind(o.material.name);
    if (lk >= 0) auxIn.push({ g, kind: lk });
    else if (nm === 'head' || nm === 'tail') { (nm === 'head' ? head : tail).push(g); auxIn.push({ g, kind: nm }); return; }
    g.computeBoundingBox(); box.union(g.boundingBox);
    // only wheel<N> nodes are wheels (some exports name their whole body node 'wheel_rf_...')
    const isWheel = /^wheel\d/.test(nm);
    if (isWheel) {   // one wheel may be several meshes (one per material): union them by prefix
      const w = wheels.find((q) => q.key === nm);
      if (w) w.bb.union(g.boundingBox); else wheels.push({ key: nm, bb: g.boundingBox.clone(), node: nm });
    }
    let mat = o.material;
    if (mat === GLASS || mat === HI_GLASS || isGlass(mat)) mat = GLASS;
    else if ((tiny(mat) || !keepTex.has(mat)) && !mat.userData.paint && !mat.transparent && !mat.alphaTest) {
      const c = mat.color.clone(); if (mat.map?.image) c.multiply(avgColor(mat.map.image));
      const n = g.attributes.position.count, col = new Float32Array(n * 3), rm = new Float32Array(n * 2);
      const rough = THREE.MathUtils.clamp(mat.roughness ?? 0.6, 0.04, 1), metal = mat.metalnessMap ? 0.3 : (mat.metalness ?? 0);
      for (let i = 0; i < n; i++) { col.set([c.r, c.g, c.b], i * 3); rm[i * 2] = rough; rm[i * 2 + 1] = metal; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('rm', new THREE.BufferAttribute(rm, 2));
      mat = SOLID;
    }
    // wheels get their own parts so stripping a bike's rider never strips its tyres
    const isW = isWheel, isRider = bike && nm === 'rider';
    const key = mat.uuid + (isW ? ':w' : isRider ? ':r' : '');
    if (!byMat.has(key)) byMat.set(key, { mat, gs: [], wheel: isW, isRider });
    byMat.get(key).gs.push({ g, nm });
  });
  const parts = [...byMat.values()].map(({ mat, gs, wheel, isRider }) => ({
    mat, wheel, gs, rider: isRider || (bike && !wheel && /component|^Motor/.test(mat.name)),
  }));
  const s = box.getSize(new THREE.Vector3()), c0 = box.getCenter(new THREE.Vector3());
  const mergeOr = (gs) => gs.length ? mergeGeometries(gs) : null;
  // A true wheel: round side profile and centre at about its radius above the road.
  for (const w of wheels) { const c = w.bb.getCenter(new THREE.Vector3()), sz = w.bb.getSize(new THREE.Vector3()); Object.assign(w, { x: c.x, y: c.y, z: c.z, r: Math.max(sz.y, sz.z) / 2, sy: sz.y, sz: sz.z }); }
  const real = wheels.filter((w) => Math.abs(w.sy - w.sz) / Math.max(w.sy, w.sz) < 0.3 && w.y < w.r * 1.5);
  const front = Math.max(...real.map((w) => w.z));
  real.forEach((w) => { w.front = w.z > front - 0.3 && w.z > 0; });
  // Every primitive from the same wheel uses the same hub, including lettering and brake trim.
  const hubs = new Map(real.map((w) => [w.key, w]));
  for (const pt of parts) {
    if (pt.wheel && real.length) {
      for (const { g, nm } of pt.gs) {
        const w = hubs.get(nm), count = g.attributes.position.count;
        // tyre = the wheel's outer radius (0: not part of a real wheel). The traffic shader treats
        // everything beyond ~0.69 r from the hub (rims end at ~0.6 r) as rubber.
        const wc = new Float32Array(count * 4), tyre = new Float32Array(count).fill(w ? w.r : 0);
        const hub = w ? [w.x, w.y, w.z, w.front ? 1 : 0] : [0, 0, 0, -1];
        for (let i = 0; i < count; i++) wc.set(hub, i * 4);
        g.setAttribute('wc', new THREE.BufferAttribute(wc, 4));
        g.setAttribute('tyre', new THREE.BufferAttribute(tyre, 1));
      }
      pt.r = real.reduce((a, w) => a + w.r, 0) / real.length;
    }
    // the parts were flattened to triangle soup above; weld them back into an indexed mesh (identical
    // position, normal, uv, colour and wheel attributes only): 3-4x fewer vertices on the GPU for every variant
    pt.geo = weld(mergeGeometries(pt.gs.map(({ g }) => g)));
    delete pt.gs;
  }
  // Cars whose lamps are only painted in the texture get soft glow lenses laid on the body over the painted
  // lamps: additive, so they are invisible by day and glow at night / when braking (lights4: on the surface,
  // not floating in front of the bounding box).
  const synthLamp = !head.length;
  const targets = parts.filter((pt) => !pt.wheel).map((pt) => new THREE.Mesh(pt.geo, RAY_MAT));
  if (!head.length) head.push(...paintedLamps(targets, box, true));
  if (!tail.length) tail.push(...paintedLamps(targets, box, false));
  for (const g of [...head, ...tail]) for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(synthLamp && k === 'uv')) g.deleteAttribute(k);
  for (const g of [...head, ...tail]) if (!g.attributes.normal) g.computeVertexNormals();
  const aux = buildAux(auxIn.map((e) => typeof e.kind === 'number' ? e : { g: e.g, kind: e.kind }), targets, box);
  const tireBase = real.length ? Math.min(...real.map((w) => w.bb.min.y)) : box.min.y;
  return { parts, head: mergeOr(head), tail: mergeOr(tail), aux, synthLamp, wheels: real, lift: 0.027 - tireBase, L: s.z, W: s.x, H: s.y, node };
}

// Real Indian cars (Sketchfab CC-BY, re-exported with assets/models/cars/<Name>.glb)
// Motorbike_02 is the 110 cc automatic scooter (Activa / Jupiter class) built by tools/blender/build_scooter.py,
// carrying the woman rider of the original traffic pack (see bikeRider).
export const CARS = ['Scorpio', 'ScorpioS11', 'Bolero', 'Thar', 'Roxx', 'Fortuner', 'Creta', 'Baleno', 'Swift', 'Innova', 'Alto', 'Ertiga', 'Brezza', 'Auto', 'Erick', 'Truck', 'Bus', 'Motorbike_02'];
const CAR_FIX = {
  // 'plastic' carries a baked seat-AO atlas whose UVs land on the roof and pillars as zebra stripes:
  // the real Creta has a gloss-black roof and pillars.
  Creta: { material_20: { map: null, color: new THREE.Color(0xd6dadc) }, plastic: { map: null, color: new THREE.Color(0x060607), roughness: 0.2, metalness: 0 } },
  // LOD wheel rubber exported metal 1 (the hi model is already fixed)
  // 11-14SG are the fog / indicator / repeater lamps: flat white diffuse reads as lit bulbs by day.
  Thar: { aiStandardSurface37SG: { color: new THREE.Color(0x6a0a08), roughness: 0.15 }, aiStandardSurface38SG: { metalness: 0, roughness: 0.85, metalnessMap: null, roughnessMap: null },
    ...Object.fromEntries([11, 12, 13, 14].map((n) => [`aiStandardSurface${n}SG`, { color: new THREE.Color(0xaeb2b4), roughness: 0.1, metalness: 0.65 }])) },
  // three-wheelers: glossy enamelled sheet metal and painted steel rims, not plastic + mirror chrome
  Auto: { auto_body: { roughness: 0.3, metalness: 0 }, auto_rim: { color: new THREE.Color(0x8d9195), roughness: 0.42, metalness: 0.55 } },
  Erick: { erk_body: { roughness: 0.3, metalness: 0 }, erk_rim: { color: new THREE.Color(0x8d9195), roughness: 0.42, metalness: 0.55 } },
};

// Cars that have a separate full-detail model in assets/models/cars/hi/
const HI = [SCORPIO_S11, 'Thar', 'Roxx', 'Fortuner', 'Creta', 'Scorpio', 'Baleno', 'Swift', 'Innova', 'Alto', 'Ertiga', 'Brezza', 'Truck', 'Bus', 'Motorbike_02'];
// Real car materials: clear-coated paint on the biggest painted surface, proper tinted glass, env reflections.
const HI_GLASS = new THREE.MeshPhysicalMaterial({ ...glassOptions, clearcoat: 0.46, clearcoatRoughness: 0.16 });
HI_GLASS.onBeforeCompile = glassPatch; HI_GLASS.customProgramCacheKey = () => 'car-glass-hi';
const S11_GLASS = new THREE.MeshPhysicalMaterial({
  ...glassOptions, name: 'glass_tint', color: 0x151c22, opacity: .735, roughness: .15,
  envMapIntensity: .77, clearcoat: .32, clearcoatRoughness: .14,
});
S11_GLASS.onBeforeCompile = glassPatch; S11_GLASS.customProgramCacheKey = () => 'car-glass-s11';
function polishCar(node, hi = false) {
  const noPaint = /veh_(Auto|Erick|Truck|Bus)/.test(node.name);   // these keep their own livery
  // Known paint slots in the authored GLBs. Avoid scanning every triangle when a car streams in.
  const bodyPaint = /^(primary(?:\.\d+)?|carpaint|body_paint)$/i;
  const tharPaint = /^aiStandardSurface(?:1|2|3|21|33|37|43|44)SG$/;
  const importedPaint = /(?:Legender_parts16SG|Attitude_Black_pbr_shader7)$/;
  const classic = node.name === 'veh_' + SCORPIO_S11;
  const thar = node.name === 'veh_Thar' || node.name === 'veh_Roxx';
  const swap = new Map();
  node.traverse((o) => {
    if (!o.isMesh) return;
    const m = o.material;
    repaintModelPlate(m);   // the scooter's and bus's authored plates carried fixed numbers
    for (const tex of [m.map, m.normalMap, m.roughnessMap]) {
      if (tex?.image?.width >= 256) tex.anisotropy = hi ? 8 : 4;
    }
    if (isGlass(m)) { o.material = classic ? S11_GLASS : hi ? HI_GLASS : GLASS; return; }
    if (classic) {
      m.userData.real = true;
      if (m.name === 'carpaint') {
        m.userData.paint = true;
        m.envMapIntensity = .78;
      }
      if (m.transparent) { m.depthWrite = false; m.forceSinglePass = true; }
      return;
    }
    // The Dzire's sidewall texture is a white lettering mask: tyres read as toy wheels. Darken it to rubber.
    if (/^sidewall/i.test(m.name) && !m.userData.rubber) { m.userData.rubber = m.userData.real = true; m.color.setScalar(.11); m.roughness = .9; m.metalness = 0; }
    realMaterial(m);
    // Real-time transmission redraws the entire opaque world. Coloured lenses and
    // trim use their alpha, roughness and environment reflections in the driving view.
    if (m.transmission > 0) { m.transmission = 0; m.needsUpdate = true; }
    if (m.transparent) { m.depthWrite = false; m.forceSinglePass = true; }
    if (!noPaint && (bodyPaint.test(m.name) || importedPaint.test(m.name) || (thar && tharPaint.test(m.name)))) {
      if (!swap.has(m)) {
        const p = new THREE.MeshPhysicalMaterial({
          userData: { paint: true }, name: m.name, color: m.color, map: m.map,
          normalMap: m.normalMap, roughness: thar ? .38 : THREE.MathUtils.clamp(m.roughness, .3, .42),
          // automotive paint: a dielectric base coat (light metallic flake) under a full, glass-smooth clear coat
          roughnessMap: m.roughnessMap, metalness: thar ? .03 : .12, clearcoat: thar ? .81 : 1,
          clearcoatRoughness: thar ? .115 : .045, specularIntensity: thar ? .39 : .5, envMapIntensity: thar ? .81 : 1, side: m.side,
        });
        if (thar && m.map) p.color.setRGB(.63, .73, .77);
        swap.set(m, p);
      }
      o.material = swap.get(m);
    } else if (m.envMapIntensity !== undefined) m.envMapIntensity = Math.max(m.envMapIntensity, 1);
  });
}
// Share original full-detail assets between player cars and nearby traffic.
const _hiLoading = {};
const highSource = (name) => ROOT + `assets/models/cars/hi/${name}.glb`;
export const hasHighModel = (name) => HI.includes(name);
export function loadHi(name) {
  if (!hasHighModel(name) || !A.veh[name]) return Promise.resolve();
  return _hiLoading[name] ||= finishHighModel(name, loader.loadAsync(highSource(name)));
}
async function finishHighModel(name, pending) {
  try {
    const g = await pending;
    const h = g.scene.getObjectByName('veh_' + name) || g.scene, fx = CAR_FIX[name] || {};
    h.traverse((o) => { if (o.isMesh && fx[o.material.name]) Object.assign(o.material, fx[o.material.name]).userData.real = true; });
    h.updateMatrixWorld(true);
    polishCar(h, true);
    if (name === SCORPIO_S11) finishScorpioS11(h);
    A.veh[name].hi = h;
  } catch (e) { delete _hiLoading[name]; console.warn('hi', name, e); }
}
async function loadVehicles(quality, requested) {
  const hero = requested && (CARS.includes(requested) || Object.values(VARIANTS).some(list => list.includes(requested))) ? requested : 'Fortuner';
  // Start the original player model alongside the base traffic pack. Its materials
  // are registered after the base model so both LODs still share the same variant.
  const pendingHero = !quality.low && hasHighModel(hero) ? loader.loadAsync(highSource(hero)) : null;
  pendingHero?.catch(() => {}); // The loader below owns fallback and reporting.

  const [g, ...cars] = await Promise.all([
    loader.loadAsync(ROOT + 'assets/models/traffic.glb'),
    ...CARS.map((n) => loader.loadAsync(ROOT + `assets/models/cars/${n}.glb`)),
  ]);
  for (const ch of g.scene.children) {
    const name = ch.name.replace(/^veh_/, '');
    A.veh[name] = prepVehicle(ch);
  }
  cars.forEach((g, i) => {
    const node = g.scene.getObjectByName('veh_' + CARS[i]) || g.scene;
    polishCar(node);
    if (CARS[i] === SCORPIO_S11) finishScorpioS11(node);
    A.veh[CARS[i]] = prepVehicle(node, CAR_FIX[CARS[i]]);
    if (CARS[i] === SCORPIO_S11) A.veh[SCORPIO_S11].paint = Z_BLACK;
  });
  // Traffic and parking request the original meshes as they approach the camera.
  if (pendingHero) await (_hiLoading[hero] ||= finishHighModel(hero, pendingHero));
}

// ---------- people ----------
async function loadMotion(url = ROOT + 'assets/anims/crowd-motion.bin.gz') {
  const response = await fetch(url);
  if (!response.ok) throw new Error('Could not load crowd animations');
  const data = await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const headerLength = new DataView(data).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, headerLength)));
  const body = 4 + Math.ceil(headerLength / 4) * 4;
  let manifest = head, samples;
  if (head.format === 2) {
    // packed by tools/assets/pack-motion.mjs: shared key times, then 16-bit steps from the previous key
    manifest = head.people; samples = new Float32Array(head.total);
    const keyTimes = []; let at = body;
    for (const count of head.times) { keyTimes.push(new Float32Array(data, at, count)); at += count * 4; }
    const steps = new Int16Array(data, at);
    let step = 0;
    for (const [offset, count, width, timeIndex, scale] of head.tracks) {
      samples.set(keyTimes[timeIndex], offset);
      const unit = scale / 32767, n = count * width, start = offset + count;
      for (let i = 0; i < n; i++) {
        if (i >= width) steps[step + i] += steps[step + i - width];
        samples[start + i] = steps[step + i] * unit;
      }
      step += n;
    }
  } else samples = new Float32Array(data, body);
  for (const person of Object.values(manifest)) {
    for (const [name, clip] of Object.entries(person.clips)) {
      const tracks = clip.tracks.map(([binding, offset, count]) => {
        const rotation = binding.endsWith('.quaternion');
        const Track = rotation ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack;
        const times = samples.subarray(offset, offset + count);
        const start = offset + count;
        return new Track(binding, times, samples.subarray(start, start + count * (rotation ? 4 : 3)));
      });
      person.clips[name] = new THREE.AnimationClip(name, clip.duration, tracks);
    }
    for (const [name, move] of Object.entries(person.combat)) {
      move.tracks = move.tracks.map(([bone, index]) => [bone, person.clips[name].tracks[index].createInterpolant()]);
    }
  }
  return manifest;
}

let castDownload = null, castPromise = null;
// Adds the default pedestrian cast once its download finishes. Resolves with the number of rigs added (0 when
// the cast is unavailable or already part of the boot load).
export function streamPedestrians() {
  if (castPromise) return castPromise;
  if (!castDownload || !A.templates) return (castPromise = Promise.resolve(0));
  return (castPromise = castDownload.then((list) => {
    if (!list.length) return 0;
    A.castBase = A.templates.length;   // after any district rigs registered meanwhile
    A.templates.push(...list);
    A.pedestrians = list;
    return list.length;
  }));
}

async function loadPeople() {
  const npcMode = new URLSearchParams(location.search).get('npc');
  const scans = npcMode === 'scans' ? loadScanReview(ROOT, loader, loadMotion) : [];
  const adults = npcMode === 'adults' ? loadPedestrianCast(ROOT, loader, loadMotion, { adults: true }) : [];
  const fetchCast = () => loadPedestrianCast(ROOT, loader, loadMotion).catch(error => {
    console.warn('[pedestrians] using the bundled base cast', error.message);
    return [];
  });
  // The default cast (about 17 MB) downloads alongside the boot load without holding it up; streamPedestrians()
  // adds it once it arrives. The review modes keep it in the boot load, ahead of their own casts.
  const later = !npcMode;
  const cast = npcMode === 'legacy' || later ? [] : fetchCast();
  castDownload = later ? fetchCast() : null;
  const [motion, list, tex, pedestrians, scanReview, adultReview] = await Promise.all([
    loadMotion().catch(() => loadMotion()).catch(() => ({})),
    Promise.all([...AVATARS, HERO.name].map(name => {
      const url=ROOT+`assets/models/crowd/${name}.glb`;
      return loader.loadAsync(url).catch(() => loader.loadAsync(url));
    })),
    loadImpostor('people'),
    cast,
    scans,
    adults,
  ]);
  A.people = list.map(({scene: root}, i) => {
    const name = AVATARS[i] || HERO.name, own = motion[AVATARS[i] ? name : HERO.body];
    root.traverse(mesh => {
      if (!mesh.isMesh) return;
      mesh.castShadow = true; mesh.frustumCulled = false;
      if (mesh.material.map) mesh.material.map.anisotropy = 4;
      if (mesh.material.alphaTest > 0) mesh.material.alphaToCoverage = true;
      mesh.material.envMapIntensity = .7;
    });
    return { name, root, ...(own?.clips?.idle && own?.clips?.walk ? own : fallbackMotion(root)) };
  });
  // the player: his own model on man_pattern's body and rig, so he moves with that template's baked clips
  A.hero = A.people.pop();
  A.pedestrians = pedestrians;
  A.scanReview = scanReview;
  A.adultReview = adultReview;
  // One registry for every rig the crowd pool can draw. Legacy indices come first, the pedestrian cast
  // starts at castBase, and districts append their own templates (the station coolie) at the end.
  A.castBase = A.people.length;
  A.templates = [...A.people, ...pedestrians, ...scanReview, ...adultReview];
  A.peopleAtlas = { tex, n: A.people.length, rows: 9, walkFrames: 8 };
}

// ---------- textures ----------
function pbrSet(name, anisotropy) {
  const set = {};
  for (const [k, suf] of [['map', 'diff'], ['nor', 'nor'], ['rough', 'rough']]) {
    // shared + reference counted; the GPU-compressed KTX2 twin when tools/assets/ktx2.mjs kept one
    set[k] = sharedTexture(ROOT + `assets/tex/${name}_${suf}.jpg`, { srgb: k === 'map', repeat: true, anisotropy });
  }
  return set;
}
function loadTextures(anisotropy, real) {
  A.tex.asphalt = pbrSet('asphalt_02', anisotropy);
  A.tex.pavers = pbrSet('concrete_pavers_02', anisotropy);
  if (!real) A.tex.brick = pbrSet('brick_pavement_02', anisotropy);
  A.tex.concrete = pbrSet('brushed_concrete', anisotropy);
  A.tex.sand = pbrSet('coast_sand_01', anisotropy);
  A.tex.grass = pbrSet('grass_ground', anisotropy);
  A.tex.wall = pbrSet('concrete_wall_001', anisotropy);
  A.tex.roadside = { waterNormal: waterNormal() };
  // [rx-road] photo-real road kit (Poly Haven CC0, assets/tex/road/): asphalt, macro wear, barrier concrete, median earth
  {
    const one = (f, srgb) => sharedTexture(ROOT + 'assets/tex/road/' + f + '.jpg', { srgb, repeat: true, anisotropy });
    A.tex.rx = {
      asphalt: pbrSet('road/asphalt_pit_lane', anisotropy),
      macro: { map: one('aerial_asphalt_01_diff', true), nor: one('aerial_asphalt_01_nor') },
      concrete: pbrSet('road/concrete_wall_008', anisotropy),
      soil: pbrSet('road/dry_ground_01', anisotropy),
    };
  }
  // [/rx-road]
  if (real) return;
  return Promise.all(['roadTexture', 'asphaltTexture', 'groundTexture', 'grassTexture', 'stoneTexture', 'map', 'emissive'].map(async name => {
    const texture = await tl.loadAsync(ROOT + 'assets/tex/roadside/' + name + '.png');
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(8, anisotropy);
    if (name !== 'waterNormal') texture.colorSpace = THREE.SRGBColorSpace;
    A.tex.roadside[name] = texture;
  }));
}
async function loadImpostor(name) {
  const texture = await tl.loadAsync(ROOT + 'assets/tex/impostors/' + name + '.png');
  // The bake stores linear radiance, like the original render target.
  texture.colorSpace = THREE.LinearSRGBColorSpace;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  return texture;
}

// ---------- trees (Poly Haven tree_small_02, thinned) + impostor card ----------
async function loadTrees() {
  const [g, imp, bush] = await Promise.all([loader.loadAsync(ROOT + 'assets/models/tree-roadside.glb'), loadImpostor('tree'), loadImpostor('shrub')]);
  const tx = {};
  await Promise.all(['leaves_diff', 'leaves_alpha', 'branch_diff', 'diff'].map(async (f) => { tx[f] = await tl.loadAsync(ROOT + `assets/tex/trees/tree_a_${f}.jpg`); }));
  const T = (f, srgb = true) => { const t = tx[f]; t.flipY = false; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t; };
  const mats = {
    leaves: new THREE.MeshStandardMaterial({ map: T('leaves_diff'), alphaMap: T('leaves_alpha', false), alphaTest: .32, alphaToCoverage: true, side: THREE.DoubleSide, roughness: .94, color: 0xe1e1c8 }),
    branch: new THREE.MeshStandardMaterial({ map: T('branch_diff'), roughness: 0.95 }),
    trunk: new THREE.MeshStandardMaterial({ map: T('diff'), roughness: 0.95 }),
  };
  mats.branch.map.repeat.set(3, 0.6);
  const parts = [];
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    const key = /leaves/.test(o.material.name) ? 'leaves' : /branch/.test(o.material.name) ? 'branch' : 'trunk';
    const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
    parts.push({ geo, mat: mats[key], key });
  });
  const box = new THREE.Box3(); for (const p of parts) { p.geo.computeBoundingBox(); box.union(p.geo.boundingBox); }
  const size = box.getSize(new THREE.Vector3());
  const half = Math.max(size.x, size.z, size.y) / 2 * 1.02;
  A.tree = { parts, size, half, cy: size.y / 2, imp, bush };
}

// Bake a posed avatar into static meshes (for drivers / passengers sitting in open vehicles).
function bakePose(tpl, clip, t) {
  const root = SkeletonUtils.clone(tpl.root), mx = new THREE.AnimationMixer(root);
  const driving = clip === 'drive';
  mx.clipAction(tpl.clips[driving ? 'sitC' : clip] || tpl.clips.sitC || tpl.clips.idle).play(); mx.setTime(t); root.updateMatrixWorld(true);
  const out = [], v = new THREE.Vector3(), hips = new THREE.Vector3();
  const bones = getBones(root);
  bones.Hips?.getWorldPosition(hips);
  if (driving) {
    const goal = new THREE.Vector3(), pole = new THREE.Vector3();
    for (const [name, side] of [['Left', 1], ['Right', -1]]) {
      goal.copy(hips).add(new THREE.Vector3(side * 0.19, 0.25, 0.42));   // hands at nine and three on the rim, not at chest height
      reach(bones[name + 'Arm'], bones[name + 'ForeArm'], bones[name + 'Hand'], goal, pole.set(side * 0.45, -1, -0.18));
    }
  }
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.skeleton.update();
    const g = o.geometry.clone(), pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i); o.applyBoneTransform(i, v); pos.setXYZ(i, v.x, v.y, v.z); }
    for (const k of ['skinIndex', 'skinWeight']) g.deleteAttribute(k);
    g.applyMatrix4(o.matrixWorld).translate(-hips.x, -hips.y, -hips.z); g.computeVertexNormals();
    const m = new THREE.Mesh(g, o.material); m.name = 'rider'; out.push(m);
  });
  return out;
}
// A figure frozen in one frame of a clip as a single static geometry (position + normal only): metres,
// feet at y = 0, facing +z. Monuments cast it in bronze. `hand` is the right hand's position in that frame.
export function statueFigure(who = 1, clip = 'walk', t = 0.32) {
  const tpl = A.people?.[who]; if (!tpl) return null;
  const root = SkeletonUtils.clone(tpl.root), mx = new THREE.AnimationMixer(root);
  mx.clipAction(tpl.clips[clip] || tpl.clips.idle).play(); mx.setTime(t); root.updateMatrixWorld(true);
  const parts = [], v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    o.skeleton.update();
    const src = o.geometry, n = src.attributes.position.count, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { o.getVertexPosition(i, v); v.applyMatrix4(o.matrixWorld); pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z; }
    let g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    if (src.index) g.setIndex(src.index);
    g = g.toNonIndexed(); g.computeVertexNormals(); parts.push(g);
  });
  if (!parts.length) return null;
  const geo = mergeGeometries(parts, false); geo.computeBoundingBox();
  const bb = geo.boundingBox, hand = new THREE.Vector3();
  const bones = getBones(root); bones.RightHand?.getWorldPosition(hand);
  geo.translate(-(bb.min.x + bb.max.x) / 2, -bb.min.y, -(bb.min.z + bb.max.z) / 2);
  hand.x -= (bb.min.x + bb.max.x) / 2; hand.y -= bb.min.y; hand.z -= (bb.min.z + bb.max.z) / 2;
  return { geo, hand, height: bb.max.y - bb.min.y };
}
// Shared baked poses keep seated drivers and families inexpensive to instance.
export function seatedPerson(who, pose = 'sitC') {
  const tpl = who === HERO.name ? A.hero : A.people[who];
  const poses = tpl.seated ||= new Map();
  if (!poses.has(pose)) poses.set(pose, bakePose(tpl, pose, 0.65 + (who === HERO.name ? 7 : who) * 0.16));
  return poses.get(pose);
}

// Thar's windscreen ends near +0.54 m. The occupant must sit aft of it
// even when the arm extends or the vehicle is viewed from its front quarter.
const THAR_CABIN = { front: -0.23, rear: -1.05, roof: 1.76, fore: 0.49, aft: -1.56, side: 0.71, hip: 0.94 };
// The 5-door Roxx is the Thar stretched 0.40 m behind the B-pillar.
const ROXX_CABIN = { ...THAR_CABIN, rear: -1.45, aft: -1.96 };
const poseBoxes = new WeakMap();

function fitSeat(seat, cabin) {
  const meshes = seatedPerson(seat.who, seat.driver ? 'drive' : 'sitC');
  let box = poseBoxes.get(meshes);
  if (!box) {
    box = new THREE.Box3();
    for (const { geometry } of meshes) { geometry.computeBoundingBox(); box.union(geometry.boundingBox); }
    poseBoxes.set(meshes, box);
  }
  const s = seat.scale;
  seat.x = THREE.MathUtils.clamp(seat.x, -cabin.side - box.min.x * s, cabin.side - box.max.x * s);
  seat.y = Math.min(seat.y, cabin.roof - 0.035 - box.max.y * s);
  seat.z = THREE.MathUtils.clamp(seat.z, cabin.aft - box.min.z * s, cabin.fore - box.max.z * s);
  return seat;
}

// A traffic bike's rider is modelled into the bike (near batch and close-up model both draw that mesh), so
// the bike's variant fixes who rides it. This is the one identity record for that person: whoever gets off,
// is pulled off or stands up from the bike is this template, wearing this helmet, never a stand-in.
// Motorbike_02 is the scooter (red as authored, any scooter colour in traffic) ridden by a woman in a peach saree
// and red helmet; Motorbike_03 the
// motorcycle ridden by a man in a white kurta and a sand-coloured helmet.
const BIKE_RIDERS = { Motorbike_02: { who: 2, helmet: 0xb4302a }, Motorbike_03: { who: 1, helmet: 0xc8ad6e } };
export const bikeRider = (variant) => BIKE_RIDERS[variant] || { who: 1, helmet: 0x2a2a2a };

// An open-face helmet on an avatar's head bone, placed from the template's rest pose (so it sits right
// whatever pose the avatar is in when it is put on) and sized in metres whatever the rig's bone scale.
let helmetGeo = null;
const helmetMats = new Map(), helmetFits = new WeakMap();
const headBone = (root) => { let head = null; root.traverse((o) => { if (!head && o.isBone && /head/i.test(o.name) && !/top|end/i.test(o.name)) head = o; }); return head; };
function helmetFit(tpl) {
  if (helmetFits.has(tpl)) return helmetFits.get(tpl);
  const head = headBone(tpl.root);
  let fit = null;
  if (head) {
    tpl.root.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(tpl.root), at = head.getWorldPosition(new THREE.Vector3());
    // centred between the head bone and the crown, a touch forward
    const world = new THREE.Matrix4().compose(new THREE.Vector3(at.x, (at.y + box.max.y) / 2 - 0.005, at.z + 0.012), new THREE.Quaternion(), new THREE.Vector3(1, 1, 1));
    const local = head.matrixWorld.clone().invert().multiply(world);
    fit = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3() };
    local.decompose(fit.position, fit.quaternion, fit.scale);
    fit.r = Math.min(0.135, Math.max(0.11, (box.max.y - at.y) * 0.72));
  }
  helmetFits.set(tpl, fit);
  return fit;
}
export function wearHelmet(avatar, color) {
  const head = headBone(avatar.root), fit = helmetFit(avatar.tpl);
  if (!head || !fit) return null;
  helmetGeo ||= new THREE.SphereGeometry(1, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.6).scale(0.94, 1, 1.08);
  if (!helmetMats.has(color)) helmetMats.set(color, new THREE.MeshStandardMaterial({ color, roughness: 0.32, metalness: 0.05 }));
  const mesh = new THREE.Mesh(helmetGeo, helmetMats.get(color));
  mesh.name = 'helmet'; mesh.castShadow = true;
  mesh.position.copy(fit.position); mesh.quaternion.copy(fit.quaternion); mesh.scale.copy(fit.scale).multiplyScalar(fit.r);
  head.add(mesh);
  mesh.userData.avatar = avatar;
  return mesh;
}

export function occupants(variant, type, dims, seed, player = false) {
  if (type === 'bike') return [];
  const men = [0, 1, 3, 5, 6];
  const driver = player ? HERO.name : men[seed % men.length];
  const w = dims.W, h = dims.H, l = dims.L;
  const seat = (x, y, z, who, scale = 1, driver = false) => ({ x, y, z, who, scale, driver });
  if (type === 'auto') {
    const electric = variant === 'Erick';
    const cabin = { side: electric ? 0.48 : 0.56, roof: electric ? 1.69 : 1.55, fore: electric ? 0.99 : 0.92, aft: -1.06 };
    const seats = [seat(0, electric ? 0.83 : 0.74, electric ? 0.41 : 0.32, driver, 0.91, true)];
    if (seed % 5 !== 0) seats.push(seat(0.23, 0.79, -0.49, seed % 2 ? 2 : 4, 0.90));
    if (seed % 3 === 0) seats.push(seat(-0.23, 0.79, -0.53, 7, 0.73));
    return seats.map((s) => fitSeat(s, cabin));
  }
  if (type === 'bus' || type === 'truck') {
    const cabin = { roof: h * (type === 'bus' ? 0.78 : 0.94), side: w * 0.34, fore: l * 0.46, aft: type === 'bus' ? -l * 0.46 : l * 0.25 };
    const seats = [seat(-w * 0.22, h * (type === 'bus' ? 0.54 : 0.61), l / 2 - 1.05, driver, 0.98, true)];
    if (type === 'bus') {
      for (let i = 0; i < 7; i++) {
        if ((seed + i * 13) % 5 < 2) continue;
        seats.push(seat(w * (i % 2 ? -0.26 : 0.26), h * 0.51, l * 0.26 - i * l * 0.1, (seed + i) % AVATARS.length, 0.96));
      }
    }
    return seats.map((s) => fitSeat(s, cabin));
  }
  const classic = variant === SCORPIO_S11;
  const cabin = classic ? SCORPIO_S11_CABIN : variant === 'Fortuner' ? FORTUNER_CABIN : variant === 'Thar' ? THAR_CABIN : variant === 'Roxx' ? ROXX_CABIN : {
    front: -l * 0.045, rear: -l * 0.25, roof: h * 0.91, fore: l * 0.14,
    aft: -l * 0.34, side: w * 0.35, hip: h * 0.46,
  };
  const seatX = classic ? .40 : cabin.seatX ?? w * .21;
  const seats = [seat(-seatX, cabin.hip, cabin.front, driver, 0.92, true)];
  if (seed % 5 < 3) seats.push(seat(seatX, cabin.hip, cabin.front, seed % 2 ? 4 : 2, 0.91));
  if (seed % 5 === 1 || seed % 5 === 2) {
    seats.push(seat(w * 0.19, cabin.hip - 0.03, cabin.rear, 7, 0.75));
    if (seed % 5 === 2) seats.push(seat(-w * 0.19, cabin.hip - 0.03, cabin.rear, 7, 0.68));
  }
  return seats.map((s) => fitSeat(s, cabin));
}

export function loadPatnaModule(name) {
  return generated.loadAsync(ROOT + `assets/generated/${name}.glb`).then((asset) => asset.scene);
}

async function loadStreetKit(people) {
  const codes = [];   // the procedural Nexon/Activa/Bullet looked like toys: traffic uses the real models
  const [meshes] = await Promise.all([
    Promise.all(['thela', ...codes].map(name => loadPatnaModule('runtime/' + name))), people,
  ]);
  const maps = new Map();
  const unused = new Set();
  for (const root of meshes) root.traverse((mesh) => {
    if (!mesh.isMesh) return;
    for (const slot of ['map','roughnessMap','normalMap','metalnessMap']) {
      const tex = mesh.material[slot];
      if (!tex?.name?.startsWith('GangaPath_')) continue;
      const key = tex.name + ':' + tex.colorSpace;
      const shared = maps.get(key);
      if (!shared) maps.set(key, tex);
      else if (shared !== tex) { unused.add(tex); mesh.material[slot] = shared; }
    }
  });
  for (const tex of unused) tex.dispose();
  A.thela = meshes[0];
  const { bakePose } = await import('../people/people.js');
  for (const [i, name] of codes.entries()) {
    const node = meshes[i + 1].getObjectByName('veh_' + name);
    if (name !== 'Nexon') {
      for (const { geo, mat } of bakePose(A.people[i + 2], 'ride')) {
        geo.scale(0.88, 0.88, 0.88).translate(0, name === 'Activa' ? 0.84 : 0.935, -0.25);
        const rider = new THREE.Mesh(geo, mat);
        rider.name = 'rider_' + name; node.add(rider);
      }
    }
    A.veh[name] = prepVehicle(node);
  }
}

export async function loadAll(renderer, quality = { high: true }, hero, real = false) {
  initAssetCache(renderer);
  initPBRTextures(renderer, quality);
  const roadside = loadTextures(Math.min(renderer.capabilities.getMaxAnisotropy(), quality.high ? 16 : quality.low ? 4 : 8), real);
  progress('Loading Patna');
  const people = loadPeople();
  const shadows = loader.loadAsync(ROOT + 'assets/models/traffic-shadows.glb').then(({ scene }) => {
    A.shadows = new Map();
    scene.traverse((mesh) => {
      if (!mesh.isMesh) return;
      const nm = mesh.name.startsWith('shadow_') ? mesh.name : mesh.parent?.name?.startsWith('shadow_') ? mesh.parent.name : '';
      if (nm) A.shadows.set(nm.slice(7), mesh.geometry);
    });
    if (!A.shadows.has('Motorbike_02') && A.shadows.has('Activa')) A.shadows.set('Motorbike_02', A.shadows.get('Activa'));
    if (!A.shadows.has('Roxx') && A.shadows.has('Thar')) A.shadows.set('Roxx', A.shadows.get('Thar'));
    if (!A.shadows.has(SCORPIO_S11) && A.shadows.has('Scorpio')) A.shadows.set(SCORPIO_S11, A.shadows.get('Scorpio'));
  });
  await Promise.all([roadside, loadVehicles(quality, hero), loadTrees(), loadStreetKit(people), shadows, loadRoadFonts() /* rx-road */, loadFacadePBR(quality) /* rx-houses */]);
  progress('Unpacking models');
  return A;
}

// [rx-road] highway sign typefaces (OFL): Noto Sans Devanagari and Overpass (a Highway Gothic revival)
async function loadRoadFonts() {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined') return;
  const faces = [['RXDeva', 'NotoSansDevanagari.ttf'], ['RXHwy', 'Overpass.ttf']];
  await Promise.all(faces.map(async ([family, file]) => {
    try { const f = new FontFace(family, `url(${ROOT}assets/fonts/${file})`, { weight: '100 900' }); await f.load(); document.fonts.add(f); }
    catch (e) { console.warn('font', file, e.message); }
  }));
}

// ---------- helpers ----------
// Pick a variant name for a vehicle type.
export function variantFor(type, r) { const l = VARIANTS[type]; return l[(r * l.length) | 0]; }

// Project a PBR texture set onto a material in world XZ (top-down), multiplying the existing colour.
// Works for any mostly-horizontal surface without needing UVs at the right scale.
// k: how strongly the detail colour replaces the base (0 keep base, 1 detail only).
export function pbrTop(mat, set, scale, { k = 0.6, nor = 1, rough = 1, tint = 1, wall = false, asphalt = false, last = '' } = {}) {
  const u = { uPD: { value: set.map }, uPN: { value: set.nor }, uPR: { value: set.rough }, uPS: { value: 1 / scale }, uPK: { value: k }, uPNs: { value: nor }, uPRs: { value: rough }, uPT: { value: tint } };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPW; varying vec3 vWN;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWN = normalize(mat3(modelMatrix) * objectNormal); vPW = (modelMatrix * vec4(transformed, 1.0)).xyz;\n#ifdef USE_INSTANCING\nvPW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPW; varying vec3 vWN; uniform sampler2D uPD, uPN, uPR; uniform float uPS, uPK, uPNs, uPRs, uPT;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 pUV = ${wall ? '(abs(vWN.x) > abs(vWN.z) ? vPW.zy : vPW.xy) * uPS' : 'vPW.xz * uPS'};
        // two scales blended to hide tiling
        vec3 pd = mix(texture2D(uPD, pUV).rgb, texture2D(uPD, pUV * 0.27 + 0.31).rgb, 0.35);
        ${asphalt ? `
        float paint = smoothstep(.13,.48,max(diffuseColor.r, diffuseColor.g));
        float wear = clamp(dot(diffuseColor.rgb,vec3(.27,.58,.15)) * 8.5 + .43,.58,1.04);
        float broad = .97 + .045 * sin(vPW.z * .083 + vPW.x * .9) * sin(vPW.z * .027);
        vec3 surface = mix(pd * .58,vec3(.046,.045,.042),.42) * wear * broad;
        diffuseColor.rgb = mix(surface, diffuseColor.rgb * (.62 + .28 * pd.g), paint);`
        : 'diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * pd * uPT * 2.2, uPK);'}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, texture2D(uPR, pUV).g, uPRs);`)
      .replace('#include <normal_fragment_maps>', wall ? '#include <normal_fragment_maps>' : `#include <normal_fragment_maps>
        { vec3 tn = texture2D(uPN, pUV).xyz * 2.0 - 1.0;
          vec3 wn = normalize(vec3(tn.x * uPNs, 1.0, -tn.y * uPNs));
          vec3 vn = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
          normal = normalize(normal + (vn - normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz))); }`);
    if (last) sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + last);
  };
  const key = mat.customProgramCacheKey?.() || '';
  mat.customProgramCacheKey = () => key + '|pbrTop' + (wall ? 'W' : asphalt ? 'road' : '') + (last ? '|' + last : '');
  return mat;
}
