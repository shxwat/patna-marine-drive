// Nehru Path traffic follows the baked OSM centerlines and the renderer's deck elevations.
// Some through lanes and surface connectors have missing or inconsistent OSM names.
import { rng } from '../core/geo.js';
import { SpatialGrid } from './city.js';
import { OpenLane, polyPoints } from './lanes.js';
import { roadFrame, streetWidth } from './network.js';

const joins = [
  [[-1017.2, -998.5], [-1180.8, -1724.5]], // westbound through carriageway past the High Court
  [[-1180.8, -1724.5], [-1330.1, -2037.6]],
  [[-1330.1, -2037.6], [-1347.8, -2073.3]],
  [[-1573.3, -2509.7], [-1484.5, -2368.5]], // west approach to Lohia Path Chakra
  [[-1484.5, -2368.5], [-1480.7, -2362.2]],
  [[-1496.6, -2356.3], [-1501.1, -2363.8]],
  [[-1501.1, -2363.8], [-1585.2, -2499.8]],
];
const service = [
  [[-1347.8, -2073.3], [-1374.3, -2243.8]], // surface exit toward the canal underpass
  [[-1374.3, -2243.8], [-1342.9, -2267.2]],
  [[-1480.7, -2362.2], [-1436.8, -2220.4]], // turn toward Serpentine Road below the deck
  [[-1436.8, -2220.4], [-1605.9, -1781.3]],
];
const pointKey = ([x, z]) => `${Math.round(x * 10)}:${Math.round(z * 10)}`;
const wayKey = ([a, b]) => pointKey(a) + '/' + pointKey(b);

// Keep lane chains on mapped endpoints and separate at changes in elevation.
function appendRuns(routes, pieces, name, localSpeed, offsets) {
  const used = new Set();
  const byStart = new Map(pieces.map(piece => [pointKey(piece.ends[0]), piece]));
  const next = piece => {
    const following = byStart.get(pointKey(piece.ends[1]));
    if (!following || Math.abs(piece.points.at(-1)[2] - following.points[0][2]) > .75) return;
    const [x, z] = piece.points.at(-1), [ax, az] = piece.points.at(-2), [bx, bz] = following.points[1];
    const turn = (x - ax) * (bx - x) + (z - az) * (bz - z);
    if (turn > -0.35 * Math.hypot(x - ax, z - az) * Math.hypot(bx - x, bz - z)) return following;
  };
  const incoming = new Set(pieces.map(next));
  for (const first of [...pieces.filter(p => !incoming.has(p)), ...pieces]) {
    if (used.has(first)) continue;
    const points = [];
    for (let piece = first; piece && !used.has(piece); piece = next(piece)) {
      used.add(piece);
      points.push(...piece.points.slice(points.length ? 1 : 0));
    }
    if (points.length < 2) continue;
    const frame = roadFrame(points);
    for (const offset of offsets) {
      const line = points.map(([x, z, y], i) => [x - frame[i][0] * offset, z - frame[i][1] * offset, y]);
      const lane = new OpenLane(line, name, false);
      if (lane.len < 65) continue;
      lane.localSpeed = localSpeed;
      lane.parallel = first;
      lane.curbLane = offset > 0;
      routes.push(lane);
    }
  }
}

