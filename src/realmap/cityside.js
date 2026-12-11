// The city side of the real JP Ganga Path, from the outer parapet down and inland:
//  - building specs and landmark tints (PMCH, Collectorate, NIT Patna, Science College), Golghar footprint
//  - the embankment slope as bare mud with dense shrubs and small trees (no lawn)
//  - bare mud ground on the city land class (worn paths, damp hollows), parks / fields keep their colour
//  - scrub on the open ground, a continuous tree row along the slope foot, trees in the gaps between houses
//  - landmarks: Golghar (ported from the compact world), Gandhi Maidan boundary wall and gates
//  - colliders (OBBs) for the houses near the road
import * as THREE from 'three';
import { gltfLoader } from '../core/asset-cache.js';
import { A, statueFigure } from '../core/assets.js';
import { rng, merge, box, paint, cyl } from '../core/geo.js';
import { splatMaterial, soilWeights } from '../render/ground-pbr.js';   // [rx-ground]
import { shrubGeometry, foliageMaterial } from './trees.js';   // [rx-ground]
import { addGolghar } from '../world/patna-props.js';
import { maidanOutline, patchLandmarks, dropParkDetections, GOLGHAR_PARK } from './landmark-patch.js';
import { signTexture } from '../core/tex.js';
import { grillTexture } from '../world/city-atlas.js';
import { EMB, GROUND, PARAPET } from './data.js';
import { streetClear } from './network.js';
import { specFor, centroid, areaOf } from './houses.js';
import { maidanLandmarks } from './maidan-landmarks.js';
import { stoneLook } from './road-look.js';

// real landmark campuses: footprints within r take the institutional facade and paint
const LANDMARKS = [
  { n: 'Patna Medical College and Hospital', x: 57, z: 2019, r: 170, paint: 0xb3603f },
  { n: 'District Collectorate', x: 219, z: 842, r: 75, paint: 0xd7b878 },
  { n: 'NIT Patna', x: 110, z: 3290, r: 160, paint: 0xa8563c },
  { n: 'Patna Science College', x: -150, z: 3080, r: 110, paint: 0xae5a3e },
  { n: 'Patna College', x: -20, z: 2640, r: 110, paint: 0xb15d40 },
];
const GOLGHAR = { x: 33, z: -53 };
const STUPA = { x: -1482, z: -401 };
export function parkLandmarkPaving(x, z) {
  return (x-GOLGHAR.x)**2 + (z-GOLGHAR.z)**2 < 34.8**2
    || (x-STUPA.x)**2 + (z-STUPA.z)**2 < 44.5**2;
}
const CITY_MUD = [1, 0, 0, 0.8, 0, 0, 0, 0.75, 0.55];   // mud weight per land class

export function prepareCity({ allB, index, citySide, streets, land, cws, courtModel }) {
  // Golghar: the real dome replaces its footprint
  for (let i = allB.length - 1; i >= 0; i--) {
    const b = allB[i], [cx, cz] = centroid(b.pts);
    if (Math.hypot(cx - GOLGHAR.x, cz - GOLGHAR.z) < 14 && (b.name === 'गोलघर' || Math.abs(areaOf(b.pts)) > 600)) allB.splice(i, 1);
  }
  const q = {};
  const nInfill = cws ? mohallaInfill({ allB, index, streets, land, cws }) : 0;
  for (const b of allB) {
    const [cx, cz] = centroid(b.pts);
    const lm = LANDMARKS.find((l) => Math.hypot(cx - l.x, cz - l.z) < l.r && Math.abs(areaOf(b.pts)) > 120);
    specFor(b, lm);
    // footprints lying on the road corridor (bad detections) get no near detail
    const r = index.query(cx, cz, 30, -1, q);
    if (r && Math.abs(r.u) < PARAPET + 2 * EMB) b.noDetail = true;
  }
  patchLandmarks(allB, maidanOutline(land), courtModel);   // real heights / finishes for the named landmarks, the Gandhi statue's ground cleared
  const parkDetections = dropParkDetections(allB, land);   // machine-detected 'buildings' standing on park lawns
  return { mohallaInfill: nInfill, parkDetections };
}

// Infill where the footprint data is sparse inside a mohalla: only on the city land class, only where
// real footprints already cluster (>= 4 within 45 m), never in front of the real first row of houses
// (the open ground keeps its real width), oriented to the nearest street, clear of streets and footprints.
function mohallaInfill({ allB, index, streets, land, cws }) {
  const R = rng(7717), C = 4;
  const occ = new Set(), key = (x, z) => Math.floor(x / C) * 100003 + Math.floor(z / C);
  const dens = new Map(), dk = (x, z) => Math.floor(x / 30) * 100003 + Math.floor(z / 30);
  const markPoly = (pts, pad) => {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let x = x0 - pad; x <= x1 + pad; x += C / 2) for (let z = z0 - pad; z <= z1 + pad; z += C / 2) occ.add(key(x, z));
  };
  const wb = cws[1], q = {};
  // real first row per 40 m of road: nearest footprint distance on the city side
  const front = new Float32Array(Math.ceil(wb.len / 40) + 1).fill(1e9);
  for (const b of allB) {
    markPoly(b.pts, 0.6);
    const [cx, cz] = centroid(b.pts); const k = dk(cx, cz); dens.set(k, (dens.get(k) || 0) + 1);
    const r = index.query(cx, cz, 700, 1, q);
    if (r && r.u > 0) { const f = Math.floor(wb.s[r.i] / 40); front[f] = Math.min(front[f], r.d); }
  }
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) {
    const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], L = Math.hypot(bx - ax, bz - az), w = streetClear(s.cls) + 0.7;
    for (let t = 0; t <= L; t += 2) { const x = ax + (bx - ax) * t / L, z = az + (bz - az) * t / L; for (let a = -w; a <= w; a += 2) for (let c = -w; c <= w; c += 2) occ.add(key(x + a, z + c)); }
  }
  const sg = new Map(), sk = (x, z) => Math.floor(x / 50) * 100003 + Math.floor(z / 50);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; const k = sk((ax + bx) / 2, (az + bz) / 2); let a = sg.get(k); if (!a) sg.set(k, a = []); a.push([ax, az, bx, bz]); }
  const streetDir = (x, z) => {
    let best = null, bd = 60;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const [ax, az, bx, bz] of sg.get(sk(x + i * 50, z + j * 50)) || []) {
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz; if (L2 < 1) continue;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2)), d = Math.hypot(x - ax - dx * t, z - az - dz * t);
      if (d < bd) { bd = d; best = [dx / Math.sqrt(L2), dz / Math.sqrt(L2)]; }
    }
    return best;
  };
  const density = (x, z) => { let n = 0; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) n += dens.get(dk(x + i * 30, z + j * 30)) || 0; return n; };
  let added = 0;
  for (let i = 0; i < wb.n; i += 3) {
    const f = Math.floor(wb.s[i] / 40), fr = Math.min(front[f], front[Math.max(0, f - 1)], front[Math.min(front.length - 1, f + 1)]);
    if (fr > 650) continue;
    for (let u = Math.max(fr + 6, 50); u < 650; u += 10) {
      const x = wb.x[i] + wb.nx[i] * u + (R() - 0.5) * 8, z = wb.z[i] + wb.nz[i] * u + (R() - 0.5) * 8;
      if (land.classAt(x, z) !== 0 || occ.has(key(x, z))) continue;
      if (density(x, z) < 5) continue;      // 5 per 90 x 90 m: real houses around
      const r = index.query(x, z, 700, -1, q); if (!r || r.ci === 0) continue;
      const dir = streetDir(x, z); if (!dir) continue;
      const [ux, uz] = dir, nx = -uz, nz = ux, w = 5 + R() * 6, d = 8 + R() * 7;
      const pts = [[x - ux * w / 2 - nx * d / 2, z - uz * w / 2 - nz * d / 2], [x + ux * w / 2 - nx * d / 2, z + uz * w / 2 - nz * d / 2], [x + ux * w / 2 + nx * d / 2, z + uz * w / 2 + nz * d / 2], [x - ux * w / 2 + nx * d / 2, z - uz * w / 2 + nz * d / 2]];
      let free = true;
      for (let a = 0; a <= 1 && free; a += 0.25) for (let c = 0; c <= 1 && free; c += 0.25) {
        const px = pts[0][0] + (pts[1][0] - pts[0][0]) * a + (pts[3][0] - pts[0][0]) * c, pz = pts[0][1] + (pts[1][1] - pts[0][1]) * a + (pts[3][1] - pts[0][1]) * c;
        if (occ.has(key(px, pz)) || land.classAt(px, pz) !== 0) free = false;
      }
      if (!free) continue;
      if (areaOf(pts) < 0) pts.reverse();
      const rr = R(), storeys = rr < 0.08 ? 1 : rr < 0.3 ? 2 : rr < 0.65 ? 3 : rr < 0.9 ? 4 : 5;
      allB.push({ pts, h: storeys * 3.1 + 0.9, type: 0, osm: false, infill: true });
      markPoly(pts, 0.4); added++;
    }
  }
  return added;
}

