// Player settings kept between visits. A URL parameter always wins for the visit it is given in
// (?q=low, ?shake=0), which is what the capture and check tools rely on.
const KEY = 'gangapath.settings.v1';
const DEFAULTS = { quality: 'auto', ao: true, bloom: 1, grain: true, shake: 1, sensitivity: 1, volume: 0.8, sound: true, estimatedBuildings: true };

function store() {
  try { const s = window.localStorage; s.getItem(KEY); return s; } catch { return null; }
}
function read() {
  try { return { ...DEFAULTS, ...JSON.parse(store()?.getItem(KEY) || '{}') }; } catch { return { ...DEFAULTS }; }
}

export const settings = read();
// ?infill=0 hides the procedural infill (buildings no dataset records, only estimated) for the visit
{ const v = new URLSearchParams(location.search).get('infill'); if (v != null) settings.estimatedBuildings = v !== '0'; }
// false in private modes and with site storage blocked: choices then last for the visit only
export const canSave = () => { try { const s = store(); if (!s) return false; s.setItem(KEY + '.probe', '1'); s.removeItem(KEY + '.probe'); return true; } catch { return false; } };
export function saveSettings() {
  try { store()?.setItem(KEY, JSON.stringify(settings)); } catch { /* private mode: settings last for the visit */ }
}

// The graphics preset for this device when the player has not chosen one. Phones and tablets, and
// computers that report little memory, start on the light presets; the frame-time governor in main.js
// then lowers the resolution further if frames still run late.
export const hasCoarsePointer = () => matchMedia('(pointer: coarse)').matches;

export const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function autoQuality() {
  const touch = matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches;
  const memory = navigator.deviceMemory || 8, cores = navigator.hardwareConcurrency || 8;
  // phones (short side under 600 CSS px) always start on low; strong tablets on balanced
  const phone = Math.min(screen.width || innerWidth, screen.height || innerHeight) < 600;
  if (touch) return !phone && memory >= 6 && cores >= 6 ? 'balanced' : 'low';
  if (memory <= 4 || cores <= 4) return 'balanced';
  return 'high';
}
export const isTouch = () => matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
