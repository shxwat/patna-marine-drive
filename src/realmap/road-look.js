// [rx-road] Photo-real road surfaces for the real map (and cheap reuse in the compact world).
//  - asphaltLook: CC0 aggregate (Poly Haven asphalt_pit_lane) in world space with a macro layer (aerial_asphalt_01),
//    tyre polish in the wheel paths, patch repairs, sealed and open cracks, oil drips (heavier near junctions),
//    wind-blown sand and dust at the kerbs, worn thermoplastic markings with ragged edges and a raised normal,
//    and a contact-AO strip against the barriers and kerbs.
//  - concreteLook: triplanar concrete_wall_008 with formwork lifts and tie holes, rain streaks, dust on top faces,
//    a grimy base where a barrier meets the road, chipped spots, and painted kerb stripes.
//  - medianLook: dusty brown median earth with patchy, sun-dried grass.
//  - paverLook: granite pavers with dirt in the joints, rocked slabs and stains (promenade).
// All of it is shader work on the existing batched meshes: no extra draw calls except the road studs.
import * as THREE from 'three';
import { A } from '../assets.js';
import { WU, WET_DECL, WET_GLSL } from '../env/wet.js';   // [wet] shared weather uniforms (src/env/wet.js)

// ---------------------------------------------------------------- shared GLSL
export const RX_NOISE = /* glsl */`
float rxH(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float rxN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(rxH(i), rxH(i + vec2(1., 0.)), f.x), mix(rxH(i + vec2(0., 1.)), rxH(i + vec2(1., 1.)), f.x), f.y); }
float rxF(vec2 p) { float a = 0., w = .5; for (int k = 0; k < 4; k++) { a += w * rxN(p); p = p * 2.03 + 17.1; w *= .5; } return a / .9375; }
float rxCov(float d, float r, float fw) { fw = max(fw, 1e-4); return clamp((min(d + fw * .5, r) - max(d - fw * .5, -r)) / fw, 0., 1.); }
// distance to the nearest cell edge of a jittered grid (for crazing / alligator cracks and leaf clusters)
float rxCell(vec2 p, out vec2 id) {
  vec2 i = floor(p), f = fract(p); float d1 = 8., d2 = 8.; id = i;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 g = vec2(float(x), float(y)), o = vec2(rxH(i + g), rxH(i + g + 19.7)) * .8 + .1, r = g + o - f;
    float d = dot(r, r);
    if (d < d1) { d2 = d1; d1 = d; id = i + g; } else if (d < d2) d2 = d;
  }
  return sqrt(d2) - sqrt(d1);
}
// bump from a height field (metres) using screen-space derivatives
vec3 rxBump(vec3 pos, vec3 n, float h) {
  vec3 sx = dFdx(pos), sy = dFdy(pos); vec2 dh = vec2(dFdx(h), dFdy(h));
  vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1);
  vec3 g = sign(det) * (dh.x * r1 + dh.y * r2);
  return normalize(abs(det) * n - g);
}
`;

const VERT_DECL = 'varying vec3 rxPW; varying vec3 rxWN; varying vec2 rxUV;';
const VERT_BODY = `rxUV = uv; rxWN = normalize(mat3(modelMatrix) * objectNormal);
  #ifdef USE_INSTANCING
  rxPW = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz; rxWN = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * objectNormal);
  #else
  rxPW = (modelMatrix * vec4(transformed, 1.0)).xyz;
  #endif`;

function inject(mat, key, { uniforms, decl = '', color = '', rough = '', normal = '', ao = '', emissive = '', last = '' }) {
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    Object.assign(sh.uniforms, uniforms);
    const first = !sh.vertexShader.includes('varying vec3 rxPW;');   // a material can be injected more than once
    if (first) sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + VERT_DECL)
      .replace('#include <fog_vertex>', '#include <fog_vertex>\n' + VERT_BODY);
    let f = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + (first ? VERT_DECL + RX_NOISE : '') + decl)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + color)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + normal)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + ao);
    if (emissive) f = f.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + emissive);
    if (last) f = f.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n' + last);
    sh.fragmentShader = f;
  };
  const k0 = mat.customProgramCacheKey?.() || '';
  mat.customProgramCacheKey = () => k0 + '|rx-' + key;
  return mat;
}

// texture sets (loaded in assets.js, [rx-road] block); fall back to the older sets if missing
const T = () => A.tex.rx || {};

