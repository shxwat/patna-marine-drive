import { A } from '../../src/core/assets.js';
import { rng } from '../../src/core/geo.js';
import { cityTransform } from '../../src/locations/patna-junction/geo.js';
import { SpatialGrid } from '../../src/realmap/city.js';
import { STREET_WIDTHS } from '../../src/realmap/network.js';
import { pointIn } from '../../src/realmap/houses.js';

const MIXED_TRAFFIC = ['Auto', 'Erick', 'Motorbike_02', 'Alto', 'Auto', 'Swift', 'Motorbike_02', 'Erick', 'Ertiga', 'Motorbike_02', 'Auto', 'Bus', 'Baleno'];
const LOCAL_TRAFFIC = MIXED_TRAFFIC.filter((name) => name !== 'Bus');
const HIGHWAY_TRAFFIC = ['Swift', 'Motorbike_02', 'Alto', 'Ertiga', 'Motorbike_02', 'Innova', 'Bus', 'Baleno', 'Brezza', 'Swift', 'Truck'];
const BODY_PAINT = [0xf2f2ee, 0x9d9e9e, 0x292b35, 0xcdc9be, 0x413e3b, 0x6c292a, 0x27394b];

export function stageTraffic(city, junction) {
  const random = rng(4417);
  const { x: ox, z: oz } = cityTransform.origin;
  const oy = city.terrainAt(ox, oz);
  const cars = [], occupancy = new SpatialGrid(12), stationBuildings = new SpatialGrid(25);
  for (const { pts } of junction.allB) {
    const x = pts.map(p => p[0]), z = pts.map(p => p[1]);
    stationBuildings.addBox(Math.min(...x), Math.min(...z), Math.max(...x), Math.max(...z), pts);
  }
  function park(vehicle, station) {
    const { x, y, z, yaw, variant } = vehicle;
    const model = A.veh[variant];
    if (!model) return;
    const radius = model.L / 2 + 0.18;
    const ground = station || y < city.terrainAt(x + ox, z + oz) - oy + 1.5;
    if (ground) {
      const points = [[x, z]];
      const sin = Math.sin(yaw), cos = Math.cos(yaw);
      for (const [a, b] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
        const u = a * model.W / 2, v = b * model.L / 2;
        points.push([x + u * cos + v * sin, z - u * sin + v * cos]);
      }
      if (points.some(([px, pz]) =>
        (station
          ? [...stationBuildings.around(px, pz, 1)].some(poly => pointIn(poly, px, pz))
          : city.overview?.contains(px + ox, pz + oz, 0.06)))) return;
    }
    // Compare parallel and angled vehicles by oriented footprint, allowing opposite traffic lanes.
    const car = { ...vehicle, radius, width: model.W / 2 + 0.12, length: radius };
    if ([...occupancy.around(x, z, radius + 7)].some(other =>
      Math.abs(y - other.y) < 2 && overlaps(car, other))) return;
    occupancy.addBox(x - radius, z - radius, x + radius, z + radius, car);
    cars.push(vehicle);
  }
  for (const parked of junction.parked) park(parked, true);
  const parkedCount = cars.length;
  const pick = (fleet, x, y, z, yaw) => {
    const model = fleet[Math.floor(random() * fleet.length)];
    const variant = A.veh[model] ? model : 'Swift';
    const col = /Auto|Erick|Bus|Truck/.test(variant) ? undefined
      : BODY_PAINT[Math.floor(random() * BODY_PAINT.length)];
    park({ x: x - ox, y: y - oy, z: z - oz, yaw, variant, col }, false);
  };
  for (const lane of [...city.lanePaths, ...city.bridgeRoutes, ...(city.baileyRoad?.routes ?? [])]) {
    const isBailey = /bailey/i.test(lane.name);
    const highway = !!lane.mainline || /setu|bidupur|atal path/i.test(lane.name);
    const spacing = isBailey ? 19 : highway ? 68 : 33;
    for (let s = 10 + spacing * random(); s < lane.len - 16; s += spacing * (0.8 + random() * 0.4)) {
      const { x, y, z, yaw } = lane.sample(s, {});
      if (!lane.straight(s) && !isBailey) continue;
      pick(highway ? HIGHWAY_TRAFFIC : MIXED_TRAFFIC, x, y + 0.04, z, yaw);
    }
  }
  for (const street of city.streets) {
    if (street.cls > 2 || street.br) continue;
    const setback = Math.min(2.05, STREET_WIDTHS[street.cls] * 0.22);
    let remaining = 20 + random() * 30;
    for (let i = 1; i < street.pts.length; i++) {
      const [ax, az] = street.pts[i - 1], [bx, bz] = street.pts[i];
      const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      for (; remaining + 9 < length; remaining += 52 + random() * 52) {
        const dir = random() < 0.5 ? -1 : 1;
        const x = ax + (dx * remaining + dz * setback * dir) / length;
        const z = az + (dz * remaining - dx * setback * dir) / length;
        if (city.offRoad(x, z) || city.landClassAt(x, z) === 1) continue;
        pick(street.cls === 0 ? MIXED_TRAFFIC : LOCAL_TRAFFIC, x, city.terrainAt(x, z) + 0.05, z, Math.atan2(dx * dir, dz * dir));
      }
      remaining = Math.max(9, remaining - length);
    }
  }
  return { cars, parkedCount };
}

function overlaps(a, b) {
  const deltaX = b.x - a.x, deltaZ = b.z - a.z;
  if (Math.hypot(deltaX, deltaZ) > a.radius + b.radius + 1) return false;
  for (const orientation of [a, b]) {
    for (const yaw of [orientation.yaw, orientation.yaw + Math.PI / 2]) {
      const distance = Math.abs(deltaX * Math.sin(yaw) + deltaZ * Math.cos(yaw));
      const extent = (car) => car.length * Math.abs(Math.cos(yaw - car.yaw))
        + car.width * Math.abs(Math.sin(yaw - car.yaw));
      if (distance >= extent(a) + extent(b)) return false;
    }
  }
  return true;
}
