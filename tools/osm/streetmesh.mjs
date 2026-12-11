// Bakes the city streets into one clean surface: node tools/osm/streetmesh.mjs
//
// The game used to draw every OSM way as its own ribbon, so streets overlapped at each junction with
// corner spikes and stacked shades. Here every way is buffered to its class width and all of them are
// unioned, so a junction is simply where the shapes merge. The result is split into disjoint layers
// (three asphalt grades, a dusty edge band, centre-line paint, paved footpaths along the main roads) that
// share exact boundaries, cut into
// 500 m tiles and triangulated. Heights are not baked: the game drapes the mesh on its own terrain.
//
// Reads assets/osm/streets.json and road.json, writes assets/osm/streetmesh.bin.gz. Needs `npm install`
// in tools/ (clipper-lib, earcut).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import ClipperLib from 'clipper-lib';
import earcut from 'earcut';

// node tools/osm/streetmesh.mjs --loc <id>: a playable location's streets (assets/locations/<id>/map.json,
// flyovers and their ramps left out) into assets/locations/<id>/streetmesh.bin.gz
const LOC = process.argv.includes('--loc') ? process.argv[process.argv.indexOf('--loc') + 1] : null;
const OSM = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../assets', LOC ? 'locations/' + LOC : 'osm');
const LOC_MAP = LOC ? JSON.parse(fs.readFileSync(path.join(OSM, 'map.json'), 'utf8')) : null;
const unified = process.argv.includes('--city');
function read(name) {
  if (LOC_MAP) {
    if (name === 'road.json') return {links:[]};
    return {s:LOC_MAP.streets.map((r,k)=>LOC_MAP.streetY[k] ? [r[0],1,r[2]] : r)};
  }
  const dataset=JSON.parse(fs.readFileSync(path.join(OSM,name),'utf8'));
  if(unified && name==='streets.json'){
    Object.assign(dataset.s,JSON.parse(fs.readFileSync(path.join(OSM,'city/street-replacements.json'))));
    dataset.s.push(...JSON.parse(fs.readFileSync(path.join(OSM,'city/extra-streets.json'))));
    const added=path.join(OSM,'city/osm-additions.json');
    if(fs.existsSync(added))dataset.s.push(...JSON.parse(fs.readFileSync(added)).streets);
  }
  return dataset;
}
const outputDir = unified ? path.join(OSM,'city') : OSM;
const S = 100;                                  // clipper works in integer centimetres
const WIDTH = [17, 13, 10, 7, 5, 4];            // metres by street class, as src/realmap/network.js STREET_WIDTHS
const FOOTPATH = [2.2, 2, 1.5, 0, 0, 0];         // paved footpath each side, as network.js FOOTPATH
const LAYER_OF = [0, 0, 1, 1, 2, 2];            // class -> asphalt grade (0 arterial, 1 street, 2 lane)
const BAND = 0.35, PAINT = 0.07, TILE = 500;
const LAYERS = { arterial: 0, street: 1, lane: 2, edge: 3, paint: 4, footpath: 5 };
const { ClipType, PolyType, PolyFillType, JoinType, EndType } = ClipperLib;

const ring = (flat) => { const out = []; let x = 0, z = 0; for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; out.push([x / 10, z / 10]); } return out; };
const streetKey = (flat) => { let x = 0, z = 0; for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; } return [flat.slice(0, 2).join(','), [x, z].join(',')].sort().join('/'); };
const toPath = (pts) => pts.map(([x, z]) => ({ X: Math.round(x * S), Y: Math.round(z * S) }));

