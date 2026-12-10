import { CW_IN, CW_OUT } from './data.js';

// Carriageway width by street class (trunk/primary, secondary, tertiary, residential, service, pedestrian),
// kerb to kerb, on the generous side of the real Patna roads so two cars pass anywhere: Ashok Rajpath and Bailey
// Road four lanes plus parking (~17 m), Boring Road and the other secondaries ~13 m, tertiaries ~10 m, mohalla
// streets 7 m, service lanes and galis 5 m, pedestrian streets 4 m.
export const STREET_WIDTHS = [17, 13, 10, 7, 5, 4];
// Paved footpath beyond the kerb on each side (main roads only; the lanes run house to house).
export const FOOTPATH = [2.2, 2, 1.5, 0, 0, 0];
// Clear width either side of a street centreline that footprints give way to: carriageway, footpath, a margin.
export const streetClear = (cls) => STREET_WIDTHS[cls] / 2 + FOOTPATH[cls] + 0.3;
// A main street's real carriageway, from its mapped lanes or width (assets/osm/city/street-widths.json, s.w), else its
// class width. The building line does not move: what a street is narrower than its class goes to its footpath
// (streetFootpath), so the paved frontage, the cleared footprints and streetClear stay as they were.
export const streetWidth = (s) => s.w || STREET_WIDTHS[s.cls];
export const streetFootpath = (s) => FOOTPATH[s.cls] + (STREET_WIDTHS[s.cls] - streetWidth(s)) / 2;
// street-widths.json key: the street's end points in metres (tools/osm/street-widths.py)
export const streetWidthKey = (pts) => { const a = pts[0], b = pts.at(-1); return `${a[0].toFixed(1)},${a[1].toFixed(1)}/${b[0].toFixed(1)},${b[1].toFixed(1)}`; };

// Footprints standing on a mapped ramp or on an arterial street (misaligned detections): the asphalt is drawn
// through them and they are solid to the car, an invisible-looking wall in the middle of the road. Drop the
// ones a ramp's or arterial's carriageway runs through. links: road.json records; streets: decoded {cls, pts}.
export function clearOfRoads(buildings, links, streets) {
  const C = 40, grid = new Map(), key = (a, b) => a * 100003 + b;
  for (const b of buildings) {
    let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
    for (const [x, z] of b.pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    b.box = [x0, z0, x1, z1];
    for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) for (let gz = Math.floor(z0 / C); gz <= Math.floor(z1 / C); gz++) {
      const k = key(gx, gz); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b);
    }
  }
  const inside = (pts, x, z) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, zi] = pts[i], [xj, zj] = pts[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) c = !c; } return c; };
  const drop = new Set();
  const sweep = (pts, reach) => {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[i + 1], len = Math.hypot(bx - ax, bz - az);
      if (len < 0.05) continue;
      const nx = -(bz - az) / len, nz = (bx - ax) / len;
      for (let t = 0; t <= len; t += 1.5) for (const off of reach > 0.5 ? [0, -reach, reach] : [0]) {
        const x = ax + (bx - ax) * t / len + nx * off, z = az + (bz - az) * t / len + nz * off;
        for (const b of grid.get(key(Math.floor(x / C), Math.floor(z / C))) || []) {
          const [x0, z0, x1, z1] = b.box;
          if (x >= x0 && x <= x1 && z >= z0 && z <= z1 && !drop.has(b) && inside(b.pts, x, z)) drop.add(b);
        }
      }
    }
  };
  for (const l of links) {
    const pts = []; for (let i = 0; i < l.p.length; i += 2) pts.push([l.p[i], l.p[i + 1]]);
    sweep(pts, Math.max(1, l.lanes) * 1.75 + 0.5);
  }
  for (const s of streets) if (!s.br) sweep(s.pts, STREET_WIDTHS[s.cls] / 2 - (s.cls <= 2 ? 1 : 0.6));
  for (const b of buildings) delete b.box;
  return drop;
}

