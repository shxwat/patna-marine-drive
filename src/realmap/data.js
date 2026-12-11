import { isUnifiedCity } from '../locations/geography.js';
// Loads the baked OSM corridor (assets/osm/, built by tools/osm/build.mjs) and answers spatial
// questions about the real JP Ganga Path. Frame: x = metres north (Ganga side), z = metres east, y up.
const BASE = new URL('../../assets/osm/', import.meta.url).href;

export const EMB = 10;            // road deck / embankment top above the city ground
export const GROUND = -EMB;       // city ground level
export const WATER_Y = -EMB - 0.7;
// one carriageway, measured from the OSM centreline (between the two lanes), + = away from the median
export const CW_IN = -3.9, CW_OUT = 7.1;   // matches the 11 m road texture (u = 0 at the median edge)
export const LANES = [-1.85, 1.85];         // fast lane by the median, slow lane outside
export const PARAPET = CW_OUT + 0.35;

async function mapFetch(url) {
  try {
    const response = await fetch(url);
    if (response.ok || (response.status < 500 && response.status !== 404)) return response;
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
  }
  await new Promise(resolve => setTimeout(resolve, 350));
  return fetch(url, { cache: 'reload' });
}
async function json(name, base = BASE) { const r = await mapFetch(base + name); if (!r.ok) throw new Error('missing ' + name); return r.json(); }
async function image(name, base = BASE) {
  const img = new Image(); img.src = base + name; await img.decode();
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, img.width, img.height).data, out = new Uint8Array(img.width * img.height);
  for (let i = 0; i < out.length; i++) out[i] = d[i * 4];
  return { w: img.width, h: img.height, data: out };
}

// A gzipped binary bake (tools/osm/), or null when the file has not been built.
async function packed(name, base = BASE) {
  const r = await mapFetch(base + name);
  if (!r.ok) return null;
  return new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

// `base` is a location's baked data folder (src/locations/<id>/index.js osm.dir); Marine Drive's by default
export async function loadOSM(base = BASE, streamStreets = false) {
  const chunkBase = new URL('chunks/', base).href;
  const unified = isUnifiedCity(new URLSearchParams(location.search));
  const districtData = async () => {
    const manifest = await json('index.json', chunkBase);
    if (unified) {
      const [overlay,station] = await Promise.all([
        json('city/streets-index.json', base),json('city/buildings/index.json',base),
      ]);
      const directory = '../city/buildings/';
      for(const key of ['overview','city','clusters']) manifest[key]=directory+station[key];
      const tiles = new Map(manifest.tiles.map(t=>[t.x+':'+t.z,t]));
      for (const street of overlay.tiles) {
        const key=street.x+':'+street.z, tile=tiles.get(key) || {x:street.x,z:street.z};
        tile.file=street.file.startsWith('../') ? street.file.slice(3) : '../city/chunks/'+street.file;
        tile.bytes=street.bytes;tiles.set(key,tile);
      }
      for(const district of station.tiles){
        const key=district.x+':'+district.z, tile=tiles.get(key) || {x:district.x,z:district.z};
        tile.buildings=district.buildings && directory+district.buildings;
        tile.error=district.error;
        tiles.set(key,tile);
      }
      manifest.tiles=[...tiles.values()];
    }
    const [bounds, info, clusters] = await Promise.all([packed(manifest.overview, chunkBase), packed(manifest.city, chunkBase), packed(manifest.clusters, chunkBase)]);
    if (!bounds || !info) throw new Error('Missing district overview');
    return { manifest, clusters: new Int32Array(clusters), bounds: new Int32Array(bounds), info: JSON.parse(new TextDecoder().decode(info)) };
  };
  const [road, buildings, streets, poi, bridges, land, landImg, streetMesh, waterways, district, extra, cityRoutes, replacements,cityBridges, streetWidths, additions] = await Promise.all([
    json('road.json', base), streamStreets ? null : json('buildings.json', base), json('streets.json', base),
    json('poi.json', base), json('bridges.json', base), json('land.json', base), image('land.png', base),
    streamStreets ? null : packed('streetmesh.bin.gz', base), json('waterways.json', base).catch(() => null),
    streamStreets ? districtData() : null, unified ? json('city/extra-streets.json',base) : [],
    unified ? json('city/routes.json',base) : null,
    unified ? json('city/street-replacements.json',base) : {},
    unified ? json('city/bridges.json',base) : null,
    unified ? json('city/street-widths.json',base).catch(() => null) : null,
    unified ? json('city/osm-additions.json',base).catch(() => null) : null,   // main roads the bake missed (tools/osm/osm-additions.py)
  ]);
  if(cityBridges){
    const local=new Set(cityBridges.stationIds);
    bridges.bridges=bridges.bridges.filter(b=>!local.has(b.id)).concat(cityBridges.bridges);
  }
  if(additions){const ids=new Set(additions.bridges.map(b=>b.id));bridges.bridges=bridges.bridges.filter(b=>!ids.has(b.id)).concat(additions.bridges);}
  return { road, cityRoutes, buildings: buildings?.b || [], mapBuildings: () => json('buildings.json', base).then(v => v.b),
    streets: Object.assign(streets.s,replacements).concat(extra, additions?.streets || []), poi, bridges: bridges.bridges, jpRail: bridges.jpRail, land: { ...land, img: landImg },
    streetMesh, district, chunkBase, waterways: waterways?.w || [], streetWidths: streetWidths?.widths || null };

}

// The baked street export stores endpoints in decimetres. This gives a stable
// key for the same way in the street and junction layers.
export function streetKey(flat) {
  let x = 0, z = 0;
  for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; }
  return [flat.slice(0, 2).join(','), [x, z].join(',')].sort().join('/');
}

