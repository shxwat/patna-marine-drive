// Full-screen pause map (M, or click the minimap). Drawn from the baked OpenStreetMap corridor in
// assets/osm/ (frame: x = metres north toward the Ganga, z = metres east).
// Static layers are painted once into an overview canvas plus lazily rendered detail tiles; labels,
// the player, police and the waypoint are drawn live on top.
// The default world is a compressed ~3 km corridor, so positions are mapped onto the real road:
// z goes piecewise-linearly between zone anchors along the real centreline, x is the offset
// across the road (+ = river side). With ?map=real the world is already real and the map is 1:1.
import * as THREE from 'three';
import { isIOS } from '../core/settings.js';
import * as C from '../core/config.js';
import { viewportPoint, viewportSize } from '../core/game-viewport.js';
import { streetKey, loadOSM } from '../realmap/data.js';

// compressed z -> a real point on the JP Ganga Path (projected onto the OSM centreline at load)
const ANCHORS = [
  [-C.ZEND, 3608, -4457],   // Digha Golambar, where JP Setu leaves the road
  [-1080, 2763, -3456],     // Kurji (Holy Family Hospital, Kurji mosque)
  [-820, 1433, -1997],      // LCT Ghat (not tagged in OSM: approximate)
  [-600, 395, 292],         // Collectorate Ghat (held just west of Gandhi Maidan to keep the order)
  [-200, 372, 592],         // Gandhi Maidan
  [90, 301, 2026],          // PMCH
  [380, 247, 3288],         // Gandhi Ghat · NIT
  [C.SETU_Z, -728, 6292],   // Mahatma Gandhi Setu passes overhead
];
// bridge chains (OSM geometry) used when the player is on a bridge in the compressed world
const JP_SETU = [3506, -4512, 3620, -4422, 7345, -1744, 7384, -1732, 7437, -1726, 7558, -1743, 7632, -1749, 7674, -1743, 7710, -1730, 7757, -1702, 7883, -1591, 7955, -1536];
const ATAL = [3327, -4604, 2269, -4652, 1578, -4239, 1125, -3940, 624, -3625, 190, -3368, -356, -3021, -870, -2679, -1357, -2372, -1893, -2024, -2218, -1432];
const G_SETU = [-1623, 5821, -1205, 6040, -873, 6219, -700, 6305, 857, 7049, 3061, 8105, 4286, 8688];

const ZONE_LABELS = [
  ['DIGHA', 2905, -5060], ['KURJI', 2380, -3720], ['LCT GHAT', 1180, -2120], ['GOLGHAR', -20, -110],
  ['GANDHI MAIDAN', -300, 508], ['COLLECTORATE', 250, 860], ['PMCH', 40, 2030], ['GANDHI GHAT · NIT', -30, 3260], ['GAI GHAT', -1467, 5780],
];

const PAL = {
  land: '#161b22', water: '#163a58', waterDeep: '#12304a', sand: '#3a3528', wild: '#19231d', park: '#1b2f22', pitch: '#20372a',
  farm: '#1e2419', campus: '#1c1f28', cemetery: '#1c271f', bld: '#272d38', bldEdge: '#343c49',
  casing: '#0b0e13', streets: ['#a3a9b2', '#838b97', '#69717e', '#4a525e', '#383f4a', '#353c47'],
  jp: '#ffb04a', jpCase: '#2c1b05', link: '#c98a3c', bridge: '#e8ebef', rail: '#a7afb9', metro: '#e0524f',
  wp: '#c77dff', police: ['#2e8cff', '#ef4f4d'],
};
const LAND_RGB = [PAL.land, PAL.water, PAL.sand, PAL.wild, PAL.park, PAL.pitch, PAL.farm, PAL.campus, PAL.cemetery]
  .map((h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)));
const LEVELS = [{ mpp: 6 }, { mpp: 1.6 }, { mpp: 0.45 }];   // 0 = whole-map overview, 1-2 = 512 px tiles
const TILE = 512, MAX_TILES = 72;
const SW = [17, 13, 10, 7, 5, 4];                                // street widths in metres by class
const SMIN = [[1.6, 1.2, 1, .55, 0, 0], [3, 2.4, 2, 1.3, .8, .6], [4.5, 3.6, 3, 2.2, 1.5, 1.1]];

function decodeDm(flat) {   // decimetre deltas -> Float32Array [x, z, x, z ...] in metres
  const out = new Float32Array(flat.length); let x = 0, z = 0;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; out[i] = x / 10; out[i + 1] = z / 10; }
  return out;
}
function bbox(p) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); z0 = Math.min(z0, p[i + 1]); z1 = Math.max(z1, p[i + 1]); } return [x0, z0, x1, z1]; }
class Grid {
  constructor(cell = 400) { this.cell = cell; this.m = new Map(); this.stamp = 0; }
  add(item, b) {
    const c = this.cell; item._s = 0;
    for (let i = Math.floor(b[0] / c); i <= Math.floor(b[2] / c); i++) for (let j = Math.floor(b[1] / c); j <= Math.floor(b[3] / c); j++) {
      const k = i * 4096 + j; let a = this.m.get(k); if (!a) this.m.set(k, a = []); a.push(item);
    }
  }
  query(x0, z0, x1, z1, out = []) {
    const c = this.cell, s = ++this.stamp;
    for (let i = Math.floor(x0 / c); i <= Math.floor(x1 / c); i++) for (let j = Math.floor(z0 / c); j <= Math.floor(z1 / c); j++) {
      const a = this.m.get(i * 4096 + j); if (!a) continue;
      for (const it of a) if (it._s !== s) { it._s = s; out.push(it); }
    }
    return out;
  }
}
// polyline helpers on flat [x, z, ...] arrays
function chainLen(p) { const L = [0]; for (let i = 2; i < p.length; i += 2) L.push(L.at(-1) + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1])); return L; }
function alongChain(p, L, d) {
  d = Math.max(0, Math.min(L.at(-1), d));
  let i = 1; while (i < L.length - 1 && L[i] < d) i++;
  const t = (d - L[i - 1]) / ((L[i] - L[i - 1]) || 1);
  const ax = p[i * 2 - 2], az = p[i * 2 - 1], bx = p[i * 2], bz = p[i * 2 + 1];
  return { x: ax + (bx - ax) * t, z: az + (bz - az) * t, yaw: Math.atan2(bx - ax, bz - az) };
}
const fmtDist = (d) => d < 1000 ? `${Math.max(10, Math.round(d / 10) * 10)} m` : `${(d / 1000).toFixed(d < 10000 ? 1 : 0)} km`;

