import * as THREE from 'three';
import { rng } from './geo.js';
import { FONT_DEVA, FONT_HWY, weatherSign } from '../realmap/highway-signs.js';   // [rx-road]
import { randomPlate } from '../vehicles/plates.js';

const rnd = Math.random;
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function speckle(g, w, h, n, amt, size = 2) {
  for (let i = 0; i < n; i++) {
    const v = (rnd() - 0.5) * amt;
    g.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    const s = 0.6 + rnd() * size;
    g.fillRect(rnd() * w, rnd() * h, s, s);
  }
}
export function tex(c, { repeat = true, srgb = true, aniso = 8 } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = aniso;
  return t;
}

// One carriageway, 11 m wide (u: 0 = median edge) x 24 m long (v).
export function roadTexture() {
  const W = 512, H = 1024, pxm = W / 11, pzm = H / 24;
  const [c, g] = cv(W, H);
  g.fillStyle = '#45464a'; g.fillRect(0, 0, W, H);
  speckle(g, W, H, 42000, 0.07, 1.3);
  // tyre polish in lane centres
  for (const lx of [2.05, 5.75]) {
    for (const o of [-0.8, 0.8]) {
      const gr = g.createLinearGradient((lx + o - 0.4) * pxm, 0, (lx + o + 0.4) * pxm, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.5, 'rgba(0,0,0,0.13)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect((lx + o - 0.4) * pxm, 0, 0.8 * pxm, H);
    }
  }
  // patches
  for (let i = 0; i < 6; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '20,20,22' : '90,90,92'},0.07)`; g.fillRect(rnd() * W, rnd() * H, 30 + rnd() * 90, 20 + rnd() * 140); }
  const line = (x, w, col, dash) => {
    g.fillStyle = col;
    if (!dash) { g.fillRect(x * pxm, 0, w * pxm, H); return; }
    for (let z = 0; z < 24; z += 8) g.fillRect(x * pxm, (z + 1) * pzm, w * pxm, 4 * pzm);
  };
  line(0.2, 0.14, '#e8c33a', false);          // median edge (yellow)
  // paved shoulder beyond the edge line (2 lanes each way, like the real Ganga Path)
  g.fillStyle = 'rgba(120,112,100,0.22)'; g.fillRect(7.75 * pxm, 0, 3.25 * pxm, H);
  line(10.62, 0.15, '#e9e9e2', false);        // kerb-side edge
  line(7.6, 0.15, '#e9e9e2', false);          // edge line
  line(3.83, 0.14, '#e4e4dc', true);          // lane divider
  // worn paint
  speckle(g, W, H, 7500, 0.14, 1.4);
  return tex(c);
}

export function asphaltTexture() {
  const [c, g] = cv(512, 512);
  g.fillStyle = '#45464a'; g.fillRect(0, 0, 512, 512);
  speckle(g, 512, 512, 30000, 0.22, 2);
  return tex(c);
}

// Interlocking pavers, 2 m x 2 m tile
export function pavingTexture(a = '#9a5a4a', b = '#8d8d88') {
  const [c, g] = cv(256, 256);
  g.fillStyle = '#5a554f'; g.fillRect(0, 0, 256, 256);
  const bw = 32, bh = 16;
  for (let y = 0; y < 256; y += bh) for (let x = -(y / bh % 2) * bw / 2; x < 256; x += bw) {
    const band = Math.floor(y / 64) % 2;
    const col = new THREE.Color(band ? a : b).offsetHSL(0, 0, (rnd() - 0.5) * 0.06);
    g.fillStyle = '#' + col.getHexString(); g.fillRect(x + 1, y + 1, bw - 2, bh - 2);
  }
  speckle(g, 256, 256, 5000, 0.25, 1.5);
  return tex(c);
}

export function groundTexture() {
  const [c, g] = cv(512, 512);
  g.fillStyle = '#5c5a3c'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 160; i++) {
    const r = 20 + rnd() * 70, x = rnd() * 512, y = rnd() * 512;
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    const col = rnd() < 0.5 ? '70,92,44' : '120,104,78';
    gr.addColorStop(0, `rgba(${col},0.55)`); gr.addColorStop(1, `rgba(${col},0)`);
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  speckle(g, 512, 512, 40000, 0.3, 2);
  return tex(c);
}

export function grassTexture() {
  const [c, g] = cv(256, 256);
  g.fillStyle = '#3f6a2c'; g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 9000; i++) {
    g.fillStyle = `hsl(${85 + rnd() * 30},${40 + rnd() * 25}%,${18 + rnd() * 22}%)`;
    g.fillRect(rnd() * 256, rnd() * 256, 1, 2 + rnd() * 3);
  }
  return tex(c);
}

export function stoneTexture() {
  const [c, g] = cv(256, 256);
  g.fillStyle = '#7c7468'; g.fillRect(0, 0, 256, 256);
  for (let y = 0; y < 256; y += 32) for (let x = (y / 32 % 2) * 24; x < 256; x += 48) {
    g.fillStyle = `hsl(35,${8 + rnd() * 8}%,${36 + rnd() * 14}%)`; g.fillRect(x + 1, y + 1, 46, 30);
  }
  speckle(g, 256, 256, 6000, 0.3, 2);
  return tex(c);
}

// Kerb stripes: one stripe pair per 2 m (u)
export function kerbTexture(a = '#f2f2ec', b = '#1d1d1d') {
  const [c, g] = cv(64, 16);
  g.fillStyle = a; g.fillRect(0, 0, 32, 16); g.fillStyle = b; g.fillRect(32, 0, 32, 16);
  speckle(g, 64, 16, 300, 0.25, 1);
  return tex(c);
}

// Building facade, 8 x 8 cells of 3 m. Returns { map, emissive }.
export function facadeTextures() {
  const S = 512, cell = 64;
  const [c, g] = cv(S, S); const [e, ge] = cv(S, S);
  g.fillStyle = '#f2efe8'; g.fillRect(0, 0, S, S);
  speckle(g, S, S, 36000, 0.17, 3);
  // monsoon drip stains below roof & chajja bands
  for (let i = 0; i < 65; i++) { const x = rnd() * S; const gr = g.createLinearGradient(0, 0, 0, 62); gr.addColorStop(0, 'rgba(42,36,28,0.28)'); gr.addColorStop(1, 'rgba(42,36,28,0)'); g.fillStyle = gr; g.save(); g.translate(x, Math.floor(rnd() * 8) * cell + 46); g.fillRect(0, 0, 2 + rnd() * 5, 62); g.restore(); }
  ge.fillStyle = '#000'; ge.fillRect(0, 0, S, S);
  const warm = ['#ffd28a', '#ffe3a8', '#fff2d8', '#e8f4ff', '#ffc070', '#bfe0ff'];
  for (let r = 0; r < 8; r++) for (let q = 0; q < 8; q++) {
    const x = q * cell, y = r * cell;
    // floor slab line & plinth darkening on lower course
    g.fillStyle = r === 7 ? 'rgba(35,30,24,0.22)' : 'rgba(28,24,20,0.16)';
    g.fillRect(x, y + cell - 4, cell, r === 7 ? 8 : 4);
    const kind = rnd();
    const blank = (q === 0 && r === 0) || kind < .12;
    const balcony = kind >= .12 && kind < .44;
    const ww = balcony ? 44 : kind < .7 ? 30 : 40;
    const wh = balcony ? 34 : kind < .7 ? 26 : 32;
    const wx = x + (cell - ww) / 2, wy = y + (balcony ? 13 : 17);
    if (blank) continue;
    if (balcony) { // balcony with a recessed doorway and painted grille
      g.fillStyle = 'rgba(0,0,0,0.38)'; g.fillRect(x + 6, y + 39, 52, 6);
      g.fillStyle = '#2c3138'; g.fillRect(wx, wy, ww, wh);
      g.fillStyle = '#cbc5b8'; g.fillRect(x + 8, y + 44, 48, 3);
      g.fillStyle = '#aeaaa0'; g.fillRect(wx + ww * .64, wy + 2, ww * .29, wh - 3);
      g.fillStyle = '#696963'; g.fillRect(x + 8, y + 38, 48, 2);
      g.fillStyle = 'rgba(26,28,32,0.78)'; for (let k = 0; k < 7; k++) g.fillRect(x + 9 + k * 7, y + 40, 2, 10);
      g.fillStyle = '#ccc5b8'; g.fillRect(x + 5, y + 49, 54, 3);
    } else { // recessed framed window with deep sky gradient glass, chhajja shadow & security grill
      g.fillStyle = 'rgba(18,16,14,0.36)'; g.fillRect(wx - 5, wy - 6, ww + 10, 6); // chajja overhang shadow
      g.fillStyle = '#bfb9ae'; g.fillRect(wx - 2, wy - 2, ww + 4, wh + 4);       // window frame
      const wg = g.createLinearGradient(0, wy, 0, wy + wh);
      wg.addColorStop(0, '#3e4c58'); wg.addColorStop(1, '#1d2228');
      g.fillStyle = wg; g.fillRect(wx, wy, ww, wh);
      g.fillStyle = kind < 0.5 ? 'rgba(150,178,200,0.24)' : 'rgba(200,180,150,0.20)';
      g.fillRect(wx + 2, wy + 2, ww / 2 - 3, wh - 4);
      g.fillStyle = '#afa89c'; g.fillRect(wx + ww / 2 - 1, wy, 2, wh);
      g.fillStyle = 'rgba(24,26,30,0.58)'; for (let k = 0; k < 5; k++) g.fillRect(wx + 3 + k * 7, wy, 1.4, wh);
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(wx - 2, wy + wh + 1, ww + 4, 3);
    }
    if (rnd() < 0.18) { g.fillStyle = '#d8d8d2'; g.fillRect(wx + ww - 6, wy + wh - 10, 16, 12); } // AC unit
    if (rnd() < 0.58) {
      ge.fillStyle = warm[(rnd() * warm.length) | 0]; ge.globalAlpha = 0.55 + rnd() * 0.45;
      ge.fillRect(wx + 1, wy + 1, ww - 2, wh - 2); ge.globalAlpha = 1;
      ge.fillStyle = 'rgba(0,0,0,0.5)'; for (let k = 0; k < 5; k++) ge.fillRect(wx + 3 + k * 7, wy, 1.5, wh);
    }
  }
  return { map: tex(c), emissive: tex(e) };
}

export function glowTexture() {
  const [c, g] = cv(128, 128);
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  gr.addColorStop(0.6, 'rgba(255,255,255,0.14)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  return tex(c, { repeat: false, srgb: false });
}
// A pool of lamplight on the ground. It multiplies what is already drawn there instead of adding a
// flat colour, so lit asphalt keeps its grain and the lane paint comes up bright, as under a real lamp.
// `gain` is how many times brighter the middle of the pool gets; fade it with material.opacity.
export function lightPool(map, hex, gain, extra = {}) {
  return new THREE.MeshBasicMaterial({ map, color: new THREE.Color(hex).multiplyScalar(gain), transparent: true, premultipliedAlpha: true,
    blending: THREE.CustomBlending, blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    depthWrite: false, fog: false, toneMapped: false, opacity: 0, ...extra });
}
export function dotTexture() {
  const [c, g] = cv(64, 64);
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.9)');
  gr.addColorStop(0.45, 'rgba(255,255,255,0.2)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  return tex(c, { repeat: false, srgb: false });
}
// Headlight beam on the ground: origin at bottom (v=0), spreading toward v=1.
export function beamTexture() {
  const [c, g] = cv(128, 256);
  for (let y = 0; y < 256; y++) {
    const t = y / 255, half = 10 + t * 54, a = Math.pow(1 - t, 1.4) * Math.min(1, t * 6);
    const gr = g.createLinearGradient(64 - half, 0, 64 + half, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 255 - y, 128, 1);
  }
  return tex(c, { repeat: false, srgb: false });
}
// Vertical light streak reflected on water
export function streakTexture() {
  const [c, g] = cv(32, 256);
  for (let y = 0; y < 256; y++) {
    const a = Math.pow(1 - y / 255, 1.6) * (0.6 + 0.4 * Math.sin(y * 0.9) * Math.sin(y * 0.23));
    const gr = g.createLinearGradient(0, 0, 32, 0);
    gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, `rgba(255,255,255,${Math.max(0, a)})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, y, 32, 1);
  }
  return tex(c, { repeat: false, srgb: false });
}

