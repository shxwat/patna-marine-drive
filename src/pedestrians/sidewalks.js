import { rng } from '../core/geo.js';
import { ring, streetKey } from '../realmap/data.js';
import { FOOTPATH, STREET_WIDTHS, roadFrame } from '../realmap/network.js';

const CELL = 72;
const quantize = (x, z) => [Math.floor(x / CELL), Math.floor(z / CELL)];
const cellKey = (x, z) => x + ':' + z;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const heading = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);

function projection(a, b, x, z) {
  const dx = b.x - a.x, dz = b.z - a.z;
  return clamp(((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1), 0, 1);
}

function index(map, x, z, item) {
  const key = cellKey(x, z);
  if (!map.has(key)) map.set(key, []);
  map.get(key).push(item);
}

function indexSegment(map, a, b, padding, item) {
  const [x0, z0] = quantize(Math.min(a.x, b.x) - padding, Math.min(a.z, b.z) - padding);
  const [x1, z1] = quantize(Math.max(a.x, b.x) + padding, Math.max(a.z, b.z) + padding);
  for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) index(map, x, z, item);
}

// Check a corridor covering the whole crossing and the vehicle's travel over the clearance window.
// It uses ground-level traffic and the player's vehicle via the existing simulation inputs.
export function clearCrossing(from, to, pace, vehicles) {
  const length = distance(from, to);
  const ux = (to.x - from.x) / length, uz = (to.z - from.z) / length;
  const seconds = length / Math.max(1, pace) + 1.25;
  for (const v of vehicles) {
    if (Math.abs(v.y - from.y) > 1.35) continue;
    const vx = v.vx ?? Math.sin(v.yaw) * (v.speed || 0);
    const vz = v.vz ?? Math.cos(v.yaw) * (v.speed || 0);
    const vehicleRadius = Math.hypot((v.dims?.L || 4) * .5, (v.dims?.W || 2) * .5) + .45;
    const x = v.x - from.x, z = v.z - from.z;
    const along = x * ux + z * uz, side = x * uz - z * ux;
    const da = vx * ux + vz * uz, ds = vx * uz - vz * ux;
    const start = Math.max(0, Math.min((-.9 - side - vehicleRadius) / (ds || 1), (.9 - side + vehicleRadius) / (ds || 1)));
    const end = Math.min(seconds, Math.max((-.9 - side - vehicleRadius) / (ds || 1), (.9 - side + vehicleRadius) / (ds || 1)));
    if (Math.abs(ds) < .04) {
      if (Math.abs(side) > .9 + vehicleRadius) continue;
      const projected = along + da * seconds;
      if (Math.min(along, projected) <= length + vehicleRadius && Math.max(along, projected) >= -vehicleRadius) return false;
    } else if (start <= end) {
      const a = along + da * start, b = along + da * end;
      if (Math.min(a, b) <= length + vehicleRadius && Math.max(a, b) >= -vehicleRadius) return false;
    }
  }
  return true;
}

export class SidewalkCrowd {
  constructor(world) {
    this.world = world;
    this.points = new Map();
    this.roads = new Map();
    this.cells = new Map();
    this.vehicles = [];
    const osm = world.osm;
    if (!osm?.streets || !world.walkAt || !osm.streetMesh) return;
    const covered = new Set(osm.road.links.map(link => link.streetKey).filter(Boolean));
    for (const [cls, bridge, flat] of osm.streets) {
      if (bridge || cls === 5 || covered.has(streetKey(flat))) continue;
      const polyline = ring(flat), frames = roadFrame(polyline);
      const width = STREET_WIDTHS[cls] / 2, pavement = FOOTPATH[cls];
      for (let j = 1; j < polyline.length; j++) {
        const a = { x: polyline[j - 1][0], z: polyline[j - 1][1] };
        const b = { x: polyline[j][0], z: polyline[j][1] };
        if (distance(a, b) < .25) continue;
        indexSegment(this.roads, a, b, width + .1, { a, b, width, cls });
      }
      if (!pavement) continue;
      for (const side of [-1, 1]) {
        const offset = side * (width + pavement * .58);
        const line = polyline.map(([x, z], i) => ({ x: x + frames[i][0] * offset, z: z + frames[i][1] * offset }));
        let prev;
        for (let j = 1; j < line.length; j++) {
          const a = line[j - 1], b = line[j], length = distance(a, b);
          const steps = Math.max(1, Math.ceil(length / 2.6));
          for (let i = j === 1 ? 0 : 1; i <= steps; i++) {
            const u = i / steps, node = { x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, side };
            if (prev) { node.prev = prev; prev.next = node; }
            index(this.points, ...quantize(node.x, node.z), node);
            prev = node;
          }
        }
      }
    }
    this.destinations = new Map();
    for (const poi of osm.poi?.pois || []) {
      const role = poi.v === 'police' ? 'police' : /college|university|school/.test(poi.v) ? 'student'
        : poi.k === 'office' || poi.v === 'bank' ? 'office'
        : poi.k === 'shop' || /cafe|restaurant|marketplace|fast_food/.test(poi.v) ? 'shop' : null;
      if (role) indexSegment(this.destinations, poi, poi, 40, { ...poi, role });
    }
  }

