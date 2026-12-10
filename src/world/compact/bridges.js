// The real connections at both ends of Ganga Path.
//  Digha (z = -ZEND): JP Setu, the Digha–Sonpur rail-cum-road bridge (road on top of a steel truss, railway inside it),
//                     and the Atal Path elevated corridor heading into the city.
//  Gai Ghat (z ≈ +ZEND): Mahatma Gandhi Setu, the rebuilt steel through-truss superstructure on the old concrete piers,
//                     reached from the Gai Ghat roundabout by a link ramp that merges onto the Hajipur-bound... north deck.
//
// Every drivable/walkable surface is a STRIP (a band that follows x). The same strips build the deck geometry,
// answer world.deckAt/heightAt and keep cars and people on the decks (bridgeBounds), so what you see is what you drive.
import * as THREE from 'three';
import * as C from '../../core/config.js';
import * as TX from '../../core/tex.js';
import { box, cyl, paint, merge, decal, rng } from '../../core/geo.js';
import { A, pbrTop } from '../../core/assets.js';

const R = rng(4242);
const _q = new THREE.Quaternion(), _v = new THREE.Vector3(), XA = new THREE.Vector3(1, 0, 0);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

// =====================================================================
// layout
// =====================================================================
const CZ = -C.ZEND;
const BAR = 0.45;                         // crash barrier base width (the wall inset of a strip)
const FOOT_H = 0.2;                       // raised footpath kerb height
// Mahatma Gandhi Setu
const GS = { S: C.SETU_Z, L: C.SETU_LANE, H: 4.6, T0: 420, SSP: 121, NS: 18, W: C.SETU_FOOT + 15, E: 2390, MA: 280, MB: 325, XA: 345, XB: 395 };
GS.T1 = GS.T0 + GS.SSP * GS.NS;
GS.N = GS.S + GS.L;                       // north (ring-side) deck centre
// Gai Ghat link: leaves the roundabout toward the river, climbs and swings in beside the north deck, merges at MA..MB
const LINK = { hw: 4.0, xs: 45, xe: 200 };
LINK.z1 = GS.N + GS.H + 0.6 + LINK.hw;
export const linkZ = (x) => C.ZEND + (LINK.z1 - C.ZEND) * smooth((x - LINK.xs) / (LINK.xe - LINK.xs));
export const linkY = (x) => C.SETU_DECK * smooth((x - 38) / (GS.MA - 38));
const flat = (y) => () => y;

function strip(o) {
  const s = { m: BAR, openA: false, openB: false, walk: [], solid: true, ...o };
  if (!s.zc) { const z = o.z; s.zc = () => z; }
  s.k = s.curve ? (x) => Math.hypot(1, s.zc(x + 0.5) - s.zc(x - 0.5)) : () => 1;
  return s;
}
// walk: raised footpaths [{ side, w, gap: [a, b] }]
export const STRIPS = [
  strip({ id: 'jp', x0: 33, x1: C.JP_END + 1.5, openA: true, z: CZ, hw: C.JP_HW, y: C.jpY, walk: [{ side: -1, w: 1.2, from: 40 }, { side: 1, w: 1.2, from: 40 }] }),
  strip({ id: 'atalS', x0: C.ATAL_END - 5.5, x1: -40, z: CZ - (C.ATAL_HW + 0.3) / 2, hw: (C.ATAL_HW - 0.3) / 2, y: flat(0.02) }),
  strip({ id: 'atalN', x0: C.ATAL_END - 5.5, x1: -40, z: CZ + (C.ATAL_HW + 0.3) / 2, hw: (C.ATAL_HW - 0.3) / 2, y: flat(0.02) }),
  strip({ id: 'atalMed', x0: C.ATAL_END - 5.5, x1: -40, z: CZ, hw: 0.3, y: flat(0.02), solid: false }),
  strip({ id: 'atalJ', x0: -46, x1: -33, openB: true, z: CZ, hw: C.ATAL_HW, y: flat(0.02) }),
  strip({ id: 'setuS', x0: GS.W, x1: GS.E, z: GS.S - GS.L, hw: GS.H, y: C.setuY, walk: [{ side: -1, w: 1.1 }], barGap: { 1: [GS.XA, GS.XB] } }),
  strip({ id: 'setuN', x0: GS.W, x1: GS.E, z: GS.N, hw: GS.H, y: C.setuY, walk: [{ side: 1, w: 1.1, gap: [GS.MA - 8, GS.MB + 8] }], barGap: { 1: [GS.MA, GS.MB], [-1]: [GS.XA, GS.XB] } }),
  strip({ id: 'link', x0: 33, x1: GS.MB, openA: true, curve: true, zc: linkZ, hw: LINK.hw, y: linkY, barGap: { [-1]: [GS.MA, GS.MB] } }),
  // maintenance crossover between the two decks (the only way onto the Hajipur-bound deck from Gai Ghat)
  strip({ id: 'cross', x0: GS.XA, x1: GS.XB, z: GS.S, hw: 3.5, m: 0, y: flat(C.SETU_DECK) }),
  strip({ id: 'merge', x0: GS.MA, x1: GS.MB, z: GS.N + GS.H + 0.3, hw: 3.5, m: 0, y: flat(C.SETU_DECK) }),
];
const footRaise = (s, x, p) => {
  for (const w of s.walk) {
    if (w.from !== undefined && x < w.from) continue;
    if (w.gap && x > w.gap[0] && x < w.gap[1]) continue;
    if (p * w.side > s.hw - s.m - w.w) return FOOT_H;
  }
  return 0;
};

// Highest bridge surface at (x, z) that a body at height y stands on (y omitted: the highest one). null = no deck.
export function bridgeDeck(x, z, y) {
  let best = null;
  for (const s of STRIPS) {
    if (x < s.x0 - (s.openA ? 1 : 30) || x > s.x1 + (s.openB ? 1 : 30)) continue;
    const p = (z - s.zc(x)) / s.k(x);
    if (Math.abs(p) > s.hw) continue;
    const d = s.y(x) + footRaise(s, x, p);
    if (y !== undefined && y < d - 2.5) continue;
    if (best === null || d > best) best = d;
  }
  return best;
}

// Keep a body of radius r at height y on the deck it is on.
// undefined = not on any bridge (the regular world bounds apply), null = fine, else the push {x, z}.
export function bridgeBounds(x, z, r, y) {
  let claimed = false, bx = 0, bz = 0, bd = Infinity;
  for (const s of STRIPS) {
    if (!s.solid) continue;
    if (s.openA ? x < s.x0 : x < s.x0 - 2) continue;
    if (s.openB ? x > s.x1 : x > s.x1 + 2) continue;
    const cx = clamp(x, s.x0, s.x1);
    if (y !== undefined && y < s.y(cx) - 2.5) continue;
    const k = s.k(cx), p = (z - s.zc(cx)) / k;
    if (Math.abs(p) > s.hw + 2.5) continue;
    const lim = s.hw - s.m - r;
    let nx = x;
    if (!s.openA) nx = Math.max(nx, s.x0 + r);
    if (!s.openB) nx = Math.min(nx, s.x1 - r);
    const pp = clamp(p, -lim, lim);
    if (nx === x && pp === p) return null;                        // inside this strip
    if ((s.openA && x < s.x0 + 3) || (s.openB && x > s.x1 - 3)) continue;   // the roundabout decides at an open end
    claimed = true;
    const nz = s.zc(nx) + pp * s.k(nx), d = Math.hypot(nx - x, nz - z);
    if (d < bd) { bd = d; bx = nx; bz = nz; }
  }
  return claimed ? { x: bx - x, z: bz - z } : undefined;
}