// ---------------------------------------------------------------- asphalt
// mode 'gp': the Ganga Path carriageway, uv = (0..1 across from the median edge over 11 m, s / 24)
// mode 'deck': a bridge / flyover deck, uv = (lateral offset m, s m), vertex colour = (half width / 16, two-way, lanes / 4)
// mode 'plain': any other blacktop (pads, links): texture, macro, polish-free
export function asphaltLook(opts = {}) {
  const { mode = 'gp', wet = { value: 0 }, low = false, base = {} } = opts;
  const t = T();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, vertexColors: mode !== 'gp', ...base });
  const junctions = Array.from({ length: 24 }, () => new THREE.Vector4(0, 0, 0, 0));
  const u = {
    rxAD: { value: t.asphalt.map }, rxAN: { value: t.asphalt.nor }, rxAR: { value: t.asphalt.rough },
    rxMD: { value: t.macro.map }, rxMN: { value: t.macro.nor }, rxSD: { value: A.tex.sand.map },
    rxWet: WU.uWetW, rxJ: { value: junctions }, rxDrift: { value: new THREE.Vector4(0, 0, 0, 0) },
  };
  mat.userData.junctions = junctions; mat.userData.drift = u.rxDrift.value;   // drift = (x, z, radius, strength)
  const M = mode === 'gp' ? 1 : mode === 'deck' ? 2 : 0;
  inject(mat, 'asphalt' + M + (low ? 'L' : ''), {
    // [wet] reflective when wet (screen-effects.js WET_MASK), mirror in puddles; only the road top, never a face turned from the sky
    last: 'gl_FragColor.a = normalize(rxWN).y > .7 ? 2.0 + wPud : 1.0;',
    uniforms: { ...u, ...WU },
    decl: `uniform sampler2D rxAD, rxAN, rxAR, rxMD, rxMN, rxSD; uniform float rxWet; uniform vec4 rxJ[24]; uniform vec4 rxDrift;
      ${WET_DECL}
      ${WET_GLSL}
      #define RX_MODE ${M}
      #define RX_LOW ${low ? 1 : 0}`,
    color: /* glsl */`
      float rxDist = length(vViewPosition);
      vec2 P = rxPW.xz, wp = mod(P, 192.);
      vec2 tuv = wp / 3.2, tuv2 = vec2(tuv.y, -tuv.x) + vec2(.37, .71);
      float bl = smoothstep(.3, .7, rxN(P * .045));
      vec3 ad = mix(texture2D(rxAD, tuv).rgb, texture2D(rxAD, tuv2).rgb, bl) / vec3(.055, .045, .036);
      ad = mix(vec3(dot(ad, vec3(.3, .59, .11))), ad, .35);                 // grey aggregate, a little warmth
      vec3 md = texture2D(rxMD, wp / 48.).rgb;
      float mac = clamp(dot(md, vec3(.3, .59, .11)) / .128, .55, 1.6);
      float lo = rxF(P * .011), mid = rxN(P * .19);
      // sun-bleached dusty Bihar blacktop
      vec3 col = ad * vec3(.073, .071, .067) * mix(.82, 1.18, lo) * mix(.93, 1.07, mid) * mix(1., mac, .45);
      float A = 0., Wd = 11., S = 0., trk = 0., laneC = 9., paintY = 0., paintW = 0., sandA = 0., dustF = 0., ao = 1.;
      float patchM = 0., patchE = 0., crack = 0., oil = 0., hgt = 0.;
      #if RX_MODE > 0
        #if RX_MODE == 1
          A = rxUV.x * 11.; Wd = 11.; S = rxUV.y * 24.;
        #else
          float e = vColor.r * 16.; A = rxUV.x + e; Wd = 2. * e; S = rxUV.y;
        #endif
        float fa = fwidth(A), fs = fwidth(S), far = smoothstep(60., 220., rxDist);
        // ---- lanes and wheel paths
        #if RX_MODE == 1
          for (int k = 0; k < 4; k++) { float c = k == 0 ? 1.27 : k == 1 ? 2.83 : k == 2 ? 4.97 : 6.53; trk = max(trk, exp(-pow((A - c) / .36, 2.))); }
          laneC = min(abs(A - 2.05), abs(A - 5.75));
        #else
          float nl = max(1., floor(vColor.b * 8. + .5)), lw = (Wd - .8) / nl, loc = mod(A - .4, lw) - lw * .5;
          trk = exp(-pow((abs(loc) - .78) / .36, 2.)); laneC = abs(loc);
        #endif
        trk *= mix(.45, 1., rxN(vec2(A * .7, S * .045)));
        // ---- junctions nearby (oil, rubber, grime)
        float jn = 0.;
        for (int k = 0; k < 24; k++) { vec4 j = rxJ[k]; if (j.w <= 0.) break; float d = length(P - j.xy); jn = max(jn, 1. - smoothstep(j.z * .35, j.z, d)); }
        oil = smoothstep(.6, .82, rxN(vec2(A * 3.1, S * .85))) * exp(-pow(laneC / .34, 2.)) * (.3 + .7 * jn) * (1. - far * .6);
        oil = max(oil, smoothstep(.7, .9, rxN(P * 1.3 + 7.)) * jn * .6);
        // ---- patch repairs (rectangular cut-and-fill, per lane cell)
        vec2 pc = vec2(floor(S / 13.), floor(A / 3.7));
        float ph = rxH(pc + 3.7);
        if (ph > .78) {
          float h2 = rxH(pc + 9.1), h3 = rxH(pc + 1.3);
          vec2 o = vec2(pc.x * 13. + .8 + h2 * 5., pc.y * 3.7 + .25 + h3 * .9), sz = vec2(2. + h3 * 5., 1.2 + h2 * 1.8);
          vec2 q = vec2(S, A) - o, dd = min(q, sz - q);
          float din = min(dd.x, dd.y) + (rxN(vec2(S, A) * 2.3) - .5) * .06;
          patchM = smoothstep(-.015, .015, din); patchE = rxCov(din, .025, max(fa, fs) + .004);
          hgt += patchM * .004;
        }
        // ---- cracks: sealed construction joints, transverse shrinkage cracks, alligator crazing in the wheel paths
        float cw = max(fa, fs) + .002;
        float j1 = A - 3.9 - (rxN(vec2(S * .31, 1.)) - .5) * .22, j2 = A - 7.6 - (rxN(vec2(S * .27, 4.)) - .5) * .2;
        float seal = smoothstep(.42, .58, rxN(vec2(S * .06, 5.)));
        crack = max(rxCov(j1, .003 + .012 * seal, cw), rxCov(j2, .003 + .01 * seal, cw) * .8) * smoothstep(.45, .62, rxN(vec2(S * .07, 9.))) * mix(.5, 1., seal);
        float tc = floor(S / 17.), th = rxH(vec2(tc, 7.));
        if (th > .5) {
          float s0 = tc * 17. + 2. + th * 12., d = S - s0 - (rxN(vec2(A * .55, s0)) - .5) * .7;
          float span = smoothstep(0., .4, A - th * 4.) * smoothstep(0., .4, (2. + th * 9.) - A);
          crack = max(crack, rxCov(d, .005 + .012 * step(.75, th), cw) * span);
        }
        #if RX_LOW == 0
        if (trk > .3 && rxDist < 120.) {
          vec2 cq = vec2(A, S) * vec2(3.4, 2.2); cq += (vec2(rxN(cq * .7), rxN(cq * .7 + 9.)) - .5) * 1.1;
          vec2 cid; float ce = rxCell(cq, cid);
          float am = smoothstep(.72, .86, rxN(vec2(A * .35, S * .05) + 3.)) * smoothstep(.4, .8, trk) * step(.25, rxH(cid));
          crack = max(crack, rxCov(ce, .018, fwidth(ce) + .01) * am * .7 * (1. - smoothstep(50., 110., rxDist)));
        }
        #endif
        hgt -= crack * .004;
        // ---- markings: thermoplastic, ragged edges, worn through in the wheel paths and here and there
        float en = (rxN(vec2(A * 24., S * 3.7)) - .5) * .035;
        #if RX_MODE == 1
          float dsh = mix(rxCov(mod(S, 9.) - 1.5, 1.5, fs), .333, smoothstep(2., 6., fs));
          paintY = rxCov(A - .27 + en, .075, fa);
          paintW = max(rxCov(A - 7.68 + en, .075, fa), rxCov(A - 3.9 + en, .075, fa) * dsh);
        #else
          paintW = max(rxCov(A - .3 + en, .07, fa), rxCov(A - (Wd - .3) + en, .07, fa));
          if (vColor.g > .5) paintY = max(rxCov(A - (Wd * .5 - .13) + en, .05, fa), rxCov(A - (Wd * .5 + .13) + en, .05, fa));
          else if (nl > 1.5) { float dsh = mix(rxCov(mod(S, 9.) - 1.5, 1.5, fs), .333, smoothstep(2., 6., fs)); float b = mod(A - .4 + lw * .5, lw) - lw * .5; paintW = max(paintW, rxCov(b + en, .07, fa) * dsh * step(.6, A) * step(A, Wd - .6)); }
        #endif
        float wearF = rxF(vec2(A * 3.5, S * .8)), chip = step(.8, rxN(vec2(A * 38., S * 11.)));
        float keep = (1. - smoothstep(.55, .78, wearF) * .8) * (1. - chip * (1. - far) * .9) * (1. - trk * .35);
        paintW *= keep; paintY *= keep;
        hgt += max(paintW, paintY) * .003;
        // ---- sand and dust drifting in from the edges, cleared by tyres
        #if RX_MODE == 1
          float dz = rxDrift.w * (1. - smoothstep(rxDrift.z * .6, rxDrift.z, length(P - rxDrift.xy)));   // the windblown Digha stretch
          float sw = .2 + (2.2 + dz * 1.) * pow(max(0., rxN(vec2(S * .011, 3.)) * 1.5 - .55 + dz * .12), 1.4);
          float fing = rxF(vec2(A * 1.2, S * .2));
          sandA = smoothstep(Wd - sw - .6, Wd - sw + .5, A + (fing - .5) * 1.8) * (1. - trk * .75);
          sandA = max(sandA, smoothstep(.55, 0., A + (fing - .5) * .5) * .7);
          dustF = smoothstep(Wd - sw - 3.5, Wd - sw, A) * .55 + smoothstep(1.5, 0., A) * .45;
          ao = mix(.38, 1., smoothstep(0., .6, Wd - A)) * mix(.62, 1., smoothstep(0., .3, A));
        #else
          float edge = min(A, Wd - A);
          sandA = smoothstep(.35, 0., edge + (rxF(vec2(A, S * .3)) - .5) * .5) * .6;
          dustF = smoothstep(1.4, 0., edge) * .5;
          ao = mix(.4, 1., smoothstep(0., .55, edge));
        #endif
      #else
        trk = 0.;
      #endif
      // ---- compose
      col *= 1. - trk * .26;
      col = mix(col, col * vec3(.64, .64, .66), patchM);
      col = mix(col, vec3(.016), patchE * .8);
      col = mix(col, vec3(.017, .016, .015), crack * .85);
      col = mix(col, vec3(.022, .02, .018), oil * .7);
      vec3 dustC = vec3(.26, .225, .18);
      col = mix(col, dustC * (.85 + .3 * mid), dustF * .38);
      float dirtyP = .35 + .4 * rxN(P * .3);
      vec3 wpaint = mix(vec3(.62, .61, .56), vec3(.5, .45, .37), dirtyP * .55);
      vec3 ypaint = mix(vec3(.52, .35, .07), vec3(.42, .34, .22), .35 + dirtyP * .3);
      col = mix(col, wpaint * (.9 + .2 * mid), paintW);
      col = mix(col, ypaint * (.9 + .2 * mid), paintY);
      vec3 sandC = texture2D(rxSD, wp / 2.2).rgb / vec3(.225, .171, .108) * vec3(.40, .285, .16);
      col = mix(col, sandC, sandA);
      col *= mix(.8, 1., ao);
      // [wet] a film of water darkens the blacktop (sand and dust darken too, less); standing water collects
      // in the gutters by the kerb and median, in the wheel ruts and in low spots, never on the crown
      col *= 1. - rxWet * mix(.42, .3, sandA);
      float wLow = -.08, wPud = 0., wHalo = 0.;
      #if RX_MODE == 1
        wLow = smoothstep(1.7, 0., Wd - A) * .5 + smoothstep(.9, 0., A) * .3 + trk * .2 - max(paintW, paintY) * .12 - .1;
      #elif RX_MODE == 2
        wLow = smoothstep(1.4, 0., min(A, Wd - A)) * .42 + trk * .2 - .1;
      #endif
      wLow += patchE * .25 + crack * .15;
      if (uWetP > .02) wetPuddle(P, wLow, wPud, wHalo);
      wPud *= 1. - smoothstep(.2, .9, sandA) * .7;
      col *= 1. - wHalo * .18;
      col = mix(col, col * .32, wPud);
      diffuseColor.rgb = col;
    `,
    rough: /* glsl */`
      { float rr = mix(texture2D(rxAR, tuv).r, texture2D(rxAR, tuv2).r, bl);
        float r = .9 + (rr - .8) * .5 - trk * .12 + patchM * -.04 - oil * .3;
        r = mix(r, .62, max(paintW, paintY)); r = mix(r, 1., max(sandA, dustF * .5));
        roughnessFactor = mix(clamp(r, .3, 1.), mix(.24, .55, sandA), rxWet);
        roughnessFactor = mix(roughnessFactor, roughnessFactor * .6, wHalo);
        roughnessFactor = mix(roughnessFactor, .04, wPud); }
    `,
    normal: /* glsl */`
      { vec3 tn = mix(texture2D(rxAN, tuv).xyz, texture2D(rxAN, vec2(-tuv2.y, tuv2.x)).xyz, bl) * 2. - 1.;
        vec3 mn = texture2D(rxMN, wp / 48.).xyz * 2. - 1.;
        float ns = .55 * (1. - trk * .5) * (1. - max(paintW, paintY) * .6) * (1. - sandA * .7) * (1. - smoothstep(40., 160., rxDist) * .6);
        vec3 wn = normalize(vec3(tn.x * ns + mn.x * .25, 1., -tn.y * ns - mn.y * .25));
        vec3 up = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
        normal = normalize(normal + (normalize((viewMatrix * vec4(wn, 0.)).xyz) - up));
        normal = rxBump(-vViewPosition, normal, hgt);
        // [wet] puddles are flat water: rain rings close up, a shiver in the wind
        if (wPud > 0.) {
          vec2 wS = wetPuddleSlope(P, rxDist);
          normal = normalize(mix(normal, normalize((viewMatrix * vec4(normalize(vec3(wS.x, 1., wS.y)), 0.)).xyz), wPud));
        } }
    `,
    ao: /* glsl */`
      reflectedLight.indirectDiffuse *= ao; reflectedLight.indirectSpecular *= ao;
    `,
  });
  return mat;
}