function offset(paths, delta, end) {
  const co = new ClipperLib.ClipperOffset(2, 0.12 * S);
  co.AddPaths(paths, JoinType.jtRound, end);
  const out = new ClipperLib.Paths(); co.Execute(out, delta * S);
  return out;
}
function clip(type, subject, clipper) {
  const c = new ClipperLib.Clipper();
  c.AddPaths(subject, PolyType.ptSubject, true);
  if (clipper) c.AddPaths(clipper, PolyType.ptClip, true);
  const out = new ClipperLib.Paths();
  c.Execute(type, out, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
  return out;
}
const union = (a, b) => clip(ClipType.ctUnion, a, b);
const minus = (a, b) => (b.length ? clip(ClipType.ctDifference, a, b) : a);
const within = (a, b) => clip(ClipType.ctIntersection, a, b);
const area = (paths) => Math.abs(ClipperLib.JS.AreaOfPolygons(paths)) / S / S;

// ---------------------------------------------------------------- ways
// Some streets are carried by the junction link graph (road.json) because they climb onto a bridge or the
// Ganga Path. Where such a link runs along the ground it is still a street: those stretches join the union
// here, and the game leaves that part of the link's own ribbon out (groundSpans in src/realmap/links.js).
const links = read('road.json').links;
const linkStreets = new Set(links.map((l) => l.streetKey).filter(Boolean));
const ways = read('streets.json').s.filter(([, br, flat]) => !br && !linkStreets.has(streetKey(flat)))
  .map(([cls, , flat]) => ({ cls, pts: ring(flat) })).filter((w) => w.pts.length > 1);
// a main street's real carriageway (street-widths.py, from its mapped lanes or width), as src/realmap/network.js
// streetWidth; the footpath still reaches the class building line, so it takes up what the carriageway gave back
const widths = unified && fs.existsSync(path.join(OSM, 'city/street-widths.json')) ? JSON.parse(fs.readFileSync(path.join(OSM, 'city/street-widths.json'))).widths : {};
const widthKey = (pts) => { const a = pts[0], b = pts.at(-1); return `${a[0].toFixed(1)},${a[1].toFixed(1)}/${b[0].toFixed(1)},${b[1].toFixed(1)}`; };
for (const w of ways) w.w = (w.cls <= 2 && widths[widthKey(w.pts)]?.[0]) || WIDTH[w.cls];
function groundSpans(joins) {
  const spans = []; let from = -1;
  for (const [i, type] of [...joins].sort((a, b) => a[0] - b[0])) {
    if (type !== 'ground') { from = -1; continue; }
    if (from >= 0) { if (spans.length && spans.at(-1)[1] === from) spans.at(-1)[1] = i; else spans.push([from, i]); }
    from = i;
  }
  return spans;
}
for (const l of links) {
  if (!l.streetKey || l.streetClass == null || l.br) continue;
  for (const [a, b] of groundSpans(l.joins || [])) {
    const pts = []; for (let i = a; i <= b; i++) pts.push([l.p[i * 2], l.p[i * 2 + 1]]);
    if (pts.length > 1) ways.push({ cls: l.streetClass, pts, w: WIDTH[l.streetClass] });
  }
}

// how many ways touch each vertex position: a way end met by exactly one other end is a continuation,
// anything else is a junction (or a dead end) where the centre line stops short
const touch = new Map(), ends = new Map(), spot = ([x, z]) => Math.round(x / 0.3) + ':' + Math.round(z / 0.3);
for (const w of ways) w.pts.forEach((p, i) => {
  const k = spot(p); touch.set(k, (touch.get(k) || 0) + 1);
  if (i === 0 || i === w.pts.length - 1) ends.set(k, (ends.get(k) || 0) + 1);
});
const cutBack = (p) => { const k = spot(p); return touch.get(k) === 2 && ends.get(k) === 2 ? 0 : touch.get(k) === 1 ? 4 : 9; };
function trimmed(pts, a, b) {
  const s = [0]; for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const len = s.at(-1); if (len - a - b < 12) return null;
  const at = (d) => { let i = 1; while (i < s.length - 1 && s[i] < d) i++; const t = (d - s[i - 1]) / (s[i] - s[i - 1] || 1); return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]; };
  const out = [at(a)];
  for (let i = 1; i < pts.length - 1; i++) if (s[i] > a + 0.5 && s[i] < len - b - 0.5) out.push(pts[i]);
  out.push(at(len - b));
  return out;
}