// Ground colliders (OBBs) that sit under a deck get a top, so bodies on the deck pass over them.
export function obbTop(o, groundAt) {
  let under = false, top = -Infinity;
  const n = Math.min(400, Math.ceil(o.hl / 3));
  for (let i = -n; i <= n; i++) for (const u of [-o.hw, 0, o.hw]) {
    const w = (i / Math.max(1, n)) * o.hl;
    const x = o.x + u * o.c + w * o.s, z = o.z - u * o.s + w * o.c;
    const d = bridgeDeck(x, z), gr = groundAt(x, z);
    top = Math.max(top, gr);
    if (d !== null && d - gr > 4.5) under = true;
  }
  return under ? top + 3.5 : undefined;
}
// keep trees and props out from under the decks
export function underBridge(x, z, pad = 6) {
  for (const s of STRIPS) {
    if (x < s.x0 - pad || x > s.x1 + pad) continue;
    if (Math.abs(z - s.zc(x)) < s.hw * s.k(x) + pad) return true;
  }
  return false;
}

// =====================================================================
// geometry helpers
// =====================================================================
// square-section member from a to b
function beam(out, ax, ay, az, bx, by, bz, s, col, t = s) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, L = Math.hypot(dx, dy, dz);
  const g = new THREE.BoxGeometry(L, s, t);
  _q.setFromUnitVectors(XA, _v.set(dx / L, dy / L, dz / L));
  g.applyQuaternion(_q); g.translate((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
  out.push(paint(g, col));
}
// one Warren truss plane with verticals, sloped end posts and gusset plates at every node; panels must be even
function trussPlane(out, x0, x1, z, yb, yt, panels, col, chord = 0.85, web = 0.45) {
  const p = (x1 - x0) / panels, gcol = col - 0x080808;
  beam(out, x0, yb, z, x1, yb, z, chord, col, chord * 0.8);
  beam(out, x0 + p, yt, z, x1 - p, yt, z, chord, col, chord * 0.9);
  beam(out, x0, yb, z, x0 + p, yt, z, chord, col, chord * 0.8);
  beam(out, x1, yb, z, x1 - p, yt, z, chord, col, chord * 0.8);
  for (let i = 1; i < panels - 1; i++) {
    const xa = x0 + i * p, xb = xa + p;
    if (i % 2) beam(out, xa, yt, z, xb, yb, z, web, col, web * 0.7); else beam(out, xa, yb, z, xb, yt, z, web, col, web * 0.7);
    beam(out, xa, yb, z, xa, yt, z, web * 0.6, col, web * 0.6);
  }
  beam(out, x1 - p, yb, z, x1 - p, yt, z, web * 0.6, col, web * 0.6);
  // gusset plates (slightly darker: fresh paint over bolted joints)
  const gp = Math.min(1.6, p * 0.35);
  for (let i = 0; i <= panels; i++) out.push(paint(box(gp, 1.3, chord * 0.8 + 0.08, x0 + i * p, yb + 0.35, z), gcol));
  for (let i = 1; i < panels; i++) out.push(paint(box(gp, 1.3, chord * 0.9 + 0.08, x0 + i * p, yt - 0.35, z), gcol));
}

// points along a strip, denser where it climbs or curves
function path(s, xa, xb, fine = 4, coarse = 24) {
  const out = [];
  const varies = (x) => s.curve && Math.abs(s.zc(x + 2) - s.zc(x)) > 1e-3 || Math.abs(s.y(x + 2) - s.y(x)) > 1e-3;
  for (let x = xa; ; ) {
    const z = s.zc(x), d = s.curve ? s.zc(x + 0.5) - s.zc(x - 0.5) : 0, k = Math.hypot(1, d);
    out.push({ x, y: s.y(x), z, lx: -d / k, lz: 1 / k });
    if (x >= xb) break;
    x = Math.min(xb, x + (varies(x) || varies(x + fine) ? fine : coarse));
  }
  return out;
}
// sweep a closed cross-section [[u (lateral, +z), v (up)], ...] (counter-clockwise looking down +x) along a path
function extrude(S, prof, closed = true) {
  const pos = [], idx = [], np = prof.length, ne = closed ? np : np - 1;
  for (let e = 0; e < ne; e++) {
    const a = prof[e], b = prof[(e + 1) % np], base = pos.length / 3;
    for (const q of S) pos.push(q.x + q.lx * a[0], q.y + a[1], q.z + q.lz * a[0], q.x + q.lx * b[0], q.y + b[1], q.z + q.lz * b[0]);
    for (let j = 0; j < S.length - 1; j++) { const A0 = base + j * 2, B0 = A0 + 1, D0 = A0 + 2, C0 = A0 + 3; idx.push(A0, C0, B0, A0, D0, C0); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
const mirror = (prof, sgn) => (sgn > 0 ? prof : prof.map(([u, v]) => [-u, v]).reverse());
// upward-facing band between lateral offsets u0 < u1, world-xz uvs
function band(S, u0, u1, lift, uvs = 70) {
  const pos = [], uv = [], idx = [];
  for (const q of S) for (const u of [u0, u1]) { const x = q.x + q.lx * u, z = q.z + q.lz * u; pos.push(x, q.y + lift, z); uv.push(x / uvs, z / uvs); }
  for (let j = 0; j < S.length - 1; j++) { const A0 = j * 2, B0 = A0 + 1, D0 = A0 + 2, C0 = A0 + 3; idx.push(A0, B0, C0, A0, C0, D0); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  g.computeVertexNormals();
  return g.toNonIndexed();
}
// New Jersey crash barrier, edge at u = hw (sgn +1) or -hw
const NJ = (hw) => [[hw - BAR, 0], [hw, -0.62], [hw, 1.0], [hw - 0.2, 1.0], [hw - 0.27, 0.33], [hw - 0.42, 0.08]];
const rect = (u0, u1, v0, v1) => [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
const at = (q, u, v = 0) => [q.x + q.lx * u, q.y + v, q.z + q.lz * u];

// =====================================================================
// materials: PBR detail + procedural weathering (rain streaks, flood line, damp, rust bloom)
// =====================================================================
const NOISE = `
float wHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1, 0)), f.x), mix(wHash(i + vec2(0, 1)), wHash(i + vec2(1, 1)), f.x), f.y); }`;
function weather(mat, kind) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWq;')
      .replace('#include <fog_vertex>', '#include <fog_vertex>\nvWq = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    const conc = `
      float wa = vWq.x + vWq.z;
      float rs = wNoise(vec2(wa * 1.6, vWq.y * 0.11)) * 0.6 + wNoise(vec2(wa * 5.3, vWq.y * 0.35)) * 0.4;
      diffuseColor.rgb *= 0.84 + 0.2 * rs;                                    // rain streaks
      float fl = 1.0 - smoothstep(${(C.WATER_Y + 4.2).toFixed(2)}, ${(C.WATER_Y + 4.8).toFixed(2)} + 0.6 * wNoise(vWq.xz * 0.35), vWq.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.62, 0.52), fl * 0.85);   // monsoon flood line
      float dp = 1.0 - smoothstep(${(C.WATER_Y - 0.2).toFixed(2)}, ${(C.WATER_Y + 1.4).toFixed(2)}, vWq.y);
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.22, 0.15), dp * 0.55);                       // damp + algae at the waterline
      wRust = 0.0;`;
    const steel = `
      float n1 = wNoise(vWq.xz * 2.4 + vWq.y * 1.9) * 0.6 + wNoise(vWq.xz * 7.0 + vWq.y * 5.0) * 0.4, n2 = wNoise(vWq.xz * 0.11 + 3.0);
      diffuseColor.rgb *= 0.9 + 0.18 * wNoise(vec2((vWq.x + vWq.z) * 0.05, vWq.y * 0.05));                  // repaint patches
      float st = smoothstep(0.55, 0.95, wNoise(vec2((vWq.x + vWq.z) * 2.1, vWq.y * 0.22)));
      diffuseColor.rgb *= 1.0 - st * 0.28;                                                                // grime runs
      wRust = smoothstep(0.62, 0.9, n1 * (0.55 + 0.6 * n2)) * 0.8;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.34, 0.19, 0.11), wRust * 0.45);                      // rust spotting at chipped paint`;
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWq;' + NOISE)
      .replace('#include <color_fragment>', '#include <color_fragment>\nfloat wRust;' + (kind === 'steel' ? steel : conc))
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, wRust);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - wRust * 0.8;');
  };
  mat.customProgramCacheKey = () => 'weather-' + kind;
  return mat;
}