export function waterNormal() {
  const size = 256, [canvas, ctx] = cv(size,size);
  const height = new Float32Array(size*size);
  const image = ctx.createImageData(size,size);
  // Periodic height noise makes a mipmapped normal texture without repeated straight swells.
  const random = rng(43019);
  for (let octave = 0; octave < 4; octave++) {
    const cells = 8 << octave, samples = Array.from({length:cells*cells}, random);
    const amplitude = .63 ** octave;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u=x*cells/size,v=y*cells/size,i=Math.floor(u),j=Math.floor(v);
      const s=u-i,t=v-j, sx=s*s*(3-2*s), sy=t*t*(3-2*t);
      const ni=(i+1)%cells,nj=(j+1)%cells,a=j*cells,b=nj*cells;
      const n=THREE.MathUtils.lerp(samples[a+i],samples[a+ni],sx);
      const m=THREE.MathUtils.lerp(samples[b+i],samples[b+ni],sx);
      height[y*size+x] += THREE.MathUtils.lerp(n,m,sy)*amplitude;
    }
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = height[y*size+(x+1)%size]-height[y*size+(x+size-1)%size];
    const dy = height[((y+1)%size)*size+x]-height[((y+size-1)%size)*size+x];
    const len = Math.hypot(dx,dy,.63), i = (y*size+x)*4;
    image.data[i]=127.5*(1-dx/len); image.data[i+1]=127.5*(1-dy/len);
    image.data[i+2]=127.5*(1+.63/len); image.data[i+3]=255;
  }
  ctx.putImageData(image,0,0);
  return tex(canvas,{srgb:false});
}