// ---------------------------------------------------------------- layers
console.time('union');
const raw = [[], [], []];
const byWidth = new Map();
for (const w of ways) { const k = LAYER_OF[w.cls] + '|' + w.w; if (!byWidth.has(k)) byWidth.set(k, []); byWidth.get(k).push(toPath(w.pts)); }
for (const [k, paths] of byWidth) { const [layer, width] = k.split('|').map(Number); raw[layer].push(...offset(paths, width / 2, EndType.etOpenRound)); }
const grade = raw.map((paths) => union(paths));
const whole = union([...grade[0], ...grade[1], ...grade[2]]);
// footpaths: the main roads buffered by their footpath, less every carriageway and the at-grade junction links
const walk = [];
for (let cls = 0; cls < WIDTH.length; cls++) {
  if (!FOOTPATH[cls]) continue;
  const paths = ways.filter((w) => w.cls === cls).map((w) => toPath(w.pts));
  if (paths.length) walk.push(...offset(paths, WIDTH[cls] / 2 + FOOTPATH[cls], EndType.etOpenButt));
}
const linkPaths = links.filter((l) => !l.br).map((l) => { const pts = []; for (let i = 0; i < l.p.length; i += 2) pts.push([l.p[i], l.p[i + 1]]); return { pts, hw: Math.max(1, l.lanes || 1) * 1.75 + 1 }; }).filter((l) => l.pts.length > 1);
const linkBand = union(linkPaths.flatMap((l) => offset([toPath(l.pts)], l.hw, EndType.etOpenRound)));
const footpath = minus(minus(union(walk), whole), linkBand);
const inner = offset(whole, -BAND, EndType.etClosedPolygon);
const centre = ways.filter((w) => w.cls <= 2).map((w) => trimmed(w.pts, cutBack(w.pts[0]), cutBack(w.pts.at(-1)))).filter(Boolean).map(toPath);
const paint = within(offset(centre, PAINT, EndType.etOpenButt), offset(grade[0].concat(grade[1]), -1.2, EndType.etClosedPolygon));
const layers = [];
layers[LAYERS.paint] = paint;
layers[LAYERS.edge] = minus(whole, inner);
layers[LAYERS.arterial] = minus(within(grade[0], inner), paint);
layers[LAYERS.street] = minus(minus(within(grade[1], inner), grade[0]), paint);
layers[LAYERS.lane] = minus(within(grade[2], inner), union(grade[0], grade[1]));
layers[LAYERS.footpath] = footpath;
console.timeEnd('union');
const summed = layers.reduce((sum, l) => sum + area(l), 0);
console.log('street surface', (area(whole) / 1e6).toFixed(3), 'km2 in', layers.map((l) => l.length).join('/'), 'rings; layers sum to', (summed / 1e6).toFixed(3), 'km2');
if (Math.abs(summed - area(whole) - area(footpath)) > area(whole) * 1e-3) throw new Error('Layers overlap or leave gaps: their areas do not sum to the union');

// ---------------------------------------------------------------- tiles
console.time('tiles');
const bounds = ClipperLib.JS.BoundsOfPaths(union(whole, footpath), 1);
const tiles = new Map();
const T = TILE * S, STRIP = 4 * T;
for (let layer = 0; layer < layers.length; layer++) {
  // cut into strips first so each tile intersects a small set of edges
  for (let sx = Math.floor(bounds.left / STRIP); sx <= Math.floor(bounds.right / STRIP); sx++) {
    const strip = within(layers[layer], [[{ X: sx * STRIP, Y: bounds.top - 1 }, { X: (sx + 1) * STRIP, Y: bounds.top - 1 }, { X: (sx + 1) * STRIP, Y: bounds.bottom + 1 }, { X: sx * STRIP, Y: bounds.bottom + 1 }]]);
    if (!strip.length) continue;
    const sb = ClipperLib.JS.BoundsOfPaths(strip, 1);
    for (let tx = sx * 4; tx < sx * 4 + 4; tx++) for (let tz = Math.floor(sb.top / T); tz <= Math.floor(sb.bottom / T); tz++) {
      const c = new ClipperLib.Clipper();
      c.AddPaths(strip, PolyType.ptSubject, true);
      c.AddPath([{ X: tx * T, Y: tz * T }, { X: (tx + 1) * T, Y: tz * T }, { X: (tx + 1) * T, Y: (tz + 1) * T }, { X: tx * T, Y: (tz + 1) * T }], PolyType.ptClip, true);
      const tree = new ClipperLib.PolyTree();
      c.Execute(ClipType.ctIntersection, tree, PolyFillType.pftNonZero, PolyFillType.pftNonZero);
      const shapes = ClipperLib.JS.PolyTreeToExPolygons(tree);
      if (!shapes.length) continue;
      const key = tx + ':' + tz;
      let tile = tiles.get(key); if (!tile) tiles.set(key, tile = { tx, tz, verts: [], tris: [] });
      for (const { outer, holes } of shapes) {
        const flat = [], holeAt = [], base = tile.verts.length / 3;
        for (const p of outer) flat.push(p.X, p.Y);
        for (const hole of holes) { holeAt.push(flat.length / 2); for (const p of hole) flat.push(p.X, p.Y); }
        const index = earcut(flat, holeAt);
        // decimetres from the tile corner; the 2 dm skirt keeps rounding inside the unsigned range
        for (let i = 0; i < flat.length; i += 2) tile.verts.push(Math.round((flat[i] - tx * T) / 10) + 2, Math.round((flat[i + 1] - tz * T) / 10) + 2, layer);
        for (const i of index) tile.tris.push(base + i);
      }
    }
  }
}
console.timeEnd('tiles');

