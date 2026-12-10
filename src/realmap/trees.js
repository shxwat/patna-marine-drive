// [rx-ground] Trees of the real map as neem / peepal / eucalyptus with full canopies.
// Source: Poly Haven jacaranda_tree (CC0; fine pinnate leaves like neem), processed in Blender:
//  - far: one camera-facing impostor card rendered from the full model (albedo x AO, cut-out leaves)
//  - near (the nearest dozen trees): the decimated trunk and limbs plus a canopy of leaf-cluster cards
//    (cards rendered from the model's own leaves, placed at its k-means leaf clusters, bent normals)
// Species are the same tree shaped and tinted: neem (dense, dark), peepal (broad, lighter), eucalyptus
// (tall, narrow, grey-green). Shrubs reuse the leaf-cluster cards as small domes.
import * as THREE from 'three';
import { GROUND } from './data.js';
import { streetWidth } from './network.js';
import { loader } from '../core/assets.js';
import { treeImpostor } from './tree-impostor.js';
import { BOTANY, barkMaterial } from './botany.js';

const ROOT = new URL('../../', import.meta.url).href;
// jacaranda frame (metres, trunk base at 0): impostor card side and centre offset, game scale
const IMP = 24.9, IMP_X = -1.38, BASE = 0.5;
// leaf clusters: [x, y, z, radius, nx, ny, nz]
const CLUSTERS = [[5.92,9.38,1.82,1.61,0.95,0.04,0.31],[3.02,11.26,-0.06,2.03,0.98,0.21,0.04],[-4.43,15.07,-3.08,0.91,-0.56,0.74,-0.38],[-7.8,14.02,-2.43,0.91,-0.79,0.57,-0.23],[-5,9.65,0.68,1.41,-0.98,-0.02,0.18],[-1.76,15.58,7.12,0.48,-0.15,0.69,0.71],[8.68,12.24,-1.89,0.65,0.9,0.4,-0.17],[8.37,12.48,-5.12,1.01,0.79,0.42,-0.45],[-0.88,14.79,7.91,0.81,-0.07,0.62,0.78],[4.7,13.63,-4.18,0.94,0.64,0.57,-0.52],[5.89,10.91,7.03,1.12,0.62,0.29,0.73],[7.07,13.34,0.68,0.56,0.85,0.52,0.1],[8.65,11.79,0.04,0.74,0.93,0.36,0.02],[-3.31,11.05,-1.93,1.65,-0.86,0.18,-0.48],[1.65,17.65,5.05,0.98,0.18,0.85,0.5],[-1.56,17.16,2.11,0.65,-0.17,0.94,0.28],[6.73,12.24,-6.76,0.96,0.67,0.4,-0.63],[-1.13,14.63,5.9,0.7,-0.11,0.66,0.74],[-9.12,15.46,2.43,0.78,-0.74,0.63,0.22],[3.94,6.7,5.6,0.64,0.57,-0.23,0.79],[-10.37,13.28,0.63,1.17,-0.88,0.48,0.07],[5.82,9.46,7.08,0.97,0.63,0.15,0.76],[7.27,12.95,-0.41,0.78,0.88,0.48,-0.03],[-0.08,10.88,7.83,0.76,0.02,0.27,0.96],[2.86,14.08,4.93,1.29,0.4,0.62,0.67],[-0.13,12.77,-6.26,1.38,0.01,0.48,-0.88],[-9.25,9.6,0.52,1.39,-0.98,0.16,0.08],[-7.29,10.13,-4.34,0.72,-0.85,0.19,-0.5],[-2.07,17.43,2.96,0.7,-0.21,0.91,0.35],[-3.88,13.84,4.1,1.21,-0.52,0.61,0.6],[-4.87,11.22,-5.51,1.26,-0.63,0.3,-0.72],[1.94,18.07,2.19,1.29,0.23,0.94,0.25],[-8.01,13.85,-4.17,0.69,-0.75,0.54,-0.38],[2.39,4.62,-4.16,1.55,0.43,-0.62,-0.66],[-7.11,15.76,-1.85,0.68,-0.69,0.71,-0.17],[-2.36,5.53,-5.79,1.2,-0.32,-0.43,-0.84],[3.2,10.85,-4.01,1.51,0.65,0.2,-0.73],[6.96,7.51,8.21,1.2,0.65,0.04,0.76],[-2.11,15.6,6.53,0.39,-0.19,0.7,0.69],[7.15,6.58,-2.43,1.36,0.94,-0.2,-0.29],[-7.42,14.05,1.49,1,-0.79,0.58,0.18],[3.51,9.75,3.77,1.62,0.68,0.04,0.73],[-2.64,5.99,3.72,1.28,-0.45,-0.53,0.72],[-9.88,15.28,3.45,0.87,-0.75,0.6,0.28],[-1.59,8.58,0.4,1.86,-0.58,-0.78,0.24],[-8.14,14.54,0.84,0.89,-0.79,0.6,0.1],[-0.93,13.4,4.17,1.43,-0.13,0.61,0.78],[-4.18,13.53,7.59,0.52,-0.39,0.51,0.77],[-6.31,15.01,-2.04,0.75,-0.7,0.68,-0.21],[5.93,14.43,-4.66,0.73,0.64,0.6,-0.47],[2.33,7.68,3,1.55,0.57,-0.41,0.71],[0.2,17.5,-1.04,0.62,0.05,0.99,-0.11],[-6.04,3.1,1.77,1.07,-0.77,-0.59,0.26],[-12.19,14.3,0.01,0.8,-0.85,0.52,0.01],[0.95,11.6,5.14,1.53,0.2,0.33,0.92],[-5.61,13.95,-6,1.13,-0.56,0.56,-0.61],[5.5,7,6.55,0.68,0.64,-0.1,0.76],[-1.57,9.43,-6.05,0.85,-0.23,0.03,-0.97],[-0.69,16,0.86,0.95,-0.08,0.98,0.18],[1.26,12.34,-3.98,1.11,0.32,0.46,-0.83],[1.29,15.31,3.43,1.4,0.22,0.82,0.53],[-0.32,16.54,-4.9,0.65,-0.01,0.84,-0.54],[-3.78,12.88,7.31,0.56,-0.38,0.47,0.8],[-6.46,11.64,-2.49,1.03,-0.88,0.34,-0.33],[0.74,13.97,-7.81,0.84,0.1,0.57,-0.82],[8.21,13.42,0.6,0.46,0.86,0.51,0.08],[7.41,11.92,-2.68,1.09,0.88,0.38,-0.29],[-7.13,8.23,-0.19,1.44,-1,-0.07,-0],[-3.26,16.14,-5.5,0.86,-0.32,0.76,-0.56],[9.67,12.5,-0.28,0.63,0.91,0.42,-0.01],[-1.5,10.69,2.94,1.56,-0.38,0.07,0.92],[-7.14,11.07,-0.01,1.25,-0.96,0.28,0.02]];

