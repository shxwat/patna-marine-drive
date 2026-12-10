// Marine Drive chowpati (agent digha2): the evening food street of the real JP Ganga Path at Digha.
// Long rows of thelas and stalls along the promenade railing (litti-chokha, golgappa, chaat, momos, kulhad /
// tadka chai, bhutta, chowmein, ice-cream and matka-kulfi carts, ganna juice, nariyal pani, sattu, jhal muri,
// toys and balloons), tarps and umbrellas, hand-painted Hindi / English boards, plastic chairs and tables in
// seating bays, warm bulb strings that come on with the thelas (ENV via waveMaterial), kids' battery jeeps,
// dustbins and an "I love Patna" selfie point; a beach chowpati with kids' rides on the Digha bank.
// Everything is instanced and streamed by distance, with a one-box far LOD.
//
// Stall frame (local): +x = back of the stall (railing / keeper side), -x = front (customers), z = along the
// row, y = 0 on the ground. A stall's yaw `th` maps local +x onto a world direction (three.js rotation.y).
//
//   layoutChowpati(W, prom, F, ctx)  -> { stalls, chairs, extras }   (real map: where everything goes)
//   buildChowpati(scene, W, layout)  -> draws it (real and compact map)
//   compactChowpati(scene, W, opts)  -> the compact map's market bays, filled in the same style
import * as THREE from 'three';
import { box, cyl as cyl0, taper, paint, merge, rng, tintPatch } from '../core/geo.js';
// [polish3] round things read round at eye level: more sides on pots, steamers, drums and wheels
const cyl = (rt, rb, h, seg, ...a) => { const r = Math.max(rt, rb); return cyl0(rt, rb, h, r > 0.2 ? Math.max(seg, 20) : r > 0.09 ? Math.max(seg, 14) : seg, ...a); };
import { lightPool } from '../core/tex.js';
import { waveMaterial } from '../env/city-life.js';
import { NOISE_GLSL } from '../render/ground-pbr.js';   // [polish3]

// ---------------------------------------------------------------- stall kit
// [polish3] every part carries a surface id `mt` for chowMaterial(): 0 painted tin / sheet, 1 steel / iron,
// 2 wood / bamboo, 3 tarp / umbrella fabric, 4 moulded plastic, 5 rubber, 6 food, 7 balloon latex
const MT = { tin: 0, steel: 1, wood: 2, cloth: 3, plastic: 4, rubber: 5, food: 6, latex: 7 };
const METAL = new Set([0xb9bdc0, 0x2a2a2c, 0xd5d8da, 0xc8cbcd, 0xb8bcc0, 0xa9adb0, 0x8a8a8a, 0x9a9a9a, 0x666666, 0x6a6a6a, 0xc0c0c0, 0x222222, 0x1a1a1a, 0x555555, 0xd0d3d5, 0x333333, 0x77736d]);
const WOODS = new Set([0x7a5232, 0x5e3d24, 0x9c8458, 0x8a6a3a, 0x3a2a1a]);
const FOODS = new Set([0x8a5a2a, 0x6a7a3a, 0xb08a3a, 0xd9b25a, 0x9c4a26, 0x3a7a2a, 0xf2ece0, 0xa0522d, 0xe9b24a, 0xd9852b, 0xf1e0a8, 0xd9a72a, 0x8ab04a, 0xe3c24a, 0xe8c070, 0x5a8a2a, 0x7a9a3a, 0x7a2e12, 0x8a3414, 0xe8e4da, 0x8a7a3a, 0x6a5a2a]);
const mtOf = (col, t) => (t ? MT.cloth : col === 0x1c1c1c ? MT.rubber : METAL.has(col) ? MT.steel : WOODS.has(col) ? MT.wood : FOODS.has(col) ? MT.food : MT.tin);
const asPlastic = (g) => { const t = g.attributes.tint.array, m = g.attributes.mt.array; for (let i = 0; i < t.length; i++) if (t[i] > 0.5) m[i] = MT.plastic; return g; };
const P = (g, col, t = 0, mt = -1) => paint(g, col, { tint: t, mt: mt >= 0 ? mt : mtOf(col, t) });
const F = (g, col) => P(g, col, 0, MT.food);
const R0 = rng(7711);
const pickR = (R, l) => l[(R() * l.length) | 0];
const WOOD = 0x7a5232, WOOD2 = 0x5e3d24, STEEL = 0xb9bdc0, IRON = 0x2a2a2c, BAMBOO = 0x9c8458, RUBBER = 0x1c1c1c;

