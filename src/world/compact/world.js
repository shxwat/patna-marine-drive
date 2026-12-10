import * as THREE from 'three';
import * as C from '../../core/config.js';
import * as TX from '../../core/tex.js';
import { box, cyl, taper, paint, merge, groundQuad, strip, decal, rng, tintPatch } from '../../core/geo.js';
import { A, VARIANTS, pbrTop, tyreMat } from '../../core/assets.js';
import { addBridgeHardware, addGandhiMaidan, addGolghar, GOLGHAR, addKans, addPMCHRamp, insideMaidan, installThelas, countryBoat, tetherNaav, naavMaterial, NAAV_DRAFT } from '../patna-props.js';
import { buildBridges, bridgeDeck, obbTop, underBridge } from './bridges.js';
import { addRouteSigns, detailRotaries } from './signage.js';
import * as RXL from '../../realmap/road-look.js';   // [rx-road]
import { foliageWind, roadPatina, filterRoadDecals, riverfrontFurniture } from '../../render/scene-detail.js';
import { riverSurface } from '../river.js';
import { registerWater, waterY as liveWaterY } from '../../env/wet.js';   // [wet] seasonal river level
import { buildDefaultCity, cityBlocked, FRONT_X, FAR_X } from '../city-houses.js';
import { mudMaterial, cityGround } from './city-ground.js';
import { waveMaterial } from '../../env/city-life.js';
import { compactChowpati } from '../../realmap/chowpati.js';   // digha2

const { ZEND, ROAD_END: RE, MEDIAN_END: ME } = C;
const R = rng(20251204);
const pick = (a) => a[(R() * a.length) | 0];
const inGhat = (z, pad = 0) => C.GHATS.some((g) => Math.abs(z - g.z) < g.len / 2 + pad);

// mud strip with scrub and trees between the foot of the city slope (past the service lane) and the first houses
const slopeY = (x) => 0.18 - (-16.3 - x) / (-16.3 - C.SLOPE_C) * (C.EMB + 0.18);
function cityGreenBelt(scene, add) {
  const R = rng(9127), zz = ZEND + 600;
  const x1 = C.SLOPE_C - 7, x0 = FRONT_X + 1;
  const blocked = (x, z) => Math.hypot(x, Math.abs(z) - ZEND) < 64 || (x < -30 && Math.abs(z + ZEND) < 16) || Math.abs(z - C.SETU_Z) < 16
    || insideMaidan(x, z, 4) || (x > C.PMCH_RAMP.end && Math.abs(z - C.pmchZ(x)) < 9);
  // bare mud ground: the real strip is earth with trees and odd plants, not lawn
  cityGround(scene, FAR_X - 30, x1);
  const planes = [0, 1, 2].map((k) => { const p = new THREE.PlaneGeometry(1.6, 0.8); p.translate(0, 0.4, 0); p.rotateY(k * Math.PI / 3); return p; });
  const g = merge(planes.map((p) => { p.deleteAttribute('normal'); p.computeVertexNormals(); return p; }));
  { const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, nn.getX(i) * 0.3, 1, nn.getZ(i) * 0.3); }
  const spots = [];
  // bushes and shrubs up the grass slope
  for (let z = -zz; z < C.VIADUCT_START - 4; z += 0.5 + R() * 1.4) {
    if (R() < 0.1) { z += 3 + R() * 6; continue; }
    const x = C.SLOPE_C + 0.6 + R() * (-17.4 - C.SLOPE_C);
    spots.push([x, z, slopeY(x) - 0.08, 1.6 + R() * 1.8]);
    for (let k = 0; k < 2; k++) { const x2 = C.SLOPE_C + 0.6 + R() * (-17.4 - C.SLOPE_C); spots.push([x2, z + R(), slopeY(x2) - 0.08, 1.1 + R() * 1.6]); }
  }
  // dense clumps in the belt below
  for (let z = -zz; z < zz;) {
    const cz = z + R() * 6, cx = x0 + 2 + R() * (x1 - x0 - 3), n = 1 + ((R() * 4) | 0);
    for (let k = 0; k < n; k++) spots.push([Math.min(x1 - 0.5, Math.max(x0, cx + (R() - 0.5) * 5)), cz + (R() - 0.5) * 7, -C.EMB + 0.02, 1.3 + R() * 1.9]);
    z += 3 + R() * 7;
  }
  const keep = spots.filter(([x, z]) => !blocked(x, z));
  const m = new THREE.MeshStandardMaterial({ map: A.tree.bush, alphaTest: .33, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.9 });
  const im = new THREE.InstancedMesh(g, m, keep.length);
  const o = new THREE.Object3D(), col = new THREE.Color();
  keep.forEach(([x, z, y, s], i) => {
    o.position.set(x, y, z); o.scale.set(s, s * (0.7 + R() * 0.6), s); o.rotation.set(0, R() * 6, 0);
    o.updateMatrix(); im.setMatrixAt(i, o.matrix);
    im.setColorAt(i, col.setHSL(0.16 + R() * 0.1, 0.2 + R() * 0.18, 0.62 + R() * 0.3));
  });
  add(im);
}

