// Use the mapped carriageways and bridge decks as traffic paths in the real-map world.
import { rng } from '../core/geo.js';
import { localStreetTraffic, trimCovered } from './bailey-road.js';

export function adoptTraffic(traffic, world) {
  const R = rng(4242);
  const mainPaths = world.lanePaths, routes = world.bridgeRoutes || [];
  if (!mainPaths?.length || !traffic.paths) return;
  const nMain = mainPaths.length;
  const compactLanes = traffic.paths.filter(path => !path.open).length;
  traffic.paths.length = 0;
  traffic.paths.push(...mainPaths, ...routes);

  const wanted = routes.map(route => Math.max(3, Math.round(route.len / 320)));
  const pool = traffic.vehicles.filter(v => !v.parked && v.lane >= compactLanes);
  const mainVehicles = traffic.vehicles.filter(v => !v.parked && v.lane < compactLanes);
  const total = wanted.reduce((sum, count) => sum + count, 0);
  while (pool.length < Math.min(total, traffic.vehicles.length * 0.3) && mainVehicles.length) pool.push(mainVehicles.pop());
  const share = Math.min(1, pool.length / Math.max(1, total));
  let k = 0;
  routes.forEach((route, i) => {
    for (let j = 0; j < Math.max(2, Math.floor(wanted[i] * share)) && k < pool.length; j++) pool[k++].lane = nMain + i;
  });
  for (const v of [...mainVehicles, ...pool.slice(k)]) {
    v.lane = v.lane % compactLanes + (R() < 0.5 ? 0 : nMain / 2);
  }

  for (const v of traffic.vehicles) {
    if (v.parked) continue;
    if (v.active) traffic.unindex(v);
    v.active = false; v.plan = null; v.lat = 0; v.sig = 0; v.change = 1;
    v.s = R() * traffic.paths[v.lane].len;
  }
  const { lanes: local, trimmed } = trimCovered([...(world.baileyRoad?.routes ?? []), ...(world.cityStreetActivity?.routes ?? [])],
    traffic.paths.concat((world.baileyRoad?.routes ?? []), (world.cityStreetActivity?.routes ?? []).filter(lane => !lane.general)));
  traffic.stats.trimmedLocal = trimmed;
  const firstLocal = traffic.paths.length;
  traffic.paths.push(...local);
  traffic.byLane = traffic.paths.map(() => []);
  traffic.stats.zones = 0;
  traffic.buildZones();

  // lane-change gap check on the target lane's real line (traffic.js assumes the straight compact road)
  traffic.laneClear = function (v, nl, obstacles, squeeze = false) {
    const np = this.paths[nl], path = this.paths[v.lane]; if (!np) return false;
    const o = np.sample(np.nearest(v.x, v.z, v.s * np.len / path.len, 500), this._lcq ||= {});
    const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
    const check = (b) => {
      if (b === v || Math.abs((b.y || 0) - (v.y || 0)) > 2.5) return false;
      const dx = b.x - o.x, dz = b.z - o.z;
      if (Math.abs(dx * fz - dz * fx) > 2.2) return false;
      const d = (b.x - v.x) * fx + (b.z - v.z) * fz;
      return squeeze ? d > -5 - (b.speed || 0) * 0.8 && d < 9 : d > -14 && d < 22;
    };
    const near = this.near(o.x, o.z, 24, this._lcNear ||= []);
    for (let i = 0; i < near.length; i++) if (check(near[i])) return false;
    for (let i = 0; i < obstacles.length; i++) if (check(obstacles[i])) return false;
    return true;
  };
  // same as Traffic.changeLane with a search window wide enough for two mapped lanes of slightly different length
  traffic.changeLane = function (v, nl, ds) {
    const path = this.paths[v.lane], np = this.paths[nl];
    const aheadX = v.x + Math.sin(v.pyaw) * ds, aheadZ = v.z + Math.cos(v.pyaw) * ds;
    const anchor = np.nearest(aheadX, aheadZ, v.s * np.len / path.len, 500);
    const at = np.sample(anchor, this._laneSample ||= {});
    const remainder = (aheadX - at.x) * Math.sin(at.yaw) + (aheadZ - at.z) * Math.cos(at.yaw);
    const ns = np.wrap(anchor + remainder);
    const q = np.sample(ns, this._laneQ ||= {});
    const c = Math.cos(q.yaw), s = Math.sin(q.yaw);
    v.lat = (aheadX - q.x) * c - (aheadZ - q.z) * s - v.latOff;
    v.change = 0;
    v.lane = nl; v.s = ns;
  };

  for (const v of traffic.vehicles) if (!v.parked) traffic.tryRespawn(v, null, []);
  // the carriageway lanes keep their traffic within sight of the player; side routes stay spread out
  traffic.bubble = { lanes: nMain, reach: 1500, away: 330, near: 330, s: [] };
  if (local.length && traffic.vehicles.length) traffic.local = localStreetTraffic(traffic, world, local, firstLocal);
  traffic.routeStats = routes.map((r, i) => ({ name: r.name, km: +(r.len / 1000).toFixed(2), vehicles: traffic.vehicles.filter((v) => v.lane === nMain + i).length }));
}
