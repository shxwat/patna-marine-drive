// Real heights and finishes for Patna's named landmarks, applied to the building records wherever they
// come from (the live city build in cityside.js, or the baked district tiles in the street worker), so the
// survey's estimated heights do not leave an 18-storey tower as a 4-storey brick block.
//
// Sources: Biscomaun Bhawan is Patna's 18-storey tower on the west side of Gandhi Maidan; City Centre
// (Ambuja Neotia, Budh Marg) is a multi-storey glass-fronted mall; the Mahatma Gandhi statue (2013, Ram Sutar)
// stands on an open plinth at the ground's corner, so the footprint detected over it is removed.
// Pure data + arithmetic: this runs inside a worker too (no DOM, no three.js).
const FH = 3.1, PLINTH = 0.45;   // city-houses.js storey height and plinth

// Biscomaun Bhawan and the Shri Krishna Memorial Hall are rebuilt as models (LANDMARK_MODELS below).
export const LANDMARK_SPECS = [
  { n: 'City Centre Mall', x: -254.9, z: -490.8, floors: 5, paint: 0xd9dde0, clearInside: true },   // a 4-storey arcade
  { n: 'Udyog Bhavan', x: -400.1, z: 875, floors: 7, paint: 0xdccaa2 },
  { n: 'Srikrishna Science Centre', x: -410.6, z: 108.7, floors: 4, paint: 0xd8c39a, r: 12 },
];
// The main historic block is the only long footprint at this centre. The annexes keep their own geometry.
function isCourtMain(x, z, span) {
  return Math.hypot(x + 1224, z + 1486) < 22 && span > 180;
}

// open ground the survey covered with a footprint: the Gandhi statue's plinth; the Karuna Stupa's podium at
// Buddha Smriti Park (cityside.js builds the stupa itself)
// The landmarks round Gandhi Maidan that maidan-landmarks.js rebuilds from their footprints and photographs; each
// clears the generic footprint within `clear` m of its centre. verified / approx say what each model rests on.
export const LANDMARK_MODELS = [
  { id: 'sabhyata', n: 'Sabhyata Dwar', x: 214.3, z: 389.1, clear: 10,
    verified: 'OSM footprint 24.6 x 6.9 m (way 875652132), 32 m high, buff and red sandstone, two-tier ogee arches on banded red columns, Megasthenes inscription, chakra roundels, stupa and lion capital on top, faces the Ganga',
    approx: 'arch and cornice proportions, the lion capital' },
  { id: 'biscomaun', n: 'Biscomaun Bhawan', x: -306.5, z: 81.8, clear: 14,
    verified: 'OSM footprint (way 323806664), 18 floors, white slab with punched windows and AC units, green-banded arcade under the roof, glazed revolving-restaurant drum, tricolour crown, antennas',
    approx: 'storey height, drum diameters, the service core position' },
  { id: 'gyan', n: 'Gyan Bhawan', x: 107, z: 323, clear: 8,
    verified: 'OSM footprint (way 590736711), 25 m (Google Open Buildings 2.5D), cream walls with blue curtain glazing, curved white roof canopy, ज्ञान भवन lettering',
    approx: 'placement of the glazing and the canopy span' },
  { id: 'bapu', n: 'Bapu Sabhagar', x: 44, z: 411, clear: 22,
    verified: 'circular OSM footprint about 104 m across, 22 m (Google Open Buildings 2.5D), 5,000-seat hall (Wikipedia)',
    approx: 'facade and roof: no openly licensed exterior photograph found; modelled as a stone drum with a glazed band under a shallow dome' },
  { id: 'skm', n: 'Shri Krishna Memorial Hall', x: 16.1, z: 686.4, clear: 40,
    verified: 'circular OSM footprint about 64 m across (way 315604518), a broad low white dome ringed by small vaulted entrance hoods on slender posts (Commons photograph)',
    approx: 'hood count, span and height; dome height' },
  { id: 'kargil', n: 'Kargil Chowk', x: -153.6, z: 829.8, clear: 19,
    verified: 'OSM roundabout (way 133727151), white chhatri of four slender columns with cusped arches under a dome, red panels, black-and-white bollards',
    approx: 'chhatri height and column spacing' },
  { id: 'gandhi', n: 'Mahatma Gandhi statue', x: -137.1, z: 253.5, clear: 14,
    verified: '22 m in all: 12.2 m bronze on a 7.3 m pedestal over steps (Wikipedia); standing in a shawl with two children, on a wave over a scroll lettered मेरा जीवन ही मेरा सन्देश है; chamfered pink sandstone pedestal in ashlar courses with a framed bronze relief (अंग्रेजों भारत छोड़ो : अगस्त क्रांति 1942), बापू label, white marble plaque, flood lights at the top corners (Commons photograph)',
    approx: 'the figures are the game\'s own people posed under a modelled shawl, not the sculpture; the relief is a drawn frieze; side and rear panel subjects' },
];
export const LANDMARK_CLEAR = [{ x: -1482, z: -401, r: 40 }, ...LANDMARK_MODELS.map((L) => ({ x: L.x, z: L.z, r: L.clear }))];
// Golghar Park, the walled garden round Golghar (OSM way 207748176, ODbL), city frame metres. Nothing but the
// dome stands in it: the survey's detections inside are tree crowns and the fountain (cityside.js builds both).
export const GOLGHAR_PARK = [[84.6, -161.9], [57.9, -8.7], [-16.5, -19.8], [-14.2, -41.2], [-89.4, -51.6], [-82.0, -114.3], [-63.4, -185.8], [13.8, -172.5]];
export function inGolgharPark(x, z) {
  let c = false;
  for (let i = 0, j = GOLGHAR_PARK.length - 1; i < GOLGHAR_PARK.length; j = i++) {
    const [xi, zi] = GOLGHAR_PARK[i], [xj, zj] = GOLGHAR_PARK[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c;
  }
  return c;
}
// Campuses whose every footprint takes one finish. Bihar Museum (Maki and Associates, 2017): low pavilions in
// rust-brown corten south of Bailey Road (x < xMax keeps the north side out). Patna High Court (1916): white
// neo-classical ranges; cityside.js adds the dome over the main hall.
export const LANDMARK_ZONES = [
  { n: 'Bihar Museum', x: -1335, z: -1870, r: 135, xMax: -1215, paint: 0x8a4a2a, maxFloors: 4, kind: 'gallery' },
  { n: 'Patna High Court', x: -1240, z: -1440, r: 130, minArea: 1800, paint: 0xf1eee6, floors: 4, replace: true },
];
const areaOf = (pts) => { let a = 0; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1]; return Math.abs(a) / 2; };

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