const CHUNK = 2600;   // most far cards in one culled draw
let texCache = null;
export function treeTextures() {
  if (texCache) return texCache;
  const tl = new THREE.TextureLoader();
  const T = (f) => { const t = tl.load(ROOT + 'assets/tex/trees/' + f); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  texCache = { imp: T('neem_imp.png'), cards: T('neem_cards.png') };
  return texCache;
}
// species: [share, xz scale, y scale, tint]
const SPECIES = [
  [0.58, 1, 1, new THREE.Color(0.88, 0.96, 0.82)],        // neem
  [0.27, 1.22, 0.92, new THREE.Color(0.92, 1.00, 0.80)],  // peepal
  [0.15, 0.82, 0.95, new THREE.Color(0.86, 0.95, 0.80)],  // young neem (the real eucalyptus is its own tree now, botany.js)
];
export function pickSpecies(r) { return r < SPECIES[0][0] ? 0 : r < SPECIES[0][0] + SPECIES[1][0] ? 1 : 2; }
export const speciesTint = (k) => SPECIES[k][3];

// camera-facing impostor material (non-uniform instance scale: x = width, y = height)
export function impostorMaterial(key, color = 0xffffff, map = null) {
  const im = new THREE.MeshStandardMaterial({ map: map || treeTextures().imp, alphaTest: 0.4, alphaToCoverage: true, roughness: 1, color });
  im.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `
      vec3 transformed = vec3(position);
      #ifdef USE_INSTANCING
        vec3 ip = instanceMatrix[3].xyz; vec2 dd = normalize(cameraPosition.xz - ip.xz + vec2(.00001));
        float ang = atan(dd.x, dd.y), c = cos(ang), s = sin(ang);
        float sx = length(instanceMatrix[0].xyz), sy = length(instanceMatrix[1].xyz);
        transformed = vec3(position.x * c * sx, position.y * sy, -position.x * s * sx);
      #endif`).replace('#include <project_vertex>', `
        vec4 mvPosition = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          mvPosition = vec4(ip + transformed, 1.0);
        #endif
        mvPosition = viewMatrix * modelMatrix * mvPosition;
        gl_Position = projectionMatrix * mvPosition;`)
      // one normal for every card whatever its yaw: mostly up, leaning to the viewer, so a stand of trees is lit evenly
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 1.0, 0.0);')
      .replace('#include <defaultnormal_vertex>', `
        #ifdef USE_INSTANCING
          vec2 nd = normalize(cameraPosition.xz - instanceMatrix[3].xz + vec2(.00001));
          vec3 transformedNormal = normalize((viewMatrix * vec4(nd.x * .4, .92, nd.y * .4, 0.)).xyz);
        #else
          vec3 transformedNormal = normalize(normalMatrix * objectNormal);
        #endif`);
  };
  im.customProgramCacheKey = () => 'neemImp' + key;
  return im;
}
export function impostorCard() {
  const card = new THREE.PlaneGeometry(IMP * BASE, IMP * BASE); card.translate(IMP_X * BASE, IMP * BASE / 2, 0);
  return card;
}
// matrix for a tree at (x, y, z), size s, species k (impostor and near model share it)
const _o = new THREE.Object3D();
export function treeMatrix(x, y, z, s, k, yaw) {
  const [, sxz, sy] = SPECIES[k];
  _o.position.set(x, y, z); _o.rotation.set(0, yaw, 0); _o.scale.set(s * sxz, s * sy, s * sxz); _o.updateMatrix();
  return _o.matrix.clone();
}