function wheel(x, y, z, r, w = 0.06) { return [P(cyl(r, r, w, 10, x, y, z, 'x'), RUBBER), P(cyl(r * 0.3, r * 0.3, w + 0.02, 6, x, y, z, 'x'), 0x8a8a8a)]; }
function legs(w, d, h, x0, z0, col, t = 0.05) {
  const o = [];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.push(P(box(t, h, t, x0 + sx * (w / 2 - t), h / 2, z0 + sz * (d / 2 - t)), col));
  return o;
}
// sagging tarp over four bamboo poles; front edge lower (rain runs off to the customers' side)
function tarp(x0, x1, z0, z1, yBack, yFront, sag = 0.12) {
  const g = new THREE.PlaneGeometry(1, 1, 6, 6).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i) + 0.5, v = p.getZ(i) + 0.5;    // u: x0 -> x1, v: z0 -> z1
    const x = x0 + (x1 - x0) * u, z = z0 + (z1 - z0) * v;
    const y = yFront + (yBack - yFront) * u - sag * Math.sin(Math.PI * u) * Math.sin(Math.PI * v) + Math.sin(v * 17 + u * 3) * 0.012;
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals();
  const out = [P(g, 0xffffff, 1)];
  // scalloped valance on the front edge
  out.push(P(box(0.02, 0.2, z1 - z0, x0, yFront - 0.08, (z0 + z1) / 2), 0xffffff, 1));
  for (const [x, y] of [[x0 + 0.05, yFront], [x1 - 0.05, yBack]]) for (const z of [z0 + 0.05, z1 - 0.05]) out.push(P(cyl(0.03, 0.035, y, 5, x, y / 2, z), BAMBOO));
  return out;
}
function umbrella(x, z, h, r, striped = false) {
  const o = [P(cyl(0.022, 0.022, h, 5, x, h / 2, z), 0x6a6a6a)];
  const c = new THREE.ConeGeometry(r, 0.42, 8, 1, true).translate(x, h + 0.05, z);
  if (!striped) o.push(P(c, 0xffffff, 1));
  else {   // alternate panels white / tint
    const g = c.toNonIndexed(), n = g.attributes.position.count, col = new Float32Array(n * 3), tint = new Float32Array(n);
    for (let i = 0; i < n; i++) { const panel = Math.floor(i / 6) % 2; col.set(panel ? [0.95, 0.94, 0.9] : [1, 1, 1], i * 3); tint[i] = panel ? 0 : 1; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('tint', new THREE.BufferAttribute(tint, 1)); g.deleteAttribute('uv');
    g.setAttribute('mt', new THREE.BufferAttribute(new Float32Array(n).fill(MT.cloth), 1));
    o.push(g);
  }
  return o;
}
function handcart(len = 2.2, w = 1.0, top = 0.82, col = WOOD) {   // wooden thela on two cycle wheels and a prop leg
  const o = [P(box(w, 0.1, len, -0.25, top, 0), col), P(box(w + 0.04, 0.12, 0.05, -0.25, top + 0.1, len / 2), WOOD2), P(box(w + 0.04, 0.12, 0.05, -0.25, top + 0.1, -len / 2), WOOD2)];
  o.push(P(box(0.05, 0.12, len, -0.25 - w / 2, top + 0.1, 0), WOOD2), P(box(0.05, 0.12, len, -0.25 + w / 2, top + 0.1, 0), WOOD2));
  o.push(...wheel(-0.25 - w / 2 - 0.05, 0.36, 0.25, 0.36, 0.05), ...wheel(-0.25 + w / 2 + 0.05, 0.36, 0.25, 0.36, 0.05));
  o.push(P(box(w - 0.1, 0.05, 0.05, -0.25, 0.36, 0.25), IRON));
  o.push(P(box(0.05, top, 0.05, -0.25 - w / 2 + 0.06, top / 2, -len / 2 + 0.1), WOOD2), P(box(0.05, top, 0.05, -0.25 + w / 2 - 0.06, top / 2, -len / 2 + 0.1), WOOD2));
  for (const sx of [-1, 1]) o.push(P(cyl(0.025, 0.025, 0.6, 5, -0.25 + sx * (w / 2 - 0.1), top - 0.05, len / 2 + 0.3, 'z'), WOOD2));
  return o;
}
function steelPots(x, y, z0, n, r = 0.11, dz = 0.26) { const o = []; for (let k = 0; k < n; k++) o.push(P(cyl(r, r * 0.9, r * 1.4, 9, x, y + r * 0.7, z0 + k * dz), STEEL)); return o; }
function stool(x, z) { return [P(cyl(0.16, 0.16, 0.04, 8, x, 0.42, z), 0x2050c0), ...legs(0.26, 0.26, 0.4, x, z, 0x2050c0, 0.03)]; }
function gasCyl(x, z) { return [P(cyl(0.15, 0.15, 0.55, 10, x, 0.3, z), 0xb3241f), P(cyl(0.05, 0.05, 0.08, 6, x, 0.62, z), 0x666666)]; }

// each type: geo, board [x, y, z, w, h], bulbs [x, y, z] (centre of a 2.4 m string along z), labels (atlas rows)
const KIT = {
  litti() {
    const o = handcart(2.1, 1.0, 0.8);
    o.push(P(cyl(0.32, 0.24, 0.32, 10, -0.3, 1.02, -0.45), IRON), P(cyl(0.29, 0.29, 0.04, 10, -0.3, 1.19, -0.45), 0x7a2e12));   // sigri with coals
    o.push(P(cyl(0.34, 0.34, 0.03, 12, -0.3, 0.9, 0.35), STEEL));
    for (let k = 0; k < 16; k++) o.push(P(new THREE.IcosahedronGeometry(0.055, 0).translate(-0.3 + Math.cos(k * 2.4) * 0.03 * (k % 5), 0.95 + (k > 9 ? 0.06 : 0), 0.35 + Math.sin(k * 2.4) * 0.04 * (k % 6)), 0x8a5a2a));
    o.push(P(cyl(0.16, 0.12, 0.14, 8, -0.6, 0.94, 0.75), 0x6a7a3a), P(cyl(0.12, 0.12, 0.12, 8, 0.0, 0.93, 0.8), 0xb08a3a));   // chokha, chutney
    o.push(...tarp(-1.05, 0.75, -1.35, 1.35, 2.45, 2.15), ...stool(0.55, -0.4));
    return { geo: o, board: [-1.07, 1.88, 0, 1.6, 0.42], bulbs: [-1.0, 2.05, 0], labels: ['litti', 'litti2'], steam: [-0.3, 1.3, -0.45] };
  },
  golgappa() {
    const o = [P(box(0.8, 0.6, 1.5, -0.3, 0.55, 0), 0x3d7fb8), P(box(0.84, 0.04, 1.54, -0.3, 0.87, 0), STEEL)];
    for (const z of [-0.5, 0.5]) o.push(...wheel(-0.3, 0.17, z, 0.17).map((g) => g));
    o.push(P(box(0.7, 0.45, 1.2, -0.3, 1.13, 0.05), 0xcfe3e6));   // glass box (pale)
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.push(P(box(0.03, 0.47, 0.03, -0.3 + sx * 0.35, 1.13, 0.05 + sz * 0.6), STEEL));
    o.push(P(box(0.6, 0.25, 1.1, -0.3, 1.0, 0.05), 0xd9b25a));   // puris inside
    o.push(P(new THREE.SphereGeometry(0.2, 10, 8).scale(1, 1.1, 1).translate(-0.35, 1.0, -0.7), 0x9c4a26));   // matka of pani
    o.push(P(cyl(0.1, 0.08, 0.12, 8, -0.6, 0.95, -0.55), STEEL), ...steelPots(-0.6, 0.89, 0.65, 2, 0.08, 0.2));
    o.push(...umbrella(0.15, 0, 2.5, 1.45, true), ...gasCyl(0.35, 0.55));
    return { geo: o, board: [-0.72, 0.58, 0, 1.3, 0.34], bulbs: [-0.9, 2.15, 0], labels: ['golgappa', 'puchka'], short: true };
  },
  chaat() {
    const o = [P(box(0.9, 0.85, 2.0, -0.3, 0.43, 0), STEEL), P(box(0.94, 0.04, 2.04, -0.3, 0.87, 0), 0xd5d8da)];
    o.push(P(cyl(0.36, 0.36, 0.03, 14, -0.3, 0.92, -0.45), IRON), ...steelPots(-0.5, 0.89, 0.1, 4, 0.1, 0.24), ...steelPots(-0.1, 0.89, 0.25, 3, 0.09, 0.24));
    for (let k = 0; k < 10; k++) o.push(P(cyl(0.06, 0.04, 0.03, 6, -0.62, 0.9 + k * 0.03, 0.85), 0x3a7a2a));   // leaf-bowl stack
    o.push(...tarp(-1.0, 0.75, -1.3, 1.3, 2.45, 2.15), ...gasCyl(0.45, -0.6));
    return { geo: o, board: [-1.02, 1.88, 0, 1.6, 0.42], bulbs: [-0.95, 2.05, 0], labels: ['chaat', 'tikki'] };
  },
  momos() {
    const o = [P(box(0.85, 0.75, 1.7, -0.3, 0.38, 0), 0xa52a2a), P(box(0.87, 0.02, 1.72, -0.3, 0.76, 0), 0xb83a2a)];
    o.push(P(box(0.4, 0.12, 0.4, -0.3, 0.83, -0.45), IRON));
    for (let k = 0; k < 4; k++) o.push(P(cyl(0.21, 0.21, 0.12, 12, -0.3, 0.95 + k * 0.125, -0.45), k === 3 ? 0xd0d3d5 : STEEL));
    o.push(P(box(0.5, 0.06, 0.5, -0.35, 0.79, 0.35), 0xe8e4da));
    for (let k = 0; k < 12; k++) o.push(P(new THREE.SphereGeometry(0.035, 6, 4).scale(1, 0.7, 1).translate(-0.5 + (k % 4) * 0.1, 0.84, 0.2 + ((k / 4) | 0) * 0.12), 0xf2ece0));
    o.push(P(cyl(0.05, 0.05, 0.16, 6, -0.6, 0.85, 0.7), 0xc0201a), ...gasCyl(0.35, -0.5), ...tarp(-1.0, 0.75, -1.25, 1.25, 2.4, 2.1));
    return { geo: o, board: [-1.02, 1.84, 0, 1.55, 0.4], bulbs: [-0.95, 2.0, 0], labels: ['momos', 'momos2'], steam: [-0.3, 1.5, -0.45] };
  },
  chai() {
    const o = [P(box(0.7, 0.05, 1.3, -0.3, 0.8, 0), WOOD), ...legs(0.7, 1.3, 0.78, -0.3, 0, WOOD2)];
    o.push(P(cyl(0.16, 0.18, 0.12, 10, -0.3, 0.89, -0.35), IRON), P(cyl(0.12, 0.15, 0.24, 10, -0.3, 1.07, -0.35), 0xb8bcc0), P(cyl(0.03, 0.02, 0.15, 5, -0.48, 1.12, -0.35, 'x'), 0xb8bcc0));
    for (let s = 0; s < 3; s++) for (let k = 0; k < 6; k++) o.push(P(cyl(0.045, 0.035, 0.08, 6, -0.45 + s * 0.11, 0.87 + k * 0.07, 0.25), 0xa0522d));   // kulhad stacks
    for (let k = 0; k < 3; k++) o.push(P(cyl(0.07, 0.07, 0.2, 8, -0.15, 0.93, 0.15 + k * 0.17), [0xe9b24a, 0xd9852b, 0xf1e0a8][k]));
    o.push(...umbrella(0.05, 0.1, 2.4, 1.35, true), ...stool(0.45, 0.4), P(box(1.2, 0.05, 0.3, -1.25, 0.42, 0), WOOD), ...legs(1.2, 0.3, 0.4, -1.25, 0, WOOD2, 0.04));
    return { geo: o, board: [-0.67, 0.55, 0, 1.25, 0.32], bulbs: [-0.85, 2.05, 0], labels: ['chai', 'tadka', 'kulhad'], short: true, steam: [-0.3, 1.25, -0.35] };
  },
  bhutta() {
    const o = [P(cyl(0.26, 0.2, 0.18, 10, -0.35, 0.68, -0.2), IRON), P(cyl(0.24, 0.24, 0.03, 10, -0.35, 0.77, -0.2), 0x8a3414)];
    for (let k = 0; k < 3; k++) { const a = k * 2.1; o.push(P(cyl(0.02, 0.02, 0.62, 4, -0.35 + Math.cos(a) * 0.18, 0.3, -0.2 + Math.sin(a) * 0.18), IRON)); }
    for (let k = 0; k < 4; k++) o.push(P(cyl(0.035, 0.03, 0.2, 6, -0.42 + k * 0.05, 0.81, -0.2, 'z'), 0xd9a72a));
    o.push(P(cyl(0.3, 0.24, 0.3, 10, -0.35, 0.15, 0.45), 0x8a6a3a));
    for (let k = 0; k < 14; k++) o.push(P(cyl(0.035, 0.03, 0.22, 5, -0.35 + Math.cos(k * 2.3) * 0.15, 0.33, 0.45 + Math.sin(k * 2.3) * 0.15, k % 2 ? 'x' : 'z'), k % 3 ? 0x8ab04a : 0xe3c24a));
    o.push(...stool(0.2, -0.1), ...umbrella(0.3, 0.2, 2.2, 1.1));
    return { geo: o, board: [-0.6, 0.35, 0.45, 0.8, 0.24], bulbs: [-0.7, 1.9, 0], labels: ['bhutta'], short: true, steam: [-0.35, 0.95, -0.2] };
  },
  chowmein() {
    const o = [P(box(1.0, 0.95, 2.3, -0.25, 0.48, 0), 0xa9adb0), P(box(1.04, 0.04, 2.34, -0.25, 0.97, 0), 0xc8cbcd)];
    o.push(P(cyl(0.38, 0.22, 0.16, 14, -0.25, 1.07, -0.5), IRON), P(cyl(0.2, 0.2, 0.08, 10, -0.25, 0.99, -0.5), 0x222222));
    o.push(...steelPots(-0.55, 0.99, 0.15, 4, 0.09, 0.22), P(box(0.3, 0.06, 0.5, 0.0, 1.02, 0.55), 0xe8c070));
    for (const sz of [-1, 1]) o.push(P(box(0.05, 2.4, 0.05, 0.2, 1.2, sz * 1.15), IRON), P(box(0.05, 1.5, 0.05, -0.7, 1.65, sz * 1.15), IRON));
    o.push(P(box(1.1, 0.04, 2.5, -0.25, 2.42, 0).rotateZ(0), 0xffffff, 1), P(box(0.04, 0.5, 2.5, -0.78, 2.2, 0), 0xffffff, 1));
    o.push(...gasCyl(0.3, 0.7));
    return { geo: o, board: [-0.82, 2.2, 0, 2.3, 0.46], bulbs: [-0.8, 1.9, 0], labels: ['chowmein', 'fastfood', 'eggroll'], steam: [-0.25, 1.3, -0.5] };
  },
  icecream() {
    const o = [P(box(0.8, 0.7, 1.0, -0.3, 0.85, 0.2), 0xf2f2ee), P(box(0.82, 0.12, 1.02, -0.3, 0.62, 0.2), 0xc0201a), P(box(0.82, 0.05, 1.02, -0.3, 1.22, 0.2), 0xd8d8d4)];
    o.push(...wheel(-0.3, 0.3, -0.75, 0.3, 0.05), ...wheel(-0.75, 0.3, 0.3, 0.3, 0.05), ...wheel(0.15, 0.3, 0.3, 0.3, 0.05));
    o.push(P(box(0.05, 0.05, 1.0, -0.3, 0.55, -0.45), IRON), P(cyl(0.02, 0.02, 0.6, 5, -0.3, 0.85, -0.85), IRON), P(box(0.25, 0.05, 0.3, -0.3, 1.15, -0.85), 0x222222));
    o.push(...umbrella(-0.3, 0.3, 2.3, 1.0, true));
    return { geo: o, board: [-0.71, 0.88, 0.2, 0.95, 0.3], bulbs: [-0.75, 2.0, 0.2], labels: ['icecream'], short: true };
  },
  kulfi() {
    const o = handcart(1.6, 0.9, 0.78, 0xa83a2a);
    o.push(P(cyl(0.28, 0.24, 0.5, 12, -0.25, 1.12, -0.2), 0xb82a2a), P(cyl(0.29, 0.29, 0.06, 12, -0.25, 1.4, -0.2), 0xe8e0d0));   // the matka wrapped in red cloth
    o.push(P(cyl(0.1, 0.1, 0.1, 8, -0.25, 0.9, 0.45), STEEL), ...umbrella(-0.25, 0.1, 2.3, 1.0));
    return { geo: o, board: [-0.73, 1.0, 0.0, 0.9, 0.28], bulbs: [-0.8, 2.0, 0], labels: ['kulfi'], short: true };
  },
  ganna() {
    const o = [P(box(0.8, 0.85, 1.4, -0.25, 0.43, -0.2), 0x2f7a3e), P(box(0.5, 0.45, 0.6, -0.25, 1.08, -0.4), 0x2f8a46)];
    o.push(P(cyl(0.42, 0.42, 0.06, 16, 0.2, 1.1, -0.4, 'x'), 0x2f8a46), P(cyl(0.08, 0.08, 0.1, 8, 0.2, 1.1, -0.4, 'x'), STEEL));   // flywheel
    for (let k = 0; k < 3; k++) o.push(P(new THREE.SphereGeometry(0.05, 6, 5).translate(-0.4 + k * 0.15, 1.38, -0.4), 0xd9b23a));   // bells
    o.push(P(cyl(0.1, 0.09, 0.22, 8, -0.5, 0.97, 0.25), STEEL), ...wheel(-0.25, 0.15, -0.8, 0.15), ...wheel(-0.25, 0.15, 0.4, 0.15));
    for (let k = 0; k < 18; k++) { const g = cyl(0.025, 0.025, 2.1, 5, 0, 1.05, 0); g.rotateX((k % 5 - 2) * 0.05); g.rotateZ(-0.12 - (k % 3) * 0.03); g.translate(0.55 + (k % 4) * 0.05, 0, 0.55 + ((k / 4) | 0) * 0.06); o.push(P(g, k % 4 ? 0x8a7a3a : 0x6a5a2a)); }
    o.push(...tarp(-0.95, 0.8, -1.2, 1.2, 2.5, 2.2));
    return { geo: o, board: [-0.67, 0.45, -0.2, 1.2, 0.34], bulbs: [-0.9, 2.1, 0], labels: ['ganna', 'sattu'] };
  },
  coconut() {
    const o = handcart(1.8, 0.95, 0.78, WOOD);
    for (let k = 0; k < 26; k++) { const r = 0.11 + (k % 3) * 0.01; o.push(P(new THREE.IcosahedronGeometry(r, 1).scale(1, 1.15, 1).translate(-0.55 + (k % 4) * 0.2, 0.95 + (k > 15 ? 0.17 : 0) + (k > 23 ? 0.15 : 0), -0.6 + ((k % 13) / 13) * 1.2), k % 5 ? 0x5a8a2a : 0x7a9a3a)); }
    o.push(P(box(0.04, 0.02, 0.35, -0.6, 0.9, 0.85), 0x9a9a9a), ...umbrella(0.3, 0.6, 2.3, 1.2));
    return { geo: o, board: [-0.77, 0.7, 0, 1.1, 0.3], bulbs: [-0.8, 2.0, 0], labels: ['coconut', 'jhalmuri'], short: true };
  },
  toys() {
    const o = [P(box(0.8, 0.05, 1.6, -0.3, 0.75, 0), 0xe0dccf), ...legs(0.8, 1.6, 0.73, -0.3, 0, IRON, 0.03)];
    const C = [0xe0302a, 0x2a6ae0, 0xf2c21e, 0x2aa04a, 0xe06ab0, 0xf07a1a];
    for (let k = 0; k < 14; k++) o.push(P(box(0.14, 0.1 + (k % 3) * 0.05, 0.14, -0.55 + (k % 4) * 0.16, 0.83, -0.65 + ((k / 4) | 0) * 0.36), C[k % 6]));
    // pinwheels on a bamboo staff
    o.push(P(cyl(0.025, 0.025, 2.2, 5, 0.15, 1.1, 0.6), BAMBOO));
    for (let k = 0; k < 9; k++) { const y = 1.4 + (k % 3) * 0.3, a = k * 2.2; o.push(P(new THREE.CircleGeometry(0.12, 4).rotateY(-Math.PI / 2).translate(0.15 + Math.cos(a) * 0.12 - 0.05, y, 0.6 + Math.sin(a) * 0.18), C[k % 6])); }
    o.push(...umbrella(0.15, -0.2, 2.2, 1.1));
    return { geo: o, board: [-0.71, 0.6, 0, 1.1, 0.3], bulbs: [-0.75, 1.95, 0], labels: ['toys'], short: true };
  },
};
// [polish3] the clutter of a working stall: water jar and bucket on the keeper's side, steel jugs, sauce
// bottles, plates of onion and lemon, vegetables and tins on the counters (all small, merged into the type)
function clutter(type) {
  const o = [], top = { litti: 0.9, golgappa: 0.89, chaat: 0.89, momos: 0.77, chai: 0.83, chowmein: 0.99, ganna: 0.86, coconut: 0.9, kulfi: 0.88, toys: 0.78 }[type];
  if (top === undefined) return o;
  const jar = (x, z) => o.push(P(cyl(0.14, 0.14, 0.42, 12, x, 0.23, z), 0x4a86c8, 0, MT.plastic), P(cyl(0.05, 0.06, 0.06, 8, x, 0.47, z), 0x2a5ab0, 0, MT.plastic));
  const bucket = (x, z, c) => o.push(P(cyl(0.15, 0.12, 0.3, 12, x, 0.15, z), c, 0, MT.plastic), P(new THREE.TorusGeometry(0.15, 0.008, 3, 12, Math.PI).translate(x, 0.3, z), 0x666666));
  const bottle = (x, z, c, h = 0.18) => o.push(P(cyl(0.032, 0.035, h, 8, x, top + h / 2, z), c, 0, MT.plastic), P(cyl(0.012, 0.02, 0.05, 6, x, top + h + 0.025, z), 0xe8e4da, 0, MT.plastic));
  const plate = (x, z, item, n = 6, r = 0.035) => {
    o.push(P(cyl(0.15, 0.12, 0.025, 14, x, top + 0.012, z), STEEL));
    for (let k = 0; k < n; k++) o.push(F(new THREE.IcosahedronGeometry(r, 1).scale(1, 0.85, 1).translate(x + Math.cos(k * 2.4) * 0.07 * (k % 3) / 2, top + 0.03 + r * 0.7 + (k > 4 ? r : 0), z + Math.sin(k * 2.4) * 0.07 * (k % 3) / 2), item[k % item.length]));
  };
  const jug = (x, z) => o.push(P(cyl(0.07, 0.08, 0.2, 10, x, top + 0.1, z), STEEL), P(cyl(0.01, 0.01, 0.08, 4, x - 0.08, top + 0.15, z, 'x'), STEEL));
  if (type !== 'kulfi') { jar(0.45, -0.95); bucket(0.5, 0.95, [0xc8201c, 0x2a8a3a, 0x2050c0][type.length % 3]); }
  if (type === 'chaat') { plate(-0.55, -0.85, [0xc0301e, 0xd8c0c8, 0xb0301e]); plate(-0.2, -0.9, [0xb8c040, 0x9ab030], 7, 0.028); for (let k = 0; k < 8; k++) o.push(P(cyl(0.09, 0.08, 0.008, 12, 0.0, top + 0.01 + k * 0.009, 0.7), 0xf2f0e8, 0, MT.plastic)); bottle(-0.62, 0.55, 0xa02a1a); }
  if (type === 'chai') { for (let k = 0; k < 2; k++) o.push(P(cyl(0.1, 0.1, 0.24, 12, -0.5 + k * 0.22, top + 0.12, -0.75), 0xe8e4d8, 0, MT.plastic), P(cyl(0.105, 0.105, 0.03, 12, -0.5 + k * 0.22, top + 0.25, -0.75), [0xd8a020, 0xc0201a][k], 0, MT.plastic)); jug(-0.1, -0.7); }
  if (type === 'momos') { bottle(-0.62, 0.45, 0xb02a1a); bottle(-0.62, 0.55, 0x3a8a2a); bottle(-0.55, 0.62, 0xe8c040, 0.14); }
  if (type === 'chowmein') {
    plate(-0.55, 0.65, [0xa8c878, 0x9ab868], 4, 0.07); plate(-0.2, 0.85, [0xe07a20, 0xd06a18, 0xc8d8a0], 7, 0.03);
    for (const [z, c] of [[-0.95, 0xa02a1a], [-0.88, 0x3a6a2a], [-0.81, 0x2a1a10]]) bottle(-0.62, z, c, 0.2);
    o.push(F(new THREE.SphereGeometry(0.16, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.5, 1).translate(0.0, top + 0.03, 0.15), 0xe3c070));
  }
  if (type === 'litti') { o.push(P(cyl(0.08, 0.08, 0.16, 10, -0.65, top + 0.08, -0.8), 0xd8b440), P(cyl(0.081, 0.081, 0.02, 10, -0.65, top + 0.17, -0.8), 0xb8bcc0)); jug(0.0, -0.8); }
  if (type === 'ganna') { plate(-0.55, 0.55, [0xb8c040, 0xc8d050], 7, 0.03); for (let k = 0; k < 4; k++) o.push(P(cyl(0.035, 0.03, 0.11, 8, -0.4 + k * 0.08, top + 0.055, 0.75), 0xdfe6e0, 0, MT.plastic)); }
  if (type === 'coconut') o.push(P(cyl(0.05, 0.05, 0.16, 8, -0.6, top + 0.08, 0.7), 0xe8e4da, 0, MT.plastic));
  if (type === 'golgappa') { plate(-0.6, 0.2, [0xd9b25a, 0xc9a24a], 7, 0.03); }
  return o;
}

const FOOD = ['litti', 'golgappa', 'chaat', 'momos', 'chai', 'bhutta', 'chowmein', 'icecream', 'kulfi', 'ganna', 'coconut'];
const MIX = ['litti', 'litti', 'golgappa', 'golgappa', 'chaat', 'momos', 'momos', 'chai', 'chai', 'chai', 'bhutta', 'chowmein', 'chowmein', 'icecream', 'kulfi', 'ganna', 'coconut', 'toys', 'thela', 'thela'];

// props (local frame of each prop; +z = facing)
// [polish3] moulded monobloc chair: rolled seat edge, splayed round legs, curved slotted back; square table with a
// skirt and tapered legs (all one plastic, tinted per instance)
const leg = (x0, y0, z0, x1, y1, z1, r0, r1) => {
  const d = new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0), L = d.length(), g = cyl0(r1, r0, L, 8);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  return g;
};
function chairGeo() {
  const W = 0xffffff, o = [P(box(0.44, 0.025, 0.42, 0, 0.44, 0.0), W, 1), P(cyl0(0.018, 0.018, 0.44, 8, 0, 0.432, 0.21, 'x'), W, 1)];
  for (const sx of [-1, 1]) {
    o.push(P(cyl0(0.016, 0.016, 0.42, 6, sx * 0.22, 0.432, 0, 'z'), W, 1));
    o.push(P(leg(sx * 0.235, 0, 0.24, sx * 0.19, 0.43, 0.17, 0.024, 0.03), W, 1), P(leg(sx * 0.235, 0, -0.25, sx * 0.19, 0.43, -0.18, 0.024, 0.03), W, 1));
    o.push(P(leg(sx * 0.19, 0.43, -0.19, sx * 0.21, 0.86, -0.29, 0.028, 0.024), W, 1));   // back posts, raked
  }
  for (let k = 0; k < 4; k++) {   // curved back: four slats between the posts
    const y = 0.54 + k * 0.095, h = k === 3 ? 0.08 : 0.05;
    const c = new THREE.CylinderGeometry(0.55, 0.55, h, 12, 1, true, Math.PI - 0.4, 0.8).translate(0, y, 0.55 - 0.2 - 0.022 * (k + 1) * 1.05 - 0.55);
    o.push(P(c, W, 1));
  }
  return asPlastic(merge(o));
}
function tableGeo() {
  const W = 0xffffff, o = [P(box(0.72, 0.025, 0.72, 0, 0.71, 0), W, 1)];
  for (const [w, d, x, z] of [[0.68, 0.012, 0, 0.34], [0.68, 0.012, 0, -0.34], [0.012, 0.68, 0.34, 0], [0.012, 0.68, -0.34, 0]]) o.push(P(box(w, 0.06, d, x, 0.67, z), W, 1));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) o.push(P(leg(sx * 0.33, 0, sz * 0.33, sx * 0.3, 0.68, sz * 0.3, 0.02, 0.03), W, 1));
  return asPlastic(merge(o));
}
function binGeo() {
  return merge([P(cyl(0.2, 0.17, 0.6, 10, 0, 0.45, -0.24), 0x2a8a3a), P(cyl(0.2, 0.17, 0.6, 10, 0, 0.45, 0.24), 0x2a5ab0),
    P(box(0.04, 0.9, 0.04, 0, 0.45, -0.5), 0x555555), P(box(0.04, 0.9, 0.04, 0, 0.45, 0.5), 0x555555), P(box(0.03, 0.03, 1.0, 0, 0.72, 0), 0x555555)]);
}
function jeepGeo() {   // kids' battery jeep: rounded body, bonnet, windscreen frame, roll bar, seat, wheel, lamps
  const W = 0xffffff, o = [P(taper(0.6, 0.3, 1.02, 0.94, 0.96, 0, 0, 0.32, 0), W, 1), P(taper(0.56, 0.12, 0.42, 0.9, 0.8, 0.02, 0, 0.53, 0.28), W, 1)];
  o.push(P(box(0.58, 0.05, 1.06, 0, 0.19, 0), 0x2a2a2c, 0, MT.plastic));   // bumper / sill line
  o.push(P(box(0.5, 0.2, 0.02, 0, 0.66, 0.06), 0xbcd0da, 0, MT.plastic), P(box(0.54, 0.025, 0.03, 0, 0.77, 0.06), 0x2a2a2c, 0, MT.plastic));
  for (const sx of [-1, 1]) o.push(P(box(0.025, 0.24, 0.03, sx * 0.26, 0.65, 0.06), 0x2a2a2c, 0, MT.plastic));
  o.push(P(new THREE.TorusGeometry(0.27, 0.018, 6, 14, Math.PI).translate(0, 0.47, -0.3), 0x2a2a2c, 0, MT.plastic));   // roll bar
  o.push(P(box(0.42, 0.08, 0.3, 0, 0.5, -0.16), 0x1a1a1a, 0, MT.plastic), P(box(0.42, 0.22, 0.06, 0, 0.6, -0.3), 0x1a1a1a, 0, MT.plastic));
  o.push(P(new THREE.TorusGeometry(0.07, 0.012, 5, 14).rotateX(-0.9).translate(0, 0.62, 0.0), 0x1a1a1a, 0, MT.plastic));
  for (const sx of [-1, 1]) o.push(P(cyl0(0.035, 0.035, 0.02, 10, sx * 0.19, 0.4, 0.515, 'z'), 0xf2f2e8, 0, MT.plastic));
  for (const sx of [-1, 1]) for (const sz of [-0.33, 0.33]) o.push(P(cyl0(0.13, 0.13, 0.08, 16, sx * 0.31, 0.13, sz, 'x'), RUBBER), P(cyl0(0.06, 0.06, 0.085, 10, sx * 0.31, 0.13, sz, 'x'), 0xd8d8d0, 0, MT.plastic));
  return asPlastic(merge(o));
}
function balloonGeo() {   // balloon seller's staff: smooth latex balloons on strings, tied round the top of the staff
  const C = [0xe0302a, 0x2a6ae0, 0xf2c21e, 0x2aa04a, 0xe06ab0, 0xf0f0f0, 0xf07a1a, 0x9a3ad0];
  const o = [P(cyl(0.025, 0.03, 2.0, 5, 0, 1.0, 0), BAMBOO)], R = rng(91);
  const ball = new THREE.SphereGeometry(0.11, 12, 9), bp = ball.attributes.position;
  for (let i = 0; i < bp.count; i++) { const y = bp.getY(i); bp.setY(i, y * (y > 0 ? 1.12 : 1.32)); const k = y < 0 ? 1 + y * 1.6 : 1; bp.setX(i, bp.getX(i) * Math.max(0.35, k)); bp.setZ(i, bp.getZ(i) * Math.max(0.35, k)); }
  ball.computeVertexNormals();
  for (let k = 0; k < 22; k++) {
    const a = k * 2.4, r = 0.16 + (k % 4) * 0.06, y = 2.3 + (k % 5) * 0.13, x = Math.cos(a) * r, z = Math.sin(a) * r, col = C[k % C.length];
    const g = ball.clone().rotateX((R() - 0.5) * 0.5).rotateZ((x) * 0.6).translate(x, y, z);
    o.push(P(g, col, 0, MT.latex), P(new THREE.ConeGeometry(0.014, 0.025, 5).rotateX(Math.PI).translate(x, y - 0.15, z), col, 0, MT.latex));
    const d = new THREE.Vector3(x, y - 0.16 - 1.98, z), L = d.length(), st = cyl(0.003, 0.003, L, 3);
    st.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate(x / 2, (y - 0.16 + 1.98) / 2, z / 2);
    o.push(P(st, 0xdddddd, 0, MT.plastic));
  }
  return merge(o);
}
function shootGeo() {   // balloon-shooting stall: board of balloons, a table with air guns
  const C = [0xe0302a, 0x2a6ae0, 0xf2c21e, 0x2aa04a, 0xe06ab0, 0xf0f0f0];
  const o = [P(box(0.08, 1.6, 2.4, 0.7, 1.2, 0), 0x2a2a6a), P(box(0.7, 0.05, 2.2, -0.6, 0.85, 0), WOOD), ...legs(0.7, 2.2, 0.83, -0.6, 0, WOOD2)];
  for (let i = 0; i < 6; i++) for (let j = 0; j < 9; j++) if ((i * 7 + j * 3) % 11) o.push(P(new THREE.SphereGeometry(0.075, 10, 7).scale(1, 1.15, 1).translate(0.63, 0.6 + i * 0.22, -1.0 + j * 0.25), C[(i * 3 + j) % 6], 0, MT.latex));
  for (let k = 0; k < 3; k++) o.push(P(box(0.6, 0.05, 0.05, -0.6, 0.9, -0.6 + k * 0.6), 0x3a2a1a));
  o.push(...tarp(-0.95, 0.75, -1.3, 1.3, 2.5, 2.2));
  return merge(o);
}
function trampolineGeo() {
  const o = [P(cyl(1.6, 1.6, 0.06, 20, 0, 0.55, 0), 0x1a3a8a), P(new THREE.TorusGeometry(1.65, 0.07, 5, 24).rotateX(Math.PI / 2).translate(0, 0.55, 0), 0xe0302a)];
  for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; o.push(P(cyl(0.03, 0.03, 2.3, 5, Math.cos(a) * 1.65, 1.15, Math.sin(a) * 1.65), 0x2a6ae0)); }
  o.push(P(new THREE.TorusGeometry(1.65, 0.03, 4, 24).rotateX(Math.PI / 2).translate(0, 2.3, 0), 0x2a6ae0));
  return merge(o);
}
function swingGeo() {   // small kids' merry-go-round
  const C = [0xe0302a, 0x2a6ae0, 0xf2c21e, 0x2aa04a, 0xe06ab0, 0xf07a1a];
  const o = [P(cyl(1.7, 1.7, 0.15, 18, 0, 0.08, 0), 0xb8b0a0), P(cyl(0.08, 0.08, 2.6, 8, 0, 1.3, 0), 0xc0c0c0), P(new THREE.ConeGeometry(1.9, 0.6, 12).translate(0, 2.85, 0), 0xffffff, 1)];
  for (let k = 0; k < 6; k++) {
    const a = k / 6 * Math.PI * 2, x = Math.cos(a) * 1.3, z = Math.sin(a) * 1.3;
    o.push(P(cyl(0.02, 0.02, 2.4, 4, x, 1.4, z), 0xc0c0c0), P(box(0.35, 0.3, 0.55, x, 0.45, z, -a), C[k]));
  }
  return merge(o);
}
// the far LOD: a box and a tarp (tinted), and a stall-sized bulb strip
function farGeo() { return merge([P(box(0.9, 0.9, 2.0, -0.3, 0.45, 0), 0x8a6a4a), P(box(1.6, 0.05, 2.4, -0.2, 2.3, 0), 0xffffff, 1), P(box(0.05, 2.3, 0.05, -0.95, 1.15, 0), BAMBOO)]); }

