// Drivable bridges and flyovers of the real map, at their OpenStreetMap geometry (assets/osm/bridges.json).
//  - J.P. Setu (Digha–Sonpur): road on top of a steel truss with the railway inside it, the concrete approach from the
//    Digha junction (at Ganga Path level) climbing over the Ganga Path, and a train running the rail line.
//  - Mahatma Gandhi Setu (Gai Ghat–Hajipur): two carriageways, concrete approaches with wall piers, the rebuilt steel
//    through-trusses over the river. The nearby Gai Ghat ramp joins the Ganga Path and local roads.
//  - AIIMS–Digha Elevated Road, Atal Path flyovers and other mapped crossings.
// Every deck is a polyline with a height per vertex and a half width, the same shape as a decoded junction link
// (links.js), so the world's LinkIndex answers heightAt / bounds for them: what you see is what you drive.
// Frame: x = metres north, z = metres east, y up; deck/Ganga Path level y = 0, city ground y = -10.
import * as THREE from 'three';
import { A, pbrTop } from '../core/assets.js';
import * as TX from '../core/tex.js';
import { Tiles } from './batch.js';
import { GROUND, WATER_Y, CW_IN, CW_OUT, PARAPET } from './data.js';
import { OpenLane, polyPoints } from './lanes.js';
import { decodeLinks, LinkIndex } from './links.js';
import { roadFrame, roadNetwork, sharesRoadNode } from './network.js';
import { mappedTrack, trainPose } from './jp-rail.js';
import * as RX from './road-look.js';   // [rx-road]
import { buildHighwaySigns } from './highway-signs.js';
import { pier } from './road.js';
import { FLYOVER_AO } from './structure-ao.js';   // [rx-road]

export const JP_H = 16.5;     // J.P. Setu road deck (the rail deck inside the truss clears the Ganga Path by 6 m)
export const GS_H = 9.5;      // Gandhi Setu deck over the Ganga Path and the river
const CROSS = 8.8;            // any flyover passing over the Ganga Path
const FLY = 7.5;              // city flyover deck above the ground
const BAR = 0.45;             // crash barrier base
const STEP = 5;               // deck vertex spacing (m)
const UP = [0, 1, 0], DOWN = [0, -1, 0];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };

const poly = (flat) => { const p = []; for (let i = 0; i < flat.length; i += 2) p.push([flat[i], flat[i + 1]]); return p; };
function cumul(p) { const s = [0]; for (let i = 1; i < p.length; i++) s.push(s[i - 1] + Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1])); return s; }
function resample(p, step) {
  const cum = cumul(p), L = cum[cum.length - 1], n = Math.max(1, Math.round(L / step)), out = [];
  let j = 0;
  for (let k = 0; k <= n; k++) {
    const s = L * k / n;
    while (j < p.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j] || 1);
    out.push([p[j][0] + (p[j + 1][0] - p[j][0]) * t, p[j][1] + (p[j + 1][1] - p[j][1]) * t]);
  }
  return out;
}
// point + unit tangent at arc length s of a deck
function pointAt(d, s) {
  s = clamp(s, 0, d.len);
  let i = Math.min(d.p.length - 2, Math.max(0, Math.floor(s / d.step)));
  while (i < d.p.length - 2 && d.s[i + 1] < s) i++;
  while (i > 0 && d.s[i] > s) i--;
  const t = (s - d.s[i]) / (d.s[i + 1] - d.s[i] || 1), a = d.p[i], b = d.p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, y: d.y ? d.y[i] + (d.y[i + 1] - d.y[i]) * t : 0, tx: (b[0] - a[0]) / L, tz: (b[1] - a[1]) / L };
}
// nearest arc length on a deck to (x, z)
export function deckNearest(d, x, z) {
  let bs = 0, bd = Infinity;
  for (let i = 0; i + 1 < d.p.length; i++) {
    const [ax, az] = d.p[i], [bx, bz] = d.p[i + 1], dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / L2, 0, 1), dd = (x - ax - dx * t) ** 2 + (z - az - dz * t) ** 2;
    if (dd < bd) { bd = dd; bs = d.s[i] + t * (d.s[i + 1] - d.s[i]); }
  }
  return { s: bs, d: Math.sqrt(bd) };
}

// join bridge pieces that continue each other into chains
function chains(list) {
  const pcs = list.map((b, k) => ({ k, b, p: poly(b.p), used: false })).filter((q) => q.b.k === 'road' && q.p.length > 1);
  const span = (pts) => { let s = 0; for (let i = 1; i < pts.length; i++) s += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); return s; };
  for (const q of pcs) q.len = span(q.p);
  // OSM splits a flyover where its layer tag changes (the Bailey Road Flyover: 123 m at layer 1, then 158 m at layer
  // 2). Pieces that meet node to node are one deck whatever their layers; only the long river bridges keep apart.
  const sameDeck = (q, r) => q.b.layer === r.b.layer || (q.len < 1000 && r.len < 1000 && q.b.ends && r.b.ends);
  const near = (a, b, previous, next) => {
    if (!previous || !next) return Math.hypot(a[0]-b[0],a[1]-b[1])<.35;
    return previous===next;
  };
  const dir = (a, b) => { const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / L, (b[1] - a[1]) / L]; };
  const out = [];
  for (const q of pcs) {
    if (q.used) continue;
    q.used = true;
    let p = q.p.slice(), ends=q.b.ends||[]; const mem = [q];
    for (let grown = true; grown;) {
      grown = false;
      for (const r of pcs) {
        if (r.used) continue;
        if(!sameDeck(q, r) || r.b.foot || q.b.foot)continue;
        const nodes=r.b.ends||[];
        const cands = r.b.oneway ? [[r.p,nodes]] : [[r.p,nodes],[r.p.slice().reverse(),nodes.slice().reverse()]];
        for (const [rp,re] of cands) {
          const e = p.length - 1;
          if (near(p[e], rp[0], ends[1], re[0])) {
            const a = dir(p[e - 1], p[e]), b = dir(rp[0], rp[1]);
            if (a[0] * b[0] + a[1] * b[1] < 0.5) continue;
            p = p.concat(rp.slice(1)); ends=[ends[0],re[1]]; r.used = true; mem.push(r); grown = true; break;
          }
          if (near(rp[rp.length - 1], p[0], re[1], ends[0])) {
            const a = dir(rp[rp.length - 2], rp[rp.length - 1]), b = dir(p[0], p[1]);
            if (a[0] * b[0] + a[1] * b[1] < 0.5) continue;
            p = rp.concat(p.slice(1)); ends=[re[0],ends[1]]; r.used = true; mem.push(r); grown = true; break;
          }
        }
      }
    }
    out.push({
      p, ends, foot:q.b.foot, width:q.b.width, raised:q.b.raised, ids:mem.map(m=>m.b.id), nodes:new Set(mem.flatMap(m=>m.b.nodes||[])),
      grade:ends.map(id=>mem.map(m=>m.b.atGrade?.[m.b.ends?.indexOf(id)]).find(Boolean)||null), members: mem.map((m) => m.k), name: mem.map((m) => m.b.n).find((n) => n) || '',
      lanes: Math.max(...mem.map((m) => m.b.lanes || 2)), oneway: mem.every((m) => m.b.oneway), layer: Math.max(...mem.map((m) => m.b.layer || 1)),
    });
  }
  return out;
}

// =====================================================================
// geometry helpers (all into Tiles batches: one draw call per tile and material)
// =====================================================================
// square-section member from a to b ([x, y, z])
function beam(B, a, b, w, col, h = w) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], L = Math.hypot(dx, dy, dz); if (L < 1e-3) return;
  const d = [dx / L, dy / L, dz / L];
  let ref = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let sx = d[1] * ref[2] - d[2] * ref[1], sy = d[2] * ref[0] - d[0] * ref[2], sz = d[0] * ref[1] - d[1] * ref[0];
  const sl = Math.hypot(sx, sy, sz); sx /= sl; sy /= sl; sz /= sl;
  const ux = sy * d[2] - sz * d[1], uy = sz * d[0] - sx * d[2], uz = sx * d[1] - sy * d[0];
  const hw = w / 2, hh = h / 2;
  const c = (p, a1, a2) => [p[0] + sx * a1 + ux * a2, p[1] + sy * a1 + uy * a2, p[2] + sz * a1 + uz * a2];
  const quads = [[hw, -hh, hw, hh, [sx, sy, sz]], [-hw, hh, -hw, -hh, [-sx, -sy, -sz]], [-hw, hh, hw, hh, [ux, uy, uz]], [hw, -hh, -hw, -hh, [-ux, -uy, -uz]]];
  for (const [a1, a2, b1, b2, n] of quads) B.quad(c(a, a1, a2), c(b, a1, a2), c(b, b1, b2), c(a, b1, b2), n, null, col);
}
// vertical prism (sides only + top) centred at (x, z)
function prism(B, x, z, r, y0, y1, col, sides = 8, rot = Math.PI / 8) {
  for (let k = 0; k < sides; k++) {
    const a0 = rot + k / sides * Math.PI * 2, a1 = rot + (k + 1) / sides * Math.PI * 2, am = (a0 + a1) / 2;
    B.quad([x + Math.cos(a0) * r, y0, z + Math.sin(a0) * r], [x + Math.cos(a1) * r, y0, z + Math.sin(a1) * r], [x + Math.cos(a1) * r, y1, z + Math.sin(a1) * r], [x + Math.cos(a0) * r, y1, z + Math.sin(a0) * r], [Math.cos(am), 0, Math.sin(am)], null, col);
  }
}
// oriented box: centre, along-axis (tx, tz), half sizes (along, across, y range)
function obox(B, x, z, tx, tz, ha, hc, y0, y1, col, taperBottom = 1) {
  const lx = -tz, lz = tx;
  const P = (a, c, y, k = 1) => [x + tx * a * k + lx * c * k, y, z + tz * a * k + lz * c * k];
  const kb = taperBottom;
  const fc = [[ha, -hc, ha, hc, [tx, 0, tz]], [-ha, hc, -ha, -hc, [-tx, 0, -tz]], [-ha, hc, ha, hc, [lx, 0, lz]], [ha, -hc, -ha, -hc, [-lx, 0, -lz]]];
  for (const [a0, c0, a1, c1, n] of fc) B.quad([x + tx * a0 + lx * c0 * kb, y0, z + tz * a0 + lz * c0 * kb], [x + tx * a1 + lx * c1 * kb, y0, z + tz * a1 + lz * c1 * kb], P(a1, c1, y1), P(a0, c0, y1), n, null, col);
  B.quad(P(-ha, -hc, y1), P(ha, -hc, y1), P(ha, hc, y1), P(-ha, hc, y1), UP, null, col);
  B.quad([x - tx * ha - lx * hc * kb, y0, z - tz * ha - lz * hc * kb], [x + tx * ha - lx * hc * kb, y0, z + tz * ha - lz * hc * kb], [x + tx * ha + lx * hc * kb, y0, z + tz * ha + lz * hc * kb], [x - tx * ha + lx * hc * kb, y0, z - tz * ha + lz * hc * kb], DOWN, null, col);
}

