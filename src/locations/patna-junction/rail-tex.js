// Canvas textures for the Patna Junction railway: ballast, platform paving, tactile tiles, corrugated roof
// sheets, the sign / LED-board atlas and the coach + locomotive liveries. All drawn once at build time.
import * as THREE from 'three';
import { rng } from '../../core/geo.js';

const DEVA = '"RXDeva", "Noto Sans Devanagari", "Kohinoor Devanagari", sans-serif';
const LATIN = '"Helvetica Neue", Arial, sans-serif';

export async function loadFonts() {
  if (typeof FontFace === 'undefined') return;
  try {
    if (!document.fonts.check('20px RXDeva')) {
      const f = new FontFace('RXDeva', `url(${new URL('../../../assets/fonts/NotoSansDevanagari.ttf', import.meta.url).href})`, { weight: '100 900' });
      await f.load(); document.fonts.add(f);
    }
  } catch { /* system Devanagari fallback */ }
}

function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function tex(c, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function speckle(g, w, h, n, amt, size, r) {
  for (let i = 0; i < n; i++) {
    const v = (r() - 0.5) * amt;
    g.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    const s = 0.6 + r() * size; g.fillRect(r() * w, r() * h, s, s);
  }
}

// Crushed-granite ballast, 2 m x 2 m per tile: angular stones with dark gaps, plus a matching normal map.
export function ballastTextures() {
  const S = 512, r = rng(11);
  const [c, g] = cv(S, S), [n, gn] = cv(S, S);
  g.fillStyle = '#211f1d'; g.fillRect(0, 0, S, S);
  gn.fillStyle = 'rgb(128,128,255)'; gn.fillRect(0, 0, S, S);
  for (let i = 0; i < 5200; i++) {
    const x = r() * S, y = r() * S, rad = 4 + r() * 8, k = 5 + Math.floor(r() * 3), a0 = r() * 6.28;
    const l = 26 + r() * 30, hue = 20 + r() * 25, sat = 2 + r() * 6;
    const pts = [];
    for (let j = 0; j < k; j++) { const a = a0 + j / k * 6.283 + (r() - 0.5) * 0.6, d = rad * (0.6 + r() * 0.5); pts.push([x + Math.cos(a) * d, y + Math.sin(a) * d]); }
    for (const [dx, dy] of [[0, 0], [S, 0], [-S, 0], [0, S], [0, -S]]) {
      g.beginPath(); pts.forEach(([px, py], j) => (j ? g.lineTo : g.moveTo).call(g, px + dx, py + dy)); g.closePath();
      g.fillStyle = `hsl(${hue},${sat}%,${l}%)`; g.fill();
      // simple facet light: upper-left facets brighter
      const gr = g.createLinearGradient(x + dx - rad, y + dy - rad, x + dx + rad, y + dy + rad);
      gr.addColorStop(0, 'rgba(255,255,255,0.18)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
      g.fillStyle = gr; g.fill();
      gn.beginPath(); pts.forEach(([px, py], j) => (j ? gn.lineTo : gn.moveTo).call(gn, px + dx, py + dy)); gn.closePath();
      const gg = gn.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, rad);
      gg.addColorStop(0, 'rgb(128,128,255)'); gg.addColorStop(1, `rgb(${128 + (r() - 0.5) * 120},${128 + (r() - 0.5) * 120},220)`);
      gn.fillStyle = gg; gn.fill();
    }
  }
  // rust dust
  for (let i = 0; i < 60; i++) {
    const x = r() * S, y = r() * S, rad = 30 + r() * 60, gr = g.createRadialGradient(x, y, 0, x, y, rad);
    gr.addColorStop(0, 'rgba(110,70,40,0.25)'); gr.addColorStop(1, 'rgba(110,70,40,0)');
    g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }
  const map = tex(c), normal = tex(n, { srgb: false });
  return { map, normal };
}

// Platform paving: 0.6 m Kota-stone slabs (greyish beige), 4 x 4 slabs per texture (2.4 m).
export function pavingTexture() {
  const S = 512, r = rng(23), [c, g] = cv(S, S), cell = S / 4;
  g.fillStyle = '#7a756a'; g.fillRect(0, 0, S, S);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const l = 52 + r() * 10, h = 38 + r() * 14;
    g.fillStyle = `hsl(${h},${10 + r() * 8}%,${l}%)`; g.fillRect(i * cell + 2, j * cell + 2, cell - 4, cell - 4);
    for (let k = 0; k < 8; k++) {
      const x = i * cell + r() * cell, y = j * cell + r() * cell, rad = 10 + r() * 30, gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, `rgba(${r() < 0.5 ? '60,55,45' : '150,140,120'},0.18)`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }
  speckle(g, S, S, 30000, 0.18, 1.5, r);
  // paan / grime stains
  for (let k = 0; k < 14; k++) {
    const x = r() * S, y = r() * S, rad = 3 + r() * 6;
    g.fillStyle = r() < 0.5 ? 'rgba(120,30,25,0.35)' : 'rgba(30,25,20,0.3)';
    g.beginPath(); g.ellipse(x, y, rad, rad * (0.5 + r()), r() * 3, 0, 6.3); g.fill();
  }
  return tex(c);
}

// Tactile guidance tiles (yellow, raised dots / bars). u along the platform (0.3 m per repeat), v across.
export function tactileTexture() {
  const [c, g] = cv(64, 64);
  g.fillStyle = '#d9a514'; g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(0,0,0,0.25)'; g.fillRect(0, 0, 64, 2); g.fillRect(0, 0, 2, 64);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const x = 8 + i * 16, y = 8 + j * 16, gr = g.createRadialGradient(x - 1, y - 1, 0, x, y, 5);
    gr.addColorStop(0, '#ffe27a'); gr.addColorStop(0.7, '#e0ad1c'); gr.addColorStop(1, '#8a6608');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, 4.5, 0, 6.3); g.fill();
  }
  return tex(c);
}