// bulb string: 11 warm bulbs in holders on a dark flex sagging 2.4 m along z, centred on the origin, and one
// bulb hanging on its wire under the canopy. `glow` = 1 on the glass, 0 on wire and holders ([polish3])
function bulbString() {
  const g = [], sag = (t) => -0.12 * (1 - 4 * t * t);
  const mark = (x, v) => { x = x.toNonIndexed(); x.deleteAttribute('uv'); x.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(x.attributes.position.count).fill(v), 1)); return x; };
  for (let k = 0; k < 11; k++) {
    const t = k / 10 - 0.5, y = sag(t), z = t * 2.4;
    g.push(mark(new THREE.IcosahedronGeometry(0.03, 0).scale(1, 1.2, 1).translate(0, y - 0.055, z), 1));
    g.push(mark(new THREE.CylinderGeometry(0.014, 0.016, 0.035, 5, 1, true).translate(0, y - 0.02, z), 0));
  }
  for (let k = 0; k < 12; k++) {   // the flex between the bulbs
    const t0 = k / 12 - 0.5, t1 = (k + 1) / 12 - 0.5, a = new THREE.Vector3(0, sag(t0), t0 * 2.4), b = new THREE.Vector3(0, sag(t1), t1 * 2.4), d = b.clone().sub(a);
    const c = new THREE.CylinderGeometry(0.004, 0.004, d.length(), 3, 1, true);
    c.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    g.push(mark(c, 0));
  }
  g.push(mark(new THREE.CylinderGeometry(0.004, 0.004, 0.3, 3, 1, true).translate(0.45, -0.17, 0), 0));
  g.push(mark(new THREE.IcosahedronGeometry(0.035, 0).scale(0.8, 1.3, 0.8).translate(0.45, -0.36, 0), 1));   // the one bulb hanging under the canopy
  return merge(g);
}

