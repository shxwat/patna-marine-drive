# Real footprints and real heights for the streamed city's districts, as an augment file that
# clear-city-buildings.mjs applies through the game's own building pipeline.
#
#   .venv/bin/pip install rasterio shapely numpy
#   .venv/bin/python tools/osm/real-buildings.py tools/osm/cache/overture-buildings.json \
#       tools/osm/cache/gob25-patna-2023.txt tools/osm/cache/buildings-augment.json
#   node tools/osm/clear-city-buildings.mjs tools/osm/cache/buildings-augment.json
#
# Heights, in order of trust (each building records which one it has, `hsrc`):
#   'recorded'  OSM height / building:levels tags, or an Overture record carrying one
#   'gob25'     Google Open Buildings 2.5D Temporal (2023), a model-derived estimate from satellite imagery
#               (CC BY 4.0): the 85th percentile of building_height over the footprint where building_presence
#               > 0.5, read at the 2 m overview
#   'estimated' neither: the game's storey estimate (houses.js specFor)
# Footprints: every district keeps its surveyed and detected footprints; an Overture footprint (OSM, Google
# Open Buildings, Microsoft ML Buildings) is added where nothing already stands. The procedural infill is kept
# only where no real footprint overlaps it, and stays flagged (`infill`, `estimated`) so it can be hidden.
import gzip, json, math, os, sys
import numpy as np
import rasterio
from rasterio.features import geometry_mask
from rasterio.warp import transform
from rasterio.windows import from_bounds
from shapely.geometry import Polygon
from shapely.strtree import STRtree

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MPD = 6371008.8 * math.pi / 180
EAST = MPD * math.cos(25.62 * math.pi / 180)   # src/locations/geography.js cityFrame
to_city = lambda lon, lat: ((lat - 25.62) * MPD, (lon - 85.14) * EAST)
overture_file, tiles_file, out_file = sys.argv[1:4]

def districts():
    chunks, city = os.path.join(ROOT, 'assets/osm/chunks'), os.path.join(ROOT, 'assets/osm/city/buildings')
    md, ct = json.load(open(os.path.join(chunks, 'index.json'))), json.load(open(os.path.join(city, 'index.json')))
    src = {(t['x'], t['z']): os.path.join(chunks, t['buildings']) for t in md['tiles'] if t.get('buildings')}
    for t in ct['tiles']:
        src[(t['x'], t['z'])] = os.path.join(city, t['buildings']) if t.get('buildings') else None
    return {k: v for k, v in src.items() if v}, md['size']

def poly(pts):
    p = Polygon(pts)
    return p if p.is_valid else p.buffer(0)

files, SIZE = districts()
# ---------------------------------------------------------------- Overture footprints, by district
ovt = {}
for r in json.load(open(overture_file)):
    g = r['g']
    rings = [g['coordinates'][0]] if g['type'] == 'Polygon' else [c[0] for c in g['coordinates']] if g['type'] == 'MultiPolygon' else []
    for ring in rings:
        pts = [to_city(lon, lat) for lon, lat in ring[:-1]]
        if len(pts) < 3: continue
        cx, cz = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        key = (math.floor(cx / SIZE), math.floor(cz / SIZE))
        if key not in files: continue
        h = r['h'] or (r['lv'] * 3.2 + 0.9 if r['lv'] else None)
        ovt.setdefault(key, []).append({'pts': pts, 'h': h, 'src': (r['ds'] or ['?'])[0], 'id': r['id']})

# ---------------------------------------------------------------- 2.5D height rasters
rasters = []
for u in open(tiles_file).read().split():
    full = rasterio.open('/vsicurl/' + u)
    # GDAL lists this file's overviews coarsest first, so find the 2 m one (decimation 4) by factor, not by index
    rasters.append(rasterio.open('/vsicurl/' + u, OVERVIEW_LEVEL=full.overviews(2).index(4)))
def raster_for(lon, lat):
    for r in rasters:
        (x,), (y,) = transform('EPSG:4326', r.crs, [lon], [lat])
        b = r.bounds
        if b.left < x < b.right and b.bottom < y < b.top: return r
    return None