// Corrugated galvanised roof sheet: corrugations along v, light/dark sheets and translucent strips
// along u. Returns colour map and a normal map (u = across the platform, v = along it).
export function roofTextures() {
  const W = 256, H = 64, r = rng(5);
  const [c, g] = cv(W, H), [n, gn] = cv(W, H);
  for (let x = 0; x < W; x++) {
    const ph = Math.sin(x / W * Math.PI * 2 * 16);
    gn.fillStyle = `rgb(${Math.round(128 + 110 * Math.cos(x / W * Math.PI * 2 * 16))},128,${Math.round(235 - 20 * Math.abs(ph))})`;
    gn.fillRect(x, 0, 1, H);
  }
  // 1 m wide sheets along u: mostly weathered grey, every 4th a polycarbonate skylight
  for (let s = 0; s < 4; s++) {
    const l = 56 + r() * 12;
    g.fillStyle = s === 3 ? '#c8d0cc' : `hsl(200,${3 + r() * 4}%,${l}%)`; g.fillRect(s * 64, 0, 64, H);
    if (s !== 3) for (let k = 0; k < 6; k++) { g.fillStyle = `rgba(${r() < 0.5 ? '120,80,50' : '40,40,40'},0.12)`; g.fillRect(s * 64 + r() * 60, r() * H, 4 + r() * 18, 6 + r() * 40); }
  }
  speckle(g, W, H, 2500, 0.12, 1, r);
  return { map: tex(c), normal: tex(n, { srgb: false }) };
}