// Text board. Returns a texture.
export function signTexture(lines, { w = 512, h = 128, bg = '#0b4f9c', fg = '#ffffff', border = '#ffffff', font = 'bold 56px "Helvetica Neue", Arial, sans-serif', sub = null, hwy = false } = {}) {
  // [rx-road] hwy: road-sign typefaces (Noto Sans Devanagari / Overpass) and dust + weathering
  if (hwy) { const f0 = font, map = (f) => f.replace(/"Kohinoor Devanagari"/, FONT_DEVA).replace(/\bArial\b/, FONT_HWY); font = typeof f0 === 'function' ? (i) => map(f0(i)) : map(f0); }
  const [c, g] = cv(w, h);
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  if (border) { g.strokeStyle = border; g.lineWidth = 6; g.strokeRect(8, 8, w - 16, h - 16); }
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle';
  const n = lines.length;
  lines.forEach((ln, i) => {
    g.font = (typeof font === 'function') ? font(i) : font;
    g.fillText(ln, w / 2, h * (i + 0.5) / n + (sub ? 0 : 0));
  });
  if (hwy) weatherSign(g, w, h);   // [rx-road]
  const t = tex(c, { repeat: false }); return t;
}

// Reflective plate for the empty rear plate mount on the authored Thar.
export function tharPlate() {
  const [canvas, g] = cv(512, 112);
  g.fillStyle = '#d8dbd3'; g.fillRect(0,0,512,112);
  g.strokeStyle = '#474944'; g.lineWidth = 5; g.strokeRect(4,4,504,104);
  g.fillStyle = '#284f82'; g.fillRect(12,12,47,88);
  g.fillStyle = '#e0e7e9'; g.textAlign = 'center'; g.font = 'bold 18px system-ui'; g.fillText('IND',35,86);
  g.fillStyle = '#1d252b'; g.font = 'bold 60px Helvetica, Arial, sans-serif'; g.fillText(randomPlate(),282,77,414);
  for (const x of [78,487]) { g.beginPath(); g.arc(x,17,4,0,Math.PI*2); g.fill(); }
  return tex(canvas,{ repeat:false });
}

export function wakeTexture() {
  const size = 128, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d'), img = ctx.createImageData(size,size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const along = y / size, across = Math.abs(x / size - .5);
    const arms = Math.exp(-Math.pow((across-.038-.34*along)/.018,2));
    const churn = Math.exp(-Math.pow(across/(.027+along*.067),2))*.43;
    const ripple = .56+.44*Math.sin(along*170+across*61);
    const fade = Math.sin(Math.PI*along)**.8*(1-along);
    const i=(y*size+x)*4;
    img.data.set([232,223,199,Math.floor(255*fade*(arms*ripple+churn))],i);
  }
  ctx.putImageData(img,0,0);
  return new THREE.CanvasTexture(canvas);
}