// =====================================================================
export function buildRealBridges({ osm, index, cws, terrain, land, quality = {}, concMat, onNight, streets, wet }) {
  const T = new Tiles(500);
  const tAt = (x, z) => terrain.at(x, z);
  const lamps = [];                       // { x, y, z, nx, nz } arm toward (nx, nz)
  const signs = [];                       // { lines, x, y, z, yaw, w, h, bg }
  const ticks = [];
  const L = land, inMap = (x, z) => x > L.x0 + 60 && x < L.x1 - 120 && z > L.z0 + 60 && z < L.z1 - 60;
  const water = (x, z) => tAt(x, z) < GROUND - 1.0;
  const gpq = {};
  // over the Ganga Path corridor (either carriageway, the median between them, or the parapet)?
  const overGP = (x, z, pad = 2) => {
    const r = index.query(x, z, 30, -1, gpq);
    return !!r && r.u < PARAPET + pad && r.u > -r.c.gap[r.i] - 1;
  };
  // ---------------------------------------------------------------- decks
  // The city bake marked both ends of every bridge way 'ground'. An end that only meets other deck pieces (no street
  // vertex there) is a joint in the deck, not a landing: forcing it to the ground dipped flyovers to the road mid-span.
  const streetAt = new Set();
  for (const s of streets || []) if (!s.br) for (const [x, z] of s.pts) streetAt.add(Math.round(x) + ',' + Math.round(z));
  const nearStreet = ([x, z]) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (streetAt.has((Math.round(x) + a) + ',' + (Math.round(z) + b))) return true; return false; };
  const deckNodes = new Map();
  for (const b of osm.bridges) if (b.k === 'road' && !b.foot) for (const n of b.nodes || []) deckNodes.set(n, (deckNodes.get(n) || 0) + 1);
  const bridgeList = osm.bridges.map((b) => {
    if (b.k !== 'road' || b.foot || !b.atGrade || !b.ends) return b;
    const pts = poly(b.p), atGrade = b.atGrade.map((g, e) => g === 'ground' && deckNodes.get(b.ends[e]) > 1 && !nearStreet(e ? pts.at(-1) : pts[0]) ? null : g);
    return atGrade.some((g, e) => g !== b.atGrade[e]) ? { ...b, atGrade } : b;
  });
  const raw = chains(bridgeList);
  const decks = [], carriagewayNodes = new Set();
  const eb = cws[0];
  const ebS = (x, z) => { const r = index.query(x, z, 60, 0, {}); return r ? eb.s[r.i] : null; };
  for (const ch of raw) {
    let p = resample(ch.p, STEP);
    // keep the longest run inside the built map
    let best = [0, -1];
    for (let i = 0, a = -1; i <= p.length; i++) {
      const ok = i < p.length && inMap(p[i][0], p[i][1]);
      if (ok && a < 0) a = i;
      if (!ok && a >= 0) { if (i - 1 - a > best[1] - best[0]) best = [a, i - 1]; a = -1; }
    }
    if (best[1] <= best[0]) continue;
    const open = [best[0] > 0, best[1] < p.length - 1];
    p = p.slice(best[0], best[1] + 1);
    const len = cumul(p).at(-1);
    // a long layer-2 bridge crossing the Ganga Path is one of the two river bridges
    let kind = 'fly', crossS = null;
    for (const [x, z] of p) if (overGP(x, z, 0)) { crossS = ebS(x, z); break; }
    if (ch.layer >= 2 && len > 1200 && crossS !== null) kind = crossS < 4000 ? 'jp' : 'gs';
    else if (/atal|AIIMS–Digha/i.test(ch.name)) kind = 'atal';
    // OSM also maps stretches of the Ganga Path's own viaduct as bridge ways. Those are the carriageway,
    // which is already built: they are not decks, and whatever joins them joins the carriageway.
    // A way that leaves the carriageway and returns to it without straying far is a slip road beside it.
    let onMain = 0, beside = 0;
    for (const [x, z] of p) { if (overGP(x, z, 0)) onMain++; if (index.query(x, z, 34, -1, gpq)) beside++; }
    if (kind === 'fly' && ch.layer < 2 && onMain > p.length * 0.8) { for (const node of ch.nodes) carriagewayNodes.add(node); continue; }
    const slip = kind === 'fly' && ch.layer < 2 && beside === p.length && ch.grade[0] === 'main' && ch.grade[1] === 'main';
    // OSM tags each one-way deck of the Kacchi Dargah–Bidupur bridge lanes=6: the six lanes are the pair (3 + 3).
    // At 6 a deck was 24 m wide and swallowed the slip ramps that run beside it at Didarganj.
    const lanes = /Kacchi|Bidupur/i.test(ch.name || '') && ch.oneway && ch.lanes > 3 ? Math.ceil(ch.lanes / 2) : ch.lanes;
    const d = { foot:ch.foot, raised:ch.raised, slip, p, kind, name: ch.name, layer: ch.layer, lanes, oneway: ch.oneway, open, members: ch.members, ids:ch.ids, nodes:ch.nodes, ends:ch.ends, grade:ch.grade, br: 1, ow: ch.oneway ? 1 : 0, id: 'osm-bridge-' + ch.members.join('-') };
    // the Kacchi Dargah-Bidupur bridge is a river bridge like the two over the Ganga Path: over the water its deck stands
    // at the Gandhi Setu's height (navigation clearance on National Waterway 1), not 7.5 m over the riverbed
    d.river = kind === 'fly' && !ch.foot && /Kacchi|Bidupur/i.test(ch.name || '') && len > 1200;
    d.hwV = ch.foot ? Math.max(.8,ch.width/2) : Math.max(1, lanes) * 1.75 + (ch.oneway ? 1.75 : 2.25);
    decks.push(d);
  }
  const jp = decks.find((d) => d.kind === 'jp');
  const gsList = decks.filter((d) => d.kind === 'gs');
  // northbound / southbound Gandhi Setu by which end is in the city (south)
  for (const d of gsList) d.tag = d.p[0][0] < d.p.at(-1)[0] ? 'gsN' : 'gsS';
  // the Atal Path elevated corridor (the long layer-2 pair): southbound starts at Digha
  for (const d of decks) if (d.kind === 'atal' && d.layer >= 2 && cumul(d.p).at(-1) > 2000) d.tag = d.p[0][0] > d.p.at(-1)[0] ? 'atalS' : 'atalN';
  if (jp) jp.tag = 'jp';

  for(const d of decks){
    d.s=cumul(d.p);d.len=d.s.at(-1);d.step=d.len/(d.p.length-1);
  }

  // ---------------------------------------------------------------- height profiles
  const mainHeight = (x, z) => {
    const q = index.query(x, z, 25, -1, {});
    return q ? q.c.elevation(q.i, q.along) : 0;
  };
  const rampNodes = new Set((osm.road.links || []).filter(l => l.embankment).flatMap(l => l.nodes || []).filter(n => n != null));
  const endY = (d, e) => {
    if (d.open[e]) return null;
    const [x, z] = e ? d.p.at(-1) : d.p[0];
    if (d.grade[e]==='main') return mainHeight(x, z);
    const c = land.classAt(x, z);
    if (d.kind === 'jp' || d.kind === 'gs') { if (c === 1 || c === 2 || water(x, z)) return null; }
    // a bridge that starts at a junction beside the Ganga Path (JP Setu at Digha) starts on the raised ground of
    // that junction, not down on the floodplain: otherwise the ramps meeting it fall 10 m in 40 m
    const raised=()=>{
      const q=index.query(x,z,90,-1,{});
      if(!q)return tAt(x,z);
      const off=Math.max(0,Math.abs(q.u)-PARAPET-12);
      return Math.max(tAt(x,z),q.c.elevation(q.i,q.along)-0.06*off);
    };
    // a deck that runs on into an earth-bank ramp (the Digha Flyover into its roundabout) keeps its flyover height
    // there; the ramp takes the climb
    if(rampNodes.has(d.ends?.[e]))return null;
    if(d.grade[e]==='ground'){
      // A surface-street node below the viaduct stays at street elevation.
      // Only an actual earth embankment can raise a ground approach.
      const near=index.query(x,z,36,-1,{});
      if(!near || near.c.b[near.i]===1)return tAt(x,z);
      const edge=PARAPET+.15, distance=Math.abs(near.u);
      const level=near.c.elevation(near.i,near.along);
      return Math.max(tAt(x,z),level-Math.max(0,distance-edge)*.5);
    }
    return (d.kind==='jp'||d.kind==='gs')&&d.p.length>250?raised():null;
  };
  // Two decks that cross without sharing a node must stack with a 5.5 m clearance (IRC SP:90) under the upper
  // deck's slab. The upper one is whichever can stand higher at the crossing within its grades. That is not always
  // the OSM layer: the Bailey Road Flyover (layer 2) comes down to grade 50 m past Atal Path (layer 1) and merges
  // with an at-grade slip there, so it cannot pass 13 m above it. Wikipedia describes the Bailey Road elevated
  // section as running "from Bihar Museum to Atal Path", which agrees with OSM's topology but not with the layer tag.
  // The lower deck is capped beneath the upper; if it cannot go low enough, the upper rises as far as its own
  // ends allow. Over the crossing the upper deck is a solid slab (d.overDeck), with no box girder below it.
  function separateCrossings(list) {
    const SEP = 5.5 + 1.0 + 1.6;     // clearance + slab depth + room the vertical curves take back
    const box = d => { let a = 1e9, b = -1e9, c = 1e9, e = -1e9; for (const [x, z] of d.p) { a = Math.min(a, x); b = Math.max(b, x); c = Math.min(c, z); e = Math.max(e, z); } return [a, b, c, e]; };
    const B = list.map(box), at = (d, s) => { const i = Math.min(d.p.length - 2, Math.max(0, d.s.findIndex(v => v > s) - 1)); const t = (s - d.s[i]) / ((d.s[i + 1] - d.s[i]) || 1); return d.y[i] + (d.y[i + 1] - d.y[i]) * clamp(t, 0, 1); };
    const hits = [];
    for (let a = 0; a < list.length; a++) for (let b = a + 1; b < list.length; b++) {
      const A = list[a], C = list[b], ba = B[a], bb = B[b];
      if (ba[1] < bb[0] || bb[1] < ba[0] || ba[3] < bb[2] || bb[3] < ba[2]) continue;
      const shared = new Set(A.nodes || []); if ([...(C.nodes || [])].some(n => shared.has(n))) continue;
      for (let i = 0; i + 1 < A.p.length; i++) for (let j = 0; j + 1 < C.p.length; j++) {
        const [ax, az] = A.p[i], [bx, bz] = A.p[i + 1], [cx, cz] = C.p[j], [dx, dz] = C.p[j + 1];
        const rx = bx - ax, rz = bz - az, qx = dx - cx, qz = dz - cz, den = rx * qz - rz * qx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - ax) * qz - (cz - az) * qx) / den, u = ((cx - ax) * rz - (cz - az) * rx) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        hits.push([A, A.s[i] + (A.s[i + 1] - A.s[i]) * t, C, C.s[j] + (C.s[j + 1] - C.s[j]) * u, ax + rx * t, az + rz * t]);
      }
    }
    for (const [A, sa, C, sc, x, z] of hits) {
      const ya = at(A, sa), yc = at(C, sc);
      if (Math.abs(ya - yc) >= SEP) continue;
      const [U, su, L, sl] = ya >= yc ? [A, sa, C, sc] : [C, sc, A, sa];
      const g = tAt(x, z), cap = Math.max(g, at(U, su) - SEP);
      for (let i = 0; i < L.p.length; i++) L.y[i] = Math.max(tAt(...L.p[i]), Math.min(L.y[i], cap + L.G * Math.abs(L.s[i] - sl)));
      const need = at(L, sl) + SEP;
      // a short interchange ramp may steepen to 7.5% to clear the deck it crosses (urban flyover ramps in India run
      // 1 in 15 to 1 in 30); the extra grade is spent only on this deck
      let G = U.G;
      for (const [e, dist] of [[U.e[0], su], [U.e[1], U.len - su]]) if (e !== null && dist > 1) G = Math.max(G, Math.min(0.075, (need - e) / dist));
      for (let i = 0; i < U.p.length; i++) {
        let v = Math.max(U.y[i], need - G * Math.abs(U.s[i] - su));
        if (U.e[0] !== null) v = Math.min(v, U.e[0] + G * U.s[i]);
        if (U.e[1] !== null) v = Math.min(v, U.e[1] + G * (U.len - U.s[i]));
        U.y[i] = v;
      }
      (U.overDeck ||= []).push(su);
    }
  }
  for (const d of decks) {
    const n = d.p.length, y = new Float64Array(n), G = d.kind === 'jp' || d.kind === 'gs' || d.river ? 0.04 : 0.06;
    if (d.foot && d.raised?.some(Boolean)){
      const end=(e)=>tAt(...(e?d.p.at(-1):d.p[0]))+(d.raised[e]?FLY:0);
      const a=end(0),b=end(1);
      d.y=Float64Array.from(d.s,s=>a+(b-a)*s/d.len);
      continue;
    }
    if (d.slip) { d.y = Float64Array.from(d.p, ([x, z]) => mainHeight(x, z)); continue; }
    for (let i = 0; i < n; i++) {
      const [x, z] = d.p[i];
      let t = d.kind === 'jp' ? JP_H : d.kind === 'gs' ? GS_H : tAt(x, z) + (d.layer >= 2 ? 9 : FLY);
      if (overGP(x, z, 4)) t = Math.max(t, d.kind === 'jp' ? JP_H : CROSS);
      if (d.river && (water(x, z) || land.classAt(x, z) === 1 || land.classAt(x, z) === 2)) t = Math.max(t, GS_H);
      y[i] = t;
    }
    // humps over the Ganga Path get approach grades
    for (let i = 1; i < n; i++) y[i] = Math.max(y[i], y[i - 1] - G * (d.s[i] - d.s[i - 1]));
    for (let i = n - 2; i >= 0; i--) y[i] = Math.max(y[i], y[i + 1] - G * (d.s[i + 1] - d.s[i]));
    const e0 = endY(d, 0), e1 = endY(d, 1);
    for (let i = 0; i < n; i++) {
      if (e0 !== null) y[i] = clamp(y[i], e0 - G * d.s[i], e0 + G * d.s[i]);
      if (e1 !== null) y[i] = clamp(y[i], e1 - G * (d.len - d.s[i]), e1 + G * (d.len - d.s[i]));
    }
    d.y = y; d.G = G; d.e = [e0, e1];
  }
  separateCrossings(decks.filter(d => !d.foot && !d.slip && d.G));
  for (const d of decks) {
    if (!d.G) continue;
    const n = d.p.length, y = d.y;
    // vertical curves
    for (let pass = 0; pass < 2; pass++) {
      const src = Float64Array.from(y);
      for (let i = 1; i < n - 1; i++) { const w = Math.min(7, i, n - 1 - i); let s = 0; for (let k = -w; k <= w; k++) s += src[i + k]; y[i] = s / (2 * w + 1); }
    }
    d.y = y;
  }
  for (const d of decks) {
    d.hw = d.hwV - BAR - .05;
    d.endConnected=d.grade.map(Boolean);
  }
  const byNode=new Map();
  for(const d of decks)for(const node of d.nodes){
    if(!byNode.has(node))byNode.set(node,[]);
    byNode.get(node).push(d);
  }
  const bridgeHeight=(x,z,node)=>{
    if(carriagewayNodes.has(node))return mainHeight(x,z);
    let best=5,y=null;
    for(const d of byNode.get(node)||[]){
      const q=deckNearest(d,x,z);
      if(q.d<best){best=q.d;y=pointAt(d,q.s).y;}
    }
    return y;
  };
  // A slip road that leaves a deck (the Kacchi Dargah bridge ramps at Didarganj) runs beside it as an extra lane at
  // deck level until it is clear of the deck's edge, and only then climbs or falls. OSM puts one vertex 50-100 m
  // along it, so the straight fall from the deck started at the fork and the ramp sank up to 1.9 m under the
  // deck's crash barrier while still beside it: add vertices along that stretch and pin them to the deck.
  const besideDeck=(r)=>{
    if(!r.br||r.streetKey||!r.joins?.length)return r;
    let pts=[];for(let i=0;i<r.p.length;i+=2)pts.push({x:r.p[i],z:r.p[i+1],node:r.nodes?.[i/2],old:i/2});
    const last=pts.length-1, linkHw=Math.max(1,r.lanes)*1.75+1.75, pins=[];
    let changed=false;
    for(const e of [0,last]){
      if(!r.joins.some(([i,t])=>i===e&&t==='bridge'))continue;
      const ds=byNode.get(r.nodes?.[e])||[];
      if(!ds.length)continue;
      const end=pts[e===0?0:pts.length-1], d=ds.reduce((a,b)=>deckNearest(a,end.x,end.z).d<=deckNearest(b,end.x,end.z).d?a:b);
      if(e===last)pts.reverse();
      const clear=(x,z)=>deckNearest(d,x,z).d-d.hwV-linkHw;
      const out=[pts[0]];let done=false;
      for(let i=0;i+1<pts.length;i++){
        const a=pts[i],b=pts[i+1],L=Math.hypot(b.x-a.x,b.z-a.z);
        if(!done)for(let t=6;t<L-3;t+=6){
          const x=a.x+(b.x-a.x)*t/L,z=a.z+(b.z-a.z)*t/L;
          out.push({x,z,node:`${r.id}:${e}:${out.length}`,old:-1,pin:true});
          if(clear(x,z)>1){done=true;break;}
        }
        if(!done&&clear(b.x,b.z)>1)done=true;
        out.push(done?b:{...b,pin:true});
      }
      if(out.some(q=>q.pin&&q.old<0))changed=true;
      pts=out;
      if(e===last)pts.reverse();
      // the end itself is the join; the last pinned point before the fall keeps the deck height too
      for(const q of pts)if(q.pin){const n=deckNearest(d,q.x,q.z);q.pinY=pointAt(d,n.s).y;}
    }
    if(!changed)return r;
    const map=new Map();pts.forEach((q,k)=>{if(q.old>=0)map.set(q.old,k);});
    pts.forEach((q,k)=>{if(q.pinY!==undefined)pins.push([k,q.pinY]);});
    return {...r,p:pts.flatMap(q=>[q.x,q.z]),nodes:pts.map(q=>q.node),joins:r.joins.map(([i,t])=>[map.get(i),t]),pins};
  };
  // The same for a ramp that leaves the Ganga Path itself: OSM's first vertex after the join can be 40-60 m on, so the
  // fall started at the gore and the ramp was up to 1.6 m under the carriageway it still overlapped (a step where the
  // car came off the asphalt). It stays at carriageway level until its centre is clear of the carriageway edge.
  const besideMain=(r)=>{
    // (a bridge link too: the Gai Ghat flyover ramp 1393755915 met the carriageway 0.6 m low and the parapet stayed shut)
    if(r.marked||!r.joins?.some(([,t])=>t==="main"))return r;
    let pts=[];for(let i=0;i<r.p.length;i+=2)pts.push({x:r.p[i],z:r.p[i+1],node:r.nodes?.[i/2],old:i/2});
    const last=pts.length-1,q={};
    const onMain=(x,z)=>{const m=index.query(x,z,40,-1,q);if(!m)return false;const g=m.c.gap[m.i];return m.u<=CW_OUT+0.6&&m.u>=(g>14?CW_IN-0.6:-g);};
    let changed=false;
    for(const e of [0,last]){
      if(!r.joins.some(([i,t])=>i===e&&t==='main'))continue;
      if(e===last)pts.reverse();
      const out=[pts[0]];let done=false,run=0;
      for(let i=0;i+1<pts.length;i++){
        const a=pts[i],b=pts[i+1],L=Math.hypot(b.x-a.x,b.z-a.z);
        if(!done)for(let t=5;t<L-2.5;t+=5){
          const x=a.x+(b.x-a.x)*t/L,z=a.z+(b.z-a.z)*t/L;
          if(!onMain(x,z)||run+t>120){done=true;break;}
          out.push({x,z,node:`${r.id}:m${e}:${out.length}`,old:-1,pin:true});
        }
        run+=L;
        if(!done&&(!onMain(b.x,b.z)||run>120))done=true;
        out.push(done?b:{...b,pin:true});
      }
      if(out.some(p=>p.pin))changed=true;
      pts=out;
      if(e===last)pts.reverse();
    }
    if(!changed)return r;
    const map=new Map();pts.forEach((p,k)=>{if(p.old>=0)map.set(p.old,k);});
    const pins=[...(r.pins||[])];
    pts.forEach((p,k)=>{if(p.pin&&!(p.old>=0&&r.joins.some(([i])=>i===p.old)))pins.push([k,mainHeight(p.x,p.z)]);});
    return {...r,p:pts.flatMap(p=>[p.x,p.z]),nodes:pts.map(p=>p.node),joins:r.joins.map(([i,t])=>[map.get(i),t]),pins};
  };
  const decode=(records)=>decodeLinks(records,tAt,bridgeHeight,mainHeight,(x,z)=>overGP(x,z,0)?mainHeight(x,z):null);
  let records=(osm.road.links||[]).map(besideMain).map(besideDeck), links=decode(records);
  // A short joinless way between the bends of two ramps (the Kangan Ghat down and up ramps, where they turn back on
  // themselves beside each other): the three ribbons overlap there, and the fitted profiles left them up to 0.3 m
  // apart, so a car on one sank under another. The connector and both bends within 14 m of it are held at one level.
  {
    const at=new Map();
    links.forEach((l,li)=>l.nodeIds.forEach((id,k)=>{if(id!=null&&k>0&&k<l.p.length-1)at.set(id,[li,k]);}));
    const extra=new Map();
    links.forEach((c,ci)=>{
      if(c.joins.length||c.br||c.s.at(-1)>30)return;
      const ends=[c.nodeIds[0],c.nodeIds.at(-1)].map(id=>at.get(id));
      if(ends.some(e=>!e||e[0]===ci)||ends[0][0]===ends[1][0])return;
      const y=(links[ends[0][0]].y[ends[0][1]]+links[ends[1][0]].y[ends[1][1]])/2;
      const pin=(li,k)=>{if(!extra.has(li))extra.set(li,[]);extra.get(li).push([k,y]);};
      pin(ci,0);pin(ci,c.p.length-1);
      for(const [li,k] of ends){const l=links[li];l.s.forEach((s,j)=>{if(Math.abs(s-l.s[k])<=14&&!l.joins.some(([i])=>i===j))pin(li,j);});}
    });
    if(extra.size){records=records.map((r,i)=>extra.has(i)?{...r,pins:[...(r.pins||[]),...extra.get(i)]}:r);links=decode(records);}
  }
  const linkIndex=new LinkIndex([...links,...decks]);
  const embankmentEnds = new Set(links.filter(link => link.embankment)
    .flatMap(link => [link.nodeIds[0], link.nodeIds.at(-1)]));
  const network=roadNetwork(index,linkIndex,streets,tAt);

  // ---------------------------------------------------------------- materials
  const deckMat = RX.asphaltLook({ mode: 'deck', wet, low: quality.low });   // [rx-road] markings drawn in the shader from uv + vertex colour
  const steelMat = pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.45 }), A.tex.concrete, 4, { k: 0.18, wall: true });
  const cAsph = new THREE.Color(0x1d1d1e), cWhite = new THREE.Color(0xd8d6cf), cYel = new THREE.Color(0xd9b545);
  const cBar = new THREE.Color(0xc9c4b8), cSlab = new THREE.Color(0xb4afa4), cGird = new THREE.Color(0xa9a397), cPier = new THREE.Color(0xa29c90), cDark = new THREE.Color(0x8a857b), cFoot = new THREE.Color(0x837d70);
  const cSteel = new THREE.Color(0x6a7177), cSteelGS = new THREE.Color(0x9aa2a7), cRail = new THREE.Color(0x3a3836), cPlate = new THREE.Color(0x55595c), cWire = new THREE.Color(0x3c3a36);

  // ---------------------------------------------------------------- frames
  const frames = (d) => d.p.map(([x, z], i) => {
    const a = d.p[Math.max(0, i - 1)], b = d.p[Math.min(d.p.length - 1, i + 1)], Lt = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const tx = (b[0] - a[0]) / Lt, tz = (b[1] - a[1]) / Lt;
    return { x, z, y: d.y[i], s: d.s[i], tx, tz, lx: -tz, lz: tx };
  });
  const at = (f, u, v) => [f.x + f.lx * u, f.y + v, f.z + f.lz * u];
  const atY = (f, u, y) => [f.x + f.lx * u, y, f.z + f.lz * u];
  const latN = (f, sg) => [f.lx * sg, 0, f.lz * sg];

  // river sections (steel trusses) per deck: s range over water, extended to the banks
  const riverRange = (d) => {
    let a = null, b = null;
    for (let i = 0; i < d.p.length; i++) if (water(d.p[i][0], d.p[i][1])) { if (a === null) a = d.s[i]; b = d.s[i]; }
    return a === null ? null : [a, b];
  };

  // ---------------------------------------------------------------- deck sweep
  const barGap = (d,s,side) => {
    if ((s < 5 && d.endConnected[0] && !embankmentEnds.has(d.ends[0]))
      || (d.len - s < 5 && d.endConnected[1] && !embankmentEnds.has(d.ends[1]))) return true;
    const q=pointAt(d,s), x=q.x-q.tz*side*d.hwV,z=q.z+q.tx*side*d.hwV;
    if (d.slip && overGP(x, z, 0)) return true;
    return linkIndex.levelAt(x,z,q.y,-.1,d,.55,l=>sharesRoadNode(l,d));
  };
  const underDeckLamps = [];
  const bearingColor = cPier.clone().multiplyScalar(FLYOVER_AO);
  function sweep(d) {
    const F = frames(d), hw = d.hwV, n = F.length;
    const two = !d.oneway, lanesN = Math.max(1, d.lanes || 2);
    const bailey = /Bailey Road/i.test(d.name);
    const truss = d.truss || null;     // [s0, s1] of a steel truss span section (no concrete girder there)
    for (let i = 0; i + 1 < n; i++) {
      const a = F[i], b = F[i + 1], mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, sm = (a.s + b.s) / 2;
      const D = T.get(mx, mz, 'deck'), C = T.get(mx, mz, 'conc');
      if(d.foot){
        // Walk physics uses the continuous stair pitch. Draw individual treads
        // on that pitch and keep all of the carriageway below the span clear.
        const count=d.foot==='steps'?Math.max(1,Math.round(Math.abs(b.y-a.y)/.16)):1;
        const frame=t=>({...a,x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,y:a.y+(b.y-a.y)*t});
        for(let j=0;j<count;j++){
          const p=frame(j/count),q=frame((j+1)/count);
          const y=d.foot==='steps'?(p.y+q.y)/2:p.y;
          const h=d.foot==='steps'?y:q.y;
          C.quad(atY(p,-hw,y),atY(p,hw,y),atY(q,hw,h),atY(q,-hw,h),UP,null,cSlab);
          if(count>1)C.quad(atY(q,-hw,y),atY(q,hw,y),atY(q,hw,y+(b.y-a.y)/count),atY(q,-hw,y+(b.y-a.y)/count),[a.tx,0,a.tz],null,cSlab);
        }
        for(const side of [-1,1]){
          const u=side*hw;
          C.quad(at(a,u,.95),at(b,u,.95),at(b,u,1.02),at(a,u,1.02),latN(a,side),null,cBar);
          C.quad(at(a,u,-.18),at(b,u,-.18),at(b,u,.03),at(a,u,.03),latN(a,side),null,cSlab);
          const postEdge=frame(Math.min(1,.05/(b.s-a.s)));
          C.quad(at(a,u,0),at(a,u,1),at(postEdge,u,1),at(postEdge,u,0),latN(a,side),null,cBar);
        }
        C.quad(at(a,-hw,-.18),at(b,-hw,-.18),at(b,hw,-.18),at(a,hw,-.18),DOWN,null,cSlab);
        continue;
      }
      const e = hw - BAR;
      // [rx-road] uv = (lateral m, s m), colour = (half width / 16, two-way, lanes / 8): edge lines, the double yellow
      // centre line and lane dashes are drawn (worn) by asphaltLook instead of as separate quads
      // a slip road shares the carriageway's surface where the two overlap
      if (!(d.slip && overGP(mx, mz, -1.5))) D.quad(at(a, -e, 0.03), at(a, e, 0.03), at(b, e, 0.03), at(b, -e, 0.03), UP, [[-e, a.s], [e, a.s], [e, b.s], [-e, b.s]], new THREE.Color(e / 16, two ? 1 : 0, lanesN / 8));
      // New Jersey barriers
      for (const sg of [-1, 1]) {
        if (barGap(d, sm, sg)) { C.quad(at(a, sg * hw, 0), at(b, sg * hw, 0), at(b, sg * hw, -0.62), at(a, sg * hw, -0.62), latN(a, sg), null, cSlab); continue; }
        const pr = [[hw - 0.42, 0], [hw - 0.2, 0.32], [hw - 0.15, 1.0], [hw, 1.0], [hw, -0.62]];
        for (let k = 0; k + 1 < pr.length; k++) {
          const [u0, v0] = pr[k], [u1, v1] = pr[k + 1], nu = -(v1 - v0), nv = u1 - u0;
          const uv = bailey && (k === 0 || k === 1)
            ? [[2, a.s], [2, b.s], [2, b.s], [2, a.s]]
            : [[3, a.s], [3, b.s], [3, b.s], [3, a.s]];
          C.quad(at(a, sg * u0, v0), at(b, sg * u0, v0), at(b, sg * u1, v1), at(a, sg * u1, v1), [a.lx * nu * sg, nv, a.lz * nu * sg], uv, k === 3 ? cDark : cBar);   // [rx-road] uv: grimy base
        }
      }
      // slab underside; over another deck a solid 1 m slab with no girder below (separateCrossings)
      const overD = d.overDeck && d.overDeck.some(s => Math.abs(sm - s) < 16);
      if (overD) {
        for (const sg of [-1, 1]) C.quad(at(a, sg * hw, -0.62), at(b, sg * hw, -0.62), at(b, sg * hw, -1.0), at(a, sg * hw, -1.0), latN(a, sg), null, cSlab);
        C.quad(at(a, -hw, -1.0), at(a, hw, -1.0), at(b, hw, -1.0), at(b, -hw, -1.0), DOWN, null, cSlab);
        continue;
      }
      C.quad(at(a, -hw, -0.62), at(a, hw, -0.62), at(b, hw, -0.62), at(b, -hw, -0.62), DOWN, null, cSlab);
      // below the slab: ramp walls near the ground, a box girder on the approaches, nothing under a steel truss
      const ga = tAt(a.x, a.z), gb = tAt(b.x, b.z), clear = Math.min(a.y - ga, b.y - gb);
      const inTruss = truss && sm > truss[0] && sm < truss[1];
      if (clear < 3.2 && network.check(mx, mz, hw, (ga + gb) / 2 + 0.1, (a.y + b.y) / 2 - 0.62, d)) {
        for (const sg of [-1, 1]) C.quad(at(a, sg * hw, -0.62), at(b, sg * hw, -0.62), atY(b, sg * hw, gb - 0.4), atY(a, sg * hw, ga - 0.4), latN(a, sg), null, cGird);
      } else if (!inTruss) {
        const gw = d.kind === 'jp' || d.kind === 'gs' ? 0.72 : 0.66, gb2 = d.kind === 'jp' ? 0.42 : 0.4, gd = d.kind === 'jp' ? -2.4 : -2.2;
        for (const sg of [-1, 1]) C.quad(at(a, sg * hw * gw, -0.62), at(b, sg * hw * gw, -0.62), at(b, sg * hw * gb2, gd), at(a, sg * hw * gb2, gd), [a.lx * sg, -0.6, a.lz * sg], null, cGird);
        C.quad(at(a, -hw * gb2, gd), at(a, hw * gb2, gd), at(b, hw * gb2, gd), at(b, -hw * gb2, gd), DOWN, null, cGird);
      }
    }
    if(d.foot)return;
    // piers every ~30 m on the approaches and flyovers
    const span = d.kind === 'jp' || d.kind === 'gs' ? 34 : 30;
    let next = span * 0.6;
    for (let i = 0; i < n; i++) {
      const f = F[i]; if (f.s < next) continue;
      next = f.s + span;
      if (truss && f.s > truss[0] - 8 && f.s < truss[1] + 8) continue;
      if (d.overDeck && d.overDeck.some(s => Math.abs(f.s - s) < 18)) continue;   // the deck below is in the way
      const g = tAt(f.x, f.z), top = f.y - (d.kind === 'jp' ? 2.4 : 2.2);
      if (top - g < 2.2) continue;
      const capWidth = hw * (d.kind === 'gs' ? 0.95 : 0.82);
      const cap = [-1, -0.5, 0, 0.5, 1].map(side => ({
        x: f.x + f.lx * side * capWidth, z: f.z + f.lz * side * capWidth,
        r: Math.hypot(1.4, capWidth * 0.25), bottom: top - (bailey ? 1.7 : 1), top,
      }));
      if(!network.support(f.x,f.z,d.kind==='gs'?Math.hypot(1.1,hw*.78):1.5,g-.5,top-1,d,cap))continue;
      const C = T.get(f.x, f.z, 'conc');
      if (d.kind === 'gs') {   // the old Setu: wall piers
        obox(C, f.x, f.z, f.tx, f.tz, 1.1, hw * 0.78, g - 0.5, top - 0.9, cPier);
        obox(C, f.x, f.z, f.tx, f.tz, 1.4, hw * 0.95, top - 0.9, top, cPier);
      } else if (bailey) {
        const yaw = Math.atan2(f.lx, f.lz);
        // Under-deck lights borrow the existing scene light slots and the road shader.
        if (top - g > 4.1) underDeckLamps.push([f.x + f.lx * 2.1, top - .17, f.z + f.lz * 2.1, .32, g]);
        pier(C, f.x, f.z, yaw, g - .5, top - .2, cGird, cPier,
          { height: 1.5, cap: capWidth, neck: .97, r: .93, depth: 1, pads: capWidth * .65 });
      } else {                 // round column + hammerhead cap
        prism(C, f.x, f.z, d.kind === 'jp' ? 1.35 : 0.95, g - 0.5, top - 1.0, cPier, 10);
        obox(C, f.x, f.z, f.tx, f.tz, 1.0, hw * 0.82, top - 1.0, top, bearingColor, 0.35);
      }
      if (water(f.x, f.z)) prism(C, f.x, f.z, 2.4, WATER_Y - 1.5, WATER_Y + 0.7, cFoot, 12);
    }
    // lamps on the barriers, alternating sides
    for (let s = 18, k = 0; s < d.len - 10; s += 38, k++) {
      const q = pointAt(d, s), sg = k % 2 ? 1 : -1;
      if (q.y - tAt(q.x, q.z) < 1.5 && d.kind !== 'jp') continue;
      if (barGap(d, s, sg)) continue;
      const x = q.x - q.tz * sg * (hw - 0.2), z = q.z + q.tx * sg * (hw - 0.2);
      if (network.check(x, z, 0.2, q.y + 1.0, q.y + 10.1, d)) {
        lamps.push({ x, y: q.y + 1.0, deckY: q.y, z, nx: q.tz * sg, nz: -q.tx * sg });
      }
    }
    // barricade where the deck runs off the built map (and at a dead end in the air)
    for (const e of [0, 1]) if (d.open[e] || (d.kind === 'gs' && e === (d.tag === 'gsN' ? 1 : 0))) {
      const q = pointAt(d, e ? d.len - 1.2 : 1.2), B = T.get(q.x, q.z, 'conc');
      for (let u = -hw + 0.8; u < hw; u += 1.6) obox(B, q.x - q.tz * u, q.z + q.tx * u, q.tx, q.tz, 0.25, 0.7, q.y, q.y + 0.9, (Math.round(u / 1.6) & 1) ? new THREE.Color(0xf0f0f0) : new THREE.Color(0xc02020));
    }
    return F;
  }

  // ---------------------------------------------------------------- J.P. Setu: steel truss + railway
  const rail = { tracks: [], length: 0 };
  let trainGroup = null;
  if (jp) {
    const cr = (() => { for (let i = 0; i < jp.p.length; i++) if (overGP(jp.p[i][0], jp.p[i][1], 0)) return jp.s[i]; return 600; })();
    jp.crossS = cr;
    const YT = JP_H - 0.9, YB = YT - 9.6, RAIL_Y = YB + 0.55, HT = 5.15;
    const mapped = osm.jpRail?.map(ways => mappedTrack(ways, tAt, RAIL_Y, land.x1 - 35)).filter(Boolean) || [];
    const crossing = mapped[0];
    const locate = (distance) => {
      const p = trainPose(crossing, distance);
      return deckNearest(jp, p.x, p.z).s;
    };
    const X0 = crossing ? locate(crossing.trussStart) : cr + 26;
    const X1 = crossing ? locate(crossing.trussEnd) : X0 + Math.floor((jp.len - X0) / 123) * 123;
    const NSP = Math.max(1, Math.round((X1 - X0) / 123)), SPAN = (X1 - X0) / NSP;
    jp.truss = [X0, X1];
    jp.railY = RAIL_Y;
    sweep(jp);
    for (let k = 0; k < NSP; k++) {
      const qa = pointAt(jp, X0 + k * SPAN + 0.6), qb = pointAt(jp, X0 + (k + 1) * SPAN - 0.6);
      const S = T.get((qa.x + qb.x) / 2, (qa.z + qb.z) / 2, 'steel');
      const dx = qb.x - qa.x, dz = qb.z - qa.z, Ls = Math.hypot(dx, dz), tx = dx / Ls, tz = dz / Ls, lx = -tz, lz = tx, P = 12, pl = Ls / P;
      const pt = (t, u, y) => [qa.x + tx * t + lx * u, y, qa.z + tz * t + lz * u];
      for (const u of [-HT, HT]) {
        beam(S, pt(0, u, YB), pt(Ls, u, YB), 0.85, cSteel, 0.7);
        beam(S, pt(pl, u, YT), pt(Ls - pl, u, YT), 0.85, cSteel, 0.75);
        beam(S, pt(0, u, YB), pt(pl, u, YT), 0.8, cSteel);
        beam(S, pt(Ls, u, YB), pt(Ls - pl, u, YT), 0.8, cSteel);
        for (let i = 1; i < P - 1; i++) {
          const ta = i * pl, tb = ta + pl;
          if (i % 2) beam(S, pt(ta, u, YT), pt(tb, u, YB), 0.45, cSteel); else beam(S, pt(ta, u, YB), pt(tb, u, YT), 0.45, cSteel);
          beam(S, pt(ta, u, YB), pt(ta, u, YT), 0.3, cSteel);
        }
        beam(S, pt(Ls - pl, u, YB), pt(Ls - pl, u, YT), 0.3, cSteel);
      }
      for (let i = 0; i <= P; i++) {
        const t = i * pl;
        beam(S, pt(t, -HT, YT), pt(t, HT, YT), 0.55, cSteel);                 // deck cross girders
        beam(S, pt(t, -HT, YB), pt(t, HT, YB), 0.6, cSteel);                  // floor beams
        if (i < P && i % 2 === 0) { beam(S, pt(t, -HT + 0.3, RAIL_Y + 6.2), pt(t, 0.2, RAIL_Y + 6.2), 0.12, cSteelGS); beam(S, pt(t, 0, RAIL_Y + 5.2), pt(t, 0, RAIL_Y + 6.2), 0.08, cSteelGS); }
      }
      // rail deck plate, rails, inspection walkway, contact + catenary wires
      S.quad(pt(0, -4.7, YB + 0.42), pt(0, 4.7, YB + 0.42), pt(Ls, 4.7, YB + 0.42), pt(Ls, -4.7, YB + 0.42), UP, null, cPlate);
      S.quad(pt(0, -4.7, YB + 0.05), pt(Ls, -4.7, YB + 0.05), pt(Ls, 4.7, YB + 0.05), pt(0, 4.7, YB + 0.05), DOWN, null, cPlate);
      if (!crossing) for (const r of [-0.838, 0.838]) beam(S, pt(0, r, RAIL_Y), pt(Ls, r, RAIL_Y), 0.1, cRail, 0.16);
    }
    // twin-column piers on well foundations at every truss support
    for (let k = 0; k <= NSP; k++) {
      const q = pointAt(jp, X0 + k * SPAN), g = tAt(q.x, q.z), top = YB - 1.9, C = T.get(q.x, q.z, 'conc');
      const cap=[-1,1].map(side=>({x:q.x-q.tz*side*4.3,z:q.z+q.tx*side*4.3,r:1.8,bottom:g-.5,top}));
      if(!network.support(q.x,q.z,1.8,top,top+1.6,jp,cap))continue;
      for (const u of [-4.3, 4.3]) prism(C, q.x - q.tz * u, q.z + q.tx * u, 1.6, g - 0.5, top, cPier, 12);
      obox(C, q.x, q.z, q.tx, q.tz, 1.8, 6.2, top, top + 1.6, cPier);
      if (water(q.x, q.z)) obox(C, q.x, q.z, q.tx, q.tz, 3.6, 7.6, WATER_Y - 1.5, WATER_Y + 1.0, cFoot);
    }
    rail.tracks = mapped;
    rail.length = crossing?.length || 0;
    const ballast = new THREE.Color(0x666051);
    for (const track of rail.tracks) {
      const { points, heights, distance, kinds } = track;
      const frames = roadFrame(points);
      const at = (i, offset, y) => [points[i][0] + frames[i][0] * offset,
        heights[i] + y, points[i][1] + frames[i][1] * offset];
      let nextPier = 18, nextWire = 0;
      for (let i = 0; i < kinds.length; i++) {
        const j = i + 1, [ax, az] = points[i], [bx, bz] = points[j];
        const length = distance[j] - distance[i], s = distance[i], kind = kinds[i];
        const mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
        const S = T.get(mx, mz, 'steel'), C = T.get(mx, mz, 'conc');
        const ga = tAt(ax, az), gb = tAt(bx, bz), clearance = heights[i] - ga;
        const elevated = kind === 'viaduct';
        if (kind !== 'truss') {
          const hw = 1.98, bottom = elevated ? -1.28 : -0.18;
          const canFill = !elevated && clearance > 0.45 &&
            network.check(mx, mz, hw + 0.7, (ga + gb) * 0.5, (heights[i] + heights[j]) * 0.5 - 0.2);
          C.quad(at(i, -hw, -0.16), at(i, hw, -0.16), at(j, hw, -0.16), at(j, -hw, -0.16),
            UP, null, elevated ? cSlab : ballast);
          for (const side of [-1, 1]) {
            const top = elevated ? 0.64 : -0.15;
            const foot = (k, ground) => at(k, side * (hw + (canFill ? Math.min(8, 1.5 * (heights[k] - ground)) : 0)),
              canFill ? ground - heights[k] - 0.15 : bottom);
            C.quad(at(i, side * hw, top), at(j, side * hw, top), foot(j, gb), foot(i, ga),
              [frames[i][0] * side, 0, frames[i][1] * side], null, elevated ? cGird : ballast);
            if (elevated) C.quad(at(i, side * hw, top), at(j, side * hw, top),
              at(j, side * (hw - 0.16), top), at(i, side * (hw - 0.16), top), UP, null, cBar);
          }
          if (elevated) {
            C.quad(at(i, -hw, bottom), at(i, hw, bottom), at(j, hw, bottom), at(j, -hw, bottom), DOWN, null, cDark);
            if (s >= nextPier && clearance > 2.6) {
              nextPier = s + 28;
              if (network.support(ax, az, 1.55, ga - 0.4, heights[i] + bottom)) {
                obox(C, ax, az, (bx - ax) / length, (bz - az) / length, 0.75, 1.3, ga - 0.4, heights[i] + bottom, cPier);
              }
            }
          }
        }
        for (const offset of [-0.838, 0.838]) beam(S, at(i, offset, 0), at(j, offset, 0), 0.09, cRail, 0.15);
        beam(S, at(i, 0, 5.2), at(j, 0, 5.2), 0.035, cWire);
        if (kind !== 'truss' && s >= nextWire) {
          nextWire = s + 40;
          const q = at(i, 1.78, 0);
          if (network.check(q[0], q[2], 0.15, q[1], q[1] + 6.15)) {
            beam(S, q, at(i, 1.78, 6.1), 0.17, cSteelGS);
            beam(S, at(i, 1.78, 6.1), at(i, 0, 5.5), 0.08, cSteelGS);
          }
        }
      }
    }
    if (rail.tracks.length) {
      const train = buildTrain(rail.tracks, onNight);
      ticks.push(train.tick); trainGroup = train.group;
    }

  }

  // ---------------------------------------------------------------- Mahatma Gandhi Setu: through trusses over the river
  for (const d of gsList) {
    const rr = riverRange(d);
    if (rr) {
      // the steel spans cover the river; the Gai Ghat ramp joins on the concrete approach, clear of them
      const SSP = 121;
      let a0 = rr[0] - 40, a1 = rr[1] + 40;
      const NS = Math.max(1, Math.round((a1 - a0) / SSP));
      d.truss = d.tag === 'gsS' ? [Math.max(2, a1 - NS * SSP), a1] : [a0, Math.min(d.len - 2, a0 + NS * SSP)];
    }
    sweep(d);
    if (!d.truss) continue;
    const yb = GS_H - 1.0, yt = yb + 9.2, zo = d.hwV + 0.3, SSP = 121;
    const NS = Math.floor((d.truss[1] - d.truss[0]) / SSP);
    for (let k = 0; k < NS; k++) {
      const qa = pointAt(d, d.truss[0] + k * SSP + 0.6), qb = pointAt(d, d.truss[0] + (k + 1) * SSP - 0.6);
      const S = T.get((qa.x + qb.x) / 2, (qa.z + qb.z) / 2, 'steel');
      const dx = qb.x - qa.x, dz = qb.z - qa.z, Ls = Math.hypot(dx, dz), tx = dx / Ls, tz = dz / Ls, lx = -tz, lz = tx, P = 12, pl = Ls / P;
      const pt = (t, u, y) => [qa.x + tx * t + lx * u, y, qa.z + tz * t + lz * u];
      for (const u of [-zo, zo]) {
        beam(S, pt(0, u, yb), pt(Ls, u, yb), 0.9, cSteelGS, 0.75);
        beam(S, pt(pl, u, yt), pt(Ls - pl, u, yt), 0.9, cSteelGS, 0.8);
        beam(S, pt(0, u, yb), pt(pl, u, yt), 0.85, cSteelGS);
        beam(S, pt(Ls, u, yb), pt(Ls - pl, u, yt), 0.85, cSteelGS);
        for (let i = 1; i < P - 1; i++) {
          const ta = i * pl, tb = ta + pl;
          if (i % 2) beam(S, pt(ta, u, yt), pt(tb, u, yb), 0.5, cSteelGS); else beam(S, pt(ta, u, yb), pt(tb, u, yt), 0.5, cSteelGS);
          beam(S, pt(ta, u, yb), pt(ta, u, yt), 0.32, cSteelGS);
        }
        beam(S, pt(Ls - pl, u, yb), pt(Ls - pl, u, yt), 0.32, cSteelGS);
      }
      for (let i = 1; i < P; i++) {
        const t = i * pl;
        beam(S, pt(t, -zo, yb - 0.3), pt(t, zo, yb - 0.3), 0.7, cSteelGS, 0.4);
        beam(S, pt(t, -zo, yt), pt(t, zo, yt), 0.45, cSteelGS);
        if (i < P - 1) beam(S, pt(t, -zo, yt), pt(t + pl, zo, yt), 0.22, cSteelGS);
      }
      for (const t of [pl, Ls - pl]) { beam(S, pt(t, -zo, yt - 0.9), pt(t, zo, yt - 0.9), 0.35, cSteelGS, 1.5); for (const sg of [-1, 1]) beam(S, pt(t, sg * zo, yt - 1.6), pt(t, sg * (zo - 1.8), yt - 0.2), 0.3, cSteelGS); }
    }
    // the old hollow concrete river piers with cutwaters
    for (let k = 0; k <= NS; k++) {
      const q = pointAt(d, d.truss[0] + k * SSP), g = tAt(q.x, q.z), top = GS_H - 2.6, C = T.get(q.x, q.z, 'conc');
      if(!network.support(q.x,q.z,zo+2.2,g-.5,top+1.4,d))continue;
      obox(C, q.x, q.z, q.tx, q.tz, 2.1, zo + 0.6, g - 0.5, top, cPier);
      for (const sg of [-1, 1]) prism(C, q.x - q.tz * sg * (zo + 0.6), q.z + q.tx * sg * (zo + 0.6), 2.1, g - 0.5, top, cPier, 10);
      obox(C, q.x, q.z, q.tx, q.tz, 2.7, zo + 2.2, top, top + 1.4, cDark);
      if (water(q.x, q.z)) obox(C, q.x, q.z, q.tx, q.tz, 3.1, zo + 3.0, WATER_Y - 1.5, WATER_Y + 0.8, cFoot);
    }
  }
  // ---------------------------------------------------------------- everything else
  for (const d of decks) if (d !== jp && !gsList.includes(d)) sweep(d);

  // ---------------------------------------------------------------- rail bridges that are not part of J.P. Setu (visual)
  {
    const jpRailIds = new Set(rail.tracks.flatMap(track => track.ids));
    for (const b of osm.bridges) {
      if (b.k !== 'rail' || jpRailIds.has(b.id)) continue;
      const p = resample(poly(b.p), 6);
      const crosses = p.some(([x, z]) => overGP(x, z, 0));
      for (let i = 0; i + 1 < p.length; i++) {
        const [ax, az] = p[i], [bx, bz] = p[i + 1], Lg = Math.hypot(bx - ax, bz - az); if (Lg < 1 || !inMap(ax, az)) continue;
        const ga = tAt(ax, az), y = crosses ? CROSS : Math.max(ga + (b.layer >= 3 ? 11 : 6), GROUND + 5);
        const lx = -(bz - az) / Lg * 3.4, lz = (bx - ax) / Lg * 3.4, C = T.get(ax, az, 'conc');
        C.quad([ax + lx, y, az + lz], [ax - lx, y, az - lz], [bx - lx, y, bz - lz], [bx + lx, y, bz + lz], UP, null, cSlab);
        for (const s of [1, -1]) C.quad([ax + lx * s, y + 1.0, az + lz * s], [bx + lx * s, y + 1.0, bz + lz * s], [bx + lx * s, y - 1.8, bz + lz * s], [ax + lx * s, y - 1.8, az + lz * s], [lx * s, 0, lz * s], null, cGird);
        C.quad([ax + lx, y - 1.8, az + lz], [ax - lx, y - 1.8, az - lz], [bx - lx, y - 1.8, bz - lz], [bx + lx, y - 1.8, bz + lz], DOWN, null, cDark);
        if(i%5===0&&network.support(ax,az,2.4,ga-.4,y-1.8)) obox(C, ax, az, (bx - ax) / Lg, (bz - az) / Lg, 0.8, 2.2, ga - 0.4, y - 1.8, cPier);
      }
    }
  }

  // ---------------------------------------------------------------- signs with the real names
  {
    const lq = {};
    const gpPoint = (c, s, u) => { const i = clamp(Math.round(s / (c.len / (c.n - 1))), 0, c.n - 1); return { x: c.x[i] + c.nx[i] * u, z: c.z[i] + c.nz[i] * u, tx: c.tx[i], tz: c.tz[i], i }; };
    const post = (lines, q, sg = 1, bg = '#0d5a2a', w = 4.2, h = 1.6, y = 1.0) =>   // on top of the parapet
      signs.push({ lines, x: q.x, y, z: q.z, yaw: Math.atan2(-q.tx, -q.tz), w, h, bg, post: true });
    // [rx-road] junction direction signs on a cantilever gantry over the slow lanes, post beyond the parapet
    const gantry = (lines, c, s, bg = '#0d5a2a') => {
      const i = clamp(Math.round(s / (c.len / (c.n - 1))), 0, c.n - 1), ub = 2.9, onDeck = c.b[i] === 1, up = onDeck ? PARAPET - 0.05 : PARAPET + 0.9;
      const yaw = Math.atan2(-c.tx[i], -c.tz[i]);
      signs.push({ lines, x: c.x[i] + c.nx[i] * ub, y: 0, z: c.z[i] + c.nz[i] * ub, yaw, w: 5.6, h: 2.5, bg, kind: 'cantilever', onDeck, reach: (up - ub) * (c.nx[i] * Math.cos(yaw) - c.nz[i] * Math.sin(yaw)) });
    };
    const sAt = (c, x, z) => { const r = index.query(x, z, 80, cws.indexOf(c), lq); return r ? c.s[r.i] : null; };
    const wb = cws[1];
    if (jp) {
      const s = sAt(wb, jp.p[0][0], jp.p[0][1]);
      if (s !== null) gantry(['जेपी सेतु · सोनपुर ←', 'J.P. SETU · SONPUR ←'], wb, s - 320);   // [rx-road]
      const q = pointAt(jp, 24); signs.push({ lines: ['जेपी सेतु', 'J.P. SETU · DIGHA – SONPUR'], x: q.x + q.tz * (jp.hwV - 0.8), y: q.y, z: q.z - q.tx * (jp.hwV - 0.8), yaw: Math.atan2(-q.tx, -q.tz), w: 3.6, h: 1.5, bg: '#0d5a2a', post: true });
    }
    for (const d of gsList) if (d.truss) { const q = pointAt(d, d.truss[0] + 10.6); signs.push({ lines: ['महात्मा गांधी सेतु', 'MAHATMA GANDHI SETU'], x: q.x, y: q.y + 4.6, z: q.z, yaw: Math.atan2(-q.tx, -q.tz), w: 4.2, h: 1.6, bg: '#0d5a2a' }); }
    const atal = (osm.road.links || []).find((l) => l.id === 748845458);
    if (atal) { const s = sAt(wb, atal.p[0], atal.p[1]); if (s !== null) gantry(['अटल पथ · एम्स ←', 'ATAL PATH · AIIMS ←'], wb, s - 300, '#0b4f9c'); }   // [rx-road]
    // distance boards along both carriageways
    const named = [['Digha', 'दीघा'], ['Gandhi Maidan', 'गांधी मैदान'], ['Patna Medical College and Hospital', 'पी.एम.सी.एच.', 'PMCH'], ['Gaighat', 'गायघाट']];
    const pts = named.map(([n, hi, short]) => {
      const p = [...osm.poi.ghats, ...osm.poi.places, ...osm.poi.pois].find((q) => q.n === n); if (!p) return null;
      const s = sAt(eb, p.x, p.z) ?? (index.query(p.x, p.z, 3000, 0, lq) ? eb.s[lq.i] : null);
      return s === null ? null : { s, hi, en: (short || n).toUpperCase() };
    }).filter(Boolean);
    for (let s = 1800; s < eb.len - 800; s += 3600) {
      const ahead = pts.filter((p) => p.s > s + 600).slice(0, 2);
      if (ahead.length) post([ahead.map((p) => p.hi + ' ' + Math.round((p.s - s) / 1000)).join(' · '), ahead.map((p) => p.en + ' ' + Math.round((p.s - s) / 1000) + ' km').join(' · ')], gpPoint(eb, s, PARAPET - 0.2), 1, '#0d5a2a', 3.6, 1.6);
      const back = pts.filter((p) => p.s < s - 600).slice(-2).reverse();
      const sw = wb.len - s;   // westbound carriageway runs the other way
      if (back.length) post([back.map((p) => p.hi + ' ' + Math.round((s - p.s) / 1000)).join(' · '), back.map((p) => p.en + ' ' + Math.round((s - p.s) / 1000) + ' km').join(' · ')], gpPoint(wb, sw, PARAPET - 0.2), 1, '#0d5a2a', 3.6, 1.6);
    }
  }

  // ---------------------------------------------------------------- meshes
  const meshes = T.meshes({ deck: deckMat, conc: concMat, steel: steelMat }, { shadow: { conc: true, steel: true } });
  // lamps: pole + single arm + head, instanced
  const lampPos = [...underDeckLamps];
  if (lamps.length) {
    const pole = new THREE.CylinderGeometry(0.08, 0.13, 9, 6); pole.translate(0, 4.5, 0);
    const arm = new THREE.BoxGeometry(0.07, 0.07, 2.0); arm.translate(0, 8.95, 0.95);
    const head = new THREE.BoxGeometry(0.3, 0.12, 0.62); head.translate(0, 8.88, 1.9);
    const metal = new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.55, metalness: 0.6 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff0dc, emissiveIntensity: 0 });
    onNight((n) => { headMat.emissiveIntensity = 0.2 + n * 15; });
    const mp = new THREE.InstancedMesh(mergeGeo([pole, arm]), metal, lamps.length), mh = new THREE.InstancedMesh(head, headMat, lamps.length), o = new THREE.Object3D();
    lamps.forEach((l, i) => { o.position.set(l.x, l.y, l.z); o.rotation.set(0, Math.atan2(l.nx, l.nz), 0); o.updateMatrix(); mp.setMatrixAt(i, o.matrix); mh.setMatrixAt(i, o.matrix); lampPos.push([l.x + l.nx * 1.9, l.y + 8.8, l.z + l.nz * 1.9, 1, l.deckY]); });
    mp.castShadow = true;
    mp.name = 'Flyover streetlight poles';
    mh.name = 'Flyover streetlight heads';
    meshes.push(mp, mh);
  }
  // [rx-road] NHAI-style boards: shared atlases, galvanised posts / gantries (src/realmap/highway-signs.js)
  if (signs.length) meshes.push(...buildHighwaySigns(signs, { onNight }));

  if (trainGroup) meshes.push(trainGroup);
  for (const d of decks) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of d.p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } d.box = [x0, z0, x1, z1]; }
  const R = {
    decks, links, linkIndex, network, jp, gsList, meshes, lampPos, rail, deckMat,
    update: (t, dt) => { for (const f of ticks) f(t, dt); },
    routes() {
      const out=[];
      for(const d of decks.filter(d=>d.tag)){
        const left=d.oneway?0:1.85;
        out.push(new OpenLane(polyPoints(d,0,d.len,left),d.tag));
        if(!d.oneway)out.push(new OpenLane(polyPoints(d,d.len,0,left),d.tag+' reverse'));
      }
      return out;
    },

  };
  return R;
}