// ---------------------------------------------------------------- pack
// header: "STM1", tile size (m, u16), layer count (u16), tile count (u32)
// tile:   tx, tz (i16), vertex count (u32), index count (u32), vertices (u16 x dm, u16 z dm, u8 layer, u8 0), indices (u16 or u32)
let bytes = 12, vertices = 0, triangles = 0;
for (const t of tiles.values()) { const n = t.verts.length / 3; bytes += 12 + n * 6 + t.tris.length * (n > 65535 ? 4 : 2); bytes += bytes % 4 ? 4 - bytes % 4 : 0; vertices += n; triangles += t.tris.length / 3; }
const buffer = Buffer.alloc(bytes); let o = 0;
buffer.write('STM1', o); o += 4; buffer.writeUInt16LE(TILE, o); o += 2; buffer.writeUInt16LE(layers.length, o); o += 2; buffer.writeUInt32LE(tiles.size, o); o += 4;
for (const t of tiles.values()) {
  const n = t.verts.length / 3, wide = n > 65535;
  buffer.writeInt16LE(t.tx, o); buffer.writeInt16LE(t.tz, o + 2); buffer.writeUInt32LE(n, o + 4); buffer.writeUInt32LE(t.tris.length, o + 8); o += 12;
  for (let i = 0; i < n; i++) { buffer.writeUInt16LE(t.verts[i * 3], o); buffer.writeUInt16LE(t.verts[i * 3 + 1], o + 2); buffer.writeUInt8(t.verts[i * 3 + 2], o + 4); o += 6; }
  for (const i of t.tris) { if (wide) { buffer.writeUInt32LE(i, o); o += 4; } else { buffer.writeUInt16LE(i, o); o += 2; } }
  if (o % 4) o += 4 - o % 4;
}
const packed = zlib.gzipSync(buffer, { level: 9 });
if (!unified) fs.writeFileSync(path.join(OSM, 'streetmesh.bin.gz'), packed);
console.log(`${ways.length} ways -> ${tiles.size} tiles, ${vertices} vertices, ${triangles} triangles, ${(bytes / 1e6).toFixed(2)} MB (${(packed.length / 1e6).toFixed(2)} MB gzipped)`);

const { partitionStreets } = await import('./partition-streets.mjs');
const partition = partitionStreets(buffer, path.join(outputDir,'chunks'));
if (unified) {
  const original = new Set(JSON.parse(fs.readFileSync(path.join(OSM,'chunks/index.json'))).tiles.map(t=>t.file));
  for(const t of partition.tiles) if(original.has(t.file)){
    fs.unlinkSync(path.join(outputDir,'chunks',t.file));
    t.file='../'+t.file;
  }
  fs.writeFileSync(path.join(outputDir,'streets-index.json'),JSON.stringify(partition));
}
