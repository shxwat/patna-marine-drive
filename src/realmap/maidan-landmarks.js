// The landmarks round Gandhi Maidan, rebuilt from their real footprints and from photographs, in place of the
// generic blocks the footprint data would otherwise raise there (landmark-patch.js clears those footprints).
//
// What each model rests on is recorded in LANDMARK_MODELS (shown by the source inspector, key I):
//   verified   taken from a stated source: OSM footprints (ODbL), Google Open Buildings 2.5D heights (CC BY 4.0),
//              Wikipedia facts, and features plainly visible in the Wikimedia Commons photographs listed in
//              CREDITS.md (used as reference only; no photograph is in the game)
//   approx     modelled by eye or by convention where no source gives the measure
// Coordinates: city frame (x north, z east, metres). Each model is built in its own frame (a along its front,
// c out of the front, y up) and turned into place.
import * as THREE from 'three';
import { merge, paint } from '../core/geo.js';
import { stoneLook } from './road-look.js';
import { grillTexture } from '../world/city-atlas.js';

import { LANDMARK_MODELS } from './landmark-patch.js';
export { LANDMARK_MODELS };

const C = (hex) => hex;   // colours below are sRGB hex, read off the photographs
const BUFF = 0xecdcbc, BUFF2 = 0xe0cba6, RED = 0xc4673a, RED2 = 0xab5630, ORANGE = 0xdf7c3c;
const WHITE = 0xefece4, GREEN = 0x1f7a4a, SAFFRON = 0xf07a22, CREAM = 0xe8d9bf, GREY = 0x9a9a96;

// the pieces of one model, by material, built in its local frame
function kit() {
  const parts = { stone: [], render: [], glass: [], metal: [], lattice: [] };
  const add = (kind, g, col) => { parts[kind].push(paint(g, col, {}, true)); return g; };
  const box = (kind, sx, sy, sz, x, y, z, col, ry = 0) => {
    const g = new THREE.BoxGeometry(sx, sy, sz); if (ry) g.rotateY(ry); g.translate(x, y + sy / 2, z); return add(kind, g, col);
  };
  const cyl = (kind, r0, r1, y0, y1, x, z, col, seg = 24, open = false) => {
    const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 1, open); g.translate(x, (y0 + y1) / 2, z); return add(kind, g, col);
  };
  return { parts, add, box, cyl };
}

const MATS = {};
function materials() {
  if (MATS.stone) return MATS;
  MATS.stone = stoneLook({}, { ashlar: 1, grain: 0.42 });
  MATS.render = stoneLook({ roughness: 0.86 }, { ashlar: 0, grain: 0.38 });
  MATS.glass = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.75, envMapIntensity: 1.25, emissive: 0x1a1408, emissiveIntensity: 0 });
  MATS.metal = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.8 });
  MATS.lattice = new THREE.MeshStandardMaterial({ map: grillTexture(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0xf2f2ee, roughness: 0.6, metalness: 0.2 });
  return MATS;
}

function emit(scene, name, k, yaw, x, y, z, extra = {}) {
  const M = materials(), out = [];
  for (const [kind, list] of Object.entries(k.parts)) {
    if (!list.length) continue;
    const g = merge(list); g.rotateY(yaw); g.translate(x, y, z);
    const m = new THREE.Mesh(g, extra[kind] || M[kind]);
    m.name = name + ' ' + kind; m.castShadow = kind !== 'glass'; m.receiveShadow = true;
    scene.add(m); out.push(m);
  }
  return out;
}

// yaw that turns local +a onto the unit vector (ux, uz); local +c then points along (-uz, ux)
const yawFor = (ux, uz) => Math.atan2(-uz, ux);

// a mughal / mauryan arch outline (shape points, counter-clockwise from the right foot): straight jambs to `spring`,
// a horseshoe round head, and `peak` > 0 for the ogee point of the outer trims
function archPts(w, spring, peak = 0, steps = 18) {
  const r = w / 2, pts = [[r, 0], [r, spring]];
  for (let i = 1; i < steps; i++) {
    const t = i / steps, a = t * Math.PI, x = Math.cos(a) * r * (1 + 0.06 * Math.sin(a)), yy = spring + Math.sin(a) * r;
    const pull = peak * Math.pow(Math.max(0, 1 - Math.abs(x) / (r * 0.55)), 2);
    pts.push([x, yy + pull]);
  }
  pts.push([-r, spring], [-r, 0]);
  return pts;
}
const shapeOf = (pts, dx = 0, dy = 0) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x + dx, y + dy)));
const holeOf = (pts, dx = 0, dy = 0) => new THREE.Path(pts.slice().reverse().map(([x, y]) => new THREE.Vector2(x + dx, y + dy)));