// ---------------------------------------------------------------- carriageways
// A carriageway: samples every ~4 m with tangent, outward normal (away from the other carriageway),
// half-gap to the other carriageway and bridge flag.
export class Carriageway {
  constructor(src, dir) {
    const n = src.x.length;
    this.dir = dir; this.n = n;
    this.x = Float64Array.from(src.x); this.z = Float64Array.from(src.z);
    this.b = Uint8Array.from(src.b);
    this.s = new Float64Array(n); this.tx = new Float64Array(n); this.tz = new Float64Array(n);
    this.nx = new Float64Array(n); this.nz = new Float64Array(n); this.gap = new Float64Array(n);
    for (let i = 1; i < n; i++) this.s[i] = this.s[i - 1] + Math.hypot(this.x[i] - this.x[i - 1], this.z[i] - this.z[i - 1]);
    this.len = this.s[n - 1];
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2);
      const dx = this.x[b] - this.x[a], dz = this.z[b] - this.z[a], L = Math.hypot(dx, dz) || 1;
      this.tx[i] = dx / L; this.tz[i] = dz / L;
    }
  }
  terminalGrade(end, height, run) {
    this.y = Float64Array.from(this.s, s => {
      const distance = end ? this.len - s : s;
      const t = Math.max(0, 1 - distance / run);
      return height * t * t;
    });
  }
  elevation(i, along = 0) {
    if (!this.y) return 0;
    const j = Math.max(0, Math.min(this.n - 1, i + Math.sign(along)));
    const fraction = Math.min(1, Math.abs(along) / (Math.abs(this.s[j] - this.s[i]) || 1));
    return this.y[i] + (this.y[j] - this.y[i]) * fraction;
  }
  // outward = side away from `other`; gap = half distance between the centrelines
  pair(other, index) {
    let flips = 0;
    for (let i = 0; i < this.n; i++) {
      // left normal of the tangent in (x, z): heading +z, left is +x (north)
      let nx = this.tz[i], nz = -this.tx[i];
      // in the horizontal plane with x = north, z = east, "left" of a heading (tx, tz) is (tz, -tx)
      const j = index.nearestOn(other, this.x[i], this.z[i]);
      const dx = other.x[j] - this.x[i], dz = other.z[j] - this.z[i], d = Math.hypot(dx, dz);
      if (dx * nx + dz * nz > 0) { nx = -nx; nz = -nz; flips++; }
      this.nx[i] = nx; this.nz[i] = nz; this.gap[i] = d / 2;
    }
    // smooth the gap so the median edge does not jitter
    const g = Float64Array.from(this.gap);
    for (let i = 0; i < this.n; i++) { let s = 0, c = 0; for (let k = -6; k <= 6; k++) { const j = i + k; if (j < 0 || j >= this.n) continue; s += g[j]; c++; } this.gap[i] = s / c; }
    return flips;
  }
  at(i, off, out = {}) { out.x = this.x[i] + this.nx[i] * off; out.z = this.z[i] + this.nz[i] * off; return out; }
}