function mergeGeo(list) {
  const pos = [], nor = [], idx = []; let base = 0;
  for (const s of list) {
    const ni = s.index ? s.index.array : [...Array(s.attributes.position.count).keys()];
    pos.push(...s.attributes.position.array); nor.push(...s.attributes.normal.array);
    for (const k of ni) idx.push(k + base);
    base += s.attributes.position.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setIndex(idx);
  return g;
}

// ---------------------------------------------------------------- the train
function buildTrain(tracks, onNight) {
  const group = new THREE.Group();
  group.name = 'J.P. Setu passenger train';
  const mkTex = (draw, w = 1024, h = 128) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t; };
  const coachSide = (lit) => (g, w, h) => {
    g.fillStyle = lit ? '#000' : '#8a1f1f'; g.fillRect(0, 0, w, h);
    if (!lit) { g.fillStyle = '#b9b9b2'; g.fillRect(0, 34, w, 4); g.fillRect(0, 74, w, 4); g.fillStyle = '#5e1414'; g.fillRect(0, h - 10, w, 10); }
    for (let x = 70; x < w - 70; x += 52) { g.fillStyle = lit ? '#ffd796' : '#1a2026'; g.fillRect(x, 42, 36, 27); }
    if (!lit) { g.fillStyle = '#4a1010'; for (const x of [14, w - 50]) g.fillRect(x, 26, 36, 92); }
  };
  const locoSide = (g, w, h) => {
    g.fillStyle = '#ece4cf'; g.fillRect(0, 0, w, h); g.fillStyle = '#b3261e'; g.fillRect(0, 70, w, 58);
    g.fillStyle = '#1f3f8a'; g.fillRect(0, 62, w, 8); g.fillStyle = '#1a2026'; g.fillRect(24, 22, 70, 34); g.fillRect(w - 94, 22, 70, 34);
    g.fillStyle = '#7a7a76'; for (let x = 180; x < w - 180; x += 40) g.fillRect(x, 18, 24, 36);
  };
  const flatUV = (geo, u, v) => { const uv = geo.attributes.uv; for (let i = 8; i < 24; i++) uv.setXY(i, u, v); return geo; };
  const body = (L) => { const g = new THREE.BoxGeometry(3.1, 3.3, L); g.translate(0, 2.75, 0); return flatUV(g, 0.5, 0.97); };
  const cMat = new THREE.MeshStandardMaterial({ map: mkTex(coachSide(false)), emissiveMap: mkTex(coachSide(true)), emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.5, metalness: 0.2 });
  const lMat = new THREE.MeshStandardMaterial({ map: mkTex(locoSide), roughness: 0.5, metalness: 0.2 });
  onNight((n) => { cMat.emissiveIntensity = n * 1.2; });
  const NC = 18, CL = 22.3, GAP = 1.0, LL = 20.5;
  const roof = (L, col) => { const g = new THREE.CylinderGeometry(1.75, 1.75, L, 12, 1, false, Math.PI - 0.9, 1.8); g.rotateX(Math.PI / 2); g.scale(1.13, 0.55, 1); g.translate(0, 3.8, 0); return g; };
  const fMat = new THREE.MeshStandardMaterial({ color: 0x7c8186, roughness: 0.6, metalness: 0.3 });
  const under = new THREE.MeshStandardMaterial({ color: 0x252729, roughness: 0.8 });
  const bogie = (L) => { const g = new THREE.BoxGeometry(2.4, 0.9, L - 2); g.translate(0, 0.85, 0); return g; };
  const coachB = new THREE.InstancedMesh(body(CL), cMat, NC), coachR = new THREE.InstancedMesh(roof(CL), fMat, NC), coachU = new THREE.InstancedMesh(bogie(CL), under, NC);
  const locoB = new THREE.InstancedMesh(body(LL), lMat, 1), locoR = new THREE.InstancedMesh(roof(LL), fMat, 1), locoU = new THREE.InstancedMesh(bogie(LL), under, 1);
  const all = [coachB, coachR, coachU, locoB, locoR, locoU];
  for (const m of all) { m.frustumCulled = false; m.castShadow = true; group.add(m); }
  const state = { route: 0, forward: true, head: tracks[0].trussStart + 260, wait: 0 };
  const transform = new THREE.Object3D(), pose = {};
  const wholeTrain = LL + NC * (CL + GAP);
  const put = (meshes, index, offset, length) => {
    const track = tracks[state.route], center = state.head - offset;
    if (center - length / 2 < 0 || center + length / 2 > track.length) return false;
    const forward = state.forward;
    trainPose(track, forward ? center : track.length - center, pose);
    transform.position.set(pose.x, pose.y + 0.08, pose.z);
    transform.rotation.set(forward ? pose.pitch : -pose.pitch, pose.yaw + (forward ? 0 : Math.PI), 0, 'YXZ');
    transform.updateMatrix();
    for (const mesh of meshes) mesh.setMatrixAt(index, transform.matrix);
    return true;
  };
  const cab = [locoB, locoR, locoU], coaches = [coachB, coachR, coachU];
  const tick = (t, dt) => {
    if (state.wait > 0) { state.wait -= dt; return; }
    state.head += 22 * dt;
    if (state.head > tracks[state.route].length + wholeTrain) {
      state.route = (state.route + 1) % tracks.length;
      state.forward = !state.forward;
      state.head = 0;
      state.wait = 20 + Math.random() * 25;
    }
    const locoCount = Number(put(cab, 0, LL / 2, LL));
    let coachCount = 0;
    for (let i = 0; i < NC; i++) {
      const offset = LL + GAP + CL / 2 + i * (CL + GAP);
      if (put(coaches, coachCount, offset, CL)) coachCount++;
    }
    for (const mesh of cab) mesh.count = locoCount;
    for (const mesh of coaches) mesh.count = coachCount;
    for (const mesh of all) if (mesh.count) mesh.instanceMatrix.needsUpdate = true;
  };
  tick(0, 0);
  return { group, tick };
}