// Sign + LED atlas: 8 x 16 cells of 256 x 128 px. Cell lookup by name, UV rects returned.
export function signAtlas(stationHi = 'पटना जंक्शन') {
  const CW = 256, CH = 128, COLS = 8, ROWS = 16, [c, g] = cv(CW * COLS, CH * ROWS);
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
  const cells = {}; let k = 0;
  const cell = (name, draw) => {
    const i = k % COLS, j = Math.floor(k / COLS); k++;
    g.save(); g.translate(i * CW, j * CH); g.beginPath(); g.rect(0, 0, CW, CH); g.clip(); draw(g, CW, CH); g.restore();
    // three.js flipY: v measured from the bottom
    cells[name] = [(i * CW + 1) / c.width, 1 - ((j + 1) * CH - 1) / c.height, ((i + 1) * CW - 1) / c.width, 1 - (j * CH + 1) / c.height];
  };
  const fit = (g, text, font, size, maxW) => { let s = size; do { g.font = font.replace('$', s); s -= 2; } while (g.measureText(text).width > maxW && s > 8); };
  // platform number boards (yellow, black text) 1..10, Hindi over English
  for (let p = 1; p <= 10; p++) cell('pf' + p, (g, W, H) => {
    g.fillStyle = '#f2c21b'; g.fillRect(0, 0, W, H); g.strokeStyle = '#111'; g.lineWidth = 6; g.strokeRect(4, 4, W - 8, H - 8);
    g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, `प्लेटफार्म ${p}`, `bold $px ${DEVA}`, 40, W - 90); g.fillText(`प्लेटफार्म`, W / 2 - 22, 38);
    g.font = `bold 34px ${LATIN}`; g.fillText('Platform', W / 2 - 22, 88);
    g.font = `bold 92px ${LATIN}`; g.fillText(String(p), W - 40, H / 2 + 4);
  });
  // station name board (yellow, Hindi / English)
  cell('name', (g, W, H) => {
    g.fillStyle = '#f2c21b'; g.fillRect(0, 0, W, H); g.strokeStyle = '#111'; g.lineWidth = 5; g.strokeRect(3, 3, W - 6, H - 6);
    g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, stationHi, `bold $px ${DEVA}`, 46, W - 20); g.fillText(stationHi, W / 2, 40);
    fit(g, 'PATNA JN.', `bold $px ${LATIN}`, 40, W - 20); g.fillText('PATNA JN.', W / 2, 92);
  });
  // LED train indicator boards (amber / red dot-matrix look)
  const LED = [
    ['12309 RAJDHANI EXP', 'NEW DELHI  19:10  PF 1'], ['12393 SAMPOORNA KRANTI', 'NEW DELHI  17:40  PF 4'],
    ['13201 RJPB LTT EXP', 'LOK. TILAK  23:25  PF 6'], ['12369 KUMBHA EXP', 'HOWRAH  RIGHT TIME'],
    ['13331 DHN PNBE EXP', 'ARR 18:50  PF 8'], ['पटना जंक्शन में आपका', 'स्वागत है'],
  ];
  LED.forEach(([a, b], i) => cell('led' + i, (g, W, H) => {
    g.fillStyle = '#060606'; g.fillRect(0, 0, W, H);
    g.textAlign = 'left'; g.textBaseline = 'middle'; g.shadowColor = '#ff3a10'; g.shadowBlur = 6;
    g.fillStyle = i % 2 ? '#ffb020' : '#ff4a1a';
    fit(g, a, `bold $px ${/[ऀ-ॿ]/.test(a) ? DEVA : '"Courier New", monospace'}`, 30, W - 12); g.fillText(a, 6, 36);
    g.fillStyle = '#ffd040';
    fit(g, b, `bold $px ${/[ऀ-ॿ]/.test(b) ? DEVA : '"Courier New", monospace'}`, 26, W - 12); g.fillText(b, 6, 90);
    g.shadowBlur = 0; g.fillStyle = 'rgba(0,0,0,0.35)';
    for (let y = 0; y < H; y += 3) g.fillRect(0, y, W, 1);
    for (let x = 0; x < W; x += 3) g.fillRect(x, 0, 1, H);
  }));
  // coach position indicator (small, numbers)
  const coaches = ['ENG', 'EOG', 'H1', 'A1', 'A2', 'A3', 'B1', 'B2', 'B3', 'B4', 'B5', 'B6', 'PC', 'B7', 'B8', 'B9', 'B10', 'B11', 'EOG'];
  coaches.forEach((cName, i) => cell('cp' + i, (g, W, H) => {
    g.fillStyle = '#080808'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#ff3d1a'; g.shadowColor = '#ff3d1a'; g.shadowBlur = 8;
    g.font = `bold 70px "Courier New", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(cName, W / 2 - 40, H / 2 + 4);
    g.font = `bold 40px "Courier New", monospace`; g.fillText(String(i + 1).padStart(2, '0'), W - 36, H / 2 + 2);
  }));
  // IRCTC / book stall / food plaza fascia boards
  const stalls = [['#7a1f1f', '#fff', 'IRCTC', 'जलपान गृह'], ['#0d4f8a', '#fff', 'A.H. WHEELER', 'BOOK STALL'], ['#1b6b3a', '#fff', 'RAIL NEER', 'पेयजल'], ['#d35400', '#fff', 'TEA • SNACKS', 'चाय • नाश्ता'], ['#4a2a7a', '#fff', 'MILK STALL', 'दूध']];
  stalls.forEach(([bg, fg, a, b], i) => cell('stall' + i, (g, W, H) => {
    g.fillStyle = bg; g.fillRect(0, 0, W, H); g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, a, `bold $px ${LATIN}`, 44, W - 16); g.fillText(a, W / 2, 42);
    fit(g, b, `bold $px ${/[ऀ-ॿ]/.test(b) ? DEVA : LATIN}`, 34, W - 16); g.fillText(b, W / 2, 94);
  }));
  // drinking water sign, clock face, CCTV notice, "Wait for train behind yellow line"
  cell('water', (g, W, H) => {
    g.fillStyle = '#0d5aa7'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 44px ${DEVA}`; g.fillText('पेयजल', W / 2, 40); g.font = `bold 32px ${LATIN}`; g.fillText('DRINKING WATER', W / 2, 94);
  });
  cell('clock', (g, W, H) => {
    g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, W, H);
    g.fillStyle = '#f4f1e8'; g.beginPath(); g.arc(64, 64, 58, 0, 6.3); g.fill(); g.strokeStyle = '#111'; g.lineWidth = 3;
    for (let i = 0; i < 12; i++) { const a = i / 12 * 6.283; g.beginPath(); g.moveTo(64 + Math.sin(a) * 48, 64 - Math.cos(a) * 48); g.lineTo(64 + Math.sin(a) * 54, 64 - Math.cos(a) * 54); g.stroke(); }
    g.lineWidth = 5; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 + 26, 64 - 18); g.stroke(); g.lineWidth = 3; g.beginPath(); g.moveTo(64, 64); g.lineTo(64 - 8, 64 - 44); g.stroke();
    g.fillStyle = '#ff3d1a'; g.font = `bold 52px "Courier New", monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = '#ff3d1a'; g.shadowBlur = 8; g.fillText('18:42', 192, 66);
  });
  cell('warn', (g, W, H) => {
    g.fillStyle = '#f2c21b'; g.fillRect(0, 0, W, H); g.fillStyle = '#b00'; g.textAlign = 'center'; g.textBaseline = 'middle';
    fit(g, 'पीली रेखा के पीछे रहें', `bold $px ${DEVA}`, 32, W - 16); g.fillText('पीली रेखा के पीछे रहें', W / 2, 40);
    fit(g, 'STAY BEHIND YELLOW LINE', `bold $px ${LATIN}`, 26, W - 16); g.fillText('STAY BEHIND YELLOW LINE', W / 2, 92);
  });
  cell('exit', (g, W, H) => {
    g.fillStyle = '#0a7a3a'; g.fillRect(0, 0, W, H); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 40px ${DEVA}`; g.fillText('निकास ⇧', W / 2, 40); g.font = `bold 36px ${LATIN}`; g.fillText('EXIT  /  FOB', W / 2, 94);
  });
  cell('white', (g, W, H) => { g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); });
  const map = tex(c, { repeat: false });
  map.generateMipmaps = true; map.minFilter = THREE.LinearMipmapLinearFilter;
  return { map, cells };
}