// ---------------------------------------------------------------- boards (one atlas, one draw call)
const BOARDS = {
  litti: ['लिट्टी चोखा', 'LITTI CHOKHA ₹30'], litti2: ['बिहारी लिट्टी', 'DESI GHEE LITTI'], golgappa: ['गोलगप्पा', 'GOLGAPPA ₹20'],
  puchka: ['पानी पूरी', 'PUCHKA'], chaat: ['चाट भंडार', 'CHAAT CORNER'], tikki: ['आलू टिक्की', 'TIKKI • PAPDI'],
  momos: ['मोमोज', 'VEG MOMOS ₹40'], momos2: ['मोमो', 'STEAM • FRY'], chai: ['चाय', 'CHAI ₹10'], tadka: ['तड़का चाय', 'TADKA DAHI CHAI'],
  kulhad: ['कुल्हड़ चाय', 'KULHAD CHAI ₹15'], bhutta: ['भुट्टा', 'BHUTTA'], chowmein: ['चाउमीन', 'CHOWMEIN • ROLL'],
  fastfood: ['फास्ट फूड', 'FAST FOOD'], eggroll: ['एग रोल', 'EGG ROLL ₹50'], icecream: ['आइसक्रीम', 'ICE CREAM'],
  kulfi: ['मटका कुल्फी', 'KULFI'], ganna: ['गन्ना जूस', 'GANNA JUICE ₹20'], sattu: ['सत्तू शरबत', 'SATTU SHARBAT'],
  coconut: ['नारियल पानी', 'NARIYAL PANI'], jhalmuri: ['झालमुड़ी', 'JHAL MURI'], toys: ['खिलौने', 'TOYS'],
  jeep: ['बच्चों की गाड़ी', 'KIDS RIDE ₹50'], shoot: ['निशानेबाजी', 'BALLOON SHOOT'], rides: ['झूला', 'JHULA ₹30'],
};
const KEYS = Object.keys(BOARDS), COLS = 4, ROWS = 8;
let atlas = null;
function boardAtlas() {
  if (atlas) return atlas;
  const cw = 512, ch = 128, c = document.createElement('canvas'); c.width = cw * COLS; c.height = ch * ROWS;
  const g = c.getContext('2d'), R = rng(404);
  const paints = [['#c8261c', '#ffe25a'], ['#f2c12e', '#9c1a12'], ['#1d4f9c', '#ffffff'], ['#f4efe2', '#c0201a'], ['#14703a', '#fff2a0'], ['#e8641e', '#ffffff'], ['#111111', '#ffd34a'], ['#7a1a5a', '#fff']];
  KEYS.forEach((k, i) => {
    const x = (i % COLS) * cw, y = Math.floor(i / COLS) * ch, [bg, fg] = paints[(i * 5 + 3) % paints.length];
    g.save(); g.beginPath(); g.rect(x, y, cw, ch); g.clip();
    g.fillStyle = bg; g.fillRect(x, y, cw, ch);
    // tin / flex weathering: streaks, specks, a darker edge
    for (let d = 0; d < 260; d++) { g.fillStyle = `rgba(${R() < 0.5 ? '0,0,0' : '255,255,255'},${(R() * 0.07).toFixed(3)})`; g.fillRect(x + R() * cw, y + R() * ch, 1 + R() * 3, 1 + R() * 10); }
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 8; g.strokeRect(x + 4, y + 4, cw - 8, ch - 8);
    g.strokeStyle = fg; g.globalAlpha = 0.7; g.lineWidth = 3; g.strokeRect(x + 12, y + 12, cw - 24, ch - 24); g.globalAlpha = 1;
    g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.translate(x + cw / 2, y + ch / 2); g.rotate((R() - 0.5) * 0.03);
    g.font = 'bold 54px "Kohinoor Devanagari", "ITF Devanagari", "Devanagari MT", "Noto Sans Devanagari", sans-serif';
    g.fillText(BOARDS[k][0], 0, -18, cw - 40);
    g.font = 'bold 30px "Marker Felt", "Chalkboard SE", "Noteworthy", "Comic Sans MS", Arial, sans-serif';
    g.fillText(BOARDS[k][1], 0, 36, cw - 40);
    g.restore();
  });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  atlas = t; return t;
}
const cellOf = (key) => { const i = Math.max(0, KEYS.indexOf(key)); return [(i % COLS) / COLS, 1 - (Math.floor(i / COLS) + 1) / ROWS]; };