// sign atlas: every bridge sign comes out of one texture (one draw call)
function signAtlas() {
  const W = 2048, H = 1024, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'), cells = {}; let i = 0;
  const DEV = '"Kohinoor Devanagari", "Noto Sans Devanagari", Arial';
  const cell = (name, sq, draw) => {
    const cx = (i % 4) * 512, cy = Math.floor(i / 4) * 256; i++;
    g.save(); g.translate(cx, cy); draw(sq ? 256 : 512, 256); g.restore();
    cells[name] = [cx / W, 1 - (cy + 256) / H, (sq ? 256 : 512) / W, 256 / H];
  };
  const rr = (x, y, w, h, r) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const board = (bg, lines) => (w, h) => {
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#fff'; g.lineWidth = 7; rr(10, 10, w - 20, h - 20, 16); g.stroke();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    lines.forEach(([t, px, dev], k) => { g.font = `bold ${px}px ${dev ? DEV : 'Arial'}`; g.fillText(t, w / 2, h * (lines.length === 1 ? 0.5 : 0.3 + 0.42 * k / (lines.length - 1)), w - 50); });
  };
  const speed = (n) => (w, h) => {
    g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, h / 2, 124, 0, 7); g.fill();
    g.strokeStyle = '#c8201c'; g.lineWidth = 26; g.beginPath(); g.arc(w / 2, h / 2, 108, 0, 7); g.stroke();
    g.fillStyle = '#111'; g.font = 'bold 110px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), w / 2, h / 2 + 6);
  };
  cell('jp', false, board('#0d5a2a', [['जेपी सेतु', 64, true], ['JP SETU · DIGHA – SONPUR', 40]]));
  cell('gs', false, board('#0d5a2a', [['महात्मा गांधी सेतु', 60, true], ['MAHATMA GANDHI SETU', 44]]));
  cell('link', false, board('#0d5a2a', [['गांधी सेतु · हाजीपुर', 56, true], ['GANDHI SETU · HAJIPUR  →', 42]]));
  cell('back', false, board('#0d5a2a', [['गाय घाट · गंगा पथ', 56, true], ['↗ GAI GHAT · GANGA PATH', 42]]));
  cell('atal', false, board('#0b4f9c', [['अटल पथ', 64, true], ['ATAL PATH · ELEVATED', 42]]));
  cell('keep', false, board('#0b4f9c', [['LANE DISCIPLINE', 50], ['KEEP LEFT · NO OVERTAKING', 38]]));
  cell('chev', false, (w, h) => { g.fillStyle = '#f2c21b'; g.fillRect(0, 0, w, h); g.fillStyle = '#141414'; for (let x = -h; x < w + h; x += 90) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 45, 0); g.lineTo(x + 45 - h, h); g.lineTo(x - h, h); g.fill(); } });
  cell('km', false, (w, h) => {
    g.fillStyle = '#f4f2ea'; g.fillRect(0, 0, w, h); g.fillStyle = '#f2c21b'; g.fillRect(0, 0, w, 90);
    g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = 'bold 56px Arial'; g.fillText('NH 19', w / 2, 46);
    g.font = 'bold 48px Arial'; g.fillText('HAJIPUR 5', w / 2, 140); g.fillText('PATNA 1', w / 2, 205);
  });
  cell('s40', true, speed(40)); cell('s60', true, speed(60)); cell('s50', true, speed(50));
  cell('hgt', true, (w, h) => {
    g.fillStyle = '#fff'; g.beginPath(); g.arc(w / 2, h / 2, 124, 0, 7); g.fill();
    g.strokeStyle = '#c8201c'; g.lineWidth = 26; g.beginPath(); g.arc(w / 2, h / 2, 108, 0, 7); g.stroke();
    g.fillStyle = '#111'; g.font = 'bold 74px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('5.5m', w / 2, h / 2 + 4);
  });
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return { t, cells };
}

