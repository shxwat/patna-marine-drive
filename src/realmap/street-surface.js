import * as THREE from '../../lib/three.module.min.js';

// The baked street surface (tools/osm/streetmesh.mjs): every way buffered to its width and unioned, so
// junctions are merged shapes instead of overlapping ribbons. Layers are disjoint and lie in one plane
// just above the ground; triangles that span a fold in the terrain are split until they follow it.
const STREET_LAYERS = [0x26282e, 0x2f3238, 0x393c43, 0x6e675c, 0xdedbd0, 0x8e8b84];   // arterial, street, lane, dusty edge, paint, footpath
const FOOTPATH_LAYER = 5, KERB = 0.1;   // footpaths stand a kerb's height above the carriageway
// soft(x, z): the ground there is sand, scrub or farmland, where a mapped way is an earth track, not asphalt
export function buildStreetSurface(buffer, T, groundAt, soft = () => false, lift = 0.05) {
  const view = new DataView(buffer);
  if (String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3)) !== 'STM1') throw new Error('Unreadable street mesh');
  const size = view.getUint16(4, true), count = view.getUint32(8, true), colors = STREET_LAYERS.map(hex => new THREE.Color(hex));
  const track = new THREE.Color(0xa08f70), shade = (i, x, z) => (i > 0 && i !== FOOTPATH_LAYER && soft(x, z) ? track : colors[i]);
  const kerbFace = new THREE.Color(0x77736b);
  let o = 12, triangles = 0, kerbs = 0;
  const walk = new Map();   // tile key -> the source triangles, for liftAt (what a foot stands on)
  for (let t = 0; t < count; t++) {
    const x0 = view.getInt16(o, true) * size, z0 = view.getInt16(o + 2, true) * size, n = view.getUint32(o + 4, true), ni = view.getUint32(o + 8, true); o += 12;
    const batch = T.get(x0 + size / 2, z0 + size / 2, 'street');
    const X = new Float32Array(n), Z = new Float32Array(n), Y = new Float32Array(n), slot = new Int32Array(n).fill(-1), layer = new Uint8Array(n);
    for (let i = 0; i < n; i++, o += 6) {
      X[i] = x0 + (view.getUint16(o, true) - 2) / 10; Z[i] = z0 + (view.getUint16(o + 2, true) - 2) / 10; layer[i] = view.getUint8(o + 4);
      Y[i] = groundAt(X[i], Z[i]);
    }
    const up = (i) => lift + (layer[i] === FOOTPATH_LAYER ? KERB : 0);
    const wide = n > 65535, corner = (i) => (slot[i] >= 0 ? slot[i] : (slot[i] = batch.vert(X[i], Y[i] + up(i), Z[i], 0, 1, 0, 0, 0, shade(layer[i], X[i], Z[i]))));
    const emit = (a, b, c) => { batch.idx.push(a, b, c); triangles++; };
    // split while the ground under an edge midpoint leaves the triangle's plane
    const drape = (ax, ay, az, ia, bx, by, bz, ib, cx, cy, cz, ic, color, depth, lf) => {
      const abx = (ax + bx) / 2, abz = (az + bz) / 2, bcx = (bx + cx) / 2, bcz = (bz + cz) / 2, cax = (cx + ax) / 2, caz = (cz + az) / 2;
      const ab = groundAt(abx, abz), bc = groundAt(bcx, bcz), ca = groundAt(cax, caz);
      if (depth === 0 || (Math.abs(ab - (ay + by) / 2) < 0.03 && Math.abs(bc - (by + cy) / 2) < 0.03 && Math.abs(ca - (cy + ay) / 2) < 0.03)) {
        emit(ia < 0 ? batch.vert(ax, ay + lf, az, 0, 1, 0, 0, 0, color) : ia, ib < 0 ? batch.vert(bx, by + lf, bz, 0, 1, 0, 0, 0, color) : ib, ic < 0 ? batch.vert(cx, cy + lf, cz, 0, 1, 0, 0, 0, color) : ic);
        return;
      }
      const iab = batch.vert(abx, ab + lf, abz, 0, 1, 0, 0, 0, color), ibc = batch.vert(bcx, bc + lf, bcz, 0, 1, 0, 0, 0, color), ica = batch.vert(cax, ca + lf, caz, 0, 1, 0, 0, 0, color);
      drape(ax, ay, az, ia, abx, ab, abz, iab, cax, ca, caz, ica, color, depth - 1, lf);
      drape(abx, ab, abz, iab, bx, by, bz, ib, bcx, bc, bcz, ibc, color, depth - 1, lf);
      drape(cax, ca, caz, ica, bcx, bc, bcz, ibc, cx, cy, cz, ic, color, depth - 1, lf);
      drape(abx, ab, abz, iab, bcx, bc, bcz, ibc, cax, ca, caz, ica, color, depth - 1, lf);
    };
    const tris = new Uint32Array(ni);
    walk.set(Math.floor(x0 / size) + ':' + Math.floor(z0 / size), { x0, z0, X, Z, layer, tris, cells: null });
    const walkEdges = new Map();   // footpath triangle edges: the ones used once are the kerb line (or a tile cut)
    for (let k = 0; k < ni; k += 3) {
      let a = wide ? view.getUint32(o + k * 4, true) : view.getUint16(o + k * 2, true);
      let b = wide ? view.getUint32(o + k * 4 + 4, true) : view.getUint16(o + k * 2 + 2, true);
      const c = wide ? view.getUint32(o + k * 4 + 8, true) : view.getUint16(o + k * 2 + 4, true);
      // wind to face up: ((b - a) x (c - a)).y > 0
      if ((Z[b] - Z[a]) * (X[c] - X[a]) - (X[b] - X[a]) * (Z[c] - Z[a]) < 0) { const swap = a; a = b; b = swap; }
      tris[k] = a; tris[k + 1] = b; tris[k + 2] = c;
      if (layer[a] === FOOTPATH_LAYER) for (const [p, q] of [[a, b], [b, c], [c, a]]) { const key = p < q ? p * n + q : q * n + p; walkEdges.set(key, walkEdges.has(key) ? -1 : p * n + q); }
      const flat = Y[a] === Y[b] && Y[b] === Y[c] && Math.max(Math.abs(X[a] - X[b]), Math.abs(X[b] - X[c]), Math.abs(Z[a] - Z[b]), Math.abs(Z[b] - Z[c])) < 20;
      if (flat) emit(corner(a), corner(b), corner(c));
      else drape(X[a], Y[a], Z[a], corner(a), X[b], Y[b], Z[b], corner(b), X[c], Y[c], Z[c], corner(c), shade(layer[a], X[a], Z[a]), 5, up(a));
    }
    // kerb faces down from the footpath to the carriageway, skipping the straight tile cuts
    const onCut = (i) => Math.abs(X[i] - x0) < 0.25 || Math.abs(X[i] - x0 - size) < 0.25 || Math.abs(Z[i] - z0) < 0.25 || Math.abs(Z[i] - z0 - size) < 0.25;
    for (const e of walkEdges.values()) {
      if (e < 0) continue;
      const p = Math.floor(e / n), q = e % n;
      if (onCut(p) && onCut(q) && (Math.abs(X[p] - X[q]) < 0.05 || Math.abs(Z[p] - Z[q]) < 0.05)) continue;
      const dx = X[q] - X[p], dz = Z[q] - Z[p], L = Math.hypot(dx, dz) || 1, nx = dz / L, nz = -dx / L;   // outward of a CCW-from-above ring
      const top = lift + KERB, bot = lift - 0.04;
      const i0 = batch.vert(X[p], Y[p] + top, Z[p], nx, 0, nz, 0, 0, kerbFace), i1 = batch.vert(X[q], Y[q] + top, Z[q], nx, 0, nz, 0, 0, kerbFace);
      const i2 = batch.vert(X[q], Y[q] + bot, Z[q], nx, 0, nz, 0, 0, kerbFace), i3 = batch.vert(X[p], Y[p] + bot, Z[p], nx, 0, nz, 0, 0, kerbFace);
      emit(i0, i2, i1); emit(i0, i3, i2); emit(i0, i1, i2); emit(i0, i2, i3); kerbs++;
    }
    o += ni * (wide ? 4 : 2); if (o % 4) o += 4 - o % 4;
  }
  // Height of the drawn street surface above the ground at (x, z) (lift, plus the kerb on a footpath), or null
  // off the streets. Physics stands bodies on the bare ground; feet use this so they land on the visible paving.
  return { tiles: count, triangles, kerbs, walk, liftAt: streetLiftAt(walk, size, lift) };
}

