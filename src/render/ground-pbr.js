// [rx-ground] Photo-real ground: eight CC0 Poly Haven PBR sets (albedo + height, normal + roughness) in two
// texture arrays, blended per pixel by height (the two strongest layers only), with world-space
// anti-tiling, macro noise and a second projection on steep faces. Every ground surface (city mud,
// embankment slopes, floodplain, sand, fields, the compact world's city ground) uses this one shader
// with its own weight source, so the look stays consistent and the cost is one set of samplers.
import * as THREE from 'three';

const ROOT = new URL('../../', import.meta.url).href;
// layer: [file, tile size in metres (real-world size of the scan), target mean colour (sRGB)]
// Every scan is graded to its target mean (detail kept, palette chosen here), so the eight layers sit in
// one close-knit dry-season Bihar palette: pale dusty alluvium, grey-beige Ganga sand, dull olive grass.
export const LAYERS = [
  ['dirt', 2.0, [120, 105, 85]],                           // 0 dry dusty soil
  ['mud_cracked_dry_riverbed_002', 2.2, [134, 123, 105]],   // 1 cracked dry silt (pale crust)
  ['brown_mud_02', 1.5, [84, 74, 60]],                     // 2 damp mud
  ['dense_sand', 1.8, [166, 154, 131]],                     // 3 river sand
  ['damp_beach_sand', 2.0, [112, 103, 88]],                 // 4 wet sand at the waterline
  ['sparse_grass', 2.0, [80, 90, 44]],                    // 5 patchy grass (dusty olive)
  ['farm_soil', 2.0, [100, 90, 76]],                       // 6 tilled field soil (moist alluvium)
  ['withered_grass', 2.0, [128, 118, 84]],                 // 7 dry straw grass
];
export const L = { DIRT: 0, CRACK: 1, DAMP: 2, SAND: 3, WET: 4, GRASS: 5, FIELD: 6, STRAW: 7 };
const RES = 1024;

let shared = null;
// Two DataArrayTextures, filled asynchronously (materials can be built before the pixels arrive).
export function groundSet() {
  if (shared) return shared;
  const n = LAYERS.length;
  const mk = (srgb) => {
    const t = new THREE.DataArrayTexture(new Uint8Array(RES * RES * 4 * n).fill(128), RES, RES, n);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  const alb = mk(true), nrm = mk(false);
  const decode = async (url) => {
    const blob = await (await fetch(url)).blob();
    const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const cv = new OffscreenCanvas(RES, RES), cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(bmp, 0, 0, RES, RES); bmp.close?.();
    return cx.getImageData(0, 0, RES, RES).data;
  };
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const LUT = new Float32Array(256).map((_, i) => lin(i));
  const tint = [], mean = [];
  LAYERS.forEach(([, , t]) => { const m = new THREE.Vector3(lin(t[0]), lin(t[1]), lin(t[2])); mean.push(m); tint.push(m.clone().divideScalar(LUT[128])); });
  const ready = Promise.all(LAYERS.map(async ([f], k) => {
    const base = ROOT + 'assets/tex/ground/' + f;
    const [c, nr, h] = await Promise.all([decode(base + '_c.jpg'), decode(base + '_n.jpg'), decode(base + '_h.jpg')]);
    const A = alb.image.data, N = nrm.image.data, o = k * RES * RES * 4;
    for (let i = 0; i < RES * RES * 4; i += 4) {
      A[o + i] = c[i]; A[o + i + 1] = c[i + 1]; A[o + i + 2] = c[i + 2]; A[o + i + 3] = h[i];
      N[o + i] = nr[i]; N[o + i + 1] = nr[i + 1]; N[o + i + 2] = nr[i + 2]; N[o + i + 3] = 255;
    }
    // grade: scale the scan so its mean (in linear light) lands on the layer's target colour
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < RES * RES * 4; i += 28) { r += LUT[c[i]]; g += LUT[c[i + 1]]; b += LUT[c[i + 2]]; n++; }
    tint[k].set(mean[k].x / (r / n), mean[k].y / (g / n), mean[k].z / (b / n));
  })).then(() => { alb.needsUpdate = true; nrm.needsUpdate = true; }).catch((e) => console.warn('[ground] textures', e));
  const tile = new Float32Array(8);
  LAYERS.forEach(([, s], k) => { tile[k] = 1 / s; });
  shared = { alb, nrm, ready, tile, tint, mean, near: { tex: null, size: { value: 128 }, on: { value: 0 } } };
  return shared;
}