// Use the same surveyed park boundary for the wall, detailed footprints and skyline.
export function maidanOutline(land) {
  const C0 = { x: -300, z: 508 }, cell = land.cell;
  const cls = land.classAt(C0.x, C0.z); if (cls !== 4 && cls !== 5) return [];
  const seen = new Set(), stack = [[0, 0]], rows = new Map();
  while (stack.length && seen.size < 12000) {
    const [i, j] = stack.pop(), k = i * 4096 + j; if (seen.has(k)) continue;
    const c = land.classAt(C0.x + i * cell, C0.z + j * cell); if (c !== 4 && c !== 5) continue;
    seen.add(k);
    const r = rows.get(i) || [1e9, -1e9]; r[0] = Math.min(r[0], j); r[1] = Math.max(r[1], j); rows.set(i, r);
    if (Math.abs(i) < 60 && Math.abs(j) < 60) stack.push([i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]);
  }
  const is = [...rows.keys()].sort((a, b) => a - b); if (is.length < 8) return [];
  // outline: west edge going north, east edge coming back (smoothed)
  const left = [], right = [];
  for (const i of is) { const [a, b] = rows.get(i); left.push([C0.x + i * cell, C0.z + (a - 0.5) * cell]); right.push([C0.x + i * cell, C0.z + (b + 0.5) * cell]); }
  const smooth = (l) => l.map((p, k) => { let s = 0, n = 0; for (let d = -3; d <= 3; d++) { const q = l[k + d]; if (q) { s += q[1]; n++; } } return [p[0], s / n]; });
  return [...smooth(left), ...smooth(right).reverse()];
}

