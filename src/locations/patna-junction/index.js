// Patna Junction (PNBE): the real railway station and the streets around it, as a playable place.
// Location module: { id, name, subtitle, osm, spawn, loadData, build(scene, ctx) -> world }.
// The world answers the same questions main.js / player.js ask of src/realmap/index.js buildRealWorld:
//   heightAt, groundAt, walkAt, deckAt, bounds, offRoad, overheadAt, trafficSurfaceAt, addOBB, near, grid,
//   obbs, circles, parked, lampPos, stallSpots, zoneAt, poseAt, spawn, resetPose, drawMinimap, update,
//   updateScenery, treeFocus, setNight, setWetness, lanePaths, cws (empty: there is no Ganga Path here).
// Map: assets/locations/patna-junction/map.json (tools/osm/build-location.mjs). Frame: geo.js.
// Built from the shared real-map blocks (src/realmap/: batch, city, houses, lanes); the station building and
// Mahavir Mandir come from landmarks.js, tracks / platforms / trains from rail.js when those are present.
import * as THREE from 'three';
import { A, pbrTop } from '../../core/assets.js';
import { WET_MASK } from '../../render/screen-effects.js';
import * as TX from '../../core/tex.js';
import { rng } from '../../core/geo.js';
import { waveMaterial } from '../../env/city-life.js';
import { GROUND, ring } from '../../realmap/data.js';
import { Tiles, Streamer, lampSurface } from '../../realmap/batch.js';
import { decodeStreets, decodeBuildings, buildStreets, buildStreetSurface, buildBuildings, buildTanks, placeSigns, buildSignMeshes, SpatialGrid } from '../../realmap/city.js';
import { realHouses, specFor, centroid, pointIn } from '../../realmap/houses.js';
import { facadePatch } from '../../render/house-pbr.js';
import { soilMaterial, groundSet } from '../../render/ground-pbr.js';
import { STREET_WIDTHS, clearOfRoads, clearLanes, roadFrame } from '../../realmap/network.js';
import { OpenLane } from '../../realmap/lanes.js';
import { asphaltLook, concreteLook, streetLook } from '../../realmap/road-look.js';
import { buildFlyovers } from './flyovers.js';
import { segDist, stationContacts, stationEntrance } from './contacts.js';
import { toLocal, LAT0, LON0 } from './geo.js';
import { buildForecourt, forecourtPoly, forecourtAt, FC_FRONT, stationParkingPose } from './forecourt.js';

export const id = 'patna-junction';
export const name = 'Patna Junction';
export const subtitle = 'Railway Station';
export const credit = 'Map data © OpenStreetMap contributors (ODbL); Microsoft Global ML Building Footprints (ODbL)';
const BASE = new URL('../../../assets/locations/patna-junction/', import.meta.url).href;

// The station's main building (OSM way 129093876) runs along the tracks; its front faces the forecourt
// and Station Road to the north-west. Mahavir Sthan (way 388210933) stands at the forecourt's west end.
const AXIS = (() => { const dx = 72 - -28, dz = 103 - -112, L = Math.hypot(dx, dz); return [dx / L, dz / L]; })();   // along the frontage, towards the east end
const FRONT = [AXIS[1], -AXIS[0]];   // outward normal of the frontage (north-west, to the forecourt)
export const PLACES = {
  // front of the building's long block: local +z of a model faces FRONT
  // exact OSM placement of the landmark models (landmarks.json): footprint OBB centre, model +z = front
  station: { x: 47.01, z: -14.29, y: 0, yaw: 1.94779, length: 237, depth: 22 },
  'mahavir-mandir': { x: 114.82, z: -39.15, y: 0, yaw: 0.02443, length: 53, depth: 19 },
  golambar: { x: 170, z: 2, y: 0, yaw: 0 },
  // On the pedestrian side of the drop-off lane, facing the entrance.
  forecourt: { x: forecourtAt(20, 8.4)[0], z: forecourtAt(20, 8.4)[1], y: 0.03, yaw: Math.atan2(-FC_FRONT[0], -FC_FRONT[1]) },
};
export const spawn = (params) => PLACES.forecourt;

let dataP = null;
export function loadData() {
  const packed = fetch(BASE + 'streetmesh.bin.gz').then((r) => (r.ok ? new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer() : null)).catch(() => null);
  return (dataP ||= Promise.all([fetch(BASE + 'map.json').then((r) => { if (!r.ok) throw new Error('missing ' + BASE + 'map.json'); return r.json(); }), packed])
    .then(([map, streetMesh]) => Object.assign(map, { streetMesh })));
}