// ---------------------------------------------------------------- slope ground
// [rx-ground] The city-side embankment slope on the PBR splat (ground-pbr.js): bare compacted mud with
// scattered dry tufts (not a lawn), crusted silt near the top, damper darker earth towards the foot,
// erosion rills running down the fall line, goat tracks along the slope and shrub litter.
function slopeMudMaterial() {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return splatMaterial(mat, {
    key: 'slopeMudReal2',
    vdecl: 'attribute float aRill; varying float vRill;', vertex: 'vRill = aRill;',
    fdecl: 'varying float vRill;',
    weights: soilWeights({ grass: 1.2, damp: 0.35, crack: 0.8 }) + `
      float foot = smoothstep(${(GROUND + 3.5).toFixed(1)}, ${(GROUND + 0.4).toFixed(1)}, vGW.y);
      w0.z += foot * (.35 + .5 * n2);                        // damp earth at the slope foot
      w0.y += (1. - foot) * smoothstep(.45, .7, n1) * .5;    // sun-baked crust higher up
      // goat / foot tracks contouring along the slope
      float tr = abs(fract(vGW.y * .55 + gFbm(vGW.xz * .03) * 1.4) - .5);
      gApplyPath((1. - smoothstep(.02, .06, tr)) * smoothstep(.55, .75, gNoise(vGW.xz * .02 + 7.)) * .8, w0, w1);`,
    post: `
      float rill = smoothstep(.8, .97, gNoise(vec2(vRill * .9, vGW.y * .3))) * (1. - gsFar * .6);
      float litter = smoothstep(.5, .75, gFbm(vGW.xz * .35 + 9.));
      diffuseColor.rgb *= 1. - rill * .28;
      diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.74, .7, .6), litter * .3);
      vec4 nn = gNearAt(vGW);
      diffuseColor.rgb *= mix(vec3(1.), vec3(.82, .78, .74), nn.b * nn.a * .5);`,
  });
}