// a front elevation with arched openings, extruded through the depth (local c from -d/2 to d/2); the opening
// walls (the arch soffits) take `inner` colour
function pierced(k, kind, w, h, d, y0, holes, col, inner) {
  const pts = [[-w / 2, h], [-w / 2, 0]];
  for (const [hw, spring, dx] of holes.slice().sort((a, b) => a[2] - b[2])) for (const [x, y] of archPts(hw, spring).reverse()) pts.push([x + dx, y]);
  pts.push([w / 2, 0], [w / 2, h]);
  const s = shapeOf(pts.reverse());
  const g = new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false, curveSegments: 4 }).toNonIndexed();
  g.translate(0, y0, -d / 2);
  const p = g.attributes.position, n = g.attributes.normal, colA = new Float32Array(p.count * 3), a = new THREE.Color(col), b = new THREE.Color(inner);
  for (let i = 0; i < p.count; i += 3) {
    // a side face that is not on the outer edge belongs to an opening
    let side = Math.abs(n.getZ(i)) < 0.5, edge = true;
    for (let j = 0; j < 3; j++) { const x = p.getX(i + j), y = p.getY(i + j) - y0; if (!(Math.abs(Math.abs(x) - w / 2) < 0.01 || y < 0.01 || y > h - 0.01)) edge = false; }
    const c = side && !edge ? b : a;
    for (let j = 0; j < 3; j++) colA.set([c.r, c.g, c.b], (i + j) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(colA, 3));
  k.parts[kind].push(g);
}
// the red sandstone trim round an arch on one face (c = face position, out = +1 front, -1 back)
function archTrim(k, hw, spring, dx, y0, c, out, band = 0.75, peak = 1.6) {
  const head = (w, pk) => archPts(w, spring, pk).slice(1, -1), foot = spring - 0.35;
  const o = head(hw + band * 2, peak), i = head(hw, 0).reverse();
  const s = shapeOf([[o[0][0], foot], ...o, [o.at(-1)[0], foot], [i[0][0], foot], ...i, [i.at(-1)[0], foot]], dx, 0);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.16, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, y0, out > 0 ? c : c - 0.16);
  k.add('stone', g, RED);
}

// ---------------------------------------------------------------- Sabhyata Dwar
function sabhyataDwar(scene, W, terrain, flood) {
  const L = LANDMARK_MODELS[0], k = kit();
  const ux = 0.2645, uz = -0.9644, yaw = yawFor(ux, uz);   // long axis of the OSM footprint; the front looks north
  const Wd = 24.6, D = 6.9, P = 1.35, TOP = 23;
  // plinth: three red sandstone steps
  for (let s = 0; s < 3; s++) k.box('stone', Wd + 9 - s * 3, 0.45, D + 9 - s * 3, 0, s * 0.45, 0, s === 2 ? BUFF2 : RED2);
  // the body, pierced by the great central arch and a lower arch in each outer bay
  const holes = [[5.6, 11.2, 0], [2.6, 6.0, -9.9], [2.6, 6.0, 9.9]];
  pierced(k, 'stone', Wd, TOP - P, D, P, holes, BUFF, ORANGE);
  // red trims round the arches, both faces
  for (const out of [1, -1]) {
    const c = out * D / 2;
    archTrim(k, 5.6, 11.2, 0, P, c, out, 0.8, 1.8);
    archTrim(k, 2.6, 6.0, -9.9, P, c, out, 0.55, 1.0);
    archTrim(k, 2.6, 6.0, 9.9, P, c, out, 0.55, 1.0);
    // banded red columns at the jambs, bell capitals
    for (const [x, h] of [[-3.2, 11.2], [3.2, 11.2], [-11.6, 6.0], [-8.2, 6.0], [8.2, 6.0], [11.6, 6.0]]) {
      const cc = c + out * 0.45;
      k.cyl('stone', 0.42, 0.38, P, P + h - 0.7, x, cc, RED, 16);
      for (let y = P + 1.2; y < P + h - 1; y += 1.3) k.cyl('stone', 0.44, 0.44, y, y + 0.09, x, cc, RED2, 16);
      k.cyl('stone', 0.4, 0.62, P + h - 0.7, P + h - 0.15, x, cc, RED, 16);
      k.box('stone', 1.5, 0.25, 1.3, x, P + h - 0.15, cc, BUFF2);
    }
    // inscription panels on the piers, chakra roundels beside the great arch's head
    for (const x of [-9.9, 9.9]) k.box('stone', 3.9, 7.4, 0.12, x, 12.0, c + out * 0.06, RED);
    for (const x of [-5.6, 5.6]) { const g = new THREE.CylinderGeometry(0.95, 0.95, 0.14, 28); g.rotateX(Math.PI / 2); g.translate(x, 20.6, c + out * 0.07); k.add('stone', g, RED); }
    // cornice over the outer bays (at the side arches' top) and under the attic
    for (const x of [-9.9, 9.9]) k.box('stone', 4.9, 0.55, 0.5, x, P + 9.6, c + out * 0.25, RED);
    k.box('stone', Wd + 0.8, 0.7, 0.6, 0, TOP - 0.7, c + out * 0.3, RED);
  }
  // attic, its cornice, the smaller upper attic, the stupa dome and the lion capital
  k.box('stone', Wd - 0.6, 3.1, D - 0.4, 0, TOP, 0, BUFF);
  k.box('stone', Wd + 0.4, 0.55, D + 0.5, 0, TOP + 3.1, 0, RED);
  k.box('stone', 9.5, 2.0, 5.2, 0, TOP + 3.65, 0, BUFF);
  k.box('stone', 10.1, 0.4, 5.8, 0, TOP + 5.65, 0, RED);
  const prof = []; for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI / 2; prof.push(new THREE.Vector2(Math.max(0.01, 2.5 * Math.cos(a)), 2.4 * Math.sin(a))); }
  const dome = new THREE.LatheGeometry(prof, 32); dome.translate(0, TOP + 6.05, 0); k.add('stone', dome, 0xd9a97c);
  k.cyl('metal', 0.55, 0.45, TOP + 8.4, TOP + 9.0, 0, 0, 0xb08d57, 16);
  for (let q = 0; q < 4; q++) { const a = q * Math.PI / 2; k.box('metal', 0.5, 0.95, 0.8, Math.cos(a) * 0.32, TOP + 9.0, Math.sin(a) * 0.32, 0xb08d57, a); }
  k.cyl('metal', 0.18, 0.05, TOP + 9.9, TOP + 10.3, 0, 0, 0xb08d57, 10);
  const y = terrain.at(L.x, L.z) - 0.05;
  const meshes = emit(scene, 'Sabhyata Dwar', k, yaw, L.x, y, L.z);
  // the Megasthenes inscription (as photographed, right pier of the north face)
  const t = inscription(['"पाटलीपुत्र का वैभव एवं', 'ऐश्वर्य पर्सियन साम्राज्य', 'के महान शहरों सुसा एवं', 'इकबताना से कहीं बढ़कर', 'है।"', '- मेगास्थनीज']);
  const pl = new THREE.PlaneGeometry(3.5, 6.6); pl.translate(9.9, y + 12.0 + 3.7, D / 2 + 0.13); pl.rotateY(yaw); pl.translate(L.x, 0, L.z);
  const panel = new THREE.Mesh(pl, new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.7 }));
  panel.name = 'Sabhyata Dwar inscription'; scene.add(panel);
  // colliders: the two pier masses each side of the great arch, and the outer piers
  const cy = Math.cos(yaw), sy = Math.sin(yaw), at = (a) => [L.x + a * cy, L.z - a * sy];
  for (const [a, hw] of [[-5.7, 2.9], [5.7, 2.9], [-11.75, 0.55], [11.75, 0.55]]) { const [px, pz] = at(a); W.addOBB(px, pz, hw, D / 2, yaw); }
  // floodlights round the plinth
  for (const [a, c] of [[-14, 9], [14, 9], [-14, -9], [14, -9]]) { const [px, pz] = [L.x + a * cy + c * sy, L.z - a * sy + c * cy]; flood.push([px, y + 0.6, pz, 3.6]); }
  return meshes;
}