export function baileyRoad(world, decks) {
  const roads = [], footways = [], keyMap = new Map();
  const connections = new Set([...joins, ...service].map(wayKey));
  for (const st of world.streets) {
    if (st.br || st.cls > 1 || st.pts.length < 2) continue;
    const ends = [st.pts[0], st.pts.at(-1)];
    if (pointKey(ends[0]) === pointKey(ends[1])) continue;
    const named = /^Bailey Road/i.test(st.name || ''), key = wayKey(ends);
    if (!named && !connections.has(key)) continue;
    const way = { ...st, ends, points: st.pts.map(([x, z]) => [x, z, world.terrainAt(x, z) + .045]) };
    keyMap.set(key, way);
    if (named) {
      roads.push(way);
      if (!/flyover/i.test(st.name)) footways.push(way);
    }
  }
  if (!roads.length) return null;
  for (const ends of joins) {
    const road = keyMap.get(wayKey(ends));
    if (road) { roads.push(road); footways.push(road); }
  }
  const spurs = service.map(ends => keyMap.get(wayKey(ends))).filter(Boolean);
  for (const road of spurs) footways.push(road);
  for (const deck of decks) if (/^Bailey Road Flyover$/i.test(deck.name) && deck.oneway) {
    roads.push({ ends: [deck.p[0], deck.p.at(-1)], points: polyPoints(deck, 0, deck.len) });
  }

  const routes = [];
  appendRuns(routes, roads, 'Bailey Road through', 9.7, [1.85, -1.85]);
  appendRuns(routes, spurs, 'Bailey Road surface', 7.2, [1.1]);
  return { routes, footways };
}

const CITY_CORRIDORS = [
  [/^ashok raj\s*path/i, 'Ashok Rajpath', 6.1],
  [/^fraser road/i, 'Fraser Road', 6.8],
  [/^(east |west )?boring (canal road|road$|patliputra road)/i, 'Boring Road', 7.2],
  [/^exhibition road/i, 'Exhibition Road', 6.5],
  [/^dak bung/i, 'Dak Bunglow Road', 6.4],
  [/^buddha marg/i, 'Buddha Marg', 7.3],
  [/^rajendra path/i, 'Rajendra Path', 6.1],
  [/^station road/i, 'Station Road', 5.3],
  [/^kankarbagh( main)? road/i, 'Kankarbagh Main Road', 7],
];

export function cityStreetActivity(world) {
  const routes = [], footways = [];
  for (const [pattern, name, speed] of CITY_CORRIDORS) {
    const pieces = [];
    for (const street of world.streets) {
      if (street.br || street.cls > 2 || street.pts.length < 2 || !pattern.test(street.name || '')) continue;
      const [first, last] = [street.pts[0], street.pts.at(-1)];
      if (pointKey(first) === pointKey(last)) continue;
      pieces.push({
        ends: [first, last],
        points: street.pts.map(([x, z]) => [x, z, world.terrainAt(x, z) + 0.045]),
      });
      footways.push(street);
    }
    // Packed streets retain source way order. Follow that order and stay left of the centreline.
    appendRuns(routes, pieces, name, speed, [1.55]);
  }
  // Every other main street (trunk, primary, secondary) carries borrowed local traffic too, both ways (the bake has
  // no oneway tags; Patna's main streets are two-way), on the left half of its real carriageway. Without these the
  // city off the named corridors had no moving traffic at all.
  const named = new Set(footways), groups = new Map();
  for (const street of world.streets) {
    if (street.br || street.cls > 2 || street.pts.length < 2 || named.has(street)) continue;
    if (Bailey.test(street.name || '')) continue;
    const [first, last] = [street.pts[0], street.pts.at(-1)];
    if (pointKey(first) === pointKey(last)) continue;
    const key = street.cls + '|' + (street.name || '');
    if (!groups.has(key)) groups.set(key, { cls: street.cls, name: street.name || '', width: [], fwd: [], back: [] });
    const g = groups.get(key), points = street.pts.map(([x, z]) => [x, z, world.terrainAt(x, z) + 0.045]);
    g.width.push(streetWidth(street));
    g.fwd.push({ ends: [first, last], points });
    g.back.push({ ends: [last, first], points: points.slice().reverse() });
  }
  for (const g of groups.values()) {
    const width = g.width.reduce((a, b) => a + b, 0) / g.width.length;
    const offset = Math.min(2.6, Math.max(1.2, width / 4)), speed = [8.5, 7.2, 6.2][g.cls];
    const label = g.name || ['City arterial', 'City street', 'City street'][g.cls];
    appendRuns(routes, g.fwd, label, speed, [offset]);
    appendRuns(routes, g.back, label, speed, [offset]);
  }
  return { routes, footways };
}
const Bailey = /^Bailey Road/i;