// ---------------------------------------------------------------- build
export function buildCitySide(scene, W, { cws, index, land, terrain, allB, streets, streetCls, quality, stream, citySide }) {
  const R = rng(9051);
  const low = !!quality.low;
  const stats = {};
  // coarse occupancy of footprints (4 m cells) so trees and shrubs stay in the open
  const occ = new Set(), ok4 = (x, z) => Math.floor(x / 4) * 100003 + Math.floor(z / 4);
  for (const b of allB) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    for (let x = Math.floor(x0 / 4) * 4; x <= x1 + 2; x += 4) for (let z = Math.floor(z0 / 4) * 4; z <= z1 + 2; z += 4) occ.add(ok4(x, z));
  }
  const onStreet = (x, z) => streetCls && streetCls(x, z, 1.2) >= 0;
  const built = (x, z) => parkLandmarkPaving(x, z) || (W.overview ? W.overview.contains(x,z,2) : occ.has(ok4(x,z))) || onStreet(x,z);
  const groundAt = (x, z) => terrain.at(x, z);
  const q = {};
  const onRoad = (x, z, pad) => { const r = index.query(x, z, 40, -1, q); return r && r.c.b[r.i] !== 1 ? Math.abs(r.u) < PARAPET + pad : r && Math.abs(r.u) < PARAPET + 2; };

  // ---------- city-side slope: wb (ci 1) outward side, embankment sections ----------
  const wb = cws[1], FOOT = PARAPET + 0.15 + EMB * 2;
  const slopeMat = slopeMudMaterial();
  const chunks = new Map();
  const chunk = (x, z) => { const k = Math.floor(x / 500) + ':' + Math.floor(z / 500); let c = chunks.get(k); if (!c) chunks.set(k, c = { P: [], N: [], Rl: [], I: [] }); return c; };
  const shrubSpots = [], treeSpots = [];
  const P = (i, u, y) => [wb.x[i] + wb.nx[i] * u, y, wb.z[i] + wb.nz[i] * u];
  for (let i = 0; i + 1 < wb.n; i++) {
    const j = i + 1;
    if (wb.b[i] === 1 || wb.b[j] === 1) continue;
    const c = chunk(wb.x[i], wb.z[i]), k0 = c.P.length / 3;
    const ACROSS = 6;
    for (const s of [i, j]) for (let a = 0; a <= ACROSS; a++) {
      const t = a / ACROSS, u = PARAPET + 0.15 + t * EMB * 2, y = -0.4 - t * (EMB - 0.1) + 0.06;
      const p = P(s, u, y); c.P.push(...p); c.N.push(wb.nx[s] * 0.45, 1, wb.nz[s] * 0.45); c.Rl.push(wb.s[s]);
    }
    // wind up-facing: (p+1 - p) x (qq - p) must have +y
    const ax = c.P[(k0 + 1) * 3] - c.P[k0 * 3], az = c.P[(k0 + 1) * 3 + 2] - c.P[k0 * 3 + 2];
    const bx = c.P[(k0 + ACROSS + 1) * 3] - c.P[k0 * 3], bz = c.P[(k0 + ACROSS + 1) * 3 + 2] - c.P[k0 * 3 + 2];
    const up = az * bx - ax * bz > 0;
    for (let a = 0; a < ACROSS; a++) { const p = k0 + a, qq = k0 + ACROSS + 1 + a; if (up) c.I.push(p, p + 1, qq, p + 1, qq + 1, qq); else c.I.push(p, qq, p + 1, p + 1, qq, qq + 1); }
    if (W.streetTiles) continue;
    // shrubs and small trees on the slope, dense (the slope is planted and gone wild)
    const segL = wb.s[j] - wb.s[i];
    for (let t = 0; t < segL; t += 0.12 + R() * 0.25) {
      if (R() < 0.06) continue;
      const f = t / segL, a = R();
      const u = PARAPET + 0.6 + a * (EMB * 2 - 0.4), x = wb.x[i] + (wb.x[j] - wb.x[i]) * f + wb.nx[i] * u, z = wb.z[i] + (wb.z[j] - wb.z[i]) * f + wb.nz[i] * u;
      const y = -0.4 - (u - PARAPET - 0.15) / (EMB * 2) * (EMB - 0.1);
      shrubSpots.push([x, y - 0.15, z, 1.3 + R() * 2.2]);
      if (R() < 0.012 && a > 0.2) treeSpots.push([x, z, 0.4 + R() * 0.35, y - 0.2]);
    }
    // continuous tree row just beyond the slope foot, with a scrub hem
    for (let t = R() * 4; t < segL; t += 7 + R() * 6) {
      const f = t / segL, u = FOOT + 3 + R() * 4;
      const x = wb.x[i] + (wb.x[j] - wb.x[i]) * f + wb.nx[i] * u, z = wb.z[i] + (wb.z[j] - wb.z[i]) * f + wb.nz[i] * u;
      if (built(x, z) || land.classAt(x, z) === 1) continue;
      treeSpots.push([x, z, 0.8 + R() * 0.5]);
    }
    for (let t = R() * 2; t < segL; t += 1.5 + R() * 2.5) {
      const f = t / segL, u = FOOT - 0.5 + R() * 9;
      const x = wb.x[i] + (wb.x[j] - wb.x[i]) * f + wb.nx[i] * u, z = wb.z[i] + (wb.z[j] - wb.z[i]) * f + wb.nz[i] * u;
      if (built(x, z) || land.classAt(x, z) === 1) continue;
      shrubSpots.push([x, GROUND + 0.02, z, 0.9 + R() * 1.6]);
    }
  }
  for (const c of chunks.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(c.P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(c.N, 3));
    g.setAttribute('aRill', new THREE.Float32BufferAttribute(c.Rl, 1));
    g.setIndex(c.I); g.computeBoundingSphere();
    // normals: (out*0.45, 1) normalised
    const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) { const v = new THREE.Vector3(nn.getX(i), nn.getY(i), nn.getZ(i)).normalize(); nn.setXYZ(i, v.x, v.y, v.z); }
    const m = new THREE.Mesh(g, slopeMat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.name = 'city slope mud';
    scene.add(m); stream.add(m, 2600);
  }

  if (W.streetTiles) {
    // The same placement pass below runs in the offline bake. Only the shared
    // leaf mesh and material are needed here until the first district arrives.
    const geometry = shrubGeometry(rng(9051)), material = foliageMaterial('shrub', .6);
    const mountShrubs = rows => {
      if (!rows.length) return null;
      const mesh = new THREE.InstancedMesh(geometry, material, rows.length);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 3),3);
      rows.forEach((row, i) => {
        mesh.instanceMatrix.array.set(row.subarray(1,17), i*16);
        mesh.instanceColor.array.set(row.subarray(17,20), i*3);
      });
      mesh.computeBoundingSphere(); scene.add(mesh);
      return () => { mesh.removeFromParent(); mesh.dispose(); };
    };
    return { treeSpots, stats, built, mountShrubs };
  }
  // ---------- open ground and the gaps between houses (city side, up to ~700 m inland) ----------
  const frontRow = new Float32Array(Math.ceil(wb.len / 40) + 1).fill(260);
  for (const b of allB) {
    if (b.infill) continue;
    const [cx, cz] = [b.pts[0][0], b.pts[0][1]], r = index.query(cx, cz, 400, 1, q);
    if (r && r.u > 0) { const f = Math.floor(wb.s[r.i] / 40); frontRow[f] = Math.min(frontRow[f], r.d); }
  }
  const front = (i) => { const f = Math.floor(wb.s[i] / 40); return Math.min(frontRow[f], frontRow[Math.max(0, f - 1)], frontRow[Math.min(frontRow.length - 1, f + 1)]) - 6; };
  // lateral scan lines from the city-side slope foot inland, every ~9 m along the road
  for (let i = 0; i < wb.n; i += 2) {
    for (let u = FOOT + 2; u < 700; u += 9) {
      const jx = wb.x[i] + wb.nx[i] * u + (R() - 0.5) * 9, jz = wb.z[i] + wb.nz[i] * u + (R() - 0.5) * 9;
      const cls = land.classAt(jx, jz); if (cls === 1 || cls === 2) continue;
      if (built(jx, jz)) continue;
      if (u < 60) { const r = index.query(jx, jz, 30, -1, q); if (r && (r.ci === 0 || Math.abs(r.u) < FOOT)) continue; }   // other carriageway / its slope
      const nearB = built(jx + 5, jz) || built(jx - 5, jz) || built(jx, jz + 5) || built(jx, jz - 5);
      // the open belt in front of the houses is mud with plenty of trees; fewer in the packed mohalla
      const belt = u < (front(i) ?? 200);
      const pT = cls === 0 ? (belt ? 0.2 : nearB ? 0.07 : 0.04) : cls === 3 ? 0.14 : cls === 7 ? 0.1 : 0;
      if (R() < pT) treeSpots.push([jx, jz, 0.65 + R() * 0.7]);
      else if ((cls === 0 || cls === 3) && R() < (belt ? 0.4 : u < 260 ? 0.15 : 0.05)) shrubSpots.push([jx, groundAt(jx, jz) + 0.02, jz, 0.8 + R() * 1.5]);
    }
  }
  // under and beside the viaduct: scrub on the mud
  for (const c of cws) for (let i = 0; i < c.n; i += 2) {
    if (c.b[i] !== 1 || R() < 0.4) continue;
    const u = (R() - 0.3) * 40, x = c.x[i] + c.nx[i] * u, z = c.z[i] + c.nz[i] * u;
    if (built(x, z) || land.classAt(x, z) === 1) continue;
    shrubSpots.push([x, groundAt(x, z) + 0.02, z, 0.8 + R() * 1.3]);
  }

  // ---------- shrubs: crossed leaf cards, instanced per 500 m chunk ----------
  {   // [rx-ground] leaf-cluster domes (trees.js) instead of flat crossed cards
    const g = shrubGeometry(R);
    const m = foliageMaterial('shrub', 0.6);
    const byChunk = new Map();
    const keep = low ? shrubSpots.filter((_, i) => i % 2 === 0) : shrubSpots;
    for (const s of keep) { const k = Math.floor(s[0] / 500) + ':' + Math.floor(s[2] / 500); let a = byChunk.get(k); if (!a) byChunk.set(k, a = []); a.push(s); }
    const o = new THREE.Object3D(), cc = new THREE.Color();
    for (const list of byChunk.values()) {
      const im = new THREE.InstancedMesh(g, m, list.length);
      list.forEach(([x, y, z, s], i) => {
        o.position.set(x, y, z); o.scale.set(s, s * (0.7 + R() * 0.7), s); o.rotation.set(0, R() * 6, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
        // [polish3] dusty but green: olive to deep green, a few grey-dusted and a few dry ones
        const r = R();
        if (r < 0.12) im.setColorAt(i, cc.setHSL(0.13 + R() * 0.04, 0.14 + R() * 0.08, 0.4 + R() * 0.08));
        else if (r < 0.2) im.setColorAt(i, cc.setHSL(0.1 + R() * 0.03, 0.3 + R() * 0.1, 0.36 + R() * 0.06));
        else im.setColorAt(i, cc.setHSL(0.19 + R() * 0.08, 0.26 + R() * 0.18, 0.27 + R() * 0.12));
      });
      im.computeBoundingSphere(); im.name = 'city shrubs';
      // streamed by the instances' bounds (Streamer.add would read the card geometry)
      const sp = im.boundingSphere;
      scene.add(im); stream.items.push({ mesh: im, range: low ? 500 : 800, c: sp.center, r: sp.radius });
    }
    stats.shrubs = keep.length;
  }

  stats.trees = treeSpots.length;
  return { treeSpots, stats, built };
}