// A compact cell-to-triangle index can cross the worker boundary without
// cloning thousands of JavaScript arrays or building a grid on first footfall.
export function indexStreetContacts(t,size) {
  const {X,Z,tris} = t, n = Math.ceil(size / 4);
  const offsets = new Uint32Array(n*n+1);
  const visit = (write, cursor, indices) => {
    for (let k=0; k<tris.length; k+=3) {
      const a=tris[k], b=tris[k+1], c=tris[k+2];
      const i0=Math.max(0,Math.floor((Math.min(X[a],X[b],X[c])-t.x0)/4));
      const i1=Math.min(n-1,Math.floor((Math.max(X[a],X[b],X[c])-t.x0)/4));
      const j0=Math.max(0,Math.floor((Math.min(Z[a],Z[b],Z[c])-t.z0)/4));
      const j1=Math.min(n-1,Math.floor((Math.max(Z[a],Z[b],Z[c])-t.z0)/4));
      for (let i=i0;i<=i1;i++) for(let j=j0;j<=j1;j++){
        const cell=i*n+j;
        if(write) indices[cursor[cell]++]=k;
        else offsets[cell+1]++;
      }
    }
  };
  visit(false);
  for(let i=1;i<offsets.length;i++) offsets[i]+=offsets[i-1];
  t.indices=new Uint32Array(offsets[offsets.length-1]);
  visit(true, offsets.slice(), t.indices);
  t.offsets=offsets;
}

export function streetLiftAt(walk, size, lift = .05) {
  return (x, z) => {
    const t = walk.get(Math.floor(x / size) + ':' + Math.floor(z / size));
    if (!t) return null;
    if (!t.offsets) indexStreetContacts(t,size);
    const { X, Z, tris, offsets, indices }=t;
    const cell=Math.floor((x-t.x0)/4)*Math.ceil(size/4)+Math.floor((z-t.z0)/4);
    for(let entry=offsets[cell];entry<offsets[cell+1];entry++){
      const k=indices[entry];
      const a = tris[k], b = tris[k + 1], c = tris[k + 2];
      const d1 = (x - X[b]) * (Z[a] - Z[b]) - (X[a] - X[b]) * (z - Z[b]);
      const d2 = (x - X[c]) * (Z[b] - Z[c]) - (X[b] - X[c]) * (z - Z[c]);
      const d3 = (x - X[a]) * (Z[c] - Z[a]) - (X[c] - X[a]) * (z - Z[a]);
      if ((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0)) continue;
      return lift + (t.layer[a] === FOOTPATH_LAYER ? KERB : 0);
    }
    return null;
  };
}
