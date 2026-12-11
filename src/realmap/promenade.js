// Riverside promenade of the real JP Ganga Path (agent real-life). Along the at-grade river-side
// carriageway (eastbound, Digha -> Collectorate) the 1 m parapet becomes a low kerb (road.js asks
// promenadeAt) and a 6.6 m granite-paved walk runs outside it: blue-white railing on a granite ledge,
// ornamental lamps, green benches and planters as in the real photos, and stairs down the embankment
// where the river comes close (Digha). Also: a road frame (s along the road, u across, + = river)
// used by life.js, a sceneryRow streamer (same semantics as world.js) and the walk-height queries.
import * as THREE from 'three';
import { A, pbrTop } from '../core/assets.js';
import { paverLook, concreteLook, grimeLook } from './road-look.js';   // [rx-road]
import { box, cyl, paint, merge, rng } from '../core/geo.js';
import { Tiles, Streamer } from './batch.js';
import { EMB, CW_OUT, PARAPET } from './data.js';
import { waveMaterial } from '../env/city-life.js';
import { shrubGeometry, foliageMaterial } from './trees.js';   // [polish3]
import { lightPool } from '../core/tex.js';

export const PU0 = PARAPET + 0.15;      // promenade inner edge (the kerb's outer edge)
export const PW = 6.6;                   // width of the walk
export const PU1 = PU0 + PW;             // outer edge (railing ledge)
export const PY = 0.2;                   // walking surface (kerb height)
export const LEDGE = 0.45;               // granite ledge under the railing
export const RAIL_U = PU1 - 0.22;
export const BANK_TOP = PY - 0.4;     // riverside.js starts its stone pitching here, under the outer edge
// stairs down the embankment to the river bank
export const STAIR_W = 2.8, STAIR_N = 30, STAIR_END = PU0 + EMB * 2 + 0.5;
const STAIR_RUN = (STAIR_END - PU1) / STAIR_N, STAIR_RISE = (PY + EMB + 0.15) / STAIR_N;
export const STAIR_S = [380, 720, 1060];   // Digha: the river is 70-230 m from the road here

// ---------------------------------------------------------------- where the promenade runs
// eastbound carriageway only, at grade (no viaduct within ±3 samples), away from the end pads
export function promenadeAt(c, i) {
  if (c.dir !== 1) return false;
  if (!c._prom) {
    const P = c._prom = new Uint8Array(c.n);
    for (let k = 0; k < c.n; k++) {
      let ok = c.s[k] > 70 && c.s[k] < c.len - 70;
      for (let j = Math.max(0, k - 3); ok && j <= Math.min(c.n - 1, k + 3); j++) if (c.b[j] === 1) ok = false;
      P[k] = ok ? 1 : 0;
    }
  }
  return c._prom[i] === 1;
}

// ---------------------------------------------------------------- road frame on a carriageway
export class RoadFrame {
  constructor(c, index, ci = 0) {
    this.c = c; this.index = index; this.ci = ci; this.q = {};
    this.step = c.len / (c.n - 1);
  }
  idx(s) {   // sample index with c.s[i] <= s < c.s[i+1]
    const c = this.c; let i = Math.max(0, Math.min(c.n - 2, Math.floor(s / this.step)));
    while (i > 0 && c.s[i] > s) i--;
    while (i < c.n - 2 && c.s[i + 1] <= s) i++;
    return i;
  }
  // world position at (s, u); out also gets the normal (+u), tangent and river-facing yaw
  at(s, u, out = {}) {
    const c = this.c, i = this.idx(s), j = i + 1, t = Math.max(0, Math.min(1, (s - c.s[i]) / (c.s[j] - c.s[i] || 1)));
    let nx = c.nx[i] + (c.nx[j] - c.nx[i]) * t, nz = c.nz[i] + (c.nz[j] - c.nz[i]) * t; const l = Math.hypot(nx, nz) || 1; nx /= l; nz /= l;
    out.x = c.x[i] + (c.x[j] - c.x[i]) * t + nx * u; out.z = c.z[i] + (c.z[j] - c.z[i]) * t + nz * u;
    out.nx = nx; out.nz = nz; out.tx = c.tx[i]; out.tz = c.tz[i];
    out.i = i; out.yaw = Math.atan2(nx, nz);   // facing +u
    return out;
  }
  // (s, u) of a world point; `hint` = a sample index near it (local search), else a grid query
  near(x, z, hint = -1, out = {}) {
    const c = this.c;
    let i = hint;
    if (i < 0 || i >= c.n) {
      const r = this.index.query(x, z, 400, this.ci, this.q);
      if (r) i = r.i;
      else {   // far from the road (load-time lookups only): brute force
        let bd = Infinity; i = 0;
        for (let k = 0; k < c.n; k += 4) { const d = (c.x[k] - x) ** 2 + (c.z[k] - z) ** 2; if (d < bd) { bd = d; i = k; } }
        if (bd > 1500 * 1500) { out.i = -1; return out; }
      }
    }
    for (let pass = 0; pass < 8; pass++) {
      let best = i, bd = Infinity;
      for (let k = Math.max(0, i - 10); k <= Math.min(c.n - 1, i + 10); k++) { const d = (c.x[k] - x) ** 2 + (c.z[k] - z) ** 2; if (d < bd) { bd = d; best = k; } }
      const moved = best !== i && (best === Math.max(0, i - 10) || best === Math.min(c.n - 1, i + 10));
      i = best; if (!moved) break;
    }
    const dx = x - c.x[i], dz = z - c.z[i];
    out.i = i; out.u = dx * c.nx[i] + dz * c.nz[i]; out.s = c.s[i] + dx * c.tx[i] + dz * c.tz[i];
    return out;
  }
}