const CSS = `
#mapWrap{pointer-events:auto;cursor:pointer}
#fmap{position:fixed;inset:0;z-index:24;background:#0d1117;color:#fff;font-family:var(--body);user-select:none;-webkit-user-select:none;touch-action:none}
#fmap canvas{position:absolute;inset:0;width:100%;height:100%;cursor:crosshair}
#fmap canvas.drag{cursor:grabbing}
#fmap .fm-panel{position:absolute;background:rgba(9,12,17,.86);border:1px solid #252d39;backdrop-filter:blur(6px)}
#fmap .fm-head{left:26px;top:22px;padding:12px 18px 13px;border-left:3px solid var(--acc)}
#fmap .fm-kick{font:700 10.5px var(--body);letter-spacing:.34em;color:var(--acc);text-transform:uppercase}
#fmap .fm-title{font:900 italic 26px/1.05 var(--disp);margin-top:5px;letter-spacing:-.01em}
#fmap .fm-title span{color:#8f9aa8;font-size:15px;letter-spacing:.02em}
#fmap .fm-sub{font:600 12px var(--body);color:#cfd6df;margin-top:6px;letter-spacing:.04em}
#fmap .fm-sub b{color:#fff}
#fmap .fm-note{font:500 11px var(--body);color:#8f9aa8;margin-top:5px;max-width:330px;line-height:1.4}
#fmap button{font:700 11px var(--body);letter-spacing:.14em;text-transform:uppercase;color:#e6ebf1;background:rgba(9,12,17,.88);border:1px solid #2c3544;padding:9px 13px;cursor:pointer;border-radius:2px}
#fmap button:hover{border-color:var(--acc);color:#fff}
#fmap button b{display:inline-block;margin-left:8px;padding:1px 6px;border:1px solid #4a5564;border-radius:3px;font-size:10px;letter-spacing:0}
#fmap .fm-close{position:absolute;right:26px;top:22px}
#fmap .fm-compass{right:26px;top:72px;width:54px;height:54px;border-radius:50%;display:grid;place-items:center}
#fmap .fm-tools{position:absolute;left:26px;bottom:24px;display:flex;gap:6px}
#fmap .fm-tools .z{width:36px;padding:9px 0;font-size:15px;letter-spacing:0}
#fmap .fm-legend{right:26px;bottom:44px;padding:12px 14px 10px;font:600 11px var(--body);color:#cfd6df;display:grid;grid-template-columns:auto auto;gap:6px 18px}
#fmap .fm-legend div{display:flex;align-items:center;gap:9px;white-space:nowrap}
#fmap .fm-legend h4{grid-column:1/-1;margin:0 0 2px;font:700 10px var(--body);letter-spacing:.3em;color:#8f9aa8;text-transform:uppercase}
#fmap .sw{width:24px;height:9px;flex:none;border-radius:1px}
#fmap .sw.line{height:5px;box-shadow:0 0 0 1.5px #0b0e13}
#fmap .sw.dot{width:11px;height:11px;border-radius:50%;margin:0 6px 0 7px}
#fmap .fm-credit{position:absolute;right:26px;bottom:18px;font:500 10px var(--body);color:#7f8a98;letter-spacing:.03em}
#fmap .fm-credit a{color:#9fb0c2;text-decoration:none}
#fmap .fm-keys{position:absolute;left:50%;top:22px;padding:8px 14px;background:rgba(9,12,17,.78);border:1px solid #252d39;transform:translateX(-50%);font:600 11px var(--body);letter-spacing:.12em;color:#9aa6b4;text-transform:uppercase;white-space:nowrap;text-shadow:0 1px 0 #000}
#fmap .fm-keys b{color:#fff}
#fmap .fm-touch{display:none}
#fmap .fm-load{position:absolute;inset:0;display:grid;place-items:center;font:700 13px var(--body);letter-spacing:.3em;color:#8f9aa8}
#wpDist{position:absolute;left:226px;bottom:30px;padding:7px 12px 8px;background:rgba(9,12,17,.82);border-left:3px solid ${PAL.wp};font:800 15px var(--body);letter-spacing:.06em;text-shadow:0 1px 0 #000}
#wpDist small{display:block;font:700 9.5px var(--body);letter-spacing:.3em;color:${PAL.wp};margin-bottom:2px}
@media (max-width:740px), (max-height:520px){
  #fmap{--ml:calc(10px + var(--safe-left));--mr:calc(10px + var(--safe-right));--mt:calc(10px + var(--safe-top));--mb:calc(10px + var(--safe-bottom))}
  #fmap .fm-head{left:var(--ml);right:calc(82px + var(--mr));top:var(--mt);padding:7px 10px}
  #fmap .fm-kick{font-size:9px}
  #fmap .fm-title{font-size:17px}
  #fmap .fm-title span,#fmap .fm-note,#fmap .fm-keys,#fmap .fm-legend,#fmap button b{display:none}
  #fmap .fm-close{right:var(--mr);top:var(--mt);min-height:44px}
  #fmap .fm-compass{right:var(--mr);top:calc(52px + var(--mt));width:40px;height:40px}
  #fmap .fm-tools{left:var(--ml);right:var(--mr);bottom:calc(25px + var(--mb));gap:4px}
  #fmap .fm-tools button{min-height:44px;padding:6px 8px;font-size:10px;letter-spacing:.04em}
  #fmap .fm-tools .z{width:42px;font-size:16px}
  #fmap .fm-credit{left:var(--ml);right:var(--mr);bottom:var(--mb);padding:0;font-size:9px;background:transparent}
  body.touch #fmap .fm-touch{display:block;margin-top:5px;color:#bbc6d5;font-size:10px}
}
`;
const HTML = `
<canvas></canvas>
<div class="fm-load hidden">LOADING MAP…</div>
<div class="fm-panel fm-head"><div class="fm-kick">Paused · Map</div><div class="fm-title">PATNA <span>J.P. Ganga Path · Marine Drive</span></div>
  <div class="fm-sub">Near <b class="fm-zone"></b><span class="fm-wp"></span></div><div class="fm-note"></div>
  <div class="fm-touch">Drag to pan · Pinch to zoom · Tap to pin</div></div>
<button class="fm-close" data-a="close">Close<b>M</b></button>
<div class="fm-panel fm-compass" title="North"><svg width="40" height="40" viewBox="-20 -20 40 40"><path d="M0-15 6 4 0 0-6 4Z" fill="#ffb04a"/><path d="M0 15 6 4 0 0-6 4Z" fill="#3a4350"/><text y="-4" x="0" font-size="0">N</text></svg></div>
<div class="fm-tools"><button data-a="me">Centre on me<b>C</b></button><button class="z" data-a="in">+</button><button class="z" data-a="out">−</button><button data-a="clear" class="fm-clear">Clear waypoint<b>⌫</b></button></div>
<div class="fm-keys"><b>Drag</b> pan · <b>Wheel</b> zoom · <b>Click</b> set waypoint · <b>Right-click</b> clear · <b>Esc</b> resume</div>
<div class="fm-panel fm-legend">
  <h4>Legend</h4>
  <div><span class="sw line" style="background:${PAL.jp}"></span>J.P. Ganga Path</div>
  <div><span class="sw line" style="background:${PAL.bridge}"></span>Bridge · flyover</div>
  <div><span class="sw line" style="background:${PAL.streets[0]}"></span>Main road</div>
  <div><span class="sw line" style="background:${PAL.streets[3]}"></span>Street</div>
  <div><span class="sw line" style="background:repeating-linear-gradient(90deg,${PAL.rail} 0 5px,#0b0e13 5px 9px)"></span>Railway</div>
  <div><span class="sw line" style="background:repeating-linear-gradient(90deg,${PAL.metro} 0 5px,#0b0e13 5px 9px)"></span>Metro</div>
  <div><span class="sw" style="background:${PAL.water}"></span>River Ganga</div>
  <div><span class="sw" style="background:${PAL.sand}"></span>Sandbank · diara</div>
  <div><span class="sw" style="background:${PAL.park}"></span>Park · ground</div>
  <div><span class="sw" style="background:${PAL.bldEdge}"></span>Buildings</div>
  <div><svg width="24" height="14" viewBox="-12 -7 24 14"><path d="M0-6 5 6 0 3-5 6Z" fill="#fff" stroke="#000"/></svg>You</div>
  <div><span class="sw dot" style="background:${PAL.wp}"></span>Waypoint</div>
  <div><span class="sw dot" style="background:linear-gradient(90deg,${PAL.police[0]} 50%,${PAL.police[1]} 50%)"></span>Police</div>
  <div><span class="sw dot" style="background:#e9c27a;border:2px solid #0b0e13"></span>Ghat · landmark</div>
</div>
<div class="fm-credit">Map data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a> · Overture Maps · Microsoft Building Footprints · ODbL · building heights: Google Open Buildings 2.5D (CC BY 4.0)</div>`;