export function buildWorld(scene, quality, sky) {
  const wet = { value: 0 }, floodGrids = [];
  const W = {
    obbs: [], grid: new Map(), circles: [], parked: [],
    nightSet: [], tick: [],
  };
  const add = (m, { shadow = false, receive = false } = {}) => { m.castShadow = shadow; m.receiveShadow = receive; scene.add(m); return m; };
  const onNight = (f) => W.nightSet.push(f);
  const onTick = (f) => W.tick.push(f);

  const glow = TX.glowTexture(), dot = TX.dotTexture(), streak = TX.streakTexture();
  const additive = (map, extra = {}) => new THREE.MeshBasicMaterial({ map, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, ...extra });
  const poolMat = additive(glow, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const streakMat = additive(streak, { fog: false });
  onNight((n) => { poolMat.opacity = n*(1-.27*wet.value); streakMat.opacity = n; });
  const pools = [], streaks = [];

  // Halo sprites (points) for lamp heads and bulbs
  const halos = { pos: [], col: [] };
  const haloAt = (x, y, z, c, a = 1) => { const cc = new THREE.Color(c).multiplyScalar(a); halos.pos.push(x, y, z); halos.col.push(cc.r, cc.g, cc.b); };
  const bulbs = { pos: [], col: [] };
  const bulbAt = (x, y, z, c) => { const cc = new THREE.Color(c); bulbs.pos.push(x, y, z); bulbs.col.push(cc.r, cc.g, cc.b); };

  // ---------- OBB colliders ----------
  W.addOBB = (x, z, hw, hl, yaw = 0) => {
    const o = { x, z, hw, hl, c: Math.cos(yaw), s: Math.sin(yaw) };
    const r = Math.abs(o.s) * hw + Math.abs(o.c) * hl + 8;
    for (let k = Math.floor((z - r) / 20); k <= Math.floor((z + r) / 20); k++) {
      if (!W.grid.has(k)) W.grid.set(k, []);
      W.grid.get(k).push(o);
    }
    W.obbs.push(o); return o;
  };
  W.lampPos = [];
  // Copy visible static instances from their immutable transforms. Render and shadow
  // passes then submit only the section of the market around the current camera.
  const rows = [], patches = [];
  W.sceneryPatch = (mesh, distance) => {
    if (mesh.isInstancedMesh) mesh.computeBoundingSphere();
    else mesh.geometry.computeBoundingSphere();
    mesh.updateWorldMatrix(true,false);
    const sphere=(mesh.isInstancedMesh ? mesh.boundingSphere : mesh.geometry.boundingSphere).clone().applyMatrix4(mesh.matrixWorld);
    patches.push({ mesh, sphere, distance });
  };
  W.sceneryRow = (meshes, locations, distance) => {
    if (!meshes.length) return;
    const batches = meshes.map(mesh => {
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      return { mesh, matrices: mesh.instanceMatrix.array.slice(), colors: mesh.instanceColor?.array.slice() };
    });
    rows.push({ batches, locations, distance });
  };
  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4(), sphere = new THREE.Sphere();
  const lastView = new THREE.Vector3(Infinity, Infinity, Infinity), lastAim = new THREE.Quaternion();
  let lastFov = 0;
  W.updateScenery = (camera) => {
    if (camera.position.distanceToSquared(lastView) < 9 && Math.abs(camera.quaternion.dot(lastAim)) > .9998 && Math.abs(lastFov - camera.fov) < 2) return;
    lastView.copy(camera.position); lastAim.copy(camera.quaternion); lastFov = camera.fov;
    camera.updateMatrixWorld();
    frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    for (const { mesh, sphere, distance } of patches) {
      mesh.visible = sphere.center.distanceTo(camera.position) <= distance + sphere.radius;
    }
    for (const { batches, locations, distance } of rows) {
      let count = 0;
      for (let i = 0; i < locations.length; i++) {
        sphere.center.copy(locations[i]); sphere.radius = 12;
        const d2 = sphere.center.distanceToSquared(camera.position);
        if (d2 > distance * distance || (d2 > 75 * 75 && !frustum.intersectsSphere(sphere))) continue;
        for (const { mesh, matrices, colors } of batches) {
          mesh.instanceMatrix.array.set(matrices.subarray(i * 16, i * 16 + 16), count * 16);
          if (colors) mesh.instanceColor.array.set(colors.subarray(i * 3, i * 3 + 3), count * 3);
        }
        count++;
      }
      for (const { mesh } of batches) {
        mesh.visible = count > 0; mesh.count = count;
        mesh.instanceMatrix.needsUpdate = true;
        if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      }
    }
  };

  // ---------- ground ----------
  const groundTex = A.tex.roadside.groundTexture;
  const plane = (w, d, sx, sz, cx, y, cz, rep) => { const g = new THREE.PlaneGeometry(w, d, sx, sz); g.rotateX(-Math.PI / 2); g.translate(cx, y, cz); const uv = g.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / rep, uv.getY(i) * d / rep); return g; };
  add(new THREE.Mesh(plane(3222, 8400, 40, 105, -1589, -C.EMB - 0.02, 0, 40),
    pbrTop(new THREE.MeshStandardMaterial({ map: groundTex, roughness: 1, color: 0xb0a890 }), A.tex.grass, 4, { k: 0.85, nor: 0.6 })), { receive: true });

  // ---------- carriageways ----------
  // [rx-road] same photo-real carriageway as the real map (uv: 0..1 across 11 m from the median edge, z / 24)
  const roadMat = RXL.asphaltLook({ mode: 'gp', wet, low: quality?.low });
  W.setWetness = (amount) => {
    wet.value = W.wetness = amount;
    roadMat.envMapIntensity = 1-amount*.57;
  };
  const rq = (x0, x1) => strip(x0, -RE, x1, RE, 0.02, 0, 1, 1 / 24);
  add(new THREE.Mesh(merge([rq(1.5, 12.5), rq(-1.5, -12.5)]), roadMat), { receive: true });

  const asph = A.tex.roadside.asphaltTexture; asph.repeat.set(10, 10);
  const asphMat = pbrTop(new THREE.MeshStandardMaterial({ map: asph, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }), A.tex.asphalt, 5, { k: 0.9, nor: 0.5, rough: 0.8 });
  roadPatina(asphMat, wet);
  const lineMat = new THREE.MeshStandardMaterial({ color: 0xd4d1c6, roughness: .77, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  filterRoadDecals(lineMat);
  const ringMat = pbrTop(new THREE.MeshStandardMaterial({ color:0x74716b,roughness:.9,
    polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1 }),A.tex.asphalt,3.6,{k:.83,nor:.23,rough:.55});
  roadPatina(ringMat,wet,{ ring:ZEND });
  const kerbTex = TX.kerbTexture('#c6a044', '#262726'), kerbTexW = TX.kerbTexture('#d6d3c6', '#252625');
  W.crossings = [-1,1].map(side => side * (ZEND + C.RING_OUT + 15));
  for (const cz of [-ZEND, ZEND]) {
    const ring = new THREE.RingGeometry(C.RING_IN - 0.3, C.RING_OUT + 0.5, 128, 1); ring.rotateX(-Math.PI / 2); ring.translate(0, 0.03, cz);
    add(new THREE.Mesh(ring,ringMat),{ receive:true });
    // island
    const grassT = A.tex.roadside.grassTexture.clone(); grassT.repeat.set(6, 6);
    const isl = new THREE.CircleGeometry(C.RING_IN - 0.25, 64); isl.rotateX(-Math.PI / 2); isl.translate(0, 0.28, cz);
    add(new THREE.Mesh(isl, pbrTop(new THREE.MeshStandardMaterial({ map: grassT, roughness: 1 }), A.tex.grass, 2.5, { k: 0.8 })), { receive: true });
    const kt = kerbTex.clone(); kt.needsUpdate = true; kt.repeat.set(Math.round(2 * Math.PI * C.RING_IN / 1.6), 1);
    const kerb = new THREE.CylinderGeometry(C.RING_IN, C.RING_IN, 0.3, 128, 1, true); kerb.translate(0, 0.15, cz);
    add(new THREE.Mesh(kerb, new THREE.MeshStandardMaterial({ map: kt, roughness: 0.8 })));
    W.circles.push({ x: 0, z: cz, r: C.RING_IN + 0.2 });
    // stub road beyond the roundabout
    const s = Math.sign(cz), z0 = cz + s * (C.RING_OUT - 3), z1 = cz + s * (C.RING_OUT + C.stubLength(cz));
    const stub = strip(-11, Math.min(z0, z1), 11, Math.max(z0, z1), 0.025, 0, 3, 1 / 8);
    add(new THREE.Mesh(stub, asphMat), { receive: true });
    const cl = [];
    for (let z = Math.min(z0, z1) + 6; z < Math.max(z0, z1); z += 9) cl.push(groundQuad(-0.08, z, 0.08, z + 4, 0.04));
    const crossing = W.crossings[s > 0 ? 1 : 0];
    for (let x = -9.1; x < 9; x += .87) cl.push(groundQuad(x,crossing-1.28,x+.40,crossing+1.28,.041));
    add(new THREE.Mesh(merge(cl), lineMat));
  }

  // ---------- median ----------
  const medLen = ME * 2;
  // All faces, including the narrow tops, carry the same metre-scale stripe along Z.
  const kerb = (width, height, length, x, y, z) => {
    const geometry = box(width,height,length,x,y,z), { position, uv } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      uv.setXY(i, position.getZ(i) * .5, position.getY(i) + position.getX(i) * .25);
    }
    return geometry;
  };
  const kt2 = kerbTexW;
  add(new THREE.Mesh(kerb(3, 0.26, medLen, 0, 0.13, 0), new THREE.MeshStandardMaterial({ map: kt2, roughness: 0.8 })), { receive: true });
  const gT = A.tex.roadside.grassTexture.clone();
  add(new THREE.Mesh(strip(-1.38, -ME, 1.38, ME, 0.265, 0, 1, 1 / 4), pbrTop(new THREE.MeshStandardMaterial({ map: gT, roughness: 1, color: 0x8a8a70 }), A.tex.grass, 2.5, { k: 0.8 })), { receive: true });
  // shrubs (lit green at night like the photos)
  {
    const spacing = 3.35, n = Math.floor(medLen / spacing);
    const planes = [0, 1, 2].map((k) => { const p = new THREE.PlaneGeometry(1.6, 0.8); p.translate(0, 0.4, 0); p.rotateY(k * Math.PI / 3); return p; });
    const g = merge(planes.map((p) => { p.deleteAttribute('normal'); p.computeVertexNormals(); return p; }));
    { const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, nn.getX(i) * 0.3, 1, nn.getZ(i) * 0.3); }
    const m = new THREE.MeshStandardMaterial({ map: A.tree.bush, alphaTest: .33, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.9, emissive: 0x2bff4a, emissiveIntensity: 0 });
    onNight((v) => { m.emissiveIntensity = v * 0.012; });
    const im = new THREE.InstancedMesh(g, m, n);
    const o = new THREE.Object3D(), col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const z = -ME + 2 + i * spacing + (R() - 0.5);
      o.position.set((R() - 0.5) * 0.9, 0.24, z);
      const s = z > C.VIADUCT_START ? 0 : 0.8 + R() * 0.5; o.scale.set(s, s * (0.8 + R() * 0.5), s); o.rotation.y = R() * 6;
      o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      im.setColorAt(i, col.setHSL(0.25 + R() * 0.06, 0.25, 0.75 + R() * 0.2));
    }
    add(im);
    for (let z = -ME + 6; z < -1040; z += 22) pools.push(decal(0, z, 0.3, 3.2, 6, 0, 0x6bc97c, 0.13));
    W.addOBB(0, 0, 1.6, ME + 0.4);
  }

  // ---------- median lamp poles ----------
  const lampHeadMat = new THREE.MeshStandardMaterial({
    color: 0xc0b9ac, roughness: .38, emissive: 0xffdfad, emissiveIntensity: 0,
  });
  onNight(n => { lampHeadMat.emissiveIntensity = n * n * 3.7; }); waveMaterial(lampHeadMat);   // env-life
  const metal = new THREE.MeshStandardMaterial({ color: 0x6d7175, roughness: 0.5, metalness: 0.6 });
  const lampZ = []; for (let z = -ME + 12; z < ME - 5; z += 40) if (Math.abs(z - C.SETU_Z) > 14) lampZ.push(z);
  {
    const pole = merge([
      paint(cyl(0.1, 0.17, 11, 8, 0, 5.5, 0), 0xffffff),
      paint(cyl(0.3, 0.32, 0.6, 8, 0, 0.3, 0), 0xffffff),
      ...[-1, 1].flatMap(side => [
        paint(new THREE.CylinderGeometry(.06, .09, 2.5, 8).rotateZ(-side * 1.31).translate(side*1.21,10.43,0), 0xffffff),
        paint(taper(.96,.14,.39,.80,.76,0,side*2.82,10.72,0),0xffffff),
      ]),
    ]);
    const heads = merge([box(.79,.025,.28,-2.82,10.637,0), box(.79,.025,.28,2.82,10.637,0)]);
    const pi = new THREE.InstancedMesh(pole, metal, lampZ.length), hi = new THREE.InstancedMesh(heads, lampHeadMat, lampZ.length);
    const o = new THREE.Object3D();
    lampZ.forEach((z, i) => {
      o.position.set(0, 0.26, z); o.updateMatrix(); pi.setMatrixAt(i, o.matrix); hi.setMatrixAt(i, o.matrix);
      for (const s of [-1, 1]) {
        pools.push(decal(s * 6.8, z, 0.05, 17, 24, 0, 0xffe2b8, 0.62));
        haloAt(s * 2.9, 10.8, z, 0xfff0d0, 1);
        W.lampPos.push([s * 2.9, 10.4, z, 1]);
      }
    });
    add(pi, { shadow: true }); add(hi);
  }

  // The Digha approach has tricolour accent poles. Road lighting stays white.
  {
    const decoZ = lampZ.map((z) => z + 20).filter((z) => z < -1050);
    const body = new THREE.InstancedMesh(cyl(0.07, 0.11, 9, 6, 0, 4.5, 0), metal, decoZ.length);
    const source = new THREE.MeshBasicMaterial({ toneMapped: false });
    const accents = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.079, 0.079, 1.65, 6), source, decoZ.length * 3);
    const o = new THREE.Object3D(), cols = [0x4bc16b, 0xfff2d8, 0xff9a48];
    decoZ.forEach((z, i) => {
      o.position.set(0, 0.26, z); o.updateMatrix(); body.setMatrixAt(i, o.matrix);
      cols.forEach((c, k) => {
        o.position.set(0, 2.65 + k * 1.7, z); o.updateMatrix();
        accents.setMatrixAt(i * 3 + k, o.matrix); accents.setColorAt(i * 3 + k, new THREE.Color(c));
      });
    });
    onNight((n) => source.color.setScalar(0.14 + n * 0.95));
    add(body); add(accents);
  }

  // ---------- outer kerbs + footpaths ----------
  {
    const kt3 = kerbTexW;
    const km = new THREE.MeshStandardMaterial({ map: kt3, roughness: 0.8 });
    add(new THREE.Mesh(merge([kerb(0.3, 0.22, RE * 2, 12.65, 0.11, 0), kerb(.3,.22,C.PMCH_RAMP.z+RE-4.2,-12.65,.11,(C.PMCH_RAMP.z-RE-4.2)/2),
      kerb(.3,.22,RE-C.PMCH_RAMP.z-4.2,-12.65,.11,(RE+C.PMCH_RAMP.z+4.2)/2)]), km));
    add(new THREE.Mesh(strip(12.8, -RE, 22, RE, 0.18, 12.8 / 2, 22 / 2, 1 / 2), pbrTop(new THREE.MeshStandardMaterial({ roughness: 0.94, color: 0xd0c1ab }), A.tex.brick, 2.2, { k: 1, nor: 0.8, tint: 1.05 })), { receive: true });
    const startRamp = C.pmchZ(-14);
    const pathParts = [[-RE,startRamp-4.2],[startRamp+4.2,RE]].map(([a,b])=>strip(-16,a,-12.8,b,.18,-8,-6.4,.5));
    add(new THREE.Mesh(merge(pathParts), pbrTop(new THREE.MeshStandardMaterial({ roughness: 0.9, color: 0xd8d4cc }), A.tex.pavers, 2.4, { k: 1, nor: 0.8 })), { receive: true });
    add(new THREE.Mesh(box(0.25, 0.2, RE * 2, -16.1, 0.1, 0), new THREE.MeshStandardMaterial({ color: 0x8b8b85, roughness: 0.9 })));
    // crash barrier (concrete parapet) on the city edge of the embankment
    const wallT = TX.kerbTexture('#d9d3c4', '#b9b2a2'); wallT.repeat.set(1.5, 1);
    const opening = C.pmchZ(-16.45), wall = [];
    for (const [a,b] of [[-RE+6,opening-4.65],[opening+4.65,RE-6]]) wall.push(kerb(.3,.9,b-a,-16.45,.63,(a+b)/2));
    add(new THREE.Mesh(merge(wall), RXL.concreteLook({ vertexColors: false, color: 0xc4bfb3 })), { receive: true });   // [rx-road]
    // embankment: fill on top, grassy slope down to the city, stone-pitched slope down to the floodplain
    const zz = ZEND + 600;
    add(new THREE.Mesh(strip(-16.3, -zz, 22, C.VIADUCT_START, -0.06, 0, 1, 1 / 8, 60), pbrTop(new THREE.MeshStandardMaterial({ color: 0x9a9480, roughness: 1 }), A.tex.grass, 3, { k: 0.9 })), { receive: true });
    const cs = strip(C.SLOPE_C, -zz, -16.3, C.VIADUCT_START, 0, 0, 1, 1 / 8, 60);
    { const p = cs.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, p.getX(i) > -16.5 ? 0.18 : -C.EMB); cs.computeVertexNormals(); }
    // city slope is bare packed mud (no lawn), with scattered plants added in cityGreenBelt
    add(new THREE.Mesh(cs, mudMaterial({ slope: true, tint: 0xe2d8c8 })), { receive: true });
    // raised platforms carrying the roundabouts
    for (const sz of [-1, 1]) {
      const cg = new THREE.CylinderGeometry(37, 37 + C.EMB * 2, C.EMB, 72, 1); cg.translate(0, -C.EMB / 2 - 0.07, sz * ZEND);
      add(new THREE.Mesh(cg, pbrTop(new THREE.MeshStandardMaterial({ color: 0xa8a890, roughness: 1 }), A.tex.grass, 2.5, { k: 0.95 })), { receive: true });
    }
    // East of Gandhi Maidan the road is a viaduct, with daylight below the deck.
    const end = RE + 3, start = C.VIADUCT_START, len = end - start;
    const concrete = pbrTop(new THREE.MeshStandardMaterial({ color: 0xafaca3, roughness: 0.94 }), A.tex.concrete, 3.2, { k: 0.75, wall: true });
    const deck = [box(38.3, 1.2, len, 2.85, -0.66, (start + end) / 2)];
    for (const x of [-9.7, 10.8]) deck.push(box(1.6, 1.35, len, x, -1.72, (start + end) / 2));
    deck.push(box(40, C.EMB, 3.1, 2.5, -C.EMB / 2 - 0.09, start));
    for (let z = start + 20; z < end; z += 34) {
      deck.push(box(29, 1.35, 3.4, 2.5, -2.35, z));
      for (const x of [-8.9, 13.7]) {
        deck.push(taper(2.8, 7.7, 2.5, 0.72, 1.03, 0, x, -6.15, z));
        deck.push(box(5.1, 0.7, 4.7, x, -9.47, z));
      }
    }
    add(new THREE.Mesh(merge(deck), concrete), { shadow: true, receive: true });
    add(new THREE.Mesh(strip(-16.3, ZEND + 30, 22, zz, -0.06, 0, 1, 0.08), concrete));
    addPMCHRamp(scene);
    // service lane at the foot of the city slope
    add(new THREE.Mesh(strip(C.SLOPE_C - 7, -zz, C.SLOPE_C, zz, -C.EMB + 0.02, 0, 1, 1 / 6, 40), pbrTop(new THREE.MeshStandardMaterial({ color: 0x8a8a88, roughness: 0.9 }), A.tex.asphalt, 5, { k: 0.9, nor: 0.4 })), { receive: true });
  }

  // ---------- embankment + water ----------
  {
    const zz = ZEND + 600;
    const sections = [-zz, ...C.GHATS.filter(gh => gh.z < C.VIADUCT_START)
      .sort((a,b) => a.z-b.z).flatMap(gh => [gh.z-gh.len*.5,gh.z+gh.len*.5]), C.VIADUCT_START];
    const slope = [];
    for (let i = 0; i < sections.length - 1; i += 2) {
      const z0 = sections[i], z1 = sections[i+1];
      slope.push(strip(22, z0, C.SLOPE_R, z1, 0, 0, 3, 1 / 4, Math.ceil((z1-z0)/24)));
    }
    const sl = merge(slope);
    { const p = sl.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, THREE.MathUtils.lerp(.18,-C.EMB,(p.getX(i)-22)/(C.SLOPE_R-22))); sl.computeVertexNormals(); }
    const pitching=pbrTop(new THREE.MeshStandardMaterial({ map: A.tex.roadside.stoneTexture, roughness: .96, color: 0xbeb2a4 }),A.tex.concrete,3.2,{k:.54,nor:.2});
    const stoneCompile=pitching.onBeforeCompile, stoneKey=pitching.customProgramCacheKey();
    pitching.onBeforeCompile=function(shader,renderer) {
      stoneCompile.call(this,shader,renderer);
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
        #include <roughnessmap_fragment>
        float algae=smoothstep(34.,43.,vPW.x)*(.46+.31*sin(vPW.z*.075)+.13*sin(vPW.z*.73));
        float seams=pow(.56+.44*sin(vPW.z*.23+vPW.x*.77),5.);
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*vec3(.73,.83,.64),algae*.52);
        diffuseColor.rgb*=.92+.20*seams;
      `);
    };
    pitching.customProgramCacheKey=()=>stoneKey+'|silt-stained-stone';
    add(new THREE.Mesh(sl,pitching),{ receive:true });
    // sandy floodplain (diara) between the embankment and the water, with grass patches
    const sandMat = pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), A.tex.sand, 6.5, { k: 0.84, nor: 0.46 });
    for (const [x0, z0, z1] of [[C.SLOPE_R, -zz, C.VIADUCT_START], [22, C.VIADUCT_START, zz]]) {
      const x1 = C.WATER_X + 68;
      const fp = plane(x1 - x0, z1 - z0, 57, Math.ceil((z1 - z0) / 5), (x0 + x1) / 2, -C.EMB, (z0 + z1) / 2, 18);
      const nz = fp.parameters.heightSegments, nx = fp.parameters.widthSegments;
      const p = fp.attributes.position, col = new Float32Array(p.count * 3);
      const grass = new THREE.Color(0x707d53), dry = new THREE.Color(0xc2ac86), wet = new THREE.Color(0x826955), c = new THREE.Color();
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i), z = p.getZ(i);
        p.setY(i, C.floodHeight(x, z));
        const t = (x - x0) / (C.shoreAt(z) - x0);
        const noise = Math.sin(z * 0.024 + x * 0.062) * 0.45 + Math.sin(z * 0.008 - x * 0.031) * 0.55;
        c.copy(dry).lerp(grass, THREE.MathUtils.clamp((0.46 - t) * 2.0 + noise * 0.58, 0, 1));
        c.lerp(wet, THREE.MathUtils.smoothstep(t, .84 + noise*.06, 1.010));
        for (const pool of C.DIARA_POOLS) {
          const r=C.poolRadius(x,z,pool);
          if (r<1.29) c.lerp(wet,(1-THREE.MathUtils.smoothstep(r,.68,1.28))*.82);
        }
        col.set([c.r, c.g, c.b], i * 3);
      }
      floodGrids.push({x0,x1,z0,z1,nx,nz,p});
      fp.setAttribute('color', new THREE.BufferAttribute(col, 3)); fp.computeVertexNormals();
      add(new THREE.Mesh(fp, sandMat), { receive: true });
    }

    const { material: wm, flow } = riverSurface(A.tex.roadside.waterNormal, sky, C.WATER_X + 22, null, { bank: { foot: C.SLOPE_R, top: -C.EMB, drop: -C.EMB - C.WATER_Y } });
    const water = new THREE.Mesh(new THREE.PlaneGeometry(7000, 10000), wm);
    water.name = 'Ganga river';
    water.rotation.x = -Math.PI / 2; water.position.set(22 + 3500, C.WATER_Y, 0);
    add(water); registerWater(water, C.WATER_Y);   // [wet]
    onTick((t) => { flow.value = t; });
    // An irregular tree line and low sand spits break the opposite bank's horizon.
    const fs = plane(5850, 12000, 44, 100, 1090 + 2925, C.WATER_Y + .5, 0, 100);
    const farPos = fs.attributes.position;
    const farColors = new Float32Array(farPos.count * 3), farColor = new THREE.Color();
    const farSand = new THREE.Color(0xa99575), farGrass = new THREE.Color(0x5e6343);
    for (let i = 0; i < farPos.count; i++) {
      const x = farPos.getX(i), z = farPos.getZ(i);
      const edge = Math.max(0, x-1090);
      farPos.setX(i, x + (Math.sin(z*.005)*75 + Math.sin(z*.018+1.3)*28) * Math.exp(-edge*.0017));
      farPos.setY(i, C.WATER_Y + THREE.MathUtils.smoothstep(edge, 0, 350)*5 - .16 + .24*Math.sin(z*.034));
      farColor.copy(farSand).lerp(farGrass, THREE.MathUtils.smoothstep(edge,50,460));
      farColor.toArray(farColors,i*3);
    }
    fs.setAttribute('color', new THREE.BufferAttribute(farColors,3)); fs.computeVertexNormals();
    add(new THREE.Mesh(fs, pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), A.tex.sand, 14, { k: .65, nor: .2 })));
    // far shore lights + their reflections
    const fl = { pos: [], col: [] };
    for (let i = 0; i < 1100; i++) {
      const x = 1160 + Math.pow(R(), 1.6) * 900, z = (R() - 0.5) * 8000, c = new THREE.Color(R() < 0.7 ? 0xffb760 : 0xe8f0ff).multiplyScalar(0.5 + R() * 0.6);
      fl.pos.push(x, C.WATER_Y + 1.2 + R() * 6 * (x < 1300 ? 1 : 2), z); fl.col.push(c.r, c.g, c.b);
      if (i < 120 && x < 1250) streaks.push(decal(x - 140, z, C.WATER_Y + 0.05, 5, 280, Math.PI / 2, c.getHex(), 0.7));
    }
    const flg = new THREE.BufferGeometry(); flg.setAttribute('position', new THREE.Float32BufferAttribute(fl.pos, 3)); flg.setAttribute('color', new THREE.Float32BufferAttribute(fl.col, 3));
    const flm = new THREE.PointsMaterial({ size: 3.2, fog: false, map: dot, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    onNight((n) => { flm.opacity = n; });
    add(new THREE.Points(flg, flm));
  }

  // ---------- river railing + promenade lamps ----------
  {
    const posts = [], rails = [];
    let segStart = null;
    for (let z = -RE; z <= RE; z += 2.5) {
      const open = inGhat(z, 0);
      if (!open) { posts.push(z); if (segStart === null) segStart = z; }
      if ((open || z + 2.5 > RE) && segStart !== null) {
        const z1 = open ? z - 2.5 : z, len = z1 - segStart;
        if (len > 0) { rails.push(paint(box(0.08, 0.08, len, 22, 1.2, (segStart + z1) / 2), 0xffffff)); rails.push(paint(box(0.06, 0.06, len, 22, 0.72, (segStart + z1) / 2), 0xffffff)); }
        segStart = null;
      }
    }
    const rm = new THREE.MeshStandardMaterial({ color: 0xd8d6cc, roughness: 0.5, metalness: 0.3 });
    add(new THREE.Mesh(merge(rails), rm));
    const pim = new THREE.InstancedMesh(new THREE.BoxGeometry(0.1, 1.05, 0.1), rm, posts.length);
    const o = new THREE.Object3D();
    posts.forEach((z, i) => { o.position.set(22, 0.7, z); o.updateMatrix(); pim.setMatrixAt(i, o.matrix); });
    add(pim);
    // lamps
    const lz = []; for (let z = -RE + 8; z < RE; z += 30) if (!inGhat(z, 2)) lz.push(z);
    const pole = merge([paint(cyl(0.06, 0.1, 6, 6, 0, 3, 0), 0xffffff), paint(new THREE.CylinderGeometry(.038,.059,1.15,8).rotateZ(1.37).translate(-.56,5.91,0),0xffffff), paint(taper(.60,.105,.26,.78,.76,0,-1.2,5.99,0),0xffffff)]);
    const head = box(.47,.023,.19,-1.2,5.921,0);
    const p2 = new THREE.InstancedMesh(pole, metal, lz.length), h2 = new THREE.InstancedMesh(head, lampHeadMat, lz.length);
    lz.forEach((z, i) => {
      o.position.set(21.4, 0.18, z); o.updateMatrix(); p2.setMatrixAt(i, o.matrix); h2.setMatrixAt(i, o.matrix);
      pools.push(decal(19.5, z, 0.21, 12, 13, 0, 0xfff0d8, 0.5));
      haloAt(20.2, 5.98, z, 0xfff0d8, 0.8);
      W.lampPos.push([20.2, 5.6, z, 0.6]);
    });
    add(p2, { shadow: true }); add(h2);
    lz.forEach((z) => W.addOBB(21.4, z, 0.2, 0.2));
  }

  // ---------- ghats (steps into the river), gates, little temples ----------
  {
    const steps = [], gate = [];
    const sand = 0xb49d81;
    for (const gh of C.GHATS) {
      for (let i = 0; i < C.GHAT_N; i++) {
        const top = 0.18 - i * C.GHAT_STEP, x = 22 + i * C.GHAT_RUN;
        // each step is a solid block down to the floodplain so there are no gaps underneath
        const hgt = top + C.EMB + 0.2;
        steps.push(paint(box(C.GHAT_RUN, hgt, gh.len, x + C.GHAT_RUN / 2, top - hgt / 2, gh.z), new THREE.Color(sand).offsetHSL(0, 0, (i % 2) * -0.04 - (i % 7 === 0 ? 0.05 : 0))));
      }
      for (const s of [-1, 1]) {
        // side walls following the stair slope
        const L = C.GHAT_N * C.GHAT_RUN, wall = new THREE.BoxGeometry(L, 1.2, 0.8), wp = wall.attributes.position;
        for (let i = 0; i < wp.count; i++) wp.setY(i, wp.getY(i) + 0.6 - (wp.getX(i) + L / 2) / L * (C.EMB + 0.18));
        wall.computeVertexNormals(); wall.translate(22 + L / 2, 0.18, gh.z + s * (gh.len / 2 + 0.4));
        steps.push(paint(wall, 0xb59870));
        if (gh.access) continue;
        gate.push(paint(box(0.7, 6.4, 0.7, 20.2, 3.2, gh.z + s * 6), 0xe6d8c0));
        gate.push(paint(box(1.0, 0.5, 1.0, 20.2, 6.6, gh.z + s * 6), 0xd07a2a));
        W.addOBB(20.2, gh.z + s * 6, 0.4, 0.4);
      }
      if (gh.access) {
        const sign = TX.signTexture(['एल.सी.टी. घाट', 'LCT GHAT'], { hwy: true, w: 512, h: 160, bg: '#1b4e77', font: (i) => i ? 'bold 48px Arial' : 'bold 56px "Kohinoor Devanagari", sans-serif' });
        const board = new THREE.PlaneGeometry(2.4, 0.75).rotateY(-Math.PI / 2).translate(20.75, 2.35, gh.z - gh.len * 0.43);
        add(new THREE.Mesh(board, new THREE.MeshStandardMaterial({ map: sign, roughness: 0.6 })));
        gate.push(paint(cyl(0.045, 0.045, 2.75, 6, 20.8, 1.55, gh.z - gh.len * 0.43), 0x6e7270));
        continue;
      }
      gate.push(paint(box(0.8, 0.7, 13.4, 20.2, 7.1, gh.z), 0xe6d8c0));
      gate.push(paint(taper(0.9, 1.2, 4, 0.6, 0.5, 0, 20.2, 8.05, gh.z), 0xd07a2a));
      // temple on the upstream side
      const tz = gh.z + gh.len / 2 + 8, tx = C.SLOPE_R + 6;
      const ty = C.floodHeight(tx, tz);
      W.addOBB(tx, tz, 1.83, 1.82);
      const stone = (w,h,d,x,y,z,color) => gate.push(paint(box(w,h,d,tx+x,ty+y,tz+z),color));
      const ring = (top,base,h,y,color,n=24) => gate.push(paint(cyl(top,base,h,n,tx,ty+y,tz),color));
      for (let i=0; i<3; i++) stone(3.6-i*.25,.15,3.6-i*.25,0,.075+i*.15,0,0xa98166);
      // Recess the sanctum behind a pillared verandah overlooking the river.
      stone(1.66,2.02,2.46,-.39,1.46,0,0xc3a481);
      stone(.07,1.63,.86,.47,1.29,0,0x4a362a);
      for (const side of [-1,1]) {
        stone(.15,1.78,.11,.49,1.34,side*.49,0xa86d47);
        gate.push(paint(cyl(.104,.13,1.78,12,tx+1.12,ty+1.47,tz+side*1.07),0xd4b790));
        for (const h of [.54,2.37]) stone(.35,.18,.36,1.12,h,side*1.07,0x9c6948);
      }
      stone(.19,.13,1.14,.48,2.26,0,0x986140);
      for (const [w,h,y,col] of [[2.97,.17,2.52,0xb28865],[3.12,.11,2.66,0x915b41],[2.85,.18,2.79,0xd0b290]]) stone(w,h,w,0,y,0,col);
      // Stepped, ribbed shikhara with a stone amalaka and brass finial.
      for (let i=0; i<9; i++) {
        const r = 1.36 * (1 - (i/10)**1.5);
        ring(r*.92,r,.235,2.98+.215*i,i%2 ? 0xba805b : 0xc28c62,16);
        ring(r+.025,r*.99,.045,2.89+.215*i,0xa96f4e,16);
      }
      ring(.29,.34,.15,4.89,0xb89467); ring(.085,.18,.24,5.075,0xb08a47);
      ring(.014,.028,.81,5.54,0x705638,8);
      const flag = new THREE.BufferGeometry();
      flag.setAttribute('position',new THREE.Float32BufferAttribute([tx,ty+5.89,tz, tx+.035,ty+5.63,tz, tx+.13,ty+5.76,tz+.57],3));
      flag.computeVertexNormals(); gate.push(paint(flag,0xc56835));
      haloAt(tx+1,ty+2.28,tz,0xffb050,.45);
      pools.push(decal(tx+1,tz,ty+.05,5,5,0,0xffa040,.35));
      // gate sign
      const st = TX.signTexture([gh.name], { w: 512, h: 96, bg: '#7a1d10', fg: '#ffd36a', border: '#ffd36a', font: 'bold 52px Georgia, serif' });
      const sm = new THREE.MeshBasicMaterial({ map: st, toneMapped: false });
      onNight((n) => sm.color.setScalar(0.85 + n * 0.3));
      const sg = new THREE.PlaneGeometry(9, 1.6); sg.rotateY(-Math.PI / 2); sg.translate(19.75, 7.1, gh.z);
      add(new THREE.Mesh(sg, sm));
      // diyas on the steps (aarti vibe)
      for (let k = 0; k < 60; k++) { const i = (R() * C.GHAT_N) | 0; bulbAt(22.2 + i * C.GHAT_RUN + R() * 0.5, 0.22 - i * C.GHAT_STEP, gh.z + (R() - 0.5) * (gh.len - 2), 0xffa030); }
    }
    add(new THREE.Mesh(merge(steps), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 })), { receive: true });
    add(new THREE.Mesh(merge(gate), pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .9 }), A.tex.wall, 1.8, { k:.48, wall:true })), { shadow: true, receive:true });
  }

  // ---------- night market stalls ----------
  W.stallSpots = [];
  {
    const parts = [], fabric = [], thelas = [];
    const labels = ['LITTI CHOKHA', 'CHAI', 'MOMOS', 'GOLGAPPA', 'BHUTTA', 'CHAAT', 'KULHAD CHAI', 'SATTU SHARBAT', 'PAAN', 'MAGGI', 'ICE GOLA', 'JHAL MURI', 'CHOWMEIN'];
    const signGeo = labels.map(() => []);
    const canopyCols = [0xd83a2a, 0xf2b01e, 0x2a64c8, 0x22985a, 0xf07a1a, 0xe6e6e6, 0x8a2bd0, 0xd62f7a];
    for (const [lo, hi] of C.MARKET_BAYS) for (let z = lo; z < hi; z += 5.8 + R() * 5.0) {
      if (inGhat(z, 8)) continue;
      const kind = R(), x = 19.7 + (R() - 0.5) * 0.7, cc = new THREE.Color(pick(canopyCols)).lerp(new THREE.Color(0xa79a82), 0.23);
      W.stallSpots.push(z);
      if (A.thela && (thelas.length === 0 || W.stallSpots.length % 3 === 0 || Math.abs(z + 892) < 32)) {
        const li = Math.floor(R() * labels.length);
        thelas.push({ x, z, label: labels[li] });
        const sg = new THREE.PlaneGeometry(1.93, 0.48).rotateY(-Math.PI/2).translate(x - .965, 2.45, z);
        signGeo[li].push(sg);
        pools.push(decal(x-1.10,z,.215,4.8,4.6,0,0xffd3a3,.51));
        W.addOBB(x,z,.82,1.22);
        continue;
      }
      if (kind < 0.6) {
        parts.push(paint(box(1.1, 0.85, 2.3, x, 0.18 + 0.43, z), 0x6b4a2c));
        parts.push(paint(box(1.2, 0.04, 2.4, x, 1.05, z), 0xdcd6c8));
        // counter things: steel kettle on a stove, a kadhai, glass jars of namkeen
        parts.push(paint(cyl(0.2, 0.22, 0.16, 10, x - 0.25, 1.15, z - 0.85), 0x2a2a2a), paint(cyl(0.12, 0.15, 0.26, 10, x - 0.25, 1.36, z - 0.85), 0xb8bcc0));
        parts.push(paint(cyl(0.34, 0.2, 0.14, 12, x - 0.2, 1.14, z - 0.2), 0x3a3634));
        for (let k = 0; k < 4; k++) parts.push(paint(cyl(0.08, 0.08, 0.24, 8, x - 0.4, 1.19, z + 0.3 + k * 0.22), pick([0xe9b24a, 0xd9452b, 0x7cc36b, 0xf1e0a8, 0xc8742a])));
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) parts.push(paint(box(0.06, 2.3, 0.06, x + sx * 1.2, 1.33, z + sz * 1.3), 0x444444));
        const tarp = new THREE.PlaneGeometry(2.88, 3.08, 8, 8).rotateX(-Math.PI / 2);
        const ap = tarp.attributes.position, colors = new Float32Array(ap.count * 3), tint = cc.clone();
        for (let i = 0; i < ap.count; i++) {
          const u = ap.getX(i) / 1.44, v = ap.getZ(i) / 1.54;
          const tension = (1 - u * u) * (1 - v * v);
          ap.setY(i, 2.59 + u * 0.075 - tension * 0.14 + Math.sin(v * 13 - u * 1.4) * 0.017);
          tint.copy(cc).multiplyScalar(0.93 + tension * 0.12 + Math.cos(v * 13) * 0.046);
          colors.set([tint.r, tint.g, tint.b], i * 3);
        }
        tarp.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        tarp.translate(x, 0, z); tarp.computeVertexNormals(); fabric.push(tarp);
        parts.push(paint(box(0.022, 0.21, 2.93, x - 1.44, 2.40, z), cc));
        parts.push(paint(box(0.35, 1.5, 2.0, x + 0.95, 0.93, z), 0x5a4030), paint(cyl(0.17, 0.17, 0.6, 10, x + 0.55, 0.48, z + 0.8), 0xb3241f)); // shelf + gas cylinder
        const li = (R() * labels.length) | 0;
        const sg = new THREE.PlaneGeometry(2.4, 0.62); sg.rotateY(-Math.PI / 2); sg.translate(x - 1.45, 2.0, z); signGeo[li].push(sg);
        for (let k = 0; k < 6; k++) bulbAt(x - 1.35, 2.3, z - 1.25 + k * 0.5, 0xffd890);
        pools.push(decal(x - 1.5, z, 0.215, 7, 6, 0, 0xffc880, 0.55));
        W.addOBB(x + 0.3, z, 1.5, 1.45);
      } else if (kind < 0.85) { // thela with umbrella
        parts.push(paint(box(1.0, 0.7, 1.8, x - 0.3, 0.75, z), pick([0x2a6ab0, 0x2a9a4a, 0xa03a2a])));
        parts.push(paint(cyl(0.3, 0.3, 0.1, 10, x - 0.3, 0.45, z - 0.6, 'x'), 0x222222));
        parts.push(paint(cyl(0.3, 0.3, 0.1, 10, x - 0.3, 0.45, z + 0.6, 'x'), 0x222222));
        parts.push(paint(cyl(0.03, 0.03, 2.2, 4, x - 0.3, 1.9, z), 0x777777));
        const um = new THREE.ConeGeometry(1.5, 0.5, 8); um.translate(x - 0.3, 3.0, z); parts.push(paint(um, cc));
        bulbAt(x - 0.3, 2.6, z, 0xffffff);
        pools.push(decal(x - 0.6, z, 0.215, 5, 5, 0, 0xfff2d8, 0.6));
        W.addOBB(x - 0.3, z, 0.6, 1.0);
      } else { // tent
        const tn = new THREE.ConeGeometry(2.0, 2.6, 4); tn.rotateY(Math.PI / 4); tn.translate(x, 0.18 + 1.3, z); parts.push(paint(tn, pick([0xffffff, 0x2a64c8, 0xe8e0c8])));
        bulbAt(x - 1.2, 1.4, z, 0xffe0a0);
        pools.push(decal(x - 1.4, z, 0.215, 5, 5, 0, 0xffd8a0, 0.45));
        W.addOBB(x, z, 1.5, 1.5);
      }
      // plastic chairs
      if (R() < 0.5) for (let k = 0; k < 3; k++) {
        const cx = 16.6 + R() * 1.2, cz = z + (R() - 0.5) * 2.5, col = pick([0xc02020, 0x2050c0, 0xe0e0e0]);
        parts.push(paint(box(0.45, 0.06, 0.45, cx, 0.62, cz), col)); parts.push(paint(box(0.45, 0.5, 0.06, cx + 0.2, 0.9, cz).rotateY(0), col));
        for (const a of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) parts.push(paint(box(0.04, 0.44, 0.04, cx + a[0] * 0.19, 0.4, cz + a[1] * 0.19), col));
      }
    }
    add(new THREE.Mesh(merge(parts), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 })), { shadow: true, receive: true });
    const riverside = C.SAND_STALLS.map(st => ({ ...st, y: C.floodHeight(st.x, st.z), yaw: 0 }));
    installThelas(scene, W, [...thelas, ...riverside]);
    compactChowpati(scene, W, { bays: C.MARKET_BAYS, inGhat, taken: [...W.stallSpots] });   // digha2: the chowpati rows in the market bays
    W.marketSeats = riverside.map(st => {
      W.addOBB(st.x, st.z, .75, 1.12);
      W.addOBB(st.x + .82, st.z + .66, .19, .19);
      const x = st.x + 1.35, z = st.z + .25;
      return { x, z, y: st.y + .443, wall: W.addOBB(x, z, .20, .20) };
    });
    if (fabric.length) add(new THREE.Mesh(merge(fabric), new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.93 })), { shadow: true, receive: true });
    labels.forEach((l, i) => {
      if (!signGeo[i].length) return;
      const bg = pick(['#c0201a', '#13377a', '#0d6b34', '#5a1a7a', '#b8560c', '#111111']);
      const hi = { 'LITTI CHOKHA': 'लिट्टी चोखा', CHAI: 'चाय', MOMOS: 'मोमो', GOLGAPPA: 'गोलगप्पा', BHUTTA: 'भुट्टा', CHAAT: 'चाट', 'KULHAD CHAI': 'कुल्हड़ चाय', 'SATTU SHARBAT': 'सत्तू शरबत', PAAN: 'पान', MAGGI: 'मैगी', 'ICE GOLA': 'बर्फ गोला', 'JHAL MURI': 'झालमुड़ी', CHOWMEIN: 'चाउमीन' }[l];
      const t = TX.signTexture([hi, l], { w: 512, h: 132, bg, fg: '#ffe66a', border: null, font: (k) => k === 0 ? 'bold 58px "Kohinoor Devanagari", "Noto Sans Devanagari", Arial, sans-serif' : 'bold 40px "Arial Black", Arial, sans-serif' });
      const m = new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
      onNight((n) => m.color.setScalar(0.8 + n * 0.45));
      add(new THREE.Mesh(merge(signGeo[i]), m));
    });
  }

  // ---------- parked two-wheelers along the promenade edge ----------
  {
    const spots = [];
    for (const [lo, hi] of C.MARKET_BAYS) for (let z = lo - 7; z < hi + 7; z += 2.65) if (R() < 0.35 && !inGhat(z, 3)) spots.push(z);
    const byVar = {};
    for (const z of spots) (byVar[pick(VARIANTS.bike)] ||= []).push(z);
    const o = new THREE.Object3D();
    for (const vn in byVar) {
      const list = byVar[vn], meshes = [];
      for (const part of A.veh[vn].parts) {
        if (part.rider) continue;
        const tint = /body/i.test(part.mat.name) && !part.wheel;
        // an untextured paint material is tinted per instance: start from white, not the authored red
        const mat = tint && part.mat.userData.paint && !part.mat.map ? part.mat.clone().setValues({ color: 0xffffff }) : part.mat;
        const im = new THREE.InstancedMesh(part.geo, part.wheel && part.geo.attributes.wc ? tyreMat(mat) : mat, list.length);
        list.forEach((z, i) => {
          const r = rng(Math.round(z * 100))();
          if (tint) im.setColorAt(i, new THREE.Color([0x3a3a3c, 0x2a2a2e, 0xb02020, 0x2a50b0, 0x7a1a2a, 0x9a9ea2, 0xffffff, 0xffffff][(r * 8) | 0]));
          o.position.set(14.2 + r * 0.3, 0.18, z); o.rotation.set(0, Math.PI / 2 + 0.5 + (r - 0.5) * 0.3, -0.08); o.updateMatrix();
          im.setMatrixAt(i, o.matrix);
        });
        add(im, { shadow: false }); meshes.push(im);
      }
      W.sceneryRow(meshes, list.map(z => new THREE.Vector3(14.4, 1, z)), 320);
    }
    for (const z of spots) W.addOBB(14.3, z, 0.42, 1.05, Math.PI / 2 + 0.5);
  }

  // Marked shoulder parking beside the LCT and Kurji vendor stretches.
  {
    const rand = rng(4401), marks = [];
    const names = [['Alto', 'hatch'], ['Baleno', 'hatch'], ['Swift', 'sedan'], ['Scorpio', 'suv'],
      ['Brezza', 'suv'], ['Innova', 'suv'], ['Auto', 'auto'], ['Creta', 'sedan']];
    for (const [lo, hi] of C.PARKING_BAYS) {
      for (let z = lo + 2.7; z < hi - 3; z += 6.1) {
        marks.push(groundQuad(9.62, z - 3.0, 10.35, z - 2.94, 0.035));
        if (rand() > .43) continue;   // gaps between parked vehicles leave the shoulder usable
        const [variant, type] = names[Math.floor(rand() * names.length)], vd = A.veh[variant];
        const v = { variant, type, parked: true, x: 11.20 + rand() * 0.19, y: 0, z: z + (rand() - 0.5) * 0.7, yaw: (rand() - 0.5) * 0.06, speed: 0, dims: { W: vd.W, H: vd.H, L: vd.L } };
        W.parked.push(v);
        v.obb = W.addOBB(v.x, v.z, vd.W / 2, vd.L / 2, v.yaw);
      }
    }
    add(new THREE.Mesh(merge(marks), lineMat));
  }

  // ---------- city: the mohalla behind the embankment (src/world/city-houses.js) ----------
  buildDefaultCity(scene, W, quality, { onNight });

  cityGreenBelt(scene, add);

  addGandhiMaidan(scene, W);
  addGolghar(scene,W);
  riverfrontFurniture(scene, W);

  // ---------- Kurji / LCT riverfront seating and planting ----------
  {
    const detail = [], bed = [];
    for (let i = 0; i < 9; i++) {
      const z = -1095 + i * 11.2, x = 20.45 + (i % 2 ? 0.35 : -0.55);
      if (W.stallSpots.some((s) => Math.abs(s - z) < 3.1)) continue;
      detail.push(paint(box(0.48, 0.12, 1.85, x, 0.64, z), 0x80684e));
      detail.push(paint(box(0.09, 0.38, 1.85, x + 0.24, 0.91, z), 0x80684e));
      for (const dz of [-0.68, 0.68]) detail.push(paint(box(0.51, 0.41, 0.14, x, 0.385, z + dz), 0x5a5852));
      W.addOBB(x, z, 0.29, 0.96);
      const yaw = i % 2 ? 0.41 : -0.41, bx = 20.1;
      bed.push(paint(box(1.32, 0.24, 4.10, bx, 0.30, z + 4.2, yaw), 0xa59a82));
      bed.push(paint(box(1.15, 0.03, 3.94, bx, 0.435, z + 4.2, yaw), 0x596a44));
      for (let k = 0; k < 5; k++) {
        const d = (k - 2) * 0.62;
        bed.push(paint(new THREE.IcosahedronGeometry(0.29 + (k % 2) * 0.07, 1)
          .scale(0.95, 0.64, 1.25).translate(bx + Math.sin(yaw) * d, 0.56, z + 4.2 + Math.cos(yaw) * d), k % 2 ? 0x586747 : 0x687a42));
      }
      W.addOBB(bx, z + 4.2, 0.66, 2.05, yaw);
    }
    if (detail.length) add(new THREE.Mesh(merge([...detail, ...bed]), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })), { shadow: true });
  }

  // ---------- trees ----------
  {
    const spots = [];
    for (let z = -RE + 4; z < RE; z += 9 + R() * 4) spots.push([-14.4, z, 1, true]);
    for (let z = -ZEND - 200; z < ZEND + 200; z += 3 + R() * 3.5) if (R() < 0.92) spots.push([C.SLOPE_C - 9.5 - R() * 4.5, z, 1.55 + R() * 0.45, false, -C.EMB]);
    for (let z = -ZEND - 200; z < ZEND + 200; z += 6 + R() * 8) if (R() < 0.7) spots.push([FRONT_X + 2.5 + R() * 2, z, 1.0 + R() * 0.4, false, -C.EMB]);
    for (let z = -ZEND - 200; z < C.VIADUCT_START - 8; z += 7 + R() * 10) if (R() < 0.6) { const x = C.SLOPE_C + 2 + R() * 11; spots.push([x, z, 0.55 + R() * 0.3, false, slopeY(x)]); }
    for (let z = -ZEND - 200; z < ZEND + 200; z += 9 + R() * 14) if (R() < 0.5) spots.push([C.SLOPE_R + 6 + R() * 40, z, 1.1, false, -C.EMB]);
    for (let i = 0; i < 900; i++) spots.push([C.SLOPE_C - 10 - R() * 520, (R() - 0.5) * (2 * ZEND + 800), 1.2, false, -C.EMB]);
    for (let z = -ME + 10; z < ME; z += 24 + R() * 10) spots.push([(R() - 0.5) * 0.4, z, 0.55, false, 0.26]);
    // keep trees out from under the flyovers, the JP Setu approach and its railway viaduct
    for (let i = spots.length - 1; i >= 0; i--) {
      const [x, z] = spots[i];
      if ((x < FRONT_X + 2 && cityBlocked(x, z)) || (x < -30 && Math.abs(z + ZEND) < 15) || (x > 30 && z < -ZEND + 12 && z > -ZEND - 1700) || (Math.abs(x) > 2 && Math.abs(z - C.SETU_Z) < 15) || (x > 30 && underBridge(x, z))) spots.splice(i, 1);
    }
    // far: camera-facing impostor cards (rendered from the real tree); near: the real tree mesh
    const T = A.tree, n = spots.length;
    const card = new THREE.PlaneGeometry(T.half * 2, T.half * 2); card.translate(0, T.cy, 0);
    const im = new THREE.MeshStandardMaterial({ map: T.imp, alphaTest: .32, alphaToCoverage: true, side: THREE.FrontSide, roughness: 1, color: 0xc8c8c0 });
    im.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <begin_vertex>', `
        vec3 transformed = vec3(position);
        #ifdef USE_INSTANCING
          vec3 ip = instanceMatrix[3].xyz; vec2 d = normalize(cameraPosition.xz - ip.xz + vec2(.00001));
          float ang = atan(d.x, d.y);
          float c = cos(ang), s = sin(ang);
          float sc = length(instanceMatrix[0].xyz);
          transformed = vec3(position.x * c, position.y, -position.x * s);
        #endif`).replace('#include <project_vertex>', `
          vec4 mvPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            mvPosition = vec4(ip + transformed * sc, 1.0);
          #endif
          mvPosition = viewMatrix * modelMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(0.0, 0.3, 1.0);');
    };
    im.customProgramCacheKey = () => 'treeImp';
    const imp = new THREE.InstancedMesh(card, im, n);
    imp.frustumCulled = false;
    const o = new THREE.Object3D();
    const M = spots.map(([x, z, s, coll, y0 = 0]) => {
      const k = s * (0.8 + R() * 0.45);
      o.position.set(x, y0, z); o.rotation.set(0, R() * 6.28, 0); o.scale.setScalar(k); o.updateMatrix();
      if (coll) W.addOBB(x, z, 0.35, 0.35);
      return o.matrix.clone();
    });
    M.forEach((m, i) => imp.setMatrixAt(i, m));
    add(imp, { receive: false });
    const K = quality.ultra ? 16 : quality.high ? 9 : quality.low ? 2 : 6;
    const time = {value:0}; onTick(t=>{time.value=t;});
    const leafColor = new THREE.Color(), treeRandom=rng(3723);
    const greens = spots.map(()=>leafColor.setHSL(.215+treeRandom()*.033,.09+treeRandom()*.12,.81+treeRandom()*.108).clone());
    greens.forEach((color,i)=>imp.setColorAt(i,color));
    const near = T.parts.map(p=>{
      const mat=p.mat.clone();
      if (p.key!=='trunk') foliageWind(mat,time,wet);
      const m=new THREE.InstancedMesh(p.geo,mat,K);
      if(p.key!=='trunk') {
        m.customDepthMaterial=new THREE.MeshDepthMaterial({depthPacking:THREE.RGBADepthPacking,
          alphaMap:mat.alphaMap,alphaTest:mat.alphaTest,side:mat.side});
        foliageWind(m.customDepthMaterial,time,wet);
      }
      m.castShadow=true;m.receiveShadow=p.key!=='leaves';m.frustumCulled=false;m.count=0;scene.add(m);
      m.userData.leaves=p.key==='leaves';
      // tint buffer from the start (see the near trees in realmap/trees.js: one created mid-run can stay unbound and read black)
      if(m.userData.leaves) m.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(K*3).fill(1),3);
      return m;
    });
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    let last = null, lastFx = 1e9, lastFz = 1e9;
    W.treeFocus = (fx, fz) => {
      if (Math.hypot(fx - lastFx, fz - lastFz) < 6) return;
      lastFx = fx; lastFz = fz;
      if (last) for (const i of last) imp.setMatrixAt(i, M[i]);
      const cand = [];
      for (let i = 0; i < n; i++) { const e = M[i].elements, dz = e[14] - fz; if (Math.abs(dz) > 68) continue; cand.push([Math.hypot(e[12] - fx, dz) - (last?.includes(i) ? 5 : 0), i]); }
      cand.sort((a, b) => a[0] - b[0]);
      last = cand.slice(0, K).filter((c) => c[0] < 68).map((c) => c[1]);
      last.forEach((i,j)=>{
        for (const m of near) {
          m.setMatrixAt(j,M[i]);
          if(m.userData.leaves) m.setColorAt(j,greens[i]);
        }
        imp.setMatrixAt(i,zero);
      });
      for (const m of near) { m.count = last.length; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
      imp.instanceMatrix.needsUpdate = true;
    };
  }

  addRouteSigns(W,{add,onNight});
  detailRotaries(W,{add,lineMat,metal,asphMat});

  // ---------- roadside regulatory signs ----------
  {
    // speed limit roundels
    const st = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'); g.fillStyle = '#fff'; g.beginPath(); g.arc(64, 64, 60, 0, 7); g.fill(); g.lineWidth = 14; g.strokeStyle = '#d21a1a'; g.beginPath(); g.arc(64, 64, 54, 0, 7); g.stroke(); g.fillStyle = '#111'; g.font = 'bold 56px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('60', 64, 68); return TX.tex(c, { repeat: false }); })();
    const sm = new THREE.MeshBasicMaterial({ map: st, transparent: true, alphaTest: 0.5 });
    const sg = [], sp = [];
    for (let z = -ZEND + 120; z < ZEND - 100; z += 520) {
      for (const dir of [1, -1]) {
        const x = dir > 0 ? 13.4 : -13.4, zz = z + (dir > 0 ? 0 : 260);
        const g = new THREE.CircleGeometry(0.45, 24); if (dir > 0) g.rotateY(Math.PI); g.translate(x, 2.4, zz); sg.push(g);
        sp.push(paint(cyl(0.04, 0.04, 2.4, 5, x, 1.2, zz + dir * 0.03), 0xffffff));
        W.addOBB(x, zz, 0.1, 0.1);
      }
    }
    add(new THREE.Mesh(merge(sg), sm)); add(new THREE.Mesh(merge(sp), metal));
  }

  // ---------- roundabout high-mast towers ----------
  for (const cz of [-ZEND, ZEND]) {
    const parts = [paint(cyl(0.25, 0.6, 30, 10, 0, 15, cz), 0xffffff), paint(new THREE.TorusGeometry(1.6, 0.12, 6, 20).rotateX(Math.PI / 2).translate(0, 29.6, cz), 0xffffff)];
    add(new THREE.Mesh(merge(parts), metal), { shadow: true });
    const heads = [];
    for (let k = 0; k < 8; k++) { const a = k / 8 * Math.PI * 2; heads.push(box(0.7, 0.5, 0.35, Math.cos(a) * 1.7, 29.4, cz + Math.sin(a) * 1.7, -a)); haloAt(Math.cos(a) * 2, 29.2, cz + Math.sin(a) * 2, 0xfff4e0, 1.4); }
    add(new THREE.Mesh(merge(heads), lampHeadMat));
    pools.push(decal(0, cz, 0.06, 95, 95, 0, 0xfff0d8, 0.5));
    // Low planted beds follow the perimeter, leaving the central lawn open.
    const beds = [];
    const greens = [0x405740, 0x526747, 0x61784e, 0x766a48, 0x8d754c, 0x765a57];
    for (let j = 0; j < 4; j++) {
      for (let i = 0; i < 15; i++) {
        const a = j * Math.PI / 2 + (i - 7) * 0.048, r = 17.6 + (i % 3) * 0.24;
        beds.push(paint(new THREE.IcosahedronGeometry(0.38 + R() * 0.15, 0).scale(1.18, 0.45, 1.7)
          .rotateY(-a).translate(Math.cos(a) * r, 0.43, cz + Math.sin(a) * r), pick(greens)));
      }
    }
    add(new THREE.Mesh(merge(beds), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.97 })));
    // barricades at the end of the stub road
    const s = Math.sign(cz), zb = cz + s * (C.RING_OUT + C.stubLength(cz) - 4);
    const bar = [];
    for (let x = -10; x <= 10; x += 2.5) { bar.push(paint(box(2.2, 0.9, 0.5, x, 0.6, zb), (Math.round(x / 2.5) % 2) ? 0xf0f0f0 : 0xd02020)); }
    add(new THREE.Mesh(merge(bar), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 })));
  }

  // ---------- JP Setu + Atal Path at Digha, Mahatma Gandhi Setu at Gai Ghat ----------
  addBridgeHardware(scene, W);
  buildBridges(scene, W, { add, onNight, onTick, haloAt, pools, streaks, asphMat, lineMat, metal, lampHeadMat });

  // ---------- boats on the Ganga ----------
  {
    const boat = countryBoat();
    const moving = 14, nb = moving + C.GHATS.length * 3, bm = new THREE.InstancedMesh(boat, naavMaterial(), nb);   // [rx-water] PBR plank naav
    const boats = [];
    for (let i = 0; i < moving; i++) boats.push({ x: C.WATER_X + 62 + R() * 360, z: (R() - 0.5) * 2700, v: (i % 3 === 0 ? -1 : 1) * (1.3 + R() * 2.2), ph: R() * 6 });
    const wakeTexture = TX.wakeTexture();
    const wake = new THREE.InstancedMesh(new THREE.PlaneGeometry(9,24).rotateX(-Math.PI/2),
      new THREE.MeshBasicMaterial({ map:wakeTexture, color:0xafa794, opacity:.38, transparent:true, depthWrite:false }), moving);
    wake.name = 'Country boat wakes'; wake.frustumCulled = false; add(wake);
    // a few boats pulled up on the shore by each ghat
    for (const gh of C.GHATS) for (let k = 0; k < 3; k++) boats.push({ x: C.shoreAt(gh.z - 10 + k * 7) - 1 + k * 0.5, z: gh.z - 10 + k * 7, v: 0, ph: k, beached: true });
    tetherNaav(scene, boats);
    const o = new THREE.Object3D();
    bm.frustumCulled = false; add(bm);
    const lp = new Float32Array(nb * 3), lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(lp, 3));
    const lm = new THREE.PointsMaterial({ size: 2.2, map: dot, color: 0xffb050, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    onNight((v) => { lm.opacity = v; });
    const lpts = new THREE.Points(lg, lm); lpts.frustumCulled = false; add(lpts);
    onTick((t, dt) => {
      boats.forEach((b, i) => {
        b.z += b.v * dt; if (b.z > 1500) b.z = -1500; if (b.z < -1500) b.z = 1500;
        const WY = liveWaterY(C.WATER_Y);   // [wet] today's river level
        o.position.set(b.x, (b.beached ? Math.max(C.WATER_Y, WY) : WY) - NAAV_DRAFT + (b.beached ? 0.1 : Math.sin(t * 1.3 + b.ph) * 0.05), b.z);   // [rx-water] at its draft
        o.rotation.set(Math.sin(t * 0.9 + b.ph) * 0.03, b.v > 0 ? 0 : Math.PI, Math.sin(t * 1.1 + b.ph) * 0.04);
        o.updateMatrix(); bm.setMatrixAt(i, o.matrix);
        if (i < moving) {
          o.position.set(b.x,WY+.018,b.z-Math.sign(b.v)*13);
          o.rotation.set(0,b.v>0?0:Math.PI,0); o.updateMatrix(); wake.setMatrixAt(i,o.matrix);
        }
        lp.set([b.x, WY + 1.9, b.z + (b.v > 0 ? -1 : 1)], i * 3);
      });
      bm.instanceMatrix.needsUpdate = true; wake.instanceMatrix.needsUpdate = true; lg.attributes.position.needsUpdate = true;
    });
  }

  // ---------- flush batched decals / halos / bulbs ----------
  const lightDecals = (geos, material) => {
    const m = new THREE.Mesh(merge(geos.map((g) => { g.deleteAttribute('normal'); return g; })), material);
    m.renderOrder = 2; add(m);
    onNight((n) => { m.visible = n > 0.025; });
  };
  lightDecals(pools, poolMat);
  lightDecals(streaks, streakMat);
  const mkPts = (d, size, opa) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(d.pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(d.col, 3));
    const m = new THREE.PointsMaterial({ size, map: dot, vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    const p = new THREE.Points(g, m);
    const setOpacity = opa(m);
    onNight((n) => { setOpacity(n); p.visible = m.opacity > 0.025; });
    p.renderOrder = 3; add(p); return p;
  };
  mkPts(halos, 3.2, (m) => (n) => { m.opacity = n * n * .72; });
  mkPts(bulbs, 0.55, (m) => (n) => { m.opacity = 0.25 + n * 0.75; m.size = 0.4 + n * 0.25; });

  // ---------- queries ----------
  // decks above the ground (JP Setu approach + truss, Atal Path flyover). Things that pass their current y ride on a deck when it is near.
  // [bridges] JP Setu, Atal Path, Gandhi Setu + Gai Ghat link decks come from bridges.js strips (y picks the level you are on)
  W.deckAt = (x, z, y) => {
    const b = bridgeDeck(x, z, y);
    if (b !== null) return b;
    if (x < C.PMCH_RAMP.from && x >= C.PMCH_RAMP.end - 1 && Math.abs(z-C.pmchZ(x)) < C.PMCH_RAMP.halfWidth+.25) return C.pmchY(x);
    return null;
  };
  W.heightAt = (x, z, y) => {
    if (y !== undefined) { const d = W.deckAt(x, z, y); if (d !== null && y > d - 2.5) return d; }
    return W.groundAt(x, z);
  };
  W.groundAt = (x, z) => {
    { const dz = Math.abs(z) - ZEND; if (Math.hypot(x, dz) < 37) return Math.hypot(x, dz) < C.RING_IN ? 0.28 : 0; }
    if (x >= 22 && x < 22 + C.GHAT_N * C.GHAT_RUN) for (const gh of C.GHATS) if (Math.abs(z - gh.z) < gh.len / 2) { const i = Math.floor((x - 22) / C.GHAT_RUN); return 0.18 - i * C.GHAT_STEP; }
    if (x > 22.2) {
      if (x < C.SLOPE_R && z < C.VIADUCT_START) return 0.18 - (x - 22.2) / (C.SLOPE_R - 22.2) * (C.EMB + 0.18);
      const g = floodGrids.find(c => x >= c.x0 && x <= c.x1 && z >= c.z0 && z <= c.z1);
      if (!g) return C.floodHeight(x,z);
      const gx=(x-g.x0)*g.nx/(g.x1-g.x0), gz=(z-g.z0)*g.nz/(g.z1-g.z0);
      const i=Math.min(g.nx-1,Math.floor(gx)), j=Math.min(g.nz-1,Math.floor(gz));
      const tx=gx-i,tz=gz-j,k=j*(g.nx+1)+i;
      const a=g.p.getY(k), b=g.p.getY(k+1), c=g.p.getY(k+g.nx+1), d=g.p.getY(k+g.nx+2);
      return tx+tz<=1 ? a+(b-a)*tx+(c-a)*tz : d+(c-d)*(1-tx)+(b-d)*(1-tz);
    }
    if (x < -16.3) return z < C.VIADUCT_START && x > C.SLOPE_C ? 0.18 - (-16.3 - x) / (-16.3 - C.SLOPE_C) * (C.EMB + 0.18) : -C.EMB;
    if (Math.abs(z) < RE && ((x > 12.75 && x < 22.2) || (x < -12.75 && x > -16.2))) return 0.18;
    if (Math.abs(x) < 1.5 && Math.abs(z) < ME) return 0.26;
    const dz = Math.abs(z) - ZEND;
    if (Math.abs(dz) < C.RING_IN && Math.hypot(x, dz) < C.RING_IN) return 0.28;
    return 0;
  };
  addKans(scene, W);
  // [bridges] colliders standing under a deck get a top so bodies up on the deck pass over them (also for ones added later)
  { const tag = (o) => { const t = obbTop(o, W.groundAt); if (t !== undefined) o.top = t; return o; };
    W.obbs.forEach(tag); const addOBB = W.addOBB; W.addOBB = (...a) => tag(addOBB(...a)); }
  W.near = (z) => W.grid.get(Math.floor(z / 20)) || [];
  W.setNight = (n) => W.nightSet.forEach((f) => f(n));
  W.update = (t, dt) => W.tick.forEach((f) => f(t, dt));
  return W;
}