def city_to_lonlat(x, z): return 85.14 + z / EAST, 25.62 + x / MPD

out, stats = {}, dict(rows=0, gob25=0, recorded=0, estimated=0, added=0, infill_kept=0, infill_dropped=0)
for n, (key, path) in enumerate(sorted(files.items())):
    rows = json.loads(gzip.open(path).read())
    adds = [a for a in ovt.get(key, []) if poly(a['pts']).area >= 15]
    real = [poly(b['pts']) for b in rows if not b.get('infill')]
    tree = STRtree(real) if real else None
    grid = {}   # footprints added in this district, in 20 m cells
    def cells(p):
        x0, z0, x1, z1 = p.bounds
        return [(i, j) for i in range(int(x0 // 20), int(x1 // 20) + 1) for j in range(int(z0 // 20), int(z1 // 20) + 1)]
    def clash(p, frac=0.25):
        cand = [real[i] for i in tree.query(p)] if tree is not None else []
        cand += [q for c in cells(p) for q in grid.get(c, [])]
        return any(p.intersection(q).area > frac * min(p.area, q.area) for q in cand)
    added = []
    for a in adds:
        p = poly(a['pts'])
        if p.is_empty or clash(p): continue
        added.append(a)
        for c in cells(p): grid.setdefault(c, []).append(p)
    drop = [i for i, b in enumerate(rows) if b.get('infill') and clash(poly(b['pts']), 0.1)]
    stats['infill_dropped'] += len(drop); stats['infill_kept'] += sum(1 for b in rows if b.get('infill')) - len(drop)
    # heights from the district's raster window
    x0, z0 = key[0] * SIZE - 30, key[1] * SIZE - 30
    lon0, lat0 = city_to_lonlat(x0, z0); lon1, lat1 = city_to_lonlat(x0 + SIZE + 60, z0 + SIZE + 60)
    r = raster_for((lon0 + lon1) / 2, (lat0 + lat1) / 2)
    hs, pr, win_t = None, None, None
    if r:
        xs, ys = transform('EPSG:4326', r.crs, [lon0, lon1], [lat0, lat1])
        w = from_bounds(min(xs), min(ys), max(xs), max(ys), r.transform).round_offsets().round_lengths()
        hs, pr = r.read(2, window=w, boundless=True, fill_value=0), r.read(3, window=w, boundless=True, fill_value=0)
        win_t = r.window_transform(w)
        if hs.size == 0: hs = None
    def height(pts):
        if hs is None: return None
        lon, lat = zip(*[city_to_lonlat(x, z) for x, z in pts])
        ux, uy = transform('EPSG:4326', r.crs, list(lon), list(lat))
        m = ~geometry_mask([{'type': 'Polygon', 'coordinates': [list(zip(ux, uy)) + [(ux[0], uy[0])]]}], hs.shape, win_t, all_touched=True)
        v = hs[m & (pr > 0.5)]
        return float(np.percentile(v, 85)) if v.size >= 3 and np.percentile(v, 85) > 2 else None
    sets = []
    for i, b in enumerate(rows):
        stats['rows'] += 1
        if b.get('tagged') == 1 or b.get('landmark'): stats['recorded'] += 1; sets.append([i, None, 'recorded']); continue
        h = height(b['pts'])
        if h: stats['gob25'] += 1; sets.append([i, round(h, 1), 'gob25'])
        else: stats['estimated'] += 1; sets.append([i, None, 'estimated'])
    for a in added:
        if a['h']: a['hsrc'] = 'recorded'
        else:
            h = height(a['pts']); a['h'], a['hsrc'] = (round(h, 1), 'gob25') if h else (None, 'estimated')
        a['pts'] = [[round(x, 2), round(z, 2)] for x, z in a['pts']]
    stats['added'] += len(added)
    out['%d:%d' % key] = {'file': os.path.relpath(path, ROOT), 'set': sets, 'drop': drop, 'add': added}
    if n % 20 == 0: print(n, len(files), json.dumps(stats), flush=True)
json.dump({'stats': stats, 'districts': out}, open(out_file, 'w'))
print('done', json.dumps(stats))