export function createFullMap({ real, world, scene, hud, getFocus, getPolice = () => [], onPause = () => {} }) {
  const style = document.createElement('style'); style.textContent = CSS; document.head.appendChild(style);
  const root = document.createElement('div'); root.id = 'fmap'; root.className = 'hidden'; root.innerHTML = HTML;
  document.body.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const canvas = $('canvas'), g = canvas.getContext('2d');
  const wpEl = document.createElement('div'); wpEl.id = 'wpDist'; wpEl.className = 'hidden';
  (document.getElementById('hud') || document.body).appendChild(wpEl);
  const where = world.location, corridor = !real || !!where?.corridor;
  if (where) { $('.fm-title').firstChild.textContent = 'PATNA '; $('.fm-title span').textContent = `${where.subtitle} · ${where.name}`; }
  $('.fm-note').textContent = real ? 'Real scale: the drive is laid on the actual road.'
    : 'Compact drive: your position is mapped onto the real 12 km route between Digha and Gai Ghat.';

  const M = { open: false, waypoint: null };
  let D = null, loading = null, dirty = true, W = 0, H = 0, dpr = 1;
  const view = { cx: 0, cz: 0, k: 0.2 };
  const tiles = new Map();

  // ------------------------------------------------------------ data
  // The OSM files are fetched in the background; decoding and painting wait for the first open.
  let osmP = null;
  const fetchOSM = () => (osmP ||= world.osm ? Promise.resolve(world.osm) : loadOSM());
  function load() {
    if (loading) return loading;
    loading = (async () => {
      const osm = await fetchOSM();
      prepare(osm.district ? { ...osm, buildings: await osm.mapBuildings() } : osm);
      dirty = true;
    })().catch((e) => { console.error('[fullmap]', e); D = null; loading = null; osmP = null; });
    return loading;
  }
  if (!real && !isIOS) setTimeout(() => fetchOSM().catch(() => { osmP = null; }), 2500);

  function prepare(osm) {
    const L = osm.land, d = D = { land: L }, src = L.img.data;
    d.X0 = L.x0; d.X1 = L.x1; d.Z0 = L.z0; d.Z1 = L.z1;
    d.classAt = (x, z) => { const col = Math.floor((z - L.z0) / L.cell), row = L.h - 1 - Math.floor((x - L.x0) / L.cell); return col < 0 || row < 0 || col >= L.w || row >= L.h ? 0 : src[row * L.w + col]; };
    // buildings
    d.bGrid = new Grid(300);
    for (const b of osm.buildings) { const p = decodeDm(b[3]); d.bGrid.add({ p }, bbox(p)); }
    // streets
    d.sGrid = new Grid(400); d.named = [];
    const junctionStreets = new Set(osm.road.links.map(link => link.streetKey).filter(Boolean));
    for (const s of osm.streets) {
      const p = decodeDm(s[2]), it = { p, cls: s[0], br: s[1], n: s[3] };
      if (!junctionStreets.has(streetKey(s[2]))) d.sGrid.add(it, bbox(p));
      if (it.n && p.length >= 4) d.named.push(it);
    }
    // the Ganga Path itself, its ramps and the big bridges
    const road = osm.road;
    const flat = (c) => { const p = new Float32Array(c.x.length * 2); for (let i = 0; i < c.x.length; i++) { p[i * 2] = c.x[i]; p[i * 2 + 1] = c.z[i]; } return p; };
    d.jp = [flat(road.eb), flat(road.wb)];
    d.links = road.links.map((l) => ({ p: Float32Array.from(l.p), w: Math.max(6, (l.lanes || 1) * 3.5 + 1) }));
    d.linkWidths = new Map();
    for (const link of d.links) {
      if (!d.linkWidths.has(link.w)) d.linkWidths.set(link.w, []);
      d.linkWidths.get(link.w).push(link.p);
    }
    const jpTracks = osm.jpRail?.flat() || [];
    const trackIds = new Set(jpTracks.map(way => way.id));
    d.bridges = osm.bridges.filter(way => !trackIds.has(way.id)).concat(jpTracks.map(way => ({ ...way, k: 'rail' })))
      .map(b => ({ p: Float32Array.from(b.p), k: b.k, n: b.n || '', w: Math.max(8, (b.lanes || 2) * 3.5 + 3), metro: /red line|metro/i.test(b.n || '') }));
    d.landCanvas = landImage(L, d, osm.buildings);
    // the J.P. Ganga Path overlays (centreline, compact-drive anchors, setu chains, road and river labels)
    // belong to the corridor locations; another place gets its streets, buildings and named places only
    if (corridor) {
    d.center = centreline(road);
    // compressed -> real anchors
    d.anchors = ANCHORS.map(([z, x, rz]) => [z, project(d.center, x, rz).s]);
    d.jpL = chainLen(JP_SETU); d.atalL = chainLen(ATAL); d.gsL = chainLen(G_SETU);
    d.gsCross = project({ ...chainAsCenter(G_SETU) }, ANCHORS.at(-1)[1], ANCHORS.at(-1)[2]).s;
    }
    d.labels = buildLabels(osm, d);
    // overview canvas (level 0), painted lazily on first open
    d.base = null;
    return d;
  }
  // Land cover image (column = z, row 0 = north: the map's own orientation). The OSM landcover has no
  // sand class here, so the Ganga's sandbanks and floodplain are inferred: untagged land reachable from
  // the water without crossing the Ganga Path embankment or built-up blocks, shaded by distance.
  function landImage(L, d, buildings) {
    const w = L.w, h = L.h, src = L.img.data, n = w * h, cell = L.cell;
    const block = new Uint8Array(n);
    const mark = (x, z, r) => {
      const col = Math.floor((z - L.z0) / cell), row = h - 1 - Math.floor((x - L.x0) / cell);
      for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { const rr = row + a, cc = col + b; if (rr >= 0 && cc >= 0 && rr < h && cc < w) block[rr * w + cc] = 1; }
    };
    for (const p of d.jp) for (let i = 0; i < p.length; i += 2) mark(p[i], p[i + 1], 1);
    for (const b of buildings) { const f = b[3]; mark(f[0] / 10, f[1] / 10, 2); }
    const MAXD = 190, dist = new Uint16Array(n).fill(65535), q = new Int32Array(n);
    let qh = 0, qt = 0;
    // seed only from the river itself (big connected water bodies), not from city ponds and tanks
    const comp = new Int32Array(n);
    for (let i0 = 0, id = 0; i0 < n; i0++) {
      if (src[i0] !== 1 || comp[i0]) continue;
      id++; let h0 = qt, t0 = qt; q[t0++] = i0; comp[i0] = id;
      while (h0 < t0) {
        const i = q[h0++], r = (i / w) | 0, c = i - r * w;
        for (const j of [c > 0 ? i - 1 : -1, c < w - 1 ? i + 1 : -1, r > 0 ? i - w : -1, r < h - 1 ? i + w : -1]) if (j >= 0 && src[j] === 1 && !comp[j]) { comp[j] = id; q[t0++] = j; }
      }
      if (t0 - qt > 20000) { for (let k = qt; k < t0; k++) dist[q[k]] = 0; qt = t0; }
    }
    while (qh < qt) {
      const i = q[qh++], dd = dist[i] + 1; if (dd > MAXD) continue;
      const r = (i / w) | 0, c = i - r * w;
      if (c > 0) visit(i - 1, dd); if (c < w - 1) visit(i + 1, dd); if (r > 0) visit(i - w, dd); if (r < h - 1) visit(i + w, dd);
    }
    function visit(j, dd) { if (dist[j] !== 65535 || src[j] !== 0 || block[j]) return; dist[j] = dd; q[qt++] = j; }
    const lc = document.createElement('canvas'); lc.width = w; lc.height = h;
    const lg = lc.getContext('2d'), id = lg.createImageData(w, h), o = id.data;
    const SAND = [74, 66, 47], FLOOD = [40, 44, 36], LAND = LAND_RGB[0];
    for (let i = 0; i < n; i++) {
      let c = LAND_RGB[src[i]] || LAND;
      if (src[i] === 0 && dist[i] !== 65535) {
        const t = Math.min(1, dist[i] / MAXD), a = t < .35 ? t / .35 : 1, b = t < .35 ? 0 : (t - .35) / .65;
        c = a < 1 ? SAND.map((v, k) => v + (FLOOD[k] - v) * a * a) : FLOOD.map((v, k) => v + (LAND[k] - v) * b * b);
      }
      o[i * 4] = c[0]; o[i * 4 + 1] = c[1]; o[i * 4 + 2] = c[2]; o[i * 4 + 3] = 255;
    }
    lg.putImageData(id, 0, 0);
    return lc;
  }
  function chainAsCenter(p) {   // minimal centre-like object for project()
    const n = p.length / 2, c = { n, x: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n), tx: new Float64Array(n), tz: new Float64Array(n) };
    for (let i = 0; i < n; i++) { c.x[i] = p[i * 2]; c.z[i] = p[i * 2 + 1]; if (i) c.s[i] = c.s[i - 1] + Math.hypot(c.x[i] - c.x[i - 1], c.z[i] - c.z[i - 1]); }
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = c.x[b] - c.x[a], dz = c.z[b] - c.z[a], l = Math.hypot(dx, dz) || 1; c.tx[i] = dx / l; c.tz[i] = dz / l; }
    return c;
  }
  // median line between the two OSM carriageways, ~12 m samples, smoothed tangents
  function centreline(road) {
    const e = road.eb, w = road.wb, cell = 60, grid = new Map();
    for (let j = 0; j < w.x.length; j++) { const k = Math.floor(w.x[j] / cell) * 4096 + Math.floor(w.z[j] / cell); let a = grid.get(k); if (!a) grid.set(k, a = []); a.push(j); }
    const xs = [], zs = [];
    for (let i = 0; i < e.x.length; i += 3) {
      const ix = Math.floor(e.x[i] / cell), iz = Math.floor(e.z[i] / cell);
      let bj = -1, bd = 70 * 70;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const j of grid.get((ix + a) * 4096 + iz + b) || []) { const dd = (w.x[j] - e.x[i]) ** 2 + (w.z[j] - e.z[i]) ** 2; if (dd < bd) { bd = dd; bj = j; } }
      xs.push(bj >= 0 ? (e.x[i] + w.x[bj]) / 2 : e.x[i]); zs.push(bj >= 0 ? (e.z[i] + w.z[bj]) / 2 : e.z[i]);
    }
    const n = xs.length, c = { n, x: new Float64Array(n), z: new Float64Array(n), s: new Float64Array(n), tx: new Float64Array(n), tz: new Float64Array(n) };
    for (let i = 0; i < n; i++) { let sx = 0, sz = 0, m = 0; for (let k = -3; k <= 3; k++) { const j = i + k; if (j < 0 || j >= n) continue; sx += xs[j]; sz += zs[j]; m++; } c.x[i] = sx / m; c.z[i] = sz / m; }
    for (let i = 1; i < n; i++) c.s[i] = c.s[i - 1] + Math.hypot(c.x[i] - c.x[i - 1], c.z[i] - c.z[i - 1]);
    for (let i = 0; i < n; i++) { const a = Math.max(0, i - 6), b = Math.min(n - 1, i + 6), dx = c.x[b] - c.x[a], dz = c.z[b] - c.z[a], l = Math.hypot(dx, dz) || 1; c.tx[i] = dx / l; c.tz[i] = dz / l; }
    return c;
  }
  function project(c, x, z) {   // nearest point on a centre -> { s, u } (u = + river side / left of travel)
    let bi = 0, bd = Infinity;
    for (let i = 0; i < c.n; i++) { const dd = (c.x[i] - x) ** 2 + (c.z[i] - z) ** 2; if (dd < bd) { bd = dd; bi = i; } }
    const dx = x - c.x[bi], dz = z - c.z[bi];
    return { s: c.s[bi] + dx * c.tx[bi] + dz * c.tz[bi], u: dx * c.tz[bi] - dz * c.tx[bi] };
  }
  function centreAt(s) {
    const c = D.center; s = Math.max(0, Math.min(c.s[c.n - 1], s));
    let lo = 0, hi = c.n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c.s[m] <= s) lo = m; else hi = m; }
    const t = (s - c.s[lo]) / ((c.s[hi] - c.s[lo]) || 1), L = (a) => a[lo] + (a[hi] - a[lo]) * t;
    const tx = L(c.tx), tz = L(c.tz), l = Math.hypot(tx, tz) || 1;
    return { x: L(c.x), z: L(c.z), tx: tx / l, tz: tz / l };
  }
  const zToS = (z) => {
    const A = D.anchors;
    if (z <= A[0][0]) return A[0][1] + (z - A[0][0]);
    for (let i = 1; i < A.length; i++) if (z <= A[i][0]) return A[i - 1][1] + (A[i][1] - A[i - 1][1]) * (z - A[i - 1][0]) / (A[i][0] - A[i - 1][0]);
    return A.at(-1)[1] + (z - A.at(-1)[0]);
  };
  const sToZ = (s) => {
    const A = D.anchors;
    if (s <= A[0][1]) return A[0][0] + (s - A[0][1]);
    for (let i = 1; i < A.length; i++) if (s <= A[i][1]) return A[i - 1][0] + (A[i][0] - A[i - 1][0]) * (s - A[i - 1][1]) / (A[i][1] - A[i - 1][1]);
    return A.at(-1)[0] + (s - A.at(-1)[1]);
  };
  // game world -> real map coordinates (+ heading)
  function toReal(x, z, yaw = 0) {
    if (real) return { x, z, yaw };
    if (Math.abs(z + C.ZEND) < 26 && x > C.RING_OUT) { const p = alongChain(JP_SETU, D.jpL, (x - C.RING_OUT) / (C.JP_END - C.RING_OUT) * D.jpL.at(-1)); return { x: p.x, z: p.z, yaw: yaw - Math.PI / 2 + p.yaw }; }
    if (Math.abs(z + C.ZEND) < 26 && x < -C.RING_OUT) { const p = alongChain(ATAL, D.atalL, -x - C.RING_OUT); return { x: p.x, z: p.z, yaw: yaw + Math.PI / 2 + p.yaw }; }
    if (Math.abs(z - C.SETU_Z) < 26 && Math.abs(x) > 45) { const p = alongChain(G_SETU, D.gsL, D.gsCross + x); return { x: p.x, z: p.z, yaw: yaw - Math.PI / 2 + p.yaw }; }
    const c = centreAt(zToS(z));
    return { x: c.x + c.tz * x, z: c.z - c.tx * x, yaw: yaw + Math.atan2(c.tx, c.tz) };
  }
  // real map -> game world (for waypoints)
  function toGame(x, z) {
    if (real) return { x, z };
    const p = project(D.center, x, z);
    return { x: Math.max(-1800, Math.min(2600, p.u)), z: sToZ(p.s) };
  }

  // ------------------------------------------------------------ labels
  function buildLabels(osm, d) {
    const out = [];
    const add = (o) => out.push(o);
    if (corridor) {
    for (const [t, x, z] of ZONE_LABELS) add({ t, x, z, kind: 'zone', pri: 0, kMin: 0 });
    // river names out on the water
    for (const s of [2600, 6000, 9600, 12900, 16200, 19500]) {
      const c = centreAt(s); let run = 0, found = null;
      for (let u = 40; u < 3000; u += 30) {
        const x = c.x + c.tz * u, z = c.z - c.tx * u;
        if (d.classAt(x, z) === 1) { if (++run === 12) { found = { x, z }; break; } } else run = 0;
      }
      if (found) add({ t: 'RIVER  GANGA', x: found.x, z: found.z, kind: 'river', pri: 1, kMin: 0, ang: -Math.atan2(c.tx, c.tz) });
    }
    // roads and bridges
    for (const s of [2000, 4300, 7900, 11300, 14600, 18000]) { const c = centreAt(s); add({ t: 'J.P. GANGA PATH', x: c.x - c.tz * 70, z: c.z + c.tx * 70, kind: 'road', pri: 1, kMin: .08, ang: -Math.atan2(c.tx, c.tz) }); }
    const mid = (p, L, f) => alongChain(p, L, L.at(-1) * f);
    for (const [t, p, L, f] of [['J.P. SETU', JP_SETU, d.jpL, .55], ['MAHATMA GANDHI SETU', G_SETU, d.gsL, .6], ['ATAL PATH FLYOVER', ATAL, d.atalL, .45]]) {
      const m = mid(p, L, f); add({ t, x: m.x, z: m.z, kind: 'bridge', pri: 1, kMin: .05, ang: -m.yaw });
    }
    { const e = alongChain(JP_SETU, d.jpL, 1e9); add({ t: 'to Sonpur', x: e.x + 120, z: e.z + 80, kind: 'dir', pri: 2, kMin: .05 }); }
    { const e = alongChain(G_SETU, d.gsL, 1e9); add({ t: 'to Hajipur', x: e.x + 140, z: e.z + 60, kind: 'dir', pri: 2, kMin: .05 }); }
    }
    // ghats, neighbourhoods, landmarks
    for (const p of osm.poi.ghats) if (!/entran|line/i.test(p.n)) add({ t: p.n, x: p.x, z: p.z, kind: 'ghat', pri: 2, kMin: .14 });
    for (const p of osm.poi.places) add({ t: p.n, x: p.x, z: p.z, kind: 'place', pri: 2, kMin: .12 });
    const major = /museum|memorial|attraction|park|stadium|university|college|hospital|place_of_worship|cinema|police|bus_station|station|hotel/;
    const seen = new Set();
    for (const p of osm.poi.pois) {
      const v = p.v || p.k; if (!major.test(v) || p.n.length > 30 || seen.has(p.n)) continue;
      if (/blood bank|medical hall|clinic|pvt|store/i.test(p.n)) continue;
      seen.add(p.n);
      const big = /museum|memorial|attraction|park|stadium|university/.test(v);
      add({ t: p.n, x: p.x, z: p.z, kind: 'poi', v, pri: big ? 3 : 4, kMin: big ? .35 : .7 });
    }
    for (const s of d.named) {
      const p = s.p, i = (p.length >> 2) * 2; if (i + 3 >= p.length) continue;
      add({ t: s.n, x: (p[i] + p[i + 2]) / 2, z: (p[i + 1] + p[i + 3]) / 2, kind: 'street', pri: 5, kMin: s.cls <= 1 ? .55 : .9, ang: -Math.atan2(p[i + 2] - p[i], p[i + 3] - p[i + 1]) });
    }
    out.sort((a, b) => a.pri - b.pri);
    return out;
  }

  // ------------------------------------------------------------ static painting
  function paint(c, zA, xTop, mpp, w, h, lvl) {
    c.setTransform(1 / mpp, 0, 0, 1 / mpp, -zA / mpp, xTop / mpp);   // draw (z, -x) in metres
    c.fillStyle = PAL.land; c.fillRect(zA, -xTop, w * mpp, h * mpp);
    c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
    c.drawImage(D.landCanvas, D.Z0, -D.X1, D.Z1 - D.Z0, D.X1 - D.X0);
    const x0 = xTop - h * mpp - 60, x1 = xTop + 60, z0 = zA - 60, z1 = zA + w * mpp + 60;
    // buildings
    c.beginPath();
    for (const b of D.bGrid.query(x0, z0, x1, z1)) { const p = b.p; c.moveTo(p[1], -p[0]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i + 1], -p[i]); c.closePath(); }
    c.fillStyle = lvl === 0 ? '#252b35' : PAL.bld; c.fill();
    if (lvl === 2) { c.lineWidth = mpp; c.strokeStyle = PAL.bldEdge; c.stroke(); }
    // streets: casings, then fills from minor to major; bridges after
    const streets = D.sGrid.query(x0, z0, x1, z1), mins = SMIN[lvl];
    const line = (p) => { c.moveTo(p[1], -p[0]); for (let i = 2; i < p.length; i += 2) c.lineTo(p[i + 1], -p[i]); };
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const br of [0, 1]) {
      for (const pass of [0, 1]) for (let cls = 5; cls >= 0; cls--) {
        if (!mins[cls]) continue;
        const wpx = Math.max(mins[cls], SW[cls] / mpp);
        if (pass === 0 && lvl === 0 && cls > 2) continue;
        c.beginPath(); let any = false;
        for (const s of streets) if (s.cls === cls && s.br === br) { line(s.p); any = true; }
        if (!any) continue;
        c.lineWidth = (pass === 0 ? wpx + (lvl ? 2.2 : 1.2) : wpx) * mpp;
        c.strokeStyle = pass === 0 ? PAL.casing : PAL.streets[cls]; c.stroke();
      }
      if (br === 0) drawJP(c, mpp, lvl, line);
    }
    // major bridges / flyovers and rail
    const roadsB = D.bridges.filter((b) => b.k === 'road'), rails = D.bridges.filter((b) => b.k !== 'road');
    for (const pass of [0, 1]) for (const b of roadsB) {
      const wpx = Math.max([2, 3.2, 4.4][lvl], b.w / mpp);
      c.beginPath(); line(b.p); c.lineWidth = (pass ? wpx : wpx + [1.4, 2.6, 3][lvl]) * mpp;
      c.strokeStyle = pass ? PAL.bridge : PAL.casing; c.stroke();
    }
    for (const b of rails) {
      const wpx = Math.max([1.6, 2.6, 3.4][lvl], 4 / mpp);
      c.beginPath(); line(b.p); c.lineCap = 'butt';
      c.setLineDash([]); c.lineWidth = (wpx + 1.5) * mpp; c.strokeStyle = PAL.casing; c.stroke();
      c.setLineDash([wpx * 2.2 * mpp, wpx * 1.6 * mpp]); c.lineWidth = wpx * mpp * .7; c.strokeStyle = b.metro ? PAL.metro : PAL.rail; c.stroke();
      c.setLineDash([]); c.lineCap = 'round';
    }
  }
  function drawJP(c, mpp, lvl, line) {
    for (const pass of [0, 1]) {
      c.strokeStyle = pass ? PAL.link : PAL.jpCase;
      for (const [metres, paths] of D.linkWidths) {
        const width = Math.max([0, 1.6, 2.4][lvl] * mpp, metres);
        c.beginPath();
        for (const path of paths) line(path);
        c.lineWidth = width + (pass ? 0 : 2 * mpp); c.stroke();
      }
    }
    for (const pass of [0, 1]) {
      const wpx = Math.max([2.4, 3.4, 4.2][lvl], 11 / mpp);
      c.beginPath(); for (const p of D.jp) line(p);
      c.lineWidth = (pass ? wpx : wpx + [1.6, 2.6, 3][lvl]) * mpp; c.strokeStyle = pass ? PAL.jp : PAL.jpCase; c.stroke();
    }
  }
  function ensureBase() {
    if (D.base) return;
    const mpp = LEVELS[0].mpp, w = Math.ceil((D.Z1 - D.Z0) / mpp), h = Math.ceil((D.X1 - D.X0) / mpp);
    const b = document.createElement('canvas'); b.width = w; b.height = h;
    paint(b.getContext('2d'), D.Z0, D.X1, mpp, w, h, 0);
    D.base = b;
  }
  function tile(lvl, i, j) {
    const key = lvl * 1e6 + i * 1000 + j; let t = tiles.get(key);
    if (t) { tiles.delete(key); tiles.set(key, t); return t; }   // LRU touch
    return null;
  }
  function makeTile(lvl, i, j) {
    const mpp = LEVELS[lvl].mpp, T = TILE * mpp, cv = document.createElement('canvas'); cv.width = cv.height = TILE;
    paint(cv.getContext('2d'), D.Z0 + i * T, D.X1 - j * T, mpp, TILE, TILE, lvl);
    tiles.set(lvl * 1e6 + i * 1000 + j, cv);
    while (tiles.size > MAX_TILES) tiles.delete(tiles.keys().next().value);
  }

  // ------------------------------------------------------------ view + drawing
  const sx = (z) => (z - view.cz) * view.k + W / 2, sy = (x) => (view.cx - x) * view.k + H / 2;
  const unX = (py) => view.cx - (py - H / 2) / view.k, unZ = (px) => view.cz + (px - W / 2) / view.k;
  const kMin = () => D ? Math.min(W / (D.Z1 - D.Z0), H / (D.X1 - D.X0)) : .05, K_MAX = 4;
  function clampView() {
    if (!D) return;
    view.k = Math.max(kMin(), Math.min(K_MAX, view.k));
    const hz = W / 2 / view.k, hx = H / 2 / view.k;
    view.cz = (D.Z1 - D.Z0) < hz * 2 ? (D.Z0 + D.Z1) / 2 : Math.max(D.Z0 + hz, Math.min(D.Z1 - hz, view.cz));
    view.cx = (D.X1 - D.X0) < hx * 2 ? (D.X0 + D.X1) / 2 : Math.max(D.X0 + hx, Math.min(D.X1 - hx, view.cx));
  }
  function zoomAt(f, px = W / 2, py = H / 2) {
    const x = unX(py), z = unZ(px);
    view.k *= f; clampView();
    view.cz = z - (px - W / 2) / view.k; view.cx = x + (py - H / 2) / view.k; clampView(); dirty = true;
  }
  function player() { const f = getFocus(); return toReal(f.x, f.z, f.yaw || 0); }
  function centreOnMe() { const p = player(); view.cx = p.x; view.cz = p.z; clampView(); dirty = true; }
  function resize() {
    const { width, height } = viewportSize();
    const scale = Math.min(matchMedia('(pointer: coarse)').matches ? 1.5 : 2, devicePixelRatio || 1);
    if (width === W && height === H && scale === dpr) return;
    dpr = scale; W = width; H = height;
    resetPointers();
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); dirty = true; clampView();
  }
  new ResizeObserver(() => { if (M.open) resize(); }).observe(document.body);

  let pending = [];
  function render() {
    if (!D) return;
    ensureBase();
    const k = view.k, devMpp = 1 / (k * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = PAL.land; g.fillRect(0, 0, W, H);
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
    g.drawImage(D.base, sx(D.Z0), sy(D.X1), (D.Z1 - D.Z0) * k, (D.X1 - D.X0) * k);
    const want = devMpp < 1.0 ? 2 : devMpp < 4.2 ? 1 : 0;
    pending = [];
    if (want) for (let lvl = 1; lvl <= want; lvl++) {
      const T = TILE * LEVELS[lvl].mpp;
      const i0 = Math.max(0, Math.floor((unZ(0) - D.Z0) / T)), i1 = Math.floor((unZ(W) - D.Z0) / T);
      const j0 = Math.max(0, Math.floor((D.X1 - unX(0)) / T)), j1 = Math.floor((D.X1 - unX(H)) / T);
      for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
        const t = tile(lvl, i, j);
        if (!t) { if (lvl === want) pending.push([lvl, i, j]); else if (want === 2) pending.unshift([lvl, i, j]); continue; }
        const ax = Math.round(sx(D.Z0 + i * T)), bx = Math.round(sx(D.Z0 + (i + 1) * T)), ay = Math.round(sy(D.X1 - j * T)), by = Math.round(sy(D.X1 - (j + 1) * T));
        g.drawImage(t, ax, ay, bx - ax, by - ay);
      }
    }
    drawLabels();
    drawMarkers();
    drawScale();
    dirty = pending.length > 0;
  }
  function pumpTiles() {
    const t0 = performance.now();
    while (pending.length && performance.now() - t0 < 14) { const [l, i, j] = pending.shift(); if (!tile(l, i, j)) makeTile(l, i, j); dirty = true; }
  }

  const FONTS = {
    zone: ['800 13px system-ui,sans-serif', '#ffffff', '3px'], river: ['italic 700 15px Georgia,serif', '#7fb6df', '6px'],
    road: ['800 10.5px system-ui,sans-serif', '#ffc77a', '2.5px'], bridge: ['800 10.5px system-ui,sans-serif', '#f1f3f6', '2px'],
    dir: ['italic 600 11px system-ui,sans-serif', '#9fb0c2', '1px'], place: ['italic 600 11.5px system-ui,sans-serif', '#c3ccd8', '1px'],
    ghat: ['700 11px system-ui,sans-serif', '#e9c27a', '.5px'], poi: ['600 10.5px system-ui,sans-serif', '#d3d9e1', '0px'],
    street: ['600 10px system-ui,sans-serif', '#aeb7c3', '.5px'],
  };
  const DOT = { ghat: '#e9c27a', hospital: '#ef6b6b', clinic: '#ef6b6b', park: '#5fbf7a', stadium: '#5fbf7a', college: '#7fb0ff', university: '#7fb0ff', place_of_worship: '#e9c27a', museum: '#c99cff', memorial: '#c99cff', attraction: '#c99cff', police: '#2e8cff' };
  function drawLabels() {
    const boxes = [], k = view.k, same = [];
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    for (const L of D.labels) {
      if (k < L.kMin) continue;
      if (L.kind === 'zone' && k > 1.4) continue;   // close in, the landmarks carry the names
      const x = sx(L.z), y = sy(L.x);
      if (x < -200 || y < -60 || x > W + 200 || y > H + 60) continue;
      const [font, color, ls] = FONTS[L.kind];
      g.font = font; g.letterSpacing = ls;
      const tw = g.measureText(L.t).width, th = 14;
      let ang = L.ang || 0; if (ang > Math.PI / 2) ang -= Math.PI; if (ang < -Math.PI / 2) ang += Math.PI;
      const dot = L.kind === 'ghat' || L.kind === 'poi';
      const ox = dot ? 8 + tw / 2 : 0;
      const c = Math.abs(Math.cos(ang)), s = Math.abs(Math.sin(ang));
      const bw = tw * c + th * s + 6, bh = tw * s + th * c + 4, cx0 = x + ox;
      const box = [cx0 - bw / 2 - (dot ? 10 : 0), y - bh / 2, cx0 + bw / 2, y + bh / 2];
      if (box[2] < 0 || box[0] > W || box[3] < 0 || box[1] > H) continue;
      if (boxes.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) continue;
      if ((L.kind === 'river' || L.kind === 'road') && same.some((o) => o.t === L.t && Math.hypot(o.x - x, o.y - y) < 520)) continue;
      same.push({ t: L.t, x, y });
      boxes.push(box);
      if (dot) {
        g.beginPath(); g.arc(x, y, 3.6, 0, Math.PI * 2); g.fillStyle = DOT[L.v] || DOT[L.kind] || '#d3d9e1';
        g.lineWidth = 2; g.strokeStyle = '#0b0e13'; g.stroke(); g.fill();
      }
      g.save(); g.translate(cx0, y); g.rotate(ang);
      g.lineWidth = L.kind === 'zone' ? 4 : 3.2; g.strokeStyle = 'rgba(8,10,14,.92)'; g.strokeText(L.t, 0, 0);
      g.fillStyle = color; g.fillText(L.t, 0, 0);
      g.restore();
    }
    g.letterSpacing = '0px';
  }
  function pin(c, x, y, r = 1) {
    c.save(); c.translate(x, y); c.scale(r, r);
    c.beginPath(); c.moveTo(0, 0); c.bezierCurveTo(-3, -6, -9, -10, -9, -17); c.arc(0, -17, 9, Math.PI, 0); c.bezierCurveTo(9, -10, 3, -6, 0, 0); c.closePath();
    c.fillStyle = PAL.wp; c.lineWidth = 2; c.strokeStyle = '#0b0e13'; c.stroke(); c.fill();
    c.beginPath(); c.arc(0, -17, 3.4, 0, Math.PI * 2); c.fillStyle = '#fff'; c.fill();
    c.restore();
  }
  function arrow(c, x, y, ang, s = 1) {
    c.save(); c.translate(x, y); c.rotate(ang); c.scale(s, s);
    c.beginPath(); c.moveTo(0, -12); c.lineTo(8, 9); c.lineTo(0, 5.5); c.lineTo(-8, 9); c.closePath();
    c.fillStyle = '#fff'; c.lineWidth = 2.4; c.strokeStyle = '#000'; c.stroke(); c.fill();
    c.restore();
  }
  function drawMarkers() {
    const p = player(), px = sx(p.z), py = sy(p.x);
    if (M.waypoint) {
      const wx = sx(M.waypoint.z), wy = sy(M.waypoint.x);
      g.save(); g.setLineDash([7, 7]); g.lineWidth = 2.5; g.strokeStyle = 'rgba(199,125,255,.85)';
      g.beginPath(); g.moveTo(px, py); g.lineTo(wx, wy); g.stroke(); g.restore();
      pin(g, wx, wy, 1.15);
      const d = Math.hypot(M.waypoint.x - p.x, M.waypoint.z - p.z);
      g.font = '800 11px system-ui,sans-serif'; g.letterSpacing = '1px'; g.textAlign = 'center';
      g.lineWidth = 3.5; g.strokeStyle = '#0b0e13'; g.strokeText(fmtDist(d), wx, wy - 40); g.fillStyle = '#fff'; g.fillText(fmtDist(d), wx, wy - 40);
      g.letterSpacing = '0px';
    }
    const flash = (performance.now() / 260 | 0) % 2;
    for (const u of getPolice()) {
      const r = toReal(u.x, u.z); const x = sx(r.z), y = sy(r.x);
      g.beginPath(); g.arc(x, y, 6.5, 0, Math.PI * 2); g.fillStyle = '#0b0e13'; g.fill();
      g.beginPath(); g.arc(x, y, 5, Math.PI / 2, Math.PI * 1.5); g.fillStyle = PAL.police[flash]; g.fill();
      g.beginPath(); g.arc(x, y, 5, -Math.PI / 2, Math.PI / 2); g.fillStyle = PAL.police[1 - flash]; g.fill();
    }
    g.beginPath(); g.arc(px, py, 17, 0, Math.PI * 2); g.fillStyle = 'rgba(255,176,74,.16)'; g.fill();
    g.lineWidth = 1.5; g.strokeStyle = 'rgba(255,176,74,.7)'; g.stroke();
    arrow(g, px, py, Math.PI / 2 - p.yaw, 1.1);
  }
  function drawScale() {
    const targetM = 130 / view.k, steps = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
    const m = steps.reduce((a, b) => Math.abs(b - targetM) < Math.abs(a - targetM) ? b : a), w = m * view.k;
    const x = 28, y = H - 80;
    g.fillStyle = 'rgba(9,12,17,.86)'; g.fillRect(x - 8, y - 22, w + 16, 34);
    g.fillStyle = '#fff'; g.fillRect(x, y, w / 2, 4); g.fillStyle = '#6b7685'; g.fillRect(x + w / 2, y, w / 2, 4);
    g.strokeStyle = '#fff'; g.lineWidth = 1; g.strokeRect(x + .5, y + .5, w - 1, 3);
    g.font = '700 10.5px system-ui,sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillStyle = '#cfd6df';
    g.letterSpacing = '1px'; g.fillText('0', x - 2, y - 6); g.textAlign = 'right'; g.fillText(m >= 1000 ? `${m / 1000} km` : `${m} m`, x + w + 2, y - 6); g.letterSpacing = '0px';
  }

  // ------------------------------------------------------------ waypoint
  let beam = null;
  function setWaypoint(x, z) {
    if (!D) return;
    const gp = toGame(x, z);
    M.waypoint = { x, z, gx: gp.x, gz: gp.z };
    dirty = true; updateHud(); syncBeam();
  }
  function clearWaypoint() { M.waypoint = null; dirty = true; updateHud(); syncBeam(); }
  function syncBeam() {
    if (!M.waypoint) { if (beam) beam.visible = false; return; }
    if (!beam) {
      beam = new THREE.Group(); beam.name = 'waypoint';
      const mat = new THREE.MeshBasicMaterial({ color: PAL.wp, transparent: true, opacity: .32, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
      const col = new THREE.Mesh(new THREE.CylinderGeometry(1.6, 1.6, 420, 16, 1, true), mat); col.position.y = 205;
      const core = new THREE.Mesh(new THREE.CylinderGeometry(.45, .45, 420, 8, 1, true), mat.clone()); core.material.opacity = .7; core.position.y = 205;
      const ring = new THREE.Mesh(new THREE.RingGeometry(3.2, 4.4, 40), mat.clone()); ring.material.opacity = .8; ring.material.side = THREE.DoubleSide; ring.rotation.x = -Math.PI / 2; ring.position.y = .3;
      for (const m of [col, core, ring]) { m.renderOrder = 5; m.frustumCulled = false; beam.add(m); }
      scene.add(beam);
    }
    let y = 0;
    try { const h = world.heightAt?.(M.waypoint.gx, M.waypoint.gz, 0); if (Number.isFinite(h)) y = Math.max(-14, Math.min(16, h)); } catch { /* off the built world */ }
    beam.position.set(M.waypoint.gx, y, M.waypoint.gz); beam.visible = true;
  }
  function updateHud() {
    if (!M.waypoint || !D) { wpEl.classList.add('hidden'); root.querySelector('.fm-wp').textContent = ''; return; }
    const p = player(), d = Math.hypot(M.waypoint.x - p.x, M.waypoint.z - p.z);
    if (d < 25 && !M.open) { hud.toast?.('Waypoint reached'); clearWaypoint(); return; }
    wpEl.classList.remove('hidden'); wpEl.innerHTML = `<small>WAYPOINT</small>${fmtDist(d)}`;
    root.querySelector('.fm-wp').textContent = ` · waypoint ${fmtDist(d)}`;
  }

  // ------------------------------------------------------------ input
  const ptrs = new Map(); let downAt = null, moved = 0, pinch = 0;
  function resetPointers() {
    for (const id of ptrs.keys()) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    ptrs.clear(); downAt = null; pinch = moved = 0; canvas.classList.remove('drag');
  }
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, viewportPoint(e));
    if (ptrs.size === 1) { downAt = { b: e.button }; moved = 0; }
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); moved = 99; }
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptrs.get(e.pointerId); if (!p) return;
    const next = viewportPoint(e), dx = next.x - p.x, dy = next.y - p.y; p.x = next.x; p.y = next.y;
    if (ptrs.size === 2) {
      const [a, b] = [...ptrs.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoomAt(d / pinch, (a.x + b.x) / 2, (a.y + b.y) / 2); pinch = d;
      view.cz -= dx / 2 / view.k; view.cx += dy / 2 / view.k; clampView(); return;
    }
    moved += Math.abs(dx) + Math.abs(dy);
    if (moved > 5) canvas.classList.add('drag');
    view.cz -= dx / view.k; view.cx += dy / view.k; clampView(); dirty = true;
  });
  const up = (e) => {
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId); canvas.classList.remove('drag');
    if (e.type === 'pointerup' && ptrs.size === 0 && downAt && moved < 6 && downAt.b === 0) {
      const p = viewportPoint(e), x = unX(p.y), z = unZ(p.x);
      if (M.waypoint && Math.hypot(sx(M.waypoint.z) - p.x, sy(M.waypoint.x) - 17 - p.y) < 16) clearWaypoint();
      else setWaypoint(x, z);
    }
    if (ptrs.size < 2) pinch = 0;
    if (ptrs.size === 0) downAt = null;
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('lostpointercapture', up);
  canvas.addEventListener('contextmenu', (e) => { e.preventDefault(); clearWaypoint(); });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault(); e.stopPropagation();
    const p = viewportPoint(e);
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? .01 : .0016)), p.x, p.y);
  }, { passive: false });
  root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
  root.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a; if (!a) return;
    if (a === 'close') close(); else if (a === 'me') centreOnMe(); else if (a === 'in') zoomAt(1.6); else if (a === 'out') zoomAt(1 / 1.6); else if (a === 'clear') clearWaypoint();
  });
  document.getElementById('mapWrap')?.addEventListener('click', (e) => { e.stopPropagation(); open(); });

  // ------------------------------------------------------------ open / close
  function open() {
    if (M.open) return;
    M.open = true; root.classList.remove('hidden');
    if (document.pointerLockElement) document.exitPointerLock?.();
    onPause(true); resize();
    $('.fm-zone').textContent = hud.lastZone || world.location?.zone || 'J.P. Ganga Path';
    const ready = () => { $('.fm-load').classList.add('hidden'); view.k = Math.max(kMin(), W / 6500); centreOnMe(); updateHud(); dirty = true; render(); };
    if (D) ready(); else { $('.fm-load').classList.remove('hidden'); load().then(() => { if (M.open && D) ready(); }); }
  }
  function close() {
    if (!M.open) return;
    resetPointers();
    M.open = false; root.classList.add('hidden'); onPause(false);
  }
  M.toggle = () => (M.open ? close() : open());
  M.openMap = open; M.close = close;

  // Called from the game step. Returns true while the map is open (the sim is paused).
  M.step = (once, keys) => {
    if (once.has('KeyM')) { once.delete('KeyM'); M.toggle(); }
    else if (M.open && once.has('Escape')) { once.delete('Escape'); close(); }
    if (!M.open) return false;
    if (D) {
      if (once.has('KeyC') || once.has('Space')) centreOnMe();
      if (once.has('Backspace') || once.has('Delete')) clearWaypoint();
      if (once.has('Equal') || once.has('NumpadAdd')) zoomAt(1.6);
      if (once.has('Minus') || once.has('NumpadSubtract')) zoomAt(1 / 1.6);
      const pan = 12 / view.k, h = (...c) => c.some((x) => keys.has(x)) ? 1 : 0;
      const dz = h('KeyD', 'ArrowRight') - h('KeyA', 'ArrowLeft'), dx = h('KeyW', 'ArrowUp') - h('KeyS', 'ArrowDown');
      if (dz || dx) { view.cz += dz * pan; view.cx += dx * pan; clampView(); dirty = true; }
      pumpTiles();
      if (dirty) render();
    }
    once.clear();
    return true;
  };

  // Minimap pin + HUD distance + beam (called at the minimap rate with the minimap's transform inputs).
  M.hudTick = (mg, S, px, pz, heading) => {
    if (!M.waypoint || !D) return;
    updateHud(); if (!M.waypoint) return;
    const sc = 0.6, lx = -(M.waypoint.gx - px) * sc, ly = -(M.waypoint.gz - pz) * sc;
    let X = lx * Math.cos(heading) - ly * Math.sin(heading), Y = lx * Math.sin(heading) + ly * Math.cos(heading);
    const R = S / 2 - 14, r = Math.hypot(X, Y);
    if (r > R) { X *= R / r; Y *= R / r; }
    pin(mg, S / 2 + X, S / 2 + Y + 9, r > R ? .7 : .8);
  };
  M.toReal = (x, z, yaw) => D && toReal(x, z, yaw);
  M.toGame = (x, z) => D && toGame(x, z);
  M.setWaypoint = setWaypoint; M.clearWaypoint = clearWaypoint;
  M.ready = () => load();
  M.view = view;
  M.setView = (cx, cz, k) => { if (cx != null) { view.cx = cx; view.cz = cz; } if (k) view.k = k; clampView(); dirty = true; };
  return M;
}