// ---------------------------------------------------------------- concrete
// uv flags on a quad: x = 1 → y is the height above the road (grimy base); x = 2 / 3 → painted kerb stripes,
// black-and-yellow / black-and-white, y = distance along (m). Anything else: plain weathered concrete.
export function concreteLook(base = {}, { formwork = 1, tint = 1 } = {}) {
  const t = T();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, ...base });
  inject(mat, 'concrete', {
    uniforms: { rxCD: { value: t.concrete.map }, rxCN: { value: t.concrete.nor }, rxCR: { value: t.concrete.rough }, uWetW: WU.uWetW },
    decl: `uniform sampler2D rxCD, rxCN, rxCR; uniform float uWetW;`,
    color: /* glsl */`
      vec3 cn = normalize(rxWN), an = abs(cn);
      int ax = an.y > max(an.x, an.z) ? 1 : an.x > an.z ? 0 : 2;
      vec2 cu = ax == 1 ? rxPW.xz : ax == 0 ? rxPW.zy : rxPW.xy;
      float hz = ax == 0 ? rxPW.z : rxPW.x;
      vec2 ctuv = mod(cu, 160.) / 2.6;
      vec3 cd = texture2D(rxCD, ctuv).rgb / vec3(.267, .235, .162);
      cd = mix(vec3(dot(cd, vec3(.3, .59, .11))), cd, .45);
      float rxDist = length(vViewPosition);
      vec3 col = diffuseColor.rgb * ${(1.12 * tint).toFixed(3)} * mix(vec3(1.), cd, .85);
      col *= mix(.84, 1.1, rxF(rxPW.xz * .045 + rxPW.y * .08));
      float vert = 1. - smoothstep(.5, .8, an.y);
      // formwork: lift lines every 1.2 m, panel joints every 2.4 m, tie holes
      float fy = fwidth(rxPW.y) + .002, fh = fwidth(hz) + .002;
      float form = max(rxCov(mod(rxPW.y + .6, 1.2) - .6, .005, fy), rxCov(mod(hz + 1.2, 2.4) - 1.2, .005, fh)) * vert * ${formwork.toFixed(2)};
      vec2 tq = vec2(mod(hz + .6, 1.2) - .6, mod(rxPW.y, 1.2) - .3);
      float hole = (1. - smoothstep(.012, .02, length(tq))) * vert * ${formwork.toFixed(2)} * (1. - smoothstep(30., 60., rxDist));
      col *= 1. - form * .3 - hole * .45;
      // rain streaks running down the vertical faces
      float st = rxN(vec2(hz * 5.5, rxPW.y * .3)) * rxN(vec2(hz * 1.1 + 4., rxPW.y * .1));
      float streak = smoothstep(.22, .55, st) * vert;
      col = mix(col, col * vec3(.74, .71, .66), streak * .55);
      // dust settled on the upward faces
      float upF = smoothstep(.35, .85, cn.y);
      vec3 dustC = vec3(.40, .35, .27) * (.9 + .2 * rxN(rxPW.xz * 3.));
      col = mix(col, dustC, upF * (.35 + .35 * rxN(rxPW.xz * .6)));
      // grimy base where it meets the road
      float baseG = rxUV.x > .5 && rxUV.x < 1.5 ? 1. - smoothstep(0., .4 + .15 * rxN(vec2(hz * 2., 1.)), rxUV.y) : 0.;
      col = mix(col, col * vec3(.5, .47, .42), baseG * .85);
      // chipped spots, lighter fresh aggregate
      float chipC = smoothstep(.84, .9, rxN(cu * 9.)) * (1. - upF) * (1. - smoothstep(20., 50., rxDist));
      col = mix(col, col * 1.25 + .02, chipC * .7);
      // painted kerb stripes
      float paintK = 0.;
      if (rxUV.x > 1.5) {
        float k = rxCov(mod(rxUV.y, 2.) - .5, .5, fwidth(rxUV.y) + .002);
        vec3 pc = vec3(.6, .42, .055);   // black-and-yellow, fresh enough to read at dusk
        vec3 pk = mix(vec3(.035, .034, .032), pc, k);
        pk = mix(pk, pk * vec3(.8, .76, .68) + vec3(.035, .03, .02), .35 + .35 * rxN(cu * 1.7));
        float peel = smoothstep(.66, .8, rxF(cu * vec2(6., 9.))) * (1. - smoothstep(25., 60., rxDist));
        paintK = 1. - peel * .7;
        col = mix(col, pk, paintK);
      }
      // [wet] rain soaks the concrete: tops darken most, faces in streaks running down from them
      float cWet = uWetW * (upF + (1. - upF) * (.55 + .45 * smoothstep(.3, .6, st)));
      col *= 1. - cWet * .34 * (1. - paintK * .5);
      diffuseColor.rgb = col;
    `,
    rough: /* glsl */`
      roughnessFactor = clamp(.62 + texture2D(rxCR, ctuv).r * .4 + upF * .15 - paintK * .15, .4, 1.);
      roughnessFactor = mix(roughnessFactor, roughnessFactor * .55, cWet);
    `,
    normal: /* glsl */`
      { vec3 tn = texture2D(rxCN, ctuv).xyz * 2. - 1.;
        float ns = .7 * (1. - smoothstep(30., 140., rxDist) * .6);
        vec3 wn = ax == 1 ? vec3(tn.x * ns, 1. * sign(cn.y), -tn.y * ns) : ax == 0 ? vec3(sign(cn.x), tn.y * ns, tn.x * ns) : vec3(tn.x * ns, tn.y * ns, sign(cn.z));
        wn = normalize(wn + cn * .001);
        vec3 gv = normalize((viewMatrix * vec4(cn, 0.)).xyz);
        normal = normalize(normal + (normalize((viewMatrix * vec4(wn, 0.)).xyz) - gv));
        normal = rxBump(-vViewPosition, normal, -form * .004 - hole * .01); }
    `,
    ao: /* glsl */`
      reflectedLight.indirectDiffuse *= 1. - baseG * .45 - form * .2;
    `,
  });
  return mat;
}