// ---------------------------------------------------------------- distance-streamed instance rows
// Same contract as world.js W.sceneryRow: instances are compacted to the ones near the camera.
export function ensureSceneryRows(W) {
  if (W.sceneryRow) return;
  const rows = [], frustum = new THREE.Frustum(), proj = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const last = new THREE.Vector3(Infinity, 0, Infinity), lastQ = new THREE.Quaternion();
  W.refreshScenery = () => last.set(Infinity, 0, Infinity);
  W.sceneryRow = (meshes, locations, distance) => {
    if (!meshes.length) return;
    const batches = meshes.map((mesh) => {
      mesh.frustumCulled = false; mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return { mesh, matrices: mesh.instanceMatrix.array.slice(), colors: mesh.instanceColor?.array.slice() };
    });
    const row = { batches, locations, distance };
    rows.push(row);
    for (const b of batches) { b.mesh.count = 0; b.mesh.visible = false; }
    last.set(Infinity, 0, Infinity);
    return () => { const i = rows.indexOf(row); if (i >= 0) rows.splice(i, 1); };
  };
  const up0 = W.updateScenery;
  W.updateScenery = (camera, dt, actor) => {
    up0(camera, dt, actor);
    if (camera.position.distanceToSquared(last) < 4 && Math.abs(camera.quaternion.dot(lastQ)) > 0.9998) return;
    last.copy(camera.position); lastQ.copy(camera.quaternion);
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const { batches, locations, distance } of rows) {
      let count = 0;
      for (let i = 0; i < locations.length; i++) {
        sphere.center.copy(locations[i]); sphere.radius = 12;
        const d2 = sphere.center.distanceToSquared(camera.position);
        if (d2 > distance * distance || (d2 > 75 * 75 && !frustum.intersectsSphere(sphere))) continue;
        for (const { mesh, matrices, colors } of batches) {
          const dstM = mesh.instanceMatrix.array, dOff = count * 16, sOff = i * 16;
          for (let k = 0; k < 16; k++) dstM[dOff + k] = matrices[sOff + k];
          if (colors) {
            const dstC = mesh.instanceColor.array, dcOff = count * 3, scOff = i * 3;
            dstC[dcOff] = colors[scOff]; dstC[dcOff + 1] = colors[scOff + 1]; dstC[dcOff + 2] = colors[scOff + 2];
          }
        }
        count++;
      }
      for (const { mesh } of batches) {
        mesh.visible = count > 0; mesh.count = count;
        if (count) {
          mesh.instanceMatrix.clearUpdateRanges();
          mesh.instanceMatrix.addUpdateRange(0, count * 16);
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) {
            mesh.instanceColor.clearUpdateRanges();
            mesh.instanceColor.addUpdateRange(0, count * 3);
            mesh.instanceColor.needsUpdate = true;
          }
        }
      }
    }
  };
}

