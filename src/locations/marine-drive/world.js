import { isUnifiedCity } from '../geography.js';
import { cityTransform } from '../patna-junction/geo.js';
import { templePlazaContains, forecourtContains, templeTrees } from '../patna-junction/forecourt.js';
import { DistrictOverview } from '../../stream/district-overview.js';
import { maidanOutline, maidanOpen, patchOverview, GOLGHAR_PARK, inGolgharPark } from '../../realmap/landmark-patch.js';
import { StreetTiles } from '../../stream/street-tiles.js';
// Real-scale JP Ganga Path world (location "marine-drive", src/locations/marine-drive/index.js). Built from OpenStreetMap (assets/osm/, see tools/osm/).
// Returns the same interface as world.js buildWorld so player.js / main.js work unchanged:
//   addOBB, near, grid, obbs, circles, parked, lampPos, stallSpots, deckAt, heightAt, groundAt,
//   setNight, setLight, update, treeFocus, updateScenery
// plus real-map extras: bounds, offRoad, zoneAt, spawn, resetPose, drawMinimap, lanePaths, osm.
import { WET_MASK } from '../../render/screen-effects.js';
import * as THREE from 'three';
import { A, pbrTop } from '../../core/assets.js';
import { Avatar } from '../../people/people.js';
import * as TX from '../../core/tex.js';
import { rng } from '../../core/geo.js';
import { waveMaterial } from '../../env/city-life.js';
import { loadOSM, Carriageway, RoadIndex, Land, EMB, GROUND, CW_IN, CW_OUT, PARAPET, LANES, ring } from '../../realmap/data.js';
import { Tiles, Streamer, lampSurface } from '../../realmap/batch.js';
import { buildRoad, mainRoadOpenings, buildRoadPiers, buildLamps, buildParapets, buildMedianShrubs, roadStudPoints, buildIslandDressing } from '../../realmap/road.js';
import * as RX from '../../realmap/road-look.js';   // [rx-road]
import { buildRealBridges } from '../../realmap/bridges-real.js';   // real-roads
import { decodeBuildings, decodeStreets, buildStreets, buildStreetSurface, infill, buildBuildings, buildTanks, placeSigns, buildSignMeshes, SpatialGrid, insideFootprint, shopTextures } from '../../realmap/city.js';
import { Terrain, landTexture, buildWater, buildGhats, ghatHeight, terrainMaterial, riverSeam, terrainGrass } from '../../realmap/terrain.js';
import { groundSet, soilMaterial, soilGrass, stoneTextures } from '../../render/ground-pbr.js';   // [rx-ground]
import { buildGroundDetail } from '../../realmap/ground-detail.js';   // [rx-ground]
import { WATER_Y } from '../../realmap/data.js';   // [rx-ground]
import { waterY } from '../../env/wet.js';
import { buildLanePaths, cityTrafficRoutes } from '../../realmap/lanes.js';
import { baileyRoad, cityStreetActivity } from '../../realmap/bailey-road.js';
import { buildTrees, preloadTrees } from '../../realmap/trees.js';
import { rippleTexture } from '../../world/river.js';
import { naavMaterial } from '../../world/patna-props.js';
import { roadPatina } from '../../render/scene-detail.js';
import { buildLinks, roundaboutIslands } from '../../realmap/links.js';
import { promenadeAt } from '../../realmap/promenade.js';
import { buildWaterways, channelMaterial } from '../../realmap/waterways.js';
import { STREET_WIDTHS, clearOfRoads, clearLanes } from '../../realmap/network.js';
import { realHouses } from '../../realmap/houses.js';                                         // real-city
import { facadePatch } from '../../render/house-pbr.js';                                    // rx-houses
import { prepareCity, buildCitySide, cityLandmarks, loadCityLandmark, parkLandmarkPaving, addHouseColliders } from '../../realmap/cityside.js';   // real-city
import { ghatSites, riverRoadOptions, buildRiverside } from '../../realmap/riverside.js';   // [real-river]

const MEDIAN_MAX = 14;

export function loadRealMap(base) {
  preloadTrees();
  stoneTextures();
  rippleTexture();
  naavMaterial();
  const q = new URLSearchParams(location.search);
  return loadOSM(base, q.get('stream') !== '0' && q.get('band') !== 'trim' && q.get('fill') !== '1');
}