// =====================================================================
export function buildBridges(scene, W, k) {
  const { add, onNight, onTick, haloAt, pools, streaks, asphMat, lineMat, metal, lampHeadMat } = k;
  W.deckBounds = bridgeBounds;
  const conc = pbrTop(weather(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }), 'conc'), A.tex.concrete, 3, { k: 0.75, wall: true });
  const steel = pbrTop(weather(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.45 }), 'steel'), A.tex.concrete, 4, { k: 0.18, wall: true });
  const pave = pbrTop(new THREE.MeshStandardMaterial({ color: 0xb9b3a6, roughness: 0.9 }), A.tex.pavers, 2.2, { k: 0.8, nor: 0.6 });
  const jointTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 32; const g = cv.getContext('2d');
    g.fillStyle = '#2a2b2c'; g.fillRect(0, 0, 256, 32); g.fillStyle = '#7d7f80';
    for (let x = 0; x < 256; x += 16) { g.fillRect(x, 0, 9, 14); g.fillRect(x + 8, 18, 9, 14); }
    g.fillStyle = '#121212'; g.fillRect(0, 14, 256, 4);
    const t = new THREE.CanvasTexture(cv); t.wrapS = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; return t;
  })();
  const jointMat = new THREE.MeshStandardMaterial({ map: jointTex, roughness: 0.45, metalness: 0.7, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const { t: atlas, cells } = signAtlas();
  const signMat = new THREE.MeshStandardMaterial({ map: atlas, emissiveMap: atlas, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.55 });
  onNight((n) => { signMat.emissiveIntensity = n * 0.5; });
  const signs = [], posts = [];
  // a sign facing yaw (0 = faces +z; -PI/2 = faces -x, read by traffic heading +x), with a steel back plate
  const sign = (name, w, h, x, y, z, yaw) => {
    const [u0, v0, du, dv] = cells[name], g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, u0 + uv.getX(i) * du, v0 + uv.getY(i) * dv);
    g.rotateY(yaw); g.translate(x, y, z); signs.push(g);
    const b = new THREE.BoxGeometry(w + 0.1, h + 0.1, 0.06); b.translate(0, 0, -0.04); b.rotateY(yaw); b.translate(x, y, z); posts.push(paint(b, 0x6a6e72));
  };
  const postSign = (name, w, h, x, y0, z, yaw, hgt = 2.6) => {
    posts.push(paint(cyl(0.05, 0.05, hgt + h / 2, 6, x, y0 + (hgt + h / 2) / 2, z), 0x8a8f94));
    sign(name, w, h, x - Math.sin(yaw) * 0.06, y0 + hgt, z - Math.cos(yaw) * 0.06, yaw);
  };
  const ground = (x) => (x < C.SLOPE_R ? -C.EMB + 0.5 : x < C.WATER_X ? -C.EMB - 1.2 : C.WATER_Y - 3);
  const lamps = [], heads = [], chain = [];
  const lampPost = (x, y, z, side, h = 9) => { // side: +1 arm toward +z
    lamps.push(paint(cyl(0.2, 0.2, 0.08, 8, x, y + 0.04, z), 0x707478));
    lamps.push(paint(cyl(0.08, 0.14, h, 8, x, y + h / 2, z), 0x8a8f94));
    lamps.push(paint(box(0.07, 0.07, 1.8, x, y + h - 0.1, z + side * 0.9), 0x8a8f94));
    lamps.push(paint(box(0.07, 0.5, 0.07, x, y + h - 0.35, z + side * 0.35), 0x8a8f94));
    heads.push(box(0.55, 0.13, 0.28, x, y + h - 0.22, z + side * 1.7));
    haloAt(x, y + h - 0.4, z + side * 1.7, 0xffd9a0, 1.1);
    chain.push(x, y + h - 0.3, z + side * 1.7);
  };

  // ---------- generic deck from a strip: slab, asphalt, footpaths, crash barriers, railings, markings, joints, services ----------
  const deck = (s, xa, xb, o, out) => {
    const { cp, sp, as, mk, pv, jt } = out;
    const sides = [-1, 1].map((sg) => ({ sg, walk: s.walk.find((w) => w.side === sg), barGap: s.barGap?.[sg] }));
    const cuts = new Set([xa, xb]);
    for (const sd of sides) { for (const r of [sd.barGap, sd.walk?.gap]) if (r) r.forEach((v) => v > xa && v < xb && cuts.add(v)); if (sd.walk?.from > xa && sd.walk.from < xb) cuts.add(sd.walk.from); }
    const xs = [...cuts].sort((a, b) => a - b);
    for (let i = 0; i < xs.length - 1; i++) {
      const a = xs[i], b = xs[i + 1], m = (a + b) / 2, S = path(s, a, b);
      const e = sides.map((sd) => {
        const bar = !(sd.barGap && m > sd.barGap[0] && m < sd.barGap[1]) && !o.noBar?.[sd.sg];
        const ft = sd.walk && !(sd.walk.gap && m > sd.walk.gap[0] && m < sd.walk.gap[1]) && !(sd.walk.from > m) ? sd.walk.w : 0;
        return { ...sd, bar, ft, edge: s.hw - (bar ? BAR : 0) - ft };
      });
      as.push(band(S, -e[0].edge, e[1].edge, 0.01));
      for (const sd of e) {
        const sg = sd.sg;
        if (sd.bar) cp.push(paint(extrude(S, mirror(NJ(s.hw), sg)), 0xd3cec2));
        if (sd.ft) {
          pv.push(band(S, sg > 0 ? sd.edge : -(s.hw - BAR), sg > 0 ? s.hw - BAR : -sd.edge, FOOT_H));
          cp.push(paint(extrude(S, mirror(rect(sd.edge - 0.02, sd.edge + 0.18, 0, FOOT_H), sg)), 0xe2ddd0));    // kerb stone
        }
        if (sd.bar && sd.ft) { // pedestrian railing on the barrier
          for (const v of [1.32, 1.6]) sp.push(paint(extrude(S, mirror(rect(s.hw - 0.14, s.hw - 0.08, v, v + 0.06), sg)), 0x8d9396));
          for (let x = Math.ceil(a / 2.5) * 2.5; x < b; x += 2.5) { const q = S[0]; const zc = s.zc(x), y = s.y(x); void q; sp.push(paint(box(0.06, 0.62, 0.06, x, y + 1.31, zc + sg * (s.hw - 0.11)), 0x8d9396)); }
        }
        if ((sd.bar || sd.ft) && o.edgeLines !== false) mk.push(band(S, sg > 0 ? sd.edge - 0.38 : -sd.edge + 0.22, sg > 0 ? sd.edge - 0.22 : -sd.edge + 0.38, 0.03));
      }
    }
    // slab under everything
    const S = path(s, xa, xb);
    cp.push(paint(extrude(S, rect(-s.hw, s.hw, -0.62, -0.02)), o.slabCol || 0xbdb8ac));
    if (o.centre) for (let x = xa + 6; x < xb - 4; x += 9) mk.push(band(path(s, x, x + 3.5, 4, 4), -0.08, 0.08, 0.03));
    for (const x of o.joints || []) if (x > xa + 1 && x < xb - 1) jt.push(band(path(s, x - 0.25, x + 0.25, 1, 1), -s.hw + BAR, s.hw - BAR, 0.02, 1));
    // service pipe + cable tray under the outer edges, drain spouts
    if (o.pipes) for (const sg of [-1, 1]) {
      sp.push(paint(extrude(S, mirror([[s.hw - 0.75, -1.05], [s.hw - 0.45, -1.05], [s.hw - 0.45, -0.75], [s.hw - 0.75, -0.75]], sg)), 0x7b7f80));
      for (let x = xa + 3; x < xb; x += 12) sp.push(paint(cyl(0.07, 0.07, 1.1, 6, x, s.y(x) - 0.9, s.zc(x) + sg * (s.hw - 0.2)), 0x55595b));
    }
  };
  const newOut = () => ({ cp: [], sp: [], as: [], mk: [], pv: [], jt: [] });
  const flush = (out, shadowSteel = true) => {
    if (out.cp.length) add(new THREE.Mesh(merge(out.cp), conc), { shadow: true, receive: true });
    if (out.sp.length) add(new THREE.Mesh(merge(out.sp), steel), { shadow: shadowSteel, receive: true });
    if (out.as.length) add(new THREE.Mesh(merge(out.as), asphMat), { receive: true });
    if (out.pv.length) add(new THREE.Mesh(merge(out.pv), pave), { receive: true });
    if (out.mk.length) add(new THREE.Mesh(merge(out.mk.map((g) => { g.deleteAttribute('uv'); return g; })), lineMat));
    if (out.jt.length) add(new THREE.Mesh(merge(out.jt), jointMat), { receive: true });
  };
  const barricade = (x, z0, z1, y, out) => {
    for (let z = z0 + 0.8; z < z1; z += 1.6) out.push(paint(box(0.5, 0.9, 1.4, x, y + 0.45, z), Math.round(z / 1.6) % 2 ? 0xf0f0f0 : 0xd02020));
  };
  const bars = [];
  const strips = Object.fromEntries(STRIPS.map((s) => [s.id, s]));

  // =====================================================================
  // JP Setu
  // =====================================================================
  const SPAN = 123, NSP = 20, X0 = C.JP_TRUSS0, X1 = X0 + SPAN * NSP, f = C.jpY, HW = C.JP_HW;
  const YT = C.JP_DECK - 0.9, YB = YT - 9.6, RAIL_Y = YB + 0.55;
  {
    const out = newOut(), { cp, sp } = out, s = strips.jp;
    const joints = [X0]; for (let i = 1; i <= NSP; i++) joints.push(X0 + i * SPAN); joints.push(62, 126, 190);
    deck(s, 33, X1, { centre: true, joints, pipes: true }, out);
    // approach box girder (trapezoid), then cantilever brackets under the overhang on the truss
    cp.push(paint(extrude(path(s, 33, X0 + 2), [[-3.6, -2.3], [3.6, -2.3], [4.4, -0.62], [-4.4, -0.62]]), 0xb1ab9f));
    for (const x of [62, 94, 126, 158, 190, 222]) {
      const top = f(x) - 2.3, b = ground(x);
      cp.push(paint(cyl(1.25, 1.4, top - 1.1 - b, 16, x, (top - 1.1 + b) / 2, CZ), 0xaaa498));
      const cap = new THREE.BoxGeometry(2.4, 1.1, 8.6), pp = cap.attributes.position;
      for (let i = 0; i < pp.count; i++) if (pp.getY(i) < 0) pp.setZ(i, pp.getZ(i) * 0.4);
      cap.translate(x, top - 0.55, CZ); cp.push(paint(cap, 0xaaa498));
      for (const zz of [-2.6, 2.6]) sp.push(paint(box(0.7, 0.18, 0.7, x, top + 0.05, CZ + zz), 0x2e2f30));   // elastomeric bearings
    }
    // the steel truss: road on top, railway inside
    const col = 0x666d73;
    for (let sI = 0; sI < NSP; sI++) {
      const a = X0 + sI * SPAN + 0.6, b = a + SPAN - 1.2, p = (b - a) / 12;
      for (const zz of [CZ - 4.9, CZ + 4.9]) trussPlane(sp, a, b, zz, YB, YT, 12, col);
      for (let i = 0; i <= 12; i++) {
        const x = a + i * p;
        beam(sp, x, YT, CZ - 4.9, x, YT, CZ + 4.9, 0.55, col);                      // deck cross girders
        beam(sp, x, YB, CZ - 4.9, x, YB, CZ + 4.9, 0.6, col);                       // floor beams
        for (const sg of [-1, 1]) beam(sp, x, YT - 0.1, CZ + sg * 4.9, x, YT + 0.15, CZ + sg * (HW - 0.3), 0.35, col);   // overhang brackets
        if (i < 12) { beam(sp, x, YB + 0.2, CZ - 4.9, x + p, YB + 0.2, CZ + 4.9, 0.25, col); beam(sp, x, YT - 0.25, CZ + 4.9, x + p, YT - 0.25, CZ - 4.9, 0.25, col); }
        if (i % 2 === 0 && i < 12) { // OHE: cantilever masts on the truss verticals + contact/catenary wires
          beam(sp, x, RAIL_Y + 6.2, CZ - 4.6, x, RAIL_Y + 6.2, CZ + 0.2, 0.12, 0x9a9ea0);
          sp.push(paint(box(0.08, 1.0, 0.08, x, RAIL_Y + 5.7, CZ), 0x9a9ea0));
        }
      }
      sp.push(paint(box(b - a, 0.035, 0.035, (a + b) / 2, RAIL_Y + 5.2, CZ), 0x3c3a36));
      sp.push(paint(box(b - a, 0.035, 0.035, (a + b) / 2, RAIL_Y + 6.1, CZ), 0x3c3a36));
      // rail deck: ballastless track on a plate, sleepers, rails, inspection walkway
      sp.push(paint(box(b - a, 0.35, 6.6, (a + b) / 2, YB + 0.25, CZ), 0x55595c));
      for (const r of [-0.76, 0.76]) sp.push(paint(box(b - a, 0.16, 0.1, (a + b) / 2, RAIL_Y, CZ + r), 0x3a3836));
      sp.push(paint(box(b - a, 0.05, 1.1, (a + b) / 2, YB + 0.45, CZ + 3.1), 0x7a7d7e));
    }
    // twin-column piers on well foundations
    for (let sI = 0; sI <= NSP; sI++) {
      const x = X0 + sI * SPAN, b = ground(x), top = YB - 1.9;
      for (const zz of [CZ - 4.3, CZ + 4.3]) cp.push(paint(cyl(1.55, 1.75, top - b, 18, x, (top + b) / 2, zz), 0xa7a195));
      cp.push(paint(box(3.6, 1.6, 12.4, x, top + 0.3, CZ), 0xa7a195));
      cp.push(paint(box(1.2, 0.8, 12.4, x, top - 0.9, CZ), 0x9d978b));
      for (const zz of [-4.9, 4.9]) for (const dx of [-0.9, 0.9]) sp.push(paint(box(1.0, 0.5, 1.0, x + dx, top + 1.3, CZ + zz), 0x3b3d3e));
      if (x > C.WATER_X) cp.push(paint(cyl(3.6, 3.8, 2.4, 20, x, C.WATER_Y + 0.6, CZ), 0x8e887c));
    }
    flush(out);
    // lamps, night pools, water reflections
    for (let x = 46, i = 0; x < X1; x += 19, i++) {
      const sg = i % 2 ? 1 : -1, z = CZ + sg * (HW - 0.3);
      lampPost(x, f(x) + 1.0, z, -sg);
      pools.push(onDeck(decal(x, z - sg * 2.6, 0, 12, 11, 0, 0xfff0d8, 0.42), f, 0.06));
      if (i % 2 && x > C.WATER_X + 20 && x < 1150) streaks.push(decal(x, CZ + 62, C.WATER_Y + 0.03, 2.4, 120, 0, 0xffc070, 0.45));
    }
    // direction gantry at the start of the approach, signs, km stones, far-bank barricade (edge of the map)
    const sg = TX.signTexture(['सोनपुर · हाजीपुर · छपरा', 'SONPUR · HAJIPUR · CHHAPRA  →  JP SETU'], { hwy: true, w: 1024, h: 256, bg: '#0d5a2a', fg: '#ffffff', border: '#ffffff', font: (j) => (j === 0 ? 'bold 64px "Kohinoor Devanagari", "Noto Sans Devanagari", Arial' : 'bold 46px Arial') });
    const sm = new THREE.MeshStandardMaterial({ map: sg, emissiveMap: sg, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 });
    onNight((n) => { sm.emissiveIntensity = n * 0.55; });
    const gx = 58, gy = f(gx) + 1.0;
    const board = new THREE.PlaneGeometry(9.5, 2.4); board.rotateY(-Math.PI / 2); board.translate(gx, gy + 6.4, CZ);
    add(new THREE.Mesh(board, sm));
    bars.push(paint(box(0.3, 2.6, 9.8, gx + 0.2, gy + 6.4, CZ), 0x30343a));
    for (const s2 of [-1, 1]) bars.push(paint(cyl(0.22, 0.26, 7.8, 8, gx + 0.2, gy + 3.9, CZ + s2 * (HW - 0.2)), 0x8a8f94));
    bars.push(paint(box(0.4, 0.4, 2 * HW, gx + 0.2, gy + 7.7, CZ), 0x8a8f94));
    postSign('jp', 3.2, 1.6, X0 - 30, f(X0 - 30) + FOOT_H, CZ - HW + 1.0, -Math.PI / 2, 1.6);
    postSign('s40', 1.0, 1.0, 90, f(90) + FOOT_H, CZ - HW + 1.0, -Math.PI / 2);
    postSign('keep', 2.4, 1.2, X0 + 60, C.JP_DECK + FOOT_H, CZ - HW + 1.0, -Math.PI / 2);
    postSign('s40', 1.0, 1.0, C.JP_END - 120, C.JP_DECK + FOOT_H, CZ + HW - 1.0, Math.PI / 2);
    postSign('jp', 3.2, 1.6, 120, f(120) + FOOT_H, CZ + HW - 1.0, Math.PI / 2, 1.6);
    for (let x = 400; x < C.JP_END; x += 500) postSign('km', 0.7, 0.35, x, C.JP_DECK + FOOT_H, CZ - HW + 0.9, -Math.PI / 2, 0.45);
    barricade(C.JP_END + 2, CZ - HW, CZ + HW, C.JP_DECK, bars);
  }
  function onDeck(g, fy, lift) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, fy(p.getX(i)) + lift); return g; }

  // ---------- railway: truss -> viaduct curving away south over the floodplain ----------
  const rail = { x: [], z: [] };
  {
    const pts = [];
    for (let x = X1 + 300; x > X0; x -= 1) pts.push([x, CZ]);
    const RC = 220;
    for (let a = Math.PI / 2; a < Math.PI; a += 1 / RC) pts.push([X0 + RC * Math.cos(a), CZ - RC + RC * Math.sin(a)]);
    for (let z = CZ - RC; z > CZ - RC - 1400; z -= 1) pts.push([X0 - RC, z]);
    for (const p of pts) { rail.x.push(p[0]); rail.z.push(p[1]); }
    rail.n = pts.length;
    const vp = [];
    for (let i = X1 + 300 - X0; i < pts.length - 6; i += 6) {
      const a = pts[i], b = pts[i + 6], yaw = Math.atan2(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2;
      const g = new THREE.BoxGeometry(6.4, 0.9, 6.3); g.rotateY(yaw); g.translate(mx, RAIL_Y - 0.65, mz); vp.push(paint(g, 0xb5afa3));
      for (const r of [-0.76, 0.76]) { const q = new THREE.BoxGeometry(0.1, 0.16, 6.3); q.translate(r, 0, 0); q.rotateY(yaw); q.translate(mx, RAIL_Y, mz); vp.push(paint(q, 0x3a3836)); }
      for (const r of [-3.1, 3.1]) { const q = new THREE.BoxGeometry(0.2, 0.9, 6.3); q.translate(r, 0, 0); q.rotateY(yaw); q.translate(mx, RAIL_Y, mz); vp.push(paint(q, 0xcfc9bc)); }
      if ((i / 6) % 5 === 0) { const gy = -C.EMB - 1; vp.push(paint(box(1.6, RAIL_Y - 1.1 - gy, 4.6, mx, (RAIL_Y - 1.1 + gy) / 2, mz, yaw), 0xa7a195)); }
    }
    add(new THREE.Mesh(merge(vp), conc), { shadow: true, receive: true });
  }
  // ---------- the train (WAP-7 style loco + LHB coaches) ----------
  {
    const mkTex = (draw, w = 1024, h = 128) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
    const coachSide = (lit) => (g, w, h) => {
      g.fillStyle = lit ? '#000' : '#8a1f1f'; g.fillRect(0, 0, w, h);
      if (!lit) { g.fillStyle = '#b9b9b2'; g.fillRect(0, 34, w, 4); g.fillRect(0, 74, w, 4); g.fillStyle = '#5e1414'; g.fillRect(0, h - 10, w, 10); }
      for (let x = 70; x < w - 70; x += 52) { g.fillStyle = lit ? '#ffd796' : '#1a2026'; g.fillRect(x, 42, 36, 27); }
      if (!lit) { g.fillStyle = '#4a1010'; for (const x of [14, w - 50]) g.fillRect(x, 26, 36, 92); }
    };
    const locoSide = (g, w, h) => {
      g.fillStyle = '#ece4cf'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#b3261e'; g.fillRect(0, 70, w, 58);
      g.fillStyle = '#1f3f8a'; g.fillRect(0, 62, w, 8);
      g.fillStyle = '#1a2026'; g.fillRect(24, 22, 70, 34); g.fillRect(w - 94, 22, 70, 34);
      g.fillStyle = '#7a7a76'; for (let x = 180; x < w - 180; x += 40) g.fillRect(x, 18, 24, 36);
    };
    const flatUV = (geo, u, v) => { const uv = geo.attributes.uv; for (let i = 8; i < 24; i++) uv.setXY(i, u, v); return geo; };
    const body = (L) => { const g = new THREE.BoxGeometry(3.1, 3.3, L); g.translate(0, 2.75, 0); return flatUV(g, 0.5, 0.97); };
    const cMat = new THREE.MeshStandardMaterial({ map: mkTex(coachSide(false)), emissiveMap: mkTex(coachSide(true)), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.5, metalness: 0.2 });
    const lMat = new THREE.MeshStandardMaterial({ map: mkTex(locoSide), roughness: 0.5, metalness: 0.2 });
    onNight((n) => { cMat.emissiveIntensity = n * 1.2; });
    const NC = 18, CL = 22.3, GAP = 1.0, LL = 20.5;
    const frame = (L, roofC) => merge([
      paint(new THREE.CylinderGeometry(1.75, 1.75, L, 12, 1, false, Math.PI - 0.9, 1.8).rotateX(Math.PI / 2).scale(1.13, 0.55, 1).translate(0, 3.8, 0), roofC),
      paint(box(2.6, 0.6, 2.8, 0, 0.75, L / 2 - 3), 0x222426), paint(box(2.6, 0.6, 2.8, 0, 0.75, -L / 2 + 3), 0x222426),
      paint(box(2.2, 0.5, L - 2, 0, 0.95, 0), 0x2b2d30),
    ]);
    const fMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.3 });
    const coachB = new THREE.InstancedMesh(body(CL), cMat, NC), coachF = new THREE.InstancedMesh(frame(CL, 0x7c8186), fMat, NC);
    const locoB = new THREE.InstancedMesh(body(LL), lMat, 1), locoF = new THREE.InstancedMesh(frame(LL, 0x9a9c98), fMat, 1);
    for (const m of [coachB, coachF, locoB, locoF]) { m.frustumCulled = false; m.castShadow = true; add(m); }
    const hp = new Float32Array(3), hg = new THREE.BufferGeometry(); hg.setAttribute('position', new THREE.BufferAttribute(hp, 3));
    const hm = new THREE.PointsMaterial({ size: 5, map: TX.dotTexture(), color: 0xfff2d0, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    onNight((n) => { hm.opacity = 0.25 + n * 0.75; });
    const hpt = new THREE.Points(hg, hm); hpt.frustumCulled = false; add(hpt);
    const st = { s: 900, dir: 1, wait: 0 }, SP = 24, TRAIN = LL + NC * (CL + GAP), o = new THREE.Object3D();
    const at2 = (s, dir) => {
      const u = Math.max(0, Math.min(rail.n - 2, dir > 0 ? s : rail.n - 1 - s)), i = Math.floor(u), t = u - i;
      const x = rail.x[i] + (rail.x[i + 1] - rail.x[i]) * t, z = rail.z[i] + (rail.z[i + 1] - rail.z[i]) * t;
      const j = Math.min(rail.n - 1, i + 3), h = Math.max(0, i - 3);
      let yaw = Math.atan2(rail.x[j] - rail.x[h], rail.z[j] - rail.z[h]); if (dir < 0) yaw += Math.PI;
      return { x, z, yaw };
    };
    const put = (im, i, p) => { o.position.set(p.x, RAIL_Y + 0.08, p.z); o.rotation.set(0, p.yaw, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); };
    W.train = st;
    onTick((t, dt) => {
      if (st.wait > 0) { st.wait -= dt; return; }
      st.s += SP * dt;
      if (st.s > rail.n + TRAIN) { st.s = 0; st.dir = -st.dir; st.wait = 25 + R() * 30; }
      const head = at2(st.s - LL / 2, st.dir); put(locoB, 0, head); put(locoF, 0, head);
      const hd = at2(st.s, st.dir); hp[0] = hd.x; hp[1] = RAIL_Y + 3.0; hp[2] = hd.z; hg.attributes.position.needsUpdate = true;
      for (let i = 0; i < NC; i++) { const p = at2(st.s - LL - GAP - (i + 0.5) * (CL + GAP), st.dir); put(coachB, i, p); put(coachF, i, p); }
      for (const m of [coachB, coachF, locoB, locoF]) m.instanceMatrix.needsUpdate = true;
    });
  }

  // =====================================================================
  // Atal Path elevated corridor into the city
  // =====================================================================
  {
    const AH = C.ATAL_HW, xa = C.ATAL_END - 520, out = newOut(), { cp, sp } = out;
    const joints = []; for (let x = -64; x > xa; x -= 32) joints.push(x);
    for (const id of ['atalS', 'atalN']) {
      deck(strips[id], xa, -40, { centre: true, joints }, out);
    }
    // the shared ring-end apron (median ends here)
    deck(strips.atalJ, -40, -33, { edgeLines: false }, out);
    // median cap between the two inner barriers
    cp.push(paint(extrude(path(strips.atalMed, xa, -40), rect(-0.32, 0.32, 0.9, 1.0)), 0xd3cec2));
    // twin box girders + hammerhead piers with bearings and drain downpipes
    for (const sg of [-1, 1]) cp.push(paint(extrude(path(strips.atalJ, xa, -40), [[sg * 4.2 - 2.0, -2.3], [sg * 4.2 + 2.0, -2.3], [sg * 4.2 + 2.7, -0.62], [sg * 4.2 - 2.7, -0.62]]), 0xb1ab9f));
    for (let x = -64; x > xa; x -= 32) {
      const b = -C.EMB;
      cp.push(paint(box(2.0, -3.4 - b, 3.2, x, (-3.4 + b) / 2, CZ), 0xa7a195));
      const cap = new THREE.BoxGeometry(2.2, 1.2, 15.6), pp = cap.attributes.position;
      for (let i = 0; i < pp.count; i++) if (pp.getY(i) < 0) pp.setZ(i, pp.getZ(i) * 0.35);
      cap.computeVertexNormals(); cap.translate(x, -2.9, CZ); cp.push(paint(cap, 0xa7a195));
      for (const zz of [-5.6, -2.8, 2.8, 5.6]) sp.push(paint(box(0.6, 0.18, 0.6, x, -2.22, CZ + zz), 0x2e2f30));
      sp.push(paint(cyl(0.09, 0.09, -2.4 - b, 6, x + 1.08, (-2.4 + b) / 2, CZ + 1.2), 0x4a4d4f));
    }
    flush(out);
    // twin-arm median lamps
    for (let x = -50; x > xa; x -= 36) {
      lamps.push(paint(cyl(0.1, 0.16, 10, 8, x, 1.0 + 5, CZ), 0x8a8f94));
      for (const s of [-1, 1]) { lamps.push(paint(box(0.08, 0.08, 2.2, x, 10.85, CZ + s * 1.1), 0x8a8f94)); heads.push(box(0.55, 0.13, 0.28, x, 10.75, CZ + s * 2.1)); haloAt(x, 10.55, CZ + s * 2.1, 0xffd9a0, 1.1); pools.push(decal(x, CZ + s * 4.2, 0.06, 12, 12, 0, 0xfff0d8, 0.45)); }
    }
    const sg = TX.signTexture(['अटल पथ · बोरिंग रोड · राजा बाजार', '←  ATAL PATH · BORING ROAD · RAJA BAZAR'], { hwy: true, w: 1024, h: 256, bg: '#0d5a2a', fg: '#ffffff', border: '#ffffff', font: (j) => (j === 0 ? 'bold 60px "Kohinoor Devanagari", "Noto Sans Devanagari", Arial' : 'bold 42px Arial') });
    const sm = new THREE.MeshStandardMaterial({ map: sg, emissiveMap: sg, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.6 });
    onNight((n) => { sm.emissiveIntensity = n * 0.55; });
    const gx = -58, board = new THREE.PlaneGeometry(7.4, 1.85); board.rotateY(Math.PI / 2); board.translate(gx, 7.2, CZ + 4.2);
    add(new THREE.Mesh(board, sm));
    bars.push(paint(box(0.3, 2.0, 7.7, gx - 0.2, 7.2, CZ + 4.2), 0x30343a), paint(cyl(0.22, 0.26, 8.4, 8, gx - 0.2, 4.2, CZ + AH - 0.2), 0x8a8f94), paint(box(0.4, 0.4, AH, gx - 0.2, 8.3, CZ + AH / 2), 0x8a8f94));
    postSign('atal', 3.0, 1.5, -90, 0.02, CZ + AH - 0.6, Math.PI / 2, 1.8);
    postSign('s50', 1.0, 1.0, -140, 0.02, CZ + AH - 0.6, Math.PI / 2);
    postSign('s50', 1.0, 1.0, C.ATAL_END + 60, 0.02, CZ - AH + 0.6, -Math.PI / 2);
    barricade(C.ATAL_END - 6, CZ - AH, CZ + AH, 0.02, bars);
  }

  // =====================================================================
  // Mahatma Gandhi Setu (Gai Ghat): concrete approach from the city, rebuilt steel through-trusses over the river
  // =====================================================================
  {
    const S = GS.S, g = C.setuY, xs = C.SETU_FOOT - 420, T0 = GS.T0, SSP = GS.SSP, NS = GS.NS, T1 = GS.T1, H = GS.H;
    const out = newOut(), { cp, sp } = out, col = 0x9fa7ac;
    const joints = []; for (let i = 0; i <= NS; i++) joints.push(T0 + i * SSP);
    for (const id of ['setuS', 'setuN']) {
      const s = strips[id], zc = s.zc(0);
      deck(s, xs, T1, { joints, pipes: true }, out);
      cp.push(paint(extrude(path(s, xs, T0 + 2), [[-3.3, -2.4], [3.3, -2.4], [4.0, -0.62], [-4.0, -0.62]]), 0xa9a397));
      // through-truss spans
      const yb = C.SETU_DECK - 1.0, yt = yb + 9.2, zo = H + 0.3;
      for (let sI = 0; sI < NS; sI++) {
        const a = T0 + sI * SSP + 0.6, b = a + SSP - 1.2, p = (b - a) / 12;
        for (const zz of [zc - zo, zc + zo]) trussPlane(sp, a, b, zz, yb, yt, 12, col, 0.9, 0.5);
        for (let i = 0; i <= 12; i++) {
          const x = a + i * p;
          beam(sp, x, yb - 0.25, zc - zo, x, yb - 0.25, zc + zo, 0.75, col, 0.4);            // cross girders under the slab
          if (i > 0 && i < 12) beam(sp, x, yt, zc - zo, x, yt, zc + zo, 0.45, col);
          if (i > 0 && i < 11) beam(sp, x, yt, zc - zo, x + p, yt, zc + zo, 0.22, col);
        }
        for (const zz of [-2.2, 2.2]) sp.push(paint(box(b - a, 0.5, 0.3, (a + b) / 2, yb + 0.12, zc + zz), col));   // stringers
        // portal frames with knee braces
        for (const x of [a + p, b - p]) {
          sp.push(paint(box(0.35, 1.5, 2 * zo, x, yt - 0.9, zc), col));
          for (const sg of [-1, 1]) beam(sp, x, yt - 1.6, zc + sg * zo, x, yt - 0.2, zc + sg * (zo - 1.8), 0.3, col);
        }
        // truss-mounted luminaires on the outer vertical every other panel
        const sgO = id === 'setuN' ? 1 : -1;
        for (let i = 2; i < 12; i += 4) {
          const x = a + i * p, z = zc + sgO * (zo - 0.3);
          beam(sp, x, yb + 8.0, z, x, yb + 8.0, z - sgO * 1.6, 0.12, 0x8a8f94);
          heads.push(box(0.5, 0.12, 0.3, x, yb + 7.9, z - sgO * 1.7));
          haloAt(x, yb + 7.65, z - sgO * 1.7, 0xffd9a0, 1.0); chain.push(x, yb + 7.75, z - sgO * 1.7);
          pools.push(decal(x, z - sgO * 3.2, C.SETU_DECK + 0.06, 11, 10, 0, 0xfff0d8, 0.4));
          if (sgO < 0 && x > C.WATER_X + 20 && x < 1150) streaks.push(decal(x, S - 66, C.WATER_Y + 0.03, 2.4, 120, 0, 0xffc070, 0.45));
        }
      }
      // name boards on the first portal, each direction
      sign('gs', 3.6, 1.8, T0 + 0.6 + SSP / 12, yb + 7.4, zc, -Math.PI / 2);
      sign('gs', 3.6, 1.8, T1 - 0.6 - SSP / 12, yb + 7.4, zc, Math.PI / 2);
      sign('hgt', 0.9, 0.9, T0 + 0.6 + SSP / 12, yb + 7.4, zc - 2.6, -Math.PI / 2);
    }
    // approach piers: wall piers under both carriageways (one sits on the Ganga Path median)
    const pierXs = [];
    for (let x = xs + 40; x < T0 - 10; x += 34) if (x < -26 || x > 30) pierXs.push(x);
    pierXs.push(-26, 0, T0 - 4);
    for (const x of pierXs) {
      const top = g(x) - 2.5, b = x < -36 ? -C.EMB : x < 22 ? (x > -16.3 ? 0.15 : -C.EMB) : ground(x);
      if (top - b < 2) continue;
      const w = Math.abs(x) < 1 ? 1.4 : 2.2;
      cp.push(paint(box(w, top - b, 19.5, x, (top + b) / 2, S), 0xa59f92));
      cp.push(paint(box(w + 0.6, 0.9, 21, x, top + 0.2, S - 0.25), 0xa59f92));
      for (const zz of [-GS.L - 2.4, -GS.L + 2.4, GS.L - 2.4, GS.L + 2.4]) sp.push(paint(box(0.7, 0.2, 0.7, x, top + 0.75, S + zz), 0x2e2f30));
    }
    W.addOBB(0, S, 0.75, 9.8);
    // river piers: the old hollow concrete piers with cutwaters, new pier caps and bearings for the steel spans
    for (let sI = 0; sI <= NS; sI++) {
      const x = T0 + sI * SSP, b = ground(x), top = C.SETU_DECK - 2.6;
      cp.push(paint(box(4.2, top - b, 20, x, (top + b) / 2, S), 0xa59f92));
      for (const e of [-1, 1]) cp.push(paint(cyl(2.1, 2.1, top - b, 16, x, (top + b) / 2, S + e * 10), 0xa59f92));
      cp.push(paint(box(5.4, 1.4, 23, x, top - 0.2, S), 0x9b958a));
      for (const zz of [-GS.L - H - 0.5, -GS.L + H + 0.5, GS.L - H - 0.5, GS.L + H + 0.5]) for (const dx of [-1.2, 1.2]) sp.push(paint(box(1.1, 0.5, 1.1, x + dx, top + 0.75, S + zz), 0x3b3d3e));
      if (x > C.WATER_X) cp.push(paint(box(6.2, 1.2, 24, x, C.WATER_Y + 0.2, S), 0x8a8477));
    }
    // ---------- Gai Ghat link ramp: ring -> beside the north deck -> merge ----------
    {
      const s = strips.link;
      deck(s, 34, GS.MB, { centre: true, joints: [70, 110, 150, 190, 230] }, out);
      cp.push(paint(extrude(path(s, 37, GS.MB), [[-2.6, -2.2], [2.6, -2.2], [3.4, -0.62], [-3.4, -0.62]]), 0xb1ab9f));
      const ms = path(strips.merge, GS.MA, GS.MB);   // fill the joint between the link and the deck
      out.as.push(band(ms, -0.3, 0.3, 0.01)); cp.push(paint(extrude(ms, rect(-0.3, 0.3, -0.62, -0.02)), 0xbdb8ac));
      const xc = path(strips.cross, GS.XA, GS.XB);
      out.as.push(band(xc, -0.8, 0.8, 0.01)); cp.push(paint(extrude(xc, rect(-0.8, 0.8, -0.62, -0.02)), 0xbdb8ac));
      for (const x of [GS.XA - 0.6, GS.XB + 0.6]) bars.push(paint(box(1.2, 0.9, 1.4, x, C.SETU_DECK + 0.45, GS.S), 0xf2c21b));
      for (let x = 62; x < GS.MA; x += 30) {
        const y = linkY(x), z = linkZ(x), b = C.floodHeight(x, z) - 0.5, top = y - 2.2;
        if (top - b < 1.5) continue;
        cp.push(paint(cyl(1.0, 1.1, top - 0.9 - b, 16, x, (top - 0.9 + b) / 2, z), 0xaaa498));
        cp.push(paint(box(1.6, 0.9, 6.0, x, top - 0.45, z), 0xaaa498));
      }
      // abutment at the roundabout
      cp.push(paint(box(4, 10.5, 9, 35.5, -5.35, C.ZEND), 0xa59f92));
      // gore nose + crash cushion where the link closes
      bars.push(paint(box(1.4, 0.9, 2.2, GS.MB + 0.2, C.SETU_DECK + 0.45, linkZ(GS.MB) - 0.5), 0xf2c21b));
      sign('chev', 2.0, 0.5, GS.MB - 0.55, C.SETU_DECK + 1.1, linkZ(GS.MB) - 0.5, -Math.PI / 2);
      postSign('link', 3.6, 1.8, 48, linkY(48), linkZ(48) - LINK.hw + 0.9, -Math.PI / 2, 2.0);
      postSign('s40', 1.0, 1.0, 100, linkY(100), linkZ(100) + LINK.hw - 0.9, -Math.PI / 2);
      postSign('back', 3.6, 1.8, GS.MA - 40, C.SETU_DECK + FOOT_H, GS.N + H - 0.9, Math.PI / 2, 2.0);
      for (let x = 60; x < GS.MA; x += 32) { const sgn = x % 64 < 32 ? 1 : -1; lampPost(x, linkY(x) + 1.0, linkZ(x) + sgn * (LINK.hw - 0.3), -sgn, 9); }
    }
    flush(out);
    // approach lamps on the outer edges
    for (let x = xs + 20, i = 0; x < T0; x += 35, i++) for (const sg of [-1, 1]) {
      if (x > GS.MA - 12 && x < GS.MB + 12 && sg > 0) continue;
      const z = S + sg * (GS.L + H) - sg * 0.3;
      lampPost(x, g(x) + 1.0, z, -sg, 8); pools.push(onDeck(decal(x, z - sg * 2.4, 0, 11, 10, 0, 0xfff0d8, 0.4), g, 0.06));
    }
    postSign('s40', 1.0, 1.0, -300, g(-300) + FOOT_H, S - GS.L - H + 0.9, -Math.PI / 2);
    postSign('km', 0.7, 0.35, 600, C.SETU_DECK + FOOT_H, S - GS.L - H + 0.9, -Math.PI / 2, 0.45);
    for (const zc of [S - GS.L, S + GS.L]) { barricade(GS.E + 0.6, zc - H, zc + H, C.SETU_DECK, bars); barricade(GS.W - 0.6, zc - H, zc + H, g(GS.W), bars); }
  }

  add(new THREE.Mesh(merge(bars), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })), { shadow: true });
  add(new THREE.Mesh(merge(signs), signMat));
  add(new THREE.Mesh(merge(posts), metal), { shadow: true });
  add(new THREE.Mesh(merge(lamps), metal), { shadow: true });
  // the chain of bridge lamps stays readable across the river at night (no fog on these)
  { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(chain, 3));
    const m = new THREE.PointsMaterial({ size: 1.6, map: TX.dotTexture(), color: 0xffcf8a, fog: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    onNight((n) => { m.opacity = n * 0.85; });
    const p = new THREE.Points(g, m); p.renderOrder = 3; add(p); }
  add(new THREE.Mesh(merge(heads), lampHeadMat));
}
