import * as THREE from 'three';
import { randomPlate } from './plates.js';

// Mahindra Scorpio Classic S11 in Stealth Black. The GLB carries the authored finishes.
export const SCORPIO_S11 = 'ScorpioS11';
export const Z_BLACK = new THREE.Color().setRGB(0.0043, 0.00475, 0.0053);   // linear; about #0b0c0d in sRGB
export const PLATE_TEXT = randomPlate();   // a fresh fictional number each visit
// Seat and glass positions in the S11 GLB. Vehicle forward is +Z.
export const SCORPIO_S11_CABIN = { front: -.12, rear: -1.02, roof: 1.815, fore: .65, aft: -1.60, side: .72, hip: .89 };

// ---------- HSRP plate ----------
// 1000 x 240 px = 500 x 120 mm. White retro-reflective sheet on aluminium, embossed black border and
// characters, blue IND band with a chakra-like hologram, laser-etched serial. The bump map lifts the
// embossed parts so the plate catches light like stamped metal.
const _plates = new Map();
function plateTextures(text = PLATE_TEXT) {
  if (_plates.has(text)) return _plates.get(text);
  const W = 1000, H = 240;
  const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return [c, c.getContext('2d')]; };
  const [c, g] = mk(), [cb, b] = mk();
  const rr = (ctx, x, y, w, h, r) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  g.fillStyle = '#a9acae'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#f3f4f0'; rr(g, 5, 5, W - 10, H - 10, 16); g.fill();
  // faint retro-reflective "INDIA" watermark at 45 degrees
  g.save(); g.translate(W / 2, H / 2); g.rotate(-Math.PI / 4);
  g.font = '600 15px Helvetica, Arial, sans-serif'; g.fillStyle = 'rgba(90,110,140,0.06)';
  for (let y = -620, k = 0; y < 620; y += 26, k++) for (let x = -620; x < 620; x += 74) g.fillText('INDIA', x + (k % 2) * 37, y);
  g.restore();
  b.fillStyle = '#000'; b.fillRect(0, 0, W, H);
  // embossed border
  for (const [ctx, col] of [[g, '#141516'], [b, '#fff']]) { ctx.strokeStyle = col; ctx.lineWidth = 7; rr(ctx, 16, 16, W - 32, H - 32, 14); ctx.stroke(); }
  // blue IND band with the chakra hologram
  const bx = 24, bw = 92;
  g.fillStyle = '#1f4fa3'; rr(g, bx, 24, bw, H - 48, 6); g.fill();
  const cx = bx + bw / 2, cy = 80, R = 29;
  const holo = g.createRadialGradient(cx - 8, cy - 8, 2, cx, cy, R + 4);
  holo.addColorStop(0, '#e3f1ff'); holo.addColorStop(0.45, '#8bb9ee'); holo.addColorStop(1, '#3a70c6');
  g.fillStyle = holo; g.beginPath(); g.arc(cx, cy, R + 3, 0, Math.PI * 2); g.fill();
  g.strokeStyle = '#0d2f74'; g.lineWidth = 3; g.beginPath(); g.arc(cx, cy, R - 2, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 1.6; g.beginPath();
  for (let i = 0; i < 24; i++) { const a = i / 24 * Math.PI * 2; g.moveTo(cx + Math.cos(a) * 5, cy + Math.sin(a) * 5); g.lineTo(cx + Math.cos(a) * (R - 3), cy + Math.sin(a) * (R - 3)); }
  g.stroke(); g.fillStyle = '#0d2f74'; g.beginPath(); g.arc(cx, cy, 5, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#ffffff'; g.textAlign = 'center'; g.font = 'bold 40px Helvetica, Arial, sans-serif'; g.fillText('IND', cx, 176);
  // laser-etched serial (fictional)
  g.fillStyle = 'rgba(30,30,34,0.7)'; g.font = '600 13px Menlo, monospace'; g.textAlign = 'left';
  g.fillText('0004417962', bx + bw + 14, H - 25);
  // registration: condensed bold, stamped
  const drawText = (ctx, col, dx = 0, dy = 0) => {
    ctx.save(); ctx.fillStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.font = 'bold 150px "Helvetica Neue", Helvetica, Arial, sans-serif';
    ctx.translate((bx + bw + W - 24) / 2 + dx, H / 2 + 6 + dy); ctx.scale(0.8, 1);
    ctx.fillText(text, 0, 0, (W - bx - bw - 60) / 0.8); ctx.restore();
  };
  drawText(g, 'rgba(255,255,255,0.95)', -2, -2);   // light catch on the stamped edge
  drawText(g, 'rgba(0,0,0,0.35)', 2.5, 3);
  drawText(g, '#101113');
  drawText(b, '#fff');
  // snap locks
  for (const x of [176, W - 176]) for (const [ctx, col] of [[g, '#9a9ea0'], [b, '#bbb']]) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, 30, 7, 0, Math.PI * 2); ctx.fill(); }
  const [cs, s] = mk(); s.filter = 'blur(1.6px)'; s.drawImage(cb, 0, 0);
  const map = new THREE.CanvasTexture(c), bump = new THREE.CanvasTexture(cs);
  map.colorSpace = THREE.SRGBColorSpace;
  for (const t of [map, bump]) t.anisotropy = 8;
  const _plate = new THREE.MeshStandardMaterial({ name: 'hsrp_plate', map, bumpMap: bump, bumpScale: 2.5, roughness: 0.38, metalness: 0.15, envMapIntensity: 0.75 });
  _plates.set(text, _plate);
  return _plate;
}

// Plate positions on this model (vehicle space, +z = front). Real HSRP: 500 x 120 mm.
const PLATES = [
  { x: 0, y: .991, z: -2.179, ry: Math.PI },
  { x: 0, y: .675, z: 2.233, ry: 0 },
];
function plates() {
  const geo = new THREE.PlaneGeometry(0.5, 0.12);
  return PLATES.map((p) => {
    const m = new THREE.Mesh(geo, plateTextures());
    m.name = 'plate_' + (p.ry ? 'rear' : 'front');
    m.position.set(p.x, p.y, p.z); m.rotation.y = p.ry;
    return m;
  });
}

// HSRP plates for any car: front low on the bumper, rear on the tailgate, placed from the body's bounds.
export function addPlates(body, text, { front = .5, rear = .95, frontIn = 0, rearIn = 0 } = {}) {
  body.updateMatrixWorld(true);
  const inv = body.matrixWorld.clone().invert(), box = new THREE.Box3();
  body.traverse((o) => { if (o.isMesh) { o.geometry.computeBoundingBox(); box.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld).applyMatrix4(inv)); } });
  const geo = new THREE.PlaneGeometry(0.5, 0.12), mat = plateTextures(text);
  for (const [z, y, ry, name] of [[box.max.z + .012 - frontIn, box.min.y + front, 0, 'front'], [box.min.z - .012 + rearIn, box.min.y + rear, Math.PI, 'rear']]) {
    const m = new THREE.Mesh(geo, mat); m.name = 'plate_' + name; m.position.set(0, y, z); m.rotation.y = ry; body.add(m);
  }
}

export function finishScorpioS11(node) {
  node.add(...plates());
}