const MIX = ['bike', 'auto', 'bike', 'hatch', 'auto', 'bike', 'sedan', 'bike', 'hatch'];
const COMPACT = /^(Swift|Baleno|Alto|Creta|Brezza)$/;
const REACH = 170, BEHIND = 150, AHEAD = 200;

// Borrow from the existing simulations and render batches only while the player is on this corridor.
export function localStreetTraffic(traffic, W, routes, firstLane) {
  const index = new SpatialGrid(110), nearby = new Set(), borrowed = new Map(), windows = new Map();
  const R = rng(19241), cap = traffic.quality.low ? 30 : 72;
  for (let i = 0; i < routes.length; i++) {
    const lane = routes[i], id = firstLane + i;
    for (let j = 0; j < lane.n; j += 40) index.addBox(lane.x[j], lane.z[j], lane.x[j], lane.z[j], id);
  }
  const eligible = traffic.vehicles.filter(v => !v.parked && v.lane < traffic.bubble.lanes &&
    (v.type === 'bike' || v.type === 'auto' || COMPACT.test(v.variant)));
  let due = 0, mix = 0, lastX, lastZ;

  const release = (v, home) => {
    traffic.hide(v);
    v.lane = home.lane; v.latOff = home.offset; v.latBase = home.base;
    v.respawn = 0.3 + R();
    borrowed.delete(v);
  };
  return {
    windows,
    clearAt: (v) => {
      // Check the footprint at the nose, centre and tail, keeping lower and elevated lanes separate.
      const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
      for (const axle of [-0.43, 0, 0.43]) {
        const x = v.x + fx * axle * v.dims.L, z = v.z + fz * axle * v.dims.L;
        if (W.audioBlockedAt(x, v.y + .65, z) || W.bounds(x, z, v.dims.W * .48, false, x, v.y)) return false;
      }
      return true;
    },
    update(focus, obstacles) {
      if (traffic.age < due) return;
      due = traffic.age + .28;
      const jumped = lastX !== undefined && Math.hypot(focus.x - lastX, focus.z - lastZ) > 135;
      lastX = focus.x; lastZ = focus.z;
      nearby.clear();
      windows.clear();
      for (const id of index.around(focus.x, focus.z, REACH + 20, nearby)) {
        const lane = traffic.paths[id];
        const s = lane.nearest(focus.x, focus.z, lane.len * .5, lane.n);
        const point = lane.sample(s, {});
        const dist = Math.hypot(point.x - focus.x, point.z - focus.z);
        if (dist > REACH) continue;
        const lo = Math.max(5, s - BEHIND), hi = Math.min(lane.len - 8, s + AHEAD);
        if (hi - lo < 44) continue;
        const rank = dist + (lane.curbLane ? 0 : 9);
        const spacing = traffic.quality.low ? 29 : lane.curbLane ? 16 : 22;
        const target = Math.min(lane.localSpeed < 8 ? 12 : 15, Math.round((hi - lo) / spacing));
        windows.set(id, { s, lo, hi, rank, target: Math.max(2, Math.round(target * traffic.dens)), count: 0, filling: false });
      }
      for (const [v, home] of borrowed) {
        const win = windows.get(v.lane);
        const ahead = win && v.s < win.hi + 50 && v.s > win.lo - 65;
        if (ahead || v.wreck || v.jacked || (v.active && !jumped && traffic.inView(v))) {
          if (win) win.count++;
          continue;
        }
        release(v, home);
      }
      for (const [id, win] of [...windows].sort(([, a], [, b]) => a.rank - b.rank)) {
        // Seed the first view as a platoon. Once underway, new vehicles feed in behind it.
        win.filling = win.count === 0;
        while (win.count < win.target && borrowed.size < cap) {
          const available = v => !borrowed.has(v) && !v.wreck && !v.jacked && v.rank <= traffic.densFor(v) &&
            (!v.active || !traffic.inView(v));
          const type = MIX[mix++ % MIX.length];
          const v = eligible.find(v => v.type === type && available(v)) || eligible.find(available);
          if (!v) break;
          const home = { lane: v.lane, offset: v.latOff, base: v.latBase };
          borrowed.set(v, home);
          traffic.hide(v);
          v.lane = id; v.latOff = v.latBase = (R() - .5) * (v.type === 'bike' ? 1.15 : .56);
          traffic.tryRespawn(v, focus, obstacles);
          if (!v.active) {
            release(v, home);
            break;
          }
          win.count++;
        }
        win.filling = false;
      }
    },
  };
}

