// Patna Junction (PNBE) railway: the real OSM track layout (assets/locations/patna-junction/rail.json,
// baked by tools/osm/rail-patna-junction.mjs) built as broad-gauge track (1676 mm, 60 kg rails on PSC
// sleepers over a ballast bed, point machines at the mapped switches), platforms 1-10 at their mapped
// positions (0.8 m high, coping, yellow edge line, tactile strip, furniture, signage), platform sheds,
// the three foot overbridges with stairs to every platform, 25 kV OHE (masts, cantilevers, catenary +
// contact wire), colour-light signals and Indian Railways trains (rail-trains.js).
//
//   const rail = await buildRail(scene, ctx)
//   ctx = { toLocal(lat, lon) -> {x, z}, groundAt(x, z), onNight(fn(n 0..1)), env, quality, onHorn? }
//   -> { colliders: [{x, z, hw, hl, yaw, top}], walkSurfaces: heightAt(x, z, y) -> number | null,
//        update(dt, t), lampPos: [[x, y, z, gain]], trains, onHorn(fn), heights }
//
// Frame: x = metres north, z = metres east, y up; the ground under the railway is y = 0 (flat).
// OBB convention matches src/core/collision.js: hl runs along (sin yaw, cos yaw), hw across.
import * as THREE from 'three';
import { Buckets, Geo, norm } from './rail-geo.js';
import * as TX from './rail-tex.js';
import { buildTrains } from './rail-trains.js';
import { rng } from '../../core/geo.js';
import { FOOTBRIDGE_AO } from '../../realmap/structure-ao.js';

// ---- vertical datum (metres above the flat ground) ----
export const H = {
  BALLAST: 0.085,          // ballast crest
  FOOT: 0.148,            // rail foot = sleeper top
  RT: 0.32,               // rail top
  PLAT: 1.12,             // platform top (0.8 m above rail: IR high-level platform 760-840 mm)
  CONTACT: 0.32 + 5.6,    // contact wire (5.6 m above rail)
  MESSENGER: 0.32 + 7.0,  // catenary at the supports (1.4 m system height)
  DECK: 8.9,              // foot-overbridge walking level
};
const GAUGE = 1.676, RAIL_HALF = (GAUGE + 0.072) / 2;
const EDGE = 1.70;        // platform coping edge from the track centre (IR BG: 1676 mm + tolerance)
const TILE = 200;

// ---------------------------------------------------------------------------------------------------
// track network
// ---------------------------------------------------------------------------------------------------
class Track {
  constructor(raw, index) {
    this.i = index; this.kind = raw.kind; this.el = raw.el; this.name = raw.name;
    const ctrl = [];
    for (let k = 0; k < raw.p.length; k += 2) {
      const v = new THREE.Vector3(raw.p[k], 0, raw.p[k + 1]);
      if (!ctrl.length || v.distanceTo(ctrl[ctrl.length - 1]) > 0.3) ctrl.push(v);
    }
    let pts;
    if (ctrl.length > 2) {
      const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
      const len = curve.getLength(), n = Math.max(2, Math.ceil(len / 2));
      curve.arcLengthDivisions = n * 3;
      pts = curve.getSpacedPoints(n).map((v) => [v.x, v.z]);
    } else pts = ctrl.map((v) => [v.x, v.z]);
    this.x = new Float64Array(pts.length); this.z = new Float64Array(pts.length); this.cum = new Float64Array(pts.length);
    pts.forEach(([x, z], k) => { this.x[k] = x; this.z[k] = z; if (k) this.cum[k] = this.cum[k - 1] + Math.hypot(x - pts[k - 1][0], z - pts[k - 1][1]); });
    this.len = this.cum[pts.length - 1]; this.n = pts.length;
  }
  // position + unit tangent at arc length s
  at(s, out = {}) {
    s = Math.max(0, Math.min(this.len, s));
    let lo = 0, hi = this.n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (this.cum[m] <= s) lo = m; else hi = m; }
    const seg = this.cum[hi] - this.cum[lo] || 1, t = (s - this.cum[lo]) / seg;
    const tx = (this.x[hi] - this.x[lo]) / seg, tz = (this.z[hi] - this.z[lo]) / seg;
    out.x = this.x[lo] + (this.x[hi] - this.x[lo]) * t; out.z = this.z[lo] + (this.z[hi] - this.z[lo]) * t;
    out.tx = tx; out.tz = tz; out.s = s;
    return out;
  }
}

class TrackIndex {
  constructor(tracks, cell = 12) {
    this.tracks = tracks; this.cell = cell; this.grid = new Map();
    for (const t of tracks) for (let k = 1; k < t.n; k++) {
      const x0 = Math.min(t.x[k - 1], t.x[k]), x1 = Math.max(t.x[k - 1], t.x[k]), z0 = Math.min(t.z[k - 1], t.z[k]), z1 = Math.max(t.z[k - 1], t.z[k]);
      for (let i = Math.floor(x0 / cell); i <= Math.floor(x1 / cell); i++) for (let j = Math.floor(z0 / cell); j <= Math.floor(z1 / cell); j++) {
        const key = i * 100003 + j; let a = this.grid.get(key); if (!a) this.grid.set(key, a = []); a.push(t.i, k);
      }
    }
  }
  // nearest track point within maxD: { d, t, s, x, z, tx, tz } (skip: track index to ignore)
  nearest(x, z, maxD = 6, skip = -1) {
    let best = null, bd = maxD * maxD;
    const c = this.cell, r = Math.ceil(maxD / c);
    const ci = Math.floor(x / c), cj = Math.floor(z / c);
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const a = this.grid.get(i * 100003 + j); if (!a) continue;
      for (let q = 0; q < a.length; q += 2) {
        if (a[q] === skip) continue;
        const t = this.tracks[a[q]], k = a[q + 1];
        const ax = t.x[k - 1], az = t.z[k - 1], dx = t.x[k] - ax, dz = t.z[k] - az, L2 = dx * dx + dz * dz || 1;
        const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const px = ax + dx * u, pz = az + dz * u, d2 = (x - px) ** 2 + (z - pz) ** 2;
        if (d2 < bd) { bd = d2; const L = Math.sqrt(L2); best = { d: Math.sqrt(d2), t: a[q], s: t.cum[k - 1] + u * L, x: px, z: pz, tx: dx / L, tz: dz / L }; }
      }
    }
    return best;
  }
}