// ---------------------------------------------------------------- median earth with patchy dry grass
export function medianLook(base = {}) {
  const t = T();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, ...base });
  inject(mat, 'median', {
    uniforms: { rxSoD: { value: t.soil.map }, rxSoN: { value: t.soil.nor }, rxGD: { value: A.tex.grass.map }, rxGN: { value: A.tex.grass.nor }, uWetW: WU.uWetW },
    decl: 'uniform sampler2D rxSoD, rxSoN, rxGD, rxGN; uniform float uWetW;',
    color: /* glsl */`
      vec2 P = rxPW.xz, wp = mod(P, 128.);
      vec3 soil = texture2D(rxSoD, wp / 2.).rgb / vec3(.234, .196, .145) * vec3(.26, .19, .12);
      soil *= mix(.85, 1.12, rxF(P * .09));
      vec3 grass = texture2D(rxGD, wp / 1.6).rgb / vec3(.158, .118, .049) * vec3(.1, .115, .045);
      float g = smoothstep(.45, .7, rxF(P * .33 + 2.)) * .85;
      vec3 col = mix(soil, grass, g);
      col = mix(col, vec3(.3, .25, .15), smoothstep(.55, .8, rxN(P * 1.9)) * g * .45);   // straw
      col = mix(col, vec3(.36, .31, .24), (1. - g) * .25 * rxN(P * .5));                // dust
      float gm = g;
      col *= 1. - uWetW * mix(.42, .22, g);   // [wet] soaked earth goes dark brown, grass a little deeper
      diffuseColor.rgb = col;
    `,
    rough: 'roughnessFactor = mix(.97, mix(.6, .8, gm), uWetW);',
    normal: /* glsl */`
      { vec3 tn = mix(texture2D(rxSoN, wp / 2.).xyz, texture2D(rxGN, wp / 1.6).xyz, gm) * 2. - 1.;
        vec3 wn = normalize(vec3(tn.x * .8, 1., -tn.y * .8));
        vec3 up = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
        normal = normalize(normal + (normalize((viewMatrix * vec4(wn, 0.)).xyz) - up)); }
    `,
  });
  return mat;
}