// Leave a full pedestrian strip between a cart and the kerb. Use mapped vacant
// frontages and keep nearby stalls together so the busy areas read as streets.
export function streetThelaSpots(W, roads, quality) {
  const labels = ['CHAI', 'LITTI CHOKHA', 'PAAN', 'GOLGAPPA', 'SATTU SHARBAT'];
  const cells = new Set(), spots = [];
  for (const road of roads) {
    if (/^station road/i.test(road.name || '')) continue;
    for (let i = 1; i < road.pts.length; i++) {
      const [ax, az] = road.pts[i - 1], [bx, bz] = road.pts[i];
      const length = Math.hypot(bx - ax, bz - az);
      if (length < 20) continue;
      const dx = (bx - ax) / length, dz = (bz - az) / length;
      for (let along = 10; along < length - 10; along += quality.low ? 67 : 47) {
        const distance = streetWidth(road) / 2 + 3.15;
        for (const side of [1, -1]) {
          const x = ax + dx * along + dz * side * distance, z = az + dz * along - dx * side * distance;
          const key = Math.floor(x / 30) + ':' + Math.floor(z / 30);
          const y = W.terrainAt(x, z);
          if (cells.has(key) || W.streetCls(x, z, 2) >= 0
              || W.trafficSurfaceAt(x, z, y, .8) || W.containsBuilding?.(x, z, 1.8)
              || W.landClassAt(x, z) === 1 || W.overheadAt(x, z) != null) continue;
          const th = Math.atan2(dx, dz);
          spots.push({ x, z, y, th, side, dx, dz, kind: 'street', label: labels[spots.length % labels.length] });
          cells.add(key);
          break;
        }
      }
    }
  }
  return spots;
}

