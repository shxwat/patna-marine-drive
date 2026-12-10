// Facade atlas for the Patna mohalla houses (procedural canvas layout over real PBR surfaces).
// 8 x 8 cells of 256 px; one cell = one bay (3.2 m) x one storey (3.2 m), 80 px per metre (the colour map is
// drawn at 2x, 160 px per metre, unless quality is low).
//  map:      RGB = colour (multiplies the plaster / concrete / shutter scans, or is the final colour of glass,
//            frames, grills, doors and signboards), A = drip mask (algae runs under sills, src/render/house-pbr.js)
//  surf:     class weights R = painted plaster (takes the house colour), G = brick, B = RCC concrete,
//            A = ribbed metal shutter; whatever is left keeps the atlas colour
//  emissive: RGB = night emission of the window glass, A = room mask (interior mapping behind clear glass)
import * as THREE from 'three';
import { rng } from '../core/geo.js';

export const CELLS = 8, CPX = 256, CELL_M = 3.2;
const PX = CPX / CELL_M, SIZE = CELLS * CPX;

// cell ids (col, row)
export const CELL = {
  win: [[0, 0], [1, 0], [2, 0], [3, 0], [4, 0], [7, 0]],   // upper-floor window bays on plaster
  balconyDoor: [5, 0], bathroom: [6, 0],
  shopShut: [[0, 1], [4, 1]], shopOpen: [[1, 1], [5, 1]], door: [2, 1], groundWin: [3, 1], posters: [6, 1], stairOpen: [7, 1],
  side: [[0, 2], [1, 2], [2, 2], [3, 2], [6, 2], [7, 2]], sideWin: [[4, 2], [5, 2]],
  brick: [0, 3], brickWin: [1, 3], brickGrill: [2, 3], brickDoor: [3, 3], frameOpen: [4, 3], brickPlain: [5, 3], cement: [6, 3], cementWin: [7, 3],
  bwall: [0, 4], bwallBrick: [1, 4], gate: [2, 4], bwallAd: [3, 4], roof: [4, 4], parapetIn: [5, 4], tin: [6, 4], tinBlue: [7, 4],
  apt: [[0, 5], [1, 5], [2, 5], [3, 5]], aptSide: [4, 5], aptStair: [5, 5], aptShop: [6, 5], aptBlank: [7, 5],
};

// uv rect of a cell, inset against mip bleed; v follows DataTexture rows (v = 0 at the canvas top)
export function cellUV([c, r], v0 = 0, v1 = 1) {
  const e = 3 / SIZE, u0 = c / CELLS + e, u1 = (c + 1) / CELLS - e;
  const top = r / CELLS + e, bot = (r + 1) / CELLS - e;
  // v0/v1 = fraction of the storey height from the floor (0) to the ceiling (1)
  return [u0, bot + (top - bot) * v0, u1, bot + (top - bot) * v1];
}

