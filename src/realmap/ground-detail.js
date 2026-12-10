// [rx-ground] Near-camera ground detail for the real map:
//  - a 128 m "near field" around the camera (1 m cells, toroidally addressed half-float texture):
//    ground height, grass density, debris density and how urban the spot is, filled a few hundred
//    cells per frame from the game's own queries (groundAt, land class, footprints, road corridor)
//  - 3D dry grass: instanced blade clumps with wind, dense to ~25 m and thinning out by ~60 m,
//    only where the ground splat paints grass or weeds (yellow-green to straw, Bihar dry season)
//  - small detail: stones, broken brick pieces, dry leaves and litter near paths and house bases
// Everything is placed on the GPU from the near-field texture: a handful of draw calls, no per-frame
// instance uploads.
import * as THREE from 'three';
import { groundSet } from '../render/ground-pbr.js';
const toHalfFloat = THREE.DataUtils.toHalfFloat;

const N = 128, CELL = 1, WIN = N * CELL;
const rings = [];
for (let r = 0; r < N / 2; r++) for (let x = -r; x <= r; x++) {
  const step = Math.abs(x) === r ? 1 : 2 * r;
  for (let z = -r; z <= r; z += step) rings.push([x, z]);
}

export class NearField {
  constructor(sample) {
    this.sample = sample;
    this.data = new Uint16Array(N * N * 4);
    this.key = new Int32Array(N * N).fill(0x7fffffff);
    this.tex = new THREE.DataTexture(this.data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
    this.tex.wrapS = this.tex.wrapT = THREE.RepeatWrapping;
    this.tex.magFilter = this.tex.minFilter = THREE.LinearFilter; this.tex.generateMipmaps = false;
    this.tex.needsUpdate = true;
    this.cx = Infinity; this.cz = Infinity; this.cursor = 0;
  }
  // texel (a, b) holds world cell (i, j) with i = a mod N (x), j = b mod N (z); texture u = z, v = x
  update(x, z, budget = 900) {
    const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
    if (ci !== this.cx || cj !== this.cz) {
      this.cx = ci; this.cz = cj; this.cursor = 0;
    }
    let n = 0;
    // Resume at the next ring cell while the camera stays in the same metre.
    while (this.cursor < rings.length && n < budget) {
      const [dx, dz] = rings[this.cursor++];
      const i = ci + dx, j = cj + dz;
      const a = i & (N - 1), b = j & (N - 1), slot = a * N + b, key = i * 65537 + j;
      if (this.key[slot] === key) continue;
      const sample = this.sample((i + 0.5) * CELL, (j + 0.5) * CELL);
      this.key[slot] = key;
      for (let c = 0; c < 4; c++) this.data[slot * 4 + c] = toHalfFloat(sample[c]);
      n++;
    }
    if (n) this.tex.needsUpdate = true;
    return n;
  }
}

// GLSL shared by the instanced detail: world-lattice placement around quantized uCenter and near-field lookups.
const PLACE = `
  uniform sampler2D uNear; uniform vec2 uCenter; uniform float uTime, uWin, uFar, uNearR;
  attribute vec2 aCell;
  varying float vTint; varying float vAO;
  float dHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
  vec4 nearAt(vec2 xz) { return texture2D(uNear, vec2(xz.y, xz.x) / ${WIN.toFixed(1)}); }
  vec2 placeXZ(float spacing) {
    vec2 c = uCenter + aCell;
    vec2 j = vec2(dHash(c), dHash(c + 17.31)) - .5;
    return c + j * spacing;
  }`;

function makeMat(opts, { vertexBody, fragColor = '', key }) {
  const m = new THREE.MeshStandardMaterial(opts);
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, m.userData.u);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\n' + PLACE)
      .replace('#include <begin_vertex>', vertexBody)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0., 1., 0.);')
      .replace('#include <project_vertex>', `#include <project_vertex>
        if (_gSkip > .5) { gl_Position = vec4(2., 2., 2., 1.); }`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vTint; varying float vAO;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + fragColor);
    // thin blades and flakes: light them like the ground they lie on (no dark back faces)
    if (!opts.flatShading) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  m.customProgramCacheKey = () => 'gdetail:' + key + ':q';
  return m;
}

