// Real heights and finishes for Patna's named landmarks, applied to the building records wherever they
// come from (the live city build in cityside.js, or the baked district tiles in the street worker), so the
// survey's estimated heights do not leave an 18-storey tower as a 4-storey brick block.
//
// Sources: Biscomaun Bhawan is Patna's 18-storey tower on the west side of Gandhi Maidan; City Centre
// (Ambuja Neotia, Budh Marg) is a multi-storey glass-fronted mall; the Mahatma Gandhi statue (2013, Ram Sutar)
// stands on an open plinth at the ground's corner, so the footprint detected over it is removed.
// Pure data + arithmetic: this runs inside a worker too (no DOM, no three.js).
const FH = 3.1, PLINTH = 0.45;   // city-houses.js storey height and plinth

export const LANDMARK_SPECS = [
  { n: 'Biscomaun Towers', x: -306.5, z: 81.8, floors: 18, paint: 0xe9e6de },
  { n: 'SriKrishna Memorial Hall', x: 12.6, z: 687.8, floors: 5, paint: 0xe6dcc4 },
  { n: 'City Centre Mall', x: -254.9, z: -490.8, floors: 8, paint: 0xd9dde0, clearInside: true },
  { n: 'Udyog Bhavan', x: -400.1, z: 875, floors: 7, paint: 0xdccaa2 },
  { n: 'Srikrishna Science Centre', x: -410.6, z: 108.7, floors: 4, paint: 0xd8c39a, r: 12 },
];
// open ground the survey covered with a footprint: the Gandhi statue's plinth
export const LANDMARK_CLEAR = [{ x: -137.1, z: 253.5, r: 14 }];

const centroid = (pts) => { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length]; };
const inside = (pts, x, z) => {
  let c = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
};
const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// Mutates `list` in place (removals splice). Returns the number of records touched.
export function patchLandmarks(list) {
  let n = 0;
  const hits = [];
  for (const L of LANDMARK_SPECS) {
    let best = null, bd = L.r ?? 20;
    for (const b of list) {
      const [cx, cz] = centroid(b.pts), d = Math.hypot(cx - L.x, cz - L.z);
      if ((b.name === L.n && d < 60) || (!b.name && L.r && d < bd)) { if (b.name === L.n) { best = b; break; } best = b; bd = d; }
    }
    if (!best) continue;
    const s = best.spec ||= {};
    Object.assign(s, { floors: L.floors, kind: 'inst', paint: L.paint, parapet: 1, unfinished: false, top: PLINTH + L.floors * FH });
    best.h = s.top; best.landmark = L.n;
    if (best.color) best.color = [(L.paint >> 16) & 255, (L.paint >> 8) & 255, L.paint & 255].map((v) => srgbToLinear(v / 255));
    hits.push([best, L]); n++;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i]; if (b.landmark) continue;
    const [cx, cz] = centroid(b.pts);
    const clear = LANDMARK_CLEAR.some((c) => Math.hypot(cx - c.x, cz - c.z) < c.r)
      || hits.some(([h, L]) => L.clearInside && inside(h.pts, cx, cz));
    if (clear) { list.splice(i, 1); n++; }
  }
  return n;
}

// The far skyline's packed bounds (district-overview.js: int32 [x0, z0, x1, z1, h] in decimetres + a tile key,
// stride 6): raise the landmark boxes to the same height.
export function patchOverview(bounds) {
  for (let i = 0; i + 5 < bounds.length; i += 6) {
    const cx = (bounds[i] + bounds[i + 2]) / 20, cz = (bounds[i + 1] + bounds[i + 3]) / 20;
    for (const L of LANDMARK_SPECS) if (Math.hypot(cx - L.x, cz - L.z) < 8) bounds[i + 4] = Math.round((PLINTH + L.floors * FH) * 10);
    for (const c of LANDMARK_CLEAR) if (Math.hypot(cx - c.x, cz - c.z) < c.r) bounds[i + 4] = 0;
  }
}