// Landmarks and house colliders (needs W.addOBB, so it runs after the query section of index.js).
export function cityLandmarks(scene, W, { allB, index, land, terrain, courtModel, golgharModel, stupaModel }) {
  const stats = {}, q = {};
  const placeLandmark = (model, x, z, offset = 0, yaw = 0) => {
    const ground = terrain.at(x, z) + offset;
    model.position.set(x, ground, z);
    model.rotation.y = yaw;
    model.userData.weatherGround.value = ground;
    scene.add(model);
  };
  if (golgharModel) {
    const { x, z } = GOLGHAR;
    placeLandmark(golgharModel, x, z, .045);
    const gy = terrain.at(x, z) + .045;
    golgharModel.traverse(o => {
      if (o.isMesh && o.material?.name?.startsWith('park_lamp_glow')) {
        const m = o.material;
        W.nightSet.push(n => { m.emissiveIntensity = 0.2 + n * 2.4; });
      }
    });
    for (let k = 0; k < 8; k++) {
      const a = k * Math.PI * 2 / 8 + .25;
      W.lampPos.push([x + 22.8 * Math.cos(a), gy + 3.85, z + 22.8 * Math.sin(a), 1.0, gy]);
    }
    W.addOBB(x, z, 16, 16);
  } else addGolghar(scene, W, GOLGHAR, terrain.at(GOLGHAR.x, GOLGHAR.z) + .045);
  if (golgharModel) golgharPlaster(golgharModel);
  golgharPark(scene, W, terrain);
  gandhiMaidan(scene, W, land, terrain);
  gandhiStatue(scene, W, terrain);
  stats.maidanLandmarks = maidanLandmarks(scene, W, terrain);   // Sabhyata Dwar, Biscomaun, Gyan Bhawan, Bapu Sabhagar, SK Memorial Hall, Kargil Chowk
  if (stupaModel) {
    const { x, z } = STUPA;
    placeLandmark(stupaModel, x, z);
    W.addOBB(x, z, 21, 21, 0);
  } else karunaStupa(scene, W, terrain);
  if (courtModel) {
    const x = -1228.21758, z = -1487.3481;
    placeLandmark(courtModel, x, z, 0, -.45553);
  } else highCourtDome(scene, terrain);
  const nObb = W.streetTiles ? 0 : addHouseColliders(W, allB, index).length;
  stats.obbs = nObb;
  return stats;
}

export function addHouseColliders(W, allB, index) {
  const colliders = [], q = {};
  for (const b of allB) {
    const [cx, cz] = centroid(b.pts), r = index.query(cx, cz, 160, -1, q);
    if (!r) continue;
    const o = minRect(b.pts); if (!o) continue;
    const ob = W.addOBB(o.x, o.z, o.hw, o.hl, o.yaw); ob.top = GROUND + b.h + 1; colliders.push(ob);
  }
  return colliders;
}

// minimum-area rectangle over the footprint's edge directions -> OBB for W.addOBB / circleOBB
function minRect(pts) {
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) continue;
    const ax = (b[0] - a[0]) / L, az = (b[1] - a[1]) / L;
    let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9;
    for (const p of pts) { const u = p[0] * ax + p[1] * az, w = -p[0] * az + p[1] * ax; u0 = Math.min(u0, u); u1 = Math.max(u1, u); w0 = Math.min(w0, w); w1 = Math.max(w1, w); }
    const area = (u1 - u0) * (w1 - w0);
    if (!best || area < best.area) {
      const um = (u0 + u1) / 2, wm = (w0 + w1) / 2;
      // circleOBB: hl along (sin yaw, cos yaw), hw along (cos yaw, -sin yaw)
      best = { area, x: um * ax - wm * az, z: um * az + wm * ax, hl: (u1 - u0) / 2, hw: (w1 - w0) / 2, yaw: Math.atan2(ax, az) };
    }
  }
  return best;
}

// The dome's own plaster: Golghar is lime-washed in a pale ochre, not the dark brown of the model's bake.
function golgharPlaster(model) {
  const url = new URL('../../assets/models/landmarks/golghar-plaster-ochre.webp', import.meta.url).href;
  model.traverse((o) => {
    const m = o.isMesh && o.material;
    if (!m || m.name !== 'weathered_lime' || !m.map) return;
    const old = m.map, t = new THREE.TextureLoader().load(url, () => { m.map = t; m.needsUpdate = true; old.dispose(); });
    t.colorSpace = THREE.SRGBColorSpace; t.flipY = old.flipY; t.wrapS = old.wrapS; t.wrapT = old.wrapT;
    t.repeat.copy(old.repeat); t.offset.copy(old.offset); t.channel = old.channel; t.anisotropy = old.anisotropy;
  });
}

