import * as THREE from 'three';
import { WU, WET_DECL, WET_GLSL, LEVEL_REF } from '../env/wet.js';   // [wet] rain rings, wind chop, seasonal level

// [rx-water] The Ganga's surface: one physically lit material, no reflection render target.
//  - silty brown-grey-green water whose colour follows the real depth (a baked 10 m depth texture on the
//    real map, an analytic bank on the compact map): wet sand at the edge, then opaque silt
//  - Fresnel (IOR 1.333) reflection of whatever scene.environment is (the sky probe), sun glint from the
//    directional light; ripple roughness grows with distance so far water turns into a soft glint path
//  - wind ripples at two scales from one tileable normal map, drifting downstream (east, +z),
//    gust patches and long silt streaks along the current
//  - a thin broken foam / wet line where the water meets the sand, lapping in and out
//  - [wet] live weather (src/env/wet.js uniforms): chop that follows the real wind's direction and speed
//    (glassy in a calm, short steep wavelets and a few dirty whitecaps in a gale), gust patches carried by
//    the wind, rain-drop rings close up and a rain-dulled glint far off, a current that runs faster and
//    water that turns browner as the monsoon flood rises, and the seasonal level (the depth used for the
//    colour and the waterline foam follows uWetLvl; the mesh itself is lifted by registerWater)
const ROOT = new URL('../../', import.meta.url).href;
const FLOW = new THREE.Vector2(0.06, 1).normalize();   // downstream, the Ganga runs west -> east past Patna

let ripples = null;
export function rippleTexture(fallback) {
  if (!ripples) {
    ripples = new THREE.TextureLoader().load(ROOT + 'assets/tex/water/ganga_ripples_nor.jpg');
    ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping;
    ripples.anisotropy = 4;
    ripples.colorSpace = THREE.NoColorSpace;
  }
  if (!ripples.image && fallback?.image) { ripples.image = fallback.image; ripples.needsUpdate = true; }
  return ripples;
}