export function sharesRoadNode(a, b) {
  const nodes = b.junctionNodes || b.nodes;
  if (!nodes) return false;
  for (const id of a.nodeIds || a.nodes || []) if (nodes.has(id)) return true;
  return false;
}

// Use a shared cross-section at each vertex so consecutive asphalt strips meet at the bend.
export function roadFrame(points) {
  const across = (a, b) => {
    const x = b[0] - a[0], z = b[1] - a[1], length = Math.hypot(x, z) || 1;
    return [-z / length, x / length];
  };
  const last = points.at(-1);
  const closed = points.length > 3 && Math.hypot(points[0][0] - last[0], points[0][1] - last[1]) < 0.16;
  return points.map((point, i) => {
    const a = across(points[i - 1] || (closed ? points.at(-2) : point), point);
    const b = across(point, points[i + 1] || (closed ? points[1] : point));
    if (!Math.hypot(...a)) return b;
    if (!Math.hypot(...b)) return a;
    const scale = 1 / Math.max(1.25, 1 + a[0] * b[0] + a[1] * b[1]);
    return [(a[0] + b[0]) * scale, (a[1] + b[1]) * scale];
  });
}

// Treat each carriageway as a separate vertical clearance envelope.
export function roadNetwork(index, links, streets, terrainAt) {
  const grid = new Map(), size = 28;
  const cell = (x, z) => x * 100003 + z;
  for (const street of streets) {
    if (street.br) continue;
    const width = STREET_WIDTHS[street.cls] / 2, pad = width + 16;
    for (let i = 1; i < street.pts.length; i++) {
      const [ax, az] = street.pts[i - 1], [bx, bz] = street.pts[i];
      const dx = bx - ax, dz = bz - az;
      const segment = { ax, az, dx, dz, width, inv: 1 / (dx * dx + dz * dz || 1) };
      const x0 = Math.floor((Math.min(ax, bx) - pad) / size), x1 = Math.floor((Math.max(ax, bx) + pad) / size);
      const z0 = Math.floor((Math.min(az, bz) - pad) / size), z1 = Math.floor((Math.max(az, bz) + pad) / size);
      for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) {
        const key = cell(x, z);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(segment);
      }
    }
  }
  const q = {};
  const inMain = (x, z, radius, matches) => {
    for (let ci = 0; ci < 2; ci++) {
      const m = index.query(x, z, 24, ci, q);
      if (!m || m.u < CW_IN - radius || m.u > CW_OUT + radius) continue;
      if ((m.i === 0 && m.along < -radius) || (m.i === m.c.n - 1 && m.along > radius)) continue;
      if (matches(m.c.elevation(m.i, m.along))) return true;
    }
    return false;
  };
  const streetAt = (x, z, radius) => {
    const segments = grid.get(cell(Math.floor(x / size), Math.floor(z / size)));
    if (!segments) return false;
    for (const { ax, az, dx, dz, inv, width } of segments) {
      const u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) * inv));
      if (Math.hypot(x - ax - u * dx, z - az - u * dz) < width + radius) return true;
    }
    return false;
  };
  const accepted = [], blocked = [];
  const check = (x, z, r, bottom, top, own) => {
    if (top <= bottom) return true;
    if (inMain(x, z, r, y => bottom < y + 4.6 && top > y - 0.3)) return false;
    if (links.intersects(x, z, r, bottom, top, own)) return false;
    const y = terrainAt(x, z);
    return !(bottom < y + 4.6 && top > y - 0.28 && streetAt(x, z, r));
  };
  return {
    accepted, blocked, check,
    trafficAt(x, z, y, margin) {
      return inMain(x, z, margin, level => Math.abs(level - y) < 0.9)
        || links.levelAt(x, z, y, margin, null, 0.9);
    },
    surfaceAt(x, z, y, own, margin = 0) {
      return (own.mainConnection && inMain(x, z, margin, level => Math.abs(level - y) < 0.7))
        || links.levelAt(x, z, y, margin, own, 0.7, other => sharesRoadNode(own, other));
    },
    support(x, z, r, bottom, top, own, cap = []) {
      const clear = check(x, z, r, bottom, top, own)
        && cap.every(p => check(p.x, p.z, p.r, p.bottom, p.top, own));
      (clear ? accepted : blocked).push({ x, z, r, bottom, top, way: own?.id || 'ganga', cap });
      return clear;
    },
  };
}