// ---------------------------------------------------------------- promenade pavers
// uv = (s / 2.4, u / 2.4): 60 cm granite slabs, staggered rows, dirt in the joints, rocked slabs, stains
export function paverLook(base = {}) {
  const t = T();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0, ...base });
  inject(mat, 'pavers', {
    uniforms: { rxCD: { value: t.concrete.map }, rxCN: { value: t.concrete.nor }, ...WU },
    decl: 'uniform sampler2D rxCD, rxCN;\n' + WET_DECL + WET_GLSL,
    last: 'gl_FragColor.a = normalize(rxWN).y > .7 ? 1.75 + wPud * 1.25 : 1.0;',   // [wet] glossy when wet, a mirror in the puddles
    color: /* glsl */`
      vec2 q = rxUV * 4.;                                   // slab units (60 cm)
      q.x += step(1., mod(floor(q.y), 2.)) * .5;           // stagger alternate rows
      vec2 id = floor(q), f = fract(q);
      float rxDist = length(vViewPosition), fq = fwidth(q.x) + fwidth(q.y);
      vec2 ed = min(f, 1. - f); float jd = min(ed.x, ed.y);
      float joint = (1. - smoothstep(.009 - fq * .5, .009 + fq * .5, jd)) * mix(1., .25, smoothstep(.04, .25, fq));
      float h = rxH(id), h2 = rxH(id + 7.3);
      vec2 wp = mod(rxPW.xz, 128.);
      vec3 gr = texture2D(rxCD, wp / 1.3).rgb / vec3(.267, .235, .162);
      gr = mix(vec3(dot(gr, vec3(.3, .59, .11))), gr, .3);
      vec3 col = vec3(.2, .185, .16) * mix(.8, 1.14, h) * mix(vec3(1.), gr, .6);
      col = mix(col, col * vec3(.78, .72, .64), smoothstep(.55, .8, rxF(rxPW.xz * .5)) * .6);   // stains, foot-worn dirt
      col = mix(col, col * .7, smoothstep(.7, .95, rxN(rxPW.xz * 2.3 + 5.)) * .5);
      col = mix(col, vec3(.1, .085, .065), joint * .75);                                       // dirt in the joints
      col = mix(col, col * .85, (1. - smoothstep(0., .08, jd)) * .4);                            // grime along slab edges
      // [wet] darker slabs, joints darkest; shallow puddles where rocked slabs dip
      col *= 1. - uWetW * (.3 + .15 * joint);
      float wPud = 0., wHalo = 0.;
      if (uWetP > .02) wetPuddle(rxPW.xz, (h - .5) * .2 + joint * .1 - .12, wPud, wHalo);
      col *= 1. - wHalo * .15; col = mix(col, col * .45, wPud);
      diffuseColor.rgb = col;
    `,
    rough: `roughnessFactor = mix(.62 + .2 * rxN(rxPW.xz * 4.), 1., joint);
      roughnessFactor = mix(roughnessFactor, roughnessFactor * .5, uWetW); roughnessFactor = mix(roughnessFactor, .05, wPud);`,
    normal: /* glsl */`
      { vec3 tn = texture2D(rxCN, wp / 1.3).xyz * 2. - 1.;
        vec2 tilt = (vec2(h, h2) - .5) * .05;                 // slabs rocked slightly out of plane
        vec3 wn = normalize(vec3(tn.x * .35 + tilt.x, 1., -tn.y * .35 + tilt.y));
        vec3 up = normalize((viewMatrix * vec4(0., 1., 0., 0.)).xyz);
        normal = normalize(normal + (normalize((viewMatrix * vec4(wn, 0.)).xyz) - up));
        normal = rxBump(-vViewPosition, normal, -joint * .006 * (1. - smoothstep(20., 60., rxDist)));
        if (wPud > 0.) { vec2 wS = wetPuddleSlope(rxPW.xz, rxDist); normal = normalize(mix(normal, normalize((viewMatrix * vec4(normalize(vec3(wS.x, 1., wS.y)), 0.)).xyz), wPud)); } }
    `,
    ao: 'reflectedLight.indirectDiffuse *= 1. - joint * .5;',
  });
  return mat;
}