function selfieTexture() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 320;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 1024, 320); g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = 'bold 190px "Arial Black", Arial, sans-serif';
  const parts = [['I', '#ffffff', 120], ['♥', '#e0202a', 290], ['PATNA', '#ffffff', 680]];
  for (const [s, col, x] of parts) { g.lineWidth = 14; g.strokeStyle = '#1a1a1a'; g.strokeText(s, x, 150); g.fillStyle = col; g.fillText(s, x, 150); }
  g.font = 'bold 54px Arial, sans-serif'; g.fillStyle = '#ffd34a'; g.fillText('MARINE DRIVE • मरीन ड्राइव', 512, 285);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ---------------------------------------------------------------- [polish3] surface detail
// One shader for every stall part, keyed by the `mt` attribute: chipped and rust-spotted paint with grime
// creeping up from the ground on the tin, brushed and smudged steel, wood grain, tarps with folds, faded
// tops and water stains, scuffed moulded plastic, glossy latex; roughness and metalness per surface.
const C_NOISE = NOISE_GLSL.replace(/\bg(Hash|Noise|Fbm)/g, 'c$1');
function chowSurface(mat) {
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float mt; varying float vMt; varying vec3 vLP; varying vec3 vLN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMt = mt; vLP = position; vLN = normal;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vMt; varying vec3 vLP; varying vec3 vLN;\n' + C_NOISE)
      .replace('#include <map_fragment>', `#include <map_fragment>
        float cR = roughness, cM = metalness, cH = 0.;
        int cid = int(vMt + .5);
        vec3 cp = vLP, an = abs(normalize(vLN));
        vec2 fp = an.x > .5 ? cp.zy : an.y > .5 ? cp.xz : cp.xy;
        float lum = dot(diffuseColor.rgb, vec3(.3, .59, .11));
        float grime = smoothstep(.9, 0., cp.y) * (.5 + .5 * cFbm(fp * 3.1 + 5.));
        if (cid == 0) {          // painted tin / sheet metal / painted wood
          float rust = smoothstep(.8, .95, cNoise(fp * 11.) * .55 + cNoise(fp * 37.) * .45) * (.35 + .65 * smoothstep(.6, .05, cp.y));
          float fade = cFbm(fp * 1.4 + 3.);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * 1.05 + .02, fade * .22);
          diffuseColor.rgb *= 1. - grime * vec3(.38, .42, .5);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .25, .13), rust * .55);
          cR = .48 + .28 * fade + rust * .4; cM = 0.; cH = -rust * .0015;
        } else if (cid == 1) {   // steel and cast iron
          float br = cNoise(vec2(fp.x * 2.3, fp.y * 160.)) * .6 + cNoise(vec2(fp.x * 9., fp.y * 410.)) * .4;
          float smudge = smoothstep(.45, .8, cFbm(fp * 4.5 + 7.));
          bool iron = lum < .1;
          diffuseColor.rgb *= (.86 + .24 * br) * (1. - smudge * .22) * (1. - grime * .3);
          cM = iron ? .35 : .85; cR = iron ? .62 + .2 * smudge : .26 + .3 * smudge + .08 * br;
        } else if (cid == 2) {   // wood and bamboo
          float gr = cNoise(vec2(cp.z * 1.3 + cp.x * .4, (cp.x + cp.y) * 38.)) * .6 + cNoise(vec2(cp.z * 7., (cp.x + cp.y) * 120.)) * .4;
          diffuseColor.rgb *= (.72 + .45 * gr) * (1. - grime * .35);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.7, .66, .6), smoothstep(.5, .8, cFbm(fp * 2. + 9.)) * .6);
          cR = .74 + .16 * gr; cM = 0.; cH = gr * .002;
        } else if (cid == 3) {   // tarpaulin, umbrella and canopy cloth
          float fold = sin(dot(cp.xz, vec2(.9, .45)) * 8. + cNoise(cp.xz * 1.6) * 5.) * .5 + cNoise(cp.xz * 5. + cp.y) * .5;
          float stain = smoothstep(.55, .85, cFbm(cp.xz * 2.1 + cp.y * 3.));
          float fadeT = .1 + .14 * cFbm(cp.xz * .9) + .08 * an.y;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(lum) * 1.08 + .04, fadeT);
          diffuseColor.rgb *= (1. - stain * .28) * (.9 + .14 * fold) * (1. - grime * .25);
          cR = .8 + .12 * stain; cM = 0.; cH = fold * .02 + cNoise(fp * 70.) * .0008;
        } else if (cid == 4) {   // moulded plastic: chairs, tables, jars, bottles
          float sc = smoothstep(.6, .9, cNoise(fp * 18. + 3.));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * .85 + .08, sc * .35) * (1. - grime * .3);
          cR = .36 + .22 * cNoise(fp * 6.) + sc * .2; cM = 0.;
        } else if (cid == 5) {   // rubber
          cR = .9; cM = 0.;
        } else if (cid == 6) {   // food: litti, corn, coconuts, vegetables, clay kulhads
          diffuseColor.rgb *= .82 + .34 * cNoise(cp.xz * 31. + cp.y * 23.);
          cR = .58 + .25 * cNoise(cp.xz * 9.); cM = 0.; cH = cNoise(cp.xz * 60. + cp.y * 40.) * .002;
        } else {                 // latex balloons
          cR = .24; cM = 0.;
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = cR;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = cM;')
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        { vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
          float hx = dFdx(cH), hy = dFdy(cH);
          vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
          float det = dot(dpx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (hx * r1 + hy * r2)); }`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|chowSurf1';
  return mat;
}

// ---------------------------------------------------------------- streaming with a near / far band
// rows share one location list per set: the visibility test runs once per location
function lodStreamer(W) {
  if (W._chowStream) return W._chowStream;
  const sets = [], frustum = new THREE.Frustum(), proj = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const last = new THREE.Vector3(Infinity, 0, Infinity), lastQ = new THREE.Quaternion();
  const api = {
    add(meshes, locs, near, far) {
      const batches = meshes.map((mesh) => {
        mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const extra = Object.values(mesh.geometry.attributes).filter((a) => a.isInstancedBufferAttribute).map((a) => ({ a, src: a.array.slice(), n: a.itemSize }));
        return { mesh, m: mesh.instanceMatrix.array.slice(), c: mesh.instanceColor?.array.slice(), extra };
      });
      for (const b of batches) { b.mesh.count = 0; b.mesh.visible = false; }
      sets.push({ batches, locs, near, far }); last.set(Infinity, 0, Infinity);
    },
    update(camera, force = false) {
      if (!force && camera.position.distanceToSquared(last) < 4 && Math.abs(camera.quaternion.dot(lastQ)) > 0.9995) return;
      last.copy(camera.position); lastQ.copy(camera.quaternion);
      camera.updateMatrixWorld();
      frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const cp = camera.position;
      for (const { batches, locs, near, far } of sets) {
        let n = 0;
        for (let i = 0; i < locs.length; i++) {
          const d2 = locs[i].distanceToSquared(cp);
          if (d2 > far * far || d2 < near * near) continue;
          sphere.center.copy(locs[i]); sphere.radius = 4;
          if (d2 > 30 * 30 && !frustum.intersectsSphere(sphere)) continue;
          for (const b of batches) {
            b.mesh.instanceMatrix.array.set(b.m.subarray(i * 16, i * 16 + 16), n * 16);
            if (b.c) b.mesh.instanceColor.array.set(b.c.subarray(i * 3, i * 3 + 3), n * 3);
            for (const e of b.extra) e.a.array.set(e.src.subarray(i * e.n, i * e.n + e.n), n * e.n);
          }
          n++;
        }
        for (const b of batches) {
          b.mesh.count = n; b.mesh.visible = n > 0; b.mesh.instanceMatrix.needsUpdate = true;
          if (b.mesh.instanceColor) b.mesh.instanceColor.needsUpdate = true;
          for (const e of b.extra) e.a.needsUpdate = true;
        }
      }
    },
  };
  const up0 = W.updateScenery;
  W.updateScenery = (camera, dt, actor) => { up0?.(camera, dt, actor); api.update(camera); };
  W._chowStream = api;
  return api;
}

// ---------------------------------------------------------------- build
// layout.stalls: [{ x, y, z, th, model }] (model 'thela' = the GLB thela, drawn by patna.js installThelas)
// layout.chairs: [{ x, y, z, yaw, table? }]  layout.extras: [{ kind: 'bin'|'jeep'|'balloon'|'shoot'|'trampoline'|'swing'|'selfie', x, y, z, yaw }]
export function buildChowpati(scene, W, layout, quality = {}) {
  const S = lodStreamer(W), o = new THREE.Object3D(), m4 = new THREE.Matrix4(), col = new THREE.Color();
  const near = quality.low ? 110 : 190, far = quality.low ? 380 : 650;
  const bodyMat = tintPatch(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, side: THREE.DoubleSide, emissive: 0xffc890, emissiveIntensity: 0 }), 'chowTint');
  { // at night the stalls are lit by their own bulbs: a faint warm fill in their own colours, only while open
    const tp = bodyMat.onBeforeCompile;
    bodyMat.onBeforeCompile = (sh, r) => { tp(sh, r); sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= vColor;'); };
    chowSurface(bodyMat);   // [polish3]
    waveMaterial(bodyMat, { thela: true });
    W.nightSet.push((n) => { bodyMat.emissiveIntensity = n * 0.1; });
  }
  const R = rng(2025);
  const CANOPY = [0x2a5fb8, 0x2a5fb8, 0xd8352a, 0xf0b81e, 0x2a9a52, 0xf07a1a, 0xece6d8, 0x8a3ad0, 0xd62f7a, 0x2aa0b0];   // blue tarpaulin most common
  const stalls = layout.stalls.filter((s) => s.model && s.model !== 'thela');
  const mat = (st) => { o.position.set(st.x, st.y, st.z); o.rotation.set(0, st.th, 0); o.scale.set(1, 1, 1); o.updateMatrix(); return o.matrix.clone(); };
  const locOf = (st, h = 1.2) => new THREE.Vector3(st.x, st.y + h, st.z);
  const kit = {};
  for (const st of stalls) st.M = mat(st);
  // ---- bodies per type ----
  for (const type of Object.keys(KIT)) {
    const list = stalls.filter((s) => s.model === type); if (!list.length) continue;
    const k = kit[type] ||= KIT[type](); if (!k.g) k.g = merge([...k.geo, ...clutter(type)]);
    const im = new THREE.InstancedMesh(k.g, bodyMat, list.length);
    list.forEach((st, i) => { im.setMatrixAt(i, st.M); im.setColorAt(i, col.set(st.canopy ?? pickR(R, CANOPY)).multiplyScalar(0.8 + R() * 0.2)); });
    im.castShadow = true; im.receiveShadow = true; im.name = 'chowpati ' + type; scene.add(im);
    S.add([im], list.map((s) => locOf(s)), 0, near);
  }
  for (const type of Object.keys(KIT)) if (!kit[type]) kit[type] = KIT[type]();
  const audioStoves = W.stallAudio ||= [];
  for (const st of stalls) {
    const stove = kit[st.model]?.steam;
    if (stove) audioStoves.push(new THREE.Vector3(...stove).applyMatrix4(st.M));
  }
  // ---- far LOD (all stalls incl. GLB thelas get none: those stream themselves) ----
  {
    const im = new THREE.InstancedMesh(farGeo(), bodyMat, stalls.length);
    stalls.forEach((st, i) => { im.setMatrixAt(i, st.M); im.setColorAt(i, col.set(pickR(R, CANOPY)).multiplyScalar(0.85)); });
    im.receiveShadow = true; scene.add(im); S.add([im], stalls.map((s) => locOf(s)), near, far);
  }
  // ---- boards ----
  const shared = [];
  {
    const tex = boardAtlas();
    const g = new THREE.PlaneGeometry(1, 1).rotateY(-Math.PI / 2);
    const cells = new Float32Array(stalls.length * 2);
    const boardMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0 });
    boardMat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aCell;')
        .replace('#include <uv_vertex>', `#include <uv_vertex>\n#ifdef USE_MAP\n vMapUv = vMapUv * vec2(${(1 / COLS).toFixed(5)}, ${(1 / ROWS).toFixed(5)}) + aCell;\n#endif\n#ifdef USE_EMISSIVEMAP\n vEmissiveMapUv = vEmissiveMapUv * vec2(${(1 / COLS).toFixed(5)}, ${(1 / ROWS).toFixed(5)}) + aCell;\n#endif`);
    };
    boardMat.customProgramCacheKey = () => 'chowBoard';
    waveMaterial(boardMat, { thela: true });
    W.nightSet.push((n) => { boardMat.emissiveIntensity = n * 0.32; });   // lit by the stall's own bulbs, not glowing
    const im = new THREE.InstancedMesh(g, boardMat, stalls.length);
    stalls.forEach((st, i) => {
      const k = kit[st.model], [bx, by, bz, bw, bh] = k.board;
      m4.compose(new THREE.Vector3(bx, by, bz), new THREE.Quaternion(), new THREE.Vector3(1, bh, bw));
      im.setMatrixAt(i, st.M.clone().multiply(m4));
      const c = cellOf(st.label || pickR(R, k.labels)); cells[i * 2] = c[0]; cells[i * 2 + 1] = c[1];
    });
    g.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
    im.receiveShadow = true; im.name = 'chowpati boards'; scene.add(im);
    shared.push(im);
  }
  // ---- bulb strings + light pools (night, while the thelas are open) ----
  {
    const bulbMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c4, emissive: 0xffd9a0, emissiveIntensity: 0.1, roughness: 0.4, vertexColors: false });
    bulbMat.onBeforeCompile = (sh) => {   // per-stall bulb colour: instanceColor tints the emission (mostly warm white, a few LED strings)
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float glow; varying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = glow;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;')
        .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= mix(vec3(.05), vec3(1.), vGlow);')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_INSTANCING_COLOR\n totalEmissiveRadiance *= vColor;\n#endif\n totalEmissiveRadiance *= vGlow;');
    };
    bulbMat.customProgramCacheKey = () => 'chowBulb2';
    waveMaterial(bulbMat, { thela: true });
    W.nightSet.push((n) => { bulbMat.emissiveIntensity = 0.1 + n * 4; });
    const im = new THREE.InstancedMesh(bulbString(), bulbMat, stalls.length);
    const LED = [0xff5a3a, 0x4aff7a, 0x5a8aff, 0xffd84a, 0xff6ad0];
    stalls.forEach((st, i) => {
      const [bx, by, bz] = kit[st.model].bulbs; m4.makeTranslation(bx, by, bz);
      im.setMatrixAt(i, st.M.clone().multiply(m4));
      im.setColorAt(i, R() < 0.2 ? col.set(pickR(R, LED)) : col.setRGB(1, 0.92 + R() * 0.08, 0.8 + R() * 0.15));
    });
    im.userData.noReflect = true;
    im.name = 'chowpati bulbs'; scene.add(im);
    // a warm pool on the ground in front of each stall
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,214,160,1)'); gr.addColorStop(0.5, 'rgba(255,190,120,.3)'); gr.addColorStop(1, 'rgba(255,170,90,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    const pm = lightPool(new THREE.CanvasTexture(c), 0xffffff, 6, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    waveMaterial(pm, { thela: true });
    W.nightSet.push((n) => { pm.opacity = n; pm.visible = n > 0.03; });
    const pg = new THREE.PlaneGeometry(5.4, 5.4).rotateX(-Math.PI / 2);
    const pool = new THREE.InstancedMesh(pg, pm, stalls.length);
    stalls.forEach((st, i) => { m4.makeTranslation(-1.2, 0.012, 0); pool.setMatrixAt(i, st.M.clone().multiply(m4)); });
    pool.renderOrder = 2; pool.userData.noReflect = true; pool.name = 'chowpati pools'; scene.add(pool);
    shared.push(pool);
    const locs = stalls.map((s) => locOf(s));
    S.add(shared, locs, 0, near);   // boards and pools share one visibility test
    S.add([im], locs, 0, Math.min(near, 95));
    // point lights borrowed by main.js: one per ~4 stalls
    stalls.forEach((st, i) => { if (i % 4 === 0) { const p = new THREE.Vector3(-0.9, 2.0, 0).applyMatrix4(st.M); W.lampPos.push([p.x, p.y, p.z, 0.35]); } });
  }
  // ---- chairs and tables ----
  const chairs = layout.chairs || [];
  if (chairs.length) {
    const CH = [0xc8201c, 0xc8201c, 0x2050c0, 0xeeeeea, 0x2a8a3a, 0xe0b020];
    const seat = chairs.filter((c) => !c.table), tabs = chairs.filter((c) => c.table);
    for (const [list, geo] of [[seat, chairGeo()], [tabs, tableGeo()]]) {
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(geo, bodyMat, list.length);
      list.forEach((c, i) => { o.position.set(c.x, c.y, c.z); o.rotation.set(0, c.yaw, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, col.set(c.col ?? pickR(R, CH))); });
      im.castShadow = true; im.receiveShadow = true; scene.add(im);
      S.add([im], list.map((c) => new THREE.Vector3(c.x, c.y + 0.5, c.z)), 0, near * 0.75);
    }
  }
  // ---- extras ----
  const GEO = { bin: binGeo, jeep: jeepGeo, balloon: balloonGeo, shoot: shootGeo, trampoline: trampolineGeo, swing: swingGeo };
  const JEEP = [0xd8202a, 0xf2c21e, 0x2a6ae0, 0x2aa04a, 0xf0f0f0, 0xe06ab0];
  for (const kind of Object.keys(GEO)) {
    const list = (layout.extras || []).filter((e) => e.kind === kind); if (!list.length) continue;
    const im = new THREE.InstancedMesh(GEO[kind](), bodyMat, list.length);
    list.forEach((e, i) => { o.position.set(e.x, e.y, e.z); o.rotation.set(0, e.yaw || 0, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); im.setColorAt(i, col.set(kind === 'jeep' ? pickR(R, JEEP) : pickR(R, CANOPY))); });
    im.castShadow = kind !== 'bin'; im.receiveShadow = true; scene.add(im);
    S.add([im], list.map((e) => new THREE.Vector3(e.x, e.y + 1, e.z)), 0, kind === 'balloon' || kind === 'swing' ? near * 1.3 : near);
  }
  // boards for the shooting stalls / rides (single meshes; few of them)
  for (const e of (layout.extras || []).filter((e) => e.label)) {
    const g = new THREE.PlaneGeometry(e.bw || 1.6, e.bh || 0.42).rotateY(-Math.PI / 2);
    const [u0, v0] = cellOf(e.label), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) / COLS, v0 + uv.getY(i) / ROWS);
    o.position.set(e.x, e.y, e.z); o.rotation.set(0, e.yaw || 0, 0); o.updateMatrix();
    g.applyMatrix4(m4.makeTranslation(...(e.bo || [-0.97, 2.0, 0])).premultiply(o.matrix));
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: boardAtlas(), roughness: 0.7 })); scene.add(mesh);
  }
  // ---- selfie point ----
  for (const e of (layout.extras || []).filter((e) => e.kind === 'selfie')) {
    o.position.set(e.x, e.y, e.z); o.rotation.set(0, e.yaw || 0, 0); o.updateMatrix();
    const frame = merge([P(box(0.5, 0.35, 6.4, 0, 0.17, 0), 0x77736d), P(box(0.08, 2.2, 0.1, 0.12, 1.25, -3.1), 0x333333), P(box(0.08, 2.2, 0.1, 0.12, 1.25, 3.1), 0x333333)]).applyMatrix4(o.matrix);
    scene.add(Object.assign(new THREE.Mesh(frame, bodyMat), { castShadow: true, receiveShadow: true }));
    const t = selfieTexture();
    const sm = new THREE.MeshStandardMaterial({ map: t, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.5, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0 });
    waveMaterial(sm); W.nightSet.push((n) => { sm.emissiveIntensity = n * 0.55; });
    const pg = new THREE.PlaneGeometry(6.2, 1.94).rotateY(-Math.PI / 2).translate(0.1, 1.35, 0).applyMatrix4(o.matrix);
    scene.add(Object.assign(new THREE.Mesh(pg, sm), { castShadow: true, name: 'chowpati selfie' }));
    // little bulbs outlining it
    const bulbs = [];
    for (let k = 0; k <= 30; k++) for (const y of [0.4, 2.35]) bulbs.push(new THREE.SphereGeometry(0.03, 5, 3).translate(0.05, y, -3.1 + k * 6.2 / 30).toNonIndexed());
    const bg = merge(bulbs.map((b) => (b.deleteAttribute('uv'), b))).applyMatrix4(o.matrix);
    const bm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe0b0, emissiveIntensity: 0.1 });
    waveMaterial(bm); W.nightSet.push((n) => { bm.emissiveIntensity = 0.1 + n * 4; });
    scene.add(new THREE.Mesh(bg, bm));
    W.addOBB(e.x, e.z, 0.35, 3.2, e.yaw || 0);
  }
  S.update({ position: new THREE.Vector3(1e9, 0, 1e9), quaternion: new THREE.Quaternion(), updateMatrixWorld() {}, projectionMatrix: new THREE.Matrix4(), matrixWorldInverse: new THREE.Matrix4() }, true);
  return { kit };
}

