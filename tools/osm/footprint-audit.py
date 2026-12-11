# Footprint provenance audit: every source footprint in the streamed city's districts against what the game
# ships, so a building that was moved, trimmed, split or removed on the way keeps its original geometry for
# comparison.
#
#   .venv/bin/pip install shapely numpy
#   .venv/bin/python tools/osm/footprint-audit.py tools/osm/cache/overture-buildings.json
#
# Source: the Overture buildings extract (OpenStreetMap, Google Open Buildings and Microsoft ML Buildings records,
# as published, before any processing of ours). Shipped: the district files the game loads (a city file wins
# over the corridor file, as clear-city-buildings.mjs resolves them).
#
# Each source footprint inside a shipped district is classed by how the shipped footprints cover it:
# Matching is against shipped footprints of the same dataset first:
#   kept        one shipped footprint of its dataset matches it (IoU >= 0.85)
#   shifted     one shipped footprint of its dataset, of about its size, overlaps it displaced (IoU 0.2-0.85, area
#               ratio 0.7-1.4): the offset is recorded
#   split       two or more shipped footprints of its dataset each take over 15% of it
#   trimmed     one shipped footprint of its dataset covers 30-85% of it
#   superseded  its dataset does not ship it, but another dataset's outline of the same building does (shipped
#               footprints of other datasets cover >= 50% of it): the datasets overlap and the bake keeps one
#   removed     nothing ships over it (under 30% covered); `why` is 'landmark' inside a landmark model's clearing
#               circle (landmark-patch.js), else 'cleared' (street or lane clearing, or an infill rule; the
#               pipeline does not record which)
# Writes assets/osm/city/footprint-audit.json.gz: summary counts per class and source, and for every footprint
# 'shifted', 'split', 'trimmed' or 'removed' its source id, dataset, original ring (city frame, 0.1 m) and class, plus the offset for 'shifted'.
import gzip, json, math, os, sys
from shapely.geometry import Polygon
from shapely.strtree import STRtree
from shapely.validation import make_valid

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MPD = 6371008.8 * math.pi / 180
EAST = MPD * math.cos(25.62 * math.pi / 180)   # src/locations/geography.js cityFrame
to_city = lambda lon, lat: ((lat - 25.62) * MPD, (lon - 85.14) * EAST)
SIZE = 500
# landmark-patch.js LANDMARK_CLEAR (kept in step by hand: the module is ESM)
LANDMARK_CLEAR = [(-1482, -401, 40), (214.3, 389.1, 10), (-306.5, 81.8, 14), (107, 323, 8), (44, 411, 22),
                  (16.1, 686.4, 40), (-153.6, 829.8, 19), (-137.1, 253.5, 14)]

def load(path): return json.load(gzip.open(path) if path.endswith('.gz') else open(path))

def poly(pts):
    p = Polygon(pts)
    if not p.is_valid: p = make_valid(p).buffer(0)
    return p

# ---- shipped footprints, by district
chunks = os.path.join(ROOT, 'assets/osm/chunks'); city = os.path.join(ROOT, 'assets/osm/city/buildings')
md = json.load(open(os.path.join(chunks, 'index.json'))); ci = json.load(open(os.path.join(city, 'index.json')))
sources = {}
for t in md['tiles']:
    if t.get('buildings'): sources[(t['x'], t['z'])] = os.path.join(chunks, t['buildings'])
for t in ci['tiles']:
    sources[(t['x'], t['z'])] = os.path.join(city, t['buildings']) if t.get('buildings') else None
shipped, meta = [], []
for key, f in sources.items():
    if not f: continue
    for r in load(f):
        if len(r['pts']) < 3: continue
        p = poly(r['pts'])
        if p.is_empty or p.area < 1: continue
        shipped.append(p); meta.append({'src': r.get('src') or ('OSM' if r.get('osm') else 'procedural'), 'infill': bool(r.get('infill'))})
tree = STRtree(shipped)
have = {k for k, f in sources.items() if f}
print(len(shipped), 'shipped footprints in', len(have), 'districts', file=sys.stderr)

# ---- source footprints
recs = json.load(open(sys.argv[1]))
summary, items = {}, []
def bump(cls, ds):
    s = summary.setdefault(ds, {}); s[cls] = s.get(cls, 0) + 1
for rec in recs:
    g = rec['g']
    rings = [g['coordinates'][0]] if g['type'] == 'Polygon' else [c[0] for c in g['coordinates']]
    ds = (rec.get('ds') or ['?'])[0]
    for ring in rings:
        pts = [to_city(lon, lat) for lon, lat in ring[:-1]]
        if len(pts) < 3: continue
        cx = sum(p[0] for p in pts) / len(pts); cz = sum(p[1] for p in pts) / len(pts)
        if (math.floor(cx / SIZE), math.floor(cz / SIZE)) not in have: continue
        p = poly(pts)
        if p.is_empty or p.area < 4: continue
        hits = [i for i in tree.query(p) if shipped[i].intersects(p)]
        parts = sorted(((shipped[i].intersection(p).area, i) for i in hits), reverse=True)
        same = [(a, i) for a, i in parts if meta[i]['src'] == ds]
        cover = sum(a for a, _ in parts) / p.area
        own = sum(a for a, _ in same) / p.area
        best, bi = 0.0, None
        for a, i in same:
            iou = a / (p.area + shipped[i].area - a)
            if iou > best: best, bi = iou, i
        cls, extra = None, {}
        if best >= 0.85: cls = 'kept'
        elif bi is not None and best >= 0.2 and 0.7 <= shipped[bi].area / p.area <= 1.4:
            c0, c1 = p.centroid, shipped[bi].centroid
            cls, extra = 'shifted', {'d': [round(c1.x - c0.x, 1), round(c1.y - c0.y, 1)]}
        elif sum(1 for a, _ in same if a / p.area > 0.15) >= 2: cls = 'split'
        elif own >= 0.3: cls = 'trimmed'
        elif cover - own >= 0.5: cls = 'superseded'
        elif cover >= 0.3: cls = 'trimmed'   # partly under other datasets' outlines and partly cleared
        else:
            cls = 'removed'
            extra = {'why': 'landmark' if any(math.hypot(cx - x, cz - z) < r for x, z, r in LANDMARK_CLEAR) else 'cleared'}
        bump(cls if cls != 'removed' else 'removed:' + extra['why'], ds)
        if cls not in ('kept', 'superseded'):
            items.append({'id': rec['id'], 'ds': ds, 'c': cls, **extra, 'cover': round(cover, 2),
                          'pts': [[round(x, 1), round(z, 1)] for x, z in pts]})
out = {'src': 'Overture Maps buildings (OpenStreetMap ODbL 1.0; Google Open Buildings CC BY 4.0; Microsoft ML Buildings ODbL 1.0)',
       'note': 'original source rings in the city frame (x north, z east, metres) for every source footprint the game does not ship unchanged',
       'summary': summary, 'items': items}
dst = os.path.join(ROOT, 'assets/osm/city/footprint-audit.json.gz')
with gzip.open(dst, 'wt') as f: json.dump(out, f, separators=(',', ':'))
print(json.dumps(summary, indent=1))
print(len(items), 'footprints recorded,', os.path.getsize(dst) // 1024, 'KiB', file=sys.stderr)