// dusty, paint-chipped look for painted steel (railings, kerb hardware): vertex/map colour kept, dirt toward the bottom
export function grimeLook(mat, { bottom = 0, height = 1.2 } = {}) {
  return inject(mat, 'grime' + bottom, {
    uniforms: {},
    color: /* glsl */`
      { float hb = clamp((rxPW.y - ${bottom.toFixed(2)}) / ${height.toFixed(2)}, 0., 1.);
        float n = rxF(rxPW.xz * 2.1 + rxPW.y * 3.);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.72, .66, .58), (1. - hb) * .55 + n * .2);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.32, .27, .2), smoothstep(.72, .85, rxN(rxPW.xz * 9. + rxPW.y * 13.)) * .5); }
    `,
  });
}

// galvanised steel: zinc spangle, dull grey, dust and a few rust-brown drips
export function galvanisedLook(base = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x9da3a5, metalness: 0.55, roughness: 0.48, ...base });
  return inject(mat, 'galv', {
    uniforms: {},
    color: /* glsl */`
      { vec3 n = abs(normalize(rxWN)); vec2 cu = n.y > .7 ? rxPW.xz : n.x > n.z ? rxPW.zy : rxPW.xy;
        vec2 id; float e = rxCell(cu * 22., id);
        float sp = rxH(id);
        diffuseColor.rgb *= .86 + .2 * sp;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .38, .32), smoothstep(.5, .9, rxF(cu * vec2(1.5, .4))) * .35);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .18, .09), smoothstep(.83, .95, rxN(vec2(cu.x * 14., cu.y * 1.2))) * .4);
        float rxSp = sp; }
    `,
    rough: 'roughnessFactor = clamp(roughnessFactor + (rxH(floor(rxPW.xz * 22.)) - .5) * .25, .25, .9);',
  });
}

