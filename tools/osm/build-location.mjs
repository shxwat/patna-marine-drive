// Bake one playable location (tools/osm/cache/<id>/, from fetch-location.mjs and fetch-msb.mjs <id>) into
// assets/locations/<id>/map.json, in that location's own frame (x = metres north of its centre, z = metres
// east, y up; src/locations/<id>/geo.js):
//   streets    [class, bridge, [x0,z0, dx,dz...] dm, name?]  (same record as assets/osm/streets.json)
//   streetY    per street, the carriageway height of each vertex above the ground in cm (flyovers and
//              their ramps; 0 at grade). Bridges are layer x 7 m; the ramps fall 1:22 along the straightest
//              continuation away from each bridge end.
//   oneway     per street, 1 when the way is one-way in its drawn direction
//   buildings  [type, height dm, source, flat dm, name?, osm building tag?] (as assets/osm/buildings.json)
//   rail       { lines: [[flat dm, kind]] (kind 0 main / 1 siding or yard), platforms: [[flat dm, ref]] }
//   poi        [{ n, k, v, x, z }]
//   land       [[kind, flat dm]]  kind: park | parking | grass | railway
// Data (c) OpenStreetMap contributors, ODbL 1.0; Microsoft Global ML Building Footprints, ODbL 1.0.
import fs from 'fs';
import path from 'path';
import { LOCATIONS } from './locations.mjs';