// Golghar Park (OSM way 207748176): the walled garden round the dome. A low brick wall with green railings on
// the mapped outline, open where the mapped paths cross it, the main gate by the ticket counter on the
// Golghar Road side, and the fountain pool where OSM has it. Its trees are planted with the district foliage
// (marine-drive/world.js) so they share the impostor and near-LOD pools.
const GOLGHAR_GATE = [84.4, -119.2], GOLGHAR_TICKETS = [73.5, -114.4];
const GOLGHAR_FOUNTAIN = [[-15.9, -102.3], [-30.1, -108.1], [-41.7, -80.2], [-27.5, -74.4]];
function golgharPark(scene, W, terrain) {
  const brick = [], rp = [], rn = [], ru = [], ri = [];
  const onStreet = (x, z) => W.streetCls?.(x, z, 0.6) >= 0;
  let gate = null;
  for (let k = 0; k < GOLGHAR_PARK.length; k++) {
    const a = GOLGHAR_PARK[k], b = GOLGHAR_PARK[(k + 1) % GOLGHAR_PARK.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.round(L / 3)), yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    for (let i = 0; i < n; i++) {
      const t0 = i / n, t1 = (i + 1) / n, p = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0], q = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2, l = L / n, y = terrain.at(mx, mz);
      if (Math.hypot(mx - GOLGHAR_GATE[0], mz - GOLGHAR_GATE[1]) < 4) { if (!gate) gate = { x: mx, z: mz, yaw }; continue; }
      if (onStreet(mx, mz) || onStreet(p[0], p[1]) || onStreet(q[0], q[1])) continue;   // a mapped path or road crosses here
      brick.push(paint(box(0.38, 0.7, l, mx, y + 0.35, mz, yaw), 0x9a6a50));
      if (i % 2 === 0) brick.push(paint(box(0.55, 1.75, 0.55, p[0], y + 0.87, p[1]), 0xc4b393));
      const nx = Math.cos(yaw), nz = -Math.sin(yaw), i0 = rp.length / 3;
      rp.push(p[0], y + 0.7, p[1], q[0], y + 0.7, q[1], q[0], y + 1.65, q[1], p[0], y + 1.65, p[1]);
      for (let c = 0; c < 4; c++) rn.push(nx, 0, nz);
      ru.push(0, 0, l, 0, l, 1, 0, 1); ri.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      W.addOBB(mx, mz, 0.22, l / 2, yaw);
    }
  }
  const mas = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  // the fountain pool: a sandstone kerb on the mapped outline round a shallow basin of still water
  const F = GOLGHAR_FOUNTAIN, fy = terrain.at(-28.8, -91.2);
  for (let k = 0; k < F.length; k++) {
    const a = F[k], b = F[(k + 1) % F.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]), yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
    brick.push(paint(box(0.5, 0.55, L + 0.5, (a[0] + b[0]) / 2, fy + 0.27, (a[1] + b[1]) / 2, yaw), 0xcdb894));
    W.addOBB((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.25, L / 2, yaw);
  }
  for (const [dx, h] of [[0, 1.1], [0, 1.9]]) brick.push(paint(cyl(h === 1.1 ? 1.4 : 0.5, h === 1.1 ? 1.6 : 0.6, h === 1.1 ? 0.5 : 1.3, 24, -28.8 + dx, fy + (h === 1.1 ? 0.25 : 0.9), -91.2), 0xd2c09c));
  const water = new THREE.Shape(F.map(([x, z]) => new THREE.Vector2(x, -z)));
  const wg = new THREE.ShapeGeometry(water); wg.rotateX(-Math.PI / 2); wg.translate(0, fy + 0.38, 0);
  const wm = new THREE.Mesh(wg, new THREE.MeshStandardMaterial({ color: 0x27342c, roughness: 0.2, metalness: 0 }));
  wm.receiveShadow = true; wm.name = 'Golghar fountain'; scene.add(wm);
  // the ticket counter inside the gate
  const [tx, tz] = GOLGHAR_TICKETS, ty = terrain.at(tx, tz);
  brick.push(paint(box(3.2, 2.7, 2.4, tx, ty + 1.35, tz, 0.55), 0xe3d6bb), paint(box(3.8, 0.18, 3.0, tx, ty + 2.78, tz, 0.55), 0x7a3b2a));
  W.addOBB(tx, tz, 1.6, 1.2, 0.55);
  const m1 = new THREE.Mesh(merge(brick), mas); m1.receiveShadow = m1.castShadow = true; m1.name = 'Golghar Park wall'; scene.add(m1);
  const railMat = new THREE.MeshStandardMaterial({ map: grillTexture(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0x2f5a3c, roughness: 0.6, metalness: 0.3 });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2)); g.setIndex(ri);
  scene.add(new THREE.Mesh(g, railMat));
  if (gate) {   // gate pillars and the name board over the opening
    const gy = terrain.at(gate.x, gate.z), sx = Math.sin(gate.yaw), sz = Math.cos(gate.yaw), gp = [];
    for (const s of [-1, 1]) gp.push(paint(box(0.8, 3.6, 0.8, gate.x + sx * s * 2.6, gy + 1.8, gate.z + sz * s * 2.6), 0xd8c7a3));
    gp.push(paint(box(0.5, 0.45, 6.0, gate.x, gy + 3.85, gate.z, gate.yaw), 0xb9a47e));
    scene.add(new THREE.Mesh(merge(gp), mas));
    for (const s of [-1, 1]) W.addOBB(gate.x + sx * s * 2.6, gate.z + sz * s * 2.6, 0.4, 0.4, gate.yaw);
    const t = signTexture(['गोलघर', 'GOLGHAR'], { hwy: true, w: 512, h: 160, bg: '#6b2f22', font: 'bold 56px "Kohinoor Devanagari", Arial, sans-serif' });
    const sg = new THREE.PlaneGeometry(4.4, 1.35); sg.rotateY(gate.yaw + Math.PI / 2); sg.translate(gate.x, gy + 4.75, gate.z);
    scene.add(new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ map: t, roughness: 0.75, side: THREE.DoubleSide })));
  }
}

// Gandhi Maidan: the big open ground. Its outline is traced from the land raster (park / pitch cells
// connected to the OSM point), then a low brick boundary wall with pillars, green railings and gates.
function gandhiMaidan(scene, W, land, terrain) {
  const ring = maidanOutline(land);
  if (!ring.length) return;
  const brick = [], rail = [], y0 = GROUND;
  const railMat = new THREE.MeshStandardMaterial({ map: grillTexture(), alphaTest: 0.45, side: THREE.DoubleSide, color: 0x2f5a3c, roughness: 0.6, metalness: 0.3 });
  const rp = [], rn = [], ru = [], ri = [];
  let gateAt = null;
  for (let k = 0; k < ring.length; k++) {
    const a = ring[k], b = ring[(k + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.5) continue;
    const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]), mx = (a[0] + b[0]) / 2, mz = (a[1] + b[1]) / 2, y = terrain.at(mx, mz);
    if (k % 14 === 7) { if (!gateAt) gateAt = { x: mx, z: mz, yaw }; continue; }   // openings / gates
    brick.push(paint(box(0.4, 0.75, L, mx, y + 0.37, mz, yaw), 0x9a6a50));
    brick.push(paint(box(0.6, 1.9, 0.6, a[0], y + 0.95, a[1]), 0xb8a58a));
    // railing panel on top of the low wall
    const nx = Math.cos(yaw), nz = -Math.sin(yaw), i0 = rp.length / 3;
    rp.push(a[0], y + 0.75, a[1], b[0], y + 0.75, b[1], b[0], y + 1.8, b[1], a[0], y + 1.8, a[1]);
    for (let q = 0; q < 4; q++) rn.push(nx, 0, nz);
    ru.push(0, 0, L / 1.0, 0, L / 1.0, 1, 0, 1); ri.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
    W.addOBB(mx, mz, 0.25, L / 2, yaw);
  }
  const mas = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const m1 = new THREE.Mesh(merge(brick), mas); m1.receiveShadow = m1.castShadow = true; m1.name = 'Gandhi Maidan wall'; scene.add(m1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(rn, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(ru, 2)); g.setIndex(ri);
  scene.add(new THREE.Mesh(g, railMat));
  if (gateAt) {   // name board at a gate
    const t = signTexture(['गांधी मैदान', 'GANDHI MAIDAN'], { hwy: true, w: 512, h: 160, bg: '#31574b', font: 'bold 52px "Kohinoor Devanagari", Arial, sans-serif' });
    const sg = new THREE.PlaneGeometry(5, 1.55); sg.rotateY(gateAt.yaw + Math.PI / 2); sg.translate(gateAt.x, terrain.at(gateAt.x, gateAt.z) + 3.2, gateAt.z);
    scene.add(new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ map: t, roughness: 0.75, side: THREE.DoubleSide })));
    const gp = [];
    for (const s of [-1, 1]) gp.push(paint(box(0.7, 4.2, 0.7, gateAt.x + Math.cos(gateAt.yaw) * 0 + Math.sin(gateAt.yaw) * s * 3, terrain.at(gateAt.x, gateAt.z) + 2.1, gateAt.z + Math.cos(gateAt.yaw) * s * 3), 0xc9b79a));
    scene.add(new THREE.Mesh(merge(gp), mas));
  }
}