// Water depth below WATER_Y on a 10 m grid (RiverModel.H, NaN = dry city side), as an RG8 texture:
// R = (depth + 5 m) / 12 m (so the waterline stays right for river levels -2.6 .. +4.6 m), G = 1 on the
// river side of the embankment (the part whose level follows the season), 0 on the city side.
// Returns { tex, box: Vector4(x0, z0, 1/(NX*G), 1/(NZ*G)) }.
export function riverDepthTexture(model, waterY) {
  const { NX, NZ, H, R } = model, G = 10;
  const data = new Uint8Array(NX * NZ * 2);
  for (let i = 0; i < NX; i++) for (let j = 0; j < NZ; j++) {
    // city-side nodes are not the river even where the floodplain mesh gave them an edge height (every other
    // node along a 20 m terrain cell): read as river they made the city ponds a 10 m checkerboard
    const k = i * NZ + j, h = R && !R[k] ? NaN : H[k], d = Number.isNaN(h) ? -1 : waterY - h;
    data[k * 2] = Math.max(0, Math.min(255, Math.round((d + 5) / 12 * 255)));
    data[k * 2 + 1] = Number.isNaN(h) ? 0 : 255;
  }
  const tex = new THREE.DataTexture(data, NZ, NX, THREE.RGFormat, THREE.UnsignedByteType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  // node j sits at texel centre: u = ((z - z0) / G + 0.5) / NZ
  return { tex, box: new THREE.Vector4(model.x0 - G / 2, model.z0 - G / 2, 1 / (NX * G), 1 / (NZ * G)) };
}

// sky: kept for the signature (the sky uniforms); shore > 0: compact map's analytic bank at x = shore;
// depth: riverDepthTexture() result on the real map. part (real map): 1 = only the river side (its mesh
// rises with the season), 2 = only the city side ponds (they stay put), 0 = everything.
// bank (compact map): { foot, top, drop } of the analytic floodplain: x of the embankment foot, ground there,
// fall to the shore.
export function riverSurface(normalMap, sky, shore, depth = null, { part = 0, flow = { value: 0 }, bank = null } = {}) {
  const material = new THREE.MeshPhysicalMaterial({
    color: 0xffffff, roughness: 0.1, metalness: 0, ior: 1.333, specularIntensity: 1,
    envMapIntensity: 1,
  });
  const uniforms = {
    uRipple: { value: rippleTexture(normalMap) }, uFlow: flow,
    uDepth: { value: depth?.tex ?? null }, uDepthBox: { value: depth?.box ?? new THREE.Vector4() },
    uShore: { value: shore }, uFlowDir: { value: FLOW }, uStorm: sky?.uStorm ?? { value: 0 },
    uBank: { value: new THREE.Vector3(bank?.foot ?? 44, bank?.top ?? -10, bank?.drop ?? 0.7) },
    ...WU,
  };
  material.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.defines = { ...(sh.defines || {}), WATER_DEPTHMAP: depth ? 1 : 0, WATER_BANK: shore > 0 ? 1 : 0, WATER_PART: part, WATER_REF: LEVEL_REF.toFixed(2) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWaterPos;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvWaterPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      // the sky probe below the horizon is ground: rippled water reflects the low sky instead
      .replace('#include <envmap_physical_pars_fragment>', THREE.ShaderChunk.envmap_physical_pars_fragment
        .replace('reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
          'reflectVec = inverseTransformDirection( reflectVec, viewMatrix ); reflectVec.y = max(reflectVec.y, 0.02); reflectVec = normalize(reflectVec);'))
      .replace('#include <common>', `#include <common>
        varying vec3 vWaterPos;
        uniform sampler2D uRipple, uDepth;
        uniform vec4 uDepthBox;
        uniform float uFlow, uShore, uStorm;
        uniform vec2 uFlowDir;
        uniform vec3 uBank;
        ${WET_DECL}
        ${WET_GLSL}
        vec3 waterN; float waterRough, waterFoam;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        {
          vec2 p = vWaterPos.xz;                       // x = north, y(z) = east
          float fp = max(length(dFdx(p)), length(dFdy(p)));   // metres per pixel
          vec2 fd = uFlowDir, fs = vec2(-fd.y, fd.x);  // along / across the current
          float t = uFlow;
          // ---- depth below the surface
          float depth = 6.0 + uWetLvl, puddle = 0.0;
          #if WATER_DEPTHMAP == 1
            vec2 dt2 = texture2D(uDepth, vec2((p.y - uDepthBox.y) * uDepthBox.w, (p.x - uDepthBox.x) * uDepthBox.z)).rg;
            depth = dt2.r * 12.0 - 5.0 + uWetLvl * step(.5, dt2.g);
            puddle = 1.0 - smoothstep(.3, .7, dt2.g);   // ponds in dips of the city ground: stagnant, calm, murkier
            depth = mix(depth, 0.6, puddle);
          #elif WATER_BANK == 1
            // the compact map's floodplain: uBank.y at the embankment foot, falling uBank.z to the shore, then the channel
            float shoreX = uShore + sin(p.y*.0055+.8)*22. + sin(p.y*.016)*9.;
            float bt = max(0., (p.x - uBank.x) / max(1., shoreX - uBank.x));
            float ground = max(uBank.y - uBank.z - 1.0, uBank.y - bt * uBank.z - max(0., bt - 1.) * 2.4);
            depth = (uBank.y - uBank.z) + uWetLvl - ground;
          #endif
          // ---- slow, broad features: gust patches (cats paws) and silt streaks drawn out by the current
          vec2 q = vec2(dot(p, fs), dot(p, fd));       // across, along
          // [wet] gust patches (cats paws) are carried by the real wind
          float gust = textureLod(uRipple, (p - uWetOff * 0.55) / 1700.0 + vec2(0.011, 0.017) * t * 0.002, 6.0).r;
          gust = smoothstep(0.38, 0.62, gust);
          float streak = textureLod(uRipple, vec2(q.x / 260.0, q.y / 2600.0 - uWetFlow * 0.00012), 5.0).g;
          float plume = textureLod(uRipple, vec2(q.x / 900.0 + 0.3, q.y / 5200.0), 6.0).r;
          // ---- ripples: the swell carried downstream by the current; wind chop (short crests across the wind)
          // running with the wind. Calm air leaves the river glassy, a gale makes it short and steep.
          float tf = uWetFlow, ws = uWetWind.z;
          vec2 wd = uWetWind.xy, wn = vec2(-wd.y, wd.x);
          float windAmp = 0.3 + 0.7 * smoothstep(0.4, 4.5, ws) + 0.8 * smoothstep(6.0, 15.0, ws);
          vec2 uvA = (p + fd * tf * 0.55) / 23.0;
          vec2 pw = vec2(dot(p, wd), dot(p, wn));                 // along / across the wind
          float run = t * (0.25 + 0.09 * ws);                     // wavelets travel with the wind
          vec2 uvB = vec2((pw.x - run) / 4.2, pw.y / 7.0) + vec2(0.0, dot(fd, wn) * tf * 0.3 / 7.0);
          vec2 uvC = mat2(0.28, 0.96, -0.96, 0.28) * vec2((pw.x - run * 1.4) / 1.4, pw.y / 2.1);
          vec2 sA = texture2D(uRipple, uvA).rg * 2.0 - 1.0;
          vec2 sB = texture2D(uRipple, uvB).rg * 2.0 - 1.0;
          vec2 sC = texture2D(uRipple, uvC).rg * 2.0 - 1.0;
          sB = wd * sB.x / 4.2 * 5.3 + wn * sB.y / 7.0 * 5.3;   // back to world axes (x north, z east)
          sC = mat2(0.28, -0.96, 0.96, 0.28) * sC; sC = wd * sC.x + wn * sC.y;
          float wind = mix(0.55, 1.15, gust) * windAmp;
          float calm = smoothstep(0.02, 0.9, depth) * (1.0 - puddle * 0.8);    // the edge water is glassier
          vec2 s = (sA * 0.16 * (0.6 + 0.4 * windAmp) + sB * 0.11 * wind + sC * 0.06 * wind / (1.0 + fp * 2.0)) * mix(0.35, 1.0, calm);
          // rain: drop rings close by; far off the stippled surface just dulls the glint
          float rainNear = 0.0;
          if (uWetR > 0.01) {
            float vd = length(vViewPosition);
            rainNear = 1.0 - smoothstep(25.0, 70.0, vd);
            if (rainNear > 0.0) s += wetRings(p, uWetT, uWetR, 1.6) * 0.9 * rainNear;
          }
          waterN = normalize(vec3(s.x, 1.0, s.y));
          // the slope variance the mip chain averages away goes into roughness: far water = broad soft glint
          waterRough = clamp(sqrt(0.0036 + fp * 0.010 * wind + 0.0025 * gust + uWetR * 0.012), 0.06, 0.36);
          // ---- body: opaque silt, colour from depth (sand under the first hand-span, then turbid khaki)
          // turbid water scatters back far less light than the sand around it (water-leaving reflectance ~5-12 %),
          // so even under a high clear sun the river stays a darker khaki than its banks
          vec3 silt = mix(vec3(0.125, 0.112, 0.078), vec3(0.078, 0.098, 0.074), smoothstep(0.3, 0.7, plume));   // silt brown <-> river green
          silt *= 0.86 + 0.28 * streak;
          // [wet] the monsoon flood carries far more silt: the whole river turns a milky khaki brown
          float flood = smoothstep(3.0, 6.0, uWetAbs) * (1.0 - puddle);
          silt = mix(silt, vec3(0.150, 0.122, 0.080) * (0.9 + 0.2 * streak), flood * 0.6);
          silt = mix(silt, vec3(0.070, 0.100, 0.085), smoothstep(1.0, 5.5, depth) * 0.62 * (1.0 - flood * 0.8));   // deep channel: darker and greener
          vec3 bed = vec3(0.215, 0.178, 0.125);         // wet sand seen through ~10 cm of muddy water
          vec3 body = mix(bed, silt, 1.0 - exp(-max(depth, 0.0) * 9.0));
          body = mix(body, vec3(0.075, 0.074, 0.050), puddle);
          // ---- foam / wet line at the waterline, lapping in and out
          float lap = 0.035 * sin(t * 1.15 + dot(p, vec2(0.21, 0.13))) + 0.02 * sin(t * 0.63 - p.y * 0.07);
          float d0 = depth + lap;
          float line = (1.0 - puddle) * smoothstep(-0.01, 0.02, d0) * (1.0 - smoothstep(0.035, 0.09, d0));
          float breakup = texture2D(uRipple, p / 3.1 + vec2(0.0, t * 0.02)).r;
          waterFoam = line * smoothstep(0.45, 0.65, breakup) * 0.6 + line * 0.12;
          waterFoam *= 1.0 / (1.0 + fp * 0.6);
          // [wet] a strong wind breaks the wavelet crests: a few dirty whitecaps out on the open water
          float caps = smoothstep(7.5, 15.0, ws) * calm * (1.0 - puddle);
          if (caps > 0.0) waterFoam = max(waterFoam, smoothstep(0.62, 0.8, texture2D(uRipple, uvB * 0.7).r * (0.6 + 0.6 * gust)) * caps * 0.45 / (1.0 + fp * 0.8));
          #if WATER_DEPTHMAP == 0 && WATER_BANK == 0
            waterFoam = 0.0;
          #endif
          // the body is lit as a diffuse surface, but only the light that refracts in, scatters off the silt and
          // gets back out leaves the water: a few percent. Without this the clear midday sun lit the river as
          // bright as the sand bars and it read as dry land.
          body *= 0.42;
          diffuseColor.rgb = mix(body, vec3(0.36, 0.33, 0.28), waterFoam);
          waterRough = mix(waterRough, 0.8, waterFoam);
        }`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = waterRough;')
      .replace('#include <normal_fragment_maps>', `
        normal = normalize((viewMatrix * vec4(waterN, 0.0)).xyz);`);
  };
  material.customProgramCacheKey = () => 'ganga-water' + (depth ? 'D' : '') + (shore > 0 ? 'B' : '') + part;
  material.name = 'Ganga silt, current and sky reflection';
  return { material, flow };
}