const optional = async (path) => { try { return await import(path); } catch (e) { if (!/Failed to fetch|Cannot find|404|Importing a module/i.test(String(e?.message))) console.warn('[patna-junction]', path, e); return null; } };

export async function build(scene, ctx = {}) {
  const quality = ctx.quality || {}, progress = ctx.progress || (() => {});
  const t0 = performance.now();
  const stage = async (label, k) => { progress(label, k); await new Promise((r) => setTimeout(r, 0)); };
  const M = ctx.data || await loadData();
  const R = rng(20251209);
  const W = { real: true, location: id, placeName: 'Station Road · Patna', shadowHalf: quality.low ? 48 : 80, obbs: [], grid: new Map(), circles: [], parked: [], nightSet: [], tick: [], lampPos: [], stallSpots: [], vendorSteam: [], cws: [], ghatZones: [] };
  const stats = W.stats = {};
  const onNight = (f) => W.nightSet.push(f);
  const wet = { value: 0 };
  W.setWetness = (a) => { wet.value = W.wetness = a; };
  const stream = new Streamer();
  // the shared city builders work at the Ganga Path map's street level (GROUND = -10): they go in a group
  // lifted by 10 m, so this place's ground is y = 0
  const city = new THREE.Group(); city.name = 'patna-junction city'; city.position.y = -GROUND; city.updateMatrix();
  scene.add(city);
  const [fx0, fz0, fx1, fz1] = M.meta.frame;

  await stage('Reading the map', 0);
  // ---------- streets ----------
  const all = decodeStreets(M.streets).map((s, k) => ({ ...s, y: M.streetY[k] ? M.streetY[k].map((v) => v / 100) : null, oneway: M.oneway[k] }));
  const grade = all.filter((s) => !s.y), raised = all.filter((s) => s.y);
  W.streets = all;

  // ---------- materials ----------
  const groundMat = soilMaterial({ grass: 0.15, damp: 0.5, crack: 0.4, paths: 1, color: 0xa49c90, key: 'pjGround' });   // trodden urban dust, greyer than the river bank soil
  const streetMat = streetLook({ low: !!quality.low });
  const deckMat = asphaltLook({ mode: 'deck', wet, low: !!quality.low });
  const concMat = concreteLook();
  const facade = TX.facadeTextures();
  const bldMat = new THREE.MeshStandardMaterial({ map: facade.map, vertexColors: true, roughness: 0.92, emissive: 0xffffff, emissiveMap: facade.emissive, emissiveIntensity: 0 });
  facadePatch(bldMat, 'far', { ground: GROUND, storey: 3.2, plinth: 0, roof: A.tex.concrete.map, low: !!quality.low });
  onNight((n) => { bldMat.emissiveIntensity = n * 1.5; }); waveMaterial(bldMat, { windows: true });

  // ---------- ground ----------
  {
    const g = new THREE.PlaneGeometry(fz1 - fz0 + 800, fx1 - fx0 + 800, 1, 1); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, groundMat); m.position.set((fx0 + fx1) / 2, 0, (fz0 + fz1) / 2); m.rotation.y = Math.PI / 2;
    m.receiveShadow = true; m.name = 'pj ground'; scene.add(m);
  }

  await stage('Laying the streets', 1);
  // ---------- streets at grade (shared ribbons) ----------
  const T = new Tiles(400);
  // one unioned surface (tools/osm/streetmesh.mjs --loc): carriageways, edge bands, paint, kerbed footpaths
  let streetLift = () => null;
  if (M.streetMesh) ({ liftAt: streetLift } = buildStreetSurface(M.streetMesh, T, () => GROUND));
  else buildStreets(grade, T, () => GROUND);
  // ---------- flyovers and their ramps: deck, parapets, piers / ramp walls ----------
  const { decks, deckSegs, deckAt, muralMaterials, lampMeshes: flyoverLampMeshes, lampPos: flyoverLamps } = buildFlyovers(raised, T, onNight);
  stats.decks = deckSegs.length;
  for (const m of flyoverLampMeshes || []) city.add(m);
  if (flyoverLamps?.length) W.lampPos.push(...flyoverLamps);

  await stage('Raising the city', 2);
  // ---------- buildings ----------
  // footprints that are the station or Mahavir Sthan: the landmark models stand there instead
  const landmarks = await optional('./landmarks.js');
  // the main building's mapped outline starts at (56, -84); Mahavir Sthan is named
  const isLandmark = (r) => /Mahavir Sthan/.test(r[4] || '') || (r[2] < 2 && Math.abs(r[3][0] - 560) < 15 && Math.abs(r[3][1] + 840) < 15);
  const railLines = M.rail.lines.map(([f, k]) => ({ pts: ring(f), k }));
  const platforms = M.rail.platforms.map(([f, ref, closed]) => ({ pts: ring(f), ref, closed }));
  const railGrid = new SpatialGrid(40);
  for (const l of railLines) for (let i = 0; i + 1 < l.pts.length; i++) { const [ax, az] = l.pts[i], [bx, bz] = l.pts[i + 1]; railGrid.addBox(Math.min(ax, bx) - 4, Math.min(az, bz) - 4, Math.max(ax, bx) + 4, Math.max(az, bz) + 4, [ax, az, bx, bz]); }
  const railDist = (x, z, r = 12) => { let d = 1e9; for (const [ax, az, bx, bz] of railGrid.around(x, z, r)) d = Math.min(d, segDist(x, z, ax, az, bx, bz)[0]); return d; };
  const onPlatform = (x, z) => platforms.some((p) => p.closed && pointIn(p.pts, x, z));
  let raw = decodeBuildings(M.buildings).map((b, k) => Object.assign(b, { tag: M.buildings[k][5], rec: M.buildings[k] }));
  const keepLandmark = !landmarks;
  raw = raw.filter((b) => {
    if (!keepLandmark && isLandmark(b.rec)) return false;
    // Microsoft detections over the yard are platform shelters and parked rakes
    const [cx, cz] = centroid(b.pts);
    if (b.tagged >= 2 || b.rec[2] >= 2) { if (railDist(cx, cz) < 9 || onPlatform(cx, cz)) return false; }
    return true;
  });
  { // as the Ganga Path map: shift / trim footprints off the street lanes first, drop what still stands on one
    const r = clearLanes(raw, grade); stats.lanesMoved = r.moved; stats.lanesTrimmed = r.trimmed; stats.lanesDropped = r.dropped;
    const onRoad = clearOfRoads(raw, [], grade.filter((s) => s.cls <= 3)); raw = raw.filter((b) => !onRoad.has(b)); stats.buildingsOnRoads = onRoad.size;
  }
  // nothing on the forecourt (the auto/taxi stands and the plaza are kept open)
  { const fz = forecourtPoly(); raw = raw.filter((b) => b.rec[2] < 2 || !pointIn(fz, ...centroid(b.pts))); }
  for (const b of raw) specFor(b);
  const cityT = new Tiles(400);
  const baking = new URLSearchParams(location.search).has('bakeCity');
  const tanks = buildBuildings(raw, cityT, R, () => GROUND, 0.22, baking);
  const streetGrid = new SpatialGrid(50);
  for (const s of all) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; streetGrid.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, s.cls, s]); }
  const sSet = new Set();
  const streetCls = (x, z, r) => {
    let best = -1, bd = 1e9; sSet.clear();
    for (const [ax, az, bx, bz, cls, s] of streetGrid.around(x, z, r, sSet)) {
      if (s.y) continue;
      const d = segDist(x, z, ax, az, bx, bz)[0] - STREET_WIDTHS[cls] / 2;
      if (d < r && d < bd) { bd = d; best = cls; }
    }
    return best;
  };
  const houses = realHouses(city, { buildings: raw, groundAt: () => GROUND, streets: grade, streetCls, onNight, quality });
  // POIs inside the station building or on the forecourt (banks, food plaza, ATMs in the concourse) would get a
  // stand-in shop box of their own: the landmark model and the forecourt stand there instead
  const inStation = (x, z) => { const st = PLACES.station, c = Math.cos(st.yaw), s2 = Math.sin(st.yaw), dx = x - st.x, dz = z - st.z; return Math.abs(dx * c - dz * s2) < 120 && Math.abs(dx * s2 + dz * c) < 36; };
  const fcPoly = forecourtPoly();
  const pois = M.poi.filter((p) => !/^Platform|Patna Junction$/.test(p.n) && p.k !== 'railway' && p.k !== 'public_transport' && !inStation(p.x, p.z) && !pointIn(fcPoly, p.x, p.z));
  const { signs, extra } = placeSigns(pois, raw, streetGrid, R);
  for (const b of extra) specFor(b);
  buildBuildings(extra, cityT, R, () => GROUND, 0, baking);
  if(baking) W.bakeCity={signs,tanks};
  const allB = W.allB = [...raw, ...extra];
  for (const m of cityT.meshes({ bld: bldMat }, { shadow: { bld: true } })) { city.add(m); stream.add(m, 1600); }
  if (tanks.length) city.add(buildTanks(tanks));
  for (const m of buildSignMeshes(signs)) { city.add(m); onNight((n) => { m.material.emissiveIntensity = n * 0.55; }); }
  for (const m of T.meshes({ street: streetMat, deck: deckMat, conc: concMat, ...muralMaterials }, { shadow: { conc: true } })) { city.add(m); }
  stats.buildings = allB.length; stats.signs = signs.length;

  // ---------- colliders ----------
  const bColl = new SpatialGrid(40);
  for (const b of allB) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } bColl.addBox(x0, z0, x1, z1, b); }
  const { addCollider, pushOut } = stationContacts(bColl, (x,z) => inCorridor(x,z));
  await stage('Building the station', 3);
  // ---------- landmarks: the station building and Mahavir Mandir ----------
  W.addOBB = (x, z, hw, hl, yaw = 0) => {
    const o = { x, z, hw, hl, c: Math.cos(yaw), s: Math.sin(yaw) };
    const r = Math.abs(o.s) * hw + Math.abs(o.c) * hl + 8;
    for (let k = Math.floor((z - r) / 20); k <= Math.floor((z + r) / 20); k++) { if (!W.grid.has(k)) W.grid.set(k, []); W.grid.get(k).push(o); }
    W.obbs.push(o); return o;
  };
  W.near = (z) => W.grid.get(Math.floor(z / 20)) || [];
  const updaters = [];
  const surfaces = [];   // heightAt(x, z, y) -> number | null
  let inCorridor = () => false;
  if (landmarks?.loadLandmarks) {
    try {
      const L = await landmarks.loadLandmarks(scene, { place: (n) => PLACES[n], quality, onNight, toLocal });
      W.cycleRickshaws = L.cycleRickshaws;
      for (const c of L?.colliders || []) addCollider(c);
      if (L?.update) updaters.push(L.update);
      // the way in: from the porch steps through the booking hall onto platform 1 (the model is solid; a
      // walking corridor behind the main door climbs to platform level, walled on both sides)
      const entrance = stationEntrance(L?.placement?.station || PLACES.station, addCollider);
      inCorridor = entrance.inCorridor;
      surfaces.push(entrance.surface);
      W.stationDoor = entrance.door;
      if (L?.lampPos) W.lampPos.push(...L.lampPos);
      stats.landmarks = true;
    } catch (e) { console.warn('[patna-junction] landmarks', e); }
  }

  // ---------- rail: tracks, platforms, FOB, OHE, trains ----------
  const railMod = await optional('./rail.js');
  let rail = null;
  if (railMod?.buildRail) {
    try {
      rail = await railMod.buildRail(scene, { toLocal, groundAt: () => 0, onNight, env: ctx.env, quality, map: M, lat0: LAT0, lon0: LON0 });
      const DECK = rail.heights?.DECK ?? 8.9;
      for (const c of rail?.colliders || []) addCollider(c, c.top > DECK ? DECK - 0.5 : -1);
      if (rail?.walkSurfaces) surfaces.push(rail.walkSurfaces.heightAt || rail.walkSurfaces);
      if (rail?.lampPos) W.lampPos.push(...rail.lampPos);
      stats.rail = true;
    } catch (e) { console.warn('[patna-junction] rail', e); rail = null; }
  }
  if (!rail) {
    // stand-in until rail.js is merged: ballast beds under the mapped tracks, platform slabs 0.84 m high
    const RT = new Tiles(400), bal = new THREE.Color(0x6d665e), rails = new THREE.Color(0x3a3532), slab = new THREE.Color(0xb8b0a2), edge = new THREE.Color(0xd8c23a);
    for (const l of railLines) {
      const fr = roadFrame(l.pts);
      for (let i = 0; i + 1 < l.pts.length; i++) {
        const P = (k, o, y) => [l.pts[k][0] + fr[k][0] * o, GROUND + y, l.pts[k][1] + fr[k][1] * o];
        const B = RT.get(l.pts[i][0], l.pts[i][1], 'bal');
        B.quad(P(i, 1.6, 0.25), P(i, -1.6, 0.25), P(i + 1, -1.6, 0.25), P(i + 1, 1.6, 0.25), [0, 1, 0], null, bal);
        for (const o of [0.72, -0.72]) B.quad(P(i, o + 0.04, 0.42), P(i, o - 0.04, 0.42), P(i + 1, o - 0.04, 0.42), P(i + 1, o + 0.04, 0.42), [0, 1, 0], null, rails);
      }
    }
    const PH = 0.84;
    for (const p of platforms) {
      if (!p.closed) continue;
      const pts = p.pts, n = pts.length, B = RT.get(pts[0][0], pts[0][1], 'slab');
      // top: fan from the centroid (the mapped platforms are long and near convex)
      const [cx, cz] = centroid(pts);
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        B.quad([cx, GROUND + PH, cz], [a[0], GROUND + PH, a[1]], [b[0], GROUND + PH, b[1]], [b[0], GROUND + PH, b[1]], [0, 1, 0], null, slab);
        const nx = b[1] - a[1], nz = -(b[0] - a[0]);
        B.quad([a[0], GROUND, a[1]], [b[0], GROUND, b[1]], [b[0], GROUND + PH, b[1]], [a[0], GROUND + PH, a[1]], [-nx, 0, -nz], null, edge);
      }
      surfaces.push((x, z) => (pointIn(pts, x, z) ? PH : null));
    }
    for (const m of RT.meshes({ bal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), slab: pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), A.tex.concrete, 3, { k: 0.5 }) })) city.add(m);
  }
  if (rail?.update) updaters.push(rail.update);

  await stage('Opening the forecourt', 4);
  // ---------- forecourt, stands, shops, hoardings, lamps ----------
  const fc = buildForecourt(scene, { W, PLACES, FRONT, AXIS, quality, onNight, streets: grade, allB, R: rng(77) });
  for (const c of fc.colliders) addCollider(c);
  W.lampPos.push(...fc.lampPos);
  if (fc.update) updaters.push(fc.update);
  W.stallSpots.push(...(fc.stalls || []));

  // ---------- queries ----------
  const dq = new Set();
  // the flyover / ramp deck under (x, z) nearest the height y (or the highest one when y is undefined)
  W.deckAt = deckAt;
  const surfaceAt = (x, z, y) => {
    let best = null;
    for (const f of surfaces) {
      const h = f(x, z, y);
      if (h === null || h === undefined) continue;
      if (y !== undefined && h > y + 1.0) continue;   // a canopy or FOB deck overhead
      if (best === null || h > best) best = h;
    }
    return best;
  };
  W.groundAt = (x, z) => { const s = surfaceAt(x, z, 0.5); return s ?? 0; };
  W.heightAt = (x, z, y) => {
    const g = surfaceAt(x, z, y) ?? 0;
    if (y === undefined) return g;
    const d = W.deckAt(x, z, y);
    if (d !== null && Math.abs(y - d) < 2.5) return d;
    return g;
  };
  W.walkAt = (x, z, y) => { const h = W.heightAt(x, z, y); if (Math.abs(h) > 0.01) return h; const l = streetLift(x, z); return l === null ? h : h + l; };
  W.overheadAt = (x, z) => {
    const g = W.groundAt(x, z), d = W.deckAt(x, z);
    if (d !== null && d - g > 3.2) return d;
    for (const f of surfaces) { const h = f(x, z, 99); if (h !== null && h !== undefined && h - g > 2.5) return h; }
    return null;
  };
  W.bounds = (x, z, r, foot, prevX, y = 0) => {
    // up on a flyover: its parapets hold the car (or walker) on the deck
    if (y > 1.2) {
      let inDeck = false, near = null, nd = 1e9; dq.clear();
      for (const s of decks.around(x, z, r + 4, dq)) {
        const [d, t, cx, cz] = segDist(x, z, s.ax, s.az, s.bx, s.bz), h = s.ya + (s.yb - s.ya) * t;
        if (Math.abs(h - y) > 1.6) continue;
        if (d <= s.hw - r) { inDeck = true; break; }
        if (d - s.hw < nd) { nd = d - s.hw; near = [s, d, cx, cz]; }
      }
      if (inDeck) return null;
      if (near) { const [s, d, cx, cz] = near, k = (d - (s.hw - r)) / (d || 1); return { x: (cx - x) * k, z: (cz - z) * k }; }
    }
    // platforms are 0.84 m high: a vehicle cannot climb one (people step up)
    if (!foot && !rail) for (const p of platforms) if (p.closed && pointIn(p.pts, x, z) && y < 0.6) { const [cx, cz] = centroid(p.pts); const [d] = [Math.hypot(x - cx, z - cz)]; return { x: (x - cx) / (d || 1) * 0.5, z: (z - cz) / (d || 1) * 0.5 }; }
    if (rail?.bounds) { const b = rail.bounds(x, z, r, foot, y); if (b) return b; }
    { // a platform face (or any raised walking surface) taller than a step: back off to where it can be stood on
      const top = surfaceAt(x, z, y + 3.9);
      if (top !== null && top > y + (foot ? 0.62 : 0.3) && top < y + 4) {
        for (const d of [0.4, 0.9, 1.6]) for (let k = 0; k < 8; k++) {
          const ax = x + Math.cos(k * Math.PI / 4) * d, az = z + Math.sin(k * Math.PI / 4) * d, h = surfaceAt(ax, az, 99);
          if (h === null || h <= y + 0.62) return { x: ax - x, z: az - z };
        }
      }
    }
    return pushOut(x, z, r, y, foot);
  };
  W.collidersAt = (x, z) => [...bColl.around(x, z, 1)].filter((b) => pointIn(b.pts, x, z)).map((b) => ({ name: b.name, y0: b.y0, y1: b.y1, type: b.type, tag: b.tag, n: b.pts.length, p0: b.pts[0] }));
  W.trafficSurfaceAt = (x, z) => streetCls(x, z, 0.5) >= 0;
  W.offRoad = (x, z) => streetCls(x, z, 1) < 0 && W.deckAt(x, z) === null;

  // ---------- zones and spawning ----------
  const named = M.poi.filter((p) => p.n.length < 34 && !/^Platform/.test(p.n));
  W.zoneAt = (z, x) => {
    if (Math.hypot(x - PLACES.station.x, z - PLACES.station.z) < 140) return 'Patna Junction';
    if (Math.hypot(x - 114, z + 39) < 45) return 'Mahavir Mandir';
    if (Math.hypot(x - 170, z - 2) < 45) return 'Patna Junction Golambar';
    let lb = null, ld = 220;
    for (const p of named) { const d = Math.hypot(p.x - x, p.z - z); if (d < ld) { ld = d; lb = p; } }
    if (lb) return lb.n;
    let sb = null, sd = 60;
    for (const s of all) if (s.name) for (const [px, pz] of s.pts) { const d = Math.hypot(px - x, pz - z); if (d < sd) { sd = d; sb = s.name; } }
    return sb || 'Patna';
  };
  W.poseAt = (x, z) => {
    // the nearest point on a street at grade, heading along it
    let best = null, bd = 1e9; const q = new Set();
    for (const [ax, az, bx, bz, cls, s] of streetGrid.around(x, z, 200, q)) {
      if (s.y || cls > 2) continue;
      const [d, , cx, cz] = segDist(x, z, ax, az, bx, bz);
      if (d < bd) { bd = d; best = { x: cx, z: cz, y: 0.05, yaw: Math.atan2(bx - ax, bz - az) }; }
    }
    return best || { ...stationParkingPose };
  };
  W.playerParking = stationParkingPose;
  W.spawn = (params) => {
    const at = params?.get?.('at');
    if (at === 'mahavir-mandir') {
      const [x, z] = forecourtAt(-70, 46);
      return { x, z, y: 0.03, yaw: Math.atan2(PLACES[at].x - x, PLACES[at].z - z) };
    }
    if (at === 'golambar') return { ...PLACES.golambar };
    if (at && at !== 'station' && at !== 'forecourt') {
      const p = named.find(q => q.n.toLowerCase().includes(at.toLowerCase()));
      if (p) return W.poseAt(p.x, p.z);
    }
    const pose = { ...PLACES.forecourt };
    if (W.stationDoor) pose.yaw = Math.atan2(W.stationDoor[0] - pose.x, W.stationDoor[1] - pose.z);
    return pose;
  };
  W.resetPose = (car) => { const p = W.poseAt(car.x, car.z); car.x = p.x; car.y = p.y; car.z = p.z; car.yaw = p.yaw; };

  // ---------- traffic lanes: every through street (keep left on two-way streets) ----------
  {
    const paths = [];
    for (const s of all) {
      if (s.cls > 2) continue;
      const ys = s.y || s.pts.map(() => 0);
      const len = s.pts.reduce((a, p, i) => (i ? a + Math.hypot(p[0] - s.pts[i - 1][0], p[1] - s.pts[i - 1][1]) : 0), 0);
      if (len < 70) continue;
      const fr = roadFrame(s.pts), off = s.oneway ? 0 : STREET_WIDTHS[s.cls] / 4;
      const dirs = s.oneway ? [1] : [1, -1];
      for (const d of dirs) {
        let pts = s.pts.map(([x, z], i) => [x - fr[i][0] * off * d, z - fr[i][1] * off * d, ys[i] + 0.05]);
        if (d < 0) pts = pts.reverse();
        const p = new OpenLane(pts, (s.name || 'Street') + (d < 0 ? ' reverse' : ''));
        p.mainline = true; p.adjacent = -1;
        paths.push(p);
      }
    }
    W.lanePaths = paths;
    W.bridgeRoutes = [];
    stats.lanes = paths.length;
  }

  // ---------- minimap ----------
  const mapGrid = { b: new SpatialGrid(100), s: new SpatialGrid(100), r: new SpatialGrid(100) };
  for (const b of allB) { const [cx, cz] = centroid(b.pts); mapGrid.b.addBox(cx - 30, cz - 30, cx + 30, cz + 30, b); }
  for (const s of all) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; mapGrid.s.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, s.cls, !!s.y]); }
  for (const l of railLines) for (let i = 0; i + 1 < l.pts.length; i++) { const [ax, az] = l.pts[i], [bx, bz] = l.pts[i + 1]; mapGrid.r.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz]); }
  W.drawMinimap = (g, S, px, pz, heading, traffic, parked) => {
    const sc = 0.6, reach = S / 2 / sc + 14, seen = new Set();
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#2f2d2b'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2); g.rotate(heading); g.scale(-sc, -sc); g.translate(-px, -pz);
    g.fillStyle = '#4a4640'; g.beginPath();
    for (const p of platforms) if (p.closed) { g.moveTo(p.pts[0][0], p.pts[0][1]); for (const [x, z] of p.pts) g.lineTo(x, z); g.closePath(); }
    g.fill();
    g.strokeStyle = '#7a6a5a'; g.lineWidth = 1.6; g.beginPath();
    for (const [ax, az, bx, bz] of mapGrid.r.around(px, pz, reach, seen)) { g.moveTo(ax, az); g.lineTo(bx, bz); }
    g.stroke();
    g.lineCap = 'round'; seen.clear();
    const segs = [...mapGrid.s.around(px, pz, reach, seen)];
    for (const raisedPass of [false, true]) for (const [ax, az, bx, bz, cls, up] of segs) {
      if (up !== raisedPass) continue;
      g.strokeStyle = up ? '#77787f' : '#55555a'; g.lineWidth = STREET_WIDTHS[cls]; g.beginPath(); g.moveTo(ax, az); g.lineTo(bx, bz); g.stroke();
    }
    g.fillStyle = '#3d3a40'; g.beginPath(); seen.clear();
    for (const b of mapGrid.b.around(px, pz, reach, seen)) { g.moveTo(b.pts[0][0], b.pts[0][1]); for (const [x, z] of b.pts) g.lineTo(x, z); g.closePath(); }
    g.fill();
    if (traffic) for (const v of traffic.vehicles) {
      if (!v.active || Math.abs(v.z - pz) > 320 || Math.abs(v.x - px) > 320) continue;
      g.fillStyle = v.type === 'bike' ? '#c9d3e0' : v.type === 'bus' || v.type === 'truck' ? '#f0b040' : '#e8e8e8';
      g.fillRect(v.x - 1, v.z - 2, 2, 4);
    }
    g.fillStyle = '#58c4ff'; for (const p of parked || []) g.fillRect(p.x - 1.2, p.z - 2.2, 2.4, 4.4);
    g.restore();
    g.save(); g.translate(S / 2, S / 2);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(0, 3); g.lineTo(-6, 7); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.save(); g.translate(S / 2, S / 2); g.rotate(heading - Math.PI / 2);
    g.fillStyle = '#7fd0ff'; g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText('N', 0, -S / 2 + 16);
    g.restore();
  };

  // ---------- life: passengers, coolies, vendors (life.js) ----------
  W.lifeCtx = { PLACES, FRONT, AXIS, platforms, fc, streets: grade, rail };
  W.osm = fullMapData(M, railLines, platforms);

  // ---------- per frame ----------
  W.setNight = (n) => W.nightSet.forEach((f) => f(n));
  W.update = (t, dt = 1 / 60) => { for (const f of updaters) f(dt, t); for (const f of W.tick) f(t, dt); };
  W.treeFocus = (x, z) => fc.trees?.focus?.(x, z);
  W.updateScenery = (camera) => { stream.update(camera.position); houses.update(camera.position); };
  W.cityUpdate = (camera) => houses.update(camera.position);
  stream.update(new THREE.Vector3(PLACES.forecourt.x, 0, PLACES.forecourt.z), true);
  await groundSet().ready;
  stats.buildMs = Math.round(performance.now() - t0);
  console.info('[patna-junction]', JSON.stringify(stats));
  return W;
}