function inscription(lines) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 960;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(0,0,0,0)'; g.fillRect(0, 0, 512, 960);
  g.fillStyle = '#f4ecdc'; g.textAlign = 'center'; g.textBaseline = 'middle';
  lines.forEach((ln, i) => { g.font = (i === lines.length - 1 ? 'bold 46px ' : '46px ') + '"Kohinoor Devanagari", "Noto Sans Devanagari", serif'; g.fillText(ln, 256, 110 + i * 120); });
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// a repeating facade texture: `bays` x `floors` cells per tile, drawn by `cell`
function facadeTexture(key, w, h, draw) {
  if (MATS[key]) return MATS[key];
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  return (MATS[key] = t);
}
// walls round a footprint ring (world coordinates) from y0 to y1, uv in tiles of (tw m, th m)
function walls(ring, y0, y1, tw, th, list, col = 0xffffff, out = 0, yb = y0) {
  let s = 0, area = 0;
  for (let i = 0; i < ring.length; i++) { const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length]; area += ax * bz - bx * az; }
  const sgn = area > 0 ? 1 : -1;
  for (let i = 0; i < ring.length; i++) {
    const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], L = Math.hypot(bx - ax, bz - az); if (L < 0.2) continue;
    // outward normal of a ring wound counter-clockwise in (x, z) is (dz, -dx) / L
    const nx = sgn * (bz - az) / L, nz = -sgn * (bx - ax) / L, ox = nx * out, oz = nz * out;
    const g = new THREE.BufferGeometry();
    const P = [ax + ox, y0, az + oz, bx + ox, y0, bz + oz, bx + ox, y1, bz + oz, ax + ox, y0, az + oz, bx + ox, y1, bz + oz, ax + ox, y1, az + oz];
    const u0 = s / tw, u1 = (s + L) / tw, v0 = (y0 - yb) / th, v1 = (y1 - yb) / th;
    const U = [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1];
    // keep the triangles facing out
    const flip = sgn > 0;   // (A0, B0, B1) faces inward on a counter-clockwise ring
    g.setAttribute('position', new THREE.Float32BufferAttribute(flip ? reorder(P, 3) : P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(flip ? reorder(U, 2) : U, 2));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(Array(6).fill([nx, 0, nz]).flat(), 3));
    list.push(paint(g, col, {}, true));
    s += L;
  }
}
const reorder = (a, k) => { const o = []; for (const t of [[0, 2, 1], [3, 5, 4]]) for (const i of t) o.push(...a.slice(i * k, i * k + k)); return o; };
function roof(ring, y, list, col) {
  const s = new THREE.Shape(ring.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ShapeGeometry(s); g.rotateX(-Math.PI / 2); g.translate(0, y, 0);
  list.push(paint(g, col, {}, true));
}

// ---------------------------------------------------------------- Biscomaun Bhawan
const BISCOMAUN = [[-286.8, 68.6], [-286.1, 85.2], [-293.5, 102.3], [-307.1, 100.7], [-313.8, 99.5], [-327.0, 95.1], [-327.0, 79.2], [-320.2, 62.3], [-306.0, 61.4], [-299.5, 62.8]];
function biscomaun(scene, W, terrain, night) {
  const L = LANDMARK_MODELS[1], g0 = terrain.at(L.x, L.z) - 0.1, M = materials();
  const FH = 3.25, OFFICE = 14, slabTop = g0 + 0.6 + OFFICE * FH;
  // office floors: white render, a row of small windows per floor with AC units in some (4 bays x 2 floors a tile)
  const officeMap = facadeTexture('bisc', 512, 512, (g, w, h) => {
    g.fillStyle = '#f1efe9'; g.fillRect(0, 0, w, h);
    for (let f = 0; f < 2; f++) for (let b = 0; b < 4; b++) {
      const x0 = b * 128 + 40, y0 = f * 256 + 70;
      g.fillStyle = '#d9d6cf'; g.fillRect(x0 - 6, y0 + 112, 60, 10);           // sill
      g.fillStyle = '#2e3a40'; g.fillRect(x0, y0, 48, 110);                     // glass
      g.fillStyle = '#566168'; g.fillRect(x0 + 22, y0, 4, 110); g.fillRect(x0, y0 + 52, 48, 4);
      if ((f * 4 + b) % 3 === 1) { g.fillStyle = '#e6e6e2'; g.fillRect(x0 + 56, y0 + 70, 40, 28); g.fillStyle = '#9aa0a2'; g.fillRect(x0 + 60, y0 + 76, 32, 3); g.fillRect(x0 + 60, y0 + 84, 32, 3); }
      g.fillStyle = 'rgba(90,80,70,0.10)'; g.fillRect(x0 + 10, y0 + 122, 26, 70);   // a little staining under the sill
    }
  });
  const office = [], render = [], glass = [], metal = [];
  walls(BISCOMAUN, g0 + 0.6, slabTop, 4 * 2.6, 2 * FH, office, 0xffffff, 0, g0 + 0.6);
  walls(BISCOMAUN, g0 - 0.4, g0 + 0.6, 4, 4, render, 0xcfc8bb, 0.05);                       // plinth
  // the arcade storey under the roof between two green bands: a row of small arches
  const arcMap = facadeTexture('biscArc', 256, 256, (g, w, h) => {
    g.fillStyle = '#f4f2ec'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#26302f';
    for (let b = 0; b < 2; b++) { const x = b * 128 + 26; g.beginPath(); g.moveTo(x, 230); g.lineTo(x, 110); g.arc(x + 38, 110, 38, Math.PI, 0); g.lineTo(x + 76, 230); g.closePath(); g.fill(); }
  });
  const arc = [];
  const band = (y0, y1, out, col) => walls(BISCOMAUN, y0, y1, 4, 4, render, col, out);
  band(slabTop, slabTop + 1.0, 0.55, GREEN); roof(scale(BISCOMAUN, 0.55), slabTop + 1.0, render, GREEN);
  walls(BISCOMAUN, slabTop + 1.0, slabTop + 4.2, 3.0, 3.2, arc);
  band(slabTop + 4.2, slabTop + 5.2, 0.55, GREEN);
  roof(scale(BISCOMAUN, 0.55), slabTop + 5.2, render, 0xdcd8cf);
  const k = kit();
  // service core rising past the roof on the west side
  const cx = -306, cz = 63.5;
  k.box('render', 9, slabTop + 9.5 - g0, 6.5, cx - L.x, 0, cz - L.z, WHITE);
  // revolving restaurant: white floor plate, glazed drum, white fascia; then the tricolour crown
  const r0 = slabTop + 5.2 - g0;
  k.cyl('render', 13.6, 13.6, r0, r0 + 1.2, 0, 0, WHITE, 48);
  k.cyl('glass', 12.2, 12.2, r0 + 1.2, r0 + 4.3, 0, 0, 0x3d6f73, 48);
  for (let q = 0; q < 24; q++) { const a = q / 24 * Math.PI * 2; k.box('render', 0.25, 3.1, 0.25, Math.cos(a) * 12.3, r0 + 1.2, Math.sin(a) * 12.3, WHITE, -a); }
  k.cyl('render', 13.2, 13.2, r0 + 4.3, r0 + 5.4, 0, 0, WHITE, 48);
  k.cyl('render', 11.8, 11.8, r0 + 5.4, r0 + 5.6, 0, 0, 0xd7d3ca, 48);
  const c0 = r0 + 5.6;
  k.cyl('render', 8.2, 8.2, c0, c0 + 1.3, 0, 0, GREEN, 40);
  k.cyl('render', 8.2, 8.2, c0 + 1.3, c0 + 2.5, 0, 0, WHITE, 40);
  for (let q = 0; q < 40; q++) { const a = q / 40 * Math.PI * 2; k.box('render', 0.75, 1.7 + (q % 2) * 0.5, 0.3, Math.cos(a) * 8.1, c0 + 2.5, Math.sin(a) * 8.1, SAFFRON, -a); }
  k.cyl('render', 7.9, 7.9, c0 + 2.5, c0 + 3.0, 0, 0, SAFFRON, 40);
  for (const [ax, az, h] of [[2.5, 1.5, 9], [-2, -2.5, 7.5], [0.5, -4, 5.5]]) k.cyl('metal', 0.07, 0.12, c0 + 3, c0 + 3 + h, ax, az, 0x8d9295, 6);
  emit(scene, 'Biscomaun Bhawan', k, 0, L.x, g0, L.z);
  const mk = (list, mat, name) => { const m = new THREE.Mesh(merge(list), mat); m.name = name; m.castShadow = m.receiveShadow = true; scene.add(m); return m; };
  mk(office, stoneLook({ map: officeMap, roughness: 0.84 }, { grain: 0.3, streaks: 1 }), 'Biscomaun Bhawan facade');
  mk(arc, stoneLook({ map: arcMap, roughness: 0.84 }, { grain: 0.3, streaks: 0 }), 'Biscomaun Bhawan arcade');
  mk(render, M.render, 'Biscomaun Bhawan bands');
  night.push((n) => { M.glass.emissiveIntensity = n * 1.6; });
  W.addOBB(L.x, L.z, 20, 20, 0);
}
function scale(ring, grow) {
  let cx = 0, cz = 0; for (const [x, z] of ring) { cx += x; cz += z; } cx /= ring.length; cz /= ring.length;
  return ring.map(([x, z]) => { const d = Math.hypot(x - cx, z - cz) || 1; return [x + (x - cx) / d * grow, z + (z - cz) / d * grow]; });
}

// ---------------------------------------------------------------- Gyan Bhawan
const GYAN = [[148.1, 300.7], [150.0, 293.8], [180.0, 302.1], [162.0, 367.3], [158.0, 365.0], [155.2, 370.0], [137.3, 365.5], [139.3, 357.3], [92.9, 345.7], [91.3, 352.0], [74.8, 347.9], [76.6, 340.8], [50.1, 334.2], [54.8, 315.3], [48.0, 313.6], [51.8, 298.5], [56.7, 298.5], [61.8, 278.0], [106.1, 289.1], [107.4, 283.8], [124.8, 288.2], [124.8, 294.3]];
function gyanBhawan(scene, W, terrain, night) {
  const L = LANDMARK_MODELS[2], g0 = terrain.at(L.x, L.z) - 0.1, H = 22.5, M = materials();
  const render = [], glass = [];
  walls(GYAN, g0, g0 + H, 4, 4, render, CREAM);
  walls(GYAN, g0 + H, g0 + H + 1.1, 4, 4, render, 0xf3ede0, 0.25);
  roof(GYAN, g0 + H + 0.05, render, 0xa8a398);   // weathered concrete terrace inside the 1.05 m parapet
  // blue curtain glazing over the middle of every long wall, standing just proud of it
  let area = 0; for (let i = 0; i < GYAN.length; i++) { const [ax, az] = GYAN[i], [bx, bz] = GYAN[(i + 1) % GYAN.length]; area += ax * bz - bx * az; }
  const sgn = area > 0 ? 1 : -1;
  for (let i = 0; i < GYAN.length; i++) {
    const [ax, az] = GYAN[i], [bx, bz] = GYAN[(i + 1) % GYAN.length], Lg = Math.hypot(bx - ax, bz - az); if (Lg < 18) continue;
    const nx = sgn * (bz - az) / Lg, nz = -sgn * (bx - ax) / Lg;
    for (const [t0, t1] of [[0.12, 0.44], [0.56, 0.88]]) {
      const seg = [[ax + (bx - ax) * t0 + nx * 0.3, az + (bz - az) * t0 + nz * 0.3], [ax + (bx - ax) * t1 + nx * 0.3, az + (bz - az) * t1 + nz * 0.3]];
      const g = new THREE.BufferGeometry(), y0 = g0 + 3.4, y1 = g0 + H - 1.2, [[px, pz], [qx, qz]] = seg;
      const P = sgn < 0 ? [px, y0, pz, qx, y0, qz, qx, y1, qz, px, y0, pz, qx, y1, qz, px, y1, pz] : [px, y0, pz, qx, y1, qz, qx, y0, qz, px, y0, pz, px, y1, pz, qx, y1, qz];
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
      g.setAttribute('normal', new THREE.Float32BufferAttribute(Array(6).fill([nx, 0, nz]).flat(), 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(Array(12).fill(0), 2));
      glass.push(paint(g, 0x4d86b8, {}, true));
      // mullions
      for (let t = 0; t <= 1.0001; t += 1 / 8) {
        const x = px + (qx - px) * t + nx * 0.08, z = pz + (qz - pz) * t + nz * 0.08, m = new THREE.BoxGeometry(0.16, y1 - y0, 0.16);
        m.translate(x, (y0 + y1) / 2, z); render.push(paint(m, 0xe9e6df, {}, true));
      }
    }
  }
  const m1 = new THREE.Mesh(merge(render), M.render); m1.castShadow = m1.receiveShadow = true; m1.name = 'Gyan Bhawan'; scene.add(m1);
  const m2 = new THREE.Mesh(merge(glass), M.glass); m2.receiveShadow = true; m2.name = 'Gyan Bhawan glazing'; scene.add(m2);
  // the curved white canopy over the roof, ends swept up, on slender white posts (main block, long axis ~ x)
  const k = kit(), ux = 0.9699, uz = 0.2434, yaw = yawFor(ux, uz), cx = 95, cz = 316;
  const span = 46, wide = 16, seg = 24, pos = [], nor = [], uv = [], idx = [];
  for (let i = 0; i <= seg; i++) for (let j = 0; j <= 4; j++) {
    const a = (i / seg - 0.5) * span, c = (j / 4 - 0.5) * wide, y = H + 4.4 + 0.012 * a * a;
    pos.push(a, y, c); nor.push(-0.024 * a, 1, 0); uv.push(i / seg * 9, j / 4 * 3);
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < 4; j++) { const q = i * 5 + j; idx.push(q, q + 1, q + 5, q + 1, q + 6, q + 5); }
  const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cg.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); cg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); cg.setIndex(idx);
  k.parts.lattice.push(cg.toNonIndexed());
  for (const a of [-20, -10, 0, 10, 20]) for (const c of [-7.5, 7.5]) k.cyl('render', 0.22, 0.22, H + 1.1, H + 4.4 + 0.012 * a * a, a, c, WHITE, 10);
  for (const c of [-8, 8]) for (let i = 0; i < seg; i++) {
    const a0 = (i / seg - 0.5) * span, a1 = ((i + 1) / seg - 0.5) * span, y0 = H + 4.4 + 0.012 * a0 * a0, y1 = H + 4.4 + 0.012 * a1 * a1;
    const b = new THREE.BoxGeometry(Math.hypot(a1 - a0, y1 - y0), 0.45, 0.35); b.rotateZ(Math.atan2(y1 - y0, a1 - a0)); b.translate((a0 + a1) / 2, (y0 + y1) / 2, c); k.add('render', b, WHITE);
  }
  emit(scene, 'Gyan Bhawan canopy', k, yaw, cx, g0, cz);
  // ज्ञान भवन lettering (as photographed) over the north glazing
  const t = letters('ज्ञान भवन');
  const pl = new THREE.PlaneGeometry(9, 2.2); pl.rotateY(yawFor(ux, uz) + Math.PI / 2);
  pl.translate(172.1, g0 + H - 3, 333.0);
  const sign = new THREE.Mesh(pl, new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: 0.4, metalness: 0.6, color: 0xd9b66a })); sign.name = 'Gyan Bhawan lettering'; scene.add(sign);
  for (const [x, z, hw, hl, yw] of [[87, 312, 34, 18, Math.atan2(ux, uz)], [151, 330, 12, 34, Math.atan2(ux, uz)]]) W.addOBB(x, z, hw, hl, yw);
}
function letters(text) {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 170px "Kohinoor Devanagari", "Noto Sans Devanagari", serif';
  g.fillText(text, 512, 135);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}