// instanced copies of one geometry at [{x, y, z, yaw}], streamed by distance
export function instanceRow(W, scene, geo, mat, spots, distance, shadow = false) {
  const im = new THREE.InstancedMesh(geo, mat, spots.length), o = new THREE.Object3D();
  spots.forEach((p, k) => { o.position.set(p.x, p.y, p.z); o.rotation.set(0, p.yaw || 0, 0); o.updateMatrix(); im.setMatrixAt(k, o.matrix); });
  im.castShadow = shadow; im.receiveShadow = true; scene.add(im);
  W.sceneryRow([im], spots.map((p) => new THREE.Vector3(p.x, p.y + 1, p.z)), distance);
  return im;
}

function canvasTex(w, h, draw, repeat = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------------------------------------------------------------- build
export function buildPromenade(scene, W, quality = {}, opts = {}) {
  const eb = W.cws[0], F = new RoadFrame(eb, W.index, 0), R = rng(5150);
  ensureSceneryRows(W);
  // runs of consecutive promenade samples -> [s0, s1]
  const runs = [];
  for (let i = 0; i < eb.n; i++) {
    if (!promenadeAt(eb, i)) continue;
    let j = i; while (j + 1 < eb.n && promenadeAt(eb, j + 1)) j++;
    if (j > i) runs.push({ s0: eb.s[i], s1: eb.s[j], i0: i, i1: j });
    i = j;
  }
  // at-grade ghats on the promenade (riverside.js): their steps start at the railing, which opens for them
  const ghatOpen = (W.ghatZones || []).filter((g) => g.kind === 'grade' && g.prom).map((g) => ({ s: eb.s[g.i], h: g.W / 2 + 0.7 }));
  // An at-grade ghat built without the promenade (its centre is off the walk, LCT Ghat by the viaduct end) that a
  // run still reaches: the run stops at the outer face of the ghat's side wall instead of paving over its flight.
  for (const g of (W.ghatZones || []).filter((z) => z.kind === 'grade' && !z.prom)) {
    const a = eb.s[g.i] - g.W / 2 - 0.6, b = eb.s[g.i] + g.W / 2 + 0.6;
    for (let k = runs.length - 1; k >= 0; k--) {
      const r = runs[k]; if (r.s1 <= a || r.s0 >= b) continue;
      const parts = [];
      if (r.s0 < a - 4) parts.push({ ...r, s1: a });
      if (r.s1 > b + 4) parts.push({ ...r, s0: b });
      runs.splice(k, 1, ...parts);
    }
  }
  const runAt = (s) => runs.find((r) => s >= r.s0 && s <= r.s1);
  const inGhat = (s, pad = 0) => ghatOpen.find((g) => Math.abs(s - g.s) < g.h + pad);
  const stairs = STAIR_S.filter((s) => { const r = runAt(s); return r && s > r.s0 + 10 && s < r.s1 - 10 && !inGhat(s, 12); })
    .map((s) => { const a = F.at(s, 0); return { s, i: a.i, x: a.x, z: a.z, nx: a.nx, nz: a.nz }; });
  const inStair = (s, pad = 0) => stairs.find((st) => Math.abs(s - st.s) < STAIR_W / 2 + pad);
  const inOpen = (s, pad = 0) => inStair(s, pad) || inGhat(s, pad);

  // ---- materials ----
  const tiles = canvasTex(256, 256, (g, w) => {
    // weathered granite pavers (60 cm), dust in the joints, a few stains: no checkerboard
    g.fillStyle = '#7c776f'; g.fillRect(0, 0, w, w);
    const n = 4, sz = w / n;
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const k = 136 + (((a * 5 + b * 3) % 4) - 1.5) * 3 + Math.random() * 4;
      g.fillStyle = `rgb(${k + 5},${k + 1},${k - 7})`; g.fillRect(a * sz + 1.5, b * sz + 1.5, sz - 3, sz - 3);
      for (let d = 0; d < 140; d++) { g.fillStyle = `rgba(${Math.random() < 0.55 ? '52,46,38' : '220,214,200'},${(Math.random() * 0.1).toFixed(2)})`; g.fillRect(a * sz + Math.random() * sz, b * sz + Math.random() * sz, 1.5, 1.5); }
    }
    for (let d = 0; d < 18; d++) { g.fillStyle = `rgba(70,58,44,${(Math.random() * 0.07).toFixed(3)})`; g.beginPath(); g.arc(Math.random() * w, Math.random() * w, 6 + Math.random() * 26, 0, 7); g.fill(); }
  });
  // [rx-road] granite pavers with dirt in the joints / weathered stone and concrete (src/realmap/road-look.js)
  const deckMat = paverLook({}, { granite: true }); void tiles;
  const stoneMat = concreteLook({ side: THREE.DoubleSide }, { formwork: 0 });
  const railTex = canvasTex(64, 32, (g) => {
    g.clearRect(0, 0, 64, 32);
    // dense pickets, blue and white alternating, as photographed (about 12 cm pitch)
    g.fillStyle = '#2b4f97'; g.fillRect(3, 0, 24, 32);
    g.fillStyle = '#e9e6dc'; g.fillRect(35, 0, 24, 32);
  });
  railTex.colorSpace = THREE.SRGBColorSpace;
  const railMat = grimeLook(new THREE.MeshStandardMaterial({ map: railTex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.15 }), { bottom: PY, height: 1.3 });   // [rx-road]
  const postMat = grimeLook(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.2 }), { bottom: PY, height: 1.3 });   // [rx-road]

  // ---- deck, ledge, outer wall, railing, posts (2 m pieces along the curve) ----
  const T = new Tiles(500), UP = [0, 1, 0];
  const cGran = new THREE.Color(0x9d968a), cWall = new THREE.Color(0x8c8273), cDark = new THREE.Color(0x4d4a46);
  const cCream = new THREE.Color(0xd9cfb4), cRed = new THREE.Color(0x2d5196), cStep = new THREE.Color(0xb3ab9d);   // [polish3] blue top rail, as the blue-white railing in the photos
  const a = {}, b = {};
  const P = (p, u, y) => [p.x + p.nx * (u), y, p.z + p.nz * (u)];
  const ST = 2;
  for (const run of runs) {
    const cuts = ghatOpen.flatMap((g) => [g.s - g.h, g.s + g.h]).filter((c) => c > run.s0 && c < run.s1);
    for (let s = run.s0, s2; s < run.s1 - 0.01; s = s2) {
      s2 = Math.min(run.s1, s + ST, ...cuts.filter((c) => c > s + 0.01));
      F.at(s, 0, a); F.at(s2, 0, b);
      const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2, out = [a.nx, 0, a.nz], inn = [-a.nx, 0, -a.nz];
      const uv = (u0, u1) => [[s / 2.4, u0 / 2.4], [s / 2.4, u1 / 2.4], [s2 / 2.4, u1 / 2.4], [s2 / 2.4, u0 / 2.4]];
      T.get(mx, mz, 'deck').quad(P(a, PU0, PY), P(a, PU1 - LEDGE, PY), P(b, PU1 - LEDGE, PY), P(b, PU0, PY), UP, uv(PU0, PU1 - LEDGE));
      const st = inStair((s + s2) / 2, 0.6) || inGhat((s + s2) / 2);
      const S = T.get(mx, mz, 'stone');
      // (the stone-pitched bank below the outer edge is riverside.js's embankment slope, from BANK_TOP)
      if (st) {
        // stair opening: deck runs to the edge, no ledge or railing
        T.get(mx, mz, 'deck').quad(P(a, PU1 - LEDGE, PY), P(a, PU1, PY), P(b, PU1, PY), P(b, PU1 - LEDGE, PY), UP, uv(PU1 - LEDGE, PU1));
        continue;
      }
      S.quad(P(a, PU1 - LEDGE, PY), P(b, PU1 - LEDGE, PY), P(b, PU1 - LEDGE, PY + 0.3), P(a, PU1 - LEDGE, PY + 0.3), inn, null, cGran);
      S.quad(P(a, PU1 - LEDGE, PY + 0.3), P(a, PU1, PY + 0.3), P(b, PU1, PY + 0.3), P(b, PU1 - LEDGE, PY + 0.3), UP, null, cGran);
      S.quad(P(a, PU1, PY + 0.3), P(b, PU1, PY + 0.3), P(b, PU1, BANK_TOP - 0.05), P(a, PU1, BANK_TOP - 0.05), out, null, cWall);
      // railing panel (slats) + top rail
      const y0 = PY + 0.3, y1 = PY + 1.22;
      T.get(mx, mz, 'rail').quad(P(a, RAIL_U, y0 + 0.06), P(b, RAIL_U, y0 + 0.06), P(b, RAIL_U, y1), P(a, RAIL_U, y1), inn, [[s / 0.24, 0], [s2 / 0.24, 0], [s2 / 0.24, 1], [s / 0.24, 1]]);
      const R2 = T.get(mx, mz, 'post');
      for (const [yy, col] of [[y1, cRed], [y0 + 0.5, cCream]]) {
        R2.quad(P(a, RAIL_U - 0.04, yy + 0.07), P(a, RAIL_U + 0.04, yy + 0.07), P(b, RAIL_U + 0.04, yy + 0.07), P(b, RAIL_U - 0.04, yy + 0.07), UP, null, col);
        R2.quad(P(a, RAIL_U - 0.04, yy), P(b, RAIL_U - 0.04, yy), P(b, RAIL_U - 0.04, yy + 0.07), P(a, RAIL_U - 0.04, yy + 0.07), inn, null, col);
        R2.quad(P(a, RAIL_U + 0.04, yy), P(b, RAIL_U + 0.04, yy), P(b, RAIL_U + 0.04, yy + 0.07), P(a, RAIL_U + 0.04, yy + 0.07), out, null, col);
      }
      // post at the start of the piece
      const tx = a.tx * 0.06, tz = a.tz * 0.06, px = a.x + a.nx * RAIL_U, pz = a.z + a.nz * RAIL_U, nx = a.nx * 0.06, nz = a.nz * 0.06;
      const c4 = [[px - nx - tx, pz - nz - tz], [px + nx - tx, pz + nz - tz], [px + nx + tx, pz + nz + tz], [px - nx + tx, pz - nz + tz]];
      for (let k = 0; k < 4; k++) { const [x0, z0] = c4[k], [x1, z1] = c4[(k + 1) % 4]; R2.quad([x0, y0, z0], [x1, y0, z1], [x1, y1 + 0.1, z1], [x0, y1 + 0.1, z0], [(x0 + x1) / 2 - px, 0, (z0 + z1) / 2 - pz], null, cCream); }
    }
    // end caps: close the step between this profile and the plain embankment slope next to it (riverside.js)
    for (const [s, dir] of [[run.s0, -1], [run.s1, 1]]) {
      F.at(s, 0, a);
      const S = T.get(a.x, a.z, 'stone'), w = [a.tx * dir, 0, a.tz * dir];
      S.quad(P(a, PU0, PY), P(a, PU1, PY + 0.3), P(a, PU1, BANK_TOP), P(a, PU0, -0.4), w, null, cWall);
      S.quad(P(a, PU0, -0.4), P(a, PU1, BANK_TOP), P(a, PU0 + 20, -10.3), P(a, PU0 + 20, -10.3), w, null, cWall);
    }
  }
  // stairs down the embankment
  for (const st of stairs) {
    const S = T.get(st.x, st.z, 'stone');
    const h = STAIR_W / 2;
    const at = (u, w, y) => { F.at(st.s + w, u, a); return [a.x, y, a.z]; };
    for (let k = 0; k < STAIR_N; k++) {
      const u0 = PU1 + k * STAIR_RUN, u1 = u0 + STAIR_RUN, yT = PY - (k + 1) * STAIR_RISE;
      S.quad(at(u0, -h, yT), at(u1, -h, yT), at(u1, h, yT), at(u0, h, yT), UP, null, k % 2 ? cStep : cGran);
      S.quad(at(u0, -h, yT + STAIR_RISE), at(u0, h, yT + STAIR_RISE), at(u0, h, yT), at(u0, -h, yT), [st.nx, 0, st.nz], null, cWall);
    }
    // cheek walls (0.9 m above the nosing line) on both sides, down to the embankment
    for (const w of [-h - 0.15, h + 0.15]) {
      const top0 = PY + 0.9, top1 = PY - STAIR_N * STAIR_RISE + 0.9;
      S.quad(at(PU1 - LEDGE, w, top0), at(STAIR_END, w, top1), at(STAIR_END, w, top1 - 1.4), at(PU1 - LEDGE, w, top0 - 1.4), null, null, cWall);
    }
  }
  const stream = new Streamer();
  const meshes = T.meshes({ deck: deckMat, stone: stoneMat, rail: railMat, post: postMat }, { shadow: { post: true, stone: true } });
  for (const m of meshes) { scene.add(m); stream.add(m, m.material === railMat || m.material === postMat ? 900 : 1600, true); }
  const up0 = W.updateScenery;
  W.updateScenery = (camera, dt, actor) => { up0(camera, dt, actor); stream.update(camera.position); };
  stream.update(new THREE.Vector3(eb.x[0], 0, eb.z[0]), true);

  // ---- furniture: ornamental lamps, benches, planters ----
  const lamps = [], benches = [], planters = [];
  for (const run of runs) {
    for (let s = run.s0 + 12; s < run.s1 - 6; s += 30) {
      if (inOpen(s, 3)) continue;
      const p = F.at(s, PU1 - 0.62); lamps.push({ x: p.x, y: PY, z: p.z, yaw: Math.atan2(p.nz, -p.nx), s });   // arm over the walk
    }
    for (let s = run.s0 + 27; s < run.s1 - 6; s += 30) {
      if (inOpen(s, 3) || (opts.benchAt && !opts.benchAt(s))) continue;   // the chowpati stalls take the railing there
      const p = F.at(s, PU1 - 1.05); benches.push({ x: p.x, y: PY, z: p.z, yaw: p.yaw + Math.PI, s, nx: p.nx, nz: p.nz, tx: p.tx, tz: p.tz });
    }
    for (let s = run.s0 + 42; s < run.s1 - 10; s += 60) {
      if (inOpen(s, 6)) continue;
      const p = F.at(s, PU0 + 3.7); planters.push({ x: p.x, y: PY, z: p.z, yaw: Math.atan2(-p.tz, p.tx), heading: Math.atan2(p.tx, p.tz), s });
    }
  }
  // ornamental lamp (black cast iron, gold rings, scroll arm, bell lantern) from the real promenade photo
  const black = 0x1d2126, gold = 0xa8893e;
  const lampBody = merge([
    paint(cyl(0.16, 0.2, 0.55, 10, 0, 0.27, 0), black), paint(cyl(0.18, 0.18, 0.06, 10, 0, 0.58, 0), gold),
    paint(cyl(0.055, 0.075, 4.1, 8, 0, 2.6, 0), black), paint(cyl(0.085, 0.085, 0.07, 8, 0, 1.4, 0), gold),
    paint(cyl(0.08, 0.08, 0.06, 8, 0, 3.9, 0), gold), paint(cyl(0.0, 0.05, 0.32, 8, 0, 4.82, 0), gold),
    paint(new THREE.TorusGeometry(0.34, 0.022, 5, 14, Math.PI * 1.15).rotateZ(-0.1).translate(0.34, 4.32, 0), black),
    paint(new THREE.TorusGeometry(0.11, 0.016, 4, 10).translate(0.3, 4.28, 0), gold),
    paint(cyl(0.04, 0.22, 0.24, 10, 0.66, 4.1, 0), black), paint(cyl(0.012, 0.012, 0.18, 4, 0.66, 4.3, 0), black),
  ]);
  const glowG = new THREE.SphereGeometry(0.13, 10, 8).scale(1, 1.25, 1).translate(0.66, 3.92, 0);
  const glowMat = new THREE.MeshStandardMaterial({ color: 0xfff1d0, emissive: 0xffd9a0, emissiveIntensity: 0.15, roughness: 0.3 });
  W.nightSet.push((n) => { glowMat.emissiveIntensity = 0.15 + n * 9; }); waveMaterial(glowMat);   // env-life
  const iron = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 });
  instanceRow(W, scene, lampBody, iron, lamps, 520, true);
  instanceRow(W, scene, glowG, glowMat, lamps, 520);
  lamps.forEach((l, k) => { W.addOBB(l.x, l.z, 0.2, 0.2); if (k % 2 === 0) W.lampPos.push([l.x + Math.cos(l.yaw) * 0.66, PY + 3.9, l.z - Math.sin(l.yaw) * 0.66, 0.45]); });
  // green slatted bench with cast-iron ends; local +z = facing direction, seat top at 0.45
  const green = 0x2f5a3c, bparts = [];
  for (let k = 0; k < 3; k++) bparts.push(paint(box(1.8, 0.04, 0.12, 0, 0.43, -0.16 + k * 0.15), green));
  for (let k = 0; k < 2; k++) bparts.push(paint(box(1.8, 0.11, 0.035, 0, 0.62 + k * 0.17, -0.27 - k * 0.03), green));
  for (const sx of [-0.8, 0.8]) {
    bparts.push(paint(box(0.06, 0.42, 0.06, sx, 0.21, 0.12), black), paint(box(0.06, 0.88, 0.06, sx, 0.44, -0.26), black));
    bparts.push(paint(box(0.06, 0.05, 0.5, sx, 0.41, -0.06), black), paint(box(0.06, 0.04, 0.36, sx, 0.63, 0.0), black));
  }
  const benchG = merge(bparts);
  instanceRow(W, scene, benchG, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.15 }), benches, 260, true);
  benches.forEach((bn) => W.addOBB(bn.x, bn.z, 0.92, 0.32, bn.yaw));
  // granite planter with a brass fence, shrubs and a sapling; local x = along the road
  const pparts = [paint(box(3.0, 0.5, 1.3, 0, 0.25, 0), 0x222325), paint(box(3.1, 0.07, 1.4, 0, 0.53, 0), 0x77736d), paint(box(2.8, 0.05, 1.1, 0, 0.55, 0), 0x4e3d2c)];
  for (const sx of [-1.35, -0.45, 0.45, 1.35]) for (const sz of [-0.55, 0.55]) pparts.push(paint(cyl(0.015, 0.015, 0.38, 5, sx, 0.75, sz), 0xc9a64a));
  for (const sz of [-0.55, 0.55]) for (const y of [0.78, 0.92]) pparts.push(paint(box(2.7, 0.02, 0.02, 0, y, sz), 0xc9a64a));
  for (const sx of [-1.35, 1.35]) for (const y of [0.78, 0.92]) pparts.push(paint(box(0.02, 0.02, 1.1, sx, y, 0), 0xc9a64a));
  // a young tree tied to a bamboo stake, as in the photo (its crown and the shrubs are leaf clusters below)
  pparts.push(paint(cyl(0.02, 0.03, 2.4, 5, 0.25, 1.75, 0.05), 0x8a7650), paint(cyl(0.025, 0.035, 1.9, 5, 0.2, 1.5, 0), 0x5a4a36));
  instanceRow(W, scene, merge(pparts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }), planters, 320, true);
  planters.forEach((p) => W.addOBB(p.x, p.z, 0.7, 1.55, p.heading));
  { // [polish3] planter shrubs and the sapling's crown: leaf-cluster domes (trees.js) instead of faceted blobs
    const geo = shrubGeometry(R), mat = foliageMaterial('planter', 0.5), spots = [], o = new THREE.Object3D(), col = new THREE.Color();
    for (const p of planters) {
      const ca = Math.cos(p.yaw), sa = Math.sin(p.yaw), at = (lx, lz) => [p.x + lx * ca + lz * sa, p.z - lx * sa + lz * ca];
      for (const lx of [-1.05, -0.4, 0.4, 1.05]) { const [x, z] = at(lx + (R() - 0.5) * 0.15, (R() - 0.5) * 0.3); spots.push([x, PY + 0.5, z, 0.75 + R() * 0.25, 0.55 + R() * 0.25]); }
      const [x, z] = at(0.2, 0); spots.push([x, PY + 1.95, z, 0.9 + R() * 0.25, 0.85 + R() * 0.2]);
    }
    const im = new THREE.InstancedMesh(geo, mat, Math.max(1, spots.length));
    spots.forEach(([x, y, z, w, h], k) => { o.position.set(x, y, z); o.rotation.set(0, R() * 6.28, 0); o.scale.set(w, h, w); o.updateMatrix(); im.setMatrixAt(k, o.matrix); im.setColorAt(k, col.setHSL(0.2 + R() * 0.07, 0.3 + R() * 0.15, 0.36 + R() * 0.1)); });
    im.castShadow = true; im.receiveShadow = true; im.name = 'planter shrubs'; scene.add(im);
    W.sceneryRow([im], spots.map(([x, y, z]) => new THREE.Vector3(x, y, z)), 320);
  }

  // warm pools on the paving under the lamps (additive decals, night only)
  {
    const g = new THREE.PlaneGeometry(7, 7); g.rotateX(-Math.PI / 2);
    const c = document.createElement('canvas'); c.width = c.height = 128;
    const x = c.getContext('2d'), gr = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    gr.addColorStop(0, 'rgba(255,214,160,1)'); gr.addColorStop(0.45, 'rgba(255,190,120,.35)'); gr.addColorStop(1, 'rgba(255,170,90,0)');
    x.fillStyle = gr; x.fillRect(0, 0, 128, 128);
    const m = lightPool(new THREE.CanvasTexture(c), 0xffffff, 7, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const spots = lamps.map((l) => ({ x: l.x + Math.cos(l.yaw) * 1.2, y: PY + 0.01, z: l.z - Math.sin(l.yaw) * 1.2, yaw: 0 }));
    const im = instanceRow(W, scene, g, m, spots, 420); im.renderOrder = 2; im.receiveShadow = false;
    W.nightSet.push((n) => { const k = Math.min(1, Math.max(0, (n - .55) / .45)); m.opacity = k * k; im.material.visible = k > 0.03; }); waveMaterial(m);   // pools read only once the sky has dimmed
  }

  installQueries(W, F, stairs, runAt);
  return { F, runs, runAt, stairs, inStair, inOpen, ghatOpen, lamps, benches, planters };
}

