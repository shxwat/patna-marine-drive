# Main roads the city bake is missing, from current OpenStreetMap data, as assets/osm/city/osm-additions.json.
#   curl Overpass for the way ids below (out body geom) > tools/osm/cache/gaps/ways.json
#   python3 tools/osm/osm-additions.py
# The source audit (assets/osm/city/source-audit.json) lists the mapped main roads the game does not draw. The ones
# inside the built world are added here, kept apart from extra-streets.json so a rerun of city-streets.mjs keeps them:
#   streets  at-grade ways, as streets.json rows [class, 0, decimetre deltas, name]; a way the game already draws in
#            part gets only its missing runs (one segment of overlap each side, so the asphalt joins)
#   bridges  raised ways (layer >= 1) as bridges.json records, replacing a record of the same id; they share OSM node ids with the existing decks, so the
#            bridge builder chains them on (the Kacchi Dargah-Bidupur bridge's interchange with NH-30), and an end
#            that meets an at-grade road is marked 'ground' so the ramp comes down to it
# Left out on purpose: underpasses (layer < 0, which need the terrain cut), and the two Ganga Path slip ramps by the
# Collectorate (1206596749, 1206596761), which the game already builds as its own slip lanes 10-20 m from where OSM
# draws them.
import json, math, os
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
MPD = 6371008.8 * math.pi / 180
EAST = MPD * math.cos(25.62 * math.pi / 180)
city = lambda n: ((n['lat'] - 25.62) * MPD, (n['lon'] - 85.14) * EAST)

AT_GRADE = [97955324, 997613439, 140114626, 997616662, 130683221, 997618420, 140114630, 780605201, 140115441,   # SW township
            207272960, 297119222, 746615437, 1290831749,                                                          # tertiary / secondary
            1537945142, 1323727745]                                                                               # Kacchi Dargah links at grade
RAISED = [1537945146, 1537945140, 1537945141, 1537945143, 1537945144, 1537945145, 1537945147]                               # Kacchi Dargah ramps
CLASS = {'trunk': 0, 'primary': 0, 'secondary': 1, 'tertiary': 2, 'motorway': 1, 'motorway_link': 3, 'trunk_link': 3}

ways = {w['id']: w for w in json.load(open(os.path.join(ROOT, 'tools/osm/cache/gaps/ways.json')))['elements'] if w['type'] == 'way'}
audit = {w['id']: w for w in json.load(open(os.path.join(ROOT, 'assets/osm/city/source-audit.json')))['ways']}
existing = {b['id'] for f in ('assets/osm/bridges.json', 'assets/osm/city/bridges.json') for b in json.load(open(os.path.join(ROOT, f)))['bridges']}

def runs(w):
    """index ranges [a, b] of the way's points to add: the audit's missing segments, one segment of overlap each side"""
    a = audit.get(w['id'])
    n = len(w['geometry'])
    if not a or len(a['m']) != n - 1: return [(0, n - 1)]
    out, i = [], 0
    while i < n - 1:
        if a['m'][i]:
            j = i
            while j < n - 1 and a['m'][j]: j += 1
            out.append((max(0, i - 1), min(n - 1, j + 1)))
            i = j
        else: i += 1
    return out

def row(pts, cls, name):
    flat, x, z = [], 0, 0
    for px, pz in pts:
        X, Z = round(px * 10), round(pz * 10); flat += [X - x, Z - z]; x, z = X, Z
    return [cls, 0, flat, name]

streets, bridges, log = [], [], []
at_nodes = set()
for i in AT_GRADE: at_nodes.update(ways[i]['nodes'])
for i in AT_GRADE:
    w = ways[i]; t = w['tags']; cls = CLASS[t['highway']]
    pts = [city(n) for n in w['geometry']]
    for a, b in runs(w):
        streets.append(row(pts[a:b + 1], cls, t.get('name', '')))
        log.append((i, t['highway'], 'street', round(sum(math.dist(pts[k], pts[k + 1]) for k in range(a, b)))))
# at-grade roads the ramps come down to (NH-30 and the township streets already in the game)
for w in ways.values():
    t = w['tags']
    if not t.get('bridge') and not t.get('layer') and w['id'] not in RAISED: at_nodes.update(w['nodes'])
for i in RAISED:
    # a raised way the bake already has is replaced (its record did not know its end meets the ground)
    w = ways[i]; t = w['tags']
    ends = [w['nodes'][0], w['nodes'][-1]]
    p = [round(v, 1) for n in w['geometry'] for v in city(n)]
    bridges.append({'id': i, 'n': t.get('name', ''), 'k': 'road', 'lanes': int(t.get('lanes', 1)), 'oneway': t.get('oneway') == 'yes',
                    'layer': int(t.get('layer', 1)), 'p': p, 'ends': ends, 'nodes': w['nodes'],
                    'atGrade': ['ground' if e in at_nodes else None for e in ends]})
    log.append((i, t['highway'], 'raised', [b for b in bridges[-1]['atGrade']]))
out = {'src': 'OpenStreetMap contributors, ODbL 1.0 (Overpass, fetched 2026-12-10)', 'streets': streets, 'bridges': bridges}
json.dump(out, open(os.path.join(ROOT, 'assets/osm/city/osm-additions.json'), 'w'), separators=(',', ':'))
for l in log: print(*l)
print(len(streets), 'street runs,', len(bridges), 'raised ways')
