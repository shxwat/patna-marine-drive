// Paints the decal atlases for the Patna Junction landmarks (station + Mahavir Mandir) in headless Chromium,
// whose canvas shapes Devanagari conjuncts and Urdu Nastaliq properly (Blender and PIL do not).
//
//   node tools/assets/landmark-atlas.mjs [outDir=tools/sources/patna-junction]
//
// Writes station_decals.png, temple_decals.png (2048², RGBA, sRGB colour with alpha) and jali_normal.png.
// The rectangles each decal occupies are listed in RECTS below; tools/blender/build_patna_landmarks.py
// reads atlas_rects.json (written next to the PNGs) to UV-map its decal planes.
import fs from 'node:fs';
import path from 'node:path';
import { launch, ROOT } from '../headless.mjs';

const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'tools/sources/patna-junction'));
fs.mkdirSync(OUT, { recursive: true });

// [x, y, w, h] in pixels of a 2048 atlas
const RECTS = {
  station: {
    bodhiA: [0, 0, 1024, 512], bodhiB: [1024, 0, 1024, 512],
    buddha: [0, 512, 512, 640], heritage: [512, 512, 1024, 512], spiral: [1536, 512, 512, 640],
    signHi: [512, 1024, 512, 128], signEn: [1024, 1024, 512, 128], signUr: [512, 1152, 512, 112], board1861: [1024, 1152, 512, 112],
    emblem: [0, 1152, 384, 384], led: [512, 1280, 768, 384], gate1: [1280, 1280, 384, 96], resv: [1280, 1376, 384, 96],
    loveP: [1664, 1152, 384, 112], tickets: [1664, 1280, 384, 96], enquiry: [1664, 1376, 384, 96],
    jali: [0, 1664, 384, 384], parking: [1280, 1472, 384, 192], poster: [1664, 1472, 384, 192], arrow: [384, 1664, 384, 160],
    gold: [1536, 1664, 512, 128], mainSign: [384, 1840, 1152, 192],
  },
  temple: {
    bandHi: [0, 0, 2048, 192], name: [0, 192, 1024, 160], hanuman: [1024, 192, 512, 640], flag: [1536, 192, 512, 320],
    prasad: [0, 352, 512, 128], naivedyam: [512, 352, 512, 128], phool: [0, 480, 512, 128], shoes: [512, 480, 512, 128],
    garland: [0, 608, 1024, 96], ladoo: [0, 704, 512, 256], flowers: [512, 704, 512, 256], ram: [1536, 512, 512, 128],
    jaali: [0, 960, 512, 512], om: [512, 960, 256, 256], swastik: [768, 960, 256, 256], canopy: [1024, 832, 1024, 192],
    marble: [1024, 1024, 1024, 1024], border: [0, 1472, 1024, 128],
  },
};