// One clump of grass blades (blade = quad + tip, 3 triangles); colour gradient root -> tip in `color`.
function grassClump(R, blades, wide) {
  const P = [], C = [], H = [], I = [];
  for (let b = 0; b < blades; b++) {
    const a = R() * Math.PI * 2, r = Math.sqrt(R()) * 0.26, x0 = Math.cos(a) * r, z0 = Math.sin(a) * r;
    const h = 0.12 + R() * R() * 0.4, w = (0.016 + R() * 0.014) * wide, yaw = R() * Math.PI * 2, bend = 0.05 + R() * 0.25 * h / 0.3;
    const dx = Math.cos(yaw), dz = Math.sin(yaw), lx = -dz, lz = dx;   // blade faces (dx, dz), leans along it
    const base = P.length / 3;
    const pt = (t, side) => {
      const lean = bend * t * t, ww = w * (1 - t * 0.85) * side;
      P.push(x0 + lx * ww + dx * lean, h * t, z0 + lz * ww + dz * lean);
      H.push(t);
    };
    pt(0, -1); pt(0, 1); pt(0.55, -1); pt(0.55, 1); pt(1, 0);
    const straw = R();   // per-blade colour: yellow-green, olive or straw
    // linear colours: dusty yellow-green, olive and bleached straw tips over dark roots
    const tip = straw < 0.4 ? [0.24, 0.23, 0.075] : straw < 0.7 ? [0.17, 0.19, 0.06] : [0.36, 0.3, 0.15];
    const root = [0.05, 0.045, 0.02];
    for (const t of [0, 0, 0.55, 0.55, 1]) C.push(root[0] + (tip[0] - root[0]) * t, root[1] + (tip[1] - root[1]) * t, root[2] + (tip[2] - root[2]) * t);
    I.push(base, base + 1, base + 2, base + 1, base + 3, base + 2, base + 2, base + 3, base + 4);
  }
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setAttribute('aH', new THREE.Float32BufferAttribute(H, 1));
  g.setIndex(I);
  return g;
}
function makeQuadrants(baseGeo, spacing, win) {
  const n = Math.round(win / spacing), halfN = Math.floor(n / 2);
  const ranges = [[-halfN, 0], [0, n - halfN]];
  const qSpan = (n * spacing) * 0.25 + spacing;
  const radius = Math.hypot(qSpan, 24, qSpan);
  const quads = [];
  for (const [ix0, ix1] of ranges) for (const [iz0, iz1] of ranges) {
    const g = baseGeo.clone();
    const nx = ix1 - ix0, nz = iz1 - iz0, a = new Float32Array(nx * nz * 2);
    let k = 0;
    for (let i = ix0; i < ix1; i++) for (let j = iz0; j < iz1; j++) {
      a[k++] = (i + 0.5) * spacing;
      a[k++] = (j + 0.5) * spacing;
    }
    g.setAttribute('aCell', new THREE.InstancedBufferAttribute(a, 2));
    g.instanceCount = nx * nz;
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius);
    quads.push({ geo: g, ox: ((ix0 + ix1) * 0.5) * spacing, oz: ((iz0 + iz1) * 0.5) * spacing, count: nx * nz });
  }
  return quads;
}

