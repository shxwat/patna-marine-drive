// Patna Junction forecourt: the paved circulating area in front of the main building, the prepaid auto and
// taxi stands with their painted bays, bollards and railings, high-mast lights, and hoardings on Station Road.
import * as THREE from 'three';
import { Batch, lampSurface } from '../../realmap/batch.js';
import { paverLook, galvanisedLook } from '../../realmap/road-look.js';
import { getHoardingAtlas } from '../../realmap/pbr-textures.js';
import * as TX from '../../core/tex.js';
import { waveMaterial } from '../../env/city-life.js';

// The station frontage runs along AXIS; FRONT points out to the forecourt (see index.js PLACES).
// frame on the main block's mapped front edge, (12, -48) -> (72, 103): s along it from its middle, u out
const C0 = [42, 27.5];
const AX = (() => { const dx = 60, dz = 151, L = Math.hypot(dx, dz); return [dx / L, dz / L]; })();
const FR = [AX[1], -AX[0]];
const FRONT_EDGE = 1.5;
const at = (s, u) => [C0[0] + AX[0] * s + FR[0] * u, C0[1] + AX[1] * s + FR[1] * u];
// paved area: the length of the frontage, out to Station Road
// the mapped parking inside the drop-off loop and the taxi parking east of it (OSM amenity=parking)
export const S0 = -79, S1 = 79, U0 = FRONT_EDGE, U1 = 62;
// The west parking aisle follows u=33..35. Keep the entire nose-in bay
// between that aisle and the inner drop-off lane at u=18..21.
export const AUTO_BAY_U = 26;
export const FC_AXIS = AX, FC_FRONT = FR;
const TEMPLE_PLAZA = { west: -54, east: -8.5, south: 88.5, north: 148 };
const TEMPLE_APRON = { west: -55, east: -7, south: 86, north: 149 };
// Lush Peepal (1), Neem/Banyan (0), and Ashoka (2) trees lining Mahavir Mandir, station forecourt, and dividers
export const templeTrees = [
  // Mahavir Mandir courtyard perimeter (lush Peepal 1 & Neem 0)
  [93.5, -14.8, 0.72, 1], [101.5, -12.1, 0.80, 0], [131.0, -12.6, 0.78, 1],
  [141.2, -17.4, 0.82, 0], [144.2, -43.2, 0.76, 1], [144.6, -29.8, 0.76, 1],
  [85.5, -24.0, 0.72, 0], [85.5, -36.0, 0.74, 1], [85.5, -48.0, 0.72, 1],
  [120.0, -52.5, 0.78, 0], [134.0, -52.5, 0.75, 1],
  // Station forecourt wide sidewalk islands (wide Neem/Peepal, strictly clear of Station Road lanes)
  [...at(-75, 36), 0.78, 1], [...at(-40, 36), 0.80, 1], [...at(-12, 36), 0.76, 0],
  [...at(22, 36), 0.82, 0], [...at(52, 36), 0.78, 1], [...at(75, 36), 0.76, 0],
];
export const templeAutoBays = [[101, -21], [104, -21], [107, -21], [125, -20], [128, -20], [131, -20]];
export function templePlazaContains(x, z, margin = 0) {
  const { south, north, west, east } = TEMPLE_APRON;
  return x >= south - margin && x <= north + margin && z >= west - margin && z <= east + margin;
}
export function forecourtPoly() { return [at(S0, U0), at(S1, U0), at(S1, U1), at(S0, U1)]; }
export const forecourtAt = at;
export function forecourtContains(x, z, margin = 0) {
  const dx = x - C0[0], dz = z - C0[1];
  const s = dx * AX[0] + dz * AX[1], u = dx * FR[0] + dz * FR[1];
  return (s >= S0 - margin && s <= S1 + margin && u >= U0 - margin && u <= U1 + margin) || templePlazaContains(x, z, margin);
}

// The private-car bay sits beyond the taxi row, clear of the drop-off and the pedestrian entrance.
const PRIVATE_BAY = { s: 64, u: 35, width: 3.2, length: 6.2 };
const [parkX, parkZ] = at(PRIVATE_BAY.s, PRIVATE_BAY.u);
export const stationParkingPose = { x: parkX, z: parkZ, y: 0.03, yaw: Math.atan2(-FR[0], -FR[1]) };

