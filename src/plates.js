import * as THREE from 'three';

// Registration numbers are drawn fresh on every visit, so no plate in the game copies a real vehicle's number.
// Bihar format: state, district, a two-letter series (no I or O, as on HSRP plates) and four digits.
const SERIES = 'ABCDEFGHJKLMNPRSTUVWXYZ';
const DISTRICTS = ['01', '01', '01', '01', '02', '04', '06', '10', '22', '30'];   // mostly Patna (BR 01)
export function randomPlate(R = Math.random) {
  const pick = (s) => s[Math.floor(R() * s.length)];
  return `BR ${pick(DISTRICTS)} ${pick(SERIES)}${pick(SERIES)} ${String(1 + Math.floor(R() * 9999)).padStart(4, '0')}`;
}

const fit = (g, text, x, y, w, size) => {
  g.font = `bold ${size}px "Helvetica Neue", Helvetica, Arial, sans-serif`;
  g.fillText(text, x, y, w);
};

// Model plates whose authored texture carries a fixed number: repaint the number in place, keep the rest.
// Motorbike_02's atlas (512 px): a slim rear plate on top, the square front plate below.
// Bus: a yellow commercial plate (256 x 64) that read "KL 00 X 0000".
function scooterPlate(image, text) {
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d'); g.drawImage(image, 0, 0, 512, 512);
  const [state, district, series, num] = text.split(' ');
  g.fillStyle = '#f3f4ef'; g.fillRect(84, 12, 420, 58); g.fillRect(78, 150, 418, 214);
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
  fit(g, text, 290, 42, 400, 50);
  fit(g, `${state} ${district} ${series}`, 284, 205, 372, 96);
  fit(g, num, 284, 312, 372, 96);
  return c;
}
function busPlate(text) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#1e1000'; g.fillRect(0, 0, 256, 64);
  g.fillStyle = '#eebb1b'; g.beginPath(); g.roundRect(3, 3, 250, 58, 6); g.fill();
  g.strokeStyle = '#111'; g.lineWidth = 3; g.beginPath(); g.roundRect(8, 8, 240, 48, 5); g.stroke();
  g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
  fit(g, text, 128, 34, 226, 34);
  return c;
}

// One number per model for the visit, so the near and far versions of a vehicle show the same plate.
const swapped = new WeakSet(), numbers = {};
export function repaintModelPlate(m) {
  if (swapped.has(m)) return;
  const text = numbers[m.name] ??= randomPlate();
  let canvas;
  if (m.name === 'number_plate' && m.map?.image) canvas = scooterPlate(m.map.image, text);
  else if (m.name === 'Number_Plate' && m.map) canvas = busPlate(text);
  else return;
  swapped.add(m);
  const t = new THREE.CanvasTexture(canvas), old = m.map;
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = old.flipY; t.anisotropy = old.anisotropy;
  t.wrapS = old.wrapS; t.wrapT = old.wrapT; t.repeat.copy(old.repeat); t.offset.copy(old.offset);
  m.map = t; m.needsUpdate = true; old.dispose();
}
