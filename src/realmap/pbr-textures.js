import * as THREE from 'three';

let maxAnisotropy = 8;
const cache = {};

export function initPBRTextures(renderer, quality = {}) {
  const cap = renderer?.capabilities?.getMaxAnisotropy?.() || 8;
  maxAnisotropy = quality.low ? Math.min(4, cap) : cap;
  for (const set of Object.values(cache)) {
    for (const tex of Object.values(set)) {
      if (tex?.isTexture) {
        tex.anisotropy = maxAnisotropy;
        tex.needsUpdate = true;
      }
    }
  }
}

function makeCanvas(size, w = size, h = size) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })];
}

function makeCanvasTex(canvas, srgb = true, repeat = true) {
  const t = new THREE.CanvasTexture(canvas);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = maxAnisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

// Patna local commercial hoardings / billboards atlas (2048x1024, 8 crisp 1024x256 boards in a 2x4 grid)
export function getHoardingAtlas() {
  if (cache.hoardings) return cache.hoardings;
  const W = 2048, H = 1024;
  const [c, g] = makeCanvas(W, W, H);
  const BOARDS = [
    { bg: '#c4161c', accent: '#ffd52b', fg: '#ffffff', hi: 'मगध ज्वेलर्स · बोरिंग रोड', en: 'MAGADH JEWELLERS  •  GOLD & DIAMOND', sub: 'BIS 916 HALLMARK  |  PATNA' },
    { bg: '#0c3b82', accent: '#ff9d1c', fg: '#ffffff', hi: 'पाटलिपुत्र क्लासेस · IIT / NEET', en: 'PATLIPUTRA ACADEMY  •  ADMISSIONS OPEN', sub: 'KANKARBAGH  •  FRASER ROAD  •  BORING ROAD' },
    { bg: '#f7f4eb', accent: '#126b36', fg: '#14202b', hi: 'बिहार पर्यटन · अपना बिहार', en: 'BIHAR TOURISM  •  BLISSFUL BIHAR', sub: 'PATNA SAHIB  •  BODH GAYA  •  RAJGIR  •  NALANDA' },
    { bg: '#f2c21a', accent: '#1b1d22', fg: '#151515', hi: 'गंगा डेयरी · शुद्ध दूध व पनीर', en: 'GANGA FRESH DAIRY  •  PURE MILK & SWEETS', sub: 'PATNA JUNCTION  •  MAURYA LOK' },
    { bg: '#181e2c', accent: '#29b6f6', fg: '#ffffff', hi: 'पटना इलेक्ट्रॉनिक्स मार्ट', en: 'PATNA ELECTRONICS  •  AC · TV · SMARTPHONES', sub: '0% EMI  •  STATION ROAD  •  DAKBUNGLOW' },
    { bg: '#7a1236', accent: '#f7c95c', fg: '#fff8ec', hi: 'मिथिला सिल्क एम्पोरियम', en: 'MITHILA SILK & SAREE EMPORIUM', sub: 'WEDDING COLLECTION  •  BHAGALPURI TASAR' },
    { bg: '#0f5c43', accent: '#ffe169', fg: '#ffffff', hi: 'महावीर आरोग्य संस्थान', en: 'MAHAVIR DIAGNOSTIC & HEALTHCARE', sub: '24x7 EMERGENCY  •  CT / MRI  •  PATNA' },
    { bg: '#e65814', accent: '#ffffff', fg: '#ffffff', hi: 'राजधानी चाय · हर सुबह ताज़गी', en: 'RAJDHANI CHAI  •  ASSAM GOLD LEAF', sub: 'BIHAR KA APNA SWAD' },
  ];
  const deva = '"Kohinoor Devanagari", "Noto Sans Devanagari", Arial, sans-serif';
  const sans = '"Helvetica Neue", Arial, sans-serif';
  BOARDS.forEach((b, k) => {
    const col = k % 2, row = Math.floor(k / 2);
    const x = col * 1024, y = row * 256;
    g.save();
    g.beginPath(); g.rect(x, y, 1024, 256); g.clip();
    g.fillStyle = b.bg; g.fillRect(x, y, 1024, 256);
    // Accent bar & border
    g.fillStyle = b.accent; g.fillRect(x, y, 22, 256);
    g.fillRect(x, y + 204, 1024, 52);
    g.strokeStyle = b.accent; g.lineWidth = 6; g.strokeRect(x + 8, y + 8, 1008, 240);
    // Hindi headline
    g.fillStyle = b.fg; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 52px ${deva}`;
    g.fillText(b.hi, x + 520, y + 72, 930);
    // English headline
    g.font = `bold 38px ${sans}`;
    g.fillText(b.en, x + 520, y + 148, 930);
    // Footer ribbon
    g.fillStyle = b.bg === '#f7f4eb' || b.bg === '#f2c21a' ? '#ffffff' : '#11141a';
    g.font = `bold 24px ${sans}`;
    g.fillText(b.sub, x + 520, y + 230, 940);
    g.restore();
  });

  cache.hoardings = { map: makeCanvasTex(c, true, false), count: BOARDS.length };
  return cache.hoardings;
}
