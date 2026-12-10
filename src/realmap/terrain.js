import { gridHeight } from './grid-height.js';
// Ground from the OSM landcover raster (city, Ganga water, sand bars, parks, maidans, fields),
// the river surface, and ghats (steps down to the water at the real ghat locations).
import * as THREE from 'three';
import { riverSurface, riverDepthTexture } from '../world/river.js';
import { GROUND, WATER_Y } from './data.js';
import { Tiles } from './batch.js';
import { splatMaterial, fbm2 } from '../render/ground-pbr.js';   // [rx-ground]
import { registerWater } from '../env/wet.js';   // [wet] seasonal river level

export const LAND_RGB = [
  [150, 138, 116],  // 0 city ground (dusty)
  [96, 88, 70],     // 1 river bed (under water)
  [196, 178, 140],  // 2 sand
  [128, 134, 92],   // 3 wild grass / scrub
  [104, 130, 76],   // 4 park
  [140, 146, 92],   // 5 pitch / maidan
  [120, 128, 80],   // 6 farmland
  [160, 150, 126],  // 7 campus
  [118, 124, 92],   // 8 cemetery
];

// Height field on a regular grid (GRID m), sampled from the land raster: city/sand at ground level,
// the river bed dips below the water surface. groundAt interpolates the same grid as the mesh.
export class Terrain {
  constructor(land, GRID = 20) {
    this.land = land; this.G = GRID;
    this.x0 = land.x0; this.z0 = land.z0;
    this.nx = Math.floor((land.x1 - land.x0) / GRID) + 1; this.nz = Math.floor((land.z1 - land.z0) / GRID) + 1;
    const h = this.h = new Float32Array(this.nx * this.nz);
    for (let i = 0; i < this.nx; i++) for (let j = 0; j < this.nz; j++) {
      const x = this.x0 + i * GRID, z = this.z0 + j * GRID;
      const w = land.waterFrac(x, z, 2);
      const sand = land.classAt(x, z) === 2 ? 1 : 0;
      h[i * this.nz + j] = GROUND - 3.2 * w * w * (3 - 2 * w) - 0.25 * sand;
    }
  }
  at(x, z) {
    return gridHeight(this, x, z);
  }
  // 1 km tiles of the height grid (only tiles within `keep(x, z)`; cells where `skip(i, j)` are drawn elsewhere)
  meshes(material, TILE = 1000, keep = () => true, skip = null) {
    const out = [], per = TILE / this.G;
    for (let ti = 0; ti * per < this.nx - 1; ti++) for (let tj = 0; tj * per < this.nz - 1; tj++) {
      const i0 = ti * per, j0 = tj * per, i1 = Math.min(this.nx - 1, i0 + per), j1 = Math.min(this.nz - 1, j0 + per);
      const cx = this.x0 + (i0 + i1) / 2 * this.G, cz = this.z0 + (j0 + j1) / 2 * this.G;
      if (!keep(cx, cz)) continue;
      const W = i1 - i0 + 1, D = j1 - j0 + 1;
      const pos = new Float32Array(W * D * 3), uv = new Float32Array(W * D * 2);
      const L = this.land, ex = L.x1 - L.x0, ez = L.z1 - L.z0;
      for (let a = 0; a < W; a++) for (let b = 0; b < D; b++) {
        const i = i0 + a, j = j0 + b, k = a * D + b, x = this.x0 + i * this.G, z = this.z0 + j * this.G;
        pos[k * 3] = x; pos[k * 3 + 1] = this.h[i * this.nz + j]; pos[k * 3 + 2] = z;
        uv[k * 2] = (z - L.z0) / ez; uv[k * 2 + 1] = (x - L.x0) / ex;
      }
      const idx = [];
      for (let a = 0; a + 1 < W; a++) for (let b = 0; b + 1 < D; b++) {
        if (skip && skip(i0 + a, j0 + b)) continue;   // [real-river] river region: src/realmap/riverside.js
        const p = a * D + b, q = (a + 1) * D + b, r = a * D + b + 1, s = (a + 1) * D + b + 1;
        // up-facing in (x north, z east): (q - p) x (r - p) = (+x) x (+z) = -y, so use p, r, q
        idx.push(p, r, q, s, q, r);
      }
      if (!idx.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
      const m = new THREE.Mesh(g, material); m.receiveShadow = true; m.matrixAutoUpdate = false;
      out.push(m);
    }
    return out;
  }
}

export function landTexture(land) {
  const { w, h, data } = land; // png: row 0 = north (x1), column = z
  const rgba = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const cls = data[r * w + c], o = ((h - 1 - r) * w + c) * 4, col = LAND_RGB[cls] || LAND_RGB[0];
    rgba[o] = col[0]; rgba[o + 1] = col[1]; rgba[o + 2] = col[2]; rgba[o + 3] = 255;
  }
  const t = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

// [rx-ground] Photo-real ground on the land raster: each land class gives weights for the eight PBR
// layers of ground-pbr.js (dirt, cracked silt, damp mud, sand | wet sand, grass, field soil, straw),
// broken up by noise so patches of grass, cracked pans and damp hollows have height-blended edges.
// (weights are stored in 8-bit textures: keep every value within 0..1)
const CLASS_W = [
  [0.75, 0.15, 0.25, 0, 0, 1.0, 0, 0.4],  // 0 city ground: trodden dusty earth, dry grass only where nobody walks
  [0, 0, 1, 0.2, 0.5, 0, 0, 0],            // 1 river bed
  [0, 0.06, 0, 1, 0, 0, 0, 0.05],          // 2 sand
  [0.3, 0.05, 0.08, 0.05, 0, 1.0, 0, 0.6],  // 3 wild grass / scrub
  [0.22, 0, 0, 0, 0, 1.0, 0, 0.4],         // 4 park
  [0.8, 0.2, 0, 0, 0, 0.3, 0, 0.5],        // 5 pitch / maidan (dusty, worn)
  [0.15, 0, 0, 0, 0, 0.35, 1.0, 0.2],      // 6 farmland: small plots (gFields), tilled / crop / stubble
  [0.5, 0.1, 0, 0, 0, 0.8, 0, 0.35],       // 7 campus
  [0.4, 0, 0, 0, 0, 0.5, 0, 0.7],          // 8 cemetery
];
const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// per-layer noise factors (same formulas as the shader below, without paths and plots)
function classMod(x, z) {
  const qx = x + (fbm2(x * 0.013 + 3, z * 0.013 + 3) - 0.5) * 40, qz = z + (fbm2(x * 0.013 + 9, z * 0.013 + 9) - 0.5) * 40;
  const n1 = fbm2(qx * 0.045, qz * 0.045), n2 = fbm2(qx * 0.11 + 19, qz * 0.11 + 19), n3 = fbm2(qx * 0.05 + 41, qz * 0.05 + 41);
  const n4 = fbm2(x * 0.21 + 5, z * 0.21 + 5), n5 = fbm2(x * 0.7 + 2, z * 0.7 + 2);
  const gd = sm(0.2, 0.72, n3), tuft = sm(0.3, 0.7, n5 + gd * 0.5 - 0.2);
  return [0.7 + 0.6 * n4, sm(0.5, 0.8, n1) * 1.5, sm(0.55, 0.85, n2) * 1.3, 1, 1, (0.15 + 1.3 * gd) * tuft, 0.8 + 0.4 * n4, 0.3 + 1.1 * gd];
}
// share of the two grass layers at a point (drives the 3D grass density)
let seamJS = null;
export function terrainGrass(land, x, z) {
  const c = CLASS_W[land.classAt(x, z)] || CLASS_W[0], m = classMod(x, z);
  let s = 0; const w = c.map((v, k) => { const q = v * m[k]; s += q; return q; });
  let f = 1;
  if (seamJS) {   // [polish3] no grass on the sand strip next to the floodplain
    const S = seamJS, i = Math.round((x - S.x0) / S.G), j = Math.round((z - S.z0) / S.G);
    if (i >= 0 && j >= 0 && i < S.nx && j < S.nz) f = sm(10, 50, S.d[i * S.nz + j]);
  }
  return s > 0 ? f * (w[5] + w[7]) / s : 0;
}
// [polish3] Distance (m, 8-bit) from every 20 m terrain node to the river region drawn by riverside.js, so the city
// ground can fade into the floodplain's sand instead of ending on the staircase of 20 m cells.
export function riverSeam(terrain, skipCell) {
  const { nx, nz, G } = terrain, d = new Float32Array(nx * nz).fill(1e9);
  for (let i = 0; i + 1 < nx; i++) for (let j = 0; j + 1 < nz; j++) if (skipCell(i, j)) d[i * nz + j] = d[(i + 1) * nz + j] = d[i * nz + j + 1] = d[(i + 1) * nz + j + 1] = 0;
  const D1 = G, D2 = G * Math.SQRT2;
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {   // chamfer: forward then backward pass
    const k = i * nz + j; let v = d[k];
    if (i > 0) { v = Math.min(v, d[k - nz] + D1); if (j > 0) v = Math.min(v, d[k - nz - 1] + D2); if (j + 1 < nz) v = Math.min(v, d[k - nz + 1] + D2); }
    if (j > 0) v = Math.min(v, d[k - 1] + D1);
    d[k] = v;
  }
  for (let i = nx - 1; i >= 0; i--) for (let j = nz - 1; j >= 0; j--) {
    const k = i * nz + j; let v = d[k];
    if (i + 1 < nx) { v = Math.min(v, d[k + nz] + D1); if (j > 0) v = Math.min(v, d[k + nz - 1] + D2); if (j + 1 < nz) v = Math.min(v, d[k + nz + 1] + D2); }
    if (j + 1 < nz) v = Math.min(v, d[k + 1] + D1);
    d[k] = v;
  }
  const px = new Uint8Array(nx * nz); for (let k = 0; k < px.length; k++) px[k] = Math.min(255, Math.round(d[k]));
  seamJS = { d, nx, nz, G, x0: terrain.x0, z0: terrain.z0 };
  const t = new THREE.DataTexture(px, nz, nx, THREE.RedFormat, THREE.UnsignedByteType);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  return { tex: t, box: new THREE.Vector4(terrain.x0, terrain.z0, 1 / (G * nx), 1 / (G * nz)), G };
}

export function terrainMaterial(land, seam = null) {
  const { w, h, data } = land;
  const a = new Uint8Array(w * h * 4), b = new Uint8Array(w * h * 4);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const W = CLASS_W[data[r * w + c]] || CLASS_W[0], o = ((h - 1 - r) * w + c) * 4;
    for (let k = 0; k < 4; k++) { a[o + k] = W[k] * 255; b[o + k] = W[4 + k] * 255; }
  }
  const tex = (d) => { const t = new THREE.DataTexture(d, w, h, THREE.RGBAFormat); t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
  const ex = land.cell * h, ez = land.cell * w;
  return splatMaterial(new THREE.MeshStandardMaterial({ roughness: 1 }), {
    key: 'realTerrain2' + (seam ? 's' : ''),
    uniforms: { gLW0: { value: tex(a) }, gLW1: { value: tex(b) }, gLand: { value: new THREE.Vector4(land.x0, land.z0, 1 / ex, 1 / ez) },
      gSeam: { value: seam?.tex ?? null }, gSeamBox: { value: seam?.box ?? new THREE.Vector4() }, gSeamHalf: { value: seam ? seam.G / 2 : 0 } },
    fdecl: 'uniform sampler2D gLW0, gLW1, gSeam; uniform vec4 gLand, gSeamBox; uniform float gSeamHalf;',
    weights: `
      vec2 p = vGW.xz;
      // the land raster has 8 m cells: wander its borders so fields and scrub do not end on a staircase
      vec2 wander = (vec2(gFbm(p * .021 + 61.), gFbm(p * .021 + 17.)) - .5) * 26. + (vec2(gFbm(p * .09 + 5.), gFbm(p * .09 + 33.)) - .5) * 7.;
      vec2 luv = vec2((vGW.z + wander.y - gLand.y) * gLand.w, (vGW.x + wander.x - gLand.x) * gLand.z);
      vec4 c0 = texture2D(gLW0, luv), c1 = texture2D(gLW1, luv);
      vec2 q = p + (vec2(gFbm(p * .013 + 3.), gFbm(p * .013 + 9.)) - .5) * 40.;
      float n1 = gFbm(q * .045), n2 = gFbm(q * .11 + 19.), n3 = gFbm(q * .05 + 41.), n4 = gFbm(p * .21 + 5.), n5 = gFbm(p * .7 + 2.);
      float gd = smoothstep(.2, .72, n3), tuft = smoothstep(.3, .7, n5 + gd * .5 - .2);
      w0 = c0 * vec4(.7 + .6 * n4, smoothstep(.5, .8, n1) * 1.5, smoothstep(.55, .85, n2) * 1.3, 1.);
      w1 = c1 * vec4(1., (.15 + 1.3 * gd) * tuft, .8 + .4 * n4, .3 + 1.1 * gd);
      // footpaths and cart tracks across open city ground, maidans and scrub (not on sand or fields)
      gApplyPath(gPaths(p, c0.x * 1.15 * (1. - c1.z)), w0, w1);
      // small plots on farmland: strip direction fixed per ~700 m block (blocks meet on a plot boundary)
      vec2 cb = floor(p / 700.); float ang = gRh(cb.x * 3.1 + cb.y * 17.7) * 3.1416;
      w1.z = 0.;
      gFields(p, vec2(cos(ang), sin(ang)), c1.z, w0, w1);
      w1.z += c1.z * .05;
      ${seam ? `
      // [polish3] next to the floodplain the ground is the same river sand, fading out over ~25-60 m
      float sd = texture2D(gSeam, vec2((vGW.z - gSeamBox.y + gSeamHalf) * gSeamBox.w, (vGW.x - gSeamBox.x + gSeamHalf) * gSeamBox.z)).r * 255.;
      float sf = 1. - smoothstep(4., 26. + 34. * n3, sd + (n2 - .5) * 18.);
      w0 = mix(w0, vec4(0., .12 + .2 * n1, .04, 1.), sf);
      w1 = mix(w1, vec4(0., .12 * tuft, 0., .12 + .2 * gd), sf);
      // ... and like the floodplain it is damp, then wet silt, close to the river's height
      // (the same damp band and wet line as floodplainMaterial in riverside.js, so the two meshes meet unseen)
      float shw = vGW.y - (${WATER_Y.toFixed(2)});
      float sdamp = 1. - smoothstep(.1, .45 + .35 * n2, shw + (n1 - .5) * .25);
      float swet = max(smoothstep(.45, .03, shw), smoothstep(.15, -.4, shw) * .75) * sf;
      w0.y += sf * smoothstep(.5, .72, n1) * (.25 + sdamp * .5) * 1.4;
      w0.z += sf * sdamp * smoothstep(.55, .8, n2) * .5;
      w1.x += sf * sdamp * .55 + swet * 2.;
      gsWet = max(gsWet, swet);` : ''}`,
    post: `
      // litter, ash and brick dust round the houses and lanes (near field, ~50 m round the camera)
      vec4 nn = gNearAt(vGW);
      float junk = nn.b * nn.a;
      float speck = smoothstep(.55, .8, gNoise(vGW.xz * 2.3 + 4.)) * junk;
      diffuseColor.rgb *= mix(vec3(1.), vec3(.8, .77, .74), junk * .45);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.34, .17, .1), speck * .35);`,
  });
}

// Ganga surface: same silt-flow look as the compressed world, as one large subdivided plane.
// [wet] With the river model it is two meshes on one geometry: the river side of the embankment, lifted with
// the seasonal level (src/env/wet.js registerWater), and the city-side ponds, which stay where they are.
// Each mesh is merged runs of 10 m river-grid cells (no discard in the shader, so hidden water is still
// rejected by the depth test before it is shaded).
function cellRuns(model, keep) {
  const { NX, NZ, x0, z0 } = model, G = 10, pos = [], idx = [];
  for (let i = 0; i < NX; i++) {
    let j = 0;
    while (j < NZ) {
      if (!keep(i, j)) { j++; continue; }
      const a = j; while (j < NZ && keep(i, j)) j++;
      const xa = x0 + (i - 0.5) * G, xb = xa + G, za = z0 + (a - 0.5) * G, zb = z0 + (j - 0.5) * G, v = pos.length / 3;
      pos.push(xa, 0, za, xb, 0, za, xb, 0, zb, xa, 0, zb);
      idx.push(v, v + 2, v + 1, v, v + 3, v + 2);   // up-facing in (x north, z east)
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, k) => (k % 3 === 1 ? 1 : 0)), 3));
  g.setIndex(idx); g.computeBoundingSphere();
  return g;
}
export function buildWater(land, waterNormal, sky, model = null, classAt = null) {   // [rx-water] model: RiverModel for the depth texture; [wet] classAt: Land.classAt
  const ex = land.x1 - land.x0, ez = land.z1 - land.z0;
  const depth = model ? riverDepthTexture(model, WATER_Y) : null;
  const flow = { value: 0 };
  const geometry = model ? cellRuns(model, (i, j) => model.R[i * model.NZ + j] === 1)
    : new THREE.PlaneGeometry(ex,ez).rotateX(-Math.PI/2).translate((land.x0+land.x1)*.5,0,(land.z0+land.z1)*.5);
  const { material } = riverSurface(waterNormal,sky,0,depth,{ part: depth ? 1 : 0, flow });   // [rx-water]
  const mesh = new THREE.Mesh(geometry,material);
  mesh.receiveShadow = true;   // [rx-water] bridge, boat and parapet shadows fall on the silty water
  mesh.name = 'Ganga river';
  registerWater(mesh, WATER_Y);
  let ponds = null;
  if (model && classAt) {
    // city-side ponds: cells off the river side where the land raster has water (one cell of margin)
    const { NX, NZ, x0, z0, R } = model;
    const wetCell = (i, j) => classAt(x0 + i * 10, z0 + j * 10) === 1;
    const g = cellRuns(model, (i, j) => R[i * NZ + j] !== 1 && (wetCell(i, j) || (i > 0 && wetCell(i - 1, j)) || (i < NX - 1 && wetCell(i + 1, j)) || (j > 0 && wetCell(i, j - 1)) || (j < NZ - 1 && wetCell(i, j + 1))));
    if (g.index.count) {
      ponds = new THREE.Mesh(g, riverSurface(waterNormal,sky,0,depth,{ part: 2, flow }).material);
      ponds.receiveShadow = true; ponds.name = 'city ponds'; ponds.position.y = WATER_Y;
    }
  }
  return { mesh, ponds, flow };
}