export async function buildRealWorld(scene, quality = {}, opts = {}) {
  const wet = { value: 0 };
  const t0 = performance.now();
  // The build takes seconds. Between phases it reports where it is and lets the page draw, so the
  // loading screen moves instead of freezing.
  const phases = [];
  const stage = async (label) => {
    phases.push([label, Math.round(performance.now() - t0)]);
    opts.progress?.(label, phases.length - 1);
    await new Promise(resolve => setTimeout(resolve, 0));
  };
  const osm = opts.osm || await loadOSM();
  let R = rng(20251204);
  const baking = new URLSearchParams(location.search).has('bakeCity');
  const landmarkRequest = baking ? [] : Promise.all([
    loadCityLandmark('patna-high-court', 'Patna High Court'),
    loadCityLandmark('golghar', 'Golghar, Patna'),
    loadCityLandmark('karuna-stupa', 'Karuna Stupa'),
  ]);
  const W = { real: true, osm, obbs: [], grid: new Map(), circles: [], parked: [], nightSet: [], tick: [], lampPos: [], stallSpots: [], vendorSteam: [] };
  W.setWetness = amount => { wet.value = W.wetness = amount; };
  const onNight = (f) => W.nightSet.push(f);
  const add = (m) => { scene.add(m); return m; };
  const stream = new Streamer();
  const stats = W.stats = {};
  // how far from the road the map is built and drawn (the location's band, src/locations/<id>/index.js)
  const band = { ground: 3200, city: 2400, buildings: Infinity, ...opts.band };

  await stage('Reading the map');
  // ---------- road model ----------
  const eb = new Carriageway(osm.road.eb, 1), wb = new Carriageway(osm.road.wb, -1);
  const cws = [eb, wb];
  // The map joins the viaduct to surface streets at Didarganj. Feather the descent
  // into the last span so the full vertical change does not happen in the junction.
  if (osm.road.links.some(l => l.id === 1393755917) && osm.road.links.some(l => l.id === 1393755918)) {
    eb.terminalGrade(true, -4.8, 160);
    wb.terminalGrade(false, -4.8, 160);
  }
  const index = new RoadIndex(cws);
  eb.pair(wb, index); wb.pair(eb, index);
  W.cws = cws; W.index = index;
  let xr = [1e9, -1e9], zr = [1e9, -1e9];
  for (const c of cws) for (let i = 0; i < c.n; i++) { xr[0] = Math.min(xr[0], c.x[i]); xr[1] = Math.max(xr[1], c.x[i]); zr[0] = Math.min(zr[0], c.z[i]); zr[1] = Math.max(zr[1], c.z[i]); }
  index.xRange = [xr[0] - 700, xr[1] + 700]; index.zRange = [zr[0] - 700, zr[1] + 700];
  // the river side is +x of the eastbound carriageway's outward normal
  const citySide = (q) => (q.ci === 0 ? 1 : -1) * Math.sign(q.u) < 0;

  // ---------- materials ----------
  // [rx-road] photo-real asphalt / concrete / median earth (src/realmap/road-look.js)
  const roadMat = RX.asphaltLook({ mode: 'gp', wet, low: quality.low });
  const concMat = RX.concreteLook();
  const medianMat = RX.medianLook();
  // [/rx-road]
  const slopeMat = soilMaterial({ grass: 1.6, damp: 0.3, key: 'roadSlope' });   // [rx-ground] embankment earth: PBR splat soil + dry grass
  const facade = TX.facadeTextures();
  const bldMat = new THREE.MeshStandardMaterial({ map: facade.map, vertexColors: true, roughness: 0.92, emissive: 0xffffff, emissiveMap: facade.emissive, emissiveIntensity: 0 });
  facadePatch(bldMat, 'far', { ground: GROUND, storey: 3.2, plinth: 0, roof: A.tex.concrete.map, low: !!quality.low });   // rx-houses: plaster scan + weathering on the far LOD
  onNight((n) => { bldMat.emissiveIntensity = n * 1.5; }); waveMaterial(bldMat, { windows: true });   // env-life: windows light up one by one
  // [rx-road] wetness is handled inside asphaltLook (roadPatina no longer applied to the Ganga Path)
  const streetMat = RX.streetLook({ low: !!quality.low });
  const ghatMat = pbrTop(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }), A.tex.concrete, 2, { k: 0.5, nor: 0.5 });
  const headMat = new THREE.MeshStandardMaterial({ color: 0x333333, emissive: 0xffc68a, emissiveIntensity: 0 });   // warm-white LED heads
  onNight((n) => { headMat.emissiveIntensity = 0.2 + n * 15; }); waveMaterial(headMat);   // env-life: lamp-by-lamp switch-on

  // ---------- road ----------
  const riverSites = (() => {   // [real-river] ghats on the river side, clear of the ramps and streets down the bank
    const segs = new SpatialGrid(40);
    const put = (pts, hw) => { for (let i = 0; i + 1 < pts.length; i++) { const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; segs.addBox(Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw, [ax, az, bx, bz, hw]); } };
    for (const l of osm.road.links || []) if (!l.br) { const pts = []; for (let i = 0; i < l.p.length; i += 2) pts.push([l.p[i], l.p[i + 1]]); put(pts, Math.max(1, l.lanes) * 1.75 + 2.5); }
    for (const [cls, br, flat] of osm.streets) if (!br) put(ring(flat), STREET_WIDTHS[cls] / 2 + 1);
    const blocked = (x, z) => [...segs.around(x, z, 1)].some(([ax, az, bx, bz, hw]) => {
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      return Math.hypot(ax + dx * t - x, az + dz * t - z) < hw;
    });
    return ghatSites(osm.poi.ghats, eb, blocked);
  })();
  const riverOpt = riverRoadOptions(riverSites);
  await stage('Shaping the riverbank');
  // ---------- terrain + water ----------
  const land = new Land(osm.land);
  const terrain = new Terrain(land, 20);
  // [real-river] floodplain, diara, channel bed, embankment pitching, ghats, kans, boats (src/realmap/riverside.js)
  { // a ramp leaving the river side (Gandhi Maidan, Rajapur) crosses where the promenade would run: the walk and its
    // stone-pitched bank stop either side of it, so the ramp is not buried under paving held at the promenade's level
    promenadeAt(eb, 0);
    const q = {};
    for (const l of osm.road.links || []) {
      if (l.br || !l.joins?.some(([, t]) => t === 'main')) continue;
      for (let k = 0; k + 2 < l.p.length; k += 2) {
        const ax = l.p[k], az = l.p[k + 1], bx = l.p[k + 2], bz = l.p[k + 3], L = Math.hypot(bx - ax, bz - az);
        for (let t = 0; t <= L; t += 2) {
          const r = index.query(ax + (bx - ax) * t / L, az + (bz - az) * t / L, 40, 0, q);
          if (!r || !eb._prom[r.i] || r.u < CW_OUT - 2 || r.u > CW_OUT + 16) continue;
          for (let m = r.i; m >= 0 && eb.s[r.i] - eb.s[m] < 10; m--) eb._prom[m] = 0;
          for (let m = r.i; m < eb.n && eb.s[m] - eb.s[r.i] < 10; m++) eb._prom[m] = 0;
        }
      }
    }
  }
  const river = W.river = buildRiverside(scene, { land, terrain, eb, sites: riverSites, stream, quality, band });
  const groundMat = terrainMaterial(land, riverSeam(terrain, river.skipCell));   // [polish3] seam blend   // [rx-ground] PBR splat ground on the land classes (terrain.js)
  const jpLanding = (x, z) => osm.jpRail?.length && x > 4200 && z > -6100 && z < 300;
  // ground under every mapped street too, so a street the map shows never hangs over the void
  const streetTiles = new Set(), tileKey = (x, z) => Math.floor((x - terrain.x0) / 1000) + ':' + Math.floor((z - terrain.z0) / 1000);
  for (const [, , flat] of osm.streets) { let x = 0, z = 0; for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; streetTiles.add(tileKey(x / 10, z / 10)); } }
  const keepTile = (x, z) => jpLanding(x, z) || index.about(x, z) < band.ground || streetTiles.has(tileKey(x, z));
  const groundMeshes = terrain.meshes(groundMat, 1000, keepTile, river.skipCell);
  for (const m of groundMeshes) {
    const { x, z } = m.geometry.boundingSphere.center;
    add(m); stream.add(m, jpLanding(x, z) ? 5600 : band.ground);
  }
  const water = buildWater(osm.land, A.tex.roadside.waterNormal, opts.sky, river.model, (x, z) => land.classAt(x, z));   // [rx-water] depth from the river grid
  add(water.mesh); if (water.ponds) add(water.ponds);   // [wet] river side rises with the season, city ponds stay
  W.water = water.mesh.material;

  await stage('Raising the city');
  // ---------- city ----------
  const streets = decodeStreets(osm.streets, new Set(osm.road.links.map(link => link.streetKey).filter(Boolean)), osm.streetWidths);
  // Microsoft detections inside the river polygon are boats / sand-bar huts that fall in the water: drop them
  // [int] and the footprints on the river side of the road (floodplain, sand, water: real-river's region R), only
  // along the road itself so the far bank and the old city past the road ends keep theirs
  const rq = {}, landSide = (b) => {
    let cx = 0, cz = 0; for (const [x, z] of b.pts) { cx += x; cz += z; } cx /= b.pts.length; cz /= b.pts.length;
    if (!river.model.inR(cx, cz)) return true;
    const r = index.query(cx, cz, 800, 0, rq);
    return !(r && r.i > 2 && r.i < eb.n - 3 && r.u > CW_OUT);
  };
  const [courtModel, golgharModel, stupaModel] = await landmarkRequest;
  const cityT = new Tiles(500);
  let allB, signs, tanks;
  if (osm.district) {
    const { bounds, info } = osm.district;
    signs = info.signs; tanks = info.tanks; R = rng(info.seed);
    allB = [];
    const maidan = maidanOutline(land);
    patchOverview(bounds, maidan, !!courtModel);
    patchOverview(osm.district.clusters, maidan, !!courtModel);
    W.overview = new DistrictOverview(bounds);
    stats.osmBuildings = bounds.length / 6;   // boxes
  } else {
    const osmB0 = decodeBuildings(osm.buildings).filter((b, k) => osm.buildings[k][2] < 2 || land.classAt(b.pts[0][0], b.pts[0][1]) !== 1);
    const osmB1 = osmB0.filter(landSide), osmB = osmB1.filter((b) => index.about(b.pts[0][0], b.pts[0][1]) < band.buildings);
    stats.buildingsPastBand = osmB1.length - osmB.length;
    stats.riverSideBuildingsDropped = osmB0.length - osmB1.length;
    { const r = clearLanes(osmB, streets); stats.lanesFootprintsMoved = r.moved; stats.lanesFootprintsDropped = r.dropped; stats.lanesFootprintsSplit = r.split; stats.lanesFootprintsTrimmed = r.trimmed; }
    // with the Microsoft footprints in the data the real fabric is complete: infill only on request (?fill=1)
    const hasMS = osm.buildings.some((r) => r[2] >= 2);
    const fill = opts.infill === false || (hasMS && !opts.forceInfill) ? [] : infill({ buildings: osmB, streets, land, road: index, R, citySide });
    const streetGrid = new SpatialGrid(60);
    for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; streetGrid.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz]); }
    // add the Ganga Path itself so roadside shops face it
    for (const c of cws) for (let i = 0; i + 4 < c.n; i += 4) streetGrid.addBox(Math.min(c.x[i], c.x[i + 4]), Math.min(c.z[i], c.z[i + 4]), Math.max(c.x[i], c.x[i + 4]), Math.max(c.z[i], c.z[i + 4]), [c.x[i], c.z[i], c.x[i + 4], c.z[i + 4]]);
    let extra;
    ({ signs, extra } = placeSigns(osm.poi.pois, [...osmB, ...fill], streetGrid, R));
    allB = [...osmB, ...fill, ...extra].filter(landSide);   // [int]
    { const onRoad = clearOfRoads(allB, osm.road.links || [], streets); for (let i = allB.length - 1; i >= 0; i--) if (onRoad.has(allB[i])) allB.splice(i, 1); stats.buildingsOnRoads = onRoad.size; }
    // >>> real-city: building specs + landmarks, far LOD inset under the streamed near detail (houses.js)
    Object.assign(stats, prepareCity({ allB, index, citySide, streets, land, cws, courtModel: !!courtModel }));
    tanks = buildBuildings(allB, cityT, R, (x, z) => terrain.at(x, z), 0.22, baking);
    if (baking) W.bakeCity = { signs, tanks, seed: R.state() };
    Object.assign(stats, { osmBuildings: osmB.length, infill: fill.length, poiShops: extra.length });
  }
  // one unioned street surface when the bake is present; the per-way ribbons are the fallback
  let streetLift = () => null;
  if (osm.streetMesh) ({ liftAt: streetLift, ...stats.streetSurface } = buildStreetSurface(osm.streetMesh, cityT, (x, z) => terrain.at(x, z), (x, z) => { const c = land.classAt(x, z); return c === 1 || c === 2 || c === 6 || river.skipCell(Math.floor((x - terrain.x0) / terrain.G), Math.floor((z - terrain.z0) / terrain.G)); }));
  else {
    // The lightweight road ribbons stay available across teleports and on slow connections.
    buildStreets(streets, cityT, (x, z) => terrain.at(x, z));
    if (osm.district) {
      W.streetTiles = new StreetTiles(scene, {street:streetMat, bld:bldMat}, osm.district.manifest, osm.chunkBase, terrain, land, river.cellMask, (quality.low ? 48 : 96) * 1024 ** 2, !!courtModel);
      W.overview.skyline(scene, W.streetTiles, bldMat, GROUND, osm.district.clusters);
      streetLift = W.streetTiles.liftAt;
    }
  }
  // the drawn street surface in either mode: null off the asphalt, the carriageway or footpath lift on it
  W.streetLiftAt = (x, z) => streetLift(x, z);
  const sClsGrid = new SpatialGrid(40);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; sClsGrid.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, s.cls]); }
  const sClsSet = new Set();
  const streetCls = (x, z, r) => {
    let best = -1, bd = 1e9; sClsSet.clear();
    // A negative margin queries the interior of the carriageway.
    for (const [ax, az, bx, bz, cls] of sClsGrid.around(x, z, r < 0 ? STREET_WIDTHS[0] / 2 : r, sClsSet)) {
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      const d = Math.hypot(x - ax - dx * t, z - az - dz * t) - STREET_WIDTHS[cls] / 2;
      if (d < r && d < bd) { bd = d; best = cls; }
    }
    return best;
  };
  const houses = realHouses(scene, { buildings: osm.district ? [] : allB, groundAt: (x, z) => terrain.at(x, z), streets, streetCls, onNight, quality });
  W.cityUpdate = (camera) => houses.update(camera.position);
  W.allB = allB; W.houses = houses; W.streets = streets; W.streetWidths = STREET_WIDTHS; W.streetCls = streetCls; W.terrainAt = (x, z) => terrain.at(x, z); W.landClassAt = (x, z) => land.classAt(x, z);
  const citySideBits = buildCitySide(scene, W, { cws, index, land, terrain, allB, streets, streetCls, quality, stream, citySide });
  Object.assign(stats, { houseTiles: houses.tiles.length }, citySideBits.stats);
  // <<< real-city
  const ghatT = new Tiles(500);
  const ghatZones = river.zones;   // [real-river]
  W.ghatZones = ghatZones;   // real-life: people sit on the ghat steps (src/realmap/life.js)
  const shopTex = shopTextures();
  const shopMat = new THREE.MeshStandardMaterial({ map: shopTex.map, roughness: 0.8, emissive: 0xffffff, emissiveMap: shopTex.emissive, emissiveIntensity: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  onNight((n) => { shopMat.emissiveIntensity = n * 1.1; }); waveMaterial(shopMat);
  if (W.streetTiles) {
    W.streetTiles.materials.shop = shopMat;
  }
  const cityMeshes = [...cityT.meshes({ bld: bldMat, street: streetMat, shop: shopMat }, { shadow: { bld: true } }), ...ghatT.meshes({ ghat: ghatMat })];
  for (const m of cityMeshes) { add(m); stream.add(m, band.city, m.material === streetMat); }
  if (W.streetTiles) {
    // A ribbon may cross the 500 m cut. Keep it until every district touched
    // by its bounds has the exact unioned street surface, including its edges.
    for (const mesh of cityMeshes) {
      if (mesh.material !== streetMat) continue;
      mesh.geometry.computeBoundingBox();
      const {min,max}=mesh.geometry.boundingBox;
      const coverage = [], size=W.streetTiles.size;
      for(let x=Math.floor(min.x/size);x<=Math.floor(max.x/size);x++) {
        for(let z=Math.floor(min.z/size);z<=Math.floor(max.z/size);z++){
          const tile=W.streetTiles.byKey.get(x+':'+z);
          if(tile?.url) coverage.push(tile);
        }
      }
      for(const tile of coverage){
        (tile.ribbons ||= []).push({mesh,coverage});
      }
    }
    W.streetTiles.onCoverage = tile => {
      for(const {mesh,coverage} of tile.ribbons || []) {
        mesh.userData.coveredByDetail = coverage.every(t=>t.published);
      }
      if(tile.ribbons?.length) stream.update(stream.last,true);
    };
  }
  const tankMesh = add(buildTanks(tanks));
  const signMeshes = buildSignMeshes(signs);
  for (const m of signMeshes) { add(m); onNight((n) => { m.material.emissiveIntensity = n * 0.55; }); }
  Object.assign(stats, { signs: signs.length, tanks: tanks.length, streets: streets.length, ghats: ghatZones.length });

  await stage('Building flyovers and ramps');
  // ---------- junction ramps ----------
  // Compile bridges and road links together before placing supports.
  const RB = buildRealBridges({ osm, index, cws, terrain, land, quality, concMat, onNight, streets, wet });
  const { links, linkIndex, network } = RB;
  { // the river-side stone pitching, pushed under the ramps cut into it (riverside.js buildPitching)
    const pq = {};
    river.buildPitching((x, z) => {
      const l = linkIndex.query(x, z, undefined, pq);
      if (!l || l.l.br || l.d > l.hw + 12) return Infinity;
      return l.y - 0.3 + Math.max(0, l.d - l.hw - 0.4);
    });
  }
  const islands = roundaboutIslands(links);
  for (const m of RB.meshes) {
    add(m);
    if (m.isMesh && !m.isInstancedMesh) {
      const { x, z } = m.geometry.boundingSphere.center;
      stream.add(m, jpLanding(x, z) ? 5650 : 3200);
    }
  }
  W.lampPos.push(...RB.lampPos); W.bridges = RB;
  const openings = mainRoadOpenings(cws, linkIndex);
  const linkMat = RX.asphaltLook({ mode: 'plain', wet, low: quality.low });
  const markedMat = RX.asphaltLook({ mode: 'deck', wet, low: quality.low });
  const { tiles: roadTiles, lamps: plannedLamps } = buildRoad(cws, null, 500, { ...riverOpt, openings, parapets: false });
  const roadMaterials = { road: roadMat, conc: concMat, median: medianMat, slope: slopeMat, junction: linkMat };
  for (const mesh of roadTiles.meshes(roadMaterials, { shadow: { conc: true } })) { add(mesh); stream.add(mesh, 2600); }
  const lamps = plannedLamps.filter(l => {
    const slot = openings.get(l.road), i = l.sample;
    return !slot.median[i - 1] && !slot.median[i] && !linkIndex.intersects(l.x, l.z, 0.25, l.y + 0.5, l.y + 10);
  });
  const L = buildLamps(lamps, headMat);
  L.meshes.forEach(add); W.lampPos.push(...L.lampPos);
  const golambars = buildIslandDressing(islands, headMat, rng(7351));   // flowering kerb ring and high masts
  for (const m of golambars.meshes) { add(m); stream.add(m, 1800); }
  W.lampPos.push(...golambars.lampPos);
  { // warm light pools on the carriageways under each lamp head (additive decals, night only)
    const g = new THREE.PlaneGeometry(14, 40); g.rotateX(-Math.PI / 2);
    const m = TX.lightPool(TX.glowTexture(), 0xffcb90, 13, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const heads = lamps.flatMap((l) => (l.double ? [1, -1] : [1]).map((s) => [l.x + l.nx * 2.6 * s, l.deckY, l.z + l.nz * 2.6 * s, l.yaw]));
    const im = new THREE.InstancedMesh(g, m, heads.length), o = new THREE.Object3D();
    heads.forEach(([x, y, z, yaw], i) => { o.position.set(x, y + 0.06, z); o.rotation.set(0, yaw, 0); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.frustumCulled = false; im.renderOrder = 2; add(im);
    // the lamps switch on around sunset, but their pools only read on the asphalt once the sky has dimmed
    onNight((n) => { const k = Math.min(1, Math.max(0, (n - .55) / .45)); m.opacity = k * k * .9; im.visible = k > .03; });
    waveMaterial(m);
  }
  stats.lamps = lamps.length;

  const mainPiers = buildRoadPiers(cws, network, (x, z) => terrain.at(x, z));
  for (const m of mainPiers.meshes({ conc: concMat }, { shadow: { conc: true } })) { add(m); stream.add(m, 2600); }
  { // the Ganga Path's parapets, open where ramps, links and decks join at grade; median planting
    const pt = buildParapets(cws, openings, riverOpt.gap, 500);
    for (const m of pt.meshes({ conc: concMat }, { shadow: { conc: true } })) { add(m); stream.add(m, 2600); }
    { // [rx-road] junction mouths (oil and rubber on the asphalt) and road studs in ~600 m chunks, streamed
      const J = roadMat.userData.junctions; let n = 0;
      { const i = eb.s.findIndex((v) => v > 1500); if (i > 0) roadMat.userData.drift.set(eb.x[i], eb.z[i], 1900, 1); }   // sand at Digha
      for (const c of cws) {
        const { outer, inner } = openings.get(c);
        for (let i = 1; i < c.n - 1 && n < J.length; i++) {
          if (!(outer[i] && !outer[i - 1]) && !(inner[i] && !inner[i - 1])) continue;
          const x = c.x[i], z = c.z[i];
          if (!J.slice(0, n).some(v => Math.hypot(v.x - x, v.y - z) < 30)) J[n++].set(x, z, 35, 1);
        }
      }
      const chunks = new Map();
      for (const p of roadStudPoints(cws, (c, i) => openings.get(c).median[i])) { const k = p.ci + ':' + Math.floor(p.s / 600); let a = chunks.get(k); if (!a) chunks.set(k, a = []); a.push(p); }
      let nStud = 0;
      for (const pts of chunks.values()) for (const m of RX.buildStuds(pts, onNight)) { add(m); stream.items.push({ mesh: m, range: 320, c: m.boundingSphere.center, r: m.boundingSphere.radius }); nStud += m.count / 2; }
      stats.studs = nStud;
    }
    const sh = buildMedianShrubs(cws, R, quality, openings); stats.shrubs = sh.count;
    for (const m of sh.meshes) { const b = m.isInstancedMesh ? m.boundingSphere : m.geometry.boundingSphere; add(m); stream.items.push({ mesh: m, range: quality.low ? 600 : 1100, c: b.center, r: b.radius }); }   // median planting, streamed
  }
  stats.decks = RB.decks.length;
  const linkT = new Tiles(500);
  const { banks, walls } = buildLinks(links, linkT, (x, z) => terrain.at(x, z), network, islands, { streetSurface: !!(osm.streetMesh || osm.district), streetAt: (x, z) => streetCls(x, z, 1.5) >= 0 });
  for (const m of linkT.meshes({ link: linkMat, marked: markedMat, conc: concMat, median: medianMat, slope: slopeMat }, { shadow: { conc: true } })) { add(m); stream.add(m, 2400); }
  stats.ramps = links.length;
  const sGridQ = new SpatialGrid(50);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; sGridQ.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, s.cls]); }

  await stage('Planting trees');
  // ---------- trees (parks, maidans, along streets, roadside) ----------
  const trees = buildTrees({ streamed: !!osm.district, land, streets, index, citySide, occupiedBy: allB, R, quality, extra: citySideBits.treeSpots, built: citySideBits.built, groundAt: (x, z) => terrain.at(x, z) });
  if (baking) W.bakeTrees = trees.bake;
  if (W.streetTiles) W.streetTiles.low = !!quality.low;
  if (trees) { add(trees.mesh); scene.add(trees.group); stats.trees = trees.count; }   // [rx-ground] near LOD group

  // ---------- named bridges: built above with the junction ramps (bridges-real.js, real-roads) ----------

  await stage('Opening the road');
  // ---------- queries ----------
  // Choose the surface nearest the vehicle’s current height at grade-separated crossings.
  const q = {}, lq = {};
  const pastEnd = (r) => (r.i === 0 && r.along < -0.25) || (r.i === r.c.n - 1 && r.along > 0.25);
  W.deckAt = (x, z) => {
    const r = index.query(x, z, 30, -1, q);
    if (!r || r.c.b[r.i] !== 1 || pastEnd(r)) return null;
    const lo = r.c.gap[r.i] > MEDIAN_MAX ? CW_IN - 0.6 : -r.c.gap[r.i] - 0.3;
    if (r.u < lo || r.u > PARAPET + 0.2) return null;
    return r.c.elevation(r.i, r.along) + (r.u < CW_IN && r.c.gap[r.i] <= MEDIAN_MAX && !openings.get(r.c).median[r.i] ? 0.22 : 0);
  };
  W.groundAt = (x, z) => {
    for (const island of islands) if (Math.hypot(x - island.x, z - island.z) < island.radius) return island.y + 0.2;
    { const gh = river.ghatAt(x, z); if (gh !== null) return gh; }   // [real-river] ghat steps
    const r = index.query(x, z, 36, -1, q);
    if (r && r.c.b[r.i] !== 1 && !pastEnd(r)) {
      const gap = r.c.gap[r.i], sep = gap > MEDIAN_MAX;
      const lo = sep ? CW_IN - 0.5 : -gap - 0.3;
      const level = r.c.elevation(r.i, r.along);
      if (r.u >= lo && r.u <= PARAPET + 0.15) return level + (r.u < CW_IN && !sep && !openings.get(r.c).median[r.i] ? 0.22 : 0);
      const t = r.u > 0 ? (r.u - PARAPET - 0.15) / (EMB * 2) : (lo - r.u) / (EMB * 2);
      if (t < 1) { const g = terrain.at(x, z); return Math.max(g, level - 0.4 - t * (EMB + level - 0.1)); }
    }
    return terrain.at(x, z);
  };
  const onMain = (x, z) => {
    const r = index.query(x, z, 30, -1, q);
    if (!r || pastEnd(r)) return false;
    const gap = r.c.gap[r.i], lo = gap > MEDIAN_MAX ? CW_IN - 0.5 : -gap - 0.3;
    return r.u >= lo && r.u <= CW_OUT;
  };
  W.heightAt = (x, z, y) => {
    const ground = W.groundAt(x, z);
    if (y === undefined) return ground;
    const deck = W.deckAt(x, z, y);
    // At a grade separation retain the surface nearest the actor. Allow a
    // normal road step on entry and use the same deck profile at every axle.
    const base = deck !== null && Math.abs(y-deck) <= Math.abs(y-ground)+.16 ? deck : ground;
    const link = linkIndex.query(x, z, y, lq);
    // on a ramp's own asphalt, standing above the ground it climbs out of: a car starting up it at speed rises
    // more per step than the tie-break below allows, and was left on the ground under the ramp
    if (link && link.d < link.hw && link.y > base && Math.abs(y - link.y) < 0.6) return link.y;
    if (link && link.d < link.hw + 0.4 && Math.abs(y - link.y) <= Math.abs(y - base) + 0.08) {
      // where a slip road's ribbon still lies under the carriageway it merges into, the carriageway is the
      // surface that is seen: riding the buried ribbon sank the car up to 1.2 m into the Ganga Path
      if (link.y < base - 0.3 && base - link.y < 2.2 && onMain(x, z)) return base;
      return link.y;
    }
    // a slip lane or toll lane drawn across the raised median kerb: the asphalt is what is seen, not the kerb
    if (link && link.d < link.hw - 0.3 && base - link.y > 0.05 && base - link.y < 0.3) return link.y;
    return base;
  };
  // What a foot stands on: heightAt plus the drawn surface's own lift where it is drawn above the physics ground
  // (city streets 5 cm over the terrain and their footpaths a 10 cm kerb above that, the Ganga Path asphalt 2 cm
  // over its deck). Bodies and cars keep heightAt; the player's feet and body use this.
  const fq = {};
  W.walkAt = (x, z, y) => {
    const h = W.heightAt(x, z, y);
    // the earth bank of a ramp on fill: stand on it where it lies over the ground (the foot of a ramp beside a
    // ghat buried the walker's feet up to half a metre in the drawn bank)
    const bank = banks.at(x, z);
    if (bank !== null && bank > h + 0.01 && bank - h < 4 && (y === undefined || bank < y + 1.4)) return bank;
    if (Math.abs(h - terrain.at(x, z)) < 0.01) { const l = streetLift(x, z); return l === null ? h : h + l; }
    const r = index.query(x, z, 30, -1, fq);
    if (r && !pastEnd(r) && r.u >= CW_IN && r.u <= CW_OUT && Math.abs(h - r.c.elevation(r.i, r.along)) < 0.01) return h + 0.02;
    return h;
  };
  // env-life: height of a deck / flyover passing over (x, z) at least 3.2 m above the ground, or null (rain shelter)
  W.overheadAt = (x, z) => {
    const g = W.groundAt(x, z), d = W.deckAt(x, z);
    if (d !== null && d - g > 3.2) return d;
    for (let y = g + 4; y < g + 26; y += 3) { const l = linkIndex.query(x, z, y, lq); if (l && l.d < l.hw - 0.5 && l.y - g > 3.2) return l.y; }
    return null;
  };
  { // nalas, drains and canals (OSM waterways), with gaps where a street, ramp, embankment or the river crosses
    const wq = {};
    const clear = (x, z, r) => {
      for (const [a, b] of [[0, 0], [r, 0], [-r, 0], [0, r], [0, -r]]) {
        const px = x + a, pz = z + b, g = terrain.at(px, pz);
        if (W.groundAt(px, pz) - g > 0.1 || land.classAt(px, pz) === 1 || river.model?.inR(px, pz)) return false;
      }
      const l = linkIndex.query(x, z, undefined, wq);
      return !(l && l.d < l.hw + r) && streetCls(x, z, r) < 0;
    };
    const ww = buildWaterways(osm.waterways, (x, z) => terrain.at(x, z), clear);
    for (const m of ww.tiles.meshes({ water: channelMaterial(A.tex.roadside.waterNormal), conc: concMat, bank: medianMat })) { add(m); stream.add(m, 2000); }
    stats.waterwaysM = Math.round(ww.length);
  }
  // buildings are solid at street level
  const bColl = new SpatialGrid(40);
  function indexFootprints(records, grid) {
    for (const b of records) {
      const xs = b.pts.map(p => p[0]), zs = b.pts.map(p => p[1]);
      grid.addBox(Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs), b);
    }
  }
  const activeCollision = new Map();
  if (!osm.district) indexFootprints(allB, bColl);
  function nearbyFootprints(x,z,r) {
    if (!osm.district) return bColl.around(x,z,r);
    const out = new Set();
    // Include adjacent owners: a footprint crossing a tile cut belongs to its centroid.
    const size = osm.district.manifest.size;
    const cx = Math.floor(x/size), cz = Math.floor(z/size);
    for (let i = cx-1; i <= cx+1; i++) for (let j = cz-1; j <= cz+1; j++)
      activeCollision.get(i + ':' + j)?.around(x,z,r,out);
    return out;
  }
  if (W.overview) W.containsBuilding = (x,z,pad=0) => {
    const t = W.streetTiles.byKey.get(Math.floor(x/W.streetTiles.size) + ':' + Math.floor(z/W.streetTiles.size));
    if (!t?.published) return W.overview.contains(x,z,pad);
    for (const b of nearbyFootprints(x,z,pad+1)) {
      if (insideFootprint(b.pts,x,z) || (pad && (insideFootprint(b.pts,x+pad,z) || insideFootprint(b.pts,x-pad,z)
          || insideFootprint(b.pts,x,z+pad) || insideFootprint(b.pts,x,z-pad)))) return true;
    }
    return false;
  };
  // the building record standing at (x, z), for the provenance inspector
  W.buildingAt = (x, z) => { for (const b of nearbyFootprints(x, z, 1)) if (insideFootprint(b.pts, x, z)) return b; return null; };
  W.audioBlockedAt = (x, y, z) => {
    const tile = [...nearbyFootprints(x,z,0)];
    if (!tile?.length) return false;
    const ground = terrain.at(x, z);
    return tile.some(b => y >= ground && y <= ground + b.h && insideFootprint(b.pts, x, z));
  };
  const pushOutOfBuildings = (x, z, r, y) => {
    let px = 0, pz = 0;
    const candidates = nearbyFootprints(x, z, r + 1);
    // Cold tiles only have axis-aligned building boxes, which can span the
    // open space beside a diagonal facade. Preserve the mapped carriageway
    // until the precise footprint from the tile takes over.
    if (W.overview && W.overview.contains(x,z,r) &&
        !(Math.abs(y - terrain.at(x, z)) < .9 && streetCls(x, z, -r) >= 0)) {
      const bounds = W.overview.records;
      for (const i of W.overview.near(x,z,r,new Set())) {
        const key = (bounds[i+5] >> 16) + ':' + ((bounds[i+5] << 16) >> 16);
        if (W.streetTiles.byKey.get(key)?.published) continue;
        const ax=bounds[i]/10, az=bounds[i+1]/10, bx=bounds[i+2]/10, bz=bounds[i+3]/10;
        if (x+r>=ax && x-r<=bx && z+r>=az && z-r<=bz) candidates.add({pts:[[ax,az],[bx,az],[bx,bz],[ax,bz]]});
      }
    }
    for (const b of candidates) {
      const pts = b.pts, n = pts.length;
      let inside = false, bd = 1e9, bx = 0, bz = 0;
      for (let i = 0, j = n - 1; i < n; j = i++) {
        const [xi, zi] = pts[i], [xj, zj] = pts[j];
        if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
        const dx = xi - xj, dz = zi - zj, t = Math.max(0, Math.min(1, ((x - xj) * dx + (z - zj) * dz) / (dx * dx + dz * dz || 1)));
        const cx = xj + dx * t, cz = zj + dz * t, d = Math.hypot(x - cx, z - cz);
        if (d < bd) { bd = d; bx = cx; bz = cz; }
      }
      if (!inside && bd >= r) continue;
      const nx = (x - bx) / (bd || 1), nz = (z - bz) / (bd || 1), k = inside ? -(bd + r) : r - bd;
      px += nx * k; pz += nz * k; x += nx * k; z += nz * k;
    }
    return px || pz ? { x: px, z: pz } : null;
  };
  const bq = {};
  const deckBounds = (x, z, r, foot) => {
    const s = index.query(x, z, 90, -1, bq);
    if (!s) return null;
    const c = s.c, i = s.i, gap = c.gap[i];
    const hi = (foot ? PARAPET - 0.05 : CW_OUT - 0.15) - r;
    const lo = gap > MEDIAN_MAX ? CW_IN - (foot ? 0.1 : -0.25) + r : foot ? -gap : (gap > -CW_IN + 0.25 ? CW_IN + 0.25 + r : -1e9);
    let du = 0;
    if (s.u > hi) du = hi - s.u; else if (s.u < lo) du = lo - s.u;
    if (du < 0 && foot && river.gateAt(x, z)) du = 0;   // [real-river] walk through a ghat's parapet gap
    let px = c.nx[i] * du, pz = c.nz[i] * du;
    const atEnd = (i === 0 && s.along < 0) || (i === c.n - 1 && s.along > 0);
    if (atEnd) { px -= c.tx[i] * s.along; pz -= c.tz[i] * s.along; }
    if (!px && !pz) return null;
    return { x: px, z: pz };
  };
  // The river: a walker wades in until the water is about waist deep, a car until it reaches the sills. Past that
  // the bed holds them at that depth, pushed back up its slope only by the overshoot of this step. (It used to
  // throw them several metres back ashore the moment the bed fell 1.2 m below the city ground.)
  const WADE = { foot: 1.05, car: 0.4 };
  W.waterDepth = (x, z) => land.classAt(x, z) === 1 && river.ghatAt(x, z) === null ? Math.max(0, waterY(WATER_Y) - terrain.at(x, z)) : 0;
  const riverLimit = (x, z, foot) => {
    const limit = foot ? WADE.foot : WADE.car, excess = W.waterDepth(x, z) - limit;
    if (excess <= 0) return null;
    const gx = (terrain.at(x + 1, z) - terrain.at(x - 1, z)) / 2, gz = (terrain.at(x, z + 1) - terrain.at(x, z - 1)) / 2, g = Math.hypot(gx, gz);
    if (g > 0.03) { const k = Math.min(0.5, excess / g) / g; return { x: gx * k, z: gz * k }; }
    // a flat bed: glide toward the nearest water shallow enough to stand in
    for (const d of [4, 8, 14, 24]) for (let a = 0; a < 8; a++) {
      const ax = x + Math.cos(a * Math.PI / 4) * d, az = z + Math.sin(a * Math.PI / 4) * d;
      if (W.waterDepth(ax, az) < limit) return { x: (ax - x) / d * 0.5, z: (az - z) / d * 0.5 };
    }
    return null;
  };
  W.bounds = (x, z, r, foot, prevX, y = 0) => {
    if (foot) { const w = walls.push(x, z, r, y); if (w) return w; }
    if (!foot) for (const island of islands) {
      if (Math.abs(y - island.y) > 1) continue;
      const dx = x - island.x, dz = z - island.z, distance = Math.hypot(dx, dz);
      if (distance < island.radius + r) {
        const push = (island.radius + r - distance) / (distance || 1);
        return { x: distance ? dx * push : island.radius + r, z: dz * push };
      }
    }
    const nearest = index.query(x, z, 22, -1, bq);
    const main = nearest && Math.abs(y - nearest.c.elevation(nearest.i, nearest.along)) < 1.25;
    const db = main ? deckBounds(x, z, r, foot) : null;
    if (main && !db) return null;
    const link = linkIndex.query(x, z, y, lq);
    if (link && link.d < link.hw + 1.5) {
      const limit = Math.max(0.1, link.hw - r - 0.1);
      if (link.d <= limit) return null;
      // at a fork the car can be off this ribbon but on its sibling: no kerb wall there
      if (linkIndex.levelAt(x, z, link.y, -r - 0.1, link.l, 0.9)) return null;
      // A parapet belongs to its own deck. A street under the deck can be
      // laterally closer to this parapet than to any other raised ribbon.
      if (Math.abs(y - link.y) < 1.25 && link.y - terrain.at(x, z) > 1.2) {
        const k = limit / link.d;
        const push = { x: (x - link.px) * (k - 1), z: (z - link.pz) * (k - 1) };
        if (!db || Math.hypot(push.x, push.z) < Math.hypot(db.x, db.z)) return push;
      }
    }
    if (db) return db;
    // street level: anywhere on land, buildings are solid; the river can be waded into
    const wet = riverLimit(x, z, foot);
    if (wet) return wet;
    return pushOutOfBuildings(x, z, r, y);
  };
  W.trafficSurfaceAt = (x, z, y, margin = 0.6) => network.trafficAt(x, z, y, margin);
  const sq = new Set();
  W.offRoad = (x, z) => {
    if (index.query(x, z, 10, -1, bq)) return false;
    if (linkIndex.query(x, z, undefined, lq)?.d < 6) return false;
    sq.clear();
    for (const [ax, az, bx, bz, cls] of sGridQ.around(x, z, 8, sq)) {
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < STREET_WIDTHS[cls] / 2 + 1) return false;
    }
    return true;
  };

  // ---------- OBBs (fx / props); buildings are off the drivable corridor ----------
  W.addOBB = (x, z, hw, hl, yaw = 0) => {
    const o = { x, z, hw, hl, c: Math.cos(yaw), s: Math.sin(yaw) };
    const r = Math.abs(o.s) * hw + Math.abs(o.c) * hl + 8;
    for (let k = Math.floor((z - r) / 20); k <= Math.floor((z + r) / 20); k++) { if (!W.grid.has(k)) W.grid.set(k, []); W.grid.get(k).push(o); }
    W.obbs.push(o); return o;
  };
  if (W.streetTiles) {
    const forecourtTrees = new Map();
    const size = W.streetTiles.size;
    for (const [lx, lz, scale, sp = 1] of templeTrees) {
      const { x, z } = cityTransform.toCity(lx, lz);
      if (streetCls && streetCls(x, z, 3.0) >= 0) continue;
      const key = Math.floor(x / size) + ':' + Math.floor(z / size);
      const matrix = new THREE.Matrix4().makeScale(scale, scale, scale)
        .setPosition(x, terrain.at(x,z) + .03, z);
      const entry = [sp, ...matrix.elements, .92, 1.0, .86];
      if (forecourtTrees.has(key)) forecourtTrees.get(key).push(entry);
      else forecourtTrees.set(key, [entry]);
    }
    // Golghar Park (OSM way 207748176) under a full canopy of old neem, peepal and ashoka: a row inside the
    // wall and the lawns filled, clear of the dome's paving, the mapped paths, the fountain, the open-air
    // theatre and the pitch. Deterministic, so every session plants the same park.
    const golKey = Math.floor(33 / size) + ':' + Math.floor(-53 / size);
    const parkTrees = [], hash = (a, b) => { const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return h - Math.floor(h); };
    const wallDist = (x, z) => {
      let d = Infinity;
      for (let i = 0; i < GOLGHAR_PARK.length; i++) {
        const [ax, az] = GOLGHAR_PARK[i], [bx, bz] = GOLGHAR_PARK[(i + 1) % GOLGHAR_PARK.length], dx = bx - ax, dz = bz - az;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
        d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t));
      }
      return d;
    };
    const openGround = (x, z) => Math.hypot(x - 33, z + 53) < 37 || Math.hypot(x + 28.8, z + 91.2) < 19
      || Math.hypot(x - 15.5, z + 154) < 14 || (x < -52 && x > -86 && z > -50 && z < -27);
    const plant = (x, z, k) => {
      if (!inGolgharPark(x, z) || openGround(x, z) || (streetCls && streetCls(x, z, 2.6) >= 0)) return;
      if (parkTrees.some(([px, pz]) => Math.hypot(px - x, pz - z) < 6.5)) return;
      parkTrees.push([x, z, k]);
    };
    for (let i = 0; i < GOLGHAR_PARK.length; i++) {   // the row inside the wall
      const [ax, az] = GOLGHAR_PARK[i], [bx, bz] = GOLGHAR_PARK[(i + 1) % GOLGHAR_PARK.length], L = Math.hypot(bx - ax, bz - az);
      let nx = -(bz - az) / L, nz = (bx - ax) / L;
      const mx = (ax + bx) / 2, mz = (az + bz) / 2;
      if (!inGolgharPark(mx + nx * 3, mz + nz * 3)) { nx = -nx; nz = -nz; }
      for (let t = 4; t < L - 3; t += 7.5) plant(ax + (bx - ax) * t / L + nx * 3.6, az + (bz - az) * t / L + nz * 3.6, i * 50 + t);
    }
    for (let x = -88; x < 86; x += 8.5) for (let z = -186; z < -8; z += 8.5) {   // the lawns
      const h = hash(x, z), jx = x + (hash(z, x) - .5) * 5, jz = z + (h - .5) * 5;
      if (h < .58 && wallDist(jx, jz) > 6) plant(jx, jz, x * 7 + z);
    }
    for (const [gx, gz, k] of parkTrees) {
      const r = hash(k, 3.7), scale = .82 + r * .38, sp = r < .5 ? 0 : r < .78 ? 1 : 2;
      const matrix = new THREE.Matrix4().makeRotationY(hash(k, 9.1) * 6.283).scale(new THREE.Vector3(scale, scale, scale)).setPosition(gx, terrain.at(gx, gz) + .02, gz);
      const entry = [sp, ...matrix.elements, .88 + r * .06, .97, .82];
      if (forecourtTrees.has(golKey)) forecourtTrees.get(golKey).push(entry);
      else forecourtTrees.set(golKey, [entry]);
    }
    stats.golgharParkTrees = parkTrees.length;
    // Gandhi Maidan: the middle is open ground (maidanOpen drops the baked trees there); its old trees stand in a
    // band inside the boundary wall, a row 6 m in every 9 m and a broken second row behind it.
    const maidanRing = maidanOutline(land), maidanTrees = [];
    for (let i = 0; i < maidanRing.length; i++) {
      const [ax, az] = maidanRing[i], [bx, bz] = maidanRing[(i + 1) % maidanRing.length], L = Math.hypot(bx - ax, bz - az);
      if (L < 0.5) continue;
      let nx = -(bz - az) / L, nz = (bx - ax) / L;
      if (!maidanOpen(maidanRing, (ax + bx) / 2 + nx * 30, (az + bz) / 2 + nz * 30, 0)) { nx = -nx; nz = -nz; }
      for (let t = 0; t < L; t += 3) for (const [inset, keep] of [[6, 1], [12.5, .45]]) {
        const x = ax + (bx - ax) * t / L + nx * inset, z = az + (bz - az) * t / L + nz * inset, k = x * 3.1 + z * 7.7;
        if (hash(k, 1.3) > keep || !maidanOpen(maidanRing, x, z, inset - 2)) continue;
        if (Math.hypot(x + 137.1, z - 253.5) < 26 || (streetCls && streetCls(x, z, 2.6) >= 0)) continue;   // the Gandhi statue's plaza
        if (maidanTrees.some(([px, pz]) => Math.hypot(px - x, pz - z) < 8.5)) continue;
        maidanTrees.push([x, z, k]);
      }
    }
    for (const [gx, gz, k] of maidanTrees) {
      const r = hash(k, 5.3), scale = .9 + r * .4, sp = r < .45 ? 0 : r < .8 ? 1 : 2, key = Math.floor(gx / size) + ':' + Math.floor(gz / size);
      const matrix = new THREE.Matrix4().makeRotationY(hash(k, 2.9) * 6.283).scale(new THREE.Vector3(scale, scale, scale)).setPosition(gx, terrain.at(gx, gz) + .02, gz);
      const entry = [sp, ...matrix.elements, .88 + r * .06, .97, .82];
      if (forecourtTrees.has(key)) forecourtTrees.get(key).push(entry);
      else forecourtTrees.set(key, [entry]);
    }
    stats.gandhiMaidanTrees = maidanTrees.length;
    const { origin, scaleZ } = cityTransform;
    W.streetTiles.onInstall = (tile, records, foliage) => {
      if (foliage.length) {
        // Each row stores a species index followed by a column-major placement matrix.
        const plaza = forecourtTrees.get(tile.key);
        const nearTemple = Math.abs((tile.x + .5) * size - origin.x) < size &&
          Math.abs((tile.z + .5) * size - origin.z) < size;
        const outsidePaving = foliage.filter(row => !parkLandmarkPaving(row[13], row[15]) &&
          !(row[0] < 5 && (inGolgharPark(row[13], row[15]) || maidanOpen(maidanRing, row[13], row[15]))) &&
          !(nearTemple && templePlazaContains(row[13] - origin.x, (row[15] - origin.z) / scaleZ)));
        // The authored trees reuse the tile's existing impostor draw and near-LOD pool.
        if (plaza && foliage.some(row => row[0] < 5)) outsidePaving.push(...plaza);
        tile.removeTrees = trees.mount(outsidePaving);
        tile.removeShrubs = citySideBits.mountShrubs(outsidePaving.filter(row => row[0] === 5));
      }
      houses.addBuildings(records);
      const grid = new SpatialGrid(40);
      indexFootprints(records, grid); activeCollision.set(tile.key, grid);
      tile.colliders = addHouseColliders(W, records, index);
    };
    W.streetTiles.onDrop = (tile, records) => {
      tile.removeTrees?.(); tile.removeTrees = null;
      tile.removeShrubs?.(); tile.removeShrubs = null;
      houses.removeBuildings(records);
      activeCollision.delete(tile.key);
      const removed = new Set(tile.colliders);
      if (removed.size) {
        W.obbs = W.obbs.filter(o => !removed.has(o));
        for (const [k, cell] of W.grid) {
          if (!cell.some(o => removed.has(o))) continue;
          W.grid.set(k, cell.filter(o => !removed.has(o)));
        }
      }
      tile.colliders = null;
    };
  }
  W.near = (z) => W.grid.get(Math.floor(z / 20)) || [];
  Object.assign(stats, cityLandmarks(scene, W, { allB, index, land, terrain, courtModel, golgharModel, stupaModel }));   // real-city
  for (const [mx, , mz] of golambars.masts) W.addOBB(mx, mz, 0.8, 0.8, 0);   // the high-mast plinth

  // ---------- zones: real ghats and neighbourhoods ----------
  const places = osm.poi.places.filter((p) => /suburb|neighbourhood|quarter|locality/.test(p.k));
  const ghatNames = river.zones;   // [real-river] OSM ghats + the known ones missing from the extract
  // well-known landmarks name the area around them (markets, maidans, hospitals, colleges)
  const landmarks = osm.poi.pois.filter((p) => /market|maidan|chowk|hospital|college|university|park|stadium|mandir|masjid|gurudwara|church|museum|court|secretariat|bhawan|bhavan|golambar|\bmor\b|club/i.test(p.n) && p.n.length < 34);
  // the named arterial under the player (Bailey Road, Ashok Rajpath, Fraser Road...): 40 m cells of segments,
  // sticky while still on it so a cross street at a junction does not flicker the banner
  const ROAD_W = [17, 13], roadGrid = new Map(), rk = (a, b) => a * 100003 + b;
  for (const st of streets) {
    if (!st.name || st.cls > 1 || /ganga path|marine drive/i.test(st.name)) continue;
    const name = st.name.replace(/\s*\(.*?\)/g, '').replace(/\s+(flyover|underpass)$/i, '').trim(), half = ROAD_W[st.cls] / 2;
    for (let i = 0; i + 1 < st.pts.length; i++) {
      const [ax, az] = st.pts[i], [bx, bz] = st.pts[i + 1], seg = { ax, az, bx, bz, name, half };
      for (let gx = Math.floor(Math.min(ax, bx) / 40); gx <= Math.floor(Math.max(ax, bx) / 40); gx++)
        for (let gz = Math.floor(Math.min(az, bz) / 40); gz <= Math.floor(Math.max(az, bz) / 40); gz++) { const k = rk(gx, gz); if (!roadGrid.has(k)) roadGrid.set(k, []); roadGrid.get(k).push(seg); }
    }
  }
  const segDist = (s, x, z) => { const dx = s.bx - s.ax, dz = s.bz - s.az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / L2)); return Math.hypot(x - s.ax - dx * t, z - s.az - dz * t); };
  let onRoad = null;
  const roadAt = (x, z) => {
    let best = null, bd = Infinity, keep = false;
    for (let gx = Math.floor(x / 40) - 1; gx <= Math.floor(x / 40) + 1; gx++) for (let gz = Math.floor(z / 40) - 1; gz <= Math.floor(z / 40) + 1; gz++)
      for (const sg of roadGrid.get(rk(gx, gz)) || []) {
        const d = segDist(sg, x, z);
        if (sg.name === onRoad && d < sg.half + 9) keep = true;
        if (d < sg.half + 3 && d < bd) { bd = d; best = sg.name; }
      }
    return (onRoad = keep ? onRoad : best);
  };
  W.zoneAt = (z, x) => {
    let gb = null, gd = 420;
    for (const g of ghatNames) { const d = Math.hypot(g.x - x, g.z - z); if (d < gd) { gd = d; gb = g; } }
    if (gb) return gb.n;
    let lb = null, ld = 450;
    for (const p of landmarks) { const d = Math.hypot(p.x - x, p.z - z); if (d < ld) { ld = d; lb = p; } }
    const road = roadAt(x, z);
    if (road) return lb && ld < 260 ? `${road} · ${lb.n}` : road;
    if (lb) return lb.n;
    let pb = null, pd = 2600;
    for (const p of places) { const d = Math.hypot(p.x - x, p.z - z); if (d < pd) { pd = d; pb = p; } }
    return pb ? pb.n : index.about(x, z) > 1500 ? 'Patna' : 'JP Ganga Path';
  };

  // ---------- spawning ----------
  const findNamed = (name) => {
    const n = name.toLowerCase();
    return [...ghatNames, ...places, ...osm.poi.pois].find((p) => p.n.toLowerCase().includes(n));
  };
  W.poseAt = (x, z, lane = 1, shoulder = 0) => {
    const r = index.query(x, z, 5000, 0, {}) || index.query(x, z, 50000, -1, {});
    const c = r.c, i = Math.max(4, Math.min(c.n - 5, r.i));
    const off = LANES[lane] + shoulder;
    return { x: c.x[i] + c.nx[i] * off, y: c.elevation(i), z: c.z[i] + c.nz[i] * off, yaw: Math.atan2(c.tx[i], c.tz[i]) };
  };
  W.spawn = (params) => {
    const at = params.get('at'), s = Number(params.get('s'));
    if (Number.isFinite(s) && params.has('s')) { const i = Math.max(4, Math.min(eb.n - 5, Math.round(s / (eb.len / eb.n)))); return W.poseAt(eb.x[i], eb.z[i], 1, 3.1); }
    const p = at && findNamed(at);
    if (p) return W.poseAt(p.x, p.z, 1, 3.1);
    // real-roads: default spawn at the Digha end, on the eastbound shoulder, J.P. Setu crossing ahead
    { const i = Math.max(4, Math.min(eb.n - 5, Math.round(640 / (eb.len / eb.n)))); return W.poseAt(eb.x[i], eb.z[i], 1, 3.1); }
  };
  W.resetPose = (car) => {
    const r = index.query(car.x, car.z, 50000, -1, {});
    const c = r.c, i = Math.max(4, Math.min(c.n - 5, r.i)), off = LANES[1];
    car.x = c.x[i] + c.nx[i] * off; car.y = c.elevation(i); car.z = c.z[i] + c.nz[i] * off; car.yaw = Math.atan2(c.tx[i], c.tz[i]);
  };

  // ---------- traffic lanes (phase 3) ----------
  W.lanePaths = buildLanePaths(cws);
  W.bridgeRoutes = RB.routes();   // real-roads: J.P. Setu, Gandhi Setu, Atal Path through-routes
  if (osm.cityRoutes) {
    W.bridgeRoutes.push(...cityTrafficRoutes(osm.cityRoutes, W.terrainAt));
    W.baileyRoad = baileyRoad(W, RB.decks);
    W.cityStreetActivity = cityStreetActivity(W);
  }

  // ---------- minimap ----------
  const mapCanvas = document.createElement('canvas');
  {
    // land raster as an image whose pixel x axis = world x (north) and y axis = world z (east)
    const Lw = osm.land.w, Lh = osm.land.h, src = osm.land.img.data;
    mapCanvas.width = Lh; mapCanvas.height = Lw;
    const g = mapCanvas.getContext('2d'), id = g.createImageData(Lh, Lw);
    const COLS = [[43, 43, 48], [22, 56, 74], [120, 108, 82], [44, 64, 44], [47, 90, 44], [70, 96, 52], [52, 70, 44], [56, 56, 60], [46, 62, 46]];
    for (let r = 0; r < Lh; r++) for (let cI = 0; cI < Lw; cI++) {
      const cls = src[r * Lw + cI], col = COLS[cls] || COLS[0];
      const px = Lh - 1 - r, py = cI, o = (py * Lh + px) * 4;
      id.data[o] = col[0]; id.data[o + 1] = col[1]; id.data[o + 2] = col[2]; id.data[o + 3] = 255;
    }
    g.putImageData(id, 0, 0);
    river.paintMinimap(g, osm.land);   // [real-river]
  }
  const bGrid = new SpatialGrid(100);
  for (const b of allB) { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } bGrid.addBox(x0, z0, x1, z1, b); }
  const sGrid = new SpatialGrid(100);
  for (const s of streets) for (let i = 0; i + 1 < s.pts.length; i++) { const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1]; sGrid.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, s.cls]); }
  const mappedRoads = new SpatialGrid(100);
  for (const l of [...links, ...RB.decks]) for (let i = 1; i < l.p.length; i++) {
    const [ax, az] = l.p[i - 1], [bx, bz] = l.p[i];
    mappedRoads.addBox(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz), [ax, az, bx, bz, l.hw * 2]);
  }
  const mapByClass = [[], [], [], [], [], []], mapSeen = new Set(), mapQuery = {};
  W.drawMinimap = (g, S, px, pz, heading, traffic, parked) => {
    const sc = 0.6;
    g.save(); g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#2b2b30'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2); g.rotate(heading); g.scale(-sc, -sc); g.translate(-px, -pz);
    g.imageSmoothingEnabled = true;
    g.drawImage(mapCanvas, osm.land.x0, osm.land.z0, osm.land.x1 - osm.land.x0, osm.land.z1 - osm.land.z0);
    // one path per street class and one for all buildings: a stroke or fill per segment was most of the cost
    const reach = S / 2 / sc + 14;
    g.strokeStyle = '#4a4a50'; g.lineCap = 'round';
    for (const list of mapByClass) list.length = 0;
    mapSeen.clear();
    for (const seg of sGrid.around(px, pz, reach, mapSeen)) mapByClass[seg[4]].push(seg);
    mapByClass.forEach((list, cls) => {
      if (!list.length) return;
      g.lineWidth = STREET_WIDTHS[cls]; g.beginPath();
      for (const [ax, az, bx, bz] of list) { g.moveTo(ax, az); g.lineTo(bx, bz); }
      g.stroke();
    });
    g.fillStyle = '#3c3a40'; g.beginPath();
    mapSeen.clear();
    if (W.overview) {
      const r = W.overview.records;
      for (const i of W.overview.near(px,pz,reach,mapSeen)) {
        g.rect(r[i]/10, r[i+1]/10, (r[i+2]-r[i])/10, (r[i+3]-r[i+1])/10);
      }
    }
    else for (const b of bGrid.around(px, pz, reach, mapSeen)) {
      const pts = b.pts; g.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) g.lineTo(pts[k][0], pts[k][1]);
      g.closePath();
    }
    g.fill();
    g.strokeStyle = '#6a6d76'; g.lineWidth = CW_OUT - CW_IN;
    for (let ci = 0; ci < cws.length; ci++) {
      const c = cws[ci], r = index.query(px, pz, 400, ci, mapQuery); if (!r) continue;
      g.beginPath();
      for (let i = Math.max(0, r.i - 120), k = 0; i < Math.min(c.n, r.i + 120); i++, k++) { const off = (CW_IN + CW_OUT) / 2; const x = c.x[i] + c.nx[i] * off, z = c.z[i] + c.nz[i] * off; k ? g.lineTo(x, z) : g.moveTo(x, z); }
      g.stroke();
    }
    g.strokeStyle = '#5e6068';
    mapSeen.clear();
    for (const [ax, az, bx, bz, width] of mappedRoads.around(px, pz, reach, mapSeen)) {
      g.lineWidth = width; g.beginPath(); g.moveTo(ax, az); g.lineTo(bx, bz); g.stroke();
    }
    g.fillStyle = '#c9ab80'; for (const gz of ghatZones) { g.beginPath(); g.arc(gz.ex, gz.ez, 12, 0, Math.PI * 2); g.fill(); }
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
    // north marker (the Ganga is to the north)
    g.save(); g.translate(S / 2, S / 2); g.rotate(heading - Math.PI / 2);
    g.fillStyle = '#7fd0ff'; g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText('N · GANGA', 0, -S / 2 + 16);
    g.restore();
  };

  // [rx-ground] near-camera 3D grass, stones, brick bits, leaves and litter (ground-detail.js). The
  // near field asks: ground height, grass share of the ground splat, debris density, how urban the spot is.
  const gd = (() => {
    const q2 = {}, built = citySideBits.built;
    const sample = (x, z) => {
      const h = W.groundAt(x, z);
      const jx = x - cityTransform.origin.x, jz = (z - cityTransform.origin.z) / cityTransform.scaleZ;
      if (h < WATER_Y + 0.25 || W.playerHome?.pavedAt(x, z) || W.stationHome?.pavedAt(x, z) || forecourtContains(jx, jz, 1.1)) return [h, 0, 0, 0];
      if (jx > 40 && jx < 175 && jz > -90 && jz < 95 && streetLift(x, z) !== null) return [h, 0, 0, 0];
      const r = index.query(x, z, 60, -1, q2);
      if (r && r.c.b[r.i] !== 1) {
        const gap = r.c.gap[r.i], lo = gap > MEDIAN_MAX ? CW_IN - 0.5 : -gap - 0.3;
        if (r.u >= lo && r.u <= PARAPET + 0.15) return [h, 0, 0, 0];                          // deck and median
        if (r.c.dir === 1 && r.u > 0 && r.u < PARAPET + 23) return [h, 0, 0.12, 0];            // river-side stone pitching
        const t = r.u > 0 ? (r.u - PARAPET - 0.15) / (EMB * 2) : (lo - r.u) / (EMB * 2);
        if (t < 1) { const g = soilGrass(x, z, 1.6) * 1.8; return [h, g / (g + 0.8), 0.15, 0.3]; }   // earth slopes (share as in the splat)
      }
      if (river.ghatAt(x, z) !== null) return [h, 0, 0.1, 0.4];
      const fg = river.grassAt(x, z);
      if (fg >= 0) return [h, fg, 0.07, 0];                                                    // floodplain
      if (built(x, z)) return [h, 0, 0, 0];
      const g = terrainGrass(land, x, z);
      const nearHouse = built(x + 2.5, z) || built(x - 2.5, z) || built(x, z + 2.5) || built(x, z - 2.5);
      const nearStreet = streetCls(x, z, 3) >= 0;
      const deb = nearHouse ? 0.95 : nearStreet ? 0.6 : land.classAt(x, z) === 0 ? 0.22 : 0.1;
      return [h, nearHouse ? g * 0.4 : g, deb, nearHouse || nearStreet ? 1 : 0.6];
    };
    return buildGroundDetail(scene, { sample, quality, R: rng(4407) });
  })();
  stats.groundDetail = gd.stats;

  // ---------- per-frame ----------
  W.setNight = (n) => W.nightSet.forEach((f) => f(n));
  let gdT = 0, lastCam = null;
  W.update = (t, dt = 1 / 60) => { water.flow.value = t; river.update(t, lastCam); RB.update(t, dt); };   // [real-river] boats, real-roads trains
  W.treeFocus = (x, z) => trees?.focus(x, z);   // [rx-ground] nearest trees as real trunk + leaf-cluster canopy
  W.updateScenery = (camera, dt = 1 / 60) => { lastCam = camera; stream.update(camera.position); W.cityUpdate?.(camera); gd.update(camera, gdT += dt); };   // [rx-ground] gd
  stream.update(new THREE.Vector3(eb.x[0], 0, eb.z[0]), true);
  await groundSet().ready;   // [rx-ground] ground PBR arrays decoded before the first frame
  stats.buildMs = Math.round(performance.now() - t0);
  stats.phases = phases;
  stats.roadKm = +(eb.len / 1000).toFixed(2);
  console.info('[realmap]', JSON.stringify(stats));
  if (isUnifiedCity(new URLSearchParams(location.search))) {
    const {junctionDistrict} = await import('../junction-district.js');
    W.unifiedCity = true;
    const district = junctionDistrict(scene, quality, W, {deck:RB.deckMat,conc:concMat});
    W.prepareStationSpawn = district.prepareSpawn;
    const corridorZone = W.zoneAt;
    W.zoneAt = (z,x) => district.zoneAt(x,z) ?? corridorZone(z,x);
    onNight(n => district.setNight(n));
    const sim = W.update, walk = W.walkAt, bounds = W.bounds;
    const deck = W.deckAt;
    W.deckAt = (x,z,y) => district.deckAt(x,z,y) ?? deck(x,z,y);
    W.bounds = (x,z,r,foot,prevX,y=0) => district.contact(x,z,r,foot,y) ?? bounds(x,z,r,foot,prevX,y);
    W.update = (time,dt=1/60) => { sim(time,dt); district.simulate(dt,time); };
    W.walkAt = (x,z,y) => district.walkSurface(x,z,y) ?? walk(x,z,y);
    const update = W.updateScenery;
    W.updateScenery = (camera, dt, actor) => { update(camera, dt); district.update(camera, dt, actor); };
  }
  return W;
}
export { ring };