export function buildGroundDetail(scene, { sample, quality = {}, R }) {
  const low = !!quality.low;
  const field = new NearField(sample);
  // the ground splat reads the same near field (litter / brick dust round houses, see gNearAt)
  { const S = groundSet(); S.near.tex = field.tex; S.near.size.value = WIN; S.near.on.value = 1; }
  const U = { uNear: { value: field.tex }, uTime: { value: 0 } };
  const meshes = [], layers = [];
  const mk = (geo, spacing, win, mat, name, nearR, far) => {
    const uCenter = new THREE.Vector2();
    mat.userData.u = { ...U, uCenter: { value: uCenter }, uWin: { value: win }, uFar: { value: far }, uNearR: { value: nearR } };
    const quads = makeQuadrants(geo, spacing, win);
    let total = 0;
    const spheres = [];
    for (const q of quads) {
      const m = new THREE.Mesh(q.geo, mat);
      m.frustumCulled = true; m.receiveShadow = true; m.userData.noReflect = true; m.name = name;
      scene.add(m); meshes.push(m);
      spheres.push([q.geo.boundingSphere, q.ox, q.oz]);
      total += q.count;
    }
    layers.push({ spacing, uCenter, spheres });
    return total;
  };

  // ---------- grass: a dense inner patch and a sparse outer ring ----------
  const grassVS = (spacing, inner) => `
    vec2 c = placeXZ(${spacing.toFixed(2)});
    vec4 nf = nearAt(c);
    float d = distance(c, cameraPosition.xz);
    float r = dHash(c + 3.7);
    // density from the splat, thinned with distance; the outer ring leaves the inner patch to the dense mesh
    float dens = smoothstep(.3, .65, nf.g);   // the splat shows grass once it is a near-equal share
    float keep = dens * (1. - smoothstep(uFar * .55, uFar, d));
    ${inner ? '' : 'keep *= smoothstep(uNearR - 4., uNearR, d);'}
    float _gSkip = r < keep ? 0. : 1.;
    vec3 transformed = position;
    if (_gSkip < .5) {
      float s = (.75 + .6 * dHash(c + 9.1)) * (.55 + .45 * dens) * (1. - smoothstep(uFar * .8, uFar, d));
      if (s <= .002) { _gSkip = 1.; }
      else {
        float a = dHash(c + 1.3) * 6.2832, ca = cos(a), sa = sin(a);
        transformed = vec3(position.x * ca - position.z * sa, position.y, position.x * sa + position.z * ca) * s;
        transformed.y *= (.8 + .5 * dHash(c + 5.5)) * (.6 + .9 * dens);
        // wind: slow sway plus gusts travelling across the field
        float gust = sin(uTime * .9 + c.x * .05 + c.y * .03) * .5 + .5;
        float sway = sin(uTime * 2.1 + c.x * .7 + c.y * .4) * (.05 + .1 * gust) * aH * aH;
        transformed.xz += vec2(.8, .6) * sway * s;
        transformed += vec3(c.x, nf.r - .02, c.y);
        vTint = dHash(c + 11.) * .4 + gust * .1; vAO = aH;
      }
    }`;
  const grassFS = `
    diffuseColor.rgb *= mix(vec3(1.06, 1.0, .86), vec3(.92, .95, .82), vTint) * (.55 + .45 * vAO);`;
  const grassMat = (spacing, inner) => {
    const m = makeMat({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.92 }, {
      key: 'grass' + inner,
      vertexBody: grassVS(spacing, inner),
      fragColor: grassFS,
    });
    const prev = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => { prev(sh, r); sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aH;'); };
    return m;
  };
  const innerSp = low ? 0.65 : 0.5, innerWin = low ? 32 : 40, outerSp = 1.8;
  let grassN = mk(grassClump(R, low ? 6 : 7, 1), innerSp, innerWin, grassMat(innerSp, true), 'grass near', 0, innerWin / 2);
  if (!low) grassN += mk(grassClump(R, 6, 1.9), outerSp, WIN, grassMat(outerSp, false), 'grass far', innerWin / 2 - 2, 62);

  // ---------- debris: stones, brick bits, dry leaves, litter ----------
  const debrisVS = (spacing, thr, sink, kind) => `
    vec2 c = placeXZ(${spacing.toFixed(2)});
    vec4 nf = nearAt(c);
    float d = distance(c, cameraPosition.xz);
    float r = dHash(c + ${(kind * 7.7 + 2.1).toFixed(1)});
    float want = nf.b * ${thr.toFixed(2)} * ${kind === 0 ? '1.' : kind === 3 ? 'nf.a' : '(.35 + .65 * nf.a)'};
    float _gSkip = r < want ? 0. : 1.;
    vec3 transformed = position;
    if (_gSkip < .5) {
      float s = (1. - smoothstep(uFar * .7, uFar, d)) * (.6 + .8 * dHash(c + 4.4));
      if (s <= .002) { _gSkip = 1.; }
      else {
        float a = dHash(c + 1.9) * 6.2832, ca = cos(a), sa = sin(a);
        vec3 p = position * s;
        float tilt = (dHash(c + 6.6) - .5) * .5;
        p.yz = vec2(p.y * cos(tilt) - p.z * sin(tilt), p.y * sin(tilt) + p.z * cos(tilt));
        transformed = vec3(p.x * ca - p.z * sa, p.y, p.x * sa + p.z * ca);
        transformed += vec3(c.x, nf.r - ${sink.toFixed(3)}, c.y);
        vTint = dHash(c + 8.8); vAO = 1.;
      }
    }`;
  const dMat = (spacing, thr, sink, kind, fs, opts = {}) => makeMat({ vertexColors: true, roughness: 0.9, ...opts }, { key: 'debris' + kind, vertexBody: debrisVS(spacing, thr, sink, kind), fragColor: fs });
  const dwin = low ? 32 : 44;
  // stones: jittered octahedra in grey / buff / brown
  const stoneGeo = (() => {
    const g = new THREE.OctahedronGeometry(0.06, 0); const p = g.attributes.position;
    const sx = 0.8 + R() * 0.6, sy = 0.45 + R() * 0.3, sz = 0.8 + R() * 0.5;
    for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * sx, p.getY(i) * sy, p.getZ(i) * sz);
    g.deleteAttribute('uv'); g.computeVertexNormals();
    const col = []; for (let i = 0; i < g.attributes.position.count; i++) col.push(0.62, 0.58, 0.52);
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const ig = new THREE.InstancedBufferGeometry(); ig.copy(g); return ig;
  })();
  const stoneFS = 'diffuseColor.rgb *= mix(vec3(.72, .7, .66), vec3(1.05, .92, .74), vTint);';
  // brick pieces (Bihar red-orange kiln bricks, broken)
  const brickGeo = (() => {
    const b = new THREE.BoxGeometry(0.2, 0.065, 0.1).toNonIndexed(); const p = b.attributes.position;
    for (let i = 0; i < p.count; i++) if (p.getX(i) > 0) p.setX(i, p.getX(i) * (p.getY(i) > 0 ? 0.35 : 0.75) * (p.getZ(i) > 0 ? 0.8 : 1));   // broken end
    b.computeVertexNormals();
    const col = []; for (let i = 0; i < p.count; i++) col.push(0.62, 0.32, 0.2);
    b.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    b.deleteAttribute('uv');
    const ig = new THREE.InstancedBufferGeometry(); ig.copy(b); return ig;
  })();
  const brickFS = 'diffuseColor.rgb *= mix(vec3(.78, .74, .7), vec3(1.08, 1.0, .9), vTint);';
  // dry leaves: small curled quads, brown / ochre
  const leafGeo = (() => {
    const P = [], C = [], I = [];
    for (let k = 0; k < 3; k++) {
      const x = (R() - 0.5) * 0.5, z = (R() - 0.5) * 0.5, a = R() * 6.28, L = 0.05 + R() * 0.04, W = L * 0.45, ca = Math.cos(a), sa = Math.sin(a), b = P.length / 3;
      for (const [u, v, y] of [[-L, 0, 0.01], [0, -W, 0.004], [L, 0, 0.012], [0, W, 0.004]]) P.push(x + u * ca - v * sa, y, z + u * sa + v * ca);
      const t = R(); const c = t < 0.4 ? [0.5, 0.36, 0.2] : t < 0.75 ? [0.62, 0.5, 0.26] : [0.42, 0.34, 0.24];
      for (let q = 0; q < 4; q++) C.push(...c);
      I.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
    return g;
  })();
  const leafFS = 'diffuseColor.rgb *= .8 + .4 * vTint;';
  // litter: crumpled paper, polythene and snack wrappers (a few colours), flat on the ground
  const litterGeo = (() => {
    const P = [], C = [], I = [];
    const cols = [[0.45, 0.44, 0.4], [0.08, 0.16, 0.36], [0.5, 0.1, 0.12], [0.38, 0.38, 0.4], [0.55, 0.42, 0.08], [0.05, 0.05, 0.06], [0.3, 0.26, 0.2]];
    for (let k = 0; k < 2; k++) {
      const x = (R() - 0.5) * 0.6, z = (R() - 0.5) * 0.6, a = R() * 6.28, L = 0.06 + R() * 0.08, ca = Math.cos(a), sa = Math.sin(a), b = P.length / 3;
      for (const [u, v, y] of [[-L, -L * 0.7, 0.01], [L, -L * 0.6, 0.03], [L * 0.8, L * 0.7, 0.012], [-L * 0.9, L * 0.6, 0.025], [0, 0, 0.04]]) P.push(x + u * ca - v * sa, y, z + u * sa + v * ca);
      const c = cols[(R() * cols.length) | 0]; for (let q = 0; q < 5; q++) C.push(...c);
      I.push(b + 4, b, b + 1, b + 4, b + 1, b + 2, b + 4, b + 2, b + 3, b + 4, b + 3, b);
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
    return g;
  })();
  let debrisN = 0;
  debrisN += mk(stoneGeo, 0.7, dwin, dMat(0.7, 0.55, 0.025, 0, stoneFS, { flatShading: true }), 'ground stones', 0, dwin / 2);
  debrisN += mk(brickGeo, 1.5, dwin, dMat(1.5, 0.7, 0.03, 1, brickFS, { flatShading: true }), 'brick bits', 0, dwin / 2);
  debrisN += mk(leafGeo, 0.9, dwin, dMat(0.9, 0.8, 0.0, 2, leafFS, { side: THREE.DoubleSide }), 'dry leaves', 0, dwin / 2);
  debrisN += mk(litterGeo, 2.2, dwin, dMat(2.2, 0.35, 0.0, 3, '', { side: THREE.DoubleSide, roughness: 0.6 }), 'litter', 0, dwin / 2);

  const camPos = new THREE.Vector3();
  let first = true;
  return {
    field, meshes, stats: { grass: grassN, debris: debrisN },
    update(camera, t) {
      camera.getWorldPosition(camPos);
      field.update(camPos.x, camPos.z, first ? N * N : low ? 400 : 900); first = false;
      U.uTime.value = t;
      for (let i = 0; i < layers.length; i++) {
        const L = layers[i], sp = L.spacing;
        const cx = Math.round(camPos.x / sp) * sp, cz = Math.round(camPos.z / sp) * sp;
        L.uCenter.set(cx, cz);
        for (let q = 0; q < L.spheres.length; q++) {
          const s = L.spheres[q];
          s[0].center.set(cx + s[1], camPos.y - 2, cz + s[2]);
        }
      }
    },
  };
}