// ---------------------------------------------------------------- Bapu Sabhagar (approximate form)
function bapuSabhagar(scene, W, terrain) {
  const L = LANDMARK_MODELS[3], g0 = terrain.at(L.x, L.z) - 0.1, k = kit(), R = 51.5, H = 22;
  k.cyl('stone', R + 1.6, R + 1.6, -0.4, 1.1, 0, 0, RED2, 96);                // podium
  k.cyl('render', R - 0.6, R - 0.6, 1.1, 5.0, 0, 0, BUFF2, 96);               // entrance storey
  k.cyl('glass', R - 1.4, R - 1.4, 5.0, 15.6, 0, 0, 0x5d7f8c, 96);            // glazed band
  for (let q = 0; q < 96; q++) { const a = q / 96 * Math.PI * 2; k.box('stone', 0.7, 10.6, 1.4, Math.cos(a) * (R - 0.6), 5.0, Math.sin(a) * (R - 0.6), BUFF, -a); }   // fins
  k.cyl('stone', R + 0.6, R + 0.6, 15.6, 17.8, 0, 0, BUFF, 96);               // fascia
  k.cyl('stone', R + 0.9, R + 0.9, 17.8, 18.3, 0, 0, RED, 96);
  const prof = []; for (let i = 0; i <= 14; i++) { const t = i / 14; prof.push(new THREE.Vector2(Math.max(0.01, (R + 0.2) * Math.cos(t * Math.PI / 2)), 18.3 + (H - 18.3) * Math.sin(t * Math.PI / 2))); }
  const dome = new THREE.LatheGeometry(prof, 96); k.add('metal', dome, 0xb9bcbc);
  // entrance canopy facing the maidan (south)
  k.box('render', 4.0, 0.6, 26, -R - 4, 6.4, 0, WHITE);
  for (const c of [-11, -4, 4, 11]) k.cyl('render', 0.35, 0.35, 1.1, 6.4, -R - 5.5, c, WHITE, 12);
  emit(scene, 'Bapu Sabhagar', k, 0, L.x, g0, L.z);
  for (const yw of [0, Math.PI / 4]) W.addOBB(L.x, L.z, R * 0.92, R * 0.92, yw);
}