// The Mahatma Gandhi statue at Gandhi Maidan (unveiled 2013, sculptor Ram Sutar): 72 ft (22 m) in all, a 40 ft
// bronze on a 24 ft pedestal over 8 ft of steps. Turned to face across the maidan.
// Verified from the Commons photograph "New Gandhi statue Patna 01" (reference only): Gandhi stands wrapped in a
// shawl, not walking and with no staff; two children lean on him either side; they stand on a breaking wave over a
// bronze scroll lettered "मेरा जीवन ही मेरा सन्देश है"; the pedestal is pink sandstone in ashlar courses, its corners
// chamfered, with a framed bronze relief ("अंग्रेजों भारत छोड़ो : अगस्त क्रांति 1942") under a "बापू" label and over a
// white marble plaque; flood lights stand at the top corners.
// Approximated: the figures are the game's own people frozen in an idle pose under a modelled shawl, not the
// sculpture; the relief is a drawn silhouette frieze; the subjects of the side and rear panels are not verified.
const STATUE = { x: -137.1, z: 253.5 }, MAIDAN = { x: -300, z: 508 };
function statueTextures() {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; };
  const deva = '"Kohinoor Devanagari", "Noto Sans Devanagari", serif';
  const done = (c) => { const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  // the bronze relief: a marching crowd under a rising sun, raised in dark bronze with highlights on the upper edges
  const [rc, r] = mk(1024, 680);
  r.fillStyle = '#3b2b26'; r.fillRect(0, 0, 1024, 680);
  r.strokeStyle = '#6f5446'; r.lineWidth = 22; r.strokeRect(11, 11, 1002, 658);
  r.strokeStyle = '#241915'; r.lineWidth = 6; r.strokeRect(30, 30, 964, 620);
  const fig = (x, y, s, lean) => {
    r.save(); r.translate(x, y); r.scale(s, s); r.rotate(lean);
    r.beginPath(); r.arc(0, -96, 11, 0, Math.PI * 2); r.fill();
    r.beginPath(); r.moveTo(-13, -82); r.lineTo(13, -82); r.lineTo(17, -30); r.lineTo(9, 0); r.lineTo(3, 0); r.lineTo(0, -34); r.lineTo(-4, 0); r.lineTo(-10, 0); r.lineTo(-16, -30); r.closePath(); r.fill();
    r.restore();
  };
  const sun = r.createRadialGradient(250, 200, 8, 250, 200, 120); sun.addColorStop(0, '#8a6a52'); sun.addColorStop(1, 'rgba(59,43,38,0)');
  r.fillStyle = sun; r.fillRect(100, 60, 300, 300);
  r.strokeStyle = '#6a5040'; r.lineWidth = 3;
  for (let a = 0; a < 24; a++) { const t = a / 24 * Math.PI * 2; r.beginPath(); r.moveTo(250 + Math.cos(t) * 50, 200 + Math.sin(t) * 50); r.lineTo(250 + Math.cos(t) * 140, 200 + Math.sin(t) * 140); r.stroke(); }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [base, s0, n] of [[430, 0.85, 34], [520, 1.15, 26], [600, 1.5, 14]]) for (let i = 0; i < n; i++) {
    const x = 70 + (i + rnd() * 0.6) * (900 / n), lean = (rnd() - 0.5) * 0.12, s = s0 * (0.85 + rnd() * 0.3);
    r.fillStyle = '#5c463a'; fig(x - 2, base - 2, s, lean); r.fillStyle = '#2a1e1a'; fig(x + 2, base + 2, s, lean); r.fillStyle = '#46342c'; fig(x, base, s, lean);
  }
  r.fillStyle = '#c9a45c'; r.font = `bold 34px ${deva}`; r.textAlign = 'center';
  r.fillText('अंग्रेजों भारत छोड़ो : अगस्त क्रांति 1942', 512, 640);
  // the white marble plaque
  const [pc, p] = mk(1024, 280);
  p.fillStyle = '#ece9e2'; p.fillRect(0, 0, 1024, 280); p.strokeStyle = '#bdb6aa'; p.lineWidth = 8; p.strokeRect(4, 4, 1016, 272);
  p.fillStyle = '#2b2522'; p.font = `30px ${deva}`; p.textAlign = 'center';
  ['इस पैनल में अंग्रेजों के यहाँ आने, ब्रिटिश साम्राज्य द्वारा भारतीय', 'संसाधनों की लूट, भारतीयों पर उनके द्वारा किये गये दमन और अत्याचार', 'के विरोध में भारतीयों का हिंसक और अहिंसक प्रतिकार दर्शाया गया है।']
    .forEach((l, i) => p.fillText(l, 512, 80 + i * 72, 960));
  // the label over the relief, and the scroll's raised gold lettering
  const [lc, l] = mk(256, 128);
  l.fillStyle = '#d7ab95'; l.fillRect(0, 0, 256, 128); l.strokeStyle = '#7c5a48'; l.lineWidth = 6; l.strokeRect(6, 6, 244, 116);
  l.fillStyle = '#2b2522'; l.font = `bold 66px ${deva}`; l.textAlign = 'center'; l.textBaseline = 'middle'; l.fillText('बापू', 128, 68);
  const [sc, s] = mk(2048, 160);
  s.clearRect(0, 0, 2048, 160); s.fillStyle = '#d9b25e'; s.font = `bold 104px ${deva}`; s.textAlign = 'center'; s.textBaseline = 'middle';
  s.fillText('मेरा जीवन ही मेरा सन्देश है', 1024, 86, 1900);
  return { relief: done(rc), plaque: done(pc), label: done(lc), scroll: done(sc) };
}
function gandhiStatue(scene, W, terrain) {
  const { x, z } = STATUE, y = terrain.at(x, z) - 0.05;
  const yaw = Math.atan2(MAIDAN.x - x, MAIDAN.z - z), c = Math.cos(yaw), s = Math.sin(yaw);
  const PINK = 0xd4a48c, PINK2 = 0xc58f78, PINK3 = 0xdcb29c;
  // a chamfered square prism (side w, chamfer k) between y0 and y1, local frame, keeps uv for the stone shader
  const octo = (w, k, y0, y1, col) => {
    const h = w / 2, sh = new THREE.Shape([[-h + k, -h], [h - k, -h], [h, -h + k], [h, h - k], [h - k, h], [-h + k, h], [-h, h - k], [-h, -h + k]].map(([a, b]) => new THREE.Vector2(a, b)));
    const g = new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: false }); g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
    return paint(g, col, {}, true);
  };
  const stone = [], STEP = 0.6;
  // four broad steps (2.4 m) in grey granite
  for (let k = 0; k < 4; k++) stone.push(paint(new THREE.BoxGeometry(18 - k * 1.6, STEP, 18 - k * 1.6).translate(0, STEP * (k + 0.5), 0), k % 2 ? 0xc9bfae : 0xd3cab9, {}, true));
  const p0 = 4 * STEP, PW = 8.6, CH = 1.15, PH = 7.3;
  // the pedestal: a projecting base course, the ashlar shaft, a two-step cornice
  stone.push(octo(PW + 0.7, CH + 0.3, p0, p0 + 0.55, PINK2), octo(PW + 0.35, CH + 0.15, p0 + 0.55, p0 + 0.9, PINK3));
  stone.push(octo(PW, CH, p0 + 0.9, p0 + PH - 0.75, PINK));
  stone.push(octo(PW + 0.3, CH + 0.12, p0 + PH - 0.75, p0 + PH - 0.45, PINK3), octo(PW + 0.6, CH + 0.25, p0 + PH - 0.45, p0 + PH, PINK2));
  // a raised frame round each face's panel group
  for (let f = 0; f < 4; f++) {
    const fr = new THREE.BoxGeometry(5.3, 5.2, 0.12); fr.translate(0, p0 + 1.25 + 2.6, PW / 2 + 0.06); fr.rotateY(f * Math.PI / 2);
    stone.push(paint(fr, PINK3, {}, true));
  }
  const top = p0 + PH;
  // four flood lights on the pedestal's top corners, aimed at the figures
  const metal = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const lx = a * (PW / 2 - 0.9), lz = b * (PW / 2 - 0.9);
    metal.push(paint(new THREE.CylinderGeometry(0.05, 0.07, 0.6, 8).translate(lx, top + 0.3, lz), 0x2b2b2b));
    const hd = new THREE.CylinderGeometry(0.26, 0.2, 0.34, 14); hd.rotateX(0.9 * b); hd.rotateZ(-0.9 * a); hd.translate(lx, top + 0.72, lz); metal.push(paint(hd, 0x8a8c8e));
    W.lampPos.push([x + lx * c + lz * s, y + top + 0.8, z - lx * s + lz * c, 3.2]);
  }
  const place = (g) => { g.rotateY(yaw); g.translate(x, y, z); return g; };
  const mas = new THREE.Mesh(place(merge(stone)), stoneLook({ roughness: 0.84 }, { ashlar: 1, grain: 0.45, streaks: 0.7 }));
  mas.castShadow = mas.receiveShadow = true; mas.name = 'Gandhi statue pedestal'; scene.add(mas);
  const lm = new THREE.Mesh(place(merge(metal)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0.7 }));
  lm.name = 'Gandhi statue lights'; scene.add(lm);
  // panels: relief and plaque on every face, the label and the caption as photographed on the front
  const T = statueTextures(), out = PW / 2 + 0.13;
  const panel = (map, w, h, py, f, rough = 0.45, metalness = 0.6) => {
    const g = new THREE.PlaneGeometry(w, h); g.translate(0, py, out); g.rotateY(f * Math.PI / 2);
    const m = new THREE.Mesh(place(g), new THREE.MeshStandardMaterial({ map, roughness: rough, metalness })); m.receiveShadow = true; scene.add(m);
  };
  for (let f = 0; f < 4; f++) { panel(T.relief, 4.4, 2.92, p0 + 3.85, f); panel(T.plaque, 4.1, 1.12, p0 + 1.7, f, 0.3, 0); }
  panel(T.label, 1.1, 0.55, p0 + 5.85, 0, 0.7, 0);
  // the bronze group: a breaking wave on a rocky base, the scroll wrapped round its front, Gandhi standing in his
  // shawl, and the two children leaning on him
  const bronze = new THREE.MeshStandardMaterial({ color: 0x4f3b36, metalness: 0.8, roughness: 0.42 });
  const parts = [];
  const WH = 3.4, wave = new THREE.CylinderGeometry(1.7, 3.4, WH, 64, 14), wp = wave.attributes.position;
  for (let i = 0; i < wp.count; i++) {
    const vx = wp.getX(i), vy = wp.getY(i) + WH / 2, vz = wp.getZ(i), a = Math.atan2(vz, vx), t = vy / WH;
    const curl = (1 + 0.22 * Math.sin(t * Math.PI)) * (1 + 0.11 * Math.sin(a * 5 + t * 5) + 0.06 * Math.sin(a * 11 - t * 9) + 0.07 * Math.pow(Math.max(0, Math.sin(a * 3 + t * 7)), 6));
    wp.setXYZ(i, vx * curl, vy + 0.25 * Math.sin(a * 4 + t * 3) * t, vz * curl * 0.86);
  }
  wave.computeVertexNormals(); parts.push(wave.toNonIndexed());
  // the scroll: a band round the base's front, rolled at both ends
  const SR = 3.75, SA = 2.3, scroll = new THREE.CylinderGeometry(SR, SR, 1.25, 40, 1, true, -SA / 2, SA);
  scroll.translate(0, 0.55, 0); parts.push(scroll.toNonIndexed());
  for (const e of [-1, 1]) { const r = new THREE.CylinderGeometry(0.3, 0.3, 1.45, 14); r.translate(Math.sin(e * SA / 2) * SR, 0.55, Math.cos(e * SA / 2) * SR); parts.push(r.toNonIndexed()); }
  const words = new THREE.CylinderGeometry(SR + 0.03, SR + 0.03, 0.95, 40, 1, true, -SA / 2 + 0.12, SA - 0.24); words.translate(0, top + 0.55, 0);
  words.rotateY(yaw); words.translate(x, y, z);
  scene.add(new THREE.Mesh(words, new THREE.MeshStandardMaterial({ map: T.scroll, transparent: true, alphaTest: 0.3, metalness: 0.9, roughness: 0.3, side: THREE.DoubleSide })));
  const fig = statueFigure(1, 'idle', 0.4), GH = 9.5, gy = 2.7;
  if (fig) {
    const k = GH / fig.height, g = fig.geo; g.scale(k, k, k); g.translate(0, gy, -0.3); parts.push(g);
    // the shawl over the dhoti: a draped column from the shoulders to the ankles, folded, flattened front to back
    const rows = 34, cols = 48, pos = [], idx = [];
    for (let j = 0; j <= rows; j++) {
      const t = j / rows, yy = 0.03 + t * 0.81;   // fraction of his height
      const rr = 0.082 + 0.05 * t * t - (t > 0.92 ? (t - 0.92) * 1.1 : 0);
      for (let i = 0; i <= cols; i++) {
        const a = i / cols * Math.PI * 2, fold = 1 + 0.045 * Math.sin(a * 7 + t * 4 + Math.sin(a * 3) * 2) * (1 - t * 0.7) + 0.02 * Math.sin(a * 15 + t * 9);
        pos.push(Math.cos(a) * rr * fold * GH, gy + yy * GH, -0.3 + Math.sin(a) * rr * fold * GH * 0.74);
      }
    }
    for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) { const q = j * (cols + 1) + i; idx.push(q, q + cols + 1, q + 1, q + 1, q + cols + 1, q + cols + 2); }
    const sh = new THREE.BufferGeometry(); sh.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); sh.setIndex(idx); sh.computeVertexNormals();
    parts.push(sh.toNonIndexed());
    for (const side of [-1, 1]) {
      const kid = statueFigure(7, 'idle', side < 0 ? 0.9 : 0.2);
      if (!kid) continue;
      // smaller and leaning in against him, the near shoulder tucked under his shawl
      const kk = 6.0 / kid.height, kg = kid.geo; kg.scale(kk * 0.92, kk, kk * 0.92); kg.rotateZ(side * 0.06); kg.rotateY(-side * 0.42); kg.translate(side * 1.75, 2.1, 0.8);
      parts.push(kg);
    }
  }
  for (const g of parts) { if (g.attributes.uv) g.deleteAttribute('uv'); if (!g.attributes.normal) g.computeVertexNormals(); }
  const all = merge(parts); all.translate(0, top, 0); all.rotateY(yaw); all.translate(x, y, z);
  const m = new THREE.Mesh(all, bronze); m.castShadow = m.receiveShadow = true; m.name = 'Gandhi statue'; scene.add(m);
  W.addOBB(x, z, 9.2, 9.2, yaw);
  W.statueBuilt = true;
}