// point in polygon (flat [x, z] arrays)
function inPoly(px, pz, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i], [xj, zj] = poly[j];
    if ((zi > pz) !== (zj > pz) && px < (xj - xi) * (pz - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
// first hit of ray (o + d t, t > 0) with polygon edges
function rayPoly(ox, oz, dx, dz, poly) {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, az] = poly[j], [bx, bz] = poly[i], ex = bx - ax, ez = bz - az;
    const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
    const t = ((ax - ox) * ez - (az - oz) * ex) / den, u = ((ax - ox) * dz - (az - oz) * dx) / den;
    if (t > 1e-3 && u >= 0 && u <= 1 && t < best) best = t;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------
export async function buildRail(scene, ctx = {}) {
  const quality = ctx.quality || {};
  const low = !!quality.low;
  const nightFns = [];
  const onNight = (fn) => { nightFns.push(fn); ctx.onNight?.(fn); };
  const [data] = await Promise.all([
    fetch(new URL('../../../assets/locations/patna-junction/rail.json', import.meta.url)).then((r) => r.json()),
    TX.loadFonts(),
  ]);
  const root = new THREE.Group(); root.name = 'patna-junction-rail'; scene.add(root);
  const B = new Buckets(TILE);
  const colliders = [], lampPos = [];
  const addOBB = (x, z, hw, hl, yaw = 0, top) => colliders.push({ x, z, hw, hl, yaw, top });
  const R = rng(1309);

  // The district is assembled off-scene. Give the active game frames between
  // CPU-heavy track, platform and mast batches during an approach.
  let sliceStart=performance.now();
  async function yieldBuild(){
    if(!ctx.externalCamera || performance.now()-sliceStart<4)return;
    await new Promise(resolve=>requestAnimationFrame(resolve));
    sliceStart=performance.now();
  }
  const tracks = data.tracks.map((t, i) => new Track(t, i));
  const index = new TrackIndex(tracks);

  // ---------- materials ----------
  const ballastT = TX.ballastTextures(), paveT = TX.pavingTexture(), tactT = TX.tactileTexture(), roofT = TX.roofTextures();
  const atlas = TX.signAtlas(data.station?.hi);
  const M = {
    ballast: new THREE.MeshStandardMaterial({ map: ballastT.map, normalMap: ballastT.normal, normalScale: new THREE.Vector2(0.9, 0.9), vertexColors: true, roughness: 0.95 }),
    rail: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.38 }),
    concrete: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }),
    pave: new THREE.MeshStandardMaterial({ map: paveT, vertexColors: true, roughness: 0.78 }),
    tactile: new THREE.MeshStandardMaterial({ map: tactT, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
    paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }),
    steel: new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.45, roughness: 0.55 }),
    roof: new THREE.MeshStandardMaterial({ map: roofT.map, normalMap: roofT.normal, normalScale: new THREE.Vector2(1.2, 1.2), vertexColors: true, metalness: 0.55, roughness: 0.42, envMapIntensity: 1.05, side: THREE.DoubleSide }),
    signs: new THREE.MeshStandardMaterial({ map: atlas.map, emissiveMap: atlas.map, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.6 }),
    led: new THREE.MeshBasicMaterial({ map: atlas.map, toneMapped: false }),
    glow: new THREE.MeshStandardMaterial({ vertexColors: true, emissive: 0xfff4e0, emissiveIntensity: 0.15, roughness: 0.4 }),
    sigLamp: new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }),
    wire: new THREE.LineBasicMaterial({ color: 0x2b2b2b, transparent: true, opacity: 0.85 }),
    dropper: new THREE.LineBasicMaterial({ color: 0x3a3a3a, transparent: true, opacity: 0.6 }),
  };
  onNight((n) => {
    M.glow.emissiveIntensity = 0.15 + n * 3.2;
    M.signs.emissiveIntensity = 0.05 + n * 0.55;
  });

  // ---------------------------------------------------------------------------------------------------
  // ballast beds + rails + sleepers
  // ---------------------------------------------------------------------------------------------------
  const sleeperM = [];   // per tile: [x, z, yaw]
  const tileKey = (x, z) => Math.floor(x / TILE) + ',' + Math.floor(z / TILE);
  const P = {};
  for (const t of tracks) {
    await yieldBuild();
    // simplified run for the rails/ballast: keep a point every ~10 m or when the heading turns > 0.35 deg
    const keep = [0];
    let lastHead = Math.atan2(t.x[1] - t.x[0], t.z[1] - t.z[0]);
    for (let k = 1; k < t.n - 1; k++) {
      const head = Math.atan2(t.x[k + 1] - t.x[k], t.z[k + 1] - t.z[k]);
      let dh = Math.abs(head - lastHead); if (dh > Math.PI) dh = 2 * Math.PI - dh;
      if (dh > 0.006 || t.cum[k] - t.cum[keep[keep.length - 1]] > 10) { keep.push(k); lastHead = head; }
    }
    keep.push(t.n - 1);
    const pts = keep.map((k) => { const a = t.at(t.cum[k]); return [a.x, a.z, a.tx, a.tz]; });
    // smooth tangents at kept points
    for (let k = 0; k < pts.length; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(pts.length - 1, k + 1)];
      const d = norm([b[0] - a[0], 0, b[1] - a[1]]); pts[k][2] = d[0]; pts[k][3] = d[2];
    }
    const yo = (t.i % 7) * 0.002;   // stagger overlapping beds at turnouts
    // ballast bed: shoulder, crest, shoulder (UV in world metres / 2)
    const prof = [[-2.7, -0.02], [-1.8, H.BALLAST], [1.8, H.BALLAST], [2.7, -0.02]];
    const shade = t.kind === 'main' ? 1 : 0.92;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1], b = pts[k];
      const g = B.get('ballast', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      for (let q = 1; q < prof.length; q++) {
        const [u0, h0] = prof[q - 1], [u1, h1] = prof[q];
        // normal across: left (-) is ( -tz, tx )
        const v = (p, u, h) => [p[0] - p[3] * u, h + yo, p[1] + p[2] * u];
        const A = v(a, u0, h0), Bv = v(a, u1, h1), C = v(b, u1, h1), D = v(b, u0, h0);
        const cc = (u) => { const m = Math.abs(u) < 1.0 ? 0.72 : 1; const s = shade * m; return new THREE.Color(0.86 * s, 0.84 * s, 0.82 * s); };
        const uv = (p) => [p[0] / 2, p[2] / 2];
        g.quadN(A, Bv, C, D, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], cc(u0), cc(u1), cc(u1), cc(u0), [uv(A), uv(Bv), uv(C), uv(D)]);
      }
      // the dark oily strip between the rails
      const gp = B.get('paint', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
      const v2 = (p, u) => [p[0] - p[3] * u, H.BALLAST + 0.012 + yo, p[1] + p[2] * u];
    }
    // rails: 60 kg profile (foot, web, head), head top polished
    const RP = [[-0.075, 0], [-0.075, 0.012], [-0.011, 0.035], [-0.011, 0.13], [-0.036, 0.14], [-0.036, 0.172], [0.036, 0.172], [0.036, 0.14], [0.011, 0.13], [0.011, 0.035], [0.075, 0.012], [0.075, 0]];
    for (const side of [-1, 1]) {
      for (let k = 1; k < pts.length; k++) {
        const a = pts[k - 1], b = pts[k];
        const g = B.get('rail', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2);
        for (let q = 1; q < RP.length; q++) {
          const [u0, h0] = RP[q - 1], [u1, h1] = RP[q];
          const top = q === 6;
          const col = top ? 0xd2d4d8 : (q === 5 || q === 7) ? 0x8a8c8e : 0x5a3a26;
          const v = (p, u, h) => [p[0] - p[3] * (side * RAIL_HALF + u), H.FOOT + h, p[1] + p[2] * (side * RAIL_HALF + u)];
          // face normal in the cross-section plane
          const nu = -(h1 - h0), nh = (u1 - u0), l = Math.hypot(nu, nh);
          const nrm = (p) => [-p[3] * nu / l, nh / l, p[2] * nu / l];
          const A = v(a, u0, h0), Bv = v(a, u1, h1), C = v(b, u1, h1), D = v(b, u0, h0);
          const na = nrm(a), nb = nrm(b);
          // winding: profile runs left->right, so (A, D, C, B) faces outward
          g.quadN(A, Bv, C, D, na, na, nb, nb, col, col, col, col, [[0, 0], [1, 0], [1, 1], [0, 1]]);
          void top;
        }
      }
    }
    // sleepers every 0.6 m (PSC, 1660 per km)
    for (let s = 0.3; s < t.len; s += 0.6) {
      const a = t.at(s);
      const key = tileKey(a.x, a.z);
      (P[key] ||= []).push(a.x, a.z, Math.atan2(a.tx, a.tz));
    }
  }
  // sleeper instancing per tile (detailed near, plain block far)
  const sleeperGeo = (() => {
    const g = new Geo();
    g.box(0, 0, H.FOOT - 0.2, H.FOOT, 1.375, 0.125, 1, 0, 0x9c9890, ['bottom']);   // long axis across the track (x local)
    // rubber pads + elastic rail clips (dark) at both rails
    for (const sz of [-RAIL_HALF, RAIL_HALF]) {
      g.box(0, sz, H.FOOT, H.FOOT + 0.012, 0.09, 0.11, 0, 1, 0x1c1c1c, ['bottom']);
      for (const o of [-0.11, 0.11]) g.box(0, sz + o, H.FOOT, H.FOOT + 0.05, 0.03, 0.025, 1, 0, 0x3b3f44, ['bottom']);
    }
    return g.toGeometry();
  })();
  // local frame of the sleeper geometry: x across track, z along -> instance yaw = heading
  const sleeperMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 });
  const dummy = new THREE.Object3D();
  // far version: the top face only, a hair lower
  const sleeperFar = (() => { const g = new Geo(); g.box(0, 0, H.FOOT - 0.012, H.FOOT - 0.01, 1.375, 0.125, 1, 0, 0x9c9890, ['bottom', 'u0', 'u1', 'w0', 'w1']); return g.toGeometry(); })();
  const sleeperMeshes = [];
  for (const key in P) for (const far of [false, true]) {
    const arr = P[key], n = arr.length / 3;
    const im = new THREE.InstancedMesh(far ? sleeperFar : sleeperGeo, sleeperMat, n);
    for (let i = 0; i < n; i++) {
      dummy.position.set(arr[i * 3], 0, arr[i * 3 + 1]); dummy.rotation.set(0, arr[i * 3 + 2], 0); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    }
    im.computeBoundingSphere(); im.receiveShadow = true; im.castShadow = false;
    im.name = 'rail:sleepers|' + key + (far ? '|far' : '');
    if (far) { im.userData.lodNear = 60; im.userData.lodFar = 900; } else im.userData.lodFar = 60;
    sleeperMeshes.push(im); root.add(im);
  }
  void sleeperM;

  // point machines at the mapped switches (box beside the track + stretcher bars)
  for (const [sx, sz] of data.switches) {
    const n = index.nearest(sx, sz, 4); if (!n) continue;
    const t = tracks[n.t];
    const fwd = t.at(n.s + 3);
    const side = n.t % 2 ? 1 : -1;
    const g = B.get('steel', sx, sz);
    const px = fwd.x - fwd.tz * side * 1.75, pz = fwd.z + fwd.tx * side * 1.75;
    g.box(px, pz, 0, 0.42, 0.65, 0.22, fwd.tx, fwd.tz, 0x3d4a3f);
    g.box(px + fwd.tx * 0.7, pz + fwd.tz * 0.7, 0.42, 0.47, 0.06, 0.06, 1, 0, 0xd8b000);
    for (const o of [0, 1.2]) {
      const q = t.at(n.s + 2.4 + o);
      g.beam([q.x - q.tz * 1.6 * side, H.FOOT + 0.03, q.z + q.tx * 1.6 * side], [q.x + q.tz * 1.0 * side, H.FOOT + 0.03, q.z - q.tx * 1.0 * side], 0.05, 0.04, 0x2f2f2f);
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // platforms
  // ---------------------------------------------------------------------------------------------------
  const platforms = [];
  for (const raw of data.platforms) {
    await yieldBuild();
    const ring = [];
    for (let k = 0; k < raw.p.length; k += 2) ring.push([raw.p[k], raw.p[k + 1]]);
    // subdivide, then snap track-facing points to the coping line
    const dense = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.ceil(L / 3));
      for (let k = 0; k < n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
    }
    let cx = 0, cz = 0; ring.forEach(([x, z]) => { cx += x; cz += z; }); cx /= ring.length; cz /= ring.length;
    const pts = dense.map(([x, z]) => {
      const n = index.nearest(x, z, 3.4);
      if (!n) return { x, z, face: null };
      // which side of the track is the platform? the side the polygon centre... use the point itself, or
      // for points on the line, the inside of the ring
      let nx = -n.tz, nz = n.tx;   // left normal
      let sd = (x - n.x) * nx + (z - n.z) * nz;
      if (Math.abs(sd) < 0.4) sd = inPoly(n.x + nx * 2.5, n.z + nz * 2.5, ring) ? 1 : -1;
      const sg = Math.sign(sd) || 1; nx *= sg; nz *= sg;
      return { x: n.x + nx * EDGE, z: n.z + nz * EDGE, face: { t: n.t, s: n.s, nx, nz } };
    });
    // drop points that collapsed onto each other
    const poly = [];
    for (const p of pts) { const q = poly[poly.length - 1]; if (!q || Math.hypot(p.x - q.x, p.z - q.z) > 0.3) poly.push(p); }
    const refs = String(raw.ref).split(';').map(Number);
    const plat = { ref: raw.ref, refs, name: raw.name, poly: poly.map((p) => [p.x, p.z]), pts: poly, faces: new Map() };
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const p of poly) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); if (p.face) { const f = plat.faces.get(p.face.t) || { t: p.face.t, n: 0, s0: Infinity, s1: -Infinity, sg: 0 }; f.n++; f.s0 = Math.min(f.s0, p.face.s); f.s1 = Math.max(f.s1, p.face.s); const tk = tracks[p.face.t].at(p.face.s); f.sg += Math.sign(-tk.tz * p.face.nx + tk.tx * p.face.nz); plat.faces.set(p.face.t, f); } }
    plat.bb = [x0, x1, z0, z1];
    platforms.push(plat);
  }
  // platform faces sorted by length; each face = (track, side) with s range
  for (const plat of platforms) {
    await yieldBuild();
    plat.faceList = [...plat.faces.values()].filter((f) => f.n > 6 && f.s1 - f.s0 > 40).sort((a, b) => (b.s1 - b.s0) - (a.s1 - a.s0));
    for (const f of plat.faceList) f.side = Math.sign(f.sg) || 1;
  }
  const platAt = (x, z) => { for (const p of platforms) { const b = p.bb; if (x < b[0] || x > b[1] || z < b[2] || z > b[3]) continue; if (inPoly(x, z, p.poly)) return p; } return null; };

  for (const plat of platforms) {
    await yieldBuild();
    const { poly } = plat;
    // top (earcut), paved, world UV 2.4 m
    const contour = poly.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [a, b, c] of tris) {
      const A = poly[a], Bp = poly[b], C = poly[c];
      const g = B.get('pave', (A[0] + Bp[0] + C[0]) / 3, (A[1] + Bp[1] + C[1]) / 3);
      const v = (p) => [p[0], H.PLAT, p[1]], uv = (p) => [p[0] / 2.4, p[1] / 2.4];
      // face up
      const cr = (Bp[0] - A[0]) * (C[1] - A[1]) - (Bp[1] - A[1]) * (C[0] - A[0]);
      if (cr < 0) g.tri(v(A), v(Bp), v(C), 0xffffff, uv(A), uv(Bp), uv(C), [0, 1, 0]);
      else g.tri(v(A), v(C), v(Bp), 0xffffff, uv(A), uv(C), uv(Bp), [0, 1, 0]);
    }
    // walls: concrete, grimy at the bottom; facing walls are set back under the coping
    let area = 0; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) area += poly[j][0] * poly[i][1] - poly[i][0] * poly[j][1];
    const ccw = area > 0;
    for (let i = 0; i < poly.length; i++) {
      const a = plat.pts[i], b = plat.pts[(i + 1) % poly.length];
      const g = B.get('concrete', a.x, a.z);
      const face = a.face && b.face;
      const inset = face ? 0.12 : 0;
      const ia = face ? [a.x + a.face.nx * inset, a.z + a.face.nz * inset] : [a.x, a.z], ib = face ? [b.x + b.face.nx * inset, b.z + b.face.nz * inset] : [b.x, b.z];
      const top = face ? H.PLAT - 0.15 : H.PLAT;
      const P0 = [ia[0], -0.05, ia[1]], P1 = [ib[0], -0.05, ib[1]], P2 = [ib[0], top, ib[1]], P3 = [ia[0], top, ia[1]];
      const dx = ib[0] - ia[0], dz = ib[1] - ia[1], l = Math.hypot(dx, dz) || 1;
      // outward normal for a ring in (x, z): ccw in (x,z) -> outward is (dz, -dx)
      const on = ccw ? [dz / l, 0, -dx / l] : [-dz / l, 0, dx / l];
      const lo = new THREE.Color(0x4a4540), hi = new THREE.Color(0x9a948a);
      if (ccw) g.quadN(P0, P1, P2, P3, on, on, on, on, lo, lo, hi, hi, [[0, 0], [1, 0], [1, 1], [0, 1]]);
      else g.quadN(P0, P3, P2, P1, on, on, on, on, lo, hi, hi, lo, [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
    // coping, yellow edge paint and tactile strip along every facing run
    for (const f of plat.faceList) {
      const t = tracks[f.t];
      const sideN = (p) => [-p.tz * f.side, p.tx * f.side];
      const step = 2;
      for (let s = f.s0; s < f.s1 - 0.01; s += step) {
        const a = t.at(s), b = t.at(Math.min(f.s1, s + step));
        const na = sideN(a), nb = sideN(b);
        const off = (p, n, d, y) => [p.x + n[0] * (EDGE + d), y, p.z + n[1] * (EDGE + d)];
        // only where the platform really is (ends taper)
        const mid = off(t.at(s + step / 2), sideN(t.at(s + step / 2)), 1.2, 0);
        if (!inPoly(mid[0], mid[2], plat.poly)) continue;
        const gc = B.get('concrete', a.x, a.z);
        // coping slab: 0.5 m deep, 0.15 thick, 3 cm overhang
        const c0 = new THREE.Color(0xc8c2b4);
        gc.quad(off(a, na, -0.03, H.PLAT + 0.005), off(b, nb, -0.03, H.PLAT + 0.005), off(b, nb, 0.5, H.PLAT + 0.005), off(a, na, 0.5, H.PLAT + 0.005), c0, null, [0, 1, 0]);
        // coping front lip
        const lip = [off(a, na, -0.03, H.PLAT - 0.16), off(b, nb, -0.03, H.PLAT - 0.16), off(b, nb, -0.03, H.PLAT + 0.005), off(a, na, -0.03, H.PLAT + 0.005)];
        if (f.side > 0) gc.quad(lip[1], lip[0], lip[3], lip[2], 0xb9b2a2); else gc.quad(lip[0], lip[1], lip[2], lip[3], 0xb9b2a2);
        // yellow edge band
        const gp = B.get('paint', a.x, a.z);
        gp.quad(off(a, na, -0.03, H.PLAT + 0.008), off(b, nb, -0.03, H.PLAT + 0.008), off(b, nb, 0.12, H.PLAT + 0.008), off(a, na, 0.12, H.PLAT + 0.008), 0xe3b21a, null, [0, 1, 0]);
        // tactile strip 0.6..0.9 m in
        const gt = B.get('tactile', a.x, a.z), u0 = s / 0.3, u1 = (s + step) / 0.3;
        gt.quad(off(a, na, 0.6, H.PLAT + 0.006), off(b, nb, 0.6, H.PLAT + 0.006), off(b, nb, 0.9, H.PLAT + 0.006), off(a, na, 0.9, H.PLAT + 0.006), 0xffffff, [[u0, 0], [u1, 0], [u1, 1], [u0, 1]], [0, 1, 0]);
      }
    }
  }
  // fix winding of the up-facing quads written above (quad() computes nothing when nrm is given; make
  // sure they are seen from above by drawing those buckets double-sided)
  M.tactile.side = THREE.DoubleSide; M.paint.side = THREE.DoubleSide;

  // ---------------------------------------------------------------------------------------------------
  // platform cross-sections: centre line + width along the main facing track
  // ---------------------------------------------------------------------------------------------------
  const fobLines = data.fobs.map((f) => { const a = []; for (let k = 0; k < f.p.length; k += 2) a.push([f.p[k], f.p[k + 1]]); return a; });
  const fobPts = fobLines.flat();
  const stationC = fobPts.reduce((a, p) => [a[0] + p[0] / fobPts.length, a[1] + p[1] / fobPts.length], [0, 0]);
  // station axis from the longest track through the centre
  const axisN = index.nearest(stationC[0], stationC[1], 40); const axis = tracks[axisN.t].at(axisN.s);
  const along = (x, z) => (x - stationC[0]) * axis.tx + (z - stationC[1]) * axis.tz;
  const distToFob = (x, z) => {
    let best = Infinity;
    for (const L of fobLines) for (let i = 1; i < L.length; i++) {
      const [ax, az] = L[i - 1], [bx, bz] = L[i], dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz || 1;
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2));
      best = Math.min(best, Math.hypot(x - ax - dx * u, z - az - dz * u));
    }
    return best;
  };
  for (const plat of platforms) {
    await yieldBuild();
    const f = plat.faceList[0]; plat.sections = [];
    if (!f) continue;
    const t = tracks[f.t];
    for (let s = f.s0; s <= f.s1; s += 1) {
      const p = t.at(s), nx = -p.tz * f.side, nz = p.tx * f.side;
      const ex = p.x + nx * EDGE, ez = p.z + nz * EDGE;
      if (!inPoly(ex + nx * 0.5, ez + nz * 0.5, plat.poly)) continue;
      let w = rayPoly(ex + nx * 0.05, ez + nz * 0.05, nx, nz, plat.poly) + 0.05;
      if (!isFinite(w) || w < 2) continue;
      const wide = w > 16; if (wide) w = 12;
      plat.sections.push({ s, ex, ez, nx, nz, tx: p.tx, tz: p.tz, w, wide, cx: ex + nx * w / 2, cz: ez + nz * w / 2, u: along(ex, ez) });
    }
  }

  // ---------------------------------------------------------------------------------------------------
  // sheds: steel columns on the centre line, gabled corrugated roof with skylights, rafters, purlins,
  // tube lights and fans; furniture and signs along every platform
  // ---------------------------------------------------------------------------------------------------
  const SHED_EAVE = H.PLAT + 5.0, SHED_RIDGE = H.PLAT + 5.7;
  const shedSpan = (u, ref) => {
    // the covered stretch: the middle ~420 m of the station with a few short gaps, like the photos
    const a = -250 + (ref % 3) * 12, b = 190 - (ref % 2) * 20;
    if (u < a || u > b) return false;
    const gapPhase = ((u - a) % 96 + 96) % 96;
    return gapPhase > 5;
  };
  const sectionAt = (plat, s) => {
    const S = plat.sections; if (!S.length) return null;
    const i = Math.max(0, Math.min(S.length - 1, Math.round(s - S[0].s)));
    return S[i];
  };
  const furnitureColl = (x, z, hw, hl, yaw, top) => addOBB(x, z, hw, hl, yaw, top);
  for (const plat of platforms) {
    await yieldBuild();
    const S = plat.sections; if (S.length < 10) continue;
    const ref = plat.refs[0];
    let lastCol = -Infinity, prev = null;
    for (let i = 0; i < S.length; i++) {
      const q = S[i];
      const covered = shedSpan(q.u, ref);
      const roofHalf = q.w / 2 - 0.15;
      // roof strip from prev to q
      if (covered && prev && shedSpan(prev.u, ref) && (i % 3 === 0 || i === S.length - 1)) {
        const g = B.get('roof', q.cx, q.cz);
        const pt = (sec, o, y) => [sec.cx + sec.nx * o, y, sec.cz + sec.nz * o];
        const vA = prev.s / 1.0, vB = q.s / 1.0;
        for (const side of [-1, 1]) {
          const hw = Math.min(roofHalf, (sec) => sec);
          void hw;
          const A = pt(prev, 0, SHED_RIDGE), Bq = pt(q, 0, SHED_RIDGE);
          const Cq = pt(q, side * (q.w / 2 - 0.15), SHED_EAVE), Dp = pt(prev, side * (prev.w / 2 - 0.15), SHED_EAVE);
          const col = new THREE.Color(0xffffff);
          // slope normal (approx)
          const up = norm([prev.nx * side * 0.7 * -0.1 + 0, 1, prev.nz * side * -0.07]);
          void up;
          const uvs = [[0, vA], [0, vB], [roofHalf, vB], [roofHalf, vA]];
          g.quadN(A, Bq, Cq, Dp, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], col, col, col, col, uvs);
          // fascia / gutter at the eave
          const gs = B.get('steel', q.cx, q.cz);
          gs.quad(pt(prev, side * (prev.w / 2 - 0.12), SHED_EAVE - 0.25), pt(q, side * (q.w / 2 - 0.12), SHED_EAVE - 0.25), pt(q, side * (q.w / 2 - 0.12), SHED_EAVE + 0.02), pt(prev, side * (prev.w / 2 - 0.12), SHED_EAVE + 0.02), 0x8f948f);
          // purlins under the sheets
          for (const fr of [0.25, 0.55, 0.85]) {
            const yy = SHED_RIDGE - (SHED_RIDGE - SHED_EAVE) * fr - 0.1;
            gs.beam(pt(prev, side * (prev.w / 2 - 0.15) * fr, yy), pt(q, side * (q.w / 2 - 0.15) * fr, yy), 0.08, 0.14, 0x6b706c);
          }
        }
        prev = q;
      } else if (!prev || i % 3 === 0) prev = q;
      // columns every 9 m inside the shed, lamp posts every 27 m outside
      if (q.s - lastCol >= 9) {
        lastCol = q.s;
        const gs = B.get('steel', q.cx, q.cz);
        if (covered) {
          // I-section column + knee braces + rafters both sides
          const yaw = Math.atan2(q.tx, q.tz);
          gs.box(q.cx, q.cz, H.PLAT, SHED_RIDGE - 0.15, 0.16, 0.04, q.nx, q.nz, 0x8c8f86);
          gs.box(q.cx, q.cz, H.PLAT, SHED_RIDGE - 0.15, 0.03, 0.15, q.nx, q.nz, 0x8c8f86);
          gs.box(q.cx, q.cz, H.PLAT, H.PLAT + 1.2, 0.2, 0.2, q.nx, q.nz, 0x2d2f2c);   // painted base
          for (const side of [-1, 1]) {
            const e = [q.cx + q.nx * side * (q.w / 2 - 0.15), SHED_EAVE - 0.18, q.cz + q.nz * side * (q.w / 2 - 0.15)];
            gs.beam([q.cx, SHED_RIDGE - 0.18, q.cz], e, 0.12, 0.3, 0x7d817a);
            gs.beam([q.cx + q.nx * side * 0.1, SHED_EAVE - 1.3, q.cz + q.nz * side * 0.1], [q.cx + q.nx * side * 1.8, SHED_RIDGE - 0.45 - 1.8 * 0.1, q.cz + q.nz * side * 1.8], 0.08, 0.1, 0x7d817a);
            // tube light hanging under the rafter
            const lx = q.cx + q.nx * side * q.w * 0.28, lz = q.cz + q.nz * side * q.w * 0.28, ly = SHED_EAVE - 0.55;
            B.get('glow', lx, lz).box(lx, lz, ly, ly + 0.05, 0.62, 0.04, q.tx, q.tz, 0xfff8ea, []);
            gs.beam([lx, ly + 0.05, lz], [lx, SHED_EAVE + 0.1, lz], 0.015, 0.015, 0x333333);
            if (side > 0 && (Math.round(q.s / 9) % 2 === 0)) lampPos.push([lx, ly - 0.1, lz, 0.55]);
            // ceiling fan
            if (q.w > 7 && Math.round(q.s / 9) % 2 === 1 && !low) {
              const fx = q.cx + q.nx * side * q.w * 0.22, fz = q.cz + q.nz * side * q.w * 0.22, fy = SHED_EAVE - 0.6;
              gs.beam([fx, fy, fz], [fx, SHED_EAVE + 0.2, fz], 0.03, 0.03, 0x444444);
              for (let b = 0; b < 3; b++) { const ang = b * 2.094 + q.s; gs.beam([fx, fy, fz], [fx + Math.cos(ang) * 0.6, fy - 0.02, fz + Math.sin(ang) * 0.6], 0.1, 0.012, 0x6a5a40); }
            }
          }
          furnitureColl(q.cx, q.cz, 0.22, 0.22, yaw, SHED_RIDGE);
          // clock / CCTV / signs on some columns
          const k = Math.round(q.s / 9);
          if (k % 7 === 3) {   // platform number board hanging across the platform, both faces
            const y = SHED_EAVE - 1.1, cell = atlas.cells['pf' + plat.refs[k % plat.refs.length]] || atlas.cells.pf1;
            sign(q.cx + q.tx * 0.6, q.cz + q.tz * 0.6, y, 1.9, 0.95, q.tx, q.tz, cell, 'signs', true);
            gs.beam([q.cx + q.tx * 0.6 - q.nx * 0.8, y + 0.47, q.cz + q.tz * 0.6 - q.nz * 0.8], [q.cx + q.tx * 0.6 - q.nx * 0.8, SHED_EAVE + 0.2, q.cz + q.tz * 0.6 - q.nz * 0.8], 0.02, 0.02, 0x333333);
            gs.beam([q.cx + q.tx * 0.6 + q.nx * 0.8, y + 0.47, q.cz + q.tz * 0.6 + q.nz * 0.8], [q.cx + q.tx * 0.6 + q.nx * 0.8, SHED_EAVE + 0.2, q.cz + q.tz * 0.6 + q.nz * 0.8], 0.02, 0.02, 0x333333);
          } else if (k % 7 === 5) {   // LED train indicator facing along the platform
            const y = SHED_EAVE - 1.3;
            gs.box(q.cx - q.tx * 0.08, q.cz - q.tz * 0.08, y - 0.05, y + 1.05, 1.15, 0.06, q.nx, q.nz, 0x1a1a1a, []);
            sign(q.cx, q.cz, y, 2.2, 1.0, q.tx, q.tz, atlas.cells['led' + (k % 6)], 'led', true);
          } else if (k % 7 === 1) {
            sign(q.cx + q.nx * 0.2, q.cz + q.nz * 0.2, H.PLAT + 3.0, 0.9, 0.45, q.nx, q.nz, atlas.cells.clock, 'led', true, true);
            gs.box(q.cx + q.nx * 0.3, q.cz + q.nz * 0.3, H.PLAT + 3.6, H.PLAT + 3.75, 0.12, 0.06, q.nx, q.nz, 0xe8e8e8, []);   // CCTV
          }
          // coach position indicators hang near the coping every 24 m
          if (k % 3 === 0) {
            const ox = q.ex + q.nx * 1.4, oz = q.ez + q.nz * 1.4, y = SHED_EAVE - 0.95;
            const idx = Math.max(0, Math.min(18, Math.floor((q.s - S[0].s) / 24)));
            sign(ox, oz, y, 0.7, 0.35, q.tx, q.tz, atlas.cells['cp' + idx], 'led', true);
            gs.beam([ox, y + 0.18, oz], [ox, SHED_EAVE - 0.05, oz], 0.02, 0.02, 0x333333);
          }
        } else if (Math.round(q.s / 9) % 3 === 0) {
          // tall platform lamp post with a twin LED head
          gs.tube([q.cx, H.PLAT, q.cz], [q.cx, H.PLAT + 7.5, q.cz], 0.08, 0x8b8f8a, 8);
          for (const side of [-1, 1]) {
            const hx = q.cx + q.nx * side * 0.9, hz = q.cz + q.nz * side * 0.9;
            gs.beam([q.cx, H.PLAT + 7.4, q.cz], [hx, H.PLAT + 7.55, hz], 0.06, 0.06, 0x8b8f8a);
            gs.box(hx, hz, H.PLAT + 7.45, H.PLAT + 7.6, 0.25, 0.12, q.nx, q.nz, 0x3a3d40, ['bottom']);
            B.get('glow', hx, hz).box(hx, hz, H.PLAT + 7.43, H.PLAT + 7.45, 0.22, 0.1, q.nx, q.nz, 0xffffff, []);
            lampPos.push([hx, H.PLAT + 7.3, hz, 1]);
          }
          furnitureColl(q.cx, q.cz, 0.15, 0.15, 0, H.PLAT + 7.5);
        }
      }
      // furniture on the platform (seeded): benches, bins, water booths, stalls
      const k3 = Math.round(q.s);
      if (q.w > 5.5 && k3 % 14 === 7 && distToFob(q.cx, q.cz) > 8) {
        const side = (k3 / 14) % 2 < 1 ? 1 : -1;
        const bx = q.cx + q.nx * side * 1.2, bz = q.cz + q.nz * side * 1.2;
        bench(bx, bz, q.tx, q.tz, q.nx * side, q.nz * side);
      }
      if (q.w > 4.5 && k3 % 31 === 11) {
        const bx = q.cx + q.nx * 0.9, bz = q.cz + q.nz * 0.9;
        bins(bx, bz, q.tx, q.tz);
      }
      if (q.w > 7 && k3 % 57 === 23 && covered) waterBooth(q);
      if (q.w > 7.5 && k3 % 83 === 41 && distToFob(q.cx, q.cz) > 12) stall(q, (k3 / 83 | 0) % 5);
      if (k3 % 120 === 60) {
        // station name board on two posts near the coping (yellow, Hindi / English)
        const ox = q.ex + q.nx * 2.2, oz = q.ez + q.nz * 2.2;
        const g = B.get('steel', ox, oz);
        for (const o of [-1.2, 1.2]) g.tube([ox + q.tx * o, H.PLAT, oz + q.tz * o], [ox + q.tx * o, H.PLAT + 2.9, oz + q.tz * o], 0.04, 0x2b2b2b, 6);
        sign(ox, oz, H.PLAT + 2.0, 2.8, 1.4, q.nx, q.nz, atlas.cells.name, 'signs', true);
        furnitureColl(ox, oz, 0.1, 1.3, Math.atan2(q.tx, q.tz), H.PLAT + 3);
      }
      if (k3 % 70 === 35) {
        const ox = q.ex + q.nx * 2.2, oz = q.ez + q.nz * 2.2;
        B.get('steel', ox, oz).tube([ox, H.PLAT, oz], [ox, H.PLAT + 1.6, oz], 0.03, 0x2b2b2b, 6);
        sign(ox, oz, H.PLAT + 1.4, 0.9, 0.45, q.nx, q.nz, atlas.cells.warn, 'signs', true);
      }
    }
  }

  // helpers for furniture -------------------------------------------------------------------------
  // sign quad (both sides when twoSided), centred at (x, y..y+h, z), facing (fx, fz)
  function sign(x, z, y, w, h, fx, fz, cell, mat, twoSided = false, square = false) {
    if (!cell) return;
    const g = B.get(mat, x, z), l = Math.hypot(fx, fz); fx /= l; fz /= l;
    const rx = fz, rz = -fx;   // right vector when looking along -f (at the face)
    const [u0, v0, u1, v1] = cell;
    const uu1 = square ? u0 + (u1 - u0) * 0.5 : u1;
    const A = [x - rx * w / 2, y, z - rz * w / 2], Bv = [x + rx * w / 2, y, z + rz * w / 2], C = [x + rx * w / 2, y + h, z + rz * w / 2], D = [x - rx * w / 2, y + h, z - rz * w / 2];
    const off = 0.015;
    const o = (p, s) => [p[0] + fx * off * s, p[1], p[2] + fz * off * s];
    g.quad(o(A, 1), o(Bv, 1), o(C, 1), o(D, 1), 0xffffff, [[u0, v0], [uu1, v0], [uu1, v1], [u0, v1]], [fx, 0, fz]);
    if (twoSided) g.quad(o(Bv, -1), o(A, -1), o(D, -1), o(C, -1), 0xffffff, [[u0, v0], [uu1, v0], [uu1, v1], [u0, v1]], [-fx, 0, -fz]);
    // backing frame
    if (mat === 'signs') B.get('steel', x, z).box(x, z, y - 0.04, y + h + 0.04, w / 2 + 0.04, 0.012, rx, rz, 0x222222, []);
  }
  function bench(x, z, tx, tz, nx, nz) {
    // three-seat perforated steel bench on two legs, facing the track (n)
    const g = B.get('steel', x, z);
    const y = H.PLAT;
    g.box(x, z, y + 0.42, y + 0.46, 0.9, 0.22, tx, tz, 0x7f8a8f, []);
    g.box(x - nx * 0.22, z - nz * 0.22, y + 0.46, y + 0.85, 0.9, 0.02, tx, tz, 0x7f8a8f, []);
    for (const o of [-0.75, 0.75]) g.box(x + tx * o, z + tz * o, y, y + 0.42, 0.03, 0.2, tx, tz, 0x2f3336);
    for (const o of [-0.3, 0.3]) g.box(x + tx * o, z + tz * o, y + 0.46, y + 0.62, 0.02, 0.2, tx, tz, 0x2f3336);
    addOBB(x, z, 0.25, 0.92, Math.atan2(tx, tz), y + 0.9);
  }
  function bins(x, z, tx, tz) {
    const g = B.get('steel', x, z), y = H.PLAT;
    g.box(x, z, y + 0.9, y + 1.0, 0.45, 0.04, tx, tz, 0x2f3336);
    for (const [o, c] of [[-0.25, 0x1f7a3a], [0.25, 0x1b4f9a]]) g.tube([x + tx * o, y, z + tz * o], [x + tx * o, y + 0.75, z + tz * o], 0.18, c, 8, true);
    addOBB(x, z, 0.25, 0.5, Math.atan2(tx, tz), y + 1);
  }
  function waterBooth(q) {
    // tiled counter with steel tank and taps, blue "drinking water" sign
    const x = q.cx - q.nx * 0.2, z = q.cz - q.nz * 0.2, y = H.PLAT;
    const g = B.get('concrete', x, z);
    g.box(x, z, y, y + 0.85, 1.3, 0.45, q.tx, q.tz, 0x6f93b5);
    g.box(x, z, y + 0.85, y + 0.92, 1.35, 0.5, q.tx, q.tz, 0xd9d9d4);
    const gs = B.get('steel', x, z);
    gs.box(x, z, y + 0.92, y + 1.9, 1.0, 0.32, q.tx, q.tz, 0xb9bec2);
    for (let i = -2; i <= 2; i++) gs.box(x + q.tx * i * 0.4 + q.nx * 0.4, z + q.tz * i * 0.4 + q.nz * 0.4, y + 1.0, y + 1.12, 0.03, 0.06, q.tx, q.tz, 0xdddddd, []);
    sign(x, z, y + 1.95, 1.2, 0.6, q.nx, q.nz, atlas.cells.water, 'signs', true);
    addOBB(x, z, 0.5, 1.35, Math.atan2(q.tx, q.tz), y + 2);
  }
  function stall(q, kind) {
    // food / book stall kiosk: steel box with a counter, shutter, fascia board on top
    const x = q.cx, z = q.cz, y = H.PLAT, hl = 1.6, hw = 1.0;
    const g = B.get('steel', x, z);
    g.box(x, z, y, y + 2.5, hl, hw, q.tx, q.tz, 0xd6d0c0);
    g.box(x, z, y + 2.5, y + 2.62, hl + 0.25, hw + 0.25, q.tx, q.tz, 0x9a9a92);
    for (const side of [-1, 1]) {
      // counter + dark interior + goods
      const fx = x + q.nx * side * (hw + 0.01), fz = z + q.nz * side * (hw + 0.01);
      g.box(fx, fz, y + 1.0, y + 2.2, hl - 0.15, 0.012, q.tx, q.tz, 0x2a2018, []);
      g.box(fx + q.nx * side * 0.2, fz + q.nz * side * 0.2, y + 0.95, y + 1.02, hl - 0.1, 0.22, q.tx, q.tz, 0xb8b8b0);
      for (let i = 0; i < 6; i++) g.box(fx + q.tx * (i - 2.5) * 0.45, fz + q.tz * (i - 2.5) * 0.45, y + 1.5, y + 1.75, 0.18, 0.03, q.tx, q.tz, [0xd64525, 0xf0c020, 0x2a7ad6, 0x30a050, 0xe8e0d0, 0x8a3ab0][(i + kind) % 6], []);
      sign(x + q.nx * side * (hw + 0.27), z + q.nz * side * (hw + 0.27), y + 2.62, 3.0, 0.6, q.nx * side, q.nz * side, atlas.cells['stall' + kind], 'signs');
      B.get('glow', fx, fz).box(fx, fz, y + 2.3, y + 2.34, 1.2, 0.03, q.tx, q.tz, 0xffffff, []);
    }
    lampPos.push([x, y + 2.4, z, 0.35]);
    addOBB(x, z, hw + 0.1, hl + 0.1, Math.atan2(q.tx, q.tz), y + 2.7);
  }

  // ---------------------------------------------------------------------------------------------------
  // foot overbridges: deck, girders, parapets, roof, piers on the platforms; stairs from the OSM steps
  // ---------------------------------------------------------------------------------------------------
  const FOB_W = 7.0;
  const decks = [];
  for (const L of fobLines) {
    for (let i = 1; i < L.length; i++) {
      const [ax, az] = L[i - 1], [bx, bz] = L[i];
      const len = Math.hypot(bx - ax, bz - az); if (len < 0.5) continue;
      const tx = (bx - ax) / len, tz = (bz - az) / len, nx = -tz, nz = tx;
      // extend a little past the joints so consecutive pieces overlap
      const ext = 1.5, x0 = ax - tx * ext, z0 = az - tz * ext, x1 = bx + tx * ext, z1 = bz + tz * ext, L2 = len + 2 * ext;
      decks.push({ x0, z0, tx, tz, nx, nz, len: L2 });
      const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
      const gc = B.get('concrete', cx, cz);
      gc.box(cx, cz, H.DECK - 0.35, H.DECK, L2 / 2, FOB_W / 2, tx, tz, 0x9b958b, []);
      // walking surface (paved)
      const gp = B.get('pave', cx, cz);
      const c4 = (o, s) => [x0 + tx * s + nx * o, H.DECK + 0.01, z0 + tz * s + nz * o];
      const uv = (p) => [p[0] / 2.4, p[2] / 2.4];
      const q = [c4(-FOB_W / 2 + 0.25, 0), c4(FOB_W / 2 - 0.25, 0), c4(FOB_W / 2 - 0.25, L2), c4(-FOB_W / 2 + 0.25, L2)];
      gp.quad(q[0], q[3], q[2], q[1], 0xd8d2c4, [uv(q[0]), uv(q[3]), uv(q[2]), uv(q[1])], [0, 1, 0]);
      // steel plate girders under the deck edges
      const gs = B.get('steel', cx, cz);
      const girder = new THREE.Color(0x6e665c).multiplyScalar(FOOTBRIDGE_AO);
      for (const side of [-1, 1]) {
        gs.box(cx + nx * side * (FOB_W / 2 - 0.4), cz + nz * side * (FOB_W / 2 - 0.4), H.DECK - 1.45, H.DECK - 0.35, L2 / 2, 0.12, tx, tz, girder, []);
        // parapet (concrete) + mesh panel + roof posts
        gc.box(cx + nx * side * (FOB_W / 2 - 0.1), cz + nz * side * (FOB_W / 2 - 0.1), H.DECK, H.DECK + 1.15, L2 / 2, 0.1, tx, tz, 0xb7ae9e, []);
        for (let s = 1; s < L2; s += 4) {
          const px = x0 + tx * s + nx * side * (FOB_W / 2 - 0.1), pz = z0 + tz * s + nz * side * (FOB_W / 2 - 0.1);
          gs.box(px, pz, H.DECK + 1.15, H.DECK + 3.4, 0.06, 0.06, tx, tz, 0x7a6f62);
        }
        gs.box(cx + nx * side * (FOB_W / 2 - 0.1), cz + nz * side * (FOB_W / 2 - 0.1), H.DECK + 1.9, H.DECK + 1.95, L2 / 2, 0.03, tx, tz, 0x7a6f62, []);
      }
      // Shallow gabled footbridge roof in the red station livery.
      const gr = B.get('roof', cx, cz);
      for (const side of [-1, 1]) {
        const r0 = [cx - tx * L2 / 2, H.DECK + 3.9, cz - tz * L2 / 2], r1 = [cx + tx * L2 / 2, H.DECK + 3.9, cz + tz * L2 / 2];
        const e0 = [r0[0] + nx * side * (FOB_W / 2 + 0.3), H.DECK + 3.35, r0[2] + nz * side * (FOB_W / 2 + 0.3)], e1 = [r1[0] + nx * side * (FOB_W / 2 + 0.3), H.DECK + 3.35, r1[2] + nz * side * (FOB_W / 2 + 0.3)];
        const col = new THREE.Color(0xc15337);
        gr.quadN(r0, r1, e1, e0, [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], col, col, col, col, [[0, 0], [0, L2], [FOB_W / 2, L2], [FOB_W / 2, 0]]);
        gs.beam([r0[0], H.DECK + 3.85, r0[2]], [r1[0], H.DECK + 3.85, r1[2]], 0.1, 0.1, 0x6a6058);
      }
      // underside lights
      for (let s = 3; s < L2; s += 6) { const lx = x0 + tx * s, lz = z0 + tz * s; B.get('glow', lx, lz).box(lx, lz, H.DECK + 3.25, H.DECK + 3.3, 0.6, 0.05, tx, tz, 0xffffff, []); if (s % 12 < 6) lampPos.push([lx, H.DECK + 3.1, lz, 0.4]); }
      // piers: where the deck crosses a platform, a pair of RCC columns on its centre line
      let lastPier = -99;
      for (let s = 0; s < L2; s += 1) {
        const px = x0 + tx * s, pz = z0 + tz * s;
        const plat = platAt(px, pz);
        if (!plat || s - lastPier < 14) continue;
        // only near the middle of the platform width
        const n = index.nearest(px, pz, 30); if (!n || n.d < EDGE + 1.8) continue;
        lastPier = s;
        for (const side of [-1, 1]) {
          const qx = px + nx * side * (FOB_W / 2 - 0.6), qz = pz + nz * side * (FOB_W / 2 - 0.6);
          gc.box(qx, qz, H.PLAT, H.DECK - 1.4, 0.35, 0.35, tx, tz, 0xa49c8e);
          addOBB(qx, qz, 0.4, 0.4, Math.atan2(tx, tz), H.DECK - 1.4);
        }
        gc.box(px, pz, H.DECK - 1.8, H.DECK - 1.4, 0.45, FOB_W / 2 - 0.2, tx, tz, 0xa49c8e);
      }
    }
  }
  const onDeck = (x, z) => {
    for (const d of decks) {
      const dx = x - d.x0, dz = z - d.z0, s = dx * d.tx + dz * d.tz, o = dx * d.nx + dz * d.nz;
      if (s >= 0 && s <= d.len && Math.abs(o) <= FOB_W / 2 - 0.15) return true;
    }
    return false;
  };
  // stairs
  const stairs = [];
  for (const st of data.steps) {
    await yieldBuild();
    const pts = []; for (let k = 0; k < st.p.length; k += 2) pts.push([st.p[k], st.p[k + 1]]);
    const dA = distToFob(...pts[0]), dB = distToFob(...pts[pts.length - 1]);
    if (Math.min(dA, dB) > 9) continue;
    if (dA < dB) pts.reverse();          // pts[0] = bottom
    const bottomPlat = platAt(...pts[0]);
    const y0 = bottomPlat ? H.PLAT : 0;
    let total = 0; const cum = [0];
    for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); cum.push(total); }
    if (total < 4) continue;
    const rise = H.DECK - y0;
    // landing: last 2.5 m flat at deck level
    const flat = Math.min(2.5, total * 0.15), run = total - flat;
    const hAt = (s) => s >= run ? H.DECK : y0 + rise * (Math.floor(s / run * Math.round(rise / 0.17)) / Math.round(rise / 0.17));
    const st2 = { pts, cum, total, run, y0, hAt, segs: [] };
    stairs.push(st2);
    const W = 3.0, nSteps = Math.round(rise / 0.17), tread = run / nSteps;
    for (let i = 1; i < pts.length; i++) {
      const [ax, az] = pts[i - 1], [bx, bz] = pts[i], len = cum[i] - cum[i - 1];
      const tx = (bx - ax) / len, tz = (bz - az) / len, nx = -tz, nz = tx;
      st2.segs.push({ ax, az, tx, tz, nx, nz, s0: cum[i - 1], len });
      const g = B.get('concrete', ax, az), gs = B.get('steel', ax, az);
      // steps along this segment
      for (let k = 0; k < nSteps; k++) {
        const sa = k * tread, sb = (k + 1) * tread;
        if (sb <= cum[i - 1] || sa >= cum[i]) continue;
        const la = Math.max(sa, cum[i - 1]) - cum[i - 1], lb = Math.min(sb, cum[i]) - cum[i - 1];
        const yTop = y0 + rise * (k + 1) / nSteps;
        const mx = ax + tx * (la + lb) / 2, mz = az + tz * (la + lb) / 2;
        g.box(mx, mz, yTop - 0.17 - 0.25, yTop, (lb - la) / 2 + 0.01, W / 2, tx, tz, k % 2 ? 0xa8a296 : 0xb0aa9e, ['bottom']);
        // yellow nosing
        B.get('paint', mx, mz).box(ax + tx * lb, az + tz * lb, yTop - 0.004, yTop + 0.004, 0.03, W / 2 - 0.05, tx, tz, 0xd9a514, ['bottom']);
      }
      // landing piece
      if (cum[i] > run) {
        const la = Math.max(run, cum[i - 1]) - cum[i - 1], lb = len, mx = ax + tx * (la + lb) / 2, mz = az + tz * (la + lb) / 2;
        g.box(mx, mz, H.DECK - 0.4, H.DECK + 0.005, (lb - la) / 2 + 0.3, W / 2, tx, tz, 0xa8a296, ['bottom']);
      }
      // side walls (parapets following the slope) + handrails + roof
      for (const side of [-1, 1]) {
        const h0 = y0 + rise * Math.min(1, cum[i - 1] / run), h1 = y0 + rise * Math.min(1, cum[i] / run);
        const p0 = [ax + nx * side * (W / 2 + 0.1), 0, az + nz * side * (W / 2 + 0.1)], p1 = [bx + nx * side * (W / 2 + 0.1), 0, bz + nz * side * (W / 2 + 0.1)];
        const q = [[p0[0], h0 - 0.5, p0[2]], [p1[0], h1 - 0.5, p1[2]], [p1[0], h1 + 1.05, p1[2]], [p0[0], h0 + 1.05, p0[2]]];
        const on = [nx * side, 0, nz * side];
        const cw = new THREE.Color(0xb7ae9e);
        if (side > 0) g.quadN(q[0], q[1], q[2], q[3], on, on, on, on, cw, cw, cw, cw, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        else g.quadN(q[0], q[3], q[2], q[1], on, on, on, on, cw, cw, cw, cw, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        const qi = q.map((p) => [p[0] - nx * side * 0.2, p[1], p[2] - nz * side * 0.2]);
        if (side < 0) g.quadN(qi[0], qi[1], qi[2], qi[3], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], cw, cw, cw, cw, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        else g.quadN(qi[0], qi[3], qi[2], qi[1], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], [-on[0], 0, -on[2]], cw, cw, cw, cw, [[0, 0], [1, 0], [1, 1], [0, 1]]);
        g.quad([q[3][0], q[3][1], q[3][2]], [q[2][0], q[2][1], q[2][2]], [qi[2][0], qi[2][1], qi[2][2]], [qi[3][0], qi[3][1], qi[3][2]], 0xc4bcad);
        gs.tube([qi[3][0] - nx * side * 0.08, h0 + 0.95, qi[3][2] - nz * side * 0.08], [qi[2][0] - nx * side * 0.08, h1 + 0.95, qi[2][2] - nz * side * 0.08], 0.025, 0xb0b4b6, 6);
        // roof posts
        for (let s = 0; s < len; s += 4) {
          const hh = y0 + rise * Math.min(1, (cum[i - 1] + s) / run);
          const px = ax + tx * s + nx * side * (W / 2 + 0.1), pz = az + tz * s + nz * side * (W / 2 + 0.1);
          gs.box(px, pz, hh + 1.05, hh + 3.3, 0.05, 0.05, tx, tz, 0x7a6f62);
        }
      }
      // stair roof (follows the slope)
      const h0 = y0 + rise * Math.min(1, cum[i - 1] / run) + 3.3, h1 = y0 + rise * Math.min(1, cum[i] / run) + 3.3;
      const gr = B.get('roof', ax, az), col = new THREE.Color(0xc15337);
      const r = [[ax - nx * (W / 2 + 0.4), h0, az - nz * (W / 2 + 0.4)], [bx - nx * (W / 2 + 0.4), h1, bz - nz * (W / 2 + 0.4)], [bx + nx * (W / 2 + 0.4), h1, bz + nz * (W / 2 + 0.4)], [ax + nx * (W / 2 + 0.4), h0, az + nz * (W / 2 + 0.4)]];
      gr.quadN(r[0], r[1], r[2], r[3], [0, 1, 0], [0, 1, 0], [0, 1, 0], [0, 1, 0], col, col, col, col, [[0, 0], [0, len], [W, len], [W, 0]]);
      // stair side colliders on the platform (the low end is open)
      for (const side of [-1, 1]) addOBB((ax + bx) / 2 + nx * side * (W / 2 + 0.1), (az + bz) / 2 + nz * side * (W / 2 + 0.1), 0.12, len / 2, Math.atan2(tx, tz), H.DECK + 1.2);
    }
    // exit sign at the bottom
    const [bx0, bz0] = pts[0], s0 = st2.segs[0];
    if (s0) sign(bx0 + s0.tx * 0.5, bz0 + s0.tz * 0.5, y0 + 2.6, 1.3, 0.65, -s0.tx, -s0.tz, atlas.cells.exit, 'signs', false);
  }
  const stairHeight = (x, z, y) => {
    let best = null;
    for (const st of stairs) for (const sg of st.segs) {
      const dx = x - sg.ax, dz = z - sg.az, s = dx * sg.tx + dz * sg.tz, o = dx * sg.nx + dz * sg.nz;
      if (s < -0.05 || s > sg.len + 0.05 || Math.abs(o) > 1.5) continue;
      const S = Math.max(0, Math.min(st.total, sg.s0 + s));
      const h = S >= st.run ? H.DECK : st.y0 + (H.DECK - st.y0) * S / st.run;
      if (y === undefined || Math.abs(h - y) < 1.2) { if (best === null || Math.abs(h - (y ?? h)) < Math.abs(best - (y ?? best))) best = h; }
    }
    return best;
  };

  // ---------------------------------------------------------------------------------------------------
  // OHE: masts + cantilevers every ~45 m, catenary + contact wire (zig-zag stagger) + droppers
  // ---------------------------------------------------------------------------------------------------
  const masts = [];
  const mastNear = (x, z) => masts.find((m) => Math.hypot(m.x - x, m.z - z) < 1.6);
  const SPAN = 45, MAST_OFF = 2.8;
  for (const t of tracks) {
    await yieldBuild();
    if (!t.el) continue;
    const supports = [];
    const phase = (t.i * 13) % SPAN;
    const n = Math.max(1, Math.round((t.len - phase) / SPAN));
    const step = t.len > SPAN ? (t.len - phase) / n : t.len;
    for (let k = 0; k <= n; k++) {
      const s = Math.min(t.len, phase + k * step);
      const p = t.at(s); supports.push({ s, p });
      if (onDeck(p.x, p.z)) continue;
      let placed = null;
      for (const side of (t.i % 2 ? [1, -1] : [-1, 1])) {
        const mx = p.x - p.tz * side * MAST_OFF, mz = p.z + p.tx * side * MAST_OFF;
        const ex = mastNear(mx, mz); if (ex) { placed = { m: ex, side }; break; }
        const other = index.nearest(mx, mz, 2.25, t.i); if (other) continue;
        if (onDeck(mx, mz) || distToFob(mx, mz) < 4.2) continue;
        const pl = platAt(mx, mz);
        const m = { x: mx, z: mz, y0: pl ? H.PLAT : 0, tx: p.tx, tz: p.tz };
        masts.push(m); placed = { m, side }; break;
      }
      if (!placed) continue;
      // cantilever from the mast to above the track
      const m = placed.m, g = B.get('steel', m.x, m.z);
      const ax = p.x, az = p.z, dx = m.x - ax, dz = m.z - az, dl = Math.hypot(dx, dz), ux = dx / dl, uz = dz / dl;
      const stag = (k % 2 ? 0.2 : -0.2);
      const cwX = ax - ux * stag, cwZ = az - uz * stag;
      g.tube([m.x - ux * 0.12, H.MESSENGER + 0.45, m.z - uz * 0.12], [ax - ux * 0.4, H.MESSENGER + 0.45, az - uz * 0.4], 0.03, 0xa9adb0, 6);      // stay tube
      g.tube([m.x - ux * 0.12, H.MESSENGER - 0.75, m.z - uz * 0.12], [ax - ux * 0.4, H.MESSENGER + 0.42, az - uz * 0.4], 0.035, 0xa9adb0, 6);    // main tube
      g.tube([ax - ux * 0.4, H.MESSENGER + 0.42, az - uz * 0.4], [ax, H.MESSENGER, az], 0.02, 0x8d9194, 4);
      g.tube([ax + ux * 0.9, H.MESSENGER - 0.55, az + uz * 0.9], [cwX, H.CONTACT + 0.04, cwZ], 0.018, 0x8d9194, 4);              // register arm
      // porcelain insulators (brown) at the mast end
      g.tube([m.x - ux * 0.15, H.MESSENGER + 0.45, m.z - uz * 0.15], [m.x - ux * 0.7, H.MESSENGER + 0.45, m.z - uz * 0.7], 0.07, 0x6b3a22, 8);
      g.tube([m.x - ux * 0.15, H.MESSENGER - 0.73, m.z - uz * 0.15], [m.x - ux * 0.65, H.MESSENGER - 0.55, m.z - uz * 0.65], 0.07, 0x6b3a22, 8);
      supports[supports.length - 1].stag = stag;
    }
    // wires
    for (let k = 1; k < supports.length; k++) {
      const a = supports[k - 1], b = supports[k];
      const sa = a.stag ?? (k % 2 ? -0.2 : 0.2), sb = b.stag ?? -sa;
      const nSeg = Math.max(2, Math.ceil((b.s - a.s) / 9));
      let prevM = null, prevC = null;
      for (let q = 0; q <= nSeg; q++) {
        const f = q / nSeg, s = a.s + (b.s - a.s) * f, p = t.at(s);
        const st = sa + (sb - sa) * f;
        const mY = H.MESSENGER - 4 * 1.05 * f * (1 - f);
        const M3 = [p.x, mY, p.z], C3 = [p.x - p.tz * st, H.CONTACT, p.z + p.tx * st];
        const gw = B.get('wire', p.x, p.z);
        if (prevM) { gw.p.push(...prevM, ...M3, ...prevC, ...C3); }
        if (q > 0 && q < nSeg) B.get('dropper', p.x, p.z).p.push(...M3, C3[0], C3[1] + 0.02, C3[2]);
        prevM = M3; prevC = C3;
      }
    }
  }
  // the masts themselves: broad-flange H-beam on a concrete foundation, galvanised grey
  for (const m of masts) {
    await yieldBuild();
    const g = B.get('steel', m.x, m.z), top = H.MESSENGER + 1.3;
    g.box(m.x, m.z, m.y0, top, 0.11, 0.012, m.tx, m.tz, 0x9fa4a6);
    g.box(m.x + m.tx * 0.1, m.z + m.tz * 0.1, m.y0, top, 0.012, 0.11, m.tx, m.tz, 0x9fa4a6);
    g.box(m.x - m.tx * 0.1, m.z - m.tz * 0.1, m.y0, top, 0.012, 0.11, m.tx, m.tz, 0x9fa4a6);
    B.get('concrete', m.x, m.z).box(m.x, m.z, m.y0 - 0.1, m.y0 + 0.3, 0.35, 0.35, m.tx, m.tz, 0x8f8a80);
    addOBB(m.x, m.z, 0.2, 0.2, Math.atan2(m.tx, m.tz), top);
  }

  // ---------------------------------------------------------------------------------------------------
  // colour-light signals at the platform ends (starters), on the left of the line, plus a few in the yard
  // ---------------------------------------------------------------------------------------------------
  const signals = [];
  for (const plat of platforms) for (const f of plat.faceList) {
    const t = tracks[f.t];
    for (const [s, dir] of [[f.s1 + 12, 1], [f.s0 - 12, -1]]) {
      if (s < 5 || s > t.len - 5) continue;
      const p = t.at(s);
      // IR drives on the left: signal on the left of the direction of travel
      for (const side of [1, -1]) {
        const lx = -p.tz * dir * side, lz = p.tx * dir * side;
        const x = p.x + lx * 2.3, z = p.z + lz * 2.3;
        if (index.nearest(x, z, 1.95, t.i) || signals.some((q) => Math.hypot(q.x - x, q.z - z) < 1.5)) continue;
        signals.push({ x, z, fx: -p.tx * dir, fz: -p.tz * dir, t: f.t, s, dir, y0: platAt(x, z) ? H.PLAT : 0 });
        break;
      }
    }
  }
  const sigLamps = [];
  for (const sg of signals) {
    const g = B.get('steel', sg.x, sg.z), y0 = sg.y0;
    g.tube([sg.x, y0, sg.z], [sg.x, y0 + 4.2, sg.z], 0.07, 0x8d9194, 8);
    g.box(sg.x, sg.z, y0, y0 + 0.4, 0.3, 0.3, sg.fx, sg.fz, 0x8f8a80);
    // head: black box with four aspects (from top: yellow, green, red, yellow) + hoods, white-black backplate
    const hx = sg.x + sg.fx * 0.12, hz = sg.z + sg.fz * 0.12, hy = y0 + 3.0;
    g.box(hx, hz, hy, hy + 1.35, 0.12, 0.2, sg.fx, sg.fz, 0x141414, []);
    g.box(hx - sg.fx * 0.1, hz - sg.fz * 0.1, hy - 0.1, hy + 1.45, 0.02, 0.36, sg.fx, sg.fz, 0x141414, []);
    g.box(hx - sg.fx * 0.1, hz - sg.fz * 0.1, hy + 1.45, hy + 1.6, 0.02, 0.36, sg.fx, sg.fz, 0xf0f0f0, []);
    const lamps = [];
    [0xffb000, 0x10d060, 0xff2010, 0xffb000].forEach((c, i) => {
      const ly = hy + 1.15 - i * 0.3, lx = hx + sg.fx * 0.125, lz = hz + sg.fz * 0.125;
      g.box(lx + sg.fx * 0.08, lz + sg.fz * 0.08, ly + 0.1, ly + 0.12, 0.08, 0.1, sg.fx, sg.fz, 0x141414, []);   // hood
      const k = sigLamps.length;
      sigLamps.push({ x: lx, y: ly, z: lz, fx: sg.fx, fz: sg.fz, color: new THREE.Color(c) });
      lamps.push(k);
    });
    sg.lamps = lamps; sg.aspect = 2;   // red
    addOBB(sg.x, sg.z, 0.3, 0.3, 0, y0 + 4.2);
  }
  // signal lamps: instanced discs so aspects can change
  const lampGeo = new THREE.CircleGeometry(0.085, 12);
  const sigIM = new THREE.InstancedMesh(lampGeo, new THREE.MeshBasicMaterial({ toneMapped: false }), Math.max(1, sigLamps.length));
  sigLamps.forEach((l, i) => { dummy.position.set(l.x, l.y, l.z); dummy.rotation.set(0, Math.atan2(l.fx, l.fz), 0); dummy.updateMatrix(); sigIM.setMatrixAt(i, dummy.matrix); });
  const setAspect = (sg, aspect) => {
    sg.aspect = aspect;
    sg.lamps.forEach((k, i) => { const lit = i === aspect || (aspect === 4 && (i === 0 || i === 3)); sigIM.setColorAt(k, lit ? sigLamps[k].color.clone().multiplyScalar(3) : sigLamps[k].color.clone().multiplyScalar(0.08)); });
    if (sigIM.instanceColor) sigIM.instanceColor.needsUpdate = true;
  };
  signals.forEach((sg) => setAspect(sg, 2));
  sigIM.name = 'rail:signal-lamps'; root.add(sigIM);

  // ---------------------------------------------------------------------------------------------------
  // meshes
  // ---------------------------------------------------------------------------------------------------
  const meshes = B.meshes(M, {
    shadows: { steel: [true, true], roof: [true, true], concrete: [true, true], pave: [false, true], ballast: [false, true], rail: [false, true], signs: [true, false], glow: [false, false], led: [false, false] },
    lines: { wire: true, dropper: true },
  });
  for (const m of meshes) {
    if (m.userData.mat === 'dropper') m.userData.lodFar = 220;
    if (m.userData.mat === 'wire') m.userData.lodFar = 900;
    root.add(m);
  }

  // ---------------------------------------------------------------------------------------------------
  // trains
  // ---------------------------------------------------------------------------------------------------
  const hornFns = [];
  const trains = await buildTrains(root, {
    tracks, index, platforms, H, quality, onNight, horn: (e) => { hornFns.forEach((f) => f(e)); ctx.onHorn?.(e); },
    signals, setAspect, along, addOBB,
  });

  // ---------------------------------------------------------------------------------------------------
  // LOD by camera distance (tiles): wires/droppers/sleepers fade out at range
  // ---------------------------------------------------------------------------------------------------
  const lodList = root.children.filter((o) => o.userData.lodFar);
  for (const o of lodList) { o.geometry.computeBoundingSphere(); o.userData.c = (o.isInstancedMesh ? (o.computeBoundingSphere(), o.boundingSphere) : o.geometry.boundingSphere).clone(); }
  function updateLod(cp) {
    for (const o of lodList) {
      const c = o.userData.c, d = c.center.distanceTo(cp) - c.radius;
      o.visible = d < o.userData.lodFar && d >= (o.userData.lodNear ?? -Infinity);
    }
  }
  if (!ctx.externalCamera) {
    const previous = scene.onBeforeRender;
    scene.onBeforeRender = function(renderer, sc, camera, ...rest) {
      previous?.call(this, renderer, sc, camera, ...rest);
      updateLod(camera.position);
    };
  }

  // ---------------------------------------------------------------------------------------------------
  // walk surfaces
  // ---------------------------------------------------------------------------------------------------
  function heightAt(x, z, y) {
    const cand = [];
    if (onDeck(x, z)) cand.push(H.DECK);
    const sh = stairHeight(x, z, y); if (sh !== null) cand.push(sh);
    if (platAt(x, z)) cand.push(H.PLAT);
    if (!cand.length) return null;
    if (y === undefined) return Math.max(...cand);
    // the highest surface at or below the feet (+0.6 m step-up), else the lowest one
    let best = null;
    for (const h of cand) if (h <= y + 0.6 && (best === null || h > best)) best = h;
    return best;
  }

  const update = (dt, t) => { trains.update(dt, t); };
  console.log(`[rail] tracks ${tracks.length} (${(tracks.reduce((a, t) => a + t.len, 0) / 1000).toFixed(1)} km), platforms ${platforms.length}, masts ${masts.length}, signals ${signals.length}, stairs ${stairs.length}, meshes ${meshes.length}, colliders ${colliders.length}, lamps ${lampPos.length}`);
  return {
    colliders, walkSurfaces: heightAt, updateLod, update, lampPos, trains, heights: H, root,
    onHorn: (fn) => hornFns.push(fn),
    platforms: platforms.map((p) => ({ ref: p.ref, poly: p.poly, sections: p.sections.filter((_, i) => i % 10 === 0).map((q) => ({ x: q.cx, z: q.cz, w: q.w, tx: q.tx, tz: q.tz })) })),
    stationCentre: { x: stationC[0], z: stationC[1] },
  };
}
