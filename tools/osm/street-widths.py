# Real carriageway widths for the city's main streets (classes 0-2), from the mapped lanes, not the class.
#   python3 tools/osm/street-widths.py            -> assets/osm/city/street-widths.json
# Each main street is matched to the OSM way it follows (assets/osm/city/source-audit.json: most of its
# 10 m samples within 4 m of the way, running parallel). Width, in order of trust:
#   OSM width=*            as mapped
#   OSM lanes=*            3.3 m a lane, plus 1.0 m of edge (one-way carriageway) or 1.4 m (two-way)
#   neither                Indian urban defaults by class: a one-way carriageway of a divided road 8.5 /
#                          7.5 / 6.5 m, a two-way road 12 / 10 / 8 m (trunk-primary / secondary / tertiary)
# never wider than the old class width. Keys are the street's end points (street-widths.js streetWidthKey).
# Every entry records its basis so the overlay and the report can tell mapped widths from defaults, and the
# way's one-way direction relative to the street's points: 1 along them, -1 against them, 0 two-way.
import json, math, os, collections
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
A = lambda p: os.path.join(ROOT, 'assets/osm', p)
CLASS_W = [17, 13, 10]
RANK = {'trunk': 0, 'primary': 0, 'secondary': 1, 'tertiary': 2}

def ring(flat):
    out, x, z = [], 0, 0
    for i in range(0, len(flat), 2):
        x += flat[i]; z += flat[i + 1]; out.append((x / 10, z / 10))
    return out
streets = json.load(open(A('streets.json')))['s']
for k, row in json.load(open(A('city/street-replacements.json'))).items(): streets[int(k)] = row
streets += json.load(open(A('city/extra-streets.json')))
if os.path.exists(A('city/osm-additions.json')): streets += json.load(open(A('city/osm-additions.json')))['streets']

ways = json.load(open(A('city/source-audit.json')))['ways']
G = 25.0; grid = collections.defaultdict(list)
for wi, w in enumerate(ways):
    if w['hw'].replace('_link', '') not in RANK or w['br']: continue
    p = [(w['p'][i], w['p'][i + 1]) for i in range(0, len(w['p']), 2)]
    for i in range(len(p) - 1):
        a, b = p[i], p[i + 1]
        for gx in range(int(min(a[0], b[0]) // G) - 1, int(max(a[0], b[0]) // G) + 2):
            for gz in range(int(min(a[1], b[1]) // G) - 1, int(max(a[1], b[1]) // G) + 2):
                grid[(gx, gz)].append((wi, a, b))

def nearest(x, z, tx, tz):
    best = (1e9, None, 0)
    for wi, a, b in grid.get((int(x // G), int(z // G)), ()):
        dx, dz = b[0] - a[0], b[1] - a[1]; L = math.hypot(dx, dz) or 1
        dot = (dx * tx + dz * tz) / L
        if abs(dot) < 0.85: continue          # not parallel: a crossing street
        t = max(0, min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (L * L)))
        d = math.hypot(x - a[0] - t * dx, z - a[1] - t * dz)
        if d < best[0]: best = (d, wi, 1 if dot > 0 else -1)
    return best

def width_of(w, cls):
    oneway = w['oneway'] in ('yes', '1', '-1')
    try:
        if w['width']: return float(str(w['width']).split(';')[0].replace('m', '')), 'osm:width'
    except ValueError: pass
    try:
        if w['lanes']: return int(float(str(w['lanes']).split(';')[0])) * 3.3 + (1.0 if oneway else 1.4), 'osm:lanes'
    except ValueError: pass
    r = RANK[w['hw'].replace('_link', '')]
    return ([8.5, 7.5, 6.5] if oneway else [12, 10, 8])[r], 'default'

out, stats = {}, collections.Counter()
for row in streets:
    cls, br, flat = row[0], row[1], row[2]
    if br or cls > 2: continue
    pts = ring(flat)
    votes, along = collections.Counter(), collections.Counter()
    for i in range(len(pts) - 1):
        (ax, az), (bx, bz) = pts[i], pts[i + 1]; L = math.hypot(bx - ax, bz - az)
        if L < 0.5: continue
        for j in range(max(1, int(L // 10))):
            t = (j + .5) / max(1, int(L // 10))
            d, wi, sense = nearest(ax + (bx - ax) * t, az + (bz - az) * t, (bx - ax) / L, (bz - az) / L)
            if d < 4: votes[wi] += 1; along[wi] += sense
    key = '%.1f,%.1f/%.1f,%.1f' % (*pts[0], *pts[-1])
    if not votes: stats['unmatched'] += 1; continue
    wi = votes.most_common(1)[0][0]; w = ways[wi]
    width, basis = width_of(w, cls)
    width = round(max(5.0, min(CLASS_W[cls], width)), 1)
    sense = {'yes': 1, '1': 1, '-1': -1}.get(w['oneway'], 0) * (1 if along[wi] >= 0 else -1)
    out[key] = [width, basis, sense]; stats[basis] += 1; stats['oneway' if sense else 'twoway'] += 1
json.dump({'src': 'OpenStreetMap contributors, ODbL 1.0 (lanes / width tags)', 'widths': out}, open(A('city/street-widths.json'), 'w'), separators=(',', ':'))
print(dict(stats))