const PAGE = String.raw`<!doctype html><html><body><script>
const RECTS = ${JSON.stringify(RECTS)};
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const GOLD = ['#b8862b', '#c99a36', '#d8ad48', '#a8781f', '#e0bb5c'];
const DEVA = '"Kohinoor Devanagari", "Devanagari Sangam MN", "Mukta", sans-serif';
function canvas() { const c = document.createElement('canvas'); c.width = c.height = 2048; return c; }
function clip(g, r, fn) { g.save(); g.beginPath(); g.rect(...r); g.clip(); g.translate(r[0], r[1]); fn(r[2], r[3]); g.restore(); }
function text(g, s, x, y, size, font, color, align = 'center', weight = '700') {
  g.font = weight + ' ' + size + 'px ' + font; g.fillStyle = color; g.textAlign = align; g.textBaseline = 'middle'; g.fillText(s, x, y);
}
function fitText(g, s, x, y, size, font, color, maxW, weight = '700') {
  g.font = weight + ' ' + size + 'px ' + font; const w = g.measureText(s).width;
  g.save(); g.translate(x, y); if (w > maxW) g.scale(maxW / w, 1); text(g, s, 0, 0, size, font, color, 'center', weight); g.restore();
}
// --- Bodhi tree mural: gold dotted canopy over a buttressed trunk with hanging aerial roots (as painted on the 2019 facade)
function bodhi(g, w, h, seed, label) {
  const r = rng(seed);
  const tx = w * (0.48 + r() * 0.04), base = h * 0.86;
  g.strokeStyle = '#a8781f'; g.lineCap = 'round';
  // trunk + main limbs
  const limb = (x, y, a, len, wd, d) => {
    if (d > 6 || wd < 1.2) return;
    const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
    g.lineWidth = wd; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo((x + x2) / 2 + (r() - 0.5) * len * 0.3, (y + y2) / 2, x2, y2); g.stroke();
    const n = 2 + (r() < 0.4 ? 1 : 0);
    for (let i = 0; i < n; i++) limb(x2, y2, a + (i - (n - 1) / 2) * (0.5 + r() * 0.3), len * (0.62 + r() * 0.15), wd * 0.62, d + 1);
  };
  g.fillStyle = '#a8781f';
  g.beginPath(); g.moveTo(tx - 46, base); g.bezierCurveTo(tx - 20, base - 60, tx - 22, base - 150, tx - 16, h * 0.46); g.lineTo(tx + 16, h * 0.46);
  g.bezierCurveTo(tx + 22, base - 150, tx + 20, base - 60, tx + 46, base); g.closePath(); g.fill();
  limb(tx, h * 0.48, -Math.PI / 2 - 0.15, h * 0.16, 20, 0); limb(tx, h * 0.5, -Math.PI / 2 - 0.9, h * 0.2, 16, 1); limb(tx, h * 0.5, -Math.PI / 2 + 0.9, h * 0.2, 16, 1);
  limb(tx, h * 0.55, Math.PI + 0.25, w * 0.2, 12, 2); limb(tx, h * 0.55, -0.25, w * 0.2, 12, 2);
  // aerial roots
  g.lineWidth = 2;
  for (let i = 0; i < 46; i++) {
    const x = w * (0.14 + r() * 0.72), y0 = h * (0.42 + r() * 0.12), y1 = y0 + h * (0.12 + r() * 0.3);
    g.strokeStyle = GOLD[(r() * 3) | 0]; g.beginPath(); g.moveTo(x, y0); g.lineTo(x + (r() - 0.5) * 6, Math.min(base, y1)); g.stroke();
  }
  // canopy: thousands of leaf dots inside a lumpy cloud
  const lobes = []; for (let i = 0; i < 13; i++) lobes.push([w * (0.12 + r() * 0.76), h * (0.12 + r() * 0.3), h * (0.12 + r() * 0.1)]);
  const inside = (x, y) => lobes.some(([cx, cy, cr]) => (x - cx) ** 2 + ((y - cy) * 1.25) ** 2 < cr * cr * 1.0);
  for (let i = 0; i < 9000; i++) {
    const x = r() * w, y = r() * h * 0.62; if (!inside(x, y)) continue;
    const s = 3 + r() * 4.5; g.fillStyle = GOLD[(r() * GOLD.length) | 0];
    g.beginPath(); g.ellipse(x, y, s, s * 1.35, r() * Math.PI, 0, 7); g.fill();
  }
  // ground line + label
  g.fillStyle = '#b8862b'; g.fillRect(w * 0.12, base, w * 0.76, 5);
  g.beginPath(); g.ellipse(w * 0.5, base + 10, w * 0.3, 14, 0, 0, 7); g.fill();
  text(g, label, w * 0.72, h * 0.94, 44, DEVA, '#a8781f');
}
function buddha(g, w, h) {
  const cx = w / 2, gold = '#b88a2c';
  g.strokeStyle = gold; g.fillStyle = gold; g.lineWidth = 10;
  g.beginPath(); g.arc(cx, h * 0.36, w * 0.42, Math.PI, 0); g.lineTo(cx + w * 0.42, h * 0.82); g.lineTo(cx - w * 0.42, h * 0.82); g.closePath(); g.stroke();
  for (let i = 0; i < 3; i++) { g.lineWidth = 3; g.beginPath(); g.arc(cx, h * 0.27, w * (0.16 + i * 0.05), 0, 7); g.stroke(); }
  g.beginPath(); g.ellipse(cx, h * 0.27, w * 0.085, w * 0.105, 0, 0, 7); g.fill();        // head
  g.beginPath(); g.arc(cx, h * 0.17, w * 0.04, 0, 7); g.fill();                           // ushnisha
  g.beginPath(); g.moveTo(cx - w * 0.05, h * 0.35); g.bezierCurveTo(cx - w * 0.26, h * 0.38, cx - w * 0.25, h * 0.56, cx - w * 0.22, h * 0.62);
  g.lineTo(cx + w * 0.22, h * 0.62); g.bezierCurveTo(cx + w * 0.25, h * 0.56, cx + w * 0.26, h * 0.38, cx + w * 0.05, h * 0.35); g.closePath(); g.fill(); // body
  g.beginPath(); g.ellipse(cx, h * 0.66, w * 0.34, h * 0.06, 0, 0, 7); g.fill();          // crossed legs
  g.fillStyle = '#efe6d2'; g.beginPath(); g.ellipse(cx, h * 0.56, w * 0.08, h * 0.03, 0, 0, 7); g.fill(); // hands in lap
  g.strokeStyle = '#efe6d2'; g.lineWidth = 3; for (let i = 0; i < 5; i++) { g.beginPath(); g.moveTo(cx - w * 0.15 + i * w * 0.07, h * 0.42); g.quadraticCurveTo(cx, h * 0.5, cx + w * 0.02 + i * 0.01, h * 0.6); g.stroke(); }
  g.fillStyle = gold; g.fillRect(cx - w * 0.3, h * 0.72, w * 0.6, h * 0.04);
  text(g, 'महात्मा बुद्ध', cx, h * 0.9, 56, DEVA, gold);
}
function heritage(g, w, h) {   // left-hand panel: ashoka chakra, lion capital pillar, stupa, figure (gold line art on white)
  const gold = '#b88a2c'; g.strokeStyle = gold; g.fillStyle = gold;
  // chakra
  const cx = w * 0.22, cy = h * 0.42, R = h * 0.26; g.lineWidth = 10; g.beginPath(); g.arc(cx, cy, R, 0, 7); g.stroke();
  g.lineWidth = 4; for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); g.stroke(); }
  g.beginPath(); g.arc(cx, cy, 18, 0, 7); g.fill();
  // figure (Chandragupta-style crowned bust) at left
  g.beginPath(); g.ellipse(w * 0.06, h * 0.33, 26, 32, 0, 0, 7); g.fill(); g.fillRect(w * 0.06 - 22, h * 0.24, 44, 18);
  g.beginPath(); g.moveTo(w * 0.0, h * 0.8); g.quadraticCurveTo(w * 0.01, h * 0.42, w * 0.06, h * 0.4); g.quadraticCurveTo(w * 0.11, h * 0.42, w * 0.12, h * 0.8); g.fill();
  // pillar with lion capital
  const px = w * 0.42; g.fillRect(px - 12, h * 0.3, 24, h * 0.5); g.beginPath(); g.ellipse(px, h * 0.28, 34, 16, 0, 0, 7); g.fill();
  g.beginPath(); g.moveTo(px - 30, h * 0.25); g.lineTo(px - 18, h * 0.12); g.lineTo(px + 18, h * 0.12); g.lineTo(px + 30, h * 0.25); g.fill();
  // stupa / Kesariya-like dome with chhatra
  const sx = w * 0.7, sb = h * 0.8; g.fillRect(sx - 150, sb - 40, 300, 40); g.fillRect(sx - 120, sb - 70, 240, 30);
  g.beginPath(); g.arc(sx, sb - 70, 115, Math.PI, 0); g.fill();
  g.fillStyle = '#efe6d2'; for (let i = 0; i < 6; i++) g.fillRect(sx - 100 + i * 40, sb - 60, 6, 20); g.fillStyle = gold;
  g.fillRect(sx - 4, sb - 230, 8, 50); g.fillRect(sx - 30, sb - 205, 60, 6); g.fillRect(sx - 22, sb - 222, 44, 6);
  // clouds
  g.lineWidth = 4; for (let i = 0; i < 7; i++) { g.beginPath(); g.arc(w * (0.05 + i * 0.14), h * 0.88, 26, Math.PI, 0); g.stroke(); }
  text(g, 'हरि हर क्षेत्र', w * 0.88, h * 0.94, 34, DEVA, gold);
}
function spiral(g, w, h) {
  const cx = w * 0.62, cy = h * 0.45, gold = '#c99a36';
  for (let i = 0; i < 26; i++) {
    g.fillStyle = i % 2 ? '#efe6d2' : gold; const a0 = i / 26 * Math.PI * 2, a1 = (i + 1) / 26 * Math.PI * 2;
    g.beginPath(); g.moveTo(cx, cy); for (let t = 0; t <= 12; t++) { const a = a0 + (a1 - a0) * t / 12, rr = w * 1.2; g.lineTo(cx + Math.cos(a + rr * 0.0006) * rr, cy + Math.sin(a + rr * 0.0006) * rr); } g.closePath(); g.fill();
  }
  // dancing figure silhouette (Sita / folk motif)
  g.fillStyle = '#9a6a1a'; g.beginPath(); g.arc(cx - 20, cy - 150, 34, 0, 7); g.fill();
  g.beginPath(); g.moveTo(cx - 50, cy - 110); g.lineTo(cx + 20, cy - 110); g.lineTo(cx + 70, cy + 160); g.lineTo(cx - 130, cy + 160); g.closePath(); g.fill();
  g.lineWidth = 16; g.strokeStyle = '#9a6a1a'; g.beginPath(); g.moveTo(cx - 40, cy - 90); g.lineTo(cx - 150, cy - 170); g.stroke(); g.beginPath(); g.moveTo(cx + 10, cy - 90); g.lineTo(cx + 110, cy - 30); g.stroke();
}
function board(g, w, h, bg, fg, s, font, size, border) {
  g.fillStyle = bg; g.fillRect(0, 0, w, h); if (border) { g.strokeStyle = border; g.lineWidth = 8; g.strokeRect(4, 4, w - 8, h - 8); }
  fitText(g, s, w / 2, h / 2 + 4, size, font, fg, w * 0.9);
}
function emblem(g, w, h) {   // Indian Railways roundel (red disc, white ring, loco face)
  const c = w / 2, R = w * 0.48; g.fillStyle = '#c8202a'; g.beginPath(); g.arc(c, c, R, 0, 7); g.fill();
  g.strokeStyle = '#fff'; g.lineWidth = 10; g.beginPath(); g.arc(c, c, R * 0.66, 0, 7); g.stroke();
  g.save(); g.translate(c, c); g.fillStyle = '#fff'; g.font = '700 30px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
  const s = 'INDIAN RAILWAYS'; for (let i = 0; i < s.length; i++) { g.save(); g.rotate(-0.15 + (i - s.length / 2) * 0.13 + 0.6); g.fillText(s[i], 0, -R * 0.83); g.restore(); }
  g.font = '700 26px ' + DEVA; g.save(); g.rotate(-1.9); g.fillText('भारतीय रेल', 0, -R * 0.83); g.restore(); g.restore();
  g.fillStyle = '#fff'; g.fillRect(c - 60, c - 52, 120, 104); g.fillStyle = '#c8202a';
  for (let i = 0; i < 7; i++) g.fillRect(c - 50, c - 44 + i * 14, 100, 6);
  g.beginPath(); g.arc(c, c - 6, 34, 0, 7); g.fill(); g.fillStyle = '#fff'; g.beginPath(); g.arc(c, c - 6, 20, 0, 7); g.fill();
  g.fillStyle = '#c8202a'; g.beginPath(); g.arc(c, c - 6, 9, 0, 7); g.fill();
}
function led(g, w, h) {      // departure board as seen in the 2024 photo: navy table, white/yellow rows
  g.fillStyle = '#0a0f2a'; g.fillRect(0, 0, w, h); g.fillStyle = '#21306e'; g.fillRect(0, 0, w, 40);
  text(g, 'Train No.   Train Name                       Time    PF', 16, 20, 22, 'Arial', '#fff', 'left');
  const rows = ['13202  PNBE RJPB MEMU SPL         14:05   3', '12352  DANAPUR EXP                 14:20   1', '13238  KOTA PNBE EXP               14:35   5',
    '13331  PNBE DHN INTERCITY           14:50   2', '22348  HOWRAH VANDE BHARAT         15:00   1', '12368  VIKRAMSHILA EXP             15:15   4',
    '03218  PNBE GAYA MEMU SPL           15:40   7', '15125  KASHI PATNA JANSHATABDI     16:05   6'];
  rows.forEach((s, i) => { g.fillStyle = i % 2 ? '#101a40' : '#0d1535'; g.fillRect(0, 44 + i * 42, w, 42); text(g, s, 16, 66 + i * 42, 25, 'Menlo, monospace', i % 3 ? '#ffd84a' : '#9ff0ff', 'left', '600'); });
}
function jali(g, w, h) {     // tumbling-block relief of the 2018 tower cladding (grey value = height)
  g.fillStyle = '#808080'; g.fillRect(0, 0, w, h); const s = w / 4, hh = s * Math.sqrt(3) / 2;
  for (let row = -1; row < 6; row++) for (let col = -1; col < 6; col++) {
    const x = col * s + (row % 2 ? s / 2 : 0), y = row * hh * 1.0;
    g.strokeStyle = '#ffffff'; g.lineWidth = s * 0.12; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + s / 2, y + hh / 2); g.lineTo(x + s / 2, y + hh * 1.3); g.stroke();
    g.beginPath(); g.moveTo(x + s / 2, y + hh / 2); g.lineTo(x + s, y); g.stroke();
    g.strokeStyle = '#3a3a3a'; g.lineWidth = s * 0.05; g.beginPath(); g.moveTo(x + s * 0.12, y + hh * 0.72); g.lineTo(x + s * 0.38, y + hh * 0.86); g.stroke();
  }
}
// ---------------- temple
function templeBand(g, w, h) {
  g.fillStyle = '#e5dac7'; g.fillRect(0, 0, w, h); g.fillStyle = '#7e1a16'; g.fillRect(0, 0, w, 12); g.fillRect(0, h - 12, w, 12);
  g.strokeStyle = '#b48a3e'; g.lineWidth = 4; g.strokeRect(10, 18, w - 20, h - 36);
  fitText(g, 'महावीर बिनवउँ हनुमाना । राम जासु जस आप बखाना ॥', w / 2, h / 2, 88, DEVA, '#6a1312', w * 0.94);
}
function hanuman(g, w, h) {  // framed devotional poster: saffron Hanuman silhouette in a gold arch
  g.fillStyle = '#7d1414'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8c35a'; g.fillRect(14, 14, w - 28, h - 28);
  const grd = g.createRadialGradient(w / 2, h * 0.4, 20, w / 2, h * 0.45, w * 0.7); grd.addColorStop(0, '#ffe8a0'); grd.addColorStop(1, '#f08a1c');
  g.fillStyle = grd; g.beginPath(); g.moveTo(30, h - 30); g.lineTo(30, h * 0.35); g.arc(w / 2, h * 0.35, w / 2 - 30, Math.PI, 0); g.lineTo(w - 30, h - 30); g.fill();
  g.fillStyle = '#d9480f'; const c = w / 2;
  g.beginPath(); g.arc(c, h * 0.26, 52, 0, 7); g.fill(); g.fillStyle = '#f2c230'; g.beginPath(); g.moveTo(c - 40, h * 0.2); g.lineTo(c, h * 0.08); g.lineTo(c + 40, h * 0.2); g.fill();
  g.fillStyle = '#d9480f'; g.beginPath(); g.moveTo(c - 70, h * 0.34); g.lineTo(c + 70, h * 0.34); g.lineTo(c + 95, h * 0.72); g.lineTo(c - 95, h * 0.72); g.fill();
  g.beginPath(); g.ellipse(c - 120, h * 0.45, 26, 80, 0.5, 0, 7); g.fill(); g.fillStyle = '#c9a23a'; g.fillRect(c + 90, h * 0.3, 22, h * 0.35); g.beginPath(); g.arc(c + 101, h * 0.29, 40, 0, 7); g.fill();
  g.fillStyle = '#d9480f'; g.fillRect(c - 80, h * 0.72, 60, h * 0.18); g.fillRect(c + 20, h * 0.72, 60, h * 0.18);
  text(g, 'जय हनुमान', c, h - 60, 54, DEVA, '#7d1414');
}
function flag(g, w, h) { const grd = g.createLinearGradient(0, 0, w, 0); grd.addColorStop(0, '#f36a10'); grd.addColorStop(1, '#ff8c1a'); g.fillStyle = grd; g.fillRect(0, 0, w, h); g.fillStyle = '#c0160f'; g.fillRect(0, h * 0.85, w, h * 0.15); text(g, 'ॐ', w * 0.35, h * 0.45, 140, DEVA, '#b3120c'); }
function garland(g, w, h, seed) { const r = rng(seed); g.clearRect(0, 0, w, h);
  for (let k = 0; k < 6; k++) { const x0 = k * w / 6; for (let i = 0; i < 40; i++) { const t = i / 39, x = x0 + t * w / 6, y = 14 + Math.sin(t * Math.PI) * (h - 40);
    g.fillStyle = r() < 0.75 ? ['#f7941d', '#f6a823', '#e8721a'][(r() * 3) | 0] : '#f4d03f'; g.beginPath(); g.arc(x, y, 9 + r() * 3, 0, 7); g.fill(); } } }
function ladoo(g, w, h, seed) { const r = rng(seed); g.fillStyle = '#c0c4c8'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 260; i++) { const x = 20 + r() * (w - 40), y = 20 + r() * (h - 40); const gr = g.createRadialGradient(x - 4, y - 4, 2, x, y, 16); gr.addColorStop(0, '#ffcf5a'); gr.addColorStop(1, '#e0861a'); g.fillStyle = gr; g.beginPath(); g.arc(x, y, 15, 0, 7); g.fill(); } }
function flowers(g, w, h, seed) { const r = rng(seed); g.fillStyle = '#3a5a22'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1600; i++) { g.fillStyle = ['#f7941d', '#f6b221', '#e4572e', '#c0162c', '#f2e9d8'][(r() * 5) | 0]; g.beginPath(); g.arc(r() * w, r() * h, 5 + r() * 6, 0, 7); g.fill(); } }
function canopy(g, w, h) { for (let i = 0; i < 16; i++) { g.fillStyle = i % 2 ? '#f2c218' : '#e2621b'; g.fillRect(i * w / 16, 0, w / 16, h); } g.fillStyle = 'rgba(0,0,0,0.12)'; for (let y = 0; y < h; y += 6) g.fillRect(0, y, w, 1); }
function marble(g, w, h, seed) { const r = rng(seed); g.fillStyle = '#ece4d2'; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 4000; i++) { g.fillStyle = 'rgba(' + (180 + r() * 50 | 0) + ',' + (165 + r() * 50 | 0) + ',' + (140 + r() * 40 | 0) + ',0.08)'; g.beginPath(); g.arc(r() * w, r() * h, 3 + r() * 30, 0, 7); g.fill(); }
  g.strokeStyle = 'rgba(150,135,110,0.25)'; for (let i = 0; i < 40; i++) { g.lineWidth = 0.5 + r() * 2; g.beginPath(); let x = r() * w, y = r() * h; g.moveTo(x, y); for (let k = 0; k < 30; k++) { x += (r() - 0.3) * 30; y += (r() - 0.5) * 30; g.lineTo(x, y); } g.stroke(); }
  g.strokeStyle = 'rgba(120,110,95,0.5)'; g.lineWidth = 2; for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(0, k * h / 4); g.lineTo(w, k * h / 4); g.stroke(); g.beginPath(); g.moveTo(k * w / 4, 0); g.lineTo(k * w / 4, h); g.stroke(); } }
function jaaliT(g, w, h) { g.clearRect(0, 0, w, h); g.fillStyle = '#e6dcc4'; const n = 8, s = w / n; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { g.beginPath(); g.rect(i * s, j * s, s, s); g.arc(i * s + s / 2, j * s + s / 2, s * 0.36, 0, 7, true); g.fill('evenodd'); } }
function border(g, w, h) { g.fillStyle = '#8f1d1d'; g.fillRect(0, 0, w, h); g.fillStyle = '#e8c35a'; for (let i = 0; i < 32; i++) { const x = i * w / 32 + w / 64; g.beginPath(); g.moveTo(x - 14, h); g.lineTo(x, h * 0.2); g.lineTo(x + 14, h); g.fill(); } }

const out = {};
// station
{ const c = canvas(), g = c.getContext('2d'), R = RECTS.station;
  clip(g, R.bodhiA, (w, h) => bodhi(g, w, h, 11, 'बोधि वृक्ष')); clip(g, R.bodhiB, (w, h) => bodhi(g, w, h, 29, 'बोधि वृक्ष'));
  clip(g, R.buddha, (w, h) => buddha(g, w, h)); clip(g, R.heritage, (w, h) => heritage(g, w, h)); clip(g, R.spiral, (w, h) => spiral(g, w, h));
  clip(g, R.signHi, (w, h) => board(g, w, h, '#f4f2ee', '#c8202a', 'पटना जं.', DEVA, 96, '#c8202a'));
  clip(g, R.signEn, (w, h) => board(g, w, h, '#f4f2ee', '#c8202a', 'PATNA JN.', 'Arial Black, Arial', 92, '#c8202a'));
  clip(g, R.signUr, (w, h) => board(g, w, h, '#f4f2ee', '#1f3f9a', 'پٹنہ جنکشن', '"Noto Nastaliq Urdu", "DecoType Nastaleeq Urdu UI", serif', 64, '#1f3f9a'));
  clip(g, R.board1861, (w, h) => board(g, w, h, '#123f8c', '#ffffff', 'पटना जं. - 1861', DEVA, 70, '#ffffff'));
  clip(g, R.emblem, (w, h) => emblem(g, w, h)); clip(g, R.led, (w, h) => led(g, w, h));
  clip(g, R.gate1, (w, h) => board(g, w, h, '#123f8c', '#fff', 'GATE NO - 1   प्रवेश द्वार', DEVA, 50));
  clip(g, R.resv, (w, h) => board(g, w, h, '#123f8c', '#fff', 'आरक्षण  RESERVATION', DEVA, 48));
  clip(g, R.loveP, (w, h) => board(g, w, h, '#f4f2ee', '#c8202a', 'I ♥ PATNA', 'Arial Black, Arial', 70));
  clip(g, R.tickets, (w, h) => board(g, w, h, '#123f8c', '#fff', 'टिकट घर  BOOKING', DEVA, 48));
  clip(g, R.enquiry, (w, h) => board(g, w, h, '#123f8c', '#fff', 'पूछताछ  ENQUIRY', DEVA, 48));
  clip(g, R.jali, (w, h) => jali(g, w, h));
  clip(g, R.parking, (w, h) => { board(g, w, h, '#e9edf2', '#123f8c', '', 'Arial', 10, '#123f8c'); text(g, 'CAR PARKING', w / 2, 34, 34, 'Arial Black, Arial', '#123f8c'); text(g, 'PATNA JUNCTION', w / 2, 80, 40, 'Arial Black, Arial', '#123f8c'); text(g, '2 Wheeler Rs 10  ·  4 Wheeler Rs 30', w / 2, 130, 24, 'Arial', '#222'); text(g, 'No Responsibility for Accessories', w / 2, 166, 20, 'Arial', '#222'); });
  clip(g, R.poster, (w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#d8402a'); gr.addColorStop(1, '#f3b33d'); g.fillStyle = gr; g.fillRect(0, 0, w, h); text(g, 'स्वच्छ भारत', w / 2, h * 0.38, 56, DEVA, '#fff'); text(g, 'Swachh Rail · Swachh Bharat', w / 2, h * 0.72, 26, 'Arial', '#fff'); });
  clip(g, R.arrow, (w, h) => board(g, w, h, '#1d6b2e', '#fff', '→  निकास  EXIT', DEVA, 60));
  clip(g, R.gold, (w, h) => { g.fillStyle = '#c99a36'; g.fillRect(0, 0, w, h); });
  clip(g, R.mainSign, (w, h) => {
    g.fillStyle = '#260b0f'; g.fillRect(0, 0, w, h);
    g.strokeStyle = '#ff4b3a'; g.lineWidth = 8; g.strokeRect(6, 6, w - 12, h - 12);
    g.strokeStyle = '#ffd9a0'; g.lineWidth = 2; g.strokeRect(14, 14, w - 28, h - 28);
    fitText(g, 'पटना जंक्शन  •  PATNA JUNCTION', w / 2, h / 2 + 4, 82, DEVA + ', "Arial Black", Arial, sans-serif', '#fff6e8', w * 0.92, '800');
  });
  out.station = c.toDataURL('image/png');
  // jali normal map from the height tile
  const hc = document.createElement('canvas'); hc.width = hc.height = 384; const hg = hc.getContext('2d'); jali(hg, 384, 384);
  const src = hg.getImageData(0, 0, 384, 384).data, nc = document.createElement('canvas'); nc.width = nc.height = 384; const ng = nc.getContext('2d'), nd = ng.createImageData(384, 384);
  const H = (x, y) => src[(((y + 384) % 384) * 384 + ((x + 384) % 384)) * 4] / 255;
  for (let y = 0; y < 384; y++) for (let x = 0; x < 384; x++) { const dx = (H(x + 1, y) - H(x - 1, y)) * 3, dy = (H(x, y + 1) - H(x, y - 1)) * 3; const l = Math.hypot(dx, dy, 1), i = (y * 384 + x) * 4;
    nd.data[i] = (-dx / l * 0.5 + 0.5) * 255; nd.data[i + 1] = (dy / l * 0.5 + 0.5) * 255; nd.data[i + 2] = (1 / l * 0.5 + 0.5) * 255; nd.data[i + 3] = 255; }
  ng.putImageData(nd, 0, 0); out.jaliN = nc.toDataURL('image/png');
}
{ const c = canvas(), g = c.getContext('2d'), R = RECTS.temple;
  clip(g, R.bandHi, (w, h) => templeBand(g, w, h));
  clip(g, R.name, (w, h) => board(g, w, h, '#e8dfd0', '#7e1a16', 'महावीर मन्दिर, पटना  •  MAHAVIR MANDIR', DEVA + ', Arial, sans-serif', 72, '#9e241b'));
  clip(g, R.hanuman, (w, h) => hanuman(g, w, h)); clip(g, R.flag, (w, h) => flag(g, w, h));
  clip(g, R.prasad, (w, h) => board(g, w, h, '#f2c218', '#8f1d1d', 'प्रसाद भंडार', DEVA, 72, '#8f1d1d'));
  clip(g, R.naivedyam, (w, h) => board(g, w, h, '#8f1d1d', '#ffe9a0', 'नैवेद्यम् लड्डू', DEVA, 72, '#e8c35a'));
  clip(g, R.phool, (w, h) => board(g, w, h, '#f7941d', '#5a0f0f', 'फूल माला प्रसाद', DEVA, 72));
  clip(g, R.shoes, (w, h) => board(g, w, h, '#efe4c8', '#123f8c', 'जूता घर  ·  निःशुल्क', DEVA, 64, '#123f8c'));
  clip(g, R.garland, (w, h) => garland(g, w, h, 5)); clip(g, R.ladoo, (w, h) => ladoo(g, w, h, 7)); clip(g, R.flowers, (w, h) => flowers(g, w, h, 9));
  clip(g, R.ram, (w, h) => board(g, w, h, '#f36a10', '#fff', 'जय श्री राम', DEVA, 80));
  clip(g, R.jaali, (w, h) => jaaliT(g, w, h)); clip(g, R.om, (w, h) => { g.clearRect(0, 0, w, h); text(g, 'ॐ', w / 2, h / 2, 200, DEVA, '#b3120c'); });
  clip(g, R.swastik, (w, h) => { g.clearRect(0, 0, w, h); g.strokeStyle = '#b3120c'; g.lineWidth = 26; g.beginPath(); g.moveTo(w / 2, 40); g.lineTo(w / 2, h - 40); g.moveTo(40, h / 2); g.lineTo(w - 40, h / 2);
    g.moveTo(w / 2, 40); g.lineTo(w - 40, 40); g.moveTo(w - 40, h / 2); g.lineTo(w - 40, h - 40); g.moveTo(w / 2, h - 40); g.lineTo(40, h - 40); g.moveTo(40, h / 2); g.lineTo(40, 40); g.stroke(); });
  clip(g, R.canopy, (w, h) => canopy(g, w, h)); clip(g, R.marble, (w, h) => marble(g, w, h, 3)); clip(g, R.border, (w, h) => border(g, w, h));
  out.temple = c.toDataURL('image/png');
}
window.__out = out;
</script></body></html>`;

const { browser, context } = await launch({ width: 800, height: 600 });
const page = await context.newPage();
await page.setContent(PAGE);
await page.evaluate(() => document.fonts.ready);
const out = await page.waitForFunction(() => window.__out).then((h) => h.jsonValue());
const save = (name, url) => fs.writeFileSync(path.join(OUT, name), Buffer.from(url.split(',')[1], 'base64'));
save('station_decals.png', out.station); save('temple_decals.png', out.temple); save('jali_normal.png', out.jaliN);
fs.writeFileSync(path.join(OUT, 'atlas_rects.json'), JSON.stringify(RECTS, null, 1));
await browser.close();
console.log('wrote', OUT);