// Coach livery sheet. Layout (u, v): u 0..1 along the body (left end -> right end as seen from that side),
// v 0..1 around half the profile from the solebar (0) to the roof centre (1); V_SIDE_TOP is where the
// flat side meets the roof curve. Returns { map, emissive } (windows lit at night).
export const COACH = { L: 22.3, V_SIDE_TOP: 0.58 };
export function coachLivery(kind, label = 'B4') {
  const W = 2048, H = 256, r = rng(kind.length * 7 + label.length);
  const [c, g] = cv(W, H), [e, ge] = cv(W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  const y = (v) => H - v * H;                                 // v (0 bottom) -> canvas y
  const side = (v) => y(v * COACH.V_SIDE_TOP);                 // side-height fraction (0 solebar, 1 cantrail)
  const L = { rajdhani: { body: '#8e1b1f', band: '#d9c9a3', stripe: '#c9a24a', roof: '#8f9497', low: '#7a171b' },
    express: { body: '#b5b9bd', band: '#3b3f44', stripe: '#b3121b', roof: '#9a9fa3', low: '#a51a1f' },
    humsafar: { body: '#1f3f8f', band: '#c7ccd6', stripe: '#ef7d1a', roof: '#9a9fa3', low: '#1a3478' } }[kind];
  // body
  g.fillStyle = L.body; g.fillRect(0, y(COACH.V_SIDE_TOP), W, H);
  g.fillStyle = L.low; g.fillRect(0, side(0.32), W, side(0) - side(0.32));
  // window band
  g.fillStyle = L.band; g.fillRect(0, side(0.83), W, side(0.42) - side(0.83));
  g.fillStyle = L.stripe; g.fillRect(0, side(0.42), W, 4); g.fillRect(0, side(0.86), W, 4);
  // roof (galvanised / painted grey) with weathering
  const gr = g.createLinearGradient(0, y(1), 0, y(COACH.V_SIDE_TOP));
  gr.addColorStop(0, L.roof); gr.addColorStop(1, '#6f7376');
  g.fillStyle = gr; g.fillRect(0, 0, W, y(COACH.V_SIDE_TOP) + 1);
  for (let i = 0; i < 40; i++) { g.fillStyle = `rgba(40,30,20,${0.05 + r() * 0.08})`; g.fillRect(r() * W, y(COACH.V_SIDE_TOP) - r() * 30, 20 + r() * 120, 4 + r() * 16); }
  // doors at both ends (0.75 m wide, 1.0 m from the ends)
  const px = W / COACH.L;
  const doorAt = (m) => {
    const x0 = m * px, x1 = x0 + 0.78 * px;
    g.fillStyle = 'rgba(0,0,0,0.35)'; g.fillRect(x0 - 2, side(0.97), x1 - x0 + 4, side(0.02) - side(0.97));
    g.fillStyle = L.body === '#b5b9bd' ? '#a8acb0' : L.body; g.fillRect(x0, side(0.95), x1 - x0, side(0.04) - side(0.95));
    g.fillStyle = '#1c2228'; g.fillRect(x0 + 0.17 * px, side(0.86), 0.44 * px, side(0.62) - side(0.86));
    g.fillStyle = '#c8c8c8'; g.fillRect(x1 - 0.12 * px, side(0.5), 4, 30);
  };
  doorAt(0.55); doorAt(COACH.L - 0.55 - 0.78);
  // windows: AC coaches, sealed tinted glass with rounded corners
  const nWin = kind === 'humsafar' ? 12 : 10, wx0 = 2.4, wx1 = COACH.L - 2.4, ww = 1.1;
  for (let i = 0; i < nWin; i++) {
    const cx = wx0 + (wx1 - wx0) * (i + 0.5) / nWin, x0 = (cx - ww / 2) * px, wpx = ww * px;
    const yt = side(0.79), yb = side(0.47);
    g.fillStyle = '#2a2f33'; roundRect(g, x0 - 3, yt - 3, wpx + 6, yb - yt + 6, 10); g.fill();
    const wg = g.createLinearGradient(x0, yt, x0 + wpx, yb);
    wg.addColorStop(0, '#5d6d78'); wg.addColorStop(0.45, '#1b2329'); wg.addColorStop(1, '#2d3a42');
    g.fillStyle = wg; roundRect(g, x0, yt, wpx, yb - yt, 8); g.fill();
    // curtains (AC coaches show beige / blue curtains)
    if (r() < 0.6) { g.fillStyle = kind === 'rajdhani' ? 'rgba(170,140,90,0.45)' : 'rgba(60,80,140,0.4)'; g.fillRect(x0 + 2, yt + 2, wpx * (0.2 + r() * 0.25), yb - yt - 4); }
    ge.fillStyle = '#ffe9c4'; roundRect(ge, x0, yt, wpx, yb - yt, 8); ge.fill();
    if (r() < 0.6) { ge.fillStyle = '#7a5a30'; ge.fillRect(x0 + 2, yt + 2, wpx * 0.3, yb - yt - 4); }
  }
  // door windows lit too
  for (const m of [0.55, COACH.L - 0.55 - 0.78]) { ge.fillStyle = '#d8c8a8'; ge.fillRect((m + 0.17) * px, side(0.86), 0.44 * px, side(0.62) - side(0.86)); }
  // coach markings
  g.fillStyle = kind === 'express' ? '#222' : '#f3efe2'; g.textBaseline = 'middle';
  g.font = `bold 22px ${LATIN}`; g.textAlign = 'left';
  g.fillText(label, 2.0 * px, side(0.2)); g.fillText(label, (COACH.L - 3.2) * px, side(0.2));
  g.font = `bold 14px ${LATIN}`;
  g.fillText(kind === 'rajdhani' ? 'RAJDHANI EXPRESS' : kind === 'humsafar' ? 'HUMSAFAR EXPRESS' : 'SAMPOORNA KRANTI EXP', 8.5 * px, side(0.2));
  g.fillText('ECR  LHB  ' + (20000 + Math.floor(r() * 9000)), 8.5 * px, side(0.1));
  g.font = `bold 18px ${DEVA}`; g.fillText(kind === 'rajdhani' ? 'राजधानी एक्सप्रेस' : kind === 'humsafar' ? 'हमसफ़र एक्सप्रेस' : 'सम्पूर्ण क्रांति', 13.5 * px, side(0.2));
  // grime along the bottom
  const bg = g.createLinearGradient(0, side(0.25), 0, side(0)); bg.addColorStop(0, 'rgba(40,30,20,0)'); bg.addColorStop(1, 'rgba(40,30,20,0.55)');
  g.fillStyle = bg; g.fillRect(0, side(0.25), W, side(0) - side(0.25));
  const map = tex(c, { repeat: false }), emissive = tex(e, { repeat: false });
  return { map, emissive };
}
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }

// WAP-7 side sheet, same (u, v) layout as the coaches. Livery: white upper body, red lower body with a
// navy pinstripe, grey roof; cab-side windows and doors at both ends; louvres in the machine room.
export const LOCO = { L: 20.0, V_SIDE_TOP: 0.62 };
export function locoLivery() {
  const W = 2048, H = 256, r = rng(77), [c, g] = cv(W, H), [e, ge] = cv(W, H);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  const y = (v) => H - v * H, side = (v) => y(v * LOCO.V_SIDE_TOP), px = W / LOCO.L;
  g.fillStyle = '#efece4'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#c4161c'; g.fillRect(0, side(0.5), W, side(0) - side(0.5));
  g.fillStyle = '#1d2a5c'; g.fillRect(0, side(0.53), W, 6); g.fillRect(0, side(0.12), W, 5);
  g.fillStyle = '#7e8387'; g.fillRect(0, 0, W, y(LOCO.V_SIDE_TOP));
  // cab doors + windows at both ends
  for (const m of [1.3, LOCO.L - 1.3 - 0.75]) {
    g.strokeStyle = '#333'; g.lineWidth = 2; g.strokeRect(m * px, side(0.93), 0.75 * px, side(0.05) - side(0.93));
    g.fillStyle = '#1b2228'; g.fillRect((m + 0.1) * px, side(0.88), 0.55 * px, side(0.66) - side(0.88));
    ge.fillStyle = '#806a50'; ge.fillRect((m + 0.1) * px, side(0.88), 0.55 * px, side(0.66) - side(0.88));
    g.fillStyle = '#c8c8c8'; g.fillRect((m + 0.6) * px, side(0.4), 3, 26);
  }
  for (const m of [0.25, LOCO.L - 0.25 - 0.8]) { g.fillStyle = '#1b2228'; g.fillRect(m * px, side(0.88), 0.8 * px, side(0.66) - side(0.88)); }
  // machine-room louvres / filters
  for (let i = 0; i < 6; i++) {
    const x0 = (3.6 + i * 2.2) * px;
    g.fillStyle = '#5c6064'; g.fillRect(x0, side(0.92), 1.6 * px, side(0.62) - side(0.92));
    g.fillStyle = 'rgba(0,0,0,0.5)'; for (let k = 0; k < 9; k++) g.fillRect(x0 + 3, side(0.9) + k * 7, 1.6 * px - 6, 2);
  }
  g.fillStyle = '#fff'; g.font = `bold 26px ${LATIN}`; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('WAP 7  30' + (100 + Math.floor(r() * 600)), LOCO.L / 2 * px, side(0.3));
  g.font = `bold 16px ${LATIN}`; g.fillText('ELECTRIC LOCO SHED  GOMOH', LOCO.L / 2 * px, side(0.18));
  g.font = `bold 20px ${DEVA}`; g.fillText('भारतीय रेल', LOCO.L / 2 * px - 260, side(0.3));
  const bg = g.createLinearGradient(0, side(0.25), 0, side(0)); bg.addColorStop(0, 'rgba(40,30,20,0)'); bg.addColorStop(1, 'rgba(40,30,20,0.5)');
  g.fillStyle = bg; g.fillRect(0, side(0.25), W, side(0) - side(0.25));
  return { map: tex(c, { repeat: false }), emissive: tex(e, { repeat: false }) };
}