export function buildForecourt(scene, { W, quality = {}, onNight, R }) {
  const group = new THREE.Group(); group.name = 'pj forecourt'; scene.add(group);
  const colliders = [], lampPos = [], stalls = [];
  // ---------- paving ----------
  {
    const paving = new Batch();
    const top = [0, 1, 0];
    const slab = (corners, y, color) => paving.quad(...corners.map(([x, z]) => [x, y, z]),
      top, corners.map(([x, z]) => [z / 3.6, x / 3.6]), color);
    const rect = (x0, z0, x1, z1) => [[x0, z0], [x0, z1], [x1, z1], [x1, z0]];
    const { south, north, west, east } = TEMPLE_PLAZA;
    slab(forecourtPoly(), .03, new THREE.Color(0xd2cec4));
    slab(rect(TEMPLE_APRON.south, TEMPLE_APRON.west, TEMPLE_APRON.north, TEMPLE_APRON.east), .008, new THREE.Color(0xb8b2a8));
    slab(rect(south, west, north, east), .032, new THREE.Color(0xd6c3ae));
    // Contrasting paths and curb tops are part of the same static paving batch.
    slab(rect(108, -29, 122, east), .039, new THREE.Color(0xe5d6c1));
    for (const [x, z] of templeTrees) {
      slab(rect(x - .92, z - .92, x + .92, z + .92), .046, new THREE.Color(0x5a4c3c));
      colliders.push({ x, z, r: .27, y1: 5 });
    }
    const curbTop = new THREE.Color(0xd2ccc2), curbSide = new THREE.Color(0x9a958d);
    const curb = (x0, z0, x1, z1) => {
      const corners = rect(x0, z0, x1, z1), y = .35;
      slab(corners, y, curbTop);
      for (let i = 0; i < 4; i++) {
        const [x, z] = corners[i], [nx, nz] = corners[(i + 1) % 4];
        const length = Math.hypot(nx - x, nz - z);
        paving.quad([x, .031, z], [nx, .031, nz], [nx, y, nz], [x, y, z],
          [z - nz, 0, nx - x], [[0, 0], [length, 0], [length, y], [0, y]], curbSide);
      }
      colliders.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hw: (x1 - x0) / 2,
        hl: (z1 - z0) / 2, yaw: 0, y1: y });
    };
    curb(north - .65, -50, north, -10);
    curb(south, -50, south + .65, -10);
    curb(90, east - .68, 104, east);
    curb(126, east - .68, 147, east);
    // Clean concrete road dividers along the forecourt & drop-off loop
    const divMatStart = (s0, s1, u) => {
      const [ax, az] = at(s0, u), [bx, bz] = at(s1, u);
      const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz), nx = -dz / L * 0.25, nz = dx / L * 0.25;
      const pts = [[ax + nx, az + nz], [bx + nx, bz + nz], [bx - nx, bz - nz], [ax - nx, az - nz]];
      slab(pts, .26, curbTop);
      for (let i = 0; i < 4; i++) {
        const [x, z] = pts[i], [px, pz] = pts[(i + 1) % 4];
        paving.quad([x, .03, z], [px, .03, pz], [px, .26, pz], [x, .26, z], [z - pz, 0, px - x], null, curbSide);
      }
    };
    divMatStart(-72, -36, 15.5);
    divMatStart(-24, 14, 15.5);
    divMatStart(26, 72, 15.5);
    const mat = lampSurface(paverLook({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -1,
      polygonOffsetUnits: -1 }, { plaza: true }), 'rxPW');
    const mesh = new THREE.Mesh(paving.geometry(), mat);
    mesh.name = 'Station and Mandir plaza';
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  // ---------- painted bays: prepaid auto stand (west half), taxi stand (east half) ----------
  {
    const lines = [], add = (a, b, w = 0.12) => lines.push([a, b, w]);
    for (let s = -62; s <= -10; s += 2.4) add(at(s, AUTO_BAY_U - 2.75), at(s, AUTO_BAY_U + 2.75));             // prepaid auto stand
    add(at(-62, AUTO_BAY_U + 2.75), at(-10, AUTO_BAY_U + 2.75));
    for (let s = 20; s <= 74; s += 3.0) add(at(s, 19), at(s, 25));                  // taxi rank
    add(at(20, 25), at(74, 25));
    const { s, u, width, length } = PRIVATE_BAY;
    const left = s - width / 2, right = s + width / 2, back = u - length / 2, front = u + length / 2;
    add(at(left, back), at(left, front));
    add(at(right, back), at(right, front));
    add(at(left, back), at(right, back));
    // Break the lane-edge paint at the two gaps in the pedestrian bollards.
    for (const [start, end] of [[S0 + 4, -33], [-27, 17], [23, S1 - 4]]) {
      add(at(start, 9), at(end, 9), 0.15);
    }
    for (const entrance of [-30, 20]) {
      for (let u = 4.5; u <= 18; u += 1) {
        add(at(entrance - 2.5, u), at(entrance + 2.5, u), 0.5);
      }
    }
    const pos = [];
    for (const [[ax, az], [bx, bz], w] of lines) {
      const L = Math.hypot(bx - ax, bz - az), nx = -(bz - az) / L * w / 2, nz = (bx - ax) / L * w / 2;
      pos.push(ax + nx, 0.045, az + nz, bx + nx, 0.045, bz + nz, bx - nx, 0.045, bz - nz, ax + nx, 0.045, az + nz, bx - nx, 0.045, bz - nz, ax - nx, 0.045, az - nz);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const m = new THREE.MeshStandardMaterial({ color: 0xe8e2c8, roughness: 0.8, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    group.add(new THREE.Mesh(g, m));
  }
  // ---------- bollards, pedestrian guardrails & Mahavir Mandir crowd queue railings (single InstancedMesh) ----------
  {
    const geo = new THREE.CylinderGeometry(0.09, 0.11, 0.85, 8); geo.translate(0, 0.42, 0);
    const spots = [];
    for (let s = S0 + 6; s < S1 - 6; s += 2.2) if (Math.abs(s - 20) > 6 && Math.abs(s + 30) > 6) spots.push(at(s, 3.6));
    const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: 0x2b2b2e, roughness: 0.55, metalness: 0.45 }), spots.length);
    const o = new THREE.Object3D();
    spots.forEach(([x, z], i) => { o.position.set(x, 0, z); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.castShadow = true; im.name = 'forecourt bollards'; group.add(im);

    // Modular 2.0m galvanized/stainless steel guardrail section (two stanchions + two rails)
    const railParts = [];
    const post = new THREE.CylinderGeometry(0.032, 0.035, 1.02, 6);
    const p1 = post.clone(); p1.translate(-0.95, 0.51, 0);
    const p2 = post.clone(); p2.translate(0.95, 0.51, 0);
    const topBar = new THREE.BoxGeometry(2.0, 0.055, 0.045); topBar.translate(0, 0.98, 0);
    const midBar = new THREE.BoxGeometry(2.0, 0.04, 0.035); midBar.translate(0, 0.56, 0);
    post.dispose();
    railParts.push(p1, p2, topBar, midBar);
    const rPos = [], rNor = [], rIdx = []; let rBase = 0;
    for (const part of railParts) {
      const ni = part.index ? part.index.array : [...Array(part.attributes.position.count).keys()];
      rPos.push(...part.attributes.position.array);
      rNor.push(...part.attributes.normal.array);
      for (const k of ni) rIdx.push(k + rBase);
      rBase += part.attributes.position.count;
      part.dispose();
    }
    const railGeo = new THREE.BufferGeometry();
    railGeo.setAttribute('position', new THREE.Float32BufferAttribute(rPos, 3));
    railGeo.setAttribute('normal', new THREE.Float32BufferAttribute(rNor, 3));
    railGeo.setIndex(rIdx);
    const railMat = galvanisedLook({ color: 0xb4bac0, metalness: 0.72, roughness: 0.30 });
    const railSpots = [];
    const addRailRun = (x0, z0, x1, z1, y = 0.03) => {
      const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz);
      const count = Math.max(1, Math.floor(L / 2.0));
      const yaw = Math.atan2(dx, dz) + Math.PI / 2;
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count;
        railSpots.push({ x: x0 + dx * t, y, z: z0 + dz * t, yaw });
      }
    };
    // Steel crowd queue chutes outside Mahavir Mandir east entrance
    addRailRun(92, -25.6, 108, -25.6, 0.035);
    addRailRun(92, -23.6, 106, -23.6, 0.035);
    addRailRun(120, -25.6, 134, -25.6, 0.035);
    // Forecourt pedestrian guardrails along drop-off kerb
    for (const [sa, sb] of [[-72, -37], [-23, 13], [27, 72]]) {
      const [ax, az] = at(sa, 4.3), [bx, bz] = at(sb, 4.3);
      addRailRun(ax, az, bx, bz, 0.03);
    }
    const railIm = new THREE.InstancedMesh(railGeo, railMat, railSpots.length);
    railSpots.forEach((r, i) => {
      o.position.set(r.x, r.y, r.z); o.rotation.set(0, r.yaw, 0); o.updateMatrix();
      railIm.setMatrixAt(i, o.matrix);
    });
    railIm.castShadow = true; railIm.name = 'pedestrian and queue guardrails';
    group.add(railIm);
  }
  // ---------- high-mast lights + plaza streetlamp poles ----------
  {
    const mastMat = new THREE.MeshStandardMaterial({ color: 0x8d9096, roughness: 0.45, metalness: 0.65 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xfff0dc, emissiveIntensity: 0 });
    onNight((n) => { headMat.emissiveIntensity = 0.2 + n * 14; }); waveMaterial(headMat);
    for (const s of [-50, 8, 62]) {
      const [x, z] = at(s, 42);
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.38, 20, 10), mastMat); pole.position.set(x, 10, z); pole.castShadow = true; group.add(pole);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(1.3, 0.12, 6, 18), mastMat); ring.rotation.x = Math.PI / 2; ring.position.set(x, 20, z); group.add(ring);
      for (let k = 0; k < 6; k++) { const a = k / 6 * Math.PI * 2; const h = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.25, 0.4), headMat); h.position.set(x + Math.cos(a) * 1.3, 19.8, z + Math.sin(a) * 1.3); h.rotation.y = -a; group.add(h); }
      lampPos.push([x, 19.5, z, 1.6]);
      colliders.push({ x, z, r: 0.45 });
    }
    // Instanced galvanized streetlamp poles around Mahavir Mandir & Station Road
    const lampSpots = [
      [94, -10.5, 0], [116, -10.5, 0], [138, -10.5, 0],
      [90, -51.5, Math.PI], [130, -51.5, Math.PI],
      [...at(-54, 49), Math.atan2(-FR[0], -FR[1])],
      [...at(0, 49), Math.atan2(-FR[0], -FR[1])],
      [...at(50, 49), Math.atan2(-FR[0], -FR[1])],
    ];
    const spPole = new THREE.CylinderGeometry(0.075, 0.11, 8.6, 6); spPole.translate(0, 4.3, 0);
    const spArm = new THREE.BoxGeometry(0.07, 0.07, 1.8); spArm.translate(0, 8.6, 0.85);
    const spHead = new THREE.BoxGeometry(0.32, 0.12, 0.62); spHead.translate(0, 8.53, 1.72);
    const spPos = [], spNor = [], spIdx = []; let spBase = 0;
    for (const part of [spPole, spArm]) {
      const ni = part.index ? part.index.array : [...Array(part.attributes.position.count).keys()];
      spPos.push(...part.attributes.position.array); spNor.push(...part.attributes.normal.array);
      for (const k of ni) spIdx.push(k + spBase);
      spBase += part.attributes.position.count; part.dispose();
    }
    const spGeo = new THREE.BufferGeometry();
    spGeo.setAttribute('position', new THREE.Float32BufferAttribute(spPos, 3));
    spGeo.setAttribute('normal', new THREE.Float32BufferAttribute(spNor, 3));
    spGeo.setIndex(spIdx);
    const spIm = new THREE.InstancedMesh(spGeo, mastMat, lampSpots.length);
    const hdIm = new THREE.InstancedMesh(spHead, headMat, lampSpots.length);
    const lo = new THREE.Object3D();
    lampSpots.forEach(([x, z, yaw], i) => {
      lo.position.set(x, 0.03, z); lo.rotation.set(0, yaw, 0); lo.updateMatrix();
      spIm.setMatrixAt(i, lo.matrix); hdIm.setMatrixAt(i, lo.matrix);
      lampPos.push([x + Math.sin(yaw) * 1.7, 8.4, z + Math.cos(yaw) * 1.7, 1.1, 0.03]);
      colliders.push({ x, z, r: 0.25 });
    });
    spIm.castShadow = true; spIm.name = 'plaza streetlamp poles'; hdIm.name = 'plaza streetlamp heads';
    group.add(spIm, hdIm);
  }
  // ---------- colorful local Hindi/English commercial hoardings (1 frame InstancedMesh + 1 merged face Mesh) ----------
  {
    const atlas = getHoardingAtlas();
    const hoardings = [
      { x: at(-72, 38.5)[0], z: at(-72, 38.5)[1], yaw: Math.atan2(FR[0], FR[1]), y: 4.5, w: 6.4, h: 1.8, kind: 0 },
      { x: at(-34, 38.5)[0], z: at(-34, 38.5)[1], yaw: Math.atan2(FR[0], FR[1]), y: 4.5, w: 6.4, h: 1.8, kind: 1 },
      { x: at(10, 38.5)[0], z: at(10, 38.5)[1], yaw: Math.atan2(FR[0], FR[1]), y: 4.5, w: 6.4, h: 1.8, kind: 2 },
      { x: at(48, 38.5)[0], z: at(48, 38.5)[1], yaw: Math.atan2(FR[0], FR[1]), y: 4.5, w: 6.4, h: 1.8, kind: 3 },
      { x: at(76, 42)[0], z: at(76, 42)[1], yaw: Math.atan2(-AX[0], -AX[1]), y: 4.8, w: 6.8, h: 1.9, kind: 4 },
      { x: 147, z: -12, yaw: 0.3, y: 5.0, w: 6.6, h: 1.8, kind: 5 },
      { x: 96, z: -9.8, yaw: Math.PI, y: 4.6, w: 6.2, h: 1.7, kind: 6 },
      { x: 136, z: -9.8, yaw: Math.PI, y: 4.6, w: 6.2, h: 1.7, kind: 7 },
    ];
    // Steel monopole support + frame back
    const poleGeo = new THREE.CylinderGeometry(0.14, 0.18, 4.6, 8); poleGeo.translate(0, 2.3, 0);
    const frameIm = new THREE.InstancedMesh(poleGeo, galvanisedLook({ color: 0x7a8086, metalness: 0.7, roughness: 0.4 }), hoardings.length);
    const ho = new THREE.Object3D();
    const hPos = [], hNor = [], hUv = [], hIdx = [];
    hoardings.forEach((b, idx) => {
      ho.position.set(b.x, 0, b.z); ho.rotation.set(0, b.yaw, 0); ho.updateMatrix();
      frameIm.setMatrixAt(idx, ho.matrix);
      colliders.push({ x: b.x, z: b.z, r: 0.25 });
      const col = b.kind % 2, row = Math.floor(b.kind / 2);
      const u0 = col * 0.5 + 0.002, u1 = (col + 1) * 0.5 - 0.002;
      const v1 = 1 - row * 0.25 - 0.002, v0 = 1 - (row + 1) * 0.25 + 0.002;
      const hw = b.w / 2, hh = b.h / 2;
      const c = Math.cos(b.yaw), s = Math.sin(b.yaw);
      const pt = (lx, ly, lz) => [b.x + lx * c + lz * s, b.y + ly, b.z - lx * s + lz * c];
      for (const side of [1, -1]) {
        const i0 = hPos.length / 3;
        const p0 = pt(-hw * side, -hh, 0.04 * side), p1 = pt(hw * side, -hh, 0.04 * side);
        const p2 = pt(hw * side, hh, 0.04 * side), p3 = pt(-hw * side, hh, 0.04 * side);
        hPos.push(...p0, ...p1, ...p2, ...p3);
        for (let k = 0; k < 4; k++) hNor.push(s * side, 0, c * side);
        hUv.push(u0, v0, u1, v0, u1, v1, u0, v1);
        hIdx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
      }
    });
    frameIm.castShadow = true; frameIm.name = 'hoarding poles';
    const faceGeo = new THREE.BufferGeometry();
    faceGeo.setAttribute('position', new THREE.Float32BufferAttribute(hPos, 3));
    faceGeo.setAttribute('normal', new THREE.Float32BufferAttribute(hNor, 3));
    faceGeo.setAttribute('uv', new THREE.Float32BufferAttribute(hUv, 2));
    faceGeo.setIndex(hIdx);
    const faceMat = new THREE.MeshStandardMaterial({
      map: atlas.map, emissive: 0xffffff, emissiveMap: atlas.map, emissiveIntensity: 0,
      roughness: 0.45, metalness: 0.05,
    });
    onNight?.((n) => { faceMat.emissiveIntensity = n * 0.65; });
    const faceMesh = new THREE.Mesh(faceGeo, faceMat);
    faceMesh.castShadow = true; faceMesh.name = 'Station Road commercial hoardings';
    group.add(frameIm, faceMesh);
  }
  // chai / snack stalls at the forecourt edge (life.js puts the vendors on them)
  for (const [s, u] of [[-70, 57], [-30, 57], [-5, 57], [35, 57], [70, 57]]) {
    const [x, z] = at(s, u);
    stalls.push({ x, z, y: 0, th: Math.atan2(FR[0], FR[1]), face: Math.atan2(-FR[0], -FR[1]), kind: 'forecourt' });
  }
  void quality; void R; void W; void TX;
  return { colliders, lampPos, stalls, group };
}