// ---------------------------------------------------------------- Shri Krishna Memorial Hall
function skMemorial(scene, W, terrain) {
  const L = LANDMARK_MODELS[4], g0 = terrain.at(L.x, L.z) - 0.1, k = kit();
  // the hall: a low drum under a broad shallow dome that dominates the view (Commons photograph)
  k.cyl('render', 24, 24, 0, 5.4, 0, 0, 0xe9e8e3, 64);
  const prof = []; for (let i = 0; i <= 16; i++) { const t = i / 16; prof.push(new THREE.Vector2(Math.max(0.01, 24.8 * Math.cos(t * Math.PI / 2)), 5.4 + 9.6 * Math.sin(t * Math.PI / 2))); }
  k.add('render', new THREE.LatheGeometry(prof, 72), 0xf2f1ec);
  // a ring of vaulted entrance hoods round its foot: short concrete barrel vaults running out from the drum, each
  // lip flared up and out, the outer end carried on two slender posts
  const N = 20, HR = 2.5, IN = 23.2, OUT = 30.0, SPR = 3.4, T = 0.16;
  for (let q = 0; q < N; q++) {
    const am = (q + 0.5) / N * Math.PI * 2, ca = Math.cos(am), sa = Math.sin(am);
    const pos = [], steps = 16, rs = 8;
    const at = (i, j, off) => {
      const th = Math.PI * i / steps, f = j / rs, flare = 1 + 0.22 * f * f, lift = 1.1 * f * f;
      const rr = (HR - off) * flare, r = IN + (OUT - IN) * f + (f === 1 ? 0.4 * Math.sin(th) : 0);
      const lat = Math.cos(th) * rr, y = SPR + Math.sin(th) * rr * 0.9 + lift;
      return [ca * r - sa * lat, y, sa * r + ca * lat];
    };
    // outer and inner skins of the shell, plus the lip that closes them at the open end
    const quad = (A, B, Cc, D) => pos.push(...A, ...B, ...Cc, ...A, ...Cc, ...D);
    for (let i = 0; i < steps; i++) for (let j = 0; j < rs; j++) {
      quad(at(i, j, 0), at(i + 1, j, 0), at(i + 1, j + 1, 0), at(i, j + 1, 0));
      quad(at(i, j, T), at(i, j + 1, T), at(i + 1, j + 1, T), at(i + 1, j, T));
    }
    for (let i = 0; i < steps; i++) quad(at(i, rs, 0), at(i, rs, T), at(i + 1, rs, T), at(i + 1, rs, 0));
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    // every face turned to look away from the vault's own axis (outer skin, lip) or toward it (inner skin)
    const p = g.attributes.position, v = [0, 1, 2].map(() => new THREE.Vector3()), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (let t = 0; t < p.count; t += 3) {
      v.forEach((w, m) => w.fromBufferAttribute(p, t + m));
      const n = e1.subVectors(v[1], v[0]).cross(e2.subVectors(v[2], v[0]));
      const cx = (v[0].x + v[1].x + v[2].x) / 3, cy = (v[0].y + v[1].y + v[2].y) / 3, cz = (v[0].z + v[1].z + v[2].z) / 3;
      const along = cx * ca + cz * sa, ax = ca * along, az = sa * along;           // nearest point on the vault axis (plan)
      const rx = cx - ax, ry = cy - SPR, rz = cz - az, rl = Math.hypot(rx, ry, rz);
      const isInner = t < steps * rs * 12 && Math.floor(t / 6) % 2 === 1;
      const lip = t >= steps * rs * 12;
      const want = lip ? (n.x * ca + n.z * sa) : (rx * n.x + ry * n.y + rz * n.z) / (rl || 1) * (isInner ? -1 : 1);
      if (want < 0) { p.setXYZ(t + 1, v[2].x, v[2].y, v[2].z); p.setXYZ(t + 2, v[1].x, v[1].y, v[1].z); }
    }
    g.computeVertexNormals();
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(p.count * 2), 2));
    k.add('render', g, 0xf4f3ef);
    for (const sd of [-1, 1]) {
      const lat = sd * (HR * 1.19 - 0.15), r = OUT - 0.4;
      k.cyl('render', 0.22, 0.2, 0, SPR + 1.0, ca * r - sa * lat, sa * r + ca * lat, WHITE, 10);
    }
  }
  emit(scene, 'Shri Krishna Memorial Hall', k, 0, L.x, g0, L.z);
  for (const yw of [0, Math.PI / 4]) W.addOBB(L.x, L.z, 23, 23, yw);
  // the posts of the hoods
  for (let q = 0; q < N; q++) {
    const am = (q + 0.5) / N * Math.PI * 2, ca = Math.cos(am), sa = Math.sin(am);
    for (const sd of [-1, 1]) { const lat = sd * (HR * 1.19 - 0.15), r = OUT - 0.4; W.addOBB(L.x + ca * r - sa * lat, L.z + sa * r + ca * lat, 0.25, 0.25, 0); }
  }
}

