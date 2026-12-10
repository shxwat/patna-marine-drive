import * as THREE from '../../lib/three.module.min.js';

// Opt-in shader modifiers for shared materials. They leave the tile's geometry,
// texture bindings and disposal path intact. GLSL uses only the existing vertex data.
function worldShader(material, key, { uniforms = {}, vertex = '', passVertex = '', worldPosition = true, declarations = '', color = '', rough = '', emission = '' }) {
  const previous = material.onBeforeCompile, previousKey = material.customProgramCacheKey();
  material.onBeforeCompile = (shader, renderer) => {
    previous.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    const position = worldPosition ? 'varying vec3 vWeatherPosition;' : '';
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + position + vertex)
      .replace('#include <project_vertex>', `#include <project_vertex>
        ${worldPosition ? `vec4 weatherPoint = vec4(transformed, 1.);
        #ifdef USE_INSTANCING
          weatherPoint = instanceMatrix * weatherPoint;
        #endif
        vWeatherPosition = (modelMatrix * weatherPoint).xyz;` : ''}
        ${passVertex}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + position + declarations)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + color)
      .replace('#include <metalnessmap_fragment>', rough + '\n#include <metalnessmap_fragment>')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + emission);
  };
  material.customProgramCacheKey = () => previousKey + '|world-' + key;
  return material;
}

export function weatherSurface(material, ground) {
  return worldShader(material, 'weather', {
    uniforms: { uWeatherGround: ground },
    vertex: 'varying vec3 vWeatherNormal;',
    passVertex: `vec3 wNorm = objectNormal;
      #ifdef USE_INSTANCING
        wNorm = mat3(instanceMatrix) * wNorm;
      #endif
      vWeatherNormal = normalize(mat3(modelMatrix) * wNorm);`,
    declarations: `
      uniform float uWeatherGround;
      varying vec3 vWeatherNormal;
      float weatherHash(vec2 p) {
        vec3 q = fract(p.xyx * .1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      float weatherMicro(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(weatherHash(i), weatherHash(i + vec2(1., 0.)), f.x),
                   mix(weatherHash(i + vec2(0., 1.)), weatherHash(i + vec2(1., 1.)), f.x), f.y);
      }`,
    color: `
      float microGrain = .5;
      float weatherDist = dot(vViewPosition, vViewPosition);
      if (weatherDist < 180. * 180.) {
        float fade = 1. - smoothstep(110. * 110., 180. * 180., weatherDist);
        vec3 wn = abs(normalize(vWeatherNormal));
        vec2 uvM = wn.y > .65 ? vWeatherPosition.xz : wn.x > wn.z ? vWeatherPosition.zy : vWeatherPosition.xy;
        microGrain = mix(.5, weatherMicro(uvM * 18.0), fade);
        float height = vWeatherPosition.y - uWeatherGround;
        float wallOnly = 1. - smoothstep(.45, .8, wn.y);
        float baseDust = (1. - smoothstep(0.0, 0.55, height)) * step(-0.2, height) * wallOnly * fade;
        diffuseColor.rgb *= (1. - baseDust * .14) * mix(.97, 1.03, microGrain);
      }`,
    rough: 'roughnessFactor = clamp(roughnessFactor + (microGrain - .5) * .12, .18, .96);',
  });
}

export const WINDOW_GLSL = `
  float windowHash(vec2 p) {
    vec3 q = fract(p.xyx * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  vec3 roomEmission(vec2 cell) {
    float lit = windowHash(cell);
    float tone = windowHash(cell + vec2(19.13, 7.73));
    vec3 bulb = tone < .62 ? vec3(1., .47, .20) : vec3(1., .81, .64);
    return bulb * step(.35, lit) * mix(.5, 1.26, tone);
  }`;

export function landmarkWindows(material) {
  return worldShader(material, 'windows', {
    worldPosition: false,
    vertex: 'varying float vWindowID;',
    passVertex: 'vWindowID = floor(uv.x + .5);',
    declarations: 'varying float vWindowID;\n' + WINDOW_GLSL,
    emission: 'totalEmissiveRadiance = vec3(emissive.r) * roomEmission(vec2(vWindowID, 7.));',
  });
}

// The existing nearby lamp slots feed the surface shaders too. No extra lights,
// decals, passes or spatial queries per frame.
export const ROAD_LAMPS = { value: Array.from({ length: 5 }, () => new THREE.Vector4()) };
export const ROAD_LAMP_LEVEL = { value: 0 };
export function lampSurface(material, position = 'vPW') {
  return worldShader(material, 'lamps-' + position, {
    worldPosition: false,
    uniforms: { uRoadLamps: ROAD_LAMPS, uRoadLampLevel: ROAD_LAMP_LEVEL },
    declarations: 'uniform vec4 uRoadLamps[5]; uniform float uRoadLampLevel;',
    emission: `
      if (uRoadLampLevel > .05) {
        float pool = 0.;
        for (int i = 0; i < 5; i++) {
          vec4 light = uRoadLamps[i];
          if (light.w <= 0.) continue;
          vec3 d = ${position} - light.xyz;
          float falloff = max(0., 1. - dot(d.xz, d.xz) / 225.);
          pool += light.w * falloff * falloff * (1. - smoothstep(.35, 1.35, abs(d.y)));
        }
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1., .64, .35) * min(pool * 1.45, 1.45);
      }`,
  });
}

// Geometry accumulator keyed by (tile, material). Quads get a flat normal and are wound to face `want`.
export class Batch {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vert(x, y, z, nx, ny, nz, u = 0, v = 0, c = null) {
    this.pos.push(x, y, z); this.nor.push(nx, ny, nz); this.uv.push(u, v);
    if (c) this.col.push(c.r, c.g, c.b); else this.col.push(1, 1, 1);
    return this.pos.length / 3 - 1;
  }
  // p = [x,y,z] x4 in ring order; uv = [u,v] x4
  quad(a, b, c, d, want, uv = null, col = null) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const L = Math.hypot(nx, ny, nz); if (L < 1e-9) return;
    nx /= L; ny /= L; nz /= L;
    let flip = false;
    if (want && nx * want[0] + ny * want[1] + nz * want[2] < 0) { nx = -nx; ny = -ny; nz = -nz; flip = true; }
    const P = [a, b, c, d], i0 = this.count;
    for (let k = 0; k < 4; k++) this.vert(P[k][0], P[k][1], P[k][2], nx, ny, nz, uv ? uv[k][0] : 0, uv ? uv[k][1] : 0, col);
    // (a,b,d) has normal u x v; three.js front faces are counter-clockwise, i.e. normal = (b-a)x(c-a)
    if (!flip) this.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    else this.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2);
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

// Map of tile -> material key -> Batch
export class Tiles {
  constructor(size) { this.size = size; this.map = new Map(); }
  key(x, z) { return Math.floor(x / this.size) + ':' + Math.floor(z / this.size); }
  get(x, z, mat) {
    const k = this.key(x, z); let t = this.map.get(k);
    if (!t) this.map.set(k, t = new Map());
    let b = t.get(mat); if (!b) t.set(mat, b = new Batch());
    return b;
  }
  // build meshes; returns [{ mesh, cx, cz }]
  meshes(materials, opts = {}) {
    const out = [];
    for (const [k, t] of this.map) for (const [mk, b] of t) {
      if (!b.count) continue;
      const m = new THREE.Mesh(b.geometry(), materials[mk]);
      m.castShadow = !!opts.shadow?.[mk]; m.receiveShadow = opts.receive !== false;
      m.matrixAutoUpdate = false; m.name = 'tile ' + k + ' ' + mk;
      out.push(m);
    }
    // The geometry now owns typed copies of every vertex. Builders keep their Tiles in closures that
    // outlive the build, so drop the plain JS arrays here (hundreds of MB on the full map).
    this.map.clear();
    return out;
  }
}

// Distance streaming: show meshes whose bounding sphere is within `range` of the camera (frustum culling
// is left to three.js). Cheap enough to run every few frames.
// add(mesh, range, true) also dissolves the mesh's material over the last 200 m before `range` (the
// TILE_FADE define, read by the fog chunk in sky.js), so the tile is already invisible when it is switched.
// Only for materials that belong to streamed tiles of one range.
export const FADE_MATS = new Set();

export class Streamer {
  static instances = [];
  constructor() { Streamer.instances.push(this); this.items = []; this.fadeMats = new Map(); this.last = new THREE.Vector3(1e9, 0, 1e9); }
  _fadeMat(mat, range) {
    let byRange = this.fadeMats.get(mat);
    if (!byRange) this.fadeMats.set(mat, byRange = new Map());
    const key = range.toFixed(1);
    let fade = byRange.get(key);
    if (!fade) {
      fade = mat.clone();
      fade.defines = { ...mat.defines, TILE_FADE: key };
      const origKey = mat.customProgramCacheKey?.bind(mat);
      fade.customProgramCacheKey = () => (origKey ? origKey() : '') + '|tf' + key;
      fade.needsUpdate = true;
      byRange.set(key, fade);
      FADE_MATS.add(fade);
    }
    return fade;
  }
  add(mesh, range, dissolve = false) {
    const geometry = mesh.geometry, material = mesh.material;
    const fadeMat = dissolve ? this._fadeMat(material, range) : null;
    if (!geometry.boundingSphere) geometry.computeBoundingSphere();
    const { center: c, radius: r } = geometry.boundingSphere;
    this.items.push({ mesh, range, c, r, baseMat: material, fadeMat, fadeStart: Math.max(0, range - 235) });
  }
  update(cam, force = false) {
    if (!force && cam.distanceToSquared(this.last) < 100) return;
    this.last.copy(cam);
    for (const it of this.items) {
      const dx = it.c.x - cam.x, dz = it.c.z - cam.z, d2 = dx * dx + dz * dz, R = it.range + it.r;
      // a little slack on the way out, so a tile on the boundary does not flip with every small move
      const far = it.mesh.visible ? R + 25 : R;
      const vis = d2 < far * far && !it.rec?.cold && !it.mesh.userData.coveredByDetail;
      it.mesh.visible = vis;
      if (vis && it.fadeMat) {
        const th = Math.max(0, it.fadeStart - it.r);
        const useFade = d2 > th * th;
        if (useFade && it.mesh.material !== it.fadeMat) it.mesh.material = it.fadeMat;
        else if (!useFade && it.mesh.material !== it.baseMat) it.mesh.material = it.baseMat;
      }
    }
  }
}