const id = process.argv[2];
const LOC = LOCATIONS[id];
if (!LOC) { console.error('usage: build-location.mjs <' + Object.keys(LOCATIONS).join('|') + '>'); process.exit(1); }
const HERE = path.dirname(new URL(import.meta.url).pathname);
const CACHE = process.env.PATNA_OSM_CACHE || path.join(HERE, 'cache', id);
const OUT = LOC.out === LOC.cache ? CACHE : path.resolve(HERE, '../../assets/locations', id);
fs.mkdirSync(OUT, { recursive: true });
const load = (n) => { const f = path.join(CACHE, n + '.json'); return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')).elements : []; };

const RE = 6371008.8, D2R = Math.PI / 180, KX = RE * D2R, KZ = RE * D2R * Math.cos(LOC.lat0 * D2R);
const proj = (lat, lon) => [(lat - LOC.lat0) * KX, (lon - LOC.lon0) * KZ];
const dm = (v) => Math.round(v * 10);
const hash = (n) => { let h = (n * 2654435761) >>> 0; h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13; return (h >>> 0) / 4294967296; };
const [S, W, N, E] = LOC.gameBbox || LOC.bbox, [X0, Z0] = proj(S, W), [X1, Z1] = proj(N, E);
const inBox = (x, z, pad = 0) => x > X0 - pad && x < X1 + pad && z > Z0 - pad && z < Z1 + pad;
const flatOf = (pts) => { const f = []; let px = 0, pz = 0; for (const [x, z] of pts) { const qx = dm(x), qz = dm(z); f.push(qx - px, qz - pz); px = qx; pz = qz; } return f; };
const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
function simplify(pts, tol) {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const st = [[0, pts.length - 1]];
  while (st.length) {
    const [a, b] = st.pop(); const [ax, az] = pts[a], [bx, bz] = pts[b]; const L = Math.hypot(bx - ax, bz - az) || 1;
    let k = -1, d = tol;
    for (let i = a + 1; i < b; i++) { const e = Math.abs((pts[i][0] - ax) * (bz - az) - (pts[i][1] - az) * (bx - ax)) / L; if (e > d) { d = e; k = i; } }
    if (k > 0) { keep[k] = 1; st.push([a, k], [k, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
// a closed ring: split at the vertex farthest from the first, simplify both halves
function simplifyRing(r, tol) {
  if (r.length < 5) return r;
  let k = 0, bd = -1; for (let i = 1; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > bd) { bd = d; k = i; } }
  const a = simplify(r.slice(0, k + 1), tol), b = simplify(r.slice(k).concat([r[0]]), tol);
  return a.concat(b.slice(1, -1));
}
const ringOf = (g) => { let r = g.filter(Boolean).map((p) => proj(p.lat, p.lon)); if (r.length > 3 && Math.hypot(r[0][0] - r.at(-1)[0], r[0][1] - r.at(-1)[1]) < 0.05) r = r.slice(0, -1); return r; };
const outerRings = (e) => {
  if (e.type === 'way') return e.geometry ? [ringOf(e.geometry)] : [];
  // relation: join outer member ways end to end
  const segs = (e.members || []).filter((m) => m.role === 'outer' && m.geometry).map((m) => m.geometry.filter(Boolean).map((p) => proj(p.lat, p.lon)));
  const out = [];
  while (segs.length) {
    let cur = segs.shift();
    for (let guard = 0; guard < 200 && segs.length; guard++) {
      const end = cur.at(-1), k = segs.findIndex((s) => Math.hypot(s[0][0] - end[0], s[0][1] - end[1]) < 0.1 || Math.hypot(s.at(-1)[0] - end[0], s.at(-1)[1] - end[1]) < 0.1);
      if (k < 0) break;
      let s = segs.splice(k, 1)[0]; if (Math.hypot(s[0][0] - end[0], s[0][1] - end[1]) >= 0.1) s = s.reverse();
      cur = cur.concat(s.slice(1));
    }
    if (cur.length > 3 && Math.hypot(cur[0][0] - cur.at(-1)[0], cur[0][1] - cur.at(-1)[1]) < 0.1) cur = cur.slice(0, -1);
    out.push(cur);
  }
  return out;
};

// ---------------------------------------------------------------- streets + flyover heights
const SCLASS = { motorway: 0, trunk: 0, primary: 0, secondary: 1, tertiary: 2, unclassified: 3, residential: 3, living_street: 3, service: 4, pedestrian: 5 };
const ways = [];
for (const e of load('streets')) {
  const t = e.tags || {};
  const cls = SCLASS[(t.highway || '').replace('_link', '')];
  if (cls === undefined || t.area === 'yes' || !e.geometry) continue;
  if (t.service === 'parking_aisle' || t.service === 'drive-through') continue;
  const pts = e.geometry.map((p) => proj(p.lat, p.lon));
  if (!pts.some(([x, z]) => inBox(x, z, 60))) continue;
  const keys = e.nodes;
  if (!keys || keys.length !== pts.length) throw Error('Missing OSM nodes for way '+e.id);
  const layer = parseInt(t.layer || '0', 10) || 0;
  ways.push({ id: e.id, cls, br: t.bridge && t.bridge !== 'no' ? 1 : 0, layer, name: t.name, oneway: t.oneway === 'yes' || t.junction === 'roundabout' ? 1 : 0, pts, keys });
}
// node graph: every vertex key -> [way, index] uses
const uses = new Map();
for (const w of ways) w.keys.forEach((k, i) => { if (!uses.has(k)) uses.set(k, []); uses.get(k).push([w, i]); });
const H_LAYER = 7, SLOPE = 1 / 22;
for (const w of ways) w.y = w.pts.map(() => (w.br ? Math.max(1, w.layer) * H_LAYER : 0));
// Propagate the bridge level down every connected approach. A branch at
// an elevated junction must start at the same height as the through road.
const heights = new Map(), queue = [];
for (const w of ways) if (w.br) for (const node of w.keys) {
  const height = Math.max(1,w.layer)*H_LAYER;
  if (height > (heights.get(node)||0)) { heights.set(node,height); queue.push(node); }
}
for(let i=0;i<queue.length;i++){
  const node=queue[i], height=heights.get(node);
  for(const [w,k] of uses.get(node)) for(const j of [k-1,k+1]){
    if(j<0 || j>=w.pts.length)continue;
    const length=Math.hypot(w.pts[j][0]-w.pts[k][0],w.pts[j][1]-w.pts[k][1]);
    const next=height-length*SLOPE, other=w.keys[j];
    if(next>(heights.get(other)||0)+.001){heights.set(other,next);queue.push(other)}
  }
}
for(const w of ways) w.y=w.keys.map(node=>heights.get(node)||0);
const streetIds=ways.map(w=>w.id);
const streets = [], streetY = [], oneway = [];
for (const w of ways) {
  // simplify while keeping the height profile: only drop vertices where the way stays at grade
  const keep = w.y.some((v) => v > 0) ? w.pts.map((_, i) => i) : null;
  let pts = w.pts, ys = w.y;
  if (!keep) { pts = simplify(w.pts, 0.6); ys = pts.map(() => 0); }
  const rec = [w.cls, w.br, flatOf(pts)];
  if (w.name) rec.push(w.name);
  streets.push(rec); streetY.push(ys.some((v) => v > 0) ? ys.map((v) => Math.round(v * 100)) : 0); oneway.push(w.oneway);
}

// ---------------------------------------------------------------- buildings
const TYPE = (b) => {
  if (/^(house|residential|detached|semidetached_house|terrace|bungalow|dormitory)$/.test(b)) return 1;
  if (/^(apartments|flats|hotel)$/.test(b)) return 2;
  if (/^(commercial|retail|office|shop|supermarket|mall|kiosk_mall)$/.test(b)) return 3;
  if (/^(industrial|warehouse|shed|factory|garage|garages|hangar|service|storage_tank|parking|transformer_tower)$/.test(b)) return 4;
  if (/^(temple|mosque|church|chapel|religious|shrine|gurudwara|cathedral|monastery)$/.test(b)) return 5;
  if (/^(school|college|university|hospital|government|public|civic|train_station|stadium|kindergarten|library|museum)$/.test(b)) return 6;
  if (/^(hut|roof|kiosk|cabin|construction|ruins|toilets|bunker)$/.test(b)) return 7;
  return 0;
};
const storeys = (a, h) => (a < 45 ? 1 + Math.floor(h * 2) : 2 + Math.floor(h * 3.2));
const bout = [], osmRings = [];
for (const e of load('buildings')) {
  const t = e.tags || {};
  if (t['building:part'] && !t.building) continue;
  for (let ring of outerRings(e)) {
    if (ring.length < 3) continue;
    ring = simplifyRing(ring, 0.25);
    if (ring.length < 3) continue;
    let a = area(ring); if (Math.abs(a) < 10) continue;
    if (a < 0) { ring.reverse(); a = -a; }
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    if (!inBox(cx, cz, 40)) continue;
    const type = TYPE(t.building || 'yes');
    let h = parseFloat(t.height || t['building:height']); const lv = parseFloat(t['building:levels']);
    let tagged = 1;
    if (!(h > 0)) h = lv > 0 ? lv * 3.2 + 0.9 : NaN;
    if (!(h > 0)) { tagged = 0; h = type === 4 ? 4.5 + hash(e.id) * 3 : type === 7 ? 3 + hash(e.id) : type === 5 ? 8 + hash(e.id) * 6 : storeys(a, hash(e.id)) * 3.2 + 0.9; }
    const rec = [type, Math.round(h * 10), tagged, flatOf(ring), t.name || t['name:en'] || '', t.building || ''];
    bout.push(rec); osmRings.push(ring);
  }
}
const nOSM = bout.length;
{ // Microsoft footprints where OSM has none
  const f = path.join(CACHE, 'msbuildings.json');
  if (fs.existsSync(f)) {
    const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
    const cen = (r) => [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
    const osmC = osmRings.map(cen);
    for (const b of JSON.parse(fs.readFileSync(f, 'utf8')).buildings) {
      let ring = b.c.map(([lat, lon]) => proj(lat, lon));
      if (ring.length > 3 && Math.hypot(ring[0][0] - ring.at(-1)[0], ring[0][1] - ring.at(-1)[1]) < 0.05) ring = ring.slice(0, -1);
      ring = simplifyRing(ring, 0.3);
      if (ring.length < 3) continue;
      let a = area(ring); if (Math.abs(a) < 12) continue;
      if (a < 0) { ring.reverse(); a = -a; }
      const [cx, cz] = cen(ring);
      if (!inBox(cx, cz, 40)) continue;
      if (osmRings.some((o, k) => Math.abs(osmC[k][0] - cx) < 150 && Math.abs(osmC[k][1] - cz) < 150 && (inside(o, cx, cz) || inside(ring, osmC[k][0], osmC[k][1])))) continue;
      const h = b.h > 0 ? b.h : storeys(a, hash(Math.abs(Math.round(cx * 7 + cz * 13)))) * 3.2 + 0.9;
      bout.push([0, Math.round(h * 10), b.h > 0 ? 3 : 2, flatOf(ring)]);
    }
  }
}

// ---------------------------------------------------------------- rail
const lines = [], platforms = [], stationNodes = [];
for (const e of load('rail')) {
  const t = e.tags || {};
  if (e.type === 'node') { if (t.railway === 'station' || t.public_transport === 'station') stationNodes.push({ n: t.name, ...Object.fromEntries([['x', proj(e.lat, e.lon)[0]], ['z', proj(e.lat, e.lon)[1]]]) }); continue; }
  if (!e.geometry) continue;
  const pts = e.geometry.filter(Boolean).map((p) => proj(p.lat, p.lon));
  if (t.railway === 'rail') lines.push([flatOf(pts), t.service ? 1 : 0]);
  else if (t.railway === 'platform' || t.public_transport === 'platform') {
    let r = pts; if (r.length > 3 && Math.hypot(r[0][0] - r.at(-1)[0], r[0][1] - r.at(-1)[1]) < 0.05) r = r.slice(0, -1);
    platforms.push([flatOf(r), t.ref || '', r.length > 2 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.05 ? 1 : 0]);
  }
}

// ---------------------------------------------------------------- POIs + land
const poi = [], seen = new Set();
const KEYS = ['shop', 'amenity', 'tourism', 'leisure', 'historic', 'office', 'healthcare', 'craft', 'building', 'railway', 'public_transport', 'place'];
for (const e of load('poi')) {
  const t = e.tags || {}, c = e.type === 'node' ? e : e.center;
  if (!c || !t.name || t.highway) continue;
  const [x, z] = proj(c.lat, c.lon);
  if (!inBox(x, z, 20)) continue;
  const k = KEYS.find((q) => t[q]) || 'other', key = t.name + Math.round(x / 20) + ',' + Math.round(z / 20);
  if (seen.has(key)) continue; seen.add(key);
  const p = { n: t.name, k, v: t[k] || '', x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10 };
  if (t['name:hi']) p.hi = t['name:hi'];
  poi.push(p);
}
const land = [];
for (const e of load('land')) {
  const t = e.tags || {};
  const kind = /^(park|garden|playground)$/.test(t.leisure) ? 'park' : t.amenity === 'parking' || t.amenity === 'taxi' ? 'parking'
    : /^(grass|recreation_ground|village_green|meadow)$/.test(t.landuse) ? 'grass' : t.landuse === 'railway' ? 'railway' : null;
  if (!kind) continue;
  for (const r of outerRings(e)) if (r.length > 2 && r.some(([x, z]) => inBox(x, z))) land.push([kind, flatOf(r)]);
}

const meta = { src: 'OpenStreetMap contributors, ODbL 1.0; Microsoft Global ML Building Footprints, ODbL 1.0', lat0: LOC.lat0, lon0: LOC.lon0, bbox: LOC.gameBbox || LOC.bbox, frame: [X0, Z0, X1, Z1].map((v) => Math.round(v)), axes: 'x = metres north, z = metres east, y = up', built: new Date().toISOString().slice(0, 10) };
if(process.argv.includes('--profiles')) {
  const file=path.join(OUT,'map.json');
  const existing=JSON.parse(fs.readFileSync(file));
  if(existing.streets.length!==streets.length)throw Error('Station street inventory changed');
  fs.writeFileSync(file,JSON.stringify({...existing, streetIds, streets, streetY, oneway}));
  process.exit(0);
}
const out = { meta, streetIds, streets, streetY, oneway, buildings: bout, rail: { lines, platforms, stations: stationNodes }, poi, land };
const s = JSON.stringify(out);
fs.writeFileSync(path.join(OUT, 'map.json'), s);
console.log(`map.json ${(s.length / 1024).toFixed(0)} KB: ${streets.length} streets (${streetY.filter(Boolean).length} elevated), ${bout.length} buildings (${nOSM} OSM), ${lines.length} rail lines, ${platforms.length} platforms, ${poi.length} pois, ${land.length} land`);