// ---------------------------------------------------------------- walk heights + walker bounds
function installQueries(W, F, stairs, runAt) {
  const eb = F.c, q = {};
  const promQ = (x, z) => {
    const r = W.index.query(x, z, 28, 0, q);
    return r && promenadeAt(eb, r.i) && runAt(eb.s[r.i] + r.along) ? r : null;   // (not across a ghat that cut the run)
  };
  const stairAt = (r, pad = 0) => {
    const s = eb.s[r.i] + r.along;
    for (const st of stairs) if (Math.abs(s - st.s) < STAIR_W / 2 + pad) return st;
    return null;
  };
  const promY = (x, z) => {
    const r = promQ(x, z); if (!r) return null;
    if (r.u > CW_OUT + 0.02 && r.u <= PU1 + 0.02) return PY;
    if (r.u > PU1 && r.u < STAIR_END && stairAt(r)) return PY - Math.min(STAIR_N, Math.floor((r.u - PU1) / STAIR_RUN) + 1) * STAIR_RISE;
    return null;
  };
  W.promenadeY = promY;
  const d0 = W.deckAt, g0 = W.groundAt, b0 = W.bounds;
  W.deckAt = (x, z, y) => { const p = promY(x, z); return p !== null ? p : d0(x, z, y); };
  // Under the promenade the river-side stone pitching starts at the walk's outer edge (riverside.js buildPitching:
  // BANK_TOP at PU1 down to -10.3 at PU0 + 20), steeper than the plain embankment slope g0 answers. Feet beside a
  // ghat landing stood up to a metre inside the stones.
  const pq = {}, PITCH_END = PU0 + 20;
  W.groundAt = (x, z) => {
    const p = promY(x, z); if (p !== null) return p;
    const g = g0(x, z), r = W.index.query(x, z, 28, 0, pq);
    if (!r || r.u <= PU1 || r.u >= PITCH_END || !promenadeAt(eb, r.i) || W.river?.ghatAt(x, z) != null) return g;
    return Math.max(g, BANK_TOP + (-10.3 - BANK_TOP) * (r.u - PU1) / (PITCH_END - PU1));
  };
  W.bounds = (x, z, r, foot, prevX, y = 0) => {
    if (foot && y > -4) {
      const f = promQ(x, z);
      if (f && f.u > CW_OUT - 1.5 && !(W.river && W.river.gateAt(x, z))) {   // ghat openings: riverside.js bounds
        const st = stairAt(f, -r - 0.1);
        if (st && f.u < STAIR_END + 3) return null;               // on the stairs
        const hi = PU1 - LEDGE - r;
        if (f.u <= hi) return null;                               // on the walk / kerb
        if (f.u > PU1 + 0.3 && stairs.length) {                   // off the side of the stairs: back into them
          const s = eb.s[f.i] + f.along, near = stairs.reduce((a, b) => (Math.abs(b.s - s) < Math.abs(a.s - s) ? b : a));
          const ds = near.s + Math.sign(s - near.s) * (STAIR_W / 2 - r - 0.1) - s;
          return { x: eb.tx[f.i] * ds, z: eb.tz[f.i] * ds };
        }
        return { x: eb.nx[f.i] * (hi - f.u), z: eb.nz[f.i] * (hi - f.u) };
      }
    }
    return b0(x, z, r, foot, prevX, y);
  };
}