// A ghat: stone steps from the bank down into the water at the real location, with a small shrine,
// a saffron flag and a blue name board. Returns step zones for groundAt.
export function buildGhats(ghats, land, terrain, T) {
  const zones = [];
  const stone = new THREE.Color(0xc9b99a), stoneDark = new THREE.Color(0xa89a80), shrine = new THREE.Color(0xf2e8d6), saffron = new THREE.Color(0xf08a1c);
  for (const g of ghats) {
    // nearest water within 260 m (16 directions)
    let best = null;
    for (let a = 0; a < 16; a++) {
      const dx = Math.cos(a / 16 * Math.PI * 2), dz = Math.sin(a / 16 * Math.PI * 2);
      for (let r = 0; r < 260; r += 6) if (land.classAt(g.x + dx * r, g.z + dz * r) === 1) { if (!best || r < best.r) best = { r, dx, dz }; break; }
    }
    if (!best) continue;
    // stand the top step a little back from the water edge
    const ex = g.x + best.dx * Math.max(0, best.r - 14), ez = g.z + best.dz * Math.max(0, best.r - 14);
    const fx = best.dx, fz = best.dz, ux = -fz, uz = fx, W = 34, STEPS = 9, RUN = 1.4;
    const top = terrain.at(ex, ez) + 0.25;
    const B = T.get(ex, ez, 'ghat');
    for (let s = 0; s < STEPS; s++) {
      const y = top - s * 0.42, d0 = s * RUN, d1 = d0 + RUN;
      const P = (d, w, yy) => [ex + fx * d + ux * w, yy, ez + fz * d + uz * w];
      B.quad(P(d0, -W / 2, y), P(d0, W / 2, y), P(d1, W / 2, y), P(d1, -W / 2, y), [0, 1, 0], null, s % 2 ? stone : stoneDark);
      B.quad(P(d1, -W / 2, y), P(d1, W / 2, y), P(d1, W / 2, y - 0.42), P(d1, -W / 2, y - 0.42), [fx, 0, fz], null, stoneDark);
      for (const side of [-1, 1]) B.quad(P(d0, side * W / 2, y), P(d1, side * W / 2, y), P(d1, side * W / 2, WATER_Y - 2), P(d0, side * W / 2, WATER_Y - 2), [ux * side, 0, uz * side], null, stoneDark);
    }
    // landing behind the steps
    const P0 = (d, w, yy) => [ex + fx * d + ux * w, yy, ez + fz * d + uz * w];
    B.quad(P0(-10, -W / 2, top), P0(-10, W / 2, top), P0(0, W / 2, top), P0(0, -W / 2, top), [0, 1, 0], null, stone);
    // shrine (small white box + saffron flag pole) at one end of the landing
    const sx = ex - fx * 6 + ux * (W / 2 - 3), sz = ez - fz * 6 + uz * (W / 2 - 3);
    boxAt(B, sx, top, sz, 2.6, 3.2, 2.6, shrine);
    boxAt(B, sx, top + 3.2, sz, 1.2, 1.6, 1.2, saffron);
    boxAt(B, sx + ux * 2, top, sz + uz * 2, 0.08, 7, 0.08, stoneDark);
    boxAt(B, sx + ux * 2 + fx * 0.6, top + 6.2, sz + uz * 2 + fz * 0.6, 0.05, 0.7, 1.2, saffron);
    zones.push({ ...g, ex, ez, fx, fz, ux, uz, W, top, RUN, STEPS });
  }
  return zones;
}
function boxAt(B, x, y, z, w, h, d, col) {
  const a = [x - w / 2, z - d / 2], b = [x + w / 2, z + d / 2];
  B.quad([a[0], y + h, a[1]], [b[0], y + h, a[1]], [b[0], y + h, b[1]], [a[0], y + h, b[1]], [0, 1, 0], null, col);
  B.quad([a[0], y, a[1]], [b[0], y, a[1]], [b[0], y + h, a[1]], [a[0], y + h, a[1]], [0, 0, -1], null, col);
  B.quad([a[0], y, b[1]], [b[0], y, b[1]], [b[0], y + h, b[1]], [a[0], y + h, b[1]], [0, 0, 1], null, col);
  B.quad([a[0], y, a[1]], [a[0], y, b[1]], [a[0], y + h, b[1]], [a[0], y + h, a[1]], [-1, 0, 0], null, col);
  B.quad([b[0], y, a[1]], [b[0], y, b[1]], [b[0], y + h, b[1]], [b[0], y + h, a[1]], [1, 0, 0], null, col);
}
export function ghatHeight(zones, x, z) {
  for (const g of zones) {
    const dx = x - g.ex, dz = z - g.ez, d = dx * g.fx + dz * g.fz, w = dx * g.ux + dz * g.uz;
    if (Math.abs(w) > g.W / 2 || d < -10 || d > g.RUN * g.STEPS) continue;
    if (d < 0) return g.top;
    return g.top - Math.floor(d / g.RUN) * 0.42;
  }
  return null;
}