// Traffic on this place's streets: every street lane is an open route; vehicles are spread over them by
// length and kept within reach of the player (traffic.js bubble), the same way traffic-bridge.js adopts the
// Ganga Path carriageways.
export function adoptTraffic(traffic, world) {
  const R = rng(4243), paths = world.lanePaths;
  if (!paths?.length || !traffic.paths) return;
  traffic.paths.length = 0; traffic.paths.push(...paths);
  const total = paths.reduce((a, p) => a + p.len, 0);
  const vs = traffic.vehicles.filter((v) => !v.parked);
  for (const v of vs) {
    let r = R() * total, k = 0;
    while (k < paths.length - 1 && r > paths[k].len) { r -= paths[k].len; k++; }
    v.lane = k;
    // Station Road traffic: autos, e-ricks and bikes, few trucks
    if (v.type === 'truck' && R() < 0.7) v.des *= 0.8;
  }
  for (const v of traffic.vehicles) {
    if (v.parked) continue;
    if (v.active) traffic.unindex(v);
    v.active = false; v.plan = null; v.lat = 0; v.sig = 0; v.change = 1;
    v.des = Math.min(v.des, 11 + R() * 4);   // city streets: 40-55 km/h at most
    v.s = R() * traffic.paths[v.lane].len;
  }
  traffic.byLane = traffic.paths.map(() => []);
  traffic.stats.zones = 0;
  traffic.buildZones();
  traffic.laneClear = () => false;
  for (const v of traffic.vehicles) if (!v.parked) traffic.tryRespawn(v, null, []);
  traffic.bubble = { lanes: paths.length, reach: 430, away: 110, near: 110, s: [] };
}