// Patliputra Karuna Stupa, Buddha Smriti Park (2010), beside Patna Junction: a 200 ft (61 m) white stupa, the
// relic hall a glazed drum under the dome, walkways circling it on three levels up to a viewing terrace.
function karunaStupa(scene, W, terrain) {
  const { x, z } = STUPA, y = terrain.at(x, z) - 0.05;
  const white = [], glass = [];
  const ring = (r0, r1, y0, y1, col, seg = 48, list = white) => { const g = new THREE.CylinderGeometry(r1, r0, y1 - y0, seg, 1); g.translate(x, y + (y0 + y1) / 2, z); list.push(paint(g, col)); };
  // podium and the two circling walkways with their parapets
  ring(30, 30, 0, 3.2, 0xdedbd3); ring(30.4, 30.4, 3.2, 4.1, 0xf4f2ec);
  ring(25.5, 25.5, 3.2, 7.4, 0xe4e1d9); ring(25.9, 25.9, 7.4, 8.3, 0xf4f2ec);
  // relic hall: a structurally glazed drum between white bands
  ring(21.5, 21.5, 7.4, 8.4, 0xf2f0ea); ring(21.1, 21.1, 8.4, 14.6, 0x2c3a44, 48, glass); ring(21.6, 21.6, 14.6, 16.0, 0xf2f0ea);
  // the dome (anda): a full half-sphere slightly raised
  const prof = []; for (let i = 0; i <= 16; i++) { const a = i / 16 * Math.PI / 2; prof.push(new THREE.Vector2(Math.max(0.01, 21.6 * Math.cos(a)), 16 + 25 * Math.sin(a))); }
  const dome = new THREE.LatheGeometry(prof, 64); dome.translate(x, y, z); white.push(paint(dome, 0xf4f2ec));
  // harmika, then the chhatra spire of stacked discs to 61 m
  white.push(paint(box(6.4, 3.2, 6.4, x, y + 41 + 1.6, z), 0xeeebe4), paint(box(7.4, 0.5, 7.4, x, y + 44.45, z), 0xf4f2ec));
  for (let k = 0; k < 7; k++) { const r = 3.1 - k * 0.36, yy = 45 + k * 1.9; ring(r, r * 0.92, yy, yy + 0.55, 0xf2f0ea); ring(0.55, 0.55, yy + 0.55, yy + 1.9, 0xe8e5de, 12); }
  const tip = new THREE.ConeGeometry(0.55, 2.7, 12); tip.translate(x, y + 59.6, z); white.push(paint(tip, 0xd9b45a));
  const m = new THREE.Mesh(merge(white), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }));
  m.castShadow = m.receiveShadow = true; m.name = 'Karuna Stupa'; scene.add(m);
  const gl = new THREE.Mesh(merge(glass), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.6, emissive: 0x2a1c08 }));
  gl.name = 'Karuna Stupa glass'; scene.add(gl);
  W.addOBB(x, z, 21, 21, 0);
}