// Walkers use the shared character pool. Each strip is a short, clear part of the outer sidewalk.
export function streetCrowdLayout(W, roads, quality, stalls) {
  const grid = new SpatialGrid(100), near = new Set(), slots = new Set(), active = new Set();
  const R = rng(4352), cap = quality.low ? 26 : 60;
  for (const road of roads) {
    const curb = streetWidth(road) / 2;
    for (let i = 1; i < road.pts.length; i++) {
      const [ax, az] = road.pts[i - 1], [bx, bz] = road.pts[i];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 9) continue;
      const dx = (bx - ax) / len, dz = (bz - az) / len;
      // Stagger the starting points on opposite sides of the road.
      for (const side of [-1, 1]) for (let s = side > 0 ? 3.1 : 5.6; s < len - 3.1; s += quality.low ? 12 : 7.4) {
        const offset = side * (curb + 1.18);
        const x = ax + dx * s + dz * offset, z = az + dz * s - dx * offset;
        const key = Math.round(x / 3) + ':' + Math.round(z / 3);
        if (slots.has(key)) continue;
        slots.add(key);
        grid.addBox(x, z, x, z, { x, z, dx, dz, yaw: Math.atan2(dx, dz) });
      }
    }
  }
  for (const st of stalls) {
    // Leave room for the seller's body and clearance checks outside the cart collider.
    const x = st.x - st.dz * st.side * 1.6, z = st.z + st.dx * st.side * 1.6;
    grid.addBox(x, z, x, z, { x, z, dx: st.dx, dz: st.dz,
      yaw: Math.atan2(-st.dz * st.side, st.dx * st.side), vendor: true });
  }
  // A slot offset from one street's kerb can land on the asphalt of another (a parallel service road, a junction
  // mouth, a road whose drawn width differs): the drawn street surface says which it is (footpath or carriageway).
  const onCarriageway = (x, z) => { const lift = W.streetTiles?.liftAt?.(x, z); return lift != null && lift < .1; };
  const clear = (x, z) => {
    const y = W.terrainAt(x, z);
    return !onCarriageway(x, z) && !W.trafficSurfaceAt(x, z, y, .25) && !W.containsBuilding?.(x, z, .55) && !W.bounds(x, z, .45, true, x, y);
  };
  let next = 0;
  const layout = {
    stream(crowd, focus, t) {
      if (t < next) return;
      next = t + .45;
      const distance = ({ x, z }) => Math.hypot(x - focus.x, z - focus.z);
      const count = active.size;
      for (const slot of active) if (distance(slot) > 205) active.delete(slot);
      if (active.size !== count) {
        const keep = p => p.districtLayout !== layout || active.has(p.sidewalk);
        crowd.people = crowd.people.filter(keep);
        crowd.away = crowd.away.filter(keep);
      }
      if (active.size >= cap) return;
      near.clear();
      const candidates = [...grid.around(focus.x, focus.z, 150, near)].filter(slot => !active.has(slot) && distance(slot) < 150);
      candidates.sort((a, b) => distance(a) - distance(b) + (a.vendor ? -28 : 0) + (b.vendor ? 28 : 0));
      for (const slot of candidates) {
        if (active.size >= cap || crowd.people.length >= crowd.layout.capacity - 8) break;
        const { x, z, dx, dz, yaw } = slot;
        const checks = slot.vendor ? [0] : [-2.6, 0, 2.6];
        if (!checks.every(a =>
          clear(x + dx * a + dz * .25, z + dz * a - dx * .25) &&
          clear(x + dx * a - dz * .25, z + dz * a + dx * .25))) continue;
        active.add(slot);
        const y = W.walkAt(x, z, W.terrainAt(x, z));
        const person = {
          districtLayout: layout, sidewalk: slot, x, z, y, yaw: R() < .5 ? yaw : yaw + Math.PI,
          zone: slot.vendor ? 'keeper' : 'pass', ar: 'sidewalk', mode: 'stand', spd: 0, v: 1 + R() * .42, timer: R() * 4,
          hp: 3, path: [], keep: R() * .73, tpl: (R() * 7) | 0,
        };
        // The crowd's own defaults (scale, phase, gait, idle tempo, cast appearance). Without them the walk
        // step multiplies undefined values and every street walker's heading and speed become NaN.
        crowd.initPerson(person);
        crowd.people.push(person);
        crowd.envFresh = true;
      }
    },
    areaOf: p => p,
    toRail() {},
    standY: p => W.walkAt(p.x, p.z, p.y),
    decide(p, { go, stand }) {
      const { x, z, dx, dz, yaw, vendor } = p.sidewalk;
      if (vendor) stand(4, 12, yaw);
      else if (R() < .35) stand(2, 8, yaw - Math.PI * .5);
      else {
        const d = (p.x - x) * dx + (p.z - z) * dz > 0 ? -2.25 : 2.25;
        go([{ x: x + dx * d, z: z + dz * d }]);
      }
      return true;
    },
    clamp(p) {
      const { x, z, dx, dz } = p.sidewalk;
      const rx = p.x - x, rz = p.z - z;
      if (Math.abs(rx * dx + rz * dz) < 2.6 && Math.abs(rx * dz - rz * dx) < .25) return;
      p.x = x; p.z = z;
      p.path.length = 0;
    },
  };
  return layout;
}