// Cab front: windscreens, headlights, marker lights, number. u across (left->right), v up.
export function cabFront() {
  const W = 256, H = 256, [c, g] = cv(W, H), [e, ge] = cv(W, H);
  g.fillStyle = '#efece4'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#c4161c'; g.fillRect(0, H * 0.5, W, H * 0.5);
  // yellow/black chevron buffer beam
  for (let i = -4; i < 12; i++) { g.fillStyle = i % 2 ? '#f2c21b' : '#1a1a1a'; g.beginPath(); g.moveTo(i * 24, H); g.lineTo(i * 24 + 24, H); g.lineTo(i * 24 + 48, H * 0.86); g.lineTo(i * 24 + 24, H * 0.86); g.fill(); }
  g.fillStyle = '#1d2a5c'; g.fillRect(0, H * 0.48, W, 6);
  ge.fillStyle = '#000'; ge.fillRect(0, 0, W, H);
  // windscreens
  g.fillStyle = '#20282e'; g.fillRect(18, H * 0.14, 100, H * 0.26); g.fillRect(138, H * 0.14, 100, H * 0.26);
  g.fillStyle = 'rgba(160,180,190,0.25)'; g.fillRect(22, H * 0.16, 40, H * 0.1);
  // headlight (centre top) and marker lights
  g.fillStyle = '#ddd'; g.beginPath(); g.arc(W / 2, H * 0.07, 10, 0, 6.3); g.fill();
  ge.fillStyle = '#fff6dc'; ge.beginPath(); ge.arc(W / 2, H * 0.07, 10, 0, 6.3); ge.fill();
  for (const x of [34, W - 34]) { g.fillStyle = '#eee'; g.beginPath(); g.arc(x, H * 0.62, 9, 0, 6.3); g.fill(); ge.fillStyle = '#fff2c8'; ge.beginPath(); ge.arc(x, H * 0.62, 9, 0, 6.3); ge.fill();
    g.fillStyle = '#a00'; g.beginPath(); g.arc(x, H * 0.72, 7, 0, 6.3); g.fill(); }
  g.fillStyle = '#fff'; g.font = `bold 24px ${LATIN}`; g.textAlign = 'center'; g.fillText('30' + 418, W / 2, H * 0.66);
  return { map: tex(c, { repeat: false }), emissive: tex(e, { repeat: false }) };
}
