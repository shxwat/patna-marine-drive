import * as THREE from 'three';
import { mergeGeometries } from '../../lib/addons/BufferGeometryUtils.js';

export { mergeGeometries };
const _c = new THREE.Color();

export function box(w, h, d, x = 0, y = 0, z = 0, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  if (ry) g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}
export function cyl(rt, rb, h, seg, x = 0, y = 0, z = 0, axis = 'y') {
  const g = new THREE.CylinderGeometry(rt, rb, h, seg);
  if (axis === 'x') g.rotateZ(Math.PI / 2);
  if (axis === 'z') g.rotateX(Math.PI / 2);
  g.translate(x, y, z);
  return g;
}
// Box whose top face is scaled/shifted (car cabins, canopies).
export function taper(w, h, d, sx, sz, shiftZ = 0, x = 0, y = 0, z = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) if (p.getY(i) > 0) { p.setX(i, p.getX(i) * sx); p.setZ(i, p.getZ(i) * sz + shiftZ); }
  g.computeVertexNormals();
  g.translate(x, y, z);
  return g;
}

// Give a geometry a flat vertex colour and optional float attributes; drop uv unless asked.
export function paint(g, color, attrs = {}, keepUV = false) {
  if (g.index) g = g.toNonIndexed();
  const n = g.attributes.position.count;
  _c.set(color);
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  for (const k in attrs) g.setAttribute(k, new THREE.BufferAttribute(new Float32Array(n).fill(attrs[k]), 1));
  if (!keepUV) g.deleteAttribute('uv');
  return g;
}
export function merge(list) {
  const m = mergeGeometries(list, false);
  if (!m) throw new Error('merge failed');
  return m;
}

// Material whose vertex colour is multiplied by instanceColor only where attribute `tint` = 1.
export function tintPatch(mat, key = 'tint') {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tint;')
      .replace('#include <color_vertex>', `
        vColor = vec3(1.0);
        #ifdef USE_COLOR
          vColor *= color;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vColor *= mix(vec3(1.0), instanceColor.xyz, tint);
        #endif`);
  };
  mat.customProgramCacheKey = () => key;
  return mat;
}

// Lights material: instanceColor.r = tail brightness, .g = head brightness.
export function lightPatch(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float isTail;')
      .replace('#include <color_vertex>', `
        vColor = vec3(1.0);
        #ifdef USE_COLOR
          vColor *= color;
        #endif
        #ifdef USE_INSTANCING_COLOR
          vColor *= mix(instanceColor.g, instanceColor.r, isTail);
        #endif`);
  };
  mat.customProgramCacheKey = () => 'lights';
  return mat;
}

// Quad on the ground (XZ), with explicit UVs.
export function groundQuad(x0, z0, x1, z1, y, u0 = 0, u1 = 1, v0 = 0, v1 = 1) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1], 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([u0, v0, u1, v0, u1, v1, u0, v1], 2));
  // winding so the face points up
  g.setIndex(z1 > z0 === x1 > x0 ? [0, 2, 1, 0, 3, 2] : [0, 1, 2, 0, 2, 3]);
  return g;
}

// Long ground strip split into short pieces (huge triangles render badly on some GPUs).
// u0/u1 across x, v = z * vPerM.
export function strip(x0, z0, x1, z1, y, u0 = 0, u1 = 1, vPerM = 1, seg = 40) {
  const parts = [];
  const za = Math.min(z0, z1), zb = Math.max(z0, z1);
  for (let z = za; z < zb; z += seg) {
    const ze = Math.min(zb, z + seg);
    parts.push(groundQuad(x0, z, x1, ze, y, u0, u1, z * vPerM, ze * vPerM));
  }
  return mergeGeometries(parts, false);
}

// Flat billboard-free decal quad centred at (x,z) rotated by yaw, for additive light pools.
export function decal(x, z, y, sx, sz, yaw = 0, color = 0xffffff, a = 1) {
  const g = new THREE.PlaneGeometry(sx, sz);
  g.rotateX(-Math.PI / 2);
  if (yaw) g.rotateY(yaw);
  g.translate(x, y, z);
  _c.set(color).multiplyScalar(a);
  const n = g.attributes.position.count, col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function rng(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  next.state = () => s;
  return next;
}