// Stand-ins for the crowd / roadside life systems (they are laid out for the compressed world).
// No crowd is laid out on the real map yet. People you drag out of vehicles still need to land,
// get up and run off, so they get their own avatars here.
export function noCrowd(scene, world) {
  const out = [];
  const crowd = {
    people: [], nearby: () => [], playerPunch: () => null,
    eject(x, z, y, ax, az, tpl, focus, flee = false) {
      const t = A.people[tpl] || A.people[0];
      if (!t || !scene) return null;
      const av = new Avatar(t); av.shadow(true);
      av.root.position.set(x, y, z); scene.add(av.root);
      const e = { av, x, z, y, ax, az, t: 0, flee, yaw: flee ? Math.atan2(ax, az) : Math.atan2(-ax, -az) };
      av.root.rotation.y = e.yaw; out.push(e); return e;
    },
    update(t, dt) {
      for (let i = out.length - 1; i >= 0; i--) {
        const e = out[i], av = e.av; e.t += dt;
        const down = e.flee ? 0 : 0.75, up = e.flee ? 0 : 1.5;
        if (e.t < down) {
          const k = Math.max(0, 1 - e.t / 0.6);   // thrown clear: slide out over the first moments
          e.x += e.ax * 2.4 * k * dt; e.z += e.az * 2.4 * k * dt;
          av.downPose('knock', e.t, dt);
        } else if (e.t < down + up) av.downPose('getup', e.t - down, dt);
        else {
          e.yaw = Math.atan2(e.ax, e.az);
          const v = 3.6;   // everyone who gets up runs for it
          e.x += e.ax * v * dt; e.z += e.az * v * dt;
          av.move(v, dt, 'idle', 'run');
        }
        e.y = world ? world.heightAt(e.x, e.z, e.y) : e.y;
        av.root.position.set(e.x, e.y, e.z); av.root.rotation.y = e.yaw;
        if (e.t > down + up + 9) { av.root.removeFromParent(); out.splice(i, 1); }
      }
      return [];
    },
  };
  return crowd;
}
export function noLife() {
  return { drift: [], threats: () => {}, update: () => {}, lastSmash: 0 };
}