// ---------------------------------------------------------------- road studs (cat's eyes)
// pts: [{ x, z, yaw, col }] -> two instanced meshes (aluminium body, reflectors). Collapsed beyond ~260 m.
export function buildStuds(pts, onNight) {
  const body = new THREE.BufferGeometry();
  // a low trapezoid: 12 x 10 cm base, 8 x 6 cm top, 1.8 cm tall
  const b = [[-.06, 0, -.05], [.06, 0, -.05], [.06, 0, .05], [-.06, 0, .05]], tp = [[-.04, .018, -.03], [.04, .018, -.03], [.04, .018, .03], [-.04, .018, .03]];
  const pos = [], idx = [];
  const push = (...v) => { const i = pos.length / 3; v.forEach((p) => pos.push(...p)); return i; };
  { const i = push(...tp); idx.push(i, i + 2, i + 1, i, i + 3, i + 2); }
  for (const [k0, k1] of [[1, 2], [3, 0]]) { const i = push(b[k0], b[k1], tp[k1], tp[k0]); idx.push(i, i + 1, i + 2, i, i + 2, i + 3); }
  body.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); body.setIndex(idx); body.computeVertexNormals();
  const refl = new THREE.BufferGeometry(), rp = [], ri = [];
  for (const s of [-1, 1]) {   // the two sloped faces that look along the road
    const k0 = s < 0 ? 0 : 2, k1 = s < 0 ? 1 : 3, i = rp.length / 3;
    rp.push(...b[k0], ...b[k1], ...tp[k1], ...tp[k0]);
    ri.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }
  refl.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); refl.setIndex(ri); refl.computeVertexNormals();
  const far = (m) => inject(m, 'stud', {
    uniforms: {},
    color: 'if (length(vViewPosition) > 260.) discard;',
  });
  const mb = far(new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 0.55, metalness: 0.5 }));
  const mr = far(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0, emissive: 0xffffff, emissiveIntensity: 0.08 }));
  // emissive follows the instance colour (retro-reflection), brighter at night
  inject(mr, 'studE', { uniforms: {}, emissive: '#ifdef USE_INSTANCING_COLOR\n totalEmissiveRadiance *= vColor;\n#endif' });
  onNight?.((n) => { mr.emissiveIntensity = 0.08 + n * 1.6; });
  const ib = new THREE.InstancedMesh(body, mb, pts.length), ir = new THREE.InstancedMesh(refl, mr, pts.length);
  const o = new THREE.Object3D(), c = new THREE.Color();
  pts.forEach((p, i) => {
    o.position.set(p.x, p.y ?? 0.02, p.z); o.rotation.set(0, p.yaw, 0); o.updateMatrix();
    ib.setMatrixAt(i, o.matrix); ir.setMatrixAt(i, o.matrix); ir.setColorAt(i, c.setHex(p.col));
  });
  ib.computeBoundingSphere(); ir.computeBoundingSphere();
  ib.name = 'road studs'; ir.name = 'road stud reflectors';
  ib.receiveShadow = true;
  return [ib, ir];
}