// keeper / customer positions of a stall in world space (crowd)
export const stallLocal = (st, lx, lz) => ({ x: st.x + lx * Math.cos(st.th) + lz * Math.sin(st.th), z: st.z - lx * Math.sin(st.th) + lz * Math.cos(st.th) });
const yawX = (dx, dz) => Math.atan2(-dz, dx);

// ---------------------------------------------------------------- real-map layout
// density along the drive (s = metres from Digha): the chowpati proper Digha -> LCT Ghat, tapering after
export function chowDensity(s) {
  if (s < 120) return 0;
  if (s < 1850) return 1;
  if (s < 5550) return 0.88;
  if (s < 6700) return 0.88 - 0.76 * (s - 5550) / 1150;
  return 0.08;
}
// ctx: { R, rr, PU0, PU1, PY, LEDGE, spawnS, bands, bandU, blocked }
export function layoutChowpati(W, prom, F, ctx) {
  const { PU0, PU1, PY, LEDGE } = ctx, R = rng(5309), rr = (a, b) => a + R() * (b - a);
  const stalls = [], chairs = [], extras = [];
  const BACK = PU1 - LEDGE - 0.12;              // stall back edge, just off the railing ledge
  const UC = BACK - 0.9;                       // stall centre
  const near = (list, s, d) => list.some((q) => Math.abs(q.s - s) < d);
  const free = (s, half) => prom.runAt(s - half) && prom.runAt(s + half) && prom.runAt(s) && !prom.inOpen(s, half + 1.2)
    && !near(prom.lamps, s, half + 0.35) && !near(prom.planters, s, half + 1.6) && !near(prom.benches, s, half + 1.0);
  const addStall = (s, model, half) => {
    const p = F.at(s, UC);
    const st = { x: p.x, z: p.z, y: PY, th: yawX(p.nx, p.nz), s, u: UC, face: p.yaw, kind: 'prom', model, chow: true, half, noBikes: R() > 0.22 };
    st.label = model === 'thela' ? pickR(R, THELA_LABELS) : pickR(R, (kitCache[model] ||= KIT[model]()).labels);
    stalls.push(st); return st;
  };
  const selfieS = 770;
  for (const run of prom.runs) {
    let s = Math.max(run.s0 + 6, 140);
    let lastFood = null, sinceBay = 0, sinceJeep = 60, sinceBin = 0;
    while (s < run.s1 - 6) {
      const d = chowDensity(s);
      if (Math.abs(s - selfieS) < 5) { s = selfieS + 5; continue; }
      if (d <= 0 || R() > d) { s += rr(2.5, 6); continue; }
      // something other than a stall now and then: a seating bay, kids' jeeps, a bin
      if (lastFood && sinceBay > rr(14, 30) && d > 0.5 && free(s + 2.6, 2.6)) {
        const c = s + 2.6;
        for (let t = 0; t < 2; t++) {
          const ts = c - 1.25 + t * 2.5, tu = BACK - 1.0, tp = F.at(ts, tu), ty = Math.atan2(tp.tx, tp.tz);
          chairs.push({ x: tp.x, y: PY, z: tp.z, yaw: ty, table: true, s: ts });
          for (const [ds, du, yy] of [[-0.62, 0, Math.PI / 2], [0.62, 0, -Math.PI / 2], [0, -0.62, 0], [0, 0.62, Math.PI]]) {
            if (du > 0 && R() < 0.5) continue;
            const q = F.at(ts + ds, tu + du);
            chairs.push({ x: q.x, y: PY, z: q.z, yaw: ty + yy + rr(-0.25, 0.25), s: ts + ds, u: tu + du, face: Math.atan2(tp.x - q.x, tp.z - q.z), seat: true });
          }
        }
        { const q = F.at(c, BACK - 1.0); W.addOBB(q.x, q.z, 0.6, 2.2, yawX(q.nx, q.nz)); }
        sinceBay = 0; s += 5.6; continue;
      }
      if (sinceJeep > rr(140, 220) && d > 0.7 && free(s + 2.2, 2.2)) {
        for (let k = 0; k < 3; k++) { const q = F.at(s + 0.8 + k * 1.3, BACK - 0.75 + (k % 2) * 0.15); extras.push({ kind: 'jeep', x: q.x, y: PY, z: q.z, yaw: Math.atan2(-q.nx, -q.nz) + rr(-0.3, 0.3) }); }
        const q = F.at(s + 2.2, BACK - 0.1);
        extras.push({ kind: 'jeepBoard', x: q.x, y: PY, z: q.z, yaw: yawX(q.nx, q.nz), label: 'jeep', bo: [0, 1.1, 0], bw: 1.2, bh: 0.32 });
        sinceJeep = 0; s += 4.6; continue;
      }
      if (sinceBin > 35 && free(s + 0.6, 0.6)) {
        const q = F.at(s + 0.6, BACK - 0.3); extras.push({ kind: 'bin', x: q.x, y: PY, z: q.z, yaw: yawX(q.nx, q.nz) });
        W.addOBB(q.x, q.z, 0.25, 0.55, yawX(q.nx, q.nz)); sinceBin = 0; s += 1.4; continue;
      }
      const model = pickR(R, MIX), k = model === 'thela' ? null : (kitCache[model] ||= KIT[model]());
      const half = model === 'thela' ? 1.25 : k.short ? 1.0 : 1.32;
      if (!free(s + half, half)) { s += 1.2; continue; }
      const st = addStall(s + half, model, half);
      if (model !== 'thela') W.addOBB(...(() => { const q = stallLocal(st, -0.35, 0); return [q.x, q.z]; })(), 0.45, half - 0.05, st.th);
      else W.addOBB(st.x, st.z, 0.82, 1.22, st.th);
      lastFood = FOOD.includes(model) ? st : lastFood;
      const gap = d >= 1 ? rr(0.25, 1.1) : rr(0.6, 4 / Math.max(0.2, d));
      s += half * 2 + gap; sinceBay += half * 2 + gap; sinceJeep += half * 2 + gap; sinceBin += half * 2 + gap;
    }
  }
  // balloon sellers wandering the walk (a staff and the seller, who is a crowd keeper)
  for (let s = 200; s < 6000; s += rr(45, 90)) {
    if (!prom.runAt(s) || prom.inOpen(s, 2) || R() > chowDensity(s) + 0.15) continue;
    const q = F.at(s, PU0 + rr(2.6, 3.4));
    extras.push({ kind: 'balloon', x: q.x, y: PY, z: q.z, yaw: 0, s, u: PU0 + 3.0, seller: true });
  }
  // selfie point a little ahead of the Digha start
  if (prom.runAt(selfieS) && !prom.inOpen(selfieS, 4)) {
    const q = F.at(selfieS, BACK - 0.3);
    extras.push({ kind: 'selfie', x: q.x, y: PY, z: q.z, yaw: yawX(q.nx, q.nz), s: selfieS });
  }
  // ---- beach chowpati on the Digha bank: a row of stalls facing the river, rides and a shooting stall ----
  for (const b of ctx.bands || []) {
    if (!b.stairs?.length) continue;
    const st0 = b.stairs[0];
    for (let s = Math.max(b.s0 + 20, st0.s - 160); s < Math.min(b.s1 - 20, st0.s + 220); ) {
      if (b.stairs.some((q) => Math.abs(q.s - s) < (q === st0 ? 7 : 30))) { s += 3; continue; }
      const [lo, hi] = ctx.bandU(b, s);
      if (hi - lo < 40) { s += 5; continue; }
      const model = pickR(R, MIX.filter((m) => m !== 'thela')), k = kitCache[model] ||= KIT[model](), half = k.short ? 1.0 : 1.32;
      const u = lo + 4.5, p = F.at(s + half, u), y = W.groundAt(p.x, p.z);
      if (ctx.blocked?.(p.x, p.z)) { s += 4; continue; }
      const st = { x: p.x, z: p.z, y, th: yawX(-p.nx, -p.nz), s: s + half, u, face: p.yaw + Math.PI, kind: 'band', band: b, model, chow: true, half, noBikes: true, label: pickR(R, k.labels) };
      stalls.push(st);
      W.addOBB(...(() => { const q = stallLocal(st, -0.35, 0); return [q.x, q.z]; })(), 0.45, half - 0.05, st.th);
      s += half * 2 + rr(0.4, 1.6);
    }
    // kids' corner by the first stairs: trampoline, merry-go-round, a shooting stall
    const [lo] = ctx.bandU(b, st0.s + 30);
    const put = (kind, ds, du, r, extra = {}) => {
      const q = F.at(st0.s + ds, lo + du), y = W.groundAt(q.x, q.z);
      extras.push({ kind, x: q.x, y, z: q.z, yaw: yawX(-q.nx, -q.nz), ...extra }); W.addOBB(q.x, q.z, r, r, 0);
    };
    put('trampoline', 26, 15, 1.75); put('swing', 40, 16, 1.9); put('shoot', 54, 12.5, 1.0, { label: 'shoot' });
    put('trampoline', -34, 15, 1.75); put('swing', -48, 17, 1.9, { label: 'rides', bo: [-1.9, 2.4, 0] });
    for (let k = 0; k < 5; k++) put('jeep', 12 + k * 1.6, 20 + (k % 2), 0.5);
  }
  return { stalls, chairs, extras };
}
const kitCache = {};
const THELA_LABELS = ['LITTI CHOKHA', 'CHAI', 'MOMOS', 'GOLGAPPA', 'BHUTTA', 'CHAAT', 'KULHAD CHAI', 'SATTU SHARBAT', 'PAAN', 'MAGGI', 'ICE GOLA', 'JHAL MURI', 'CHOWMEIN'];   // life.js boards

// ---------------------------------------------------------------- the compact map's market bays
// opts: { bays: [[z0, z1]], x: stall centre x, y: walk height, inGhat(z, pad), taken: z list (existing stalls) }
export function compactChowpati(scene, W, { bays, x = 20.45, y = 0.18, inGhat = () => false, taken = [] } = {}) {
  const R = rng(818), stalls = [], chairs = [];
  const nearTaken = (z, d) => taken.some((t) => Math.abs(t - z) < d);
  for (const [lo, hi] of bays) {
    for (let z = lo; z < hi;) {
      const model = pickR(R, MIX.filter((m) => m !== 'thela')), k = kitCache[model] ||= KIT[model](), half = k.short ? 1.0 : 1.32;
      if (inGhat(z, 6) || nearTaken(z + half, half + 1.6)) { z += 1.5; continue; }
      const st = { x, y, z: z + half, th: 0, model, label: pickR(R, k.labels), s: z + half };
      stalls.push(st); W.addOBB(x - 0.3, z + half, 0.55, half - 0.05);
      W.stallSpots?.push(z + half);
      z += half * 2 + 0.3 + R() * 1.2;
    }
  }
  buildChowpati(scene, W, { stalls, chairs, extras: [] });
  return stalls;
}