// canopy: two crossed cards per leaf cluster, facing out of the crown, normals bent round the crown
function canopyGeometry(clusters, scale, cardMin) {
  const P = [], N = [], U = [], I = [];
  let cx = 0, cy = 0, cz = 0; for (const c of clusters) { cx += c[0]; cy += c[1]; cz += c[2]; } cx /= clusters.length; cy /= clusters.length; cz /= clusters.length;
  const up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), n = new THREE.Vector3(), sn = new THREE.Vector3();
  clusters.forEach((c, k) => {
    const [x, y, z, r, nx, ny, nz] = c, sz = Math.max(cardMin, r * 2.5) * scale;
    n.set(nx, ny, nz).normalize();
    for (let q = 0; q < 2; q++) {
      a.crossVectors(up, n); if (a.lengthSq() < 1e-3) a.set(1, 0, 0); a.normalize();
      if (q) a.applyAxisAngle(n, Math.PI / 2);
      b.crossVectors(n, a).normalize();
      if (q) b.lerp(up, 0.5).normalize();
      const base = P.length / 3, u0 = (k + q) % 2 ? 0.5 : 0;
      for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        v.set(x, y, z).multiplyScalar(scale).addScaledVector(a, s * sz / 2).addScaledVector(b, t * sz / 2);
        P.push(v.x, v.y, v.z);
        sn.set(v.x - cx * scale, (v.y - cy * scale) * 1.3, v.z - cz * scale).normalize().lerp(n, 0.35).normalize();
        N.push(sn.x, sn.y, sn.z);
        U.push(u0 + (s + 1) / 4, (t + 1) / 2);
      }
      I.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2));
  g.setIndex(I); g.computeBoundingSphere();
  return g;
}
const windU = { value: 0 };
// fade: instances carry a `fade` attribute (0..1) and dissolve in through a screen-door pattern
export function foliageMaterial(key, wind = 1, fade = false) {
  const m = new THREE.MeshStandardMaterial({ map: treeTextures().cards, alphaTest: 0.45, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.92 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;' + (fade ? '\nattribute float fade; varying float vFade;' : ''))
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 wp0 = instanceMatrix[3].xyz;
        #else
          vec3 wp0 = vec3(0.);
        #endif
        float sway = sin(uWind * 1.3 + wp0.x * .21 + position.y * .35) * .5 + sin(uWind * 2.9 + wp0.z * .17 + position.x) * .25;
        transformed.xz += vec2(.7, .5) * sway * .012 * ${wind.toFixed(2)} * max(position.y, 0.);${fade ? '\n        vFade = fade;' : ''}`);
    // leaf cards: keep the bent crown normals on both faces
    // light passes through a crown: the normal leans toward the sun so the far side is dim, not black
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);\n#if NUM_DIR_LIGHTS > 0\nnormal = normalize(normal + directionalLights[0].direction * .8);\n#endif');
    if (fade) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', 'if (vFade < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) > vFade) discard;\n#include <map_fragment>');
  };
  m.customProgramCacheKey = () => 'neemLeaf' + key + (fade ? 'F' : '');
  return m;
}
export function shrubGeometry(R) {
  // a small dome of leaf-cluster cards (about 1 m across before instance scaling)
  const cl = [];
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2 + R() * 0.6, e = k === 5 ? 1.2 : 0.35 + R() * 0.4;
    cl.push([Math.cos(a) * 0.32 * Math.cos(e), 0.3 + Math.sin(e) * 0.25, Math.sin(a) * 0.32 * Math.cos(e), 0.25, Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e)]);
  }
  return canopyGeometry(cl, 1, 0.75);
}
export const tickFoliage = (t) => { windU.value = t; };

let woodP = null;
function loadWood() {
  if (!woodP) woodP = loader.loadAsync(ROOT + 'assets/models/neem_wood.glb').then((g) => {
    const parts = [];
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => { if (o.isMesh) { const geo = o.geometry.clone().applyMatrix4(o.matrixWorld); geo.scale(BASE, BASE, BASE); o.material.side = THREE.FrontSide; parts.push({ geo, mat: o.material }); } });
    return parts;
  }).catch((e) => { console.warn('[trees] wood', e); return []; });
  return woodP;
}

export function preloadTrees() {
  treeTextures();
  loadWood();
}

// extra: [x, z, scale, y?] spots from the city side (slope, slope-foot row, gaps between houses);
// built(x, z): footprint occupancy so no tree grows out of a house
function treeSpots({ land, streets, index, R, quality, extra, built }) {
  const spots = [];
  const max = quality.low ? 9000 : 26000;
  const ok = (x, z) => { const q = index.query(x, z, 26); return !q && !(built && built(x, z)); };
  // land classes: parks and wild scrub get trees on a jittered grid; maidans (pitch) only round the edge
  const step = 22;
  for (let x = land.x0; x < land.x1; x += step) for (let z = land.z0; z < land.z1; z += step) {
    const jx = x + R() * step, jz = z + R() * step, c = land.classAt(jx, jz);
    const p = c === 4 ? 0.55 : c === 3 ? 0.18 : c === 6 ? 0.05 : c === 7 ? 0.22 : c === 8 ? 0.35 : c === 5 ? (land.classAt(jx + 30, jz) !== 5 || land.classAt(jx - 30, jz) !== 5 || land.classAt(jx, jz + 30) !== 5 || land.classAt(jx, jz - 30) !== 5 ? 0.5 : 0) : 0;
    if (p && R() < p && ok(jx, jz)) spots.push([jx, jz, 0.8 + R() * 0.6]);
  }
  // street trees (neem, peepal, ashoka lines) on bigger roads
  for (const s of streets) {
    if (s.cls > 3) continue;
    const off = streetWidth(s) / 2 + 0.6;
    for (let i = 0; i + 1 < s.pts.length; i++) {
      const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], L = Math.hypot(bx - ax, bz - az);
      if (index.about((ax + bx) / 2, (az + bz) / 2) > 1500) continue;
      for (let t = R() * 20; t < L; t += 14 + R() * 26) {
        if (R() < 0.45) continue;
        const side = R() < 0.5 ? 1 : -1, x = ax + (bx - ax) * t / L - (bz - az) / L * off * side, z = az + (bz - az) * t / L + (bx - ax) / L * off * side;
        if (ok(x, z) && land.classAt(x, z) !== 1) spots.push([x, z, 0.75 + R() * 0.5, undefined, 0, 1]);
      }
    }
  }
  for (const e of extra) spots.push(e);
  // trim (keep the nearest-to-road first so the corridor is always dressed)
  const cap = max + extra.length * (quality.low ? 0.5 : 1);
  if (spots.length > cap) {
    for (const s of spots) s[4] = index.about(s[0], s[1]);
    spots.sort((a, b) => a[4] - b[4]); spots.length = cap | 0;
  }
  return spots;
}

export function buildTrees({ land, streets, index, R, quality, extra = [], built = null, groundAt = null, streamed = false }) {
  const spots = streamed ? [] : treeSpots({ land, streets, index, R, quality, extra, built });
  // ---------- species ----------
  // kind 0 = neem (jacaranda-derived impostor + real limbs and leaf-cluster canopy); 1.. = procedural botany.js
  // trees (peepal, ashoka, eucalyptus, palm) with impostors rendered from the same meshes. Street lines lean to
  // ashoka and neem like Patna's avenues; palms are few, mostly in parks and gardens.
  const KINDS = ['neem', 'peepal', 'ashoka', 'eucalyptus', 'palm'];
  const pickKind = (street, park) => {
    const r = R();
    if (street) return r < 0.4 ? 2 : r < 0.75 ? 0 : 1;
    if (park) return r < 0.34 ? 0 : r < 0.58 ? 1 : r < 0.74 ? 2 : r < 0.82 ? 3 : 4;
    return r < 0.46 ? 0 : r < 0.72 ? 1 : r < 0.86 ? 2 : r < 0.94 ? 3 : 4;
  };
  const n = spots.length;
  const K = quality.low ? 4 : quality.ultra ? 20 : 14, NEAR = 90;
  const group = new THREE.Group(); group.name = 'near trees';
  const zero = new THREE.Matrix4().makeScale(0, 0, 0), cc = new THREE.Color();
  const tl = new THREE.TextureLoader();
  const kinds = KINDS.map((name, k) => ({ name, k, list: [], M: [], tint: [] }));
  const atlas = streamed ? treeImpostor(kinds, tl.load(ROOT + 'assets/tex/trees/oct-trees.webp')) : null;
  const kindOf = new Uint8Array(n), slotOf = new Int32Array(n), cardOf = new Int32Array(n), meshOf = new Array(n);
  spots.forEach(([x, z, s, y, , street], i) => {
    const k = pickKind(street, land.classAt(x, z) === 4), K_ = kinds[k];
    const gy = y ?? (groundAt ? groundAt(x, z) - 0.05 : GROUND - 0.2);
    let m, t;
    if (k === 0) {
      const v = pickSpecies(R());
      m = treeMatrix(x, gy, z, s, v, R() * 6.283);
      t = cc.copy(SPECIES[v][3]).multiplyScalar(0.86 + R() * 0.22).clone();
    } else {
      const sc = s * (0.85 + R() * 0.25) * (k === 4 ? 0.9 : 1);
      _o.position.set(x, gy, z); _o.rotation.set(0, R() * 6.283, 0); _o.scale.setScalar(sc); _o.updateMatrix(); m = _o.matrix.clone();
      t = cc.setRGB(1, 1, 1).multiplyScalar(0.84 + R() * 0.2).clone(); t.r *= 0.96 + R() * 0.08;
    }
    kindOf[i] = k; slotOf[i] = K_.list.length; K_.list.push(i); K_.M.push(m); K_.tint.push(t);
  });
  const meshes = [];
  for (const kd of kinds) {
    if (!streamed && !kd.list.length) continue;
    let card, mat;
    if (streamed) { card = new THREE.PlaneGeometry(); mat = atlas; }
    else if (kd.k === 0) { card = impostorCard(); mat = impostorMaterial('real', 0xb4c29a); }
    else {
      const meta = SPECIES_IMP[kd.name], tex = tl.load(ROOT + 'assets/tex/trees/imp_' + kd.name + '.webp');
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      card = new THREE.PlaneGeometry(meta.W, meta.H); card.translate(0, meta.H / 2 + meta.y0, 0);
      mat = impostorMaterial(kd.name, 0xf2f2ea, tex);
    }
    // Far cards in spatial chunks, each its own instanced draw with a bounding sphere, so the renderer
    // skips the chunks behind and beside the camera instead of drawing all of the map's trees every frame.
    kd.card = card; kd.material = mat;
    if (!card.boundingSphere) card.computeBoundingSphere();
    const reach = card.boundingSphere.center.length() + card.boundingSphere.radius;
    // balanced chunks (median splits along the longer side): few enough draws that the culling pays
    const cells = [], split = (js) => {
      if (js.length <= CHUNK) { cells.push(js); return; }
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const j of js) { const e = kd.M[j].elements; x0 = Math.min(x0, e[12]); x1 = Math.max(x1, e[12]); z0 = Math.min(z0, e[14]); z1 = Math.max(z1, e[14]); }
      const c = x1 - x0 > z1 - z0 ? 12 : 14;
      js.sort((a, b) => kd.M[a].elements[c] - kd.M[b].elements[c]);
      const h = js.length >> 1; split(js.slice(0, h)); split(js.slice(h));
    };
    if (kd.list.length) split(kd.list.map((_, j) => j));
    for (const js of cells) {
      const mesh = new THREE.InstancedMesh(card, mat, js.length);
      mesh.name = 'tree impostors ' + kd.name;
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, sMax = 0;
      js.forEach((j, n) => {
        const m = kd.M[j], e = m.elements, i = kd.list[j];
        mesh.setMatrixAt(n, m); mesh.setColorAt(n, kd.tint[j]);
        meshOf[i] = mesh; cardOf[i] = n;
        x0 = Math.min(x0, e[12]); x1 = Math.max(x1, e[12]); y0 = Math.min(y0, e[13]); y1 = Math.max(y1, e[13]); z0 = Math.min(z0, e[14]); z1 = Math.max(z1, e[14]);
        sMax = Math.max(sMax, Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]));
      });
      mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 + reach * sMax);
      meshes.push(mesh);
    }
    // near LOD: K slots of real geometry with a dissolve-in fade attribute on the leaves
    kd.fade = new THREE.InstancedBufferAttribute(new Float32Array(K).fill(1), 1); kd.fade.setUsage(THREE.DynamicDrawUsage);
    kd.near = []; kd.leaf = null;
    if (kd.k === 0) {
      const canopy = new THREE.InstancedMesh(canopyGeometry(CLUSTERS, BASE, 2.6), foliageMaterial('tree', 1, true), K);
      canopy.customDepthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: treeTextures().cards, alphaTest: 0.45 });
      kd.leaf = canopy;
      loadWood().then((parts) => {
        for (const p of parts) { const w = new THREE.InstancedMesh(p.geo, p.mat, K); w.count = 0; w.castShadow = true; w.receiveShadow = true; w.frustumCulled = false; w.userData.species = kd.name; group.add(w); kd.near.push(w); }
        kd.dirty = true;
      });
    } else {
      const geo = BOTANY[kd.name].build(BOTANY[kd.name].seed);
      kd.leaf = new THREE.InstancedMesh(geo.leaves, cardFoliageMaterial('tree' + kd.name, { vertexColors: true, fade: true, wind: kd.k === 4 ? 1.4 : 1, alphaTest: 0.45 }), K);
      kd.leaf.customDepthMaterial = cardDepthMaterial(0.45);
      const w = new THREE.InstancedMesh(geo.wood, barkMaterial(), K); w.count = 0; w.castShadow = true; w.receiveShadow = true; w.frustumCulled = false; w.userData.species = kd.name; group.add(w); kd.near.push(w);
    }
    kd.leaf.userData.species = kd.name;
    kd.leaf.geometry.setAttribute('fade', kd.fade);
    // The per-instance tint must exist before the first frame. If setColorAt() first creates it between a
    // shadow pass and the next render, three r170 skips that frame's upload (the shadow pass already marked
    // the mesh as updated for the frame number), binds the vertex array without the colour buffer and caches
    // it: the instanceColor attribute then reads its default (0,0,0) forever and the canopies draw black.
    kd.leaf.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(K * 3).fill(1), 3);
    kd.leaf.count = 0; kd.leaf.castShadow = true; kd.leaf.receiveShadow = false; kd.leaf.frustumCulled = false;
    group.add(kd.leaf);
  }
  const mesh = new THREE.Group(); mesh.name = 'tree impostors'; meshes.forEach((m) => mesh.add(m));
  // 50 m buckets for the nearest search
  const B = new Map(), bk = (x, z) => Math.floor(x / 50) * 100003 + Math.floor(z / 50);
  const register = tree => {
    const e = tree.matrix.elements, cell = bk(e[12], e[14]);
    let bucket = B.get(cell);
    if (!bucket) B.set(cell, bucket = new Set());
    bucket.add(tree); tree.cell = cell;
  };
  spots.forEach((_, i) => {
    const kd = kinds[kindOf[i]], slot = slotOf[i];
    register({ kd, matrix: kd.M[slot], tint: kd.tint[slot], mesh: meshOf[i], slot: cardOf[i] });
  });
  const born = new Map(), carded = new Set();
  const card = (tree, matrix) => {
    tree.mesh.setMatrixAt(tree.slot, matrix);
    tree.mesh.instanceMatrix.addUpdateRange(tree.slot * 16, 16);
    tree.mesh.instanceMatrix.needsUpdate = true;
  };
  let last = null, lastF = [1e9, 1e9];
  const place = () => {
    const now = performance.now() / 1000, used = kinds.map(() => 0);
    for (const i of last) {
      const kd = i.kd, j = used[kd.k]++;
      kd.leaf.setMatrixAt(j, i.matrix); kd.leaf.setColorAt(j, i.tint);
      kd.fade.array[j] = Math.min(1, (now - born.get(i)) / 0.5); kd.slot = kd.slot || []; kd.slot[j] = i;
      for (const w of kd.near) w.setMatrixAt(j, i.matrix);
    }
    for (const kd of kinds) {
      if (!kd.leaf) continue;
      const c = used[kd.k]; kd.used = c;
      kd.leaf.count = c; kd.leaf.instanceMatrix.needsUpdate = true; if (kd.leaf.instanceColor) kd.leaf.instanceColor.needsUpdate = true; kd.fade.needsUpdate = true;
      for (const w of kd.near) { w.count = c; w.instanceMatrix.needsUpdate = true; }
      kd.dirty = false;
    }
  };
  const focus = (fx, fz) => {
    const now = performance.now() / 1000;
    windU.value = now;
    if (last) {
      for (const kd of kinds) {
        if (!kd.leaf || !kd.used) continue;
        let changed = false;
        for (let j = 0; j < kd.used; j++) {
          const i = kd.slot[j], f = Math.min(1, (now - born.get(i)) / 0.5);
          if (kd.fade.array[j] !== f) { kd.fade.array[j] = f; changed = true; }
          if (f >= 1 && !carded.has(i)) { carded.add(i); card(i, zero); }
        }
        if (changed) kd.fade.needsUpdate = true;
      }
      if (kinds.some((kd) => kd.dirty)) place();
    }
    const moved = Math.hypot(fx - lastF[0], fz - lastF[1]);
    if (moved < 5) return;
    const arrived = !last || moved > 120;   // the start, a respawn, fast travel: nothing to dissolve from
    lastF = [fx, fz];
    const cand = [];
    for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) for (const i of B.get(bk(fx + a * 50, fz + b * 50)) || []) {
      const e = i.matrix.elements, d = Math.hypot(e[12] - fx, e[14] - fz); if (d < NEAR) cand.push([d - (born.has(i) ? 8 : 0), i]);
    }
    cand.sort((p, q) => p[0] - q[0]);
    // at most K per species (each species has K near slots), K overall
    const per = kinds.map(() => 0), next = [];
    for (const [, i] of cand) { if (next.length >= K) break; if (per[i.kd.k] < K) { per[i.kd.k]++; next.push(i); } }
    for (const i of last || []) if (!next.includes(i)) { born.delete(i); if (carded.delete(i)) card(i, i.matrix); }
    for (const i of next) if (!born.has(i)) born.set(i, arrived ? -1e9 : now);
    last = next;
    place();
  };
  function mount(data) {
    const rows = data.filter(row => row[0] < kinds.length);
    if (!rows.length) return () => {};
    const geometry = new THREE.PlaneGeometry();
    geometry.setAttribute('treeKind',new THREE.InstancedBufferAttribute(Float32Array.from(rows,row=>row[0]),1));
    // Cards rotate around the baked model centre, which can be above or beside its base.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(),32);
    const draw = new THREE.InstancedMesh(geometry,atlas,rows.length);
    draw.name = 'District tree impostors';
    const members = rows.map((row,slot) => {
      const matrix = new THREE.Matrix4().fromArray(row,1), tint = new THREE.Color().fromArray(row,17);
      const tree = { kd:kinds[row[0]], matrix, tint, mesh:draw, slot };
      register(tree); draw.setMatrixAt(slot,matrix); draw.setColorAt(slot,tint);
      return tree;
    });
    draw.computeBoundingSphere(); mesh.add(draw);
    lastF[0] = Infinity;
    return () => {
      for (const tree of members) {
        const bucket = B.get(tree.cell); bucket.delete(tree);
        if (!bucket.size) B.delete(tree.cell);
        born.delete(tree); carded.delete(tree);
      }
      last = (last || []).filter(tree => born.has(tree));
      place(); lastF[0] = Infinity;
      draw.removeFromParent(); draw.dispose(); geometry.dispose();
    };
  }
  const bake = () => kinds.flatMap(kd => kd.M.map((m,i) => [kd.k, ...m.elements, ...kd.tint[i].toArray()]));
  return { mesh, group, count: n, focus, mount, bake };
}
// far impostors of the botany.js species (metres: card width, height, bottom), rendered from their meshes
const SPECIES_IMP = { peepal: { W: 15.46, H: 12.79, y0: -0.45 }, ashoka: { W: 3.44, H: 12.52, y0: -0.45 }, eucalyptus: { W: 11.23, H: 19.55, y0: -0.45 }, palm: { W: 8.93, H: 11.67, y0: -0.45 } };

// ---------------------------------------------------------------- plant cards (tools/blender/plant_cards.py)
// 4 x 2 atlas of 1 m sprays, stem base at the bottom centre: 0 oleander, 1 oleander in flower, 2 bougainvillea,
// 3 peepal, 4 ashoka, 5 eucalyptus, 6 palm frond, 7 dense small-leaf filler.
export const CARD = { OLEANDER: 0, OLEANDER_FLOWER: 1, BOUGAINVILLEA: 2, PEEPAL: 3, ASHOKA: 4, EUCALYPTUS: 5, PALM: 6, FILLER: 7 };
let plantTex = null;
export function plantCards() {
  if (!plantTex) {
    plantTex = new THREE.TextureLoader().load(ROOT + 'assets/tex/trees/plant_cards.webp');
    plantTex.colorSpace = THREE.SRGBColorSpace; plantTex.anisotropy = 8;
  }
  return plantTex;
}
// card uv: local (u, v) in 0..1 of cell `c` (cell from the instance attribute `aCell` when the vertex's `cellFix` < 0)
const CELL_UV = /* glsl */`
  float cellK = cellFix < 0. ? aCell : cellFix;
  vec2 cellUv = vec2((mod(cellK, 4.) + clamp(uv.x, .012, .988)) / 4., (clamp(uv.y, .01, .99) - floor(cellK / 4.)) / 2. + .5);`;

// thin leaves vanish in the small mips: raise alpha with the mip level so far sprays keep their coverage
const KEEP_ALPHA = `
  { vec2 tdx = dFdx(vMapUv * vec2(2048., 1024.)), tdy = dFdy(vMapUv * vec2(2048., 1024.));
    float lod = max(0., .5 * log2(max(dot(tdx, tdx), dot(tdy, tdy))));
    diffuseColor.a = min(1., diffuseColor.a * (1. + lod * .45)); }`;
// One median bush: three crossed spray cards of the instance's species round a core of dense filler cards,
// stems entering the soil at y = 0 (the base is sunk 6 cm). About 1 m tall and wide before instance scaling.
// Normals are bent round the crown so the whole bush shades as one mass.
export function hedgeGeometry() {
  const P = [], N = [], U = [], F = [], I = [];
  const C = new THREE.Vector3(0, 0.45, 0), v = new THREE.Vector3();
  const card = (yaw, w, h, y0, tilt, cell, cx = 0, cz = 0) => {
    const ax = Math.cos(yaw), az = Math.sin(yaw), base = P.length / 3;
    // tilt leans the top of the card away from the centre along its normal (−az, ax)
    for (const [s, t] of [[-1, 0], [1, 0], [1, 1], [-1, 1]]) {
      v.set(cx + ax * s * w / 2 - az * tilt * t, y0 + t * h, cz + az * s * w / 2 + ax * tilt * t);
      P.push(v.x, v.y, v.z);
      const n = v.clone().sub(C); n.y = n.y * 1.2 + 0.35; n.normalize();
      N.push(n.x, n.y, n.z); U.push((s + 1) / 2, t); F.push(cell);
    }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  for (let k = 0; k < 4; k++) card(k * Math.PI / 4 + 0.2, 1.2, 1.1, -0.06, (k % 2 ? 0.22 : -0.22), -1);
  card(1.4, 0.9, 0.8, -0.06, 0.3, -1, 0.15, -0.1);
  card(0.9, 1.25, 0.9, -0.04, 0, CARD.FILLER); card(0.9 + Math.PI / 2, 1.25, 0.9, -0.04, 0, CARD.FILLER);
  // a slanted filler cap so the top reads full from a car seat
  { const base = P.length / 3, h = 0.86;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      v.set(s * 0.42, h + t * 0.08, t * 0.42); P.push(v.x, v.y, v.z);
      const n = v.clone().sub(C).normalize(); n.y += 0.6; n.normalize(); N.push(n.x, n.y, n.z); U.push((s + 1) / 2, (t + 1) / 2); F.push(CARD.FILLER);
    }
    I.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('cellFix', new THREE.Float32BufferAttribute(F, 1));
  g.setIndex(I); g.computeBoundingSphere();
  return g;
}
// card foliage with per-instance atlas cell (`aCell`), wind, darker at the foot of the plant
export function cardFoliageMaterial(key, { wind = 1, alphaTest = 0.5, foot = 0.7, vertexColors = false, fade = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ map: plantCards(), alphaTest, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.88, vertexColors });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uWind = windU;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float uWind;\nattribute float cellFix;\nattribute float aCell;\nvarying float vFoot;' + (fade ? '\nattribute float fade; varying float vFade;' : ''))
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n' + CELL_UV + '\nvMapUv = cellUv;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        #ifdef USE_INSTANCING
          vec3 wp0 = instanceMatrix[3].xyz;
        #else
          vec3 wp0 = vec3(0.);
        #endif
        float sway = sin(uWind * 1.7 + wp0.x * .31 + wp0.z * .23 + position.y) * .6 + sin(uWind * 3.3 + wp0.z * .4) * .3;
        transformed.xz += vec2(.6, .5) * sway * .02 * ${wind.toFixed(2)} * max(position.y, 0.);
        vFoot = clamp(position.y / ${foot.toFixed(2)}, 0., 1.);${fade ? '\n        vFade = fade;' : ''}`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFoot;')
      .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);\n#if NUM_DIR_LIGHTS > 0\nnormal = normalize(normal + directionalLights[0].direction * .6);\n#endif')
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(.42, 1., smoothstep(0., 1., vFoot));' + KEEP_ALPHA)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(.35, 1., vFoot);');
    if (fade) sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vFade;')
      .replace('#include <map_fragment>', 'if (vFade < 1. && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) > vFade) discard;\n#include <map_fragment>');
  };
  m.customProgramCacheKey = () => 'cardLeaf' + key + (fade ? 'F' : '') + (vertexColors ? 'V' : '');
  return m;
}
export function cardDepthMaterial(alphaTest = 0.5) {
  const d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: plantCards(), alphaTest });
  d.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float cellFix;\nattribute float aCell;')
      .replace('#include <uv_vertex>', '#include <uv_vertex>\n' + CELL_UV + '\nvMapUv = cellUv;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\n' + KEEP_ALPHA);
  };
  d.customProgramCacheKey = () => 'cardDepth';
  return d;
}
// planted soil bed: dark, crumbly, damp toward the plants (vertex colour carries the contact shade)
export function soilBedMaterial() {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.97 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSoilW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSoilW = (modelMatrix * vec4(transformed, 1.)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vSoilW;
      float sH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float sN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(sH(i), sH(i + vec2(1, 0)), f.x), mix(sH(i + vec2(0, 1)), sH(i + vec2(1, 1)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        { vec2 p = vSoilW.xz; float n = sN(p * 3.1) * .5 + sN(p * 11.) * .3 + sN(p * 37.) * .2;
          float clod = smoothstep(.62, .8, sN(p * 23. + 7.));
          vec3 soil = mix(vec3(.17, .12, .08), vec3(.30, .23, .16), n);
          soil = mix(soil, vec3(.36, .30, .22), clod * .5);
          soil = mix(soil, vec3(.22, .2, .1), smoothstep(.7, .9, sN(p * 1.7 + 3.)) * .5);   // fallen leaves, weeds
          diffuseColor.rgb = soil * vColor; }`);
  };
  m.customProgramCacheKey = () => 'soilBed';
  return m;
}
