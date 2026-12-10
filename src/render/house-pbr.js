// Photo-real surfaces for the Patna houses: real CC0 PBR scans (Poly Haven, see CREDITS.md) packed into two
// texture arrays and applied in world space, so one set covers every house and every paint colour.
//   layer 0 painted plaster (tinted per house), 1 grey cement render (shows where paint wore off),
//   2 red brick (unplastered houses and spalled patches), 3 board-formed RCC concrete, 4 ribbed metal shutter.
// albedo array: rgb = albedo (sRGB), a = roughness;  normal array: rgb = GL normal, a = ambient occlusion.
// facadePatch() adds the surface blend and the weathering (monsoon algae streaks under every slab line and
// sill, rising damp with a salt line at the foot, faded chalky paint, spalled plaster showing brick) to the
// near walls ('wall', class weights from the facade atlas), the plain detail mesh ('detail') and the far
// LOD blocks ('far'). No extra meshes or draw calls: it is all in the fragment shader.
import * as THREE from 'three';

const ROOT = new URL('../../', import.meta.url).href;
export const LAYERS = ['painted_plaster_wall', 'grey_plaster_02', 'red_bricks_04', 'concrete_wall_008', 'painted_metal_shutter'];
const TILE_M = [2.0, 1.0, 2.5, 2.71, 1.6];   // real size of each scan (metres per repeat)
export const FACADE = { albedo: null, normal: null, means: [], scale: TILE_M.map((m) => 1 / m) };

const img = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('texture ' + src)); i.src = src; });

// Called from assets.js loadAll (awaited with the other textures).
export async function loadFacadePBR(quality = {}) {
  const S = quality.low ? 512 : 1024, L = LAYERS.length;
  const files = await Promise.all(LAYERS.flatMap((n) => ['diff', 'nor_gl', 'arm'].map((k) => img(`${ROOT}assets/tex/houses/${n}_${k}_1k.jpg`))));
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const read = (im) => { g.clearRect(0, 0, S, S); g.drawImage(im, 0, 0, S, S); return g.getImageData(0, 0, S, S).data; };
  const A = new Uint8Array(S * S * 4 * L), N = new Uint8Array(S * S * 4 * L);
  const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
  const LUT = new Float32Array(256).map((_, i) => lin(i));
  FACADE.means = [];
  for (let l = 0; l < L; l++) {
    const d = read(files[l * 3]), n = read(files[l * 3 + 1]), a = read(files[l * 3 + 2]);
    const o = l * S * S * 4;
    let r = 0, gg = 0, b = 0;
    for (let i = 0; i < S * S * 4; i += 4) {
      A[o + i] = d[i]; A[o + i + 1] = d[i + 1]; A[o + i + 2] = d[i + 2]; A[o + i + 3] = a[i + 1];   // arm.g = roughness
      N[o + i] = n[i]; N[o + i + 1] = n[i + 1]; N[o + i + 2] = n[i + 2]; N[o + i + 3] = a[i];       // arm.r = AO
      r += LUT[d[i]]; gg += LUT[d[i + 1]]; b += LUT[d[i + 2]];
    }
    const k = S * S; FACADE.means.push(new THREE.Vector3(r / k, gg / k, b / k));
  }
  const mk = (data, srgb) => {
    const t = new THREE.DataArrayTexture(data, S, S, L);
    t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = quality.low ? 2 : 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
  };
  FACADE.albedo = mk(A, true); FACADE.normal = mk(N, false);
  return FACADE;
}

const NOISE = `
  // (no sin of a large number: that loses its low bits a few kilometres from the origin and the noise turns blocky)
  float fHash(vec2 p) { p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
  float fNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(fHash(i), fHash(i + vec2(1, 0)), f.x), mix(fHash(i + vec2(0, 1)), fHash(i + vec2(1, 1)), f.x), f.y); }`;