  walksHere(x, z) {
    const w = this.world;
    const base = w.groundAt(x, z);
    return w.walkAt(x, z, base) - w.heightAt(x, z, base) > .09 && !w.inHouse?.(x, z, .26);
  }

  usable(node) {
    if (node.ok === undefined) node.ok = this.walksHere(node.x, node.z);
    return node.ok;
  }

  roadAt(x, z) {
    const list = this.roads.get(cellKey(...quantize(x, z))) || [];
    return list.find(({ a, b, width }) => {
      const u = projection(a, b, x, z);
      return Math.hypot(a.x + (b.x - a.x) * u - x, a.z + (b.z - a.z) * u - z) < width - .12;
    });
  }

  crossing(node, side) {
    // A raised footpath interrupted by a through side street can be crossed at its
    // mouth. Arterials, elevated roads, junction interiors and unmapped gaps are excluded.
    const first = node[side];
    if (!first) return null;
    let far = first, length = distance(node, far);
    while (!this.usable(far) && far[side] && length < 12) { far = far[side]; length = distance(node, far); }
    if (length < 4 || length > 12 || !this.usable(far)) return null;
    const x = (node.x + far.x) * .5, z = (node.z + far.z) * .5;
    const road = this.roadAt(x, z);
    if (!road || road.cls < 3) return null;
    const ax = road.b.x - road.a.x, az = road.b.z - road.a.z;
    if (Math.abs((far.x - node.x) * ax + (far.z - node.z) * az) > length * Math.hypot(ax, az) * .56) return null;
    for (const mix of [.25, .5, .75]) {
      const px = node.x + (far.x - node.x) * mix, pz = node.z + (far.z - node.z) * mix;
      const surface = this.roadAt(px, pz);
      if (surface && surface.cls < 3 || this.world.inHouse?.(px, pz, .25)) return null;
    }
    const from = { x: node.x, z: node.z, y: this.height(node.x, node.z) };
    const to = { x: far.x, z: far.z, y: this.height(far.x, far.z) };
    if (Math.abs(from.y - to.y) > .6) return null;
    return { from, to, target: far, side, yaw: heading(node, far) };
  }

  height(x, z, y) { return this.world.walkAt(x, z, y ?? this.world.groundAt(x, z)); }

  stream(crowd, focus) {
    const [gx, gz] = quantize(focus.x, focus.z);
    for (const [key, cell] of this.cells) {
      if (Math.max(Math.abs(cell.x - gx), Math.abs(cell.z - gz)) <= 3) continue;
      const keep = (p) => p.chunk !== key;
      crowd.people = crowd.people.filter(keep);
      crowd.away = crowd.away.filter(keep);
      crowd.groups = crowd.groups.filter(keep);
      this.cells.delete(key);
    }
    const radius = crowd.quality.low || (crowd.quality.budget || 0) >= 2 ? 1 : 2;
    const cells = [];
    for (let x = gx - radius; x <= gx + radius; x++) for (let z = gz - radius; z <= gz + radius; z++) {
      const key = 'sidewalk:' + cellKey(x, z);
      if (!this.cells.has(key) && this.points.has(cellKey(x, z))) cells.push({ key, x, z });
    }
    cells.sort((a, b) => Math.hypot(a.x - gx, a.z - gz) - Math.hypot(b.x - gx, b.z - gz));
    for (const cell of cells.slice(0, 3)) this.spawn(crowd, cell);
  }