function maidanContains(ring, x, z) {
  return x > -590 && x < -65 && z > 220 && z < 820 && inside(ring, x, z);
}
// The open middle of Gandhi Maidan: the real ground is bare grass for rallies and the Republic Day parade, its trees
// stand only in a band along the boundary wall. True more than `edge` metres inside the outline.
export function maidanOpen(ring, x, z, edge = 18) {
  if (!ring.length || !maidanContains(ring, x, z)) return false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, az] = ring[j], [bx, bz] = ring[i], dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    if (Math.hypot(x - ax - dx * t, z - az - dz * t) < edge) return false;
  }
  return true;
}

// Mutates `list` in place (removals splice). Returns the number of records touched.
export function patchLandmarks(list, maidan, courtModel = false) {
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
  const named = new Set(hits.map(([b]) => b));
  for (const Z of LANDMARK_ZONES) for (const b of list) {
    if (named.has(b)) continue;
    const [cx, cz] = centroid(b.pts);
    if (Math.hypot(cx - Z.x, cz - Z.z) > Z.r || (Z.xMax !== undefined && cx > Z.xMax) || (Z.minArea && areaOf(b.pts) < Z.minArea)) continue;
    const s = b.spec ||= {}, floors = Z.floors ?? Math.max(1, Math.min(Z.maxFloors, s.floors || Math.round((b.h - PLINTH) / FH)));
    Object.assign(s, { floors, kind: Z.kind || 'inst', paint: Z.paint, parapet: 1, unfinished: false, top: PLINTH + floors * FH });
    b.h = s.top; b.landmark = Z.n;
    if (courtModel && Z.n === 'Patna High Court') {
      const xs = b.pts.map(p => p[0]);
      if (isCourtMain(cx, cz, Math.max(...xs) - Math.min(...xs))) b.visualReplacement = b.noDetail = true;
    }
    if (b.color) b.color = [(Z.paint >> 16) & 255, (Z.paint >> 8) & 255, Z.paint & 255].map((v) => srgbToLinear(v / 255));
    n++;
  }
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i]; if (b.landmark) continue;
    const [cx, cz] = centroid(b.pts);
    const clear = maidanContains(maidan, cx, cz) || LANDMARK_CLEAR.some((c) => Math.hypot(cx - c.x, cz - c.z) < c.r) || inGolgharPark(cx, cz)
      || hits.some(([h, L]) => L.clearInside && inside(h.pts, cx, cz));
    if (clear) { list.splice(i, 1); n++; }
  }
  return n;
}

// The far skyline's packed bounds (district-overview.js: int32 [x0, z0, x1, z1, h] in decimetres + a tile key,
// stride 6): raise the landmark boxes to the same height.
export function patchOverview(bounds, maidan, courtModel = false) {
  for (let i = 0; i + 5 < bounds.length; i += 6) {
    const cx = (bounds[i] + bounds[i + 2]) / 20, cz = (bounds[i + 1] + bounds[i + 3]) / 20;
    for (const L of LANDMARK_SPECS) if (Math.hypot(cx - L.x, cz - L.z) < 8) bounds[i + 4] = Math.round((PLINTH + L.floors * FH) * 10);
    if (courtModel && isCourtMain(cx, cz, (bounds[i + 2] - bounds[i]) / 10)) bounds[i + 4] = -1;
    if (maidanContains(maidan, cx, cz) || LANDMARK_CLEAR.some(c => Math.hypot(cx - c.x, cz - c.z) < c.r) || inGolgharPark(cx, cz)) bounds[i + 4] = 0;
  }
}

// Microsoft's machine-detected footprints (tagged 2 / 3) that lie wholly on mapped park or pitch land are
// tents, stages and shade structures, not houses: Gandhi Maidan had two flats standing on its lawn.
// Mapped OSM buildings in parks (museums, temples, pavilions) are kept.
export function dropParkDetections(list, land) {
  if (!land) return 0;
  const open = (x, z) => { const c = land.classAt(x, z); return c === 4 || c === 5; };
  let n = 0;
  for (let i = list.length - 1; i >= 0; i--) {
    const b = list[i];
    // tagged 2 also marks OSM footprints whose height was estimated: only a machine source counts here
    if (!(b.tagged >= 2) || b.name || /OpenStreetMap/i.test(b.src || '') || !b.pts?.length) continue;
    let cx = 0, cz = 0;
    for (const [x, z] of b.pts) { cx += x / b.pts.length; cz += z / b.pts.length; }
    if (open(cx, cz) && b.pts.every(([x, z]) => open(x, z))) { list.splice(i, 1); n++; }
  }
  return n;
}