// ---------------------------------------------------------------- clipped median shrubs
// leaf clusters from a 3D-ish cell pattern in world space: per-cluster tone and normal tilt, dark gaps between
// clusters, darker and browner toward the base and inside, dusty on top (instance colour = species tint)
export function shrubLook(base = {}) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85, metalness: 0, ...base });
  return inject(mat, 'shrub', {
    uniforms: {},
    color: /* glsl */`
      vec3 sn = normalize(rxWN);
      float rxDist = length(vViewPosition);
      float near = 1. - smoothstep(25., 80., rxDist);
      vec2 sp = abs(sn.y) > .6 ? rxPW.xz : abs(sn.x) > abs(sn.z) ? rxPW.zy : rxPW.xy;
      vec2 lid = vec2(0.); float lh = .5, lh2 = .5, gap = 0.;
      if (rxDist < 130.) {
        float le = rxCell(sp * 34. + (rxN(sp * 6.) - .5) * 2., lid);
        lh = rxH(lid);
        gap = (1. - smoothstep(.0, .12, le)) * (.5 + .5 * rxN(sp * 9.));
        if (near > .001) {
          vec2 lid2; rxCell(sp * 47. + 4.1, lid2);
          lh2 = rxH(lid2);
        }
      }
      vec3 col = diffuseColor.rgb * mix(.7, 1.22, lh) * mix(.88, 1.1, lh2 * near + (1. - near) * .5);
      if (near > .001) col = mix(col, col * vec3(1.15, 1.08, .7), smoothstep(.75, .95, lh2) * .5 * near);   // a few yellowed leaves
      col *= 1. - gap * .45 * near - gap * .2 * (1. - near);
      col *= mix(.7, 1.12, rxF(sp * 2.2));                                                  // clumps in and out of the light
      float hb = smoothstep(.2, 1.1, rxPW.y);
      col *= mix(.45, 1., hb);
      col = mix(col, vec3(.3, .27, .2), smoothstep(.5, .95, sn.y) * .25);                 // dust on the top
      diffuseColor.rgb = col;
    `,
    normal: /* glsl */`
      if (near > .001) {
        vec3 tilt = (vec3(rxH(lid + 1.), rxH(lid + 2.), rxH(lid + 3.)) - .5) * .9 * near;
        normal = normalize(normal + (viewMatrix * vec4(tilt, 0.)).xyz);
      }
    `,
    ao: 'reflectedLight.indirectDiffuse *= mix(.35, 1., hb) * (1. - gap * .5);',
  });
}