// ---------------------------------------------------------------- Kargil Chowk
function kargilChowk(scene, W, terrain, flood) {
  const L = LANDMARK_MODELS[5], g0 = terrain.at(L.x, L.z) - 0.05, k = kit(), R = 18.8;
  // kerb of alternating black and white blocks, the red panel wall with striped bollards, the inner railing
  const n = 64;
  for (let q = 0; q < n; q++) {
    const a = (q + 0.5) / n * Math.PI * 2, x = Math.cos(a) * R, z = Math.sin(a) * R, len = 2 * Math.PI * R / n;
    k.box('render', 0.45, 0.32, len * 0.98, x, 0, z, q % 2 ? 0x1c1c1c : 0xf0f0ea, -a);
  }
  const RP = R - 1.2, posts = 24;
  for (let q = 0; q < posts; q++) {
    const a = q / posts * Math.PI * 2, x = Math.cos(a) * RP, z = Math.sin(a) * RP;
    for (let s = 0; s < 4; s++) k.box('render', 0.42, 0.25, 0.42, x, 0.3 + s * 0.25, z, s % 2 ? 0xf0f0ea : 0x1c1c1c, -a);
    const b = (q + 0.5) / posts * Math.PI * 2, len = 2 * Math.PI * RP / posts;
    k.box('render', 0.18, 0.75, len - 0.5, Math.cos(b) * RP, 0.3, Math.sin(b) * RP, 0xc22a2a, -b);
  }
  // chhatri: two white steps, four slender columns, cusped arches, chhajja, drum, dome and finial
  k.cyl('render', 5.2, 5.4, 0, 0.6, 0, 0, 0xeceae4, 32); k.cyl('render', 4.3, 4.4, 0.6, 1.3, 0, 0, 0xf2f0ea, 32);
  const S = 2.35, CH = 7.4, base = 1.3;
  for (const [x, z] of [[S, S], [S, -S], [-S, S], [-S, -S]]) {
    k.box('render', 0.8, 0.5, 0.8, x, base, z, WHITE);
    k.cyl('render', 0.26, 0.3, base + 0.5, base + CH - 0.6, x, z, 0xf4f2ec, 16);
    k.cyl('render', 0.42, 0.3, base + CH - 0.6, base + CH, x, z, 0xf4f2ec, 16);
  }
  for (let side = 0; side < 4; side++) {
    const yaw = side * Math.PI / 2, s = shapeOf([[S, 0], [S, 1.9], [-S, 1.9], [-S, 0], ...cusped(2 * S - 0.6, 0).reverse()]);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.36, bevelEnabled: false, curveSegments: 3 });
    g.translate(0, base + CH - 1.9, S - 0.18); g.rotateY(yaw); k.add('render', g, 0xf4f2ec);
  }
  const top = base + CH;
  k.box('render', 2 * S + 1.0, 0.35, 2 * S + 1.0, 0, top, 0, 0xeeece6);
  const ch = new THREE.CylinderGeometry(3.0, 3.9, 0.35, 4, 1); ch.rotateY(Math.PI / 4); ch.translate(0, top + 0.52, 0); k.add('render', ch, 0xe8e6df);
  k.cyl('render', 2.25, 2.25, top + 0.7, top + 1.5, 0, 0, 0xf2f0ea, 32);
  const prof = []; for (let i = 0; i <= 12; i++) { const t = i / 12; prof.push(new THREE.Vector2(Math.max(0.01, 2.35 * Math.cos(t * Math.PI / 2) * (1 + 0.08 * Math.sin(t * Math.PI))), top + 1.5 + 2.3 * Math.sin(t * Math.PI / 2))); }
  k.add('render', new THREE.LatheGeometry(prof, 32), 0xf2f0ea);
  k.cyl('render', 0.2, 0.35, top + 3.75, top + 4.3, 0, 0, 0xe0ddd5, 12); k.cyl('metal', 0.04, 0.14, top + 4.3, top + 5.1, 0, 0, 0xb59a5a, 8);
  emit(scene, 'Kargil Chowk', k, 0, L.x, g0, L.z);
  // the railing round the lawn
  const rail = [];
  const RR = RP - 1.0, segs = 40;
  for (let q = 0; q < segs; q++) {
    const a0 = q / segs * Math.PI * 2, a1 = (q + 1) / segs * Math.PI * 2;
    const g = new THREE.BufferGeometry(), y0 = g0 + 0.3, y1 = g0 + 1.35;
    const [ax, az, bx, bz] = [L.x + Math.cos(a0) * RR, L.z + Math.sin(a0) * RR, L.x + Math.cos(a1) * RR, L.z + Math.sin(a1) * RR];
    g.setAttribute('position', new THREE.Float32BufferAttribute([ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az], 3));
    const L2 = Math.hypot(bx - ax, bz - az);
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, L2, 0, L2, 1, 0, 0, L2, 1, 0, 1], 2));
    g.computeVertexNormals(); rail.push(g);
  }
  const rm = new THREE.Mesh(merge(rail), new THREE.MeshStandardMaterial({ map: grillTexture(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0x2b2b2b, roughness: 0.5, metalness: 0.5 }));
  rm.name = 'Kargil Chowk railing'; scene.add(rm);
  W.addOBB(L.x, L.z, R - 0.6, R - 0.6, 0); W.addOBB(L.x, L.z, R - 0.6, R - 0.6, Math.PI / 4);
  for (const a of [0.6, 2.2, 3.8, 5.4]) flood.push([L.x + Math.cos(a) * 6, g0 + 0.5, L.z + Math.sin(a) * 6, 2.4]);
}
// a cusped (multifoil) arch opening, width w, from y = 0 up
function cusped(w, y0) {
  const r = w / 2, pts = [[r, y0], [r, y0 + 0.25]], lobes = 5;
  for (let i = 1; i < 40; i++) {
    const t = i / 40, a = t * Math.PI, rr = r * (1 - 0.07 * Math.abs(Math.sin(a * lobes)));
    pts.push([Math.cos(a) * rr, y0 + 0.25 + Math.sin(a) * rr * 0.62]);
  }
  pts.push([-r, y0 + 0.25], [-r, y0]);
  return pts;
}

// all six; `lights` collects the floodlights (W.lampPos format), `night` the n => {} setters
export function maidanLandmarks(scene, W, terrain) {
  const flood = [], night = [];
  const build = [
    ['sabhyata', () => sabhyataDwar(scene, W, terrain, flood)],
    ['biscomaun', () => biscomaun(scene, W, terrain, night)],
    ['gyan', () => gyanBhawan(scene, W, terrain, night)],
    ['bapu', () => bapuSabhagar(scene, W, terrain)],
    ['skm', () => skMemorial(scene, W, terrain)],
    ['kargil', () => kargilChowk(scene, W, terrain, flood)],
  ];
  const built = [];
  for (const [id, f] of build) {
    try { f(); built.push(id); } catch (e) { console.warn('landmark ' + id + ' failed', e); }
  }
  if (W.statueBuilt) built.push('gandhi');   // cityside.js builds the Gandhi statue
  for (const l of flood) W.lampPos?.push(l);
  for (const f of night) W.nightSet?.push(f);
  W.landmarkAt = (x, z) => LANDMARK_MODELS.find((L) => built.includes(L.id) && Math.hypot(x - L.x, z - L.z) < Math.max(L.clear, 12)) || null;
  return built;
}