export function buildAtlas({ low = false } = {}) {
  const K = low ? 1 : 2;   // colour map supersampling
  const mk = (k = 1) => { const c = document.createElement('canvas'); c.width = c.height = SIZE * k; const g = c.getContext('2d', { willReadFrequently: true }); g.scale(k, k); return g; };
  const C = mk(K), M = mk(), E = mk(), I = mk(), S = mk(), H = mk();   // I = room mask: 1 where a room shows through clear glass
  for (const g of [M, I, E, S, H]) { g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE); }
  const R = rng(5150);
  let ox = 0, oy = 0;                       // current cell origin (px)
  const X = (m) => ox + m * PX, Y = (m) => oy + CPX - m * PX;   // metres from the cell's bottom-left
  const CLS = { raw: '#000', plaster: '#f00', brick: '#0f0', concrete: '#00f', shutter: '#000' };
  // rectangle in metres (x, y = bottom-left), colour, plaster (tint) flag, emission, room mask, surface class
  const rect = (x, y, w, h, col, tint = 0, em = null, room = 0, cls = null) => {
    const k = cls || (tint ? 'plaster' : 'raw');
    const a = [X(x), Y(y + h), w * PX, h * PX];
    C.fillStyle = col; C.fillRect(...a);
    I.fillStyle = room ? '#fff' : '#000'; I.fillRect(...a);
    S.fillStyle = CLS[k]; S.fillRect(...a);
    H.fillStyle = k === 'shutter' ? '#fff' : '#000'; H.fillRect(...a);
    M.fillStyle = '#000'; M.fillRect(...a);
    if (em) { E.fillStyle = em; E.fillRect(...a); }
  };
  const shade = (x, y, w, h, col, a) => { C.globalAlpha = a; C.fillStyle = col; C.fillRect(X(x), Y(y + h), w * PX, h * PX); C.globalAlpha = 1; };
  const cell = ([c, r]) => { ox = c * CPX; oy = r * CPX; };
  // plaster: flat near white (the PBR scan and the house paint give it its look), a few hairline cracks,
  // a faint shadow under the slab
  const plaster = (base = '#f1efe9', cracks = 1) => {
    rect(0, 0, CELL_M, CELL_M, base, 1);
    C.globalAlpha = 0.22; C.strokeStyle = '#6a6258'; C.lineWidth = 0.6;
    for (let i = 0; i < cracks; i++) {
      if (R() < 0.4) continue;
      let x = ox + R() * CPX, y = oy + R() * CPX * 0.7; C.beginPath(); C.moveTo(x, y);
      for (let k = 0; k < 7; k++) { x += (R() - 0.5) * 14; y += 3 + R() * 10; C.lineTo(x, y); }
      C.stroke();
    }
    C.globalAlpha = 1;
    shade(0, CELL_M - 0.16, CELL_M, 0.16, '#6d665b', 0.06);
  };
  // algae / dirt runs from a sill: drawn into the drip mask, coloured in the shader
  const streaks = (x, y, w, len = 1.2) => {
    for (let i = 0; i < 9; i++) {
      const sx = X(x + R() * w), sy = Y(y), l = len * PX * (0.3 + R() * 0.9);
      const g = M.createLinearGradient(0, sy, 0, sy + l);
      g.addColorStop(0, `rgba(255,255,255,${0.35 + R() * 0.4})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      M.fillStyle = g; M.fillRect(sx, sy, 1.5 + R() * 6, l);
    }
    const g = M.createLinearGradient(0, Y(y), 0, Y(y) + 0.25 * PX);   // wet band right under the sill
    g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    M.fillStyle = g; M.fillRect(X(x - 0.05), Y(y), (w + 0.1) * PX, 0.25 * PX);
  };
  const glass = (x, y, w, h, lit = '#ffcf8f') => {
    const g = C.createLinearGradient(0, Y(y + h), 0, Y(y));
    g.addColorStop(0, '#20272b'); g.addColorStop(1, '#111517');
    C.fillStyle = g; C.fillRect(X(x), Y(y + h), w * PX, h * PX);
    // dust film and a soft sky reflection (the shader adds the room and the fresnel)
    C.globalAlpha = 0.12; C.fillStyle = '#a9b8bf'; C.beginPath();
    C.moveTo(X(x), Y(y + h)); C.lineTo(X(x + w * 0.5), Y(y + h)); C.lineTo(X(x + w * 0.15), Y(y)); C.lineTo(X(x), Y(y)); C.fill();
    C.globalAlpha = 0.18; C.fillStyle = '#8a8070'; C.fillRect(X(x), Y(y + 0.12), w * PX, 0.12 * PX); C.globalAlpha = 1;
    S.fillStyle = '#000'; S.fillRect(X(x), Y(y + h), w * PX, h * PX);
    H.fillStyle = '#000'; H.fillRect(X(x), Y(y + h), w * PX, h * PX);
    M.fillStyle = '#000'; M.fillRect(X(x), Y(y + h), w * PX, h * PX);
    I.fillStyle = '#fff'; I.fillRect(X(x), Y(y + h), w * PX, h * PX);
    E.fillStyle = lit; E.fillRect(X(x), Y(y + h), w * PX, h * PX);
  };
  // raw (keeps its own colour) rectangle on every mask
  const raw = (x, y, w, h, col) => {
    C.fillStyle = col; C.fillRect(X(x), Y(y + h), w * PX, h * PX);
    for (const [g, c] of [[S, '#000'], [H, '#000'], [I, '#000'], [M, '#000']]) { g.fillStyle = c; g.fillRect(X(x), Y(y + h), w * PX, h * PX); }
  };
  // steel window grill: square bars (lit edge, dark edge, a soft shadow on the glass) + two flats
  const grill = (x, y, w, h, col = '#24302a', step = 0.12, diamond = false) => {
    const lite = shadeHex(col, 1.3), dark = shadeHex(col, 0.5), bw = 2.2;
    const bar = (px, py, pw, ph, vertical) => {
      C.globalAlpha = 0.35; C.fillStyle = '#000'; C.fillRect(px + 1.4, py + 1.4, pw, ph); C.globalAlpha = 1;   // shadow
      raw((px - ox) / PX, (oy + CPX - py - ph) / PX, pw / PX, ph / PX, col);
      C.fillStyle = lite; if (vertical) C.fillRect(px, py, pw * 0.35, ph); else C.fillRect(px, py, pw, ph * 0.35);
      C.fillStyle = dark; if (vertical) C.fillRect(px + pw * 0.7, py, pw * 0.3, ph); else C.fillRect(px, py + ph * 0.7, pw, ph * 0.3);
    };
    for (let gx = x + step / 2; gx < x + w; gx += step) bar(X(gx) - bw / 2, Y(y + h), bw, h * PX, true);
    for (const t of [0.33, 0.66]) bar(X(x), Y(y + h * t) - 2, w * PX, 3.4, false);
    if (diamond) {
      C.save(); C.beginPath(); C.rect(X(x), Y(y + h), w * PX, h * PX); C.clip();
      for (const [c, lw, o] of [['rgba(0,0,0,.3)', 2.4, 1.2], [col, 2, 0], [lite, 0.7, -0.5]]) {
        C.strokeStyle = c; C.lineWidth = lw; C.beginPath();
        for (let gx = x - h; gx < x + w; gx += 0.35) { C.moveTo(X(gx) + o, Y(y) + o); C.lineTo(X(gx + h) + o, Y(y + h) + o); C.moveTo(X(gx + h) + o, Y(y) + o); C.lineTo(X(gx) + o, Y(y + h) + o); }
        C.stroke();
      }
      C.restore();
      S.save(); I.save(); for (const g of [S, I]) { g.beginPath(); g.rect(X(x), Y(y + h), w * PX, h * PX); g.clip(); g.strokeStyle = '#000'; g.lineWidth = 2.2; g.beginPath();
        for (let gx = x - h; gx < x + w; gx += 0.35) { g.moveTo(X(gx), Y(y)); g.lineTo(X(gx + h), Y(y + h)); g.moveTo(X(gx + h), Y(y)); g.lineTo(X(gx), Y(y + h)); }
        g.stroke(); } S.restore(); I.restore();
    }
  };
  // window frame: 'wood' (teak / sal, varnished, grain), 'alu' (anodised aluminium) or painted steel
  const frame = (x, y, w, h, col = '#d8d2c4', t = 0.06, kind = null) => {
    kind = kind || (col === '#d8d2c4' || col === '#d9d4c7' || col === '#cfc9bc' ? 'alu' : R() < 0.5 ? 'wood' : 'steel');
    const base = kind === 'wood' ? ['#6b4528', '#5a3a22', '#7a5233'][(R() * 3) | 0] : kind === 'alu' ? '#b9bcbb' : col;
    const parts = [[x - t, y - t, w + 2 * t, t], [x - t, y + h, w + 2 * t, t], [x - t, y, t, h], [x + w, y, t, h], [x + w / 2 - t / 3, y, t * 0.66, h]];
    for (const [a, b, c, d] of parts) {
      raw(a, b, c, d, base);
      if (kind === 'wood') { C.globalAlpha = 0.25; C.strokeStyle = '#2e1c10'; C.lineWidth = 0.5; C.beginPath();
        for (let k = 0; k < 4; k++) { if (c > d) { const yy = Y(b + d * (k + 0.5) / 4); C.moveTo(X(a), yy); C.lineTo(X(a + c), yy + (R() - 0.5)); } else { const xx = X(a + c * (k + 0.5) / 4); C.moveTo(xx, Y(b)); C.lineTo(xx + (R() - 0.5), Y(b + d)); } }
        C.stroke(); C.globalAlpha = 1; }
      if (kind === 'alu') { const g = C.createLinearGradient(X(a), 0, X(a + c), 0); g.addColorStop(0, 'rgba(255,255,255,.25)'); g.addColorStop(1, 'rgba(0,0,0,.15)'); C.fillStyle = g; C.fillRect(X(a), Y(b + d), c * PX, d * PX); }
    }
    shade(x, y + h - 0.03, w, 0.03, '#000', 0.35);   // reveal shadow inside the top frame
    shade(x, y, 0.025, h, '#000', 0.25);
  };
  const shutters = (x, y, w, h, col, open = 0) => {   // wooden / steel double shutters with panels
    const half = w / 2;
    for (const [sx, o] of [[x, open], [x + half, 0]]) {
      if (o) continue;
      raw(sx, y, half, h, col);
      for (const py of [y + 0.05, y + h * 0.52]) {
        const ph = py === y + 0.05 ? h * 0.45 : h * 0.43;
        shade(sx + 0.05, py, half - 0.1, ph, '#000', 0.12);
        shade(sx + 0.05, py + ph - 0.015, half - 0.1, 0.015, '#000', 0.35);
        shade(sx + 0.05, py, half - 0.1, 0.012, '#fff', 0.25);
      }
      shade(sx + half - 0.03, y, 0.03, h, '#000', 0.35);
      for (let i = 0; i < 5; i++) shade(sx + R() * half, y + R() * h, 0.04 + R() * 0.1, 0.01, '#fff', 0.12);   // chipped paint
    }
  };
  const sill = (x, y, w) => { rect(x - 0.08, y - 0.07, w + 0.16, 0.07, '#d8d3c8', 1); shade(x - 0.08, y - 0.1, w + 0.16, 0.03, '#000', 0.25); };
  // unplastered brick (the real brick scan, world space)
  const bricks = (x0, y0, w, h) => rect(x0, y0, w, h, '#a8654a', 0, null, 0, 'brick');
  const concrete = (x, y, w, h, col = '#9d978c') => rect(x, y, w, h, col, 0, null, 0, 'concrete');
  // rolling shutter: the ribbed metal scan tinted by the paint; bottom rail, lock, rust and dust
  const shutter = (x, y, w, h, col) => {
    rect(x, y, w, h, col, 0, null, 0, 'shutter');
    shade(x, y, w, 0.3, '#3a3328', 0.3);
    for (let i = 0; i < 7; i++) shade(x + R() * w, y + R() * h * 0.7, 0.03 + R() * 0.05, 0.5 + R() * 0.9, '#6a3a1c', 0.18);  // rust runs
    for (let i = 0; i < 3; i++) shade(x + R() * w * 0.8, y + 0.5 + R() * h * 0.6, 0.2 + R() * 0.4, 0.3 + R() * 0.4, '#e8e4da', 0.10);   // old poster ghosts
    raw(x, y, w, 0.07, '#3c3b37');
    raw(x + w / 2 - 0.12, y + 0.08, 0.24, 0.1, '#2b2a27'); raw(x + w / 2 - 0.05, y + 0.1, 0.1, 0.06, '#8d8c85');   // padlock hasp
    raw(x - 0.06, y, 0.06, h + 0.12, '#55554f'); raw(x + w, y, 0.06, h + 0.12, '#55554f');   // guide channels
    raw(x - 0.06, y + h, w + 0.12, 0.14, '#4a4944');   // roll box
  };
  // printed flex banner: photo-print gradient, outlined Devanagari name, English line, phone strip,
  // emblem, sun-fade, sheen, creases and dust; a thin angle-iron frame
  let shopNo = 0;
  const board = (x, y, w, h, bg, fg) => {
    const [hi, en, kind] = SHOPS[shopNo++ % SHOPS.length];
    raw(x - 0.03, y - 0.03, w + 0.06, h + 0.06, '#5c5b56');
    const x0 = X(x), y0 = Y(y + h), pw = w * PX, ph = h * PX;
    const g = C.createLinearGradient(x0, y0, x0 + pw * 0.4, y0 + ph);
    g.addColorStop(0, shadeHex(bg, 1.25)); g.addColorStop(0.6, bg); g.addColorStop(1, shadeHex(bg, 0.7));
    C.fillStyle = g; C.fillRect(x0, y0, pw, ph);
    // emblem disc with a ring (most flex boards carry a deity / product image there)
    const r = ph * 0.36, cx = x0 + r + ph * 0.12, cy = y0 + ph * 0.45;
    const eg = C.createRadialGradient(cx - r * 0.3, cy - r * 0.3, 1, cx, cy, r);
    eg.addColorStop(0, '#fff6d8'); eg.addColorStop(0.6, KIND_COL[kind] || '#e0a030'); eg.addColorStop(1, shadeHex(KIND_COL[kind] || '#e0a030', 0.5));
    C.fillStyle = eg; C.beginPath(); C.arc(cx, cy, r, 0, Math.PI * 2); C.fill();
    C.strokeStyle = fg; C.lineWidth = 1.2; C.stroke();
    // phone strip
    C.fillStyle = shadeHex(bg, 0.5); C.fillRect(x0, y0 + ph * 0.8, pw, ph * 0.2);
    C.save(); C.textAlign = 'center'; C.textBaseline = 'middle';
    const tx = x0 + (pw + r * 2 + ph * 0.12) / 2, tw = pw - r * 2 - ph * 0.3;
    const fit = (t, size, font) => { let f = size; C.font = `bold ${f}px ${font}`; while (C.measureText(t).width > tw && f > 4) { f -= 0.5; C.font = `bold ${f}px ${font}`; } };
    fit(hi, ph * 0.42, DEVA);
    C.lineJoin = 'round'; C.lineWidth = 1.6; C.strokeStyle = shadeHex(bg, 0.35); C.strokeText(hi, tx, y0 + ph * 0.3);
    C.fillStyle = fg; C.fillText(hi, tx, y0 + ph * 0.3);
    fit(en, ph * 0.2, '"Helvetica Neue", Arial, sans-serif');
    C.fillStyle = shadeHex(fg, 0.92); C.fillText(en, tx, y0 + ph * 0.64);
    C.font = `bold ${ph * 0.12}px "Helvetica Neue", Arial, sans-serif`; C.fillStyle = '#ffe680';
    C.fillText(`Mob: 9${(R() * 1e9 | 0).toString().padStart(9, '7')}  ·  ${KIND_EN[kind] || ''}`, x0 + pw / 2, y0 + ph * 0.9);
    C.restore();
    // sun fade, sheen, creases from the frame ropes, dust at the bottom
    shade(x, y, w, h, '#ffffff', 0.08 + R() * 0.08);
    const sg = C.createLinearGradient(x0, y0, x0 + pw, y0 + ph); sg.addColorStop(0, 'rgba(255,255,255,0)'); sg.addColorStop(0.45, 'rgba(255,255,255,.10)'); sg.addColorStop(0.55, 'rgba(255,255,255,0)');
    C.fillStyle = sg; C.fillRect(x0, y0, pw, ph);
    C.globalAlpha = 0.10; C.strokeStyle = '#000'; C.lineWidth = 0.6;
    for (let i = 0; i < 4; i++) { const a = x0 + R() * pw; C.beginPath(); C.moveTo(a, y0); C.quadraticCurveTo(a + (R() - 0.5) * 20, y0 + ph / 2, a + (R() - 0.5) * 30, y0 + ph); C.stroke(); }
    C.globalAlpha = 1;
    const dg = C.createLinearGradient(0, y0 + ph * 0.6, 0, y0 + ph); dg.addColorStop(0, 'rgba(80,66,48,0)'); dg.addColorStop(1, 'rgba(80,66,48,.35)');
    C.fillStyle = dg; C.fillRect(x0, y0, pw, ph);
  };
  const W = CELL_M;
  const GRILLS = ['#25302a', '#1d1f22', '#2d3d55', '#3a2f28', '#2f4a3a', '#6b6f70'];
  const SHUT = ['#3c6b4a', '#2f557a', '#7a3b2a', '#5d7f86', '#8a6a3a', '#425a3c'];
  // ---------- row 0: upper-floor window bays ----------
  const window1 = (c, kind) => {
    cell(c); plaster();
    const ww = kind === 3 ? 1.9 : kind === 4 ? 0.7 : 1.25, wh = kind === 4 ? 0.9 : 1.35, y = kind === 4 ? 1.25 : 0.9;
    const xs = kind === 4 ? [0.55, 1.95] : [(W - ww) / 2];
    for (const x of xs) {
      frame(x, y, ww, wh, R() < 0.5 ? '#d9d4c7' : '#a9a397');
      glass(x, y, ww, wh);
      if (kind === 1) shutters(x, y, ww, wh, SHUT[(R() * SHUT.length) | 0]);
      if (kind === 2) { shutters(x, y, ww, wh, SHUT[(R() * SHUT.length) | 0], 1); rect(x + 0.05, y + 0.1, ww / 2 - 0.1, wh - 0.2, R() < 0.5 ? '#8a3a3e' : '#c79a3c'); }
      grill(x, y, ww, wh, GRILLS[(R() * GRILLS.length) | 0], 0.11, kind === 3);
      sill(x, y, ww); streaks(x, y - 0.1, ww);
    }
    if (kind === 5) {   // window with a desert cooler mark and a little ventilator above
      rect(W / 2 - 0.3, 2.45, 0.6, 0.25, '#20262a'); grill(W / 2 - 0.3, 2.45, 0.6, 0.25, '#333', 0.08);
    }
  };
  [0, 1, 2, 3, 4, 5].forEach((k) => window1(CELL.win[k], k));
  // balcony door
  cell(CELL.balconyDoor); plaster();
  frame(0.9, 0.05, 1.4, 2.15, '#c9c2b2'); glass(0.9, 0.05, 1.4, 2.15);
  rect(0.95, 0.1, 0.62, 2.05, '#5b3a2a'); rect(1.62, 0.1, 0.62, 2.05, '#6a4a34');
  shade(0.95, 1.0, 1.3, 0.05, '#000', 0.3);
  // bathroom: small ventilator, a PVC drain pipe and a wet stain
  cell(CELL.bathroom); plaster('#e9e4da', 2);
  frame(1.9, 1.8, 0.6, 0.45); glass(1.9, 1.8, 0.6, 0.45, '#ffe2b0'); grill(1.9, 1.8, 0.6, 0.45, '#333', 0.1);
  raw(0.6, 0, 0.11, W, '#8a8c86'); shade(0.6, 0, 0.03, W, '#fff', 0.2); shade(0.68, 0, 0.03, W, '#000', 0.3);   // PVC drain pipe
  for (const y of [0.6, 1.6, 2.6]) raw(0.57, y, 0.17, 0.06, '#6f716c');   // clamps
  streaks(0.25, 2.2, 0.9, 2.2); streaks(1.85, 1.75, 0.7, 1.1);
  // ---------- row 1: ground floor ----------
  const SIGN = [['#c8102e', '#fff'], ['#f2c200', '#2a1a10'], ['#0b4f9c', '#fff'], ['#0f6b3a', '#fff'], ['#e8e2d0', '#a3161d'], ['#5a1d7a', '#ffe680']];
  const shop = (c, open, k) => {
    cell(c); plaster();
    const [bg, fg] = SIGN[k % SIGN.length];
    if (open) {
      rect(0.15, 0, W - 0.3, 2.35, '#16130f');
      // shelves and goods
      for (let s = 0; s < 4; s++) {
        rect(0.2, 0.35 + s * 0.5, W - 0.4, 0.04, '#5c4a36');
        for (let g = 0; g < 14; g++) rect(0.25 + g * 0.2, 0.4 + s * 0.5, 0.14, 0.12 + R() * 0.25, `hsl(${R() * 360},${30 + R() * 40}%,${25 + R() * 30}%)`);
      }
      rect(0.15, 0, W - 0.3, 0.75, '#6a5640'); shade(0.15, 0.7, W - 0.3, 0.05, '#000', 0.4);   // counter
      E.fillStyle = '#ffd9a0'; E.fillRect(X(0.2), Y(2.3), (W - 0.4) * PX, 1.5 * PX);
      shutter(0.15, 2.05, W - 0.3, 0.3, '#7d817f');
    } else shutter(0.15, 0, W - 0.3, 2.35, R() < 0.5 ? '#8a8e8a' : SHUT[k % SHUT.length]);
    board(0.05, 2.45, W - 0.1, 0.6, bg, fg);
  };
  shop(CELL.shopShut[0], false, 0); shop(CELL.shopShut[1], false, 2);
  shop(CELL.shopOpen[0], true, 1); shop(CELL.shopOpen[1], true, 3);
  // house door: steel double door with a ventilator and two steps
  cell(CELL.door); plaster('#e8e3d9', 2);
  frame(0.9, 0.3, 1.4, 2.1, '#cfc8b7', 0.08);
  const dc = ['#6b2a28', '#2f4a5a', '#4a3a2a', '#355a3a'][(R() * 4) | 0];
  raw(0.9, 0.3, 0.7, 2.1, dc); raw(1.6, 0.3, 0.7, 2.1, shadeHex(dc, 0.9));
  for (const px of [0.95, 1.65]) for (const [py, ph] of [[0.45, 0.8], [1.4, 0.85]]) {   // pressed steel panels
    shade(px, py, 0.6, ph, '#000', 0.14); shade(px, py + ph - 0.02, 0.6, 0.02, '#000', 0.4); shade(px, py, 0.6, 0.015, '#fff', 0.3); shade(px, py, 0.015, ph, '#fff', 0.2);
  }
  shade(1.58, 0.3, 0.04, 2.1, '#000', 0.5); raw(1.5, 1.1, 0.06, 0.18, '#b8b4a8'); raw(1.64, 1.1, 0.06, 0.18, '#b8b4a8');   // handles
  for (let i = 0; i < 8; i++) shade(0.9 + R() * 1.4, 0.3 + R() * 0.5, 0.05 + R() * 0.15, 0.03 + R() * 0.1, '#e0d6c0', 0.25);   // chipped paint
  concrete(0.7, 0, 1.8, 0.15, '#a49d90'); concrete(0.8, 0.15, 1.6, 0.15, '#b6afa2');
  rect(1.1, 2.48, 1.0, 0.3, '#1e2326'); grill(1.1, 2.48, 1.0, 0.3, '#333', 0.1);
  // ground floor window
  cell(CELL.groundWin); plaster('#e7e2d8', 2);
  frame(0.95, 0.95, 1.3, 1.3); glass(0.95, 0.95, 1.3, 1.3); shutters(0.95, 0.95, 1.3, 1.3, SHUT[1]); grill(0.95, 0.95, 1.3, 1.3, GRILLS[0], 0.1);
  sill(0.95, 0.95, 1.3); streaks(0.95, 0.85, 1.3, 0.8);
  // posters, a meter box and painted phone numbers
  cell(CELL.posters); plaster('#e6e1d6', 3);
  for (let i = 0; i < 5; i++) { rect(0.3 + R() * 2.2, 1.0 + R() * 0.9, 0.3 + R() * 0.2, 0.4 + R() * 0.15, `hsl(${R() * 360},${15 + R() * 25}%,${50 + R() * 20}%)`); shade(0.2, 0.9, 2.8, 1.4, '#d8d0c0', 0.25); }
  rect(2.3, 1.6, 0.45, 0.6, '#d7d4ca'); shade(2.3, 1.6, 0.45, 0.6, '#000', 0.15); rect(2.4, 1.75, 0.25, 0.2, '#22262a');
  C.fillStyle = 'rgba(20,20,20,0.6)'; for (let k = 0; k < 10; k++) C.fillRect(X(0.4 + k * 0.14), Y(0.62), 7, 14);
  // open stairwell / entrance passage
  cell(CELL.stairOpen); plaster();
  rect(0.7, 0, 1.6, 2.3, '#1d1a16'); for (let s = 0; s < 8; s++) rect(0.7, s * 0.18, 1.6, 0.05, '#3a352e');
  shade(0.7, 0, 1.6, 2.3, '#000', 0.2);
  // ---------- row 2: side walls ----------
  CELL.side.forEach((c, i) => {
    cell(c); plaster('#e9e5dc', 2 + i);
    if (i === 4) { bricks(0.4 + R(), 0.2, 1.1, 0.9); }    // plaster fallen off, bricks show
    if (i === 5) {   // old torn posters and a painted phone number
      for (let k = 0; k < 3; k++) { const px = 0.5 + R() * 1.8, py = 0.9 + R() * 0.6; rect(px, py, 0.42, 0.58, `hsl(${R() * 360},${20 + R() * 25}%,${55 + R() * 20}%)`); shade(px, py, 0.42, 0.58, '#e8e2d4', 0.45); shade(px, py, 0.42 * R(), 0.2, '#f1efe9', 0.8); }
      C.fillStyle = 'rgba(30,30,30,0.45)'; for (let k = 0; k < 10; k++) C.fillRect(X(0.5 + k * 0.12), Y(0.75), 5, 11);
    }
    if (i === 2) rect(1.5, 0, 0.11, W, '#7b7d78');
    if (i === 3) for (let k = 0; k < 18; k++) shade(R() * W, R() * 1.4, 0.4, 0.3, '#3a3328', 0.08);
  });
  CELL.sideWin.forEach((c, i) => {
    cell(c); plaster('#e8e4da', 2);
    const x = i ? 1.9 : 0.8, w = 0.75;
    frame(x, 1.2, w, 0.9); glass(x, 1.2, w, 0.9); grill(x, 1.2, w, 0.9, GRILLS[i + 2], 0.1); sill(x, 1.2, w); streaks(x, 1.1, w);
  });
  // ---------- row 3: brick and RCC frame ----------
  const column = (x, w = 0.3) => concrete(x, 0, w, W, '#a19b90');
  const beam = () => concrete(0, W - 0.42, W, 0.42, '#a7a195');
  cell(CELL.brick); bricks(0, 0, W, W); column(0); beam();
  cell(CELL.brickWin); bricks(0, 0, W, W); column(0); beam();
  rect(1.0, 0.9, 1.25, 1.35, '#111412', 0, null, 1); concrete(0.95, 2.25, 1.35, 0.15, '#9d978c');
  cell(CELL.brickGrill); bricks(0, 0, W, W); column(0); beam();
  frame(1.0, 0.9, 1.25, 1.35, '#8c8a83'); glass(1.0, 0.9, 1.25, 1.35); grill(1.0, 0.9, 1.25, 1.35, GRILLS[1], 0.11);
  cell(CELL.brickDoor); bricks(0, 0, W, W); column(0); beam();
  rect(1.0, 0, 1.2, 2.2, '#16130f'); concrete(0.95, 2.2, 1.3, 0.15);
  cell(CELL.frameOpen); rect(0, 0, W, W, '#0f0e0c');
  shade(0, 0, W, W * 0.5, '#4a4237', 0.3);
  for (let s = 0; s < 6; s++) rect(R() * W, 0, 0.06, 2.4 + R() * 0.4, '#6d5a3c');   // shuttering props
  column(0, 0.35); beam();
  cell(CELL.brickPlain); bricks(0, 0, W, W, 8);
  cell(CELL.cement); concrete(0, 0, W, W, '#a8a297'); shade(0, 0, W, 0.4, '#3d362c', 0.25);
  cell(CELL.cementWin); concrete(0, 0, W, W, '#a39d92'); frame(0.95, 0.9, 1.3, 1.35, '#8e8b84'); glass(0.95, 0.9, 1.3, 1.35); grill(0.95, 0.9, 1.3, 1.35, GRILLS[0], 0.11); streaks(0.95, 0.8, 1.3);
  // ---------- row 4: boundary walls, roof, tin ----------
  cell(CELL.bwall); plaster('#e7e2d7', 3); shade(0, 0, W, 0.7, '#3b3428', 0.1);
  cell(CELL.bwallBrick); bricks(0, 0, W, W, -6); for (const x of [0, 2.9]) concrete(x, 0, 0.3, W, '#9a948a');
  cell(CELL.gate); plaster('#e5e0d5', 2);
  raw(0.15, 0, W - 0.3, 1.9, '#3b4a52');
  for (let k = 0; k < 9; k++) { shade(0.15 + k * 0.33, 0, 0.04, 1.9, '#000', 0.35); shade(0.19 + k * 0.33, 0, 0.015, 1.9, '#fff', 0.12); }
  shade(0.15, 1.5, W - 0.3, 0.06, '#000', 0.4); shade(0.15, 1.56, W - 0.3, 0.02, '#fff', 0.15); raw(1.58, 0, 0.04, 1.9, '#1f2629');
  grill(0.15, 1.56, W - 0.3, 0.34, '#2c383e', 0.1);
  for (let i = 0; i < 14; i++) shade(0.2 + R() * 2.6, R() * 0.9, 0.04 + R() * 0.1, 0.3 + R() * 0.6, '#6a4024', 0.22);
  cell(CELL.bwallAd); plaster('#e8e3d8', 2);
  // hand-painted wall advert (school / coaching), sun-faded
  shade(0.2, 0.5, 2.8, 0.9, '#f2efe6', 0.6);
  C.save(); C.textAlign = 'center'; C.textBaseline = 'middle'; C.fillStyle = 'rgba(20,70,140,0.75)';
  C.font = `bold ${0.3 * PX}px ${DEVA}`; C.fillText('सरस्वती कोचिंग सेंटर', X(1.6), Y(1.12));
  C.fillStyle = 'rgba(160,30,30,0.7)'; C.font = `bold ${0.16 * PX}px "Helvetica Neue", Arial, sans-serif`; C.fillText('CLASS 6-12 · ADMISSION OPEN', X(1.6), Y(0.75)); C.restore();
  cell(CELL.roof); concrete(0, 0, W, W, '#8d877c');
  for (let i = 0; i < 14; i++) shade(R() * W, R() * W, 0.3 + R() * 1.2, 0.2 + R() * 0.8, '#2f2a24', 0.15);
  cell(CELL.parapetIn); plaster('#dcd6ca', 3); shade(0, 0, W, W, '#3b3428', 0.12);
  const tin = (base, rust) => {
    rect(0, 0, W, W, base);
    for (let k = 0; k < W / 0.076; k++) { shade(k * 0.076, 0, 0.03, W, '#000', 0.22); shade(k * 0.076 + 0.035, 0, 0.015, W, '#fff', 0.15); }
    for (let i = 0; i < rust; i++) shade(R() * W, R() * W, 0.2 + R() * 0.8, 0.1 + R() * 0.6, '#7a4423', 0.3);
  };
  cell(CELL.tin); tin('#8f918d', 60);
  cell(CELL.tinBlue); tin('#4f74a0', 25);
  // ---------- row 5: apartment blocks (4-6 storey) ----------
  CELL.apt.forEach((c, i) => {
    cell(c); plaster('#ebe7de', 2);
    if (i === 1) {   // recessed balcony with clothes drying and a grill cage
      rect(0.25, 0.05, 2.7, 2.6, '#2a2724'); shade(0.25, 0.05, 2.7, 1.0, '#000', 0.2);
      for (let k = 0; k < 5; k++) rect(0.4 + k * 0.5, 1.4, 0.4, 0.7 + R() * 0.4, `hsl(${R() * 360},${40 + R() * 30}%,${40 + R() * 30}%)`);
      rect(0.25, 0.05, 2.7, 0.95, '#d9d3c6', 1);
      grill(0.25, 1.0, 2.7, 1.65, GRILLS[(R() * GRILLS.length) | 0], 0.12);
      E.fillStyle = '#c99a62'; E.fillRect(X(0.3), Y(2.5), 2.6 * PX, 1.2 * PX);
    } else {
      const ww = i === 2 ? 0.9 : 1.4;
      const xs = i === 2 ? [0.5, 1.8] : [(W - ww) / 2];
      for (const x of xs) { frame(x, 0.9, ww, 1.3, '#cfc9bc'); glass(x, 0.9, ww, 1.3); grill(x, 0.9, ww, 1.3, GRILLS[i], 0.11, i === 3); sill(x, 0.9, ww); streaks(x, 0.8, ww); }
    }
  });
  cell(CELL.aptSide); plaster('#e8e4db', 3); rect(1.4, 0, 0.12, W, '#7a7c77');
  cell(CELL.aptStair); plaster(); rect(0.8, 0.4, 1.6, 2.2, '#2a2826');
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) if ((a + b) % 2) rect(0.85 + a * 0.19, 0.45 + b * 0.26, 0.12, 0.2, '#d4cec1', 1);   // concrete jali
  cell(CELL.aptShop); plaster(); shutter(0.15, 0, W - 0.3, 2.4, '#9a9c98'); board(0.05, 2.5, W - 0.1, 0.55, '#d8261c', '#fff');
  cell(CELL.aptBlank); plaster('#e9e5dc', 4);

  // pack an RGB canvas + a mask canvas (as alpha; canvases premultiply, so alpha travels separately)
  const pack = (ctx, mask) => {
    const n = ctx.canvas.width;
    const c = ctx.getImageData(0, 0, n, n).data;
    let m = mask.canvas;
    if (m.width !== n) { const up = document.createElement('canvas'); up.width = up.height = n; const ug = up.getContext('2d', { willReadFrequently: true }); ug.drawImage(m, 0, 0, n, n); m = up; }
    const md = m.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, n, n).data;
    for (let i = 3; i < c.length; i += 4) c[i] = md[i - 3];
    const t = new THREE.DataTexture(new Uint8Array(c.buffer.slice(0)), n, n, THREE.RGBAFormat);
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
    t.anisotropy = low ? 4 : 8; t.needsUpdate = true;
    return t;
  };
  const map = pack(C, M); map.colorSpace = THREE.SRGBColorSpace;
  // emissive alpha = room mask (interior mapping behind the glass, see patchWalls)
  const emissive = pack(E, I); emissive.colorSpace = THREE.SRGBColorSpace;
  const surf = pack(S, H);
  return { map, emissive, surf, canvas: C.canvas };
}

function shadeHex(hex, k) {
  const c = new THREE.Color(hex);
  if (k > 1) c.lerp(new THREE.Color(1, 1, 1), Math.min(1, k - 1) * 0.5); else c.multiplyScalar(k);
  return '#' + c.getHexString();
}
const DEVA = '"Kohinoor Devanagari", "Noto Sans Devanagari", "Devanagari Sangam MN", sans-serif';
// made-up neighbourhood shops (no real brands)
const SHOPS = [
  ['गुप्ता जनरल स्टोर', 'GUPTA GENERAL STORE', 'kirana'], ['माँ दुर्गा मेडिकल हॉल', 'MAA DURGA MEDICAL HALL', 'medical'],
  ['राज मोबाइल सेंटर', 'RAJ MOBILE CENTRE', 'mobile'], ['शर्मा हार्डवेयर', 'SHARMA HARDWARE & SANITARY', 'hardware'],
  ['न्यू बिहार स्वीट्स', 'NEW BIHAR SWEETS', 'sweets'], ['साहू किराना भंडार', 'SAHU KIRANA BHANDAR', 'kirana'],
  ['पटना टेलर्स', 'PATNA TAILORS', 'tailor'], ['जय माता दी इलेक्ट्रिकल्स', 'JAI MATA DI ELECTRICALS', 'electric'],
  ['श्री राम वस्त्रालय', 'SHREE RAM VASTRALAYA', 'cloth'], ['आनंद फोटो स्टूडियो', 'ANAND PHOTO STUDIO', 'photo'],
];
const KIND_COL = { kirana: '#e0a030', medical: '#2f9a4a', mobile: '#3a7ad0', hardware: '#8a8f96', sweets: '#e06a2a', tailor: '#b04a8a', electric: '#e0c020', cloth: '#c0303a', photo: '#404a5a' };
const KIND_EN = { kirana: 'Daily needs', medical: 'All medicines available', mobile: 'Recharge · Repair', hardware: 'Pipe · Paint · Tools', sweets: 'Pure ghee mithai', tailor: 'Gents & ladies', electric: 'Wiring · Fan · LED', cloth: 'Saree · Suit', photo: 'Passport photo' };

// Steel grill texture (alpha) for balcony cages and gates.
export function grillTexture() {
  const c = document.createElement('canvas'); c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.strokeStyle = '#fff'; g.lineWidth = 5;
  for (let x = 8; x < 128; x += 16) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 128); g.stroke(); }
  g.lineWidth = 6; g.beginPath(); g.moveTo(0, 3); g.lineTo(128, 3); g.moveTo(0, 64); g.lineTo(128, 64); g.stroke();
  g.lineWidth = 3; g.beginPath();
  for (let x = 0; x < 128; x += 32) { g.moveTo(x, 64); g.quadraticCurveTo(x + 16, 30, x + 32, 64); }
  g.stroke();
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  return t;
}