// Surface blend + weathering. mode: 'wall' (facade atlas: map rgb = colour, map a = drip mask, uSurf = class
// weights r plaster / g brick / b concrete / a shutter, rest = keep the atlas colour), 'detail' (vertex colour
// is the paint, all plaster) or 'far' (far LOD: facade map x vertex colour, no normal maps).
// opts: { ground, storey, plinth, surf (texture, wall mode), low }
export function facadePatch(mat, mode, { ground = 0, storey = 3.1, plinth = 0.45, surf = null, roof = null, low = false } = {}) {
  const prev = mat.onBeforeCompile;
  const U = {
    uFA: { value: FACADE.albedo }, uFN: { value: FACADE.normal },
    uFMean: { value: FACADE.means.length ? FACADE.means : LAYERS.map(() => new THREE.Vector3(0.5, 0.5, 0.5)) },
    uFS: { value: FACADE.scale }, uFGround: { value: ground }, uSurf: { value: surf },
    uRoofMap: { value: roof },
  };
  mat.userData.facade = U;
  const wall = mode === 'wall', far = mode === 'far', nmap = !far && !low;
  const F = (v) => v.toFixed(4);
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, U);
    if (!sh.vertexShader.includes('varying vec3 vPW;')) {
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPW; varying vec3 vWN;')
        .replace('#include <fog_vertex>', `#include <fog_vertex>
          vec4 facadePoint = vec4(transformed, 1.);
          vec3 facadeNormal = objectNormal;
          #ifdef USE_INSTANCING
            facadePoint = instanceMatrix * facadePoint;
            facadeNormal = mat3(instanceMatrix) * facadeNormal;
          #endif
          vPW = (modelMatrix * facadePoint).xyz;
          vWN = normalize(mat3(modelMatrix) * facadeNormal);`);
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPW; varying vec3 vWN;');
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform highp sampler2DArray uFA, uFN; uniform vec3 uFMean[5]; uniform float uFS[5]; uniform float uFGround;
        uniform sampler2D uRoofMap;
        ${wall ? 'uniform sampler2D uSurf;' : ''}
        ${NOISE}
        vec4 fSA(int l, vec2 uv, vec2 dx, vec2 dy) { float s = uFS[l]; return textureGrad(uFA, vec3(uv * s, float(l)), dx * s, dy * s); }
        vec4 fSN(int l, vec2 uv, vec2 dx, vec2 dy) { float s = uFS[l]; return textureGrad(uFN, vec3(uv * s, float(l)), dx * s, dy * s); }`)
      .replace('#include <map_fragment>', `
        // ---- facade: world-space frame of this wall (tangent along the wall, up, outward normal)
        vec3 fNw = normalize(vWN);
        float fHz = step(.6, abs(fNw.y));
        vec3 fHN = normalize(vec3(fNw.x, 0., fNw.z) + vec3(1e-4, 0., 0.));
        vec3 fT = fHz > .5 ? vec3(1., 0., 0.) : vec3(fHN.z, 0., -fHN.x);
        vec3 fB = fHz > .5 ? vec3(0., 0., -sign(fNw.y)) : vec3(0., 1., 0.);
        vec3 fNF = fHz > .5 ? vec3(0., sign(fNw.y), 0.) : fHN;
        vec2 fW = vec2(dot(vPW, fT), dot(vPW, fB));          // metres: along, up
        vec2 fUV = vec2(fW.x, -fW.y);                         // texture space (images are not flipped)
        vec2 fDX = dFdx(fUV), fDY = dFdy(fUV);
        float fMpp = length(fDX) + length(fDY);
        float fFine = 1. - smoothstep(.008, .03, fMpp);
        float fHy = vPW.y - uFGround;
        float fArea = fNoise(vPW.xz * .017 + 7.3);           // how grimy this bit of town is
        vec3 fTN = vec3(0., 0., 1.); float fRg = roughness, fAO = 1.;
        #ifdef USE_COLOR
          vec3 fPaint = vColor.rgb;
        #else
          vec3 fPaint = vec3(1.);
        #endif
        ${wall ? `vec4 fAtl = texture2D(map, vMapUv); vec4 fSw = texture2D(uSurf, vMapUv);` : far ? `vec4 fAtl = texture2D(map, vMapUv); vec4 fSw = vec4(1., 0., 0., 0.);` : `vec4 fAtl = vec4(1., 1., 1., 0.); vec4 fSw = vec4(1., 0., 0., 0.);`}
        // ---- plaster loss: faded chalky paint, grey cement render, spalled patches showing brick
        float fBn = ${far ? '0.5' : 'fMpp < .07 ? fNoise(fW * vec2(.8, 1.1) + fNF.xz * 23.) * .7 + fNoise(fW * 3.7 + 5.) * .3 : 0.5'};
        float fLow = 1. - smoothstep(.6, 4.5, fHy);
        float fOld = smoothstep(.32, .7, fNoise(vPW.xz * .045 + 1.7));   // only some houses are in bad repair
        float fTh = 1.02 - (.12 + .1 * fLow) * fOld - .04 * fLow;
        float fSp = ${far ? '0.' : 'fMpp < .07 ? smoothstep(fTh, fTh + .012, fBn) * (1. - fHz) : 0.'};
        float fRim = ${far ? '0.' : 'fMpp < .07 ? smoothstep(fTh - .035, fTh, fBn) * (1. - fSp) * (1. - fHz) : 0.'};
        float fFn = fNoise(fW * vec2(.3, .45) + fNF.xz * 9.) * .7 + (fMpp < .06 ? fNoise(fW * 1.9) : .5) * .3;
        float fFade = smoothstep(.48, .74, fFn) * (.5 + .5 * fArea);
        float wP = fSw.r * (1. - fSp), wB = fSw.g + fSw.r * fSp, wC = fSw.b, wS = fSw.a;
        float wR = clamp(1. - fSw.r - fSw.g - fSw.b - fSw.a, 0., 1.);
        vec3 fCol = vec3(0.); vec3 fTn = vec3(0.); float fR = 0., fA = 0.;
        if (wP > .001) {
          vec3 pc;
          if (fMpp < .07 ${far ? '|| length(vViewPosition) < 420.' : ''}) {
            vec4 a = fSA(0, fUV, fDX, fDY), a2 = fSA(0, fUV * .29 + vec2(.37, .61), fDX * .29, fDY * .29);
            vec3 det = mix(a.rgb, a2.rgb, .45) / uFMean[0];
            pc = fPaint * mix(vec3(1.), det, ${far ? '.92' : '.8'});
            fR += mix(a.a, .92, .55) * wP;
          } else {
            pc = fPaint;
            fR += .88 * wP;
          }
          pc = mix(pc, mix(vec3(dot(pc, vec3(.3, .59, .11))), vec3(.80, .78, .74), .3) * 1.05, fFade * .6);
          ${far ? '' : `if (fMpp < .08) {
          vec4 g = fSA(1, fUV, fDX, fDY);
          vec3 cem = g.rgb / uFMean[1] * vec3(.42, .40, .36);
          pc *= mix(vec3(1.), g.rgb / uFMean[1], .22);   // trowel marks and patchy render under the paint
          float bare = max(fRim, smoothstep(.70, .86, fFn) * fArea * .8);
          pc = mix(pc, cem, bare) * (1. - .45 * smoothstep(fTh - .012, fTh, fBn) * (1. - fSp)); }`}
          pc *= fAtl.rgb;
          // dust film: Patna plaster is never clean, the pastel sits under a warm grey haze
          pc = mix(pc, vec3(dot(pc, vec3(.3, .59, .11))) * vec3(1.02, .97, .88), .18 + .14 * fArea) * (.84 - .08 * fArea);
          fCol += pc * wP;
          ${nmap ? `if (fMpp < .055) { vec4 n = fSN(0, fUV, fDX, fDY); fTn += (n.xyz * 2. - 1.) * wP; fA += mix(1., n.a, .6) * wP; } else { fTn.z += wP; fA += .94 * wP; }` : 'fA += wP;'}
        }
        ${far ? '' : `
        if (wB > .001) {
          vec4 a = fSA(2, fUV, fDX, fDY);
          fCol += a.rgb * mix(1.05, .82, fArea) * wB; fR += mix(a.a, .95, .4) * wB;
          ${nmap ? `if (fMpp < .055) { vec4 n = fSN(2, fUV, fDX, fDY); fTn += (n.xyz * 2. - 1.) * vec3(1.6, 1.6, 1.) * wB; fA += mix(1., n.a, .8) * wB; } else { fTn.z += wB; fA += .9 * wB; }` : 'fA += wB;'}
        }
        if (wC > .001) {
          vec4 a = fSA(3, fUV, fDX, fDY);
          vec3 cc = mix(vec3(dot(a.rgb, vec3(.33))), a.rgb, .5) / dot(uFMean[3], vec3(.33));
          fCol += cc * fAtl.rgb * fPaint * wC; fR += mix(a.a, .92, .4) * wC;
          ${nmap ? `if (fMpp < .055) { vec4 n = fSN(3, fUV, fDX, fDY); fTn += (n.xyz * 2. - 1.) * wC; fA += mix(1., n.a, .7) * wC; } else { fTn.z += wC; fA += .92 * wC; }` : 'fA += wC;'}
        }
        if (wS > .001) {
          vec4 a = fSA(4, fUV, fDX, fDY);
          fCol += a.rgb / uFMean[4] * fAtl.rgb * wS; fR += mix(a.a, .45, .4) * wS;
          ${nmap ? `if (fMpp < .055) { vec4 n = fSN(4, fUV, fDX, fDY); fTn += (n.xyz * 2. - 1.) * vec3(1.4, 1.4, 1.) * wS; fA += mix(1., n.a, .8) * wS; } else { fTn.z += wS; fA += .92 * wS; }` : 'fA += wS;'}
        }`}
        fCol += fAtl.rgb ${far ? '* fPaint' : ''} * wR; fTn += vec3(0., 0., 1.) * wR; fR += roughness * wR; fA += wR;
        ${far && roof ? `if (fHz > .5) {   // far roofs: dark weathered RCC concrete slab / damp tar terraces
          vec3 roofTex = texture2D(uRoofMap, vPW.xz / 2.9).rgb;
          // Roof colour comes from the building. Keep each slab continuous across its footprint.
          fCol = roofTex * mix(vec3(.78), .64 + .54 * fPaint, .66);
        }` : ''}
        fTN = normalize(fTn); fRg = fR; fAO = fA;
        // ---- subtle weathering under slab lines (clean architectural restraint)
        float fG = 1. - wR * .7;
        float fS = (fHy - ${F(plinth)}) / ${F(storey)};
        float fBelow = (ceil(fS) - fS) * ${F(storey)};
        float fAx = fW.x + (fFine > .01 ? .04 * sin(fHy * 2.1 + fW.x * .7) : 0.);
        float fN1 = fFine > .005 ${wall ? '|| fAtl.a > .01' : ''} ? fNoise(vec2(fAx * 5.2, floor(fS) * 7.1 + fNF.x * 3. + fNF.z * 5.)) : .5;
        float fN2 = fNoise(vec2(fAx * 1.05, floor(fS) * 3.3 + 11.));
        float fN3 = fNoise(vec2(fAx * .55 + fNF.z * 4., floor(fS) * 5.3 + 2.));
        float fLen = mix(.18, 1.1, fN2 * fN2) * (.5 + fArea * .6);
        float fAlg = smoothstep(.55, .9, fN3) * exp(-fBelow / mix(.3, 1.2, fN2)) * .35;
        fAlg += smoothstep(.55, .85, fN1) * exp(-fBelow / fLen) * (.15 + .25 * fN2) * mix(.3, 1., fFine) * smoothstep(.4, .65, fN3);
        fAlg += exp(-fBelow / .08) * .18 * (.5 + .5 * fN1);
        ${wall ? 'fAlg += fAtl.a * (.35 + .35 * fN1);' : ''}
        fAlg *= (1. - fHz) * fG * (.4 + .6 * fArea);
        fCol = mix(fCol, fCol * vec3(.34, .34, .31), clamp(fAlg, 0., .45));
        // ---- clean ground contact dust at plinth base
        float fDh = .25 + .38 * fN3 + .08 * fN1;
        float fDamp = (1. - smoothstep(.02, fDh, fHy)) * (1. - fHz) * fG;
        fCol = mix(fCol, vec3(dot(fCol, vec3(.2126, .7152, .0722))), .14 * fDamp);
        fCol *= mix(vec3(1.), vec3(.72, .68, .62), fDamp * .65);
        fCol *= mix(1., fAO, .7);
        diffuseColor.rgb *= fCol;`)
      .replace('#include <color_fragment>', wall ? '#include <color_fragment>' : '')   // wall: patchWalls (city-houses.js) does the rooms
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(.68, .92, smoothstep(.27, .74, .62 * fRg + .25 * fN2 + .13 * fN1));`)
      .replace('#include <normal_fragment_maps>', nmap ? `#include <normal_fragment_maps>
        { vec3 wn = normalize(fT * fTN.x + fB * fTN.y + fNF * fTN.z);
          normal = normalize((viewMatrix * vec4(wn, 0.)).xyz); }` : '#include <normal_fragment_maps>');
  };
  const key = mat.customProgramCacheKey?.() || '';
  mat.customProgramCacheKey = () => key + '|facade-' + mode + (nmap ? 'n' : '') + (far && roof ? '|roof' : '');
  return mat;
}