  spawn(crowd, { key, x, z }) {
    this.cells.set(key, { x, z });
    const R = rng((x * 73856093) ^ (z * 19349663) ^ 23917);
    const spots = this.points.get(cellKey(x, z));
    const places = this.destinations.get(cellKey(x, z)) || [];
    const count = Math.min(places.length ? 10 : 6, Math.ceil(spots.length / 5));
    const assigned = [];
    for (let i = 0; i < count * 3 && assigned.length < count; i++) {
      const node = spots[Math.floor(R() * spots.length)];
      if (!this.usable(node) || !node.prev || !node.next || assigned.some(p => distance(p, node) < 1.4)) continue;
      const next = R() < .5 ? 'prev' : 'next';
      const poi = places.find(place => distance(place, node) < (place.role === 'police' ? 30 : 18));
      const look = poi?.role === 'shop' ? heading(node, poi) : heading(node, node[next]);
      const role = poi?.role === 'police' && R() < .32 ? 'police' : poi?.role === 'student' && R() < .64 ? 'student'
        : poi?.role === 'office' && R() < .57 ? 'office' : undefined;
      const p = { x: node.x, z: node.z, y: this.height(node.x, node.z), yaw: look, look, role, v: 1.03 + R() * .52,
        zone: 'sidewalk', ar: 'city', cityWalk: true, chunk: key, sidewalk: node, footward: next, mode: 'stand', path: [], spd: 0, hp: 3,
        shop: poi?.role === 'shop' ? poi : null, timer: .3 + R() * (poi?.role === 'shop' ? 12 : 3) };
      if (R() < .17) p.act = 'phoneI';
      crowd.initPerson(p);
      assigned.push(p);
    }
    const shoppers = assigned.filter(p => p.shop);
    for (const p of shoppers) {
      if (p.mate) continue;
      const mate = shoppers.find(q => q !== p && !q.mate && q.shop === p.shop && distance(q, p) < 4);
      if (!mate) continue;
      p.mate = mate; mate.mate = p;
      p.chat = true; p.ct = 2 + R() * 2; p.spk = true; p.act = 'talk';
      mate.look = heading(mate, p);
    }
    crowd.people.push(...assigned);
    if (assigned.length) crowd.envFresh = true;
  }

  decide(person, { go, stand }, random) {
    const from = person.sidewalk;
    person.streetCrossing = null;
    const side = person.footward;
    // When a diversion or a horn interrupts the route, walk back to the last safe path node.
    if (distance(person, from) > 4) {
      if (distance(person, from) < 11) go([from]);
      else stand(2, 4, heading(person, from));
      return;
    }
    const path = [];
    let current = from;
    for (let i = 0, steps = 5 + Math.floor(random() * 10); i < steps; i++) {
      const next = current[side];
      if (!next || !this.usable(next) || !this.walksHere((next.x + current.x) * .5, (next.z + current.z) * .5)) break;
      path.push(next);
      current = next;
    }
    if (path.length) { person.act = 'idle'; go(path); return; }
    const cross = this.crossing(from, side);
    if (cross && distance(person, from) < .85) {
      person.streetCrossing = cross;
      person.mode = 'crossWait'; person.timer = .35 + random();
      return;
    }
    person.footward = side === 'next' ? 'prev' : 'next';
    stand(1.2, person.shop ? 14 : 4, person.shop ? heading(person, person.shop) : person.yaw);
    person.act = random() < .28 ? 'phoneI' : person.chat ? 'talk' : 'idle';
  }

  exitRoute(person, x, z) {
    const start = person.sidewalk;
    const path = [];
    let node = start;
    const side = !start.prev || start.next && distance(start.next, { x, z }) > distance(start.prev, { x, z }) ? 'next' : 'prev';
    for (let i = 0; i < 12 && node[side] && this.usable(node[side]); i++) {
      const next = node[side];
      if (!this.walksHere((next.x + node.x) * .5, (next.z + node.z) * .5)) break;
      path.push(next);
      node = next;
    }
    return path;
  }

  reach(person, target) {
    if (target === person.sidewalk.prev || target === person.sidewalk.next) person.sidewalk = target;
  }

  updateCrossing(person, dt, t, traffic, parked, threats) {
    const { from, to, target, yaw } = person.streetCrossing;
    if (person.mode === 'crossWait') {
      person.head = Math.sin(t * 2.3 + person.ph * 5) * .82;
      person.timer -= dt;
      if (person.timer <= 0) {
        const vehicles = traffic.near((from.x + to.x) * .5, (from.z + to.z) * .5, 125, this.vehicles);
        for (const v of parked) vehicles.push(v);
        for (const v of threats) if (v.player) vehicles.push(v);
        if (clearCrossing(from, to, 1.35, vehicles)) {
          person.mode = 'crossing';
          person.act = 'idle';
        }
        person.timer = .75 + person.ph;
      }
      return [yaw, 0];
    }
    if (distance(person, to) < .48) {
      person.sidewalk = target; person.streetCrossing = null;
      person.mode = 'stand'; person.timer = .45 + person.ph;
      person.look = heading(to, target[person.footward] || from); person.head = 0;
      return [person.look, 0];
    }
    person.head = Math.sin(t * 1.6 + person.ph * 5) * .38;
    return [heading(person, to), 1.55];
  }

  constrain(person) {
    if (!['walk', 'stand', 'crossWait'].includes(person.mode) || this.walksHere(person.x, person.z)) return;
    const from = person.sidewalk, to = person.path[0] || from;
    const u = projection(from, to, person.x, person.z);
    person.x = from.x + (to.x - from.x) * u;
    person.z = from.z + (to.z - from.z) * u;
    if (!this.walksHere(person.x, person.z)) { person.x = from.x; person.z = from.z; }
  }
}