// Uniform grid over the samples of both carriageways for nearest-sample queries.
export class RoadIndex {
  constructor(cws, cell = 24) {
    this.cws = cws; this.cell = cell; this.map = new Map();
    cws.forEach((c, ci) => { for (let i = 0; i < c.n; i++) this._add(c.x[i], c.z[i], ci, i); });
  }
  _key(ix, iz) { return ix * 100003 + iz; }
  _add(x, z, ci, i) { const k = this._key(Math.floor(x / this.cell), Math.floor(z / this.cell)); let a = this.map.get(k); if (!a) this.map.set(k, a = []); a.push(ci, i); }
  // nearest sample of carriageway `c` to (x, z) (brute force once at load, cheap enough per sample with the grid)
  nearestOn(c, x, z) {
    const ci = this.cws.indexOf(c);
    for (let R = 1; R < 40; R *= 2) {
      const r = this.query(x, z, R * this.cell, ci);
      if (r) return r.i;
    }
    let best = 0, bd = Infinity;
    for (let i = 0; i < c.n; i++) { const d = (c.x[i] - x) ** 2 + (c.z[i] - z) ** 2; if (d < bd) { bd = d; best = i; } }
    return best;
  }
  // Rough distance in metres to the nearest road sample: for callers that only need to know whether the
  // road is anywhere near, or to rank things by how close they are.
  about(x, z) {
    const f = this._distanceField(-1), fx = Math.floor((x - f.x0) / f.size), fz = Math.floor((z - f.z0) / f.size);
    return fx >= 0 && fz >= 0 && fx < f.nx && fz < f.nz ? f.d[fx * f.nz + fz] : 1e9;
  }
  // Approximate distance from each 48 m cell to the nearest sample of one carriageway, or of either
  // (two-pass chamfer transform; never less than the true distance between cell centres).
  _distanceField(only = -1, size = 48, pad = 3400) {
    const fields = this.fields ||= [];
    if (fields[only + 1]) return fields[only + 1];
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
    for (const c of this.cws) for (let i = 0; i < c.n; i++) { x0 = Math.min(x0, c.x[i]); x1 = Math.max(x1, c.x[i]); z0 = Math.min(z0, c.z[i]); z1 = Math.max(z1, c.z[i]); }
    x0 -= pad; z0 -= pad;
    const nx = Math.ceil((x1 + pad - x0) / size), nz = Math.ceil((z1 + pad - z0) / size), d = new Float32Array(nx * nz).fill(1e9), diagonal = size * Math.SQRT2;
    this.cws.forEach((c, ci) => { if (only < 0 || ci === only) for (let i = 0; i < c.n; i++) d[Math.floor((c.x[i] - x0) / size) * nz + Math.floor((c.z[i] - z0) / size)] = 0; });
    const relax = (i, j, a, b, w) => { if (a >= 0 && b >= 0 && a < nx && b < nz && d[a * nz + b] + w < d[i * nz + j]) d[i * nz + j] = d[a * nz + b] + w; };
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { relax(i, j, i - 1, j, size); relax(i, j, i, j - 1, size); relax(i, j, i - 1, j - 1, diagonal); relax(i, j, i - 1, j + 1, diagonal); }
    for (let i = nx - 1; i >= 0; i--) for (let j = nz - 1; j >= 0; j--) { relax(i, j, i + 1, j, size); relax(i, j, i, j + 1, size); relax(i, j, i + 1, j + 1, diagonal); relax(i, j, i + 1, j - 1, diagonal); }
    return fields[only + 1] = { size, pad, x0, z0, nx, nz, d };
  }
  // nearest sample (optionally only of carriageway `only`) within radius; returns { c, ci, i, d, u, along }
  query(x, z, radius = 40, only = -1, out = {}) {
    // A wide search would visit thousands of empty cells. The coarse distance field says roughly how far
    // the road is, so the search can stop early, or look only in the ring where the nearest sample must be.
    let reach = radius, inner = 0;
    if (radius > 120) {
      const f = this._distanceField(only), fx = Math.floor((x - f.x0) / f.size), fz = Math.floor((z - f.z0) / f.size);
      if (fx >= 0 && fz >= 0 && fx < f.nx && fz < f.nz) {
        const about = f.d[fx * f.nz + fz];
        inner = about / 1.09 - 1.5 * f.size;
        if (inner > radius) return null;
        reach = Math.min(radius, about + 1.5 * f.size);
      } else if (radius < f.pad - 2 * f.size) return null;
    }
    const cs = this.cell, r = Math.ceil(reach / cs), ix = Math.floor(x / cs), iz = Math.floor(z / cs);
    const skip = inner > cs * 3 ? (inner / cs - 1.5) ** 2 : -1;
    let bd = radius * radius, bc = -1, bi = -1;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) {
      if (a * a + b * b < skip) continue;
      const list = this.map.get(this._key(ix + a, iz + b)); if (!list) continue;
      for (let k = 0; k < list.length; k += 2) {
        const ci = list[k]; if (only >= 0 && ci !== only) continue;
        const c = this.cws[ci], i = list[k + 1], d = (c.x[i] - x) ** 2 + (c.z[i] - z) ** 2;
        if (d < bd) { bd = d; bc = ci; bi = i; }
      }
    }
    if (bc < 0) return null;
    const c = this.cws[bc], dx = x - c.x[bi], dz = z - c.z[bi];
    out.c = c; out.ci = bc; out.i = bi; out.d = Math.sqrt(bd);
    out.u = dx * c.nx[bi] + dz * c.nz[bi];          // lateral, + outward
    out.along = dx * c.tx[bi] + dz * c.tz[bi];       // along the travel direction
    return out;
  }
}

// ---------------------------------------------------------------- land raster
export class Land {
  constructor(L) { Object.assign(this, L); this.data = L.img.data; }
  classAt(x, z) {
    const col = Math.floor((z - this.z0) / this.cell), row = this.h - 1 - Math.floor((x - this.x0) / this.cell);
    if (col < 0 || row < 0 || col >= this.w || row >= this.h) return 0;
    return this.data[row * this.w + col];
  }
  // fraction of water cells around a point (r cells each way)
  waterFrac(x, z, r = 1) {
    let w = 0, n = 0;
    for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) { n++; if (this.classAt(x + a * this.cell, z + b * this.cell) === 1) w++; }
    return w / n;
  }
}

// decode the decimetre delta rings/lines
export function ring(flat) { const out = []; let x = 0, z = 0; for (let i = 0; i < flat.length; i += 2) { x += flat[i]; z += flat[i + 1]; out.push([x / 10, z / 10]); } return out; }