// Shared GLSL: noise (sine-free, so the JS port in noise2 matches), the splat and its helpers.
export const NOISE_GLSL = `
  float gHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(gHash(i), gHash(i + vec2(1, 0)), f.x), mix(gHash(i + vec2(0, 1)), gHash(i + vec2(1, 1)), f.x), f.y); }
  float gFbm(vec2 p) { return gNoise(p) * .5 + gNoise(p * 2.03 + 7.1) * .3 + gNoise(p * 4.1 + 3.7) * .2; }`;
// JS twin of gHash / gNoise / gFbm (used to place grass where the shader paints grass)
const fr = (x) => x - Math.floor(x);
function hash2(x, y) {
  let a = fr(x * 0.1031), b = fr(y * 0.1031), c = fr(x * 0.1031);
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33); a += d; b += d; c += d;
  return fr((a + b) * c);
}
export function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y); let fx = x - ix, fy = y - iy;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export const fbm2 = (x, y) => noise2(x, y) * 0.5 + noise2(x * 2.03 + 7.1, y * 2.03 + 7.1) * 0.3 + noise2(x * 4.1 + 3.7, y * 4.1 + 3.7) * 0.2;

const SPLAT_GLSL = `
  uniform highp sampler2DArray gAlb, gNrm;
  uniform float gTile[8];
  uniform vec3 gTint[8], gMean[8];
  uniform sampler2D gNear; uniform float gNearSize, gNearOn;
  vec3 gsN; float gsR; float gsWet; float gsPath; float gsFar; float fRow; vec3 fTint; vec3 gsTn; float gsCrop;
  ${NOISE_GLSL}
  float gRh(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
  const vec3 gLum = vec3(.3, .59, .11);
  // anti-tiling: a second rotated, offset lookup blended in by noise
  void gTex(vec2 uv, float layer, float m, out vec4 a, out vec4 n) {
    vec2 uv2 = mat2(.8, -.6, .6, .8) * uv * .63 + vec2(.37, .71);
    a = mix(texture(gAlb, vec3(uv, layer)), texture(gAlb, vec3(uv2, layer)), m);
    n = mix(texture(gNrm, vec3(uv, layer)), texture(gNrm, vec3(uv2, layer)), m);
  }
  // living colour of the grass layers: dull olive where it is greener, bleached straw where it dried out
  vec3 gRecolor(int k, vec3 c, vec2 p) {
    if (k == 5) {
      float dry = gNoise(p * .017 + 31.) * .65 + gNoise(p * .13 + 3.) * .35;
      c = mix(c * vec3(.96, 1.04, .9), vec3(dot(c, gLum)) * vec3(1.32, 1.12, .66), smoothstep(.35, .9, dry) * .55 * (1. - gsCrop));
    }
    return c;
  }
  // one layer at a world point: top projection, plus a side projection on steep faces
  void gLayer(vec3 wp, vec3 wn, int k, out vec4 a, out vec3 nW, out float r) {
    float s = gTile[k], m = smoothstep(.3, .7, gNoise(wp.xz * .045 + float(k) * 7.3));
    vec4 ta, tn; gTex(wp.xz * s, float(k), m, ta, tn);
    vec2 t2 = tn.xy * 2. - 1.;
    nW = vec3(t2.x, 0., -t2.y);
    a = ta; r = tn.z;
    float side = 1. - smoothstep(.62, .86, wn.y);
    if (side > .01) {
      bool xf = abs(wn.x) > abs(wn.z);
      vec2 su = (xf ? wp.zy : wp.xy) * s;
      vec4 sa, sn; gTex(su, float(k), m, sa, sn);
      vec2 s2 = sn.xy * 2. - 1.;
      vec3 sw = xf ? vec3(0., -s2.y, s2.x) : vec3(s2.x, -s2.y, 0.);
      a = mix(a, sa, side); r = mix(r, sn.z, side); nW = mix(nW, sw, side);
    }
    a.rgb = gRecolor(k, a.rgb * gTint[k], wp.xz);
  }
  // Trampled earth: a network of footpaths / cart tracks (1-2 m wide, wandering), density 0..1.
  float gPaths(vec2 p, float density) {
    vec2 q = p + (vec2(gNoise(p * .021), gNoise(p * .021 + 5.3)) - .5) * 26.;
    float fw = max(length(fwidth(p)), .05);
    float a = abs(gFbm(q * .0052 + 3.) - .5), b = abs(gFbm(q * .0093 + 17.) - .5);
    float wa = .0045 + fw * .002, wb = .0032 + fw * .002;
    float pa = 1. - smoothstep(wa * .4, wa, a);
    float pb = (1. - smoothstep(wb * .4, wb, b)) * smoothstep(.45, .6, gNoise(p * .0031 + 9.));
    float br = smoothstep(.3, .6, gNoise(p * .03 + 2.)) * (.6 + .4 * gNoise(p * .2));   // paths come and go, as real ones do
    return clamp(max(pa, pb * .8) * br * density, 0., 1.);
  }
  // a path is packed dust: dirt dominates, no grass, no cracks
  void gApplyPath(float pm, inout vec4 w0, inout vec4 w1) {
    gsPath = max(gsPath, pm);
    w0.yzw *= 1. - pm; w1 *= 1. - pm * .9; w0.x = mix(w0.x, 2., pm);
  }
  // Small hand-tilled plots (bigha strips): crop rows on the grass layer, tilled soil with furrows, stubble,
  // low earthen bunds between plots. dir: the strips' long axis. amt: 0..1 field cover.
  void gFields(vec2 p, vec2 dir, float amt, inout vec4 w0, inout vec4 w1) {
    if (amt < .01) return;
    vec2 per = vec2(-dir.y, dir.x);
    vec2 o = floor(p / 400.) * 400.;
    float a = dot(p - o, dir), b = dot(p - o, per);
    b += (gFbm(p * .034 + 9.) - .5) * 9.; a += (gFbm(p * .027 + 71.) - .5) * 14.;
    float W = 15. + 6. * gRh(floor(dot(o, vec2(.013, .007)))), k = floor(b / W), lb = fract(b / W), wide = W, pair = floor(k * .5);
    if (gRh(pair * 3.7 + o.x) < .4) { lb = (lb + k - pair * 2.) * .5; k = pair * 2.; wide = W * 2.; }
    float LL = 70. + 70. * gRh(k * 1.3 + o.y), a2 = a + gRh(k) * 140., kk = floor(a2 / LL), la = fract(a2 / LL);
    float h = gRh(k * 7.13 + kk * 1.91 + o.x * .01);
    float px = max(fwidth(b), 1e-3);
    float edge = min(min(lb, 1. - lb) * wide, min(la, 1. - la) * LL);
    // each 400 m block lays out its own plots: a 2 m bund runs along the block border, so where the layouts
    // meet it reads as a field boundary instead of plots sheared off along a straight line
    vec2 bo = min(p - o, o + 400. - p);
    edge = min(edge, min(bo.x, bo.y) - 1.);
    // the cultivated area ends on whole plots (ragged), not as a smear
    float hr = gRh(h * 5.1 + 2.), keepP = smoothstep(hr * .9 + .05, hr * .9 + .15, amt);
    float inF = keepP * smoothstep(.25, .25 + max(.5, px * 1.5), edge);
    float bund = keepP * (1. - smoothstep(.0, .55 + px, edge)) * (1. - smoothstep(.6, 2., px));
    // crops: young wheat, dense wheat, gram / lentil, a few mustard plots; then tilled, then stubble
    float crop = h < .62 ? 1. : 0., stub = h > .86 ? 1. : 0.;
    float fine = 1. - smoothstep(.025, .09, px);
    float rowP = mix(.22, .6, 1. - crop);                  // crop rows 22 cm, ploughed furrows 60 cm
    float furrow = .5 + .5 * sin(b * 6.2832 / rowP);
    float cover = crop * (.45 + .45 * gRh(h * 17.3)) * (.75 + .25 * gNoise(p * .4));   // how much soil the crop hides
    w0 *= 1. - inF; w1 *= 1. - inF;
    w1.z += inF * (1. - stub) * (1. - crop * cover * mix(1., furrow, fine));
    w1.y += inF * crop * cover * mix(1., .4 + .9 * furrow, fine);
    w1.w += inF * stub * (.6 + .5 * furrow * fine);
    w0.x += bund * .9; w1.w += bund * .5;
    vec3 cropTint = h < .22 ? vec3(.84, 1.02, .8) : h < .42 ? vec3(.78, .96, .78) : h < .58 ? vec3(.86, .94, .86) : vec3(1.22, 1.12, .55);
    vec3 t = mix(vec3(1.), cropTint, crop) * (.92 + .16 * gRh(h * 31.7 + k));
    fTint = mix(fTint, t, inF); gsCrop = max(gsCrop, inF * crop);
    fRow = max(fRow, inF * (1. - crop) * (1. - stub) * furrow * fine);
    gsTn += vec3(per.x, 0., per.y) * cos(b * 6.2832 / rowP) * .35 * inF * fine * (1. - crop * .5);
  }
  // w0: layers 0-3, w1: layers 4-7 (any scale). Near: height-blend of the two strongest layers. Far: the
  // weighted mean colour of all eight with the dominant scan's grain, so patches fade into each other
  // smoothly instead of ending on a hard edge.
  vec3 groundSplat(vec3 wp, vec3 wn, vec4 w0, vec4 w1, float bump) {
    float w[8] = float[8](w0.x, w0.y, w0.z, w0.w, w1.x, w1.y, w1.z, w1.w);
    int i1 = 0, i2 = 1; float b1 = -1., b2 = -1., sum = 0.; vec3 mean = vec3(0.);
    for (int k = 0; k < 8; k++) {
      float v = max(w[k], 0.); sum += v; mean += v * gMean[k];
      if (v > b1) { b2 = b1; i2 = i1; b1 = v; i1 = k; } else if (v > b2) { b2 = v; i2 = k; }
    }
    mean /= max(sum, 1e-4);
    float gW = max(w[5], 0.) / max(sum, 1e-4);
    mean += gW * (gRecolor(5, gMean[5], wp.xz) - gMean[5]);
    vec2 dx = dFdx(wp.xz), dy = dFdy(wp.xz);
    float px = min(length(dx), length(dy));
    float farK = smoothstep(.025, .3, px); gsFar = farK;
    vec3 alb, tn;
    if (farK < .999) {
      vec4 a1, a2; vec3 n1, n2; float r1, r2;
      gLayer(wp, wn, i1, a1, n1, r1);
      float t = 0.;
      if (b2 > .02) {
        gLayer(wp, wn, i2, a2, n2, r2);
        float s = b1 + b2, h1 = a1.a + b1 / s * 1.5, h2 = a2.a + b2 / s * 1.5, ma = max(h1, h2) - mix(.3, .7, smoothstep(.01, .1, px));
        float q1 = max(h1 - ma, 0.), q2 = max(h2 - ma, 0.);
        t = mix(q2 / max(q1 + q2, 1e-4), b2 / s, smoothstep(.02, .25, px));
      } else { a2 = a1; n2 = n1; r2 = r1; }
      alb = mix(a1.rgb, a2.rgb, t);
      vec3 m12 = mix(gMean[i1], gMean[i2], t);
      float grain = dot(alb, gLum) / max(dot(m12, gLum), 1e-3);
      alb = mix(alb, mean * mix(1., clamp(grain, .6, 1.5), .35), farK);
      tn = (mix(n1, n2, t) + gsTn) * bump * (1. - .6 * farK);
      gsR = mix(r1, r2, t);
    } else {
      alb = mean;
      tn = gsTn * bump * .4;
      gsR = .9;
    }
    // trampled paths: packed, paler, smoother
    alb = mix(alb, alb * vec3(1.14, 1.11, 1.06), gsPath * .8);
    tn *= 1. - gsPath * .5;
    gsN = normalize(wn + tn);
    // macro variation, several octaves from region to metre so nothing repeats at any distance
    float M0 = gFbm(wp.xz * .0031 + 71.), M1 = gFbm(wp.xz * .011), M2 = gFbm(wp.xz * .047 + 13.);
    alb *= .82 + .36 * M1;
    alb *= mix(vec3(1.04, 1., .94), vec3(.95, .98, 1.04), M2 * .7 + M0 * .3);
    alb *= .9 + .2 * M0;
    if (px > .02) {
      float M3 = gNoise(wp.xz * .37 + 2.) * .6 + gNoise(wp.xz * 1.3 + 8.) * .4;
      alb *= 1. + (M3 - .5) * .32 * smoothstep(.02, .25, px);
    }
    // wet sand / mud right at the waterline (darker, glossier)
    alb *= 1. - .38 * gsWet; gsR = mix(gsR, .35, gsWet * .8);
    return alb;
  }
  // near-field (128 m around the camera, from ground-detail.js): .b debris / litter density, .a how urban
  vec4 gNearAt(vec3 wp) {
    if (gNearOn < .5) return vec4(0.);
    float f = 1. - smoothstep(42., 60., max(abs(wp.x - cameraPosition.x), abs(wp.z - cameraPosition.z)));
    return f > 0. ? texture(gNear, vec2(wp.z, wp.x) / gNearSize) * f : vec4(0.);
  }
  float gNearGrass(vec3 wp) { return 0.; }`;