// Footprints standing on a street. The Microsoft detections in the old city are often a few metres off, so a
// street mapped from the imagery runs through a row of houses and the car meets a solid wall in the middle of
// the street. Every class keeps its full carriageway plus footpath clear (streetClear). A footprint the lane runs through is cut in two along the lane
// (the houses either side of a gali), one that reaches into it from one side is moved straight back off it
// (the row of houses keeps its shape and the block stays as dense); slivers and footprints squeezed between two
// lanes are dropped. Returns { moved, split, dropped }.
export function clearLanes(buildings, streets, { maxShift: baseShift = 3 } = {}) {
  // wide roads may push a misaligned row further back than a gali can
  const shiftFor = (clear) => Math.max(baseShift, clear * 0.45);
  const C = 30, key = (a, b) => a * 100003 + b;
  let grid, boxes;
  const boxOf = (pts) => { let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9; for (const [x, z] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; };
  const reindex = () => {
    grid = new Map(); boxes = new Map();
    for (const b of buildings) {
      const bb = boxOf(b.pts); boxes.set(b, bb);
      for (let gx = Math.floor(bb[0] / C); gx <= Math.floor(bb[2] / C); gx++) for (let gz = Math.floor(bb[1] / C); gz <= Math.floor(bb[3] / C); gz++) {
        const k = key(gx, gz); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b);
      }
    }
  };
  // clip a ring to the half-plane f(p) >= 0, f linear
  const clip = (poly, f) => {
    const out = [];
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length], fp = f(p), fq = f(q);
      if (fp >= 0) out.push(p);
      if ((fp >= 0) !== (fq >= 0)) { const t = fp / (fp - fq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
    }
    return out.length >= 3 ? out : null;
  };
  const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return Math.abs(a) / 2; };
  // lateral extent [lo, hi] of the part of a footprint beside segment a->b (its length range), or null
  const extent = (pts, ax, az, tx, tz, L) => {
    let poly = pts.map(([x, z]) => [(x - ax) * tx + (z - az) * tz, -(x - ax) * tz + (z - az) * tx]);   // [along, across]
    poly = poly && clip(poly, (p) => p[0]); poly = poly && clip(poly, (p) => L - p[0]);
    if (!poly) return null;
    let lo = 1e9, hi = -1e9; for (const [, v] of poly) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    return [lo, hi];
  };
  const lanes = streets.filter((s) => !s.br);
  const scan = (fn) => {
    for (const s of lanes) {
      const clear = streetClear(s.cls);
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const [ax, az] = s.pts[i], [bx, bz] = s.pts[i + 1], L = Math.hypot(bx - ax, bz - az);
        if (L < 0.3) continue;
        const tx = (bx - ax) / L, tz = (bz - az) / L, seen = new Set();
        const x0 = Math.min(ax, bx) - clear, x1 = Math.max(ax, bx) + clear, z0 = Math.min(az, bz) - clear, z1 = Math.max(az, bz) + clear;
        for (let gx = Math.floor(x0 / C); gx <= Math.floor(x1 / C); gx++) for (let gz = Math.floor(z0 / C); gz <= Math.floor(z1 / C); gz++) for (const b of grid.get(key(gx, gz)) || []) {
          if (seen.has(b)) continue; seen.add(b);
          const bb = boxes.get(b); if (bb[2] < x0 || bb[0] > x1 || bb[3] < z0 || bb[1] > z1) continue;
          const e = extent(b.pts, ax, az, tx, tz, L);
          if (!e || e[1] <= -clear || e[0] >= clear) continue;
          fn(b, e, clear, { ax, az, nx: -tz, nz: tx });
        }
      }
    }
  };
  const keep = (r) => r && area(r) >= 14 && Math.min(boxOf(r)[2] - boxOf(r)[0], boxOf(r)[3] - boxOf(r)[1]) >= 2.2;
  let split = 0; const drop = new Set();
  // pass 1: a lane through the middle of a footprint cuts it in two along the lane
  reindex();
  const cuts = new Map();
  scan((b, [lo, hi], clear, f) => { if (!cuts.has(b) && Math.min(clear - lo, hi + clear) > shiftFor(clear)) cuts.set(b, { f, clear }); });
  for (const [b, { f, clear }] of cuts) {
    const across = (p) => (p[0] - f.ax) * f.nx + (p[1] - f.az) * f.nz;
    const parts = [clip(b.pts, (p) => across(p) - clear - 0.15), clip(b.pts, (p) => -across(p) - clear - 0.15)].filter(keep);
    if (!parts.length) { drop.add(b); continue; }
    const k = buildings.indexOf(b);
    parts.sort((p, q) => area(q) - area(p));
    buildings.splice(k, 1, ...parts.map((pts, i) => ({ ...b, pts, name: i ? undefined : b.name })));
    split++;
  }
  // pass 2: the move each remaining footprint needs to clear the lanes beside it
  reindex();
  const need = new Map(), fixed = new Set();   // fixed: left where it is, trimmed in pass 3
  scan((b, [lo, hi], clear, { nx, nz }) => {
    if (drop.has(b) || fixed.has(b)) return;
    const up = clear - lo, down = hi + clear;          // move to the + side by `up`, or to the - side by `down`
    const side = Math.abs(up - down) < 0.5 ? Math.sign(lo + hi) || 1 : up < down ? 1 : -1;
    const m = side > 0 ? up : down;
    const lim = shiftFor(clear);
    if (m > lim + 0.5) { fixed.add(b); return; }
    const dx = nx * side * (m + 0.15), dz = nz * side * (m + 0.15), v = need.get(b);
    if (!v) { need.set(b, [dx, dz, lim]); return; }
    v[2] = Math.max(v[2], lim);
    // a second lane: pushed back the way the first one pushed is a footprint squeezed between two lanes (drop);
    // along the same line the larger push wins, across it the pushes add (a corner house at a junction)
    const vv = v[0] * v[0] + v[1] * v[1], a = (dx * v[0] + dz * v[1]) / vv;
    if (a < 0) { fixed.add(b); return; }
    const px = dx - a * v[0], pz = dz - a * v[1], k = Math.max(1, a);
    v[0] = v[0] * k + px; v[1] = v[1] * k + pz;
  });
  let moved = 0;
  for (const [b, [dx, dz, lim]] of need) {
    if (drop.has(b) || fixed.has(b)) continue;
    if (Math.hypot(dx, dz) > lim + 1) { fixed.add(b); continue; }
    b.pts = b.pts.map(([x, z]) => [x + dx, z + dz]); moved++;
  }
  // pass 3: whatever still reaches into a lane (squeezed between two lanes, pushed onto another one) is trimmed
  // back to the lane's edge on its own side; what is left too small to be a house is dropped
  reindex();
  const trims = new Map();
  scan((b, [lo, hi], clear, f) => { if (hi > -clear + 0.05 && lo < clear - 0.05) { if (!trims.has(b)) trims.set(b, []); trims.get(b).push({ f, clear, side: Math.sign(lo + hi) || 1 }); } });
  let trimmed = 0;
  for (const [b, list] of trims) {
    let r = b.pts;
    for (const { f, clear, side } of list) { r = r && clip(r, (p) => side * ((p[0] - f.ax) * f.nx + (p[1] - f.az) * f.nz) - clear - 0.15); }
    if (keep(r)) { b.pts = r; trimmed++; } else drop.add(b);
  }
  for (let i = buildings.length - 1; i >= 0; i--) if (drop.has(buildings[i])) buildings.splice(i, 1);
  return { moved, split, trimmed, dropped: drop.size };
}