// What the full map (fullmap.js) reads from world.osm, in the Ganga Path bake's shapes: the land raster
// (all city here), buildings, streets, named places; the railway lines are drawn as rail "bridges".
function fullMapData(M, railLines, platforms) {
  const [x0, z0, x1, z1] = M.meta.frame, cell = 8, w = Math.ceil((z1 - z0) / cell), h = Math.ceil((x1 - x0) / cell);
  const flat = (pts) => Float32Array.from(pts.flat());
  void platforms;
  return {
    land: { x0, x1: x0 + h * cell, z0, z1: z0 + w * cell, cell, w, h, img: { w, h, data: new Uint8Array(w * h) } },
    buildings: M.buildings, streets: M.streets,
    road: { eb: { x: [], z: [] }, wb: { x: [], z: [] }, links: [] },
    bridges: railLines.map((l) => ({ p: flat(l.pts), k: 'rail', n: '' })), jpRail: [],
    poi: { pois: M.poi.filter((p) => p.k !== 'public_transport'), ghats: [], places: [] },
  };
}

// The location module (src/locations/index.js): the registry merges this over its entry.
export default {
  id, name, subtitle,
  zone: 'Patna Junction',
  corridor: false,
  hudLine: 'Railway Station · Patna',
  blurb: 'The station square, the platforms and the streets around Patna’s main railway station.',
  osm: { centre: [LAT0, LON0], bbox: [25.5975, 85.129, 25.6085, 85.145], dir: BASE },
  traffic: { perLane: 60, perLaneLow: 36 },
  loadData,
  build,
  async attach({ scene, world, traffic, quality }) {
    adoptTraffic(traffic, world);
    return (await import('./life.js')).stationLife(scene, world, quality, world.lifeCtx);
  },
};