// Patch a MeshStandardMaterial into a splat-ground material. `weights` is GLSL that sets vec4 w0, w1
// (and may set gsWet) from vGW (world position), vGN (world normal) and whatever `vdecl` / `fdecl` declare.
export function splatMaterial(mat, { weights, vdecl = '', fdecl = '', vertex = '', key, bump = 1, post = '', uniforms = {} }) {
  const S = groundSet();
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.gAlb = { value: S.alb }; sh.uniforms.gNrm = { value: S.nrm };
    sh.uniforms.gTile = { value: S.tile }; sh.uniforms.gTint = { value: S.tint }; sh.uniforms.gMean = { value: S.mean };
    sh.uniforms.gNear = { get value() { return S.near.tex; } };
    sh.uniforms.gNearSize = S.near.size; sh.uniforms.gNearOn = S.near.on;
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW; varying vec3 vGN;\n' + vdecl)
      .replace('#include <fog_vertex>', `#include <fog_vertex>
        vGW = (modelMatrix * vec4(transformed, 1.0)).xyz; vGN = normalize(mat3(modelMatrix) * objectNormal);
        ${vertex}`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGW; varying vec3 vGN;\n' + SPLAT_GLSL + fdecl)
      .replace('#include <map_fragment>', `
        vec4 w0 = vec4(1, 0, 0, 0), w1 = vec4(0); gsWet = 0.; gsPath = 0.; fRow = 0.; fTint = vec3(1.); gsTn = vec3(0.); gsCrop = 0.;
        {
${weights}
        }
        vec3 gAlbedo = groundSplat(vGW, normalize(vGN), w0, w1, ${bump.toFixed(2)});
        diffuseColor.rgb *= gAlbedo * fTint * (1. - fRow * .2);
        ${post}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(gsR, .3, 1.);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(gsN, 0.0)).xyz);');
  };
  const k0 = mat.customProgramCacheKey?.() || '';
  mat.customProgramCacheKey = () => k0 + '|splat:' + key;
  return mat;
}

// Bare-ground weights from noise alone (embankment slopes, open city mud): dusty soil with cracked
// silt pans and damp hollows, and dry grass that thins out into scattered tufts (never a lawn). All
// masks are domain-warped and wide, so patches fade out rather than end on an edge. `grass` scales the
// grass share, `paths` the trampled footpaths.
export function soilWeights({ grass = 1, damp = 1, crack = 1, paths = 0 } = {}) {
  return `
    vec2 p = vGW.xz;
    vec2 q = p + (vec2(gFbm(p * .013 + 3.), gFbm(p * .013 + 9.)) - .5) * 40.;
    float n1 = gFbm(q * .045), n2 = gFbm(q * .11 + 19.), n3 = gFbm(q * .05 + 41.), n4 = gFbm(p * .21 + 5.), n5 = gFbm(p * .7 + 2.);
    w0.x = .6 + .3 * n4;                                          // dry soil
    w0.y = smoothstep(.5, .8, n1) * 1.1 * ${crack.toFixed(2)};     // cracked silt pans
    w0.z = smoothstep(.55, .85, n2) * .9 * ${damp.toFixed(2)};      // damp hollows
    float gd = smoothstep(.28, .82, n3) * ${grass.toFixed(2)};      // grass density: a wide gradient
    float tuft = smoothstep(.3, .7, n5 + gd * .5 - .2);            // ... broken into tufts and bare gaps
    w1.y = gd * tuft * (.45 + .6 * n4);                            // patchy grass
    w1.w = gd * (.35 + .65 * (1. - n4)) * .75;                     // straw
    ${paths > 0 ? `gApplyPath(gPaths(p, ${paths.toFixed(2)}), w0, w1);` : ''}`;
}
// JS twin of soilWeights' grass density (grass blade density on these surfaces)
export function soilGrass(x, z, grass = 1) {
  const qx = x + (fbm2(x * 0.013 + 3, z * 0.013 + 3) - 0.5) * 40, qz = z + (fbm2(x * 0.013 + 9, z * 0.013 + 9) - 0.5) * 40;
  const n3 = fbm2(qx * 0.05 + 41, qz * 0.05 + 41);
  const t = Math.max(0, Math.min(1, (n3 - 0.28) / 0.54));
  return t * t * (3 - 2 * t) * grass * 0.55 * 0.75;   // soilMaterial halves the asked share
}

// Plain ground material from noise weights (slopes, compact-world mud).
// (grass is the share asked for by the callers' older lawn-like scale: halved here, these are mud banks)
export function soilMaterial({ grass = 1, damp = 1, crack = 1, paths = 0, color = 0xffffff, key = 'soil', polygonOffset = false } = {}) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 1 });
  if (polygonOffset) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
  return splatMaterial(m, { weights: soilWeights({ grass: grass * 0.55, damp, crack, paths }), key: key + grass + damp + crack + paths });
}

// Stone pitching / riprap: hand-set irregular stones in mortar (Poly Haven coral_stone_wall, 2 m tile)
// projected in world space on the slope plane, with silt and algae towards the water.
let stoneTex = null;
export function stoneTextures() {
  if (stoneTex) return stoneTex;
  const tl = new THREE.TextureLoader();
  const T = (f, srgb) => { const t = tl.load(ROOT + 'assets/tex/ground/' + f); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  stoneTex = { c: T('coral_stone_wall_c.jpg', true), n: T('coral_stone_wall_n.jpg', false) };
  return stoneTex;
}
export function pitchingMaterial({ waterY = -10.2, tile = 2.2, level = null } = {}) {
  const t = stoneTextures();
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.sC = { value: t.c }; sh.uniforms.sN = { value: t.n };
    sh.uniforms.sLvl = level || { value: 0 };   // river level offset (src/env/wet.js WU.uWetLvl): silt and algae follow it
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSW; varying vec3 vSN;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvSW = (modelMatrix * vec4(transformed, 1.0)).xyz; vSN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vSW; varying vec3 vSN; uniform sampler2D sC, sN; uniform float sLvl; vec3 sNW; float sR;
        ${NOISE_GLSL}`)
      .replace('#include <map_fragment>', `
        // slope-plane coordinates: along the bank (horizontal) and down the slope (true length)
        vec3 nn = normalize(vSN), hz = normalize(vec3(nn.x, 0., nn.z) + 1e-5);
        vec3 al = normalize(cross(vec3(0, 1, 0), hz)), dn = normalize(cross(nn, al));
        vec2 uv = vec2(dot(vSW, al), dot(vSW, dn)) / ${tile.toFixed(2)};
        float m = smoothstep(.35, .65, gNoise(vSW.xz * .06));
        vec2 uv2 = uv * vec2(-1., 1.) + vec2(.43, .19);
        vec4 c = mix(texture2D(sC, uv), texture2D(sC, uv2), m);
        vec4 nr = mix(texture2D(sN, uv), texture2D(sN, uv2 ), m);
        vec2 t2 = nr.xy * 2. - 1.; if (m > .5) t2.x = -t2.x;
        sNW = normalize(nn + al * t2.x * 1.2 - dn * t2.y * 1.2);
        sR = nr.z;
        vec3 col = c.rgb * vec3(1.02, .98, .92);
        // stone-to-stone colour variation, river silt caked low on the bank, algae at the waterline
        col *= .86 + .28 * gFbm(vSW.xz * .9);
        col *= mix(vec3(1.), vec3(1.05, .98, .88), gFbm(vSW.xz * .05 + 3.));
        float sY = vSW.y - sLvl;
        float silt = smoothstep(${(waterY + 4.5).toFixed(2)}, ${(waterY + 0.8).toFixed(2)}, sY) * (.55 + .45 * gFbm(vSW.xz * .3));
        col = mix(col, col * .5 + vec3(.2, .17, .13), silt * .55);
        float alg = smoothstep(${(waterY + 1.2).toFixed(2)} + .4 * gNoise(vSW.xz * .7), ${(waterY + 0.1).toFixed(2)}, sY);
        col = mix(col, col * vec3(.55, .6, .45), alg * .6);
        float dust = smoothstep(.55, .8, gFbm(vSW.xz * .18 + 9.)) * (1. - silt);
        col = mix(col, vec3(.62, .56, .47), dust * .3);
        diffuseColor.rgb *= col;`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(sR + .15, .66, 1.);')   // [polish3] dry stone: no wet-look glitter in low sun
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = normalize((viewMatrix * vec4(sNW, 0.0)).xyz);');
  };
  m.customProgramCacheKey = () => 'stonePitching2' + waterY + tile;
  return m;
}