export async function loadCityLandmark(file, name) {
  try {
    const url = new URL('../../assets/models/landmarks/' + file + '.glb', import.meta.url);
    const { scene } = await gltfLoader.loadAsync(url.href);
    scene.name = name;
    const ground = scene.userData.weatherGround = { value: 0 };
    scene.traverse(o => {
      if (!o.isMesh) return;
      o.castShadow = o.receiveShadow = true;
      o.material.vertexColors = o.geometry.hasAttribute('color');
      if (o.material.envMapIntensity !== undefined) o.material.envMapIntensity = 0.78;
    });
    return scene;
  } catch (error) {
    console.warn(name + ' model unavailable', error);
    return null;
  }
}

// Patna High Court (1916): the dome over the main hall rising above the white colonnaded ranges, which come
// from the building data (landmark-patch.js paints them white at four storeys).
const COURT = { x: -1246, z: -1454 };   // over the main hall, the thickest part of the U-shaped range
function highCourtDome(scene, terrain) {
  const { x, z } = COURT, y = terrain.at(x, z) + 12.85;
  const parts = [];
  const drum = new THREE.CylinderGeometry(7.2, 7.2, 4.2, 32); drum.translate(x, y + 2.1, z); parts.push(paint(drum, 0xefece4));
  for (let k = 0; k < 16; k++) { const a = k / 16 * Math.PI * 2; parts.push(paint(box(0.7, 3.6, 0.7, x + Math.cos(a) * 7.45, y + 2.1, z + Math.sin(a) * 7.45), 0xf7f5ef)); }
  const cor = new THREE.CylinderGeometry(7.9, 7.9, 0.6, 32); cor.translate(x, y + 4.5, z); parts.push(paint(cor, 0xf7f5ef));
  const prof = []; for (let i = 0; i <= 12; i++) { const a = i / 12 * Math.PI / 2; prof.push(new THREE.Vector2(Math.max(0.01, 7.4 * Math.cos(a)), 4.8 + 7.2 * Math.sin(a))); }
  const dome = new THREE.LatheGeometry(prof, 40); dome.translate(x, y, z); parts.push(paint(dome, 0xe9e6de));
  const lan = new THREE.CylinderGeometry(1.1, 1.3, 2.2, 12); lan.translate(x, y + 13.1, z); parts.push(paint(lan, 0xf7f5ef));
  const cap = new THREE.ConeGeometry(1.3, 1.6, 12); cap.translate(x, y + 15, z); parts.push(paint(cap, 0xe9e6de));
  const m = new THREE.Mesh(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }));
  m.castShadow = m.receiveShadow = true; m.name = 'Patna High Court dome'; scene.add(m);
}
