# Builds the two Patna Junction landmarks as game models:
#   station.glb / station_lod1.glb                 Patna Junction main building (2018-19 mural facade, as photographed 2019-2024)
#   mahavir-mandir.glb / mahavir-mandir_lod1.glb   Mahavir Mandir (Hanuman temple) with its two Nagara shikharas
#
#   node tools/assets/landmark-atlas.mjs            # paints the decal atlases (Devanagari/Urdu signs, murals)
#   Blender -b --factory-startup --python tools/blender/build_patna_landmarks.py -- \
#       tools/sources/patna-junction assets/locations/patna-junction/models
#   node tools/assets/optimize.mjs                  # Draco + WebP
#
# Game axes (glTF): metres, +y up, origin = centre of the OSM footprint's oriented bounding box at ground level,
# +z = the facade / entrance direction (outward normal of the main front), +x = to the right of someone facing the front.
# Blender gets (x, -z, y).
#
# Footprints come from OpenStreetMap (ODbL): way 129093876 (station building) and way 388210933 (Mahavir Sthan),
# expressed in the Patna Junction location frame (x metres north, z metres east of 25.6030 N, 85.1370 E).
import bpy, math, sys, os, json
import numpy as np
from mathutils import Vector
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from vertex_ao import bake_vertex_ao

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SRC = os.path.abspath(argv[0] if argv else 'tools/sources/patna-junction')
OUT = os.path.abspath(argv[1] if len(argv) > 1 else 'assets/locations/patna-junction/models')
ONLY = argv[2] if len(argv) > 2 else None
os.makedirs(OUT, exist_ok=True)
RECTS = json.load(open(os.path.join(SRC, 'atlas_rects.json')))
TEX = os.path.join(SRC, 'tex')
TAU = math.pi * 2

# ------------------------------------------------------------------ OSM footprints (x north, z east)
STATION_OSM = [(55.8, -84.3), (19.8, -70.1), (23.6, -60.5), (26.4, -53.4), (12.3, -47.9), (72.2, 103.6), (59.1, 108.7),
               (-28.4, -112.3), (-8.2, -120.3), (-3.2, -107.6), (29.3, -120.5), (34.3, -107.9), (44.9, -112.1)]
TEMPLE_OSM = [(88.1, -47.8), (88.5, -29.2), (141.6, -30.5), (141.1, -49.0)]


def frame(poly, front_bearing_deg):
    """Local frame for a footprint: yaw so local +z points along front_bearing; origin = OBB centre (in that frame)."""
    b = math.radians(front_bearing_deg)
    yaw = math.atan2(math.cos(b), math.sin(b))           # three.js rotation.y that maps local +z to the bearing
    c, s = math.cos(yaw), math.sin(yaw)
    loc = [(x * c - z * s, x * s + z * c) for x, z in poly]
    lx = [p[0] for p in loc]; lz = [p[1] for p in loc]
    cx, cz = (min(lx) + max(lx)) / 2, (min(lz) + max(lz)) / 2
    # centre back into the location frame: world = R(yaw) * local
    wx, wz = cx * c + cz * s, -cx * s + cz * c
    pts = [(p[0] - cx, p[1] - cz) for p in loc]
    return {'yaw': yaw, 'x': wx, 'z': wz, 'pts': pts, 'hw': (max(lx) - min(lx)) / 2, 'hl': (max(lz) - min(lz)) / 2}


# ------------------------------------------------------------------ geometry accumulator (game coords)
class Mesh:
    def __init__(self):
        self.v, self.f, self.uv, self.sm = [], [], [], []

    def face(self, pts, uvs, smooth=False):
        i = len(self.v)
        self.v.extend([tuple(p) for p in pts]); self.f.append(list(range(i, i + len(pts)))); self.uv.append(list(uvs)); self.sm.append(smooth)


MESHES = {}
MATDEF = {}
LOD = 0


def M(name):
    if name not in MESHES:
        MESHES[name] = Mesh()
    return MESHES[name]


def tileuv(pts, scale):
    a, b, c = Vector(pts[0]), Vector(pts[1]), Vector(pts[2])
    n = (b - a).cross(c - a)
    if n.length < 1e-9:
        n = Vector((0, 0, 1))
    n.normalize()
    if abs(n.y) > 0.7:
        return [(p[0] / scale, -p[2] / scale) for p in pts]
    t = Vector((-n.z, 0, n.x)).normalized()
    return [((Vector(p).dot(t)) / scale, p[1] / scale) for p in pts]


SCALE = {}


def quad(mat, pts, uvs=None, smooth=False):
    M(mat).face(pts, uvs or tileuv(pts, SCALE.get(mat, 2.0)), smooth)


def box(mat, x0, x1, y0, y1, z0, z1, skip=''):
    P = lambda x, y, z: (x, y, z)
    F = {'+z': [P(x0, y0, z1), P(x1, y0, z1), P(x1, y1, z1), P(x0, y1, z1)], '-z': [P(x1, y0, z0), P(x0, y0, z0), P(x0, y1, z0), P(x1, y1, z0)],
         '+x': [P(x1, y0, z1), P(x1, y0, z0), P(x1, y1, z0), P(x1, y1, z1)], '-x': [P(x0, y0, z0), P(x0, y0, z1), P(x0, y1, z1), P(x0, y1, z0)],
         '+y': [P(x0, y1, z1), P(x1, y1, z1), P(x1, y1, z0), P(x0, y1, z0)], '-y': [P(x0, y0, z0), P(x1, y0, z0), P(x1, y0, z1), P(x0, y0, z1)]}
    for k, pts in F.items():
        if k not in skip:
            quad(mat, pts)


def obox(mat, cx, cz, ang, hw, hl, y0, y1, skip=''):
    """box rotated about y by ang (rad), half sizes hw (along local x) and hl (along local z)"""
    c, s = math.cos(ang), math.sin(ang)
    R = lambda x, z: (cx + x * c + z * s, cz - x * s + z * c)
    corners = [R(-hw, hl), R(hw, hl), R(hw, -hl), R(-hw, -hl)]
    prism(mat, corners, y0, y1, caps='top' if 'b' in skip else 'both')


def prism(mat, poly, y0, y1, caps='both', walls=True, wall_mat=None):
    """poly: list of (x,z) counter-clockwise seen from above (+y). Extrude y0..y1."""
    n = len(poly)
    area = sum(poly[i][0] * poly[(i + 1) % n][1] - poly[(i + 1) % n][0] * poly[i][1] for i in range(n))
    if area > 0:       # make it clockwise in (x,z) => counter-clockwise seen from +y (z toward viewer)
        poly = poly[::-1]
    if walls:
        for i in range(n):
            (ax, az), (bx, bz) = poly[i], poly[(i + 1) % n]
            quad(wall_mat or mat, [(ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az)])
    if caps in ('both', 'top'):
        tris = triangulate(poly)
        for t in tris:
            quad(mat, [(poly[k][0], y1, poly[k][1]) for k in t])
    if caps == 'both':
        for t in triangulate(poly):
            quad(mat, [(poly[k][0], y0, poly[k][1]) for k in t[::-1]])


def triangulate(poly):
    # ear clipping on (x, z) with orientation such that seen from +y it is CCW: in (x, -z) plane CCW
    pts = [(p[0], -p[1]) for p in poly]
    idx = list(range(len(pts)))
    def cross(o, a, b):
        return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
    sgn = 1 if sum(pts[i][0] * pts[(i + 1) % len(pts)][1] - pts[(i + 1) % len(pts)][0] * pts[i][1] for i in range(len(pts))) > 0 else -1
    out, guard = [], 0
    while len(idx) > 3 and guard < 10000:
        guard += 1
        for k in range(len(idx)):
            i0, i1, i2 = idx[k - 1], idx[k], idx[(k + 1) % len(idx)]
            a, b, c = pts[i0], pts[i1], pts[i2]
            if cross(a, b, c) * sgn <= 1e-9:
                continue
            if any(cross(a, b, pts[j]) * sgn > 0 and cross(b, c, pts[j]) * sgn > 0 and cross(c, a, pts[j]) * sgn > 0 for j in idx if j not in (i0, i1, i2)):
                continue
            out.append((i0, i1, i2) if sgn > 0 else (i0, i2, i1)); idx.pop(k); break
        else:
            break
    if len(idx) == 3:
        out.append(tuple(idx) if sgn > 0 else (idx[0], idx[2], idx[1]))
    return out


def cyl(mat, cx, cz, y0, y1, r0, r1=None, seg=16, cap=True, smooth=True):
    r1 = r0 if r1 is None else r1
    for i in range(seg):
        a0, a1 = i / seg * TAU, (i + 1) / seg * TAU
        p = [(cx + math.cos(a0) * r0, y0, cz + math.sin(a0) * r0), (cx + math.cos(a1) * r0, y0, cz + math.sin(a1) * r0),
             (cx + math.cos(a1) * r1, y1, cz + math.sin(a1) * r1), (cx + math.cos(a0) * r1, y1, cz + math.sin(a0) * r1)]
        u0, u1 = i / seg * TAU * max(r0, 0.3) / 2, (i + 1) / seg * TAU * max(r0, 0.3) / 2
        quad(mat, p[::-1], [(u0, y0 / 2), (u1, y0 / 2), (u1, y1 / 2), (u0, y1 / 2)][::-1], smooth)
        if cap and r1 > 0:
            quad(mat, [(cx, y1, cz), (cx + math.cos(a1) * r1, y1, cz + math.sin(a1) * r1), (cx + math.cos(a0) * r1, y1, cz + math.sin(a0) * r1)])


def dome(mat, cx, cz, y0, r, h, seg=16, rings=6, smooth=True, bulb=0.0):
    prev = None
    for j in range(rings + 1):
        t = j / rings; ang = t * math.pi / 2
        rr = r * math.cos(ang) * (1 + bulb * math.sin(ang * 2)); yy = y0 + h * math.sin(ang)
        ring = [(cx + math.cos(i / seg * TAU) * rr, yy, cz + math.sin(i / seg * TAU) * rr) for i in range(seg)]
        if prev:
            for i in range(seg):
                k = (i + 1) % seg
                quad(mat, [prev[i], ring[i], ring[k], prev[k]], None, smooth)
        prev = ring


def atlas_uv(atlas, key, flip=False):
    x, y, w, h = RECTS[atlas][key]
    u0, u1, v0, v1 = x / 2048, (x + w) / 2048, 1 - (y + h) / 2048, 1 - y / 2048
    inset = 0.5 / 2048
    u0, u1, v0, v1 = u0 + inset, u1 - inset, v0 + inset, v1 - inset
    if flip:
        u0, u1 = u1, u0
    return [(u0, v0), (u1, v0), (u1, v1), (u0, v1)]


def decal(mat, atlas, key, cx, cy, z, w, h, ang=0.0, ox=0.0, oz=0.0, flip=False):
    """vertical decal facing +z rotated by ang about y (about origin ox,oz)"""
    c, s = math.cos(ang), math.sin(ang)
    def T(x, y, zz):
        return (ox + x * c + zz * s, y, oz - x * s + zz * c)
    pts = [T(cx - w / 2, cy - h / 2, z), T(cx + w / 2, cy - h / 2, z), T(cx + w / 2, cy + h / 2, z), T(cx - w / 2, cy + h / 2, z)]
    quad(mat, pts, atlas_uv(atlas, key, flip))


def arch_wall(mat, x0, x1, ytop, z, openings, depth=0.0, inner_mat=None, seg=10, facing=1):
    """Wall plane at z (facing +z if facing=1) from x0..x1, 0..ytop, with arched openings [(xc, w, spring)].
    depth>0 adds reveals (soffits and jambs) of that thickness going -z."""
    xs = sorted(openings)
    cur = x0
    for (xc, w, hs) in xs:
        a, b = xc - w / 2, xc + w / 2
        if a > cur:
            quad(mat, [(cur, 0, z), (a, 0, z), (a, ytop, z), (cur, ytop, z)])
        # jambs up to spring
        quad(mat, [(a, hs, z), (a, ytop, z), (a, ytop, z), (a, hs, z)]) if False else None
        r = w / 2
        arc = [(xc - math.cos(t / seg * math.pi) * r, hs + math.sin(t / seg * math.pi) * r) for t in range(seg + 1)]
        for t in range(seg):
            (px, py), (qx, qy) = arc[t], arc[t + 1]
            quad(mat, [(px, py, z), (qx, qy, z), (qx, ytop, z), (px, ytop, z)])
        if depth > 0:
            im = inner_mat or mat
            quad(im, [(a, 0, z - depth), (a, 0, z), (a, hs, z), (a, hs, z - depth)])
            quad(im, [(b, 0, z), (b, 0, z - depth), (b, hs, z - depth), (b, hs, z)])
            for t in range(seg):
                (px, py), (qx, qy) = arc[t], arc[t + 1]
                quad(im, [(px, py, z), (px, py, z - depth), (qx, qy, z - depth), (qx, qy, z)])
        cur = b
    if x1 > cur:
        quad(mat, [(cur, 0, z), (x1, 0, z), (x1, ytop, z), (cur, ytop, z)])


def grime(mat, a, b, y0, y1, out=0.012, kind='base'):
    """dirt overlay strip along wall segment a->b (x,z) from y0..y1, pushed `out` metres along the outward normal"""
    (ax, az), (bx, bz) = a, b
    L = math.hypot(bx - ax, bz - az)
    if L < 0.2:
        return
    nx, nz = (bz - az) / L, -(bx - ax) / L        # right-hand normal of a->b in (x,z)
    ax, az, bx, bz = ax + nx * out, az + nz * out, bx + nx * out, bz + nz * out
    v0, v1 = (0.0, 0.5) if kind == 'base' else (0.5, 1.0)
    u1 = L / 6.0
    quad(mat, [(ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az)], [(0, v0), (u1, v0), (u1, v1), (0, v1)])


# ------------------------------------------------------------------ materials
def material(name, color=(1, 1, 1), rough=0.8, metal=0.0, tex=None, normal=None, nstrength=1.0, alpha=None, emit=None, emit_tex=False, blend=False, cull=True):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (*color, 1)
    bsdf.inputs['Roughness'].default_value = rough
    bsdf.inputs['Metallic'].default_value = metal
    img_node = None
    if tex:
        img_node = nt.nodes.new('ShaderNodeTexImage'); img_node.image = load_img(tex)
        if color != (1, 1, 1):
            mix = nt.nodes.new('ShaderNodeMix'); mix.data_type = 'RGBA'; mix.blend_type = 'MULTIPLY'
            mix.inputs['Factor'].default_value = 1.0
            nt.links.new(img_node.outputs['Color'], mix.inputs[6]); mix.inputs[7].default_value = (*color, 1)
            nt.links.new(mix.outputs[2], bsdf.inputs['Base Color'])
        else:
            nt.links.new(img_node.outputs['Color'], bsdf.inputs['Base Color'])
        if alpha is not None:
            nt.links.new(img_node.outputs['Alpha'], bsdf.inputs['Alpha'])
    if normal:
        nimg = nt.nodes.new('ShaderNodeTexImage'); nimg.image = load_img(normal, data=True)
        nm = nt.nodes.new('ShaderNodeNormalMap'); nm.inputs['Strength'].default_value = nstrength
        nt.links.new(nimg.outputs['Color'], nm.inputs['Color']); nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    if emit is not None:
        bsdf.inputs['Emission Strength'].default_value = 1.0
        if emit_tex and img_node:
            nt.links.new(img_node.outputs['Color'], bsdf.inputs['Emission Color'])
        else:
            bsdf.inputs['Emission Color'].default_value = (*emit, 1)
    if alpha is not None:
        try:
            m.surface_render_method = 'BLENDED' if blend else 'DITHERED'
        except Exception:
            pass
        m.blend_method = 'BLEND' if blend else 'CLIP'
        if not blend:
            m.alpha_threshold = alpha
    m.use_backface_culling = cull
    return m


IMGS = {}


def load_img(path, data=False):
    if path in IMGS:
        return IMGS[path]
    im = bpy.data.images.load(path)
    if data:
        im.colorspace_settings.name = 'Non-Color'
    IMGS[path] = im
    return im


def srgb(h):
    c = [((h >> s) & 255) / 255 for s in (16, 8, 0)]
    return tuple(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c)


def make_aux_textures():
    """grime strip (base splash + monsoon streaks), solar cell grid, interior floor tiles: written next to the atlases"""
    out = {}
    rs = np.random.default_rng(7)
    # grime: 1024 wide x 512 tall; lower half = base splash (alpha high at the bottom), upper half = streaks hanging from the top
    W, H = 1024, 512
    img = np.zeros((H, W, 4), np.float32)
    img[..., 0], img[..., 1], img[..., 2] = 0.30, 0.25, 0.19
    # splash (rows H/2..H in image space = v 0..0.5, bottom of image = v0)
    y = np.linspace(1, 0, H // 2)[:, None]           # 1 at top of the band -> 0 at the bottom
    noise = rs.random((H // 2, W)) * 0.25
    cols = np.convolve(rs.random(W), np.ones(31) / 31, 'same')[None, :]
    a = np.clip((1 - y) ** 1.6 * (0.55 + 0.45 * cols) + noise * (1 - y) * 0.6, 0, 0.85)
    img[H // 2:, :, 3] = a
    # streaks (rows 0..H/2 = v 0.5..1; top of image = top of wall)
    st = np.zeros((H // 2, W), np.float32)
    x = 0
    while x < W:
        w = rs.integers(2, 14); L = rs.uniform(0.2, 1.0); s = rs.uniform(0.15, 0.6)
        prof = np.clip(1 - np.linspace(0, 1, H // 2) / L, 0, 1) ** 1.3 * s
        st[:, x:x + w] = np.maximum(st[:, x:x + w], prof[:, None] * (0.6 + 0.4 * rs.random(min(w, W - x)))[None, :])
        x += w + rs.integers(0, 30)
    st[:12, :] = np.maximum(st[:12, :], 0.55)
    st = st * (0.7 + 0.3 * rs.random(st.shape))
    img[:H // 2, :, 3] = np.clip(st, 0, 0.8)
    img[:H // 2, :, 0:3] = [0.22, 0.21, 0.18]
    out['grime'] = save_np('grime.png', img)
    # solar panels: 256x256 dark-blue cells with silver frame lines
    S = 256; im = np.zeros((S, S, 4), np.float32); im[..., 3] = 1
    im[..., 0:3] = [0.05, 0.08, 0.16]
    for k in range(0, S, 32):
        im[k:k + 2, :, 0:3] = [0.55, 0.58, 0.62]; im[:, k:k + 2, 0:3] = [0.55, 0.58, 0.62]
    im[..., 0:3] += rs.random((S, S, 1)) * 0.03
    out['solar'] = save_np('solar.png', im)
    # floor tiles: 512 granite-ish 600mm tiles (inside the booking hall / porch floor)
    S = 512; im = np.ones((S, S, 4), np.float32)
    base = 0.36 + rs.random((S, S)) * 0.12
    im[..., 0], im[..., 1], im[..., 2] = base * 1.02, base * 0.95, base * 0.9
    for k in range(0, S, 128):
        im[k:k + 3, :, 0:3] = 0.18; im[:, k:k + 3, 0:3] = 0.18
    out['floor'] = save_np('floor.png', im)
    return out


def save_np(name, arr):
    H, W = arr.shape[:2]
    im = bpy.data.images.new(name, W, H, alpha=True)
    im.pixels.foreach_set(np.flipud(arr).astype(np.float32).ravel())
    p = os.path.join(SRC, name)
    im.filepath_raw = p; im.file_format = 'PNG'; im.save()
    bpy.data.images.remove(im)
    return p


# ------------------------------------------------------------------ STATION
def build_station(lod):
    F = frame(STATION_OSM, 338.4)
    pts = F['pts']
    S = 'station'
    # the long front: edge (12.3,-47.9) -> (72.2,103.6) of the OSM way, index 4 -> 5
    fa, fb = Vector((pts[4][0], 0, pts[4][1])), Vector((pts[5][0], 0, pts[5][1]))
    zf = (fa.z + fb.z) / 2                      # facade plane (local z) of the long front
    xa, xb = min(fa.x, fb.x), max(fa.x, fb.x)   # x extent of the long front
    H = 11.2                                    # two storeys + parapet (the 2002 extra floor, clad in 2018)
    SCALE.update({'plaster_white': 3.0, 'plaster_grey': 3.0, 'concrete': 2.5, 'jali': 2.2, 'stone_floor': 1.2, 'solar': 2.0, 'steel': 1.0})
    # body: the whole OSM polygon extruded; roof cap concrete, walls white plaster
    prism('roof_concrete', pts, 0, H, caps='top', wall_mat='plaster_white')
    # crisp parapet coping + red-and-cream Indo-Saracenic cornice band all round
    n = len(pts)
    poly = pts[::-1] if sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n)) > 0 else pts
    for i in range(n):
        (ax, az), (bx, bz) = poly[i], poly[(i + 1) % n]
        L = math.hypot(bx - ax, bz - az); nx, nz = (bz - az) / L, -(bx - ax) / L
        o = 0.14
        quad('terracotta_red', [(ax + nx * o, H - 0.55, az + nz * o), (bx + nx * o, H - 0.55, bz + nz * o), (bx + nx * o, H - 0.15, bz + nz * o), (ax + nx * o, H - 0.15, az + nz * o)])
        quad('porch_cream', [(ax + nx * o, H, az + nz * o), (bx + nx * o, H, bz + nz * o), (bx + nx * o, H + 0.42, bz + nz * o), (ax + nx * o, H + 0.42, az + nz * o)])
        quad('porch_cream', [(ax + nx * o, H + 0.42, az + nz * o), (bx + nx * o, H + 0.42, bz + nz * o), (bx - nx * 0.25, H + 0.42, bz - nz * 0.25), (ax - nx * 0.25, H + 0.42, az - nz * 0.25)])
        quad('terracotta_red', [(ax + nx * o, H - 0.15, az + nz * o), (ax, H - 0.15, az), (bx, H - 0.15, bz), (bx + nx * o, H - 0.15, bz + nz * o)])

    # local helper: position along the long front, s metres from its west (left, low-x) end... front runs along x
    ang = math.atan2(-(fb.z - fa.z), fb.x - fa.x) if fb.x > fa.x else math.atan2(-(fa.z - fb.z), fa.x - fb.x)
    left = fa if fa.x < fb.x else fb

    def along(s, out=0.0):
        """point on the long front s metres from its left end, pushed `out` metres outward (+z-ish)"""
        c, sn = math.cos(ang), math.sin(ang)
        return (left.x + s * c + out * sn, left.z - s * sn + out * c)

    flen = (fb - fa).length
    # everything on the front is authored in a 'front frame' (u along, w outward) and mapped with along()
    c0, s0 = math.cos(ang), math.sin(ang)

    def FP(u, y, w):
        x, z = along(u, w)
        return (x, y, z)

    def fquad(mat, u0, u1, y0, y1, w, uvs=None):
        quad(mat, [FP(u0, y0, w), FP(u1, y0, w), FP(u1, y1, w), FP(u0, y1, w)], uvs)

    def fbox(mat, u0, u1, y0, y1, w0, w1, skip=''):
        P = [FP(u0, 0, w1), FP(u1, 0, w1), FP(u1, 0, w0), FP(u0, 0, w0)]
        cx = sum(p[0] for p in P) / 4; cz = sum(p[2] for p in P) / 4
        obox(mat, cx, cz, ang, (u1 - u0) / 2, (w1 - w0) / 2, y0, y1, skip)

    def fdecal(key, u, y, w, wd, ht, atlas='station', mat='decal_station', flip=False):
        quad(mat, [FP(u - wd / 2, y - ht / 2, w), FP(u + wd / 2, y - ht / 2, w), FP(u + wd / 2, y + ht / 2, w), FP(u - wd / 2, y + ht / 2, w)], atlas_uv(atlas, key, flip))

    # s runs from the east end (left, seen from the forecourt) to the corner where the west block juts forward.
    # The entrance tower stands opposite Mahavir Mandir (temple centre projects to local x ~ -2).
    TU = -2.0 - left.x
    # ---- murals (gold on white), as on the 2018-19 facade: left of the tower Bodhi tree, Buddha, heritage panel;
    # right of it a second Bodhi tree and the sun-ray spiral on the corner
    fdecal('bodhiB', TU + 22.0, 5.8, 0.03, 24, 11.4)
    fdecal('spiral', flen - 5.2, 5.6, 0.03, 9.6, 11.0)
    fdecal('bodhiA', TU - 23.5, 5.8, 0.03, 24, 11.4)
    fdecal('buddha', TU - 40.0, 5.6, 0.03, 8.8, 10.8)
    fdecal('heritage', TU - 58.0, 5.7, 0.03, 24, 11.2)
    fdecal('bodhiB', TU - 80.0, 5.6, 0.03, 20, 10, flip=True)
    # ground-floor openings along the front: dark recessed doorways, terracotta arch surrounds & shuttered rooms
    for u in list(range(4, int(TU - 13), 8)) + list(range(int(TU + 14), int(flen) - 12, 8)):
        fbox('interior_dark', u - 1.4, u + 1.4, 0, 3.2, -0.05, 0.02, skip='-y')
        fbox('terracotta_red', u - 1.75, u - 1.45, 0, 3.55, 0.0, 0.14)
        fbox('terracotta_red', u + 1.45, u + 1.75, 0, 3.55, 0.0, 0.14)
        fbox('terracotta_red', u - 1.8, u + 1.8, 3.25, 3.55, 0.0, 0.16)
        fquad('steel_frame', u - 1.6, u + 1.6, 3.2, 3.45, 0.05)
        fdecal('resv' if u % 2 else 'enquiry', u, 3.85, 0.08, 2.6, 0.65)
    fdecal('gate1', TU - 40.0, 3.85, 0.09, 3.6, 0.9)
    # horizontal red-and-cream Indo-Saracenic fascia band & vertical pilasters along front
    fbox('terracotta_red', 1.0, flen - 1.0, 4.45, 4.78, 0.0, 0.14)
    fbox('porch_cream', 1.0, flen - 1.0, 4.78, 4.96, 0.0, 0.16)
    for u in range(8, int(flen) - 4, 16):
        if abs(u - TU) < 12:
            continue
        fbox('terracotta_red', u - 0.35, u + 0.35, 0.0, H - 0.55, 0.0, 0.10)
    # continuous backlit 2nd-floor concourse gallery glass wings flanking the central porch (as in Patna Junction photos)
    for (wing0, wing1) in ((1.5, TU - 12.0), (TU + 12.0, flen - 2.0)):
        fbox('terracotta_red', wing0, wing1, 5.25, 5.55, 0.0, 0.22)
        fbox('terracotta_red', wing0, wing1, 8.55, 8.85, 0.0, 0.22)
        u = wing0 + 1.5
        while u < wing1 - 3.0:
            # Avoid occluding the Bodhi/Heritage gold murals
            if (abs(u - (TU - 23.5)) < 11 or abs(u - (TU + 22.0)) < 11 or abs(u - (TU - 58.0)) < 11):
                u += 4.0
                continue
            fbox('steel_frame', u - 1.55, u + 1.55, 5.55, 8.55, -0.02, 0.06)
            fquad('concourse_glass', u - 1.42, u + 1.42, 5.65, 8.45, 0.07)
            u += 3.3

    # ---- entrance tower: jali-clad, semicircular crest, railway roundel, backlit signage, LED departure board
    TW, TH, TD = 16.6, 15.2, 1.6
    fbox('jali', TU - TW / 2, TU + TW / 2, 0, TH, -0.5, TD)
    fbox('terracotta_red', TU - TW / 2 - 0.3, TU - TW / 2 + 0.4, 0, TH + 0.3, -0.5, TD + 0.15)
    fbox('terracotta_red', TU + TW / 2 - 0.4, TU + TW / 2 + 0.3, 0, TH + 0.3, -0.5, TD + 0.15)
    fbox('terracotta_red', TU - TW / 2 - 0.35, TU + TW / 2 + 0.35, TH - 0.4, TH + 0.25, -0.5, TD + 0.2)
    R = 4.8; segs = 18
    for k in range(segs):
        a0, a1 = math.pi * k / segs, math.pi * (k + 1) / segs
        p0, p1 = (TU - math.cos(a0) * R, TH + math.sin(a0) * R), (TU - math.cos(a1) * R, TH + math.sin(a1) * R)
        quad('jali', [FP(TU, TH, TD), FP(p0[0], p0[1], TD), FP(p1[0], p1[1], TD)])
        quad('jali', [FP(TU, TH, -0.5), FP(p1[0], p1[1], -0.5), FP(p0[0], p0[1], -0.5)])
        quad('terracotta_red', [FP(p0[0], p0[1], TD), FP(p0[0], p0[1], -0.5), FP(p1[0], p1[1], -0.5), FP(p1[0], p1[1], TD)])
    fdecal('emblem', TU, TH + 0.4, TD + 0.05, 4.6, 4.6)
    fbox('steel_dark', TU - 7.8, TU + 7.8, 12.0, 14.3, TD, TD + 0.22)
    fdecal('mainSign', TU, 13.15, TD + 0.24, 15.2, 2.15, mat='sign_lit')
    fbox('steel_dark', TU - 4.1, TU + 4.1, 6.9, 11.3, TD, TD + 0.35)
    fdecal('led', TU, 9.1, TD + 0.37, 7.6, 3.8, mat='screen')
    # rooftop letter boards & oxide-red central crown parapet (पटना जं. | PATNA JN. | Urdu crest, per night photo)
    fbox('terracotta_red', TU - 15.2, TU + 15.2, H + 0.1, H + 2.8, -0.4, 0.85)
    fbox('porch_cream', TU - 15.4, TU + 15.4, H + 2.8, H + 3.15, -0.45, 0.95)
    for (u, key, y) in ((TU - 11.4, 'signHi', H + 3.9), (TU + 11.4, 'signEn', H + 3.9), (TU + 11.4, 'signUr', H + 5.25)):
        fdecal(key, u, y, 0.6, 5.8, 1.4 if key != 'signUr' else 1.2, mat='sign_lit')
        quad('steel_frame', [FP(u - 2.9, y - 0.72, 0.55), FP(u + 2.9, y - 0.72, 0.55), FP(u + 2.9, y + 0.72, 0.55), FP(u - 2.9, y + 0.72, 0.55)][::-1])
        for du in (-2.2, 0, 2.2):
            fbox('steel_frame', u + du - 0.05, u + du + 0.05, H + 3.15, y - 0.65, 0.4, 0.5)
    # Indo-Saracenic rooftop chhatri pavilions flanking the tower & corners
    for u in (TU - 30.0, TU + 30.0, TU - 64.0, TU + 64.0):
        if u < 4.0 or u > flen - 4.0:
            continue
        cx, cz = along(u, -2.2)
        cyl('terracotta_red', cx, cz, H, H + 0.45, 2.35, seg=8)
        for k in range(8):
            a = k / 8 * TAU
            cyl('porch_cream', cx + math.cos(a) * 1.85, cz + math.sin(a) * 1.85, H + 0.45, H + 3.0, 0.15, seg=8, cap=False)
        cyl('terracotta_red', cx, cz, H + 3.0, H + 3.45, 2.45, seg=8)
        dome('porch_cream', cx, cz, H + 3.45, 2.15, 1.85, seg=16, rings=5, bulb=0.12)
        cyl('gold', cx, cz, H + 5.3, H + 6.1, 0.16, 0.02, seg=8)
    # ---- porch: three arches, cream with brown dado (2024 repaint), single storey, interior hall behind
    PW, PD, PH = 21.0, 7.5, 5.6
    p0u, p1u = TU - PW / 2, TU + PW / 2
    w0, w1 = TD, TD + PD
    arches = [(TU, 5.4, 2.6), (TU - 6.9, 3.8, 2.4), (TU + 6.9, 3.8, 2.4)]
    # front arched wall in front frame -> build in a temporary local frame then map: write a mapper
    def mapq(mat, q, uvs=None):
        quad(mat, [FP(p[0], p[1], p[2]) for p in q], uvs)
    # front face (w = w1) arched
    tmp = Mesh(); keep = MESHES.get('porch_cream')
    MESHES['__tmp'] = tmp
    arch_wall('__tmp', p0u, p1u, PH, w1, arches, depth=0.6, inner_mat='__tmp')
    MESHES.pop('__tmp')
    for f, uv in zip(tmp.f, tmp.uv):
        q = [tmp.v[i] for i in f]
        mapq('porch_cream', q)
    # sides and roof of the porch
    fquad('porch_cream', p0u, p0u, 0, PH, 0)   # placeholder no-op (zero width)
    quad('porch_cream', [FP(p0u, 0, w0), FP(p0u, 0, w1 - 0.6), FP(p0u, PH, w1 - 0.6), FP(p0u, PH, w0)][::-1])
    quad('porch_cream', [FP(p1u, 0, w0), FP(p1u, 0, w1 - 0.6), FP(p1u, PH, w1 - 0.6), FP(p1u, PH, w0)])
    fbox('porch_cream', p0u - 0.3, p1u + 0.3, PH, PH + 0.45, w0, w1 + 0.3)          # roof slab with drip edge
    fbox('porch_cream', p0u - 0.3, p1u + 0.3, PH + 0.45, PH + 1.2, w1 + 0.05, w1 + 0.3)   # parapet front
    fbox('porch_cream', p0u - 0.3, p0u, PH + 0.45, PH + 1.2, w0, w1 + 0.3)
    fbox('porch_cream', p1u, p1u + 0.3, PH + 0.45, PH + 1.2, w0, w1 + 0.3)
    # brown dado / pilaster bases, red-and-cream trim, and glowing Patna Junction porch fascia sign
    for (xc, w, hs) in arches:
        for side in (-1, 1):
            u = xc + side * (w / 2 + 0.45)
            fbox('brown_paint', u - 0.45, u + 0.45, 0, 1.4, w1, w1 + 0.08)
    fbox('brown_paint', p0u, p0u + 0.9, 0, 1.4, w1, w1 + 0.08); fbox('brown_paint', p1u - 0.9, p1u, 0, 1.4, w1, w1 + 0.08)
    fbox('terracotta_red', p0u - 0.35, p1u + 0.35, PH + 0.1, PH + 0.42, w0, w1 + 0.34)
    fbox('steel_dark', TU - 5.9, TU + 5.9, PH + 0.42, PH + 1.98, w1 + 0.12, w1 + 0.36)
    fdecal('mainSign', TU, PH + 1.2, w1 + 0.38, 11.4, 1.46, mat='sign_lit')
    fdecal('board1861', TU, PH - 0.55, w1 + 0.04, 4.6, 0.95, mat='sign_lit')
    fdecal('loveP', TU - 6.9, PH - 0.55, w1 + 0.04, 3.2, 0.9)
    fdecal('tickets', TU + 6.9, PH - 0.55, w1 + 0.04, 3.2, 0.8)
    # chhatri caps on the porch parapet corners (red-and-cream Indo-Saracenic contrast + gold finials)
    for u in (p0u + 0.4, TU - 6.4, TU + 6.4, p1u - 0.4):
        cx, cz = along(u, w1 + 0.1)
        for d in ((-0.45, -0.45), (0.45, -0.45), (0.45, 0.45), (-0.45, 0.45)):
            cyl('porch_cream', cx + d[0] * 0.9, cz + d[1] * 0.9, PH + 1.2, PH + 2.2, 0.09, seg=6, cap=False)
        cyl('terracotta_red', cx, cz, PH + 2.2, PH + 2.42, 0.85, seg=8)
        dome('porch_cream', cx, cz, PH + 2.42, 0.78, 0.65, seg=12, rings=4, bulb=0.1)
        cyl('gold', cx, cz, PH + 3.07, PH + 3.45, 0.08, 0.015, seg=8)
    # interior booking hall inside the porch: floor, ceiling, back wall with counters, lights
    if lod == 0:
        fbox('stone_floor', p0u + 0.2, p1u - 0.2, 0.0, 0.05, w0, w1 - 0.6, skip='-y')
        quad('ceiling', [FP(p0u, PH - 0.4, w0), FP(p1u, PH - 0.4, w0), FP(p1u, PH - 0.4, w1 - 0.6), FP(p0u, PH - 0.4, w1 - 0.6)])
        quad('interior_wall', [FP(p0u + 0.1, 0, w0 + 0.02), FP(p1u - 0.1, 0, w0 + 0.02), FP(p1u - 0.1, PH, w0 + 0.02), FP(p0u + 0.1, PH, w0 + 0.02)])
        # inner side walls
        quad('interior_wall', [FP(p0u + 0.12, 0, w1 - 0.6), FP(p0u + 0.12, 0, w0), FP(p0u + 0.12, PH, w0), FP(p0u + 0.12, PH, w1 - 0.6)])
        quad('interior_wall', [FP(p1u - 0.12, 0, w0), FP(p1u - 0.12, 0, w1 - 0.6), FP(p1u - 0.12, PH, w1 - 0.6), FP(p1u - 0.12, PH, w0)])
        # ticket windows + counter
        for k in range(6):
            u = p0u + 2.5 + k * 3.2
            fbox('counter_wood', u - 1.2, u + 1.2, 0, 1.05, w0 + 0.02, w0 + 0.7)
            fquad('window_lit', u - 0.8, u + 0.8, 1.15, 2.2, w0 + 0.04)
            fdecal('tickets' if k % 2 else 'resv', u, 2.65, w0 + 0.05, 2.2, 0.55)
        # recessed glazed railway concourse entrance doors (no blown-out white patch)
        fbox('steel_frame', TU - 2.45, TU + 2.45, 0.0, 3.55, w0, w0 + 0.14)
        fquad('window_lit_warm', TU - 2.25, TU + 2.25, 0.08, 3.35, w0 + 0.16)
        fbox('steel_frame', TU - 0.06, TU + 0.06, 0.08, 3.35, w0 + 0.14, w0 + 0.20)
        for k in range(4):
            u = p0u + 3 + k * 5
            fquad('lamp', u - 0.6, u + 0.6, PH - 0.42, PH - 0.42, w0 + 3)
            quad('lamp', [FP(u - 0.6, PH - 0.42, w0 + 2.7), FP(u + 0.6, PH - 0.42, w0 + 2.7), FP(u + 0.6, PH - 0.42, w0 + 3.3), FP(u - 0.6, PH - 0.42, w0 + 3.3)][::-1])
        # benches
        for k in range(3):
            u = p0u + 4 + k * 6.5
            fbox('steel', u - 1.2, u + 1.2, 0.42, 0.48, w0 + 3.6, w0 + 4.1)
            fbox('steel', u - 1.2, u - 1.1, 0, 0.42, w0 + 3.7, w0 + 4.0); fbox('steel', u + 1.1, u + 1.2, 0, 0.42, w0 + 3.7, w0 + 4.0)
    else:
        fquad('interior_dark', p0u, p1u, 0, PH, w0 + 0.05)
    # forecourt plinth / footpath along the front with kerb
    fbox('concrete', -1.0, flen + 1.0, 0, 0.18, 0, 3.0)
    fbox('kerb', -1.0, flen + 1.0, 0, 0.2, 3.0, 3.25)
    # ---- 100+ ft national flag mast in front of the porch (left of the entrance, as in the photos)
    MU, MW = TU - 2.0, w1 + 14.0
    mx, mz = along(MU, MW)
    cyl('steel_white', mx, mz, 0, 1.0, 2.2, 2.2, seg=8)          # podium
    cyl('steel_white', mx, mz, 1.0, 1.4, 1.6, 1.6, seg=8)
    cyl('steel_white', mx, mz, 1.4, 34.0, 0.42, 0.16, seg=12)
    cyl('steel_white', mx, mz, 34.0, 34.4, 0.38, 0.38, seg=10)
    global FLAG_AT
    FLAG_AT = (mx, mz)
    flagmesh(mx, mz, 33.6, 9.0, 6.0, ang)
    # ---- roof: solar arrays, water tanks, stair rooms, AC units
    if lod == 0:
        for (u0, u1) in ((2, TU - 10), (TU + 10, flen - 2)):
            for row in range(3):
                w = -2.0 - row * 3.4
                u = u0
                while u < u1 - 4:
                    sx, sz = along(u, w)
                    ex, ez = along(min(u + 12, u1), w)
                    p = [(sx, H + 0.7, sz), (ex, H + 0.7, ez)]
                    tx, tz = math.sin(ang) * 1.0, math.cos(ang) * 1.0
                    quad('solar', [(sx, H + 0.55, sz), (ex, H + 0.55, ez), (ex - tx * 2.0, H + 1.35, ez - tz * 2.0), (sx - tx * 2.0, H + 1.35, sz - tz * 2.0)][::-1],
                         [(0, 0), ((min(u + 12, u1) - u) / 2, 0), ((min(u + 12, u1) - u) / 2, 1), (0, 1)])
                    u += 12.5
        # west block: arrays over its whole roof (it reads as solar from the satellite)
        for gx in range(-110, -60, 4):
            for gz in range(-24, 22, 6):
                pass
        for i, (u, w) in enumerate(((TU + 30, -6), (TU + 72, -8), (12, -7))):
            cx, cz = along(u, w)
            cyl('plastic_black', cx, cz, H, H + 1.6, 0.85, seg=12)
            cyl('plastic_black', cx + 2.1, cz, H, H + 1.6, 0.85, seg=12)
        fbox('plaster_grey', TU - 6, TU + 6, H, H + 3.2, -9, -3)
    pc = along(TU, (w0 + w1) / 2 + 0.15)
    tc = along(TU, (TD - 0.5) / 2)
    COLL['station'] = [{'pts': [[round(a, 2), round(b, 2)] for a, b in pts]},
                       {'x': round(pc[0], 2), 'z': round(pc[1], 2), 'hw': round(PW / 2 + 0.3, 2), 'hl': round((PD + 0.3) / 2, 2), 'yaw': round(ang, 4), 'y1': PH + 1.2},
                       {'x': round(tc[0], 2), 'z': round(tc[1], 2), 'hw': TW / 2, 'hl': (TD + 0.5) / 2, 'yaw': round(ang, 4)},
                       {'x': round(mx, 2), 'z': round(mz, 2), 'r': 2.2, 'y1': 1.4}]
    return F


FLAG_AT = (0, 0)
FLAGINFO = {}
COLL = {}


def flagmesh(mx, mz, top, w, h, ang):
    """tricolour on a subdivided sheet (animated in the loader); hoist at the mast, flying along +u"""
    nx, ny = 12, 6
    c, s = math.cos(ang), math.sin(ang)
    for i in range(nx):
        for j in range(ny):
            def P(a, b):
                u = a / nx * w; y = top - h + b / ny * h
                wave = math.sin(a / nx * 5.0) * 0.35 * (a / nx)
                return (mx + 0.4 * c + u * c + wave * s, y, mz - 0.4 * s - u * s + wave * c)
            quad('flag', [P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)], [(i / nx, j / ny), ((i + 1) / nx, j / ny), ((i + 1) / nx, (j + 1) / ny), (i / nx, (j + 1) / ny)])
    FLAGINFO['station'] = {'mast': [mx, mz], 'top': top, 'w': w, 'h': h}


# ------------------------------------------------------------------ MAHAVIR MANDIR
def build_temple(lod):
    F = frame(TEMPLE_OSM, 88.6)       # entrance faces east, onto the station forecourt
    pts = F['pts']
    hx = F['hw']; hz = F['hl']        # half sizes: x (north-south) ~26.5, z ~9.3
    SCALE.update({'marble': 1.2, 'marble_cream': 1.2, 'maroon': 2.0, 'shikhara_white': 2.0, 'concrete': 2.5, 'plaster_white': 3.0})
    PL = 1.05                         # plinth height (six steps)
    box('concrete', -hx, hx, 0, PL, -hz, hz)
    # south base block under the big shikhara (Dholpur sandstone ashlar + dark granite balcony pillars, ref_3.jpg)
    BH = 9.0
    xs0, xs1 = -hx, -4.5
    box('marble_cream', xs0, xs1, PL, PL + 4.6, -hz + 0.7, hz - 0.7)                    # ground floor (recessed)
    box('marble', xs0 - 0.22, xs1 + 0.22, PL + 4.6, PL + 5.15, -hz - 0.05, hz + 0.05)   # first-floor balcony ledge (where 'महावीर मन्दिर, पटना' plaque sits)
    box('interior_dark', xs0 + 0.6, xs1 - 0.6, PL + 5.15, BH - 0.85, -hz + 1.4, hz - 1.4) # shaded open upper mandapa interior
    box('marble', xs0 - 0.32, xs1 + 0.32, BH - 0.85, BH + 0.05, -hz - 0.14, hz + 0.14)  # Doha plaque cornice frieze
    # ground-floor colonnade on the east front (dark granite & sandstone)
    for k in range(9):
        x = xs0 + 1.0 + k * (xs1 - xs0 - 2) / 8
        box('granite', x - 0.32, x + 0.32, PL, PL + 4.6, hz - 0.5, hz + 0.06)
    # upper-floor open balcony granite columns + low parapet wall (ref_3.jpg)
    for k in range(7):
        x = xs0 + 1.5 + k * (xs1 - xs0 - 3) / 6
        box('granite', x - 0.36, x + 0.36, PL + 5.15, BH - 0.85, hz - 0.25, hz + 0.08)
    for k in range(6):
        x0 = xs0 + 1.5 + k * (xs1 - xs0 - 3) / 6 + 0.36; x1 = xs0 + 1.5 + (k + 1) * (xs1 - xs0 - 3) / 6 - 0.36
        quad('decal_temple', [(x0, PL + 5.15, hz - 0.06), (x1, PL + 5.15, hz - 0.06), (x1, PL + 6.25, hz - 0.06), (x0, PL + 6.25, hz - 0.06)], atlas_uv('temple', 'jaali'))
        quad('window_lit_warm', [(x0, PL + 6.25, hz - 0.45), (x1, PL + 6.25, hz - 0.45), (x1, BH - 1.05, hz - 0.45), (x0, BH - 1.05, hz - 0.45)])
    # authentic curved plaque 'महावीर बिनवउँ हनुमाना...' above + 'महावीर मन्दिर, पटना' on balcony wall (ref_3.jpg)
    quad('decal_temple', [(xs0 + 0.4, BH - 0.78, hz + 0.16), (xs1 - 0.4, BH - 0.78, hz + 0.16), (xs1 - 0.4, BH - 0.06, hz + 0.16), (xs0 + 0.4, BH - 0.06, hz + 0.16)], atlas_uv('temple', 'bandHi'))
    quad('decal_temple', [(xs0 + 4.0, PL + 4.62, hz + 0.07), (xs1 - 4.0, PL + 4.62, hz + 0.07), (xs1 - 4.0, PL + 5.14, hz + 0.07), (xs0 + 4.0, PL + 5.14, hz + 0.07)], atlas_uv('temple', 'name'))
    quad('decal_temple', [(-hx + 0.1, BH - 0.78, -6), (-hx + 0.1, BH - 0.78, 6), (-hx + 0.1, BH - 0.06, 6), (-hx + 0.1, BH - 0.06, -6)][::-1], atlas_uv('temple', 'bandHi'))
    # north block: newer three-storey annexe (dharamshala/offices) with recessed dark window frames & parapet
    xn0, xn1 = -4.5, hx
    box('plaster_cream', xn0, xn1, PL, BH + 1.4, -hz + 0.2, hz - 0.2)
    box('marble', xn0, xn1 + 0.2, BH + 1.4, BH + 1.9, -hz, hz)
    # rooftop parapet walls around north block
    for side in (-1, 1):
        box('marble', xn0, xn1 + 0.1, BH + 1.9, BH + 2.75, side * (hz - 0.15) - 0.15, side * (hz - 0.15) + 0.15)
    box('marble', xn1 - 0.2, xn1 + 0.1, BH + 1.9, BH + 2.75, -hz, hz)
    for side in (-1, 1):
        z = side * (hz - .15)
        box('terracotta_red', xn0, xn1 + .15, BH + 2.69, BH + 2.82, z - .19, z + .19)
    box('terracotta_red', xn1 - .24, xn1 + .15, BH + 2.69, BH + 2.82, -hz - .04, hz + .04)
    for fl in range(3):
        y = PL + 1.0 + fl * 3.4
        for k in range(int((xn1 - xn0 - 2) / 2.6)):
            x = xn0 + 2.0 + k * 2.6
            if x > xn1 - 1.5:
                break
            box('steel_dark', x - 0.72, x + 0.72, y - 0.04, y + 1.72, hz - 0.22, hz - 0.10)
            quad('window_lit_warm', [(x - 0.58, y + 0.04, hz - 0.09), (x + 0.58, y + 0.04, hz - 0.09), (x + 0.58, y + 1.60, hz - 0.09), (x - 0.58, y + 1.60, hz - 0.09)])
            box('marble', x - 0.80, x + 0.80, y - 0.14, y - 0.02, hz - 0.2, hz + 0.08)
            box('marble', x - 0.80, x + 0.80, y + 1.72, y + 1.84, hz - 0.2, hz + 0.08)
    # west (back) faces: annexe windows with recessed dark frames and upper jaali panels
    for fl in range(3):
        y = PL + 1.0 + fl * 3.4
        for k in range(int((xn1 - xn0 - 2) / 2.6)):
            x = xn0 + 2.0 + k * 2.6
            if x > xn1 - 1.5:
                break
            box('steel_dark', x - 0.72, x + 0.72, y - 0.04, y + 1.72, -hz + 0.10, -hz + 0.22)
            quad('window_lit_warm', [(x + 0.58, y + 0.04, -hz + 0.09), (x - 0.58, y + 0.04, -hz + 0.09), (x - 0.58, y + 1.60, -hz + 0.09), (x + 0.58, y + 1.60, -hz + 0.09)])
            box('marble', x - 0.80, x + 0.80, y - 0.14, y - 0.02, -hz - 0.08, -hz + 0.2)
            box('marble', x - 0.80, x + 0.80, y + 1.72, y + 1.84, -hz - 0.08, -hz + 0.2)
    for k in range(6):
        x0 = xs0 + 1.5 + k * (xs1 - xs0 - 3) / 6 + 0.35; x1 = xs0 + 1.5 + (k + 1) * (xs1 - xs0 - 3) / 6 - 0.35
        quad('decal_temple', [(x1, PL + 5.6, -hz + 0.28), (x0, PL + 5.6, -hz + 0.28), (x0, BH - 1.0, -hz + 0.28), (x1, BH - 1.0, -hz + 0.28)], atlas_uv('temple', 'jaali'))
        box('steel_dark', x0, x1, PL + 1.15, PL + 3.45, -hz + 0.52, -hz + 0.62)
        quad('window_glass', [(x1 - 0.08, PL + 1.25, -hz + 0.50), (x0 + 0.08, PL + 1.25, -hz + 0.50), (x0 + 0.08, PL + 3.35, -hz + 0.50), (x1 - 0.08, PL + 3.35, -hz + 0.50)])
    # roof terrace slab + parapet over the south block
    box('marble', xs0, xs1, BH, BH + 0.25, -hz + 0.1, hz - 0.1)
    for side in (-1, 1):
        box('marble', xs0, xs1, BH + 0.25, BH + 1.15, side * (hz - 0.1) - 0.15, side * (hz - 0.1) + 0.15)
    box('marble', xs0, xs0 + 0.3, BH + 0.25, BH + 1.15, -hz, hz)
    for side in (-1, 1):
        z = side * (hz - .10)
        box('terracotta_red', xs0 - .05, xs1 + .05, BH + 1.11, BH + 1.26, z - .19, z + .19)
    box('terracotta_red', xs0 - .05, xs0 + .34, BH + 1.11, BH + 1.26, -hz - .02, hz + .02)

    # ---- the two stepped Nagara triratha shikharas: Dholpur sandstone masonry, projecting central ratha spines,
    # maroon shadow bands, gold chakras & delicate night fairy-light LED trims + pink/purple cove (ref_3.jpg & ref_4.jpg)
    def shikhara(cx, cz, base_w, tiers, tier_h, shrink, y0, tag):
        y = y0
        w = base_w
        for t in range(tiers):
            hwid = w / 2
            rw = hwid * 0.46   # central ratha spine half-width
            rp = min(0.55, w * 0.055)
            # Red-painted tower faces with pale projecting cornices, as seen from Station Road.
            box('maroon', cx - hwid, cx + hwid, y, y + tier_h * 0.72, cz - hwid, cz + hwid, skip='-y')
            box('maroon', cx - rw, cx + rw, y, y + tier_h * 0.72, cz - hwid - rp, cz + hwid + rp, skip='-y')
            box('maroon', cx - hwid - rp, cx + hwid + rp, y, y + tier_h * 0.72, cz - rw, cz + rw, skip='-y')
            # Thin carved maroon shadow recess beneath stepped stone cornice
            box('maroon', cx - hwid - 0.06, cx + hwid + 0.06, y + tier_h * 0.62, y + tier_h * 0.74, cz - hwid - 0.06, cz + hwid + 0.06)
            # Sculpted projecting sandstone cornice ledge (cap)
            box('marble', cx - hwid - 0.26, cx + hwid + 0.26, y + tier_h * 0.74, y + tier_h, cz - hwid - 0.26, cz + hwid + 0.26)
            box('marble', cx - rw - 0.18, cx + rw + 0.18, y + tier_h * 0.74, y + tier_h, cz - hwid - rp - 0.22, cz + hwid + rp + 0.22)
            box('marble', cx - hwid - rp - 0.22, cx + hwid + rp + 0.22, y + tier_h * 0.74, y + tier_h, cz - rw - 0.18, cz + rw + 0.18)
            # Delicate fairy-light bulbs spaced along eave & corners + subtle pink/purple mid-tier coves (ref_4.jpg)
            cove_mat = 'led_purple' if t == 2 else 'led_pink' if t == 3 else 'led_yellow'
            if cove_mat in ('led_purple', 'led_pink'):
                for (a, b) in (((cx - hwid - 0.27, cz + hwid + 0.27), (cx + hwid + 0.27, cz + hwid + 0.27)),
                               ((cx + hwid + 0.27, cz + hwid + 0.27), (cx + hwid + 0.27, cz - hwid - 0.27)),
                               ((cx + hwid + 0.27, cz - hwid - 0.27), (cx - hwid - 0.27, cz - hwid - 0.27)),
                               ((cx - hwid - 0.27, cz - hwid - 0.27), (cx - hwid - 0.27, cz + hwid + 0.27))):
                    quad(cove_mat, [(a[0], y + tier_h * 0.69, a[1]), (b[0], y + tier_h * 0.69, b[1]), (b[0], y + tier_h * 0.74, b[1]), (a[0], y + tier_h * 0.74, a[1])])
            nb = max(3, int(w / 1.4))
            for b_i in range(nb):
                bt = (b_i + 0.5) / nb * 2 - 1
                b_off = bt * (hwid + 0.24)
                for (bx, bz) in ((cx + b_off, cz + hwid + 0.27), (cx + b_off, cz - hwid - 0.27), (cx + hwid + 0.27, cz + b_off), (cx - hwid - 0.27, cz + b_off)):
                    by = y + tier_h * 0.73
                    box('led_yellow', bx - 0.045, bx + 0.045, by - 0.045, by + 0.045, bz - 0.045, bz + 0.045)
            for corner in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                kx, kz = cx + corner[0] * (hwid + 0.27), cz + corner[1] * (hwid + 0.27)
                for ky_i in range(3):
                    ky = y + tier_h * (0.20 + ky_i * 0.28)
                    box('led_yellow', kx - 0.045, kx + 0.045, ky - 0.045, ky + 0.045, kz - 0.045, kz + 0.045)
            # Golden lotus/chakra medallion on each central ratha projection (ref_3.jpg)
            if lod == 0 and w > 3.2:
                for (fx, fz, rot) in ((cx, cz + hwid + rp + 0.02, 0), (cx + hwid + rp + 0.02, cz, math.pi / 2), (cx, cz - hwid - rp - 0.02, math.pi), (cx - hwid - rp - 0.02, cz, -math.pi / 2)):
                    decal('decal_temple', 'temple', 'om' if t % 2 else 'swastik', 0, y + tier_h * 0.36, 0, 0.72, 0.72, ang=rot, ox=fx, oz=fz)
            y += tier_h
            w -= shrink
        # Stone amalaka ring + sculpted gold kalash + multi-tier bronze rings + trishul & saffron dhwaja
        cyl('marble', cx, cz, y, y + 0.55, max(w / 2, 0.9), max(w / 2, 0.9) * 0.82, seg=18)
        dome('marble_cream', cx, cz, y + 0.55, max(w / 2, 0.9) * 0.82, 1.05, seg=18, rings=5, bulb=0.22)
        cyl('gold', cx, cz, y + 1.6, y + 2.05, 0.36, 0.58, seg=12)
        dome('gold', cx, cz, y + 2.05, 0.58, 0.95, seg=12, rings=4, bulb=0.3)
        cyl('gold', cx, cz, y + 3.0, y + 4.4, 0.12, 0.02, seg=8)
        cyl('steel', cx + 0.3, cz, y + 0.5, y + 6.8, 0.05, 0.04, seg=6, cap=False)
        flag_tri(cx + 0.3, cz, y + 6.7, 2.7, 1.65, tag)
        return y + 4.4

    top_big = shikhara(-15.5, 0.0, 13.4, 8, 3.15, 1.28, BH + 0.25, 'big')
    top_small = shikhara(0.5, -0.5, 9.2, 6, 2.5, 1.05, BH + 1.9, 'small')
    # Diagonal night string-light festoon between big and small shikhara peaks (visible in ref_3.jpg & ref_4.jpg)
    for k in range(10):
        t = (k + 0.5) / 10
        fx = -15.2 + t * 16.0
        fz = -0.5 * t
        fy = (top_big + 1.6) * (1 - t) + (top_small + 1.6) * t - 2.4 * t * (1 - t)
        box('led_yellow', fx - 0.08, fx + 0.08, fy - 0.08, fy + 0.08, fz - 0.08, fz + 0.08)
    # chhatri pavilion on the north-east of the roof
    cx, cz = 11.5, 5.0; y0 = BH + 1.9
    box('marble', cx - 2.4, cx + 2.4, y0, y0 + 0.4, cz - 2.4, cz + 2.4)
    for k in range(8):
        a = k / 8 * TAU
        cyl('marble', cx + math.cos(a) * 1.9, cz + math.sin(a) * 1.9, y0 + 0.4, y0 + 3.0, 0.14, seg=8, cap=False)
    cyl('shikhara_white', cx, cz, y0 + 3.0, y0 + 3.35, 2.6, 2.6, seg=16)
    cyl('maroon', cx, cz, y0 + 3.35, y0 + 3.9, 2.3, 1.9, seg=16)
    dome('shikhara_white', cx, cz, y0 + 3.9, 1.8, 1.6, seg=16, rings=5, bulb=0.15)
    cyl('gold', cx, cz, y0 + 5.5, y0 + 6.4, 0.18, 0.02, seg=8)
    flag_tri(cx, cz, y0 + 7.2, 1.6, 1.0, 'chhatri')
    cyl('steel', cx, cz, y0 + 5.5, y0 + 7.3, 0.04, seg=6, cap=False)

    # ---- ornate arched entrance gate on the east, in front of the big shikhara
    gx = -16.0
    for k in range(6):
        box('marble', gx - 3.6, gx + 3.6, k * PL / 6, (k + 1) * PL / 6, hz + (6 - k) * 0.34 - 0.34, hz + (6 - k) * 0.34)
    gz0, gz1 = hz, hz + 2.6
    for side in (-1, 1):
        px = gx + side * 2.9
        box('marble', px - 0.55, px + 0.55, PL, PL + 0.55, gz0 - 0.1, gz1 + 0.15)           # moulded pillar base
        box('marble', px - 0.44, px + 0.44, PL + 0.55, PL + 4.55, gz0, gz1)                 # carved shaft
        box('maroon', px - 0.52, px + 0.52, PL + 4.55, PL + 5.05, gz0 - 0.05, gz1 + 0.1)    # vermilion capital
        # golden kalash finials on gate corners
        cyl('gold', px, gz1 + 0.05, PL + 5.75, PL + 6.1, 0.16, 0.24, seg=10)
        dome('gold', px, gz1 + 0.05, PL + 6.1, 0.24, 0.4, seg=10, rings=4, bulb=0.25)
        cyl('gold', px, gz1 + 0.05, PL + 6.5, PL + 7.1, 0.06, 0.01, seg=8)
    box('marble', gx - 3.7, gx + 3.7, PL + 5.05, PL + 5.75, gz0, gz1 + 0.24)
    # cusped / scalloped Hindu temple arch inside the portal opening
    seg = 18; R0 = 3.7
    for k in range(seg):
        a0, a1 = math.pi * k / seg, math.pi * (k + 1) / seg
        p0 = (gx - math.cos(a0) * R0, PL + 5.75 + math.sin(a0) * R0 * 0.80)
        p1 = (gx - math.cos(a1) * R0, PL + 5.75 + math.sin(a1) * R0 * 0.80)
        quad('marble', [(p0[0], p0[1], gz1 + 0.24), (p1[0], p1[1], gz1 + 0.24), (p1[0], p1[1], gz0), (p0[0], p0[1], gz0)][::-1])
        quad('maroon', [(gx, PL + 5.75, gz1 + 0.25), (p0[0], p0[1], gz1 + 0.25), (p1[0], p1[1], gz1 + 0.25)])
    # inner decorative cusped arch ribs
    for k in range(12):
        a0, a1 = math.pi * k / 12, math.pi * (k + 1) / 12
        r_in = 2.45 - 0.14 * abs(math.sin(a0 * 5.0))
        r_in2 = 2.45 - 0.14 * abs(math.sin(a1 * 5.0))
        q0 = (gx - math.cos(a0) * r_in, PL + 2.55 + math.sin(a0) * r_in)
        q1 = (gx - math.cos(a1) * r_in2, PL + 2.55 + math.sin(a1) * r_in2)
        quad('maroon', [(q0[0], q0[1], gz1 + 0.04), (q1[0], q1[1], gz1 + 0.04), (q1[0], PL + 5.05, gz1 + 0.04), (q0[0], PL + 5.05, gz1 + 0.04)])
    # crown kalash above portal arch
    cyl('gold', gx, gz1 + 0.05, PL + 8.65, PL + 9.0, 0.20, 0.30, seg=10)
    dome('gold', gx, gz1 + 0.05, PL + 9.0, 0.30, 0.5, seg=10, rings=4, bulb=0.25)
    cyl('gold', gx, gz1 + 0.05, PL + 9.5, PL + 10.2, 0.08, 0.015, seg=8)
    quad('decal_temple', [(gx - 0.95, PL + 5.95, gz1 + 0.27), (gx + 0.95, PL + 5.95, gz1 + 0.27), (gx + 0.95, PL + 7.55, gz1 + 0.27), (gx - 0.95, PL + 7.55, gz1 + 0.27)], atlas_uv('temple', 'om'))
    quad('decal_temple', [(gx - 3.45, PL + 5.10, gz1 + 0.26), (gx + 3.45, PL + 5.10, gz1 + 0.26), (gx + 3.45, PL + 5.68, gz1 + 0.26), (gx - 3.45, PL + 5.68, gz1 + 0.26)], atlas_uv('temple', 'name'))
    # iron gates (open leaves) and the sanctum glimpse
    box('iron', gx - 2.3, gx - 0.6, PL, PL + 3.6, gz1 - 0.1, gz1 - 0.02)
    box('iron', gx + 0.6, gx + 2.3, PL, PL + 3.6, gz1 - 0.1, gz1 - 0.02)
    quad('interior_glow', [(gx - 2.3, PL, hz - 0.58), (gx + 2.3, PL, hz - 0.58), (gx + 2.3, PL + 4.4, hz - 0.58), (gx - 2.3, PL + 4.4, hz - 0.58)])
    quad('decal_temple', [(gx - 0.9, PL + 0.6, hz - 0.55), (gx + 0.9, PL + 0.6, hz - 0.55), (gx + 0.9, PL + 2.9, hz - 0.55), (gx - 0.9, PL + 2.9, hz - 0.55)], atlas_uv('temple', 'hanuman'))
    # yellow-and-orange striped festival entry canopy awning extending out over the steps (ref_4.jpg)
    if lod == 0:
        quad('decal_temple', [(gx - 4.4, 3.3, gz1 + 4.2), (gx + 4.4, 3.3, gz1 + 4.2), (gx + 4.4, 4.4, gz1 + 0.15), (gx - 4.4, 4.4, gz1 + 0.15)], atlas_uv('temple', 'canopy'))
        quad('decal_temple', [(gx + 4.4, 3.3, gz1 + 4.2), (gx - 4.4, 3.3, gz1 + 4.2), (gx - 4.4, 4.4, gz1 + 0.15), (gx + 4.4, 4.4, gz1 + 0.15)], atlas_uv('temple', 'canopy'))
        for spx in (gx - 4.2, gx + 4.2):
            cyl('steel', spx, gz1 + 4.1, 0, 3.35, 0.06, seg=6)
    # marigold garlands over the portal
    if lod == 0:
        quad('decal_temple_cut', [(gx - 3.0, PL + 4.0, gz1 + 0.25), (gx + 3.0, PL + 4.0, gz1 + 0.25), (gx + 3.0, PL + 4.9, gz1 + 0.25), (gx - 3.0, PL + 4.9, gz1 + 0.25)], atlas_uv('temple', 'garland'))
    # roof-edge flags (saffron pennants on the parapet)
    for k, x in enumerate((xs0 + 0.5, xs1 - 0.5, xn1 - 0.5)):
        for zz in (-hz + 0.4, hz - 0.4):
            yb = BH + 1.15 if x < xs1 else BH + 1.9
            cyl('steel', x, zz, yb, yb + 3.0, 0.035, seg=6, cap=False)
            flag_tri(x, zz, yb + 2.95, 1.2, 0.8, 'p%d' % k)
    # ---- flower / prasad stalls along the east front (yellow-painted kiosks, striped awnings, marigold strings)
    if True:
        keys = ['prasad', 'naivedyam', 'phool', 'prasad', 'phool', 'naivedyam', 'shoes', 'prasad']
        xsl = [-25.0, -22.2, -9.8, -7.0, -4.2, -1.4, 1.4, 4.2]
        for i, x in enumerate(xsl):
            z0, z1 = hz + 0.8, hz + 2.9
            if lod == 0:
                box('stall_yellow', x - 1.35, x + 1.35, 0, 0.95, z0 + 0.6, z1)                          # counter
                box('stall_yellow', x - 1.35, x - 1.25, 0, 2.6, z0, z1); box('stall_yellow', x + 1.25, x + 1.35, 0, 2.6, z0, z1)
                box('stall_yellow', x - 1.35, x + 1.35, 0, 2.6, z0, z0 + 0.1)                           # back wall
                box('stall_yellow', x - 1.4, x + 1.4, 2.6, 2.75, z0, z1 + 0.1)                          # roof
                # counter goods
                quad('decal_temple', [(x - 1.2, 0.96, z1 - 0.1), (x + 1.2, 0.96, z1 - 0.1), (x + 1.2, 0.96, z0 + 0.7), (x - 1.2, 0.96, z0 + 0.7)],
                     atlas_uv('temple', 'ladoo' if keys[i] == 'naivedyam' or keys[i] == 'prasad' else 'flowers'))
                # awning (sloped, striped)
                quad('decal_temple', [(x - 1.45, 2.2, z1 + 1.0), (x + 1.45, 2.2, z1 + 1.0), (x + 1.45, 2.7, z1), (x - 1.45, 2.7, z1)], atlas_uv('temple', 'canopy'))
                quad('decal_temple', [(x + 1.45, 2.2, z1 + 1.0), (x - 1.45, 2.2, z1 + 1.0), (x - 1.45, 2.7, z1), (x + 1.45, 2.7, z1)], atlas_uv('temple', 'canopy'))
                # hanging marigold strings
                quad('decal_temple_cut', [(x - 1.3, 1.6, z1 + 0.02), (x + 1.3, 1.6, z1 + 0.02), (x + 1.3, 2.55, z1 + 0.02), (x - 1.3, 2.55, z1 + 0.02)], atlas_uv('temple', 'garland'))
                quad('stall_back', [(x - 1.24, 0.95, z0 + 0.11), (x + 1.24, 0.95, z0 + 0.11), (x + 1.24, 2.6, z0 + 0.11), (x - 1.24, 2.6, z0 + 0.11)])
                quad('lamp', [(x - 0.5, 2.58, z0 + 1.2), (x + 0.5, 2.58, z0 + 1.2), (x + 0.5, 2.58, z0 + 1.6), (x - 0.5, 2.58, z0 + 1.6)][::-1])
            else:
                box('stall_yellow', x - 1.4, x + 1.4, 0, 2.75, z0, z1)
            quad('decal_temple', [(x - 1.3, 2.78, z1 + 0.12), (x + 1.3, 2.78, z1 + 0.12), (x + 1.3, 3.4, z1 + 0.12), (x - 1.3, 3.4, z1 + 0.12)], atlas_uv('temple', keys[i]))
            box('stall_yellow', x - 1.35, x + 1.35, 2.75, 3.45, z1 + 0.02, z1 + 0.1)
    COLL['mahavir-mandir'] = [{'pts': [[round(a, 2), round(b, 2)] for a, b in pts]},
                              {'x': -10.4, 'z': round(hz + 1.85, 2), 'hw': 16.0, 'hl': 1.15, 'yaw': 0, 'y1': 3.5},   # stall row (x -26.4..5.6)
                              {'x': -16.0, 'z': round(hz + 1.1, 2), 'hw': 3.6, 'hl': 1.1, 'yaw': 0, 'y1': PL}]
    return F


def flag_tri(x, z, ytop, L, h, tag):
    """triangular saffron pennant flying toward +x (wind from the west), slight droop"""
    n = 6
    for i in range(n):
        t0, t1 = i / n, (i + 1) / n
        def P(t, side):
            hh = h * (1 - t) / 2
            return (x + t * L, ytop - h / 2 + side * hh - t * 0.25 * L * 0.3, z + math.sin(t * 4) * 0.12)
        quad('flag_saffron', [P(t0, -1), P(t1, -1), P(t1, 1), P(t0, 1)], [(t0, 0.15), (t1, 0.15), (t1, 0.85), (t0, 0.85)])


# ------------------------------------------------------------------ export
def make_materials(aux, lod):
    st = os.path.join(SRC, 'station_decals.png'); tp = os.path.join(SRC, 'temple_decals.png')
    T = lambda n, m: os.path.join(TEX, f'{n}_1K-JPG_{m}.jpg')
    pp, pl, cc = 'PaintedPlaster017', 'Plaster001', 'Concrete034'
    big = lod == 0
    D = {
        'plaster_white': dict(color=srgb(0xf5f2eb), rough=0.82, tex=T(pp, 'Color'), normal=T(pp, 'NormalGL') if big else None, nstrength=0.5),
        'plaster_grey': dict(color=srgb(0xdcd8cf), rough=0.82, tex=T(pp, 'Color'), normal=T(pp, 'NormalGL') if big else None, nstrength=0.5),
        'plaster_cream': dict(color=srgb(0xf7f2e6), rough=0.82, tex=T(pl, 'Color'), normal=T(pl, 'NormalGL') if big else None, nstrength=0.55),
        'terracotta_red': dict(color=srgb(0x9e3628), rough=0.82, tex=T(cc, 'Color'), normal=T(cc, 'NormalGL') if big else None, nstrength=0.65),
        'roof_concrete': dict(color=srgb(0x96928b), rough=0.90, tex=T(cc, 'Color'), normal=T(cc, 'NormalGL') if big else None),
        'concrete': dict(color=srgb(0xb8b2a8), rough=0.88, tex=T(cc, 'Color'), normal=T(cc, 'NormalGL') if big else None),
        'kerb': dict(color=srgb(0xd9d2c0), rough=0.88, tex=T(cc, 'Color')),
        'jali': dict(color=srgb(0xebe8e1), rough=0.78, tex=T(pp, 'Color'), normal=os.path.join(SRC, 'jali_normal.png'), nstrength=1.6),
        'porch_cream': dict(color=srgb(0xf4ead6), rough=0.80, tex=T(pl, 'Color'), normal=T(pl, 'NormalGL') if big else None, nstrength=0.5),
        'brown_paint': dict(color=srgb(0x6b3a22), rough=0.7),
        'interior_dark': dict(color=srgb(0x3b352d), rough=0.9),
        'interior_wall': dict(color=srgb(0xcfc6b2), rough=0.9, tex=T(pl, 'Color')),
        'ceiling': dict(color=srgb(0xe6e1d6), rough=0.9),
        'stone_floor': dict(tex=aux['floor'], rough=0.45),
        'counter_wood': dict(color=srgb(0x5a3a22), rough=0.6),
        'window_lit': dict(color=srgb(0x8a8f7a), rough=0.2, emit=srgb(0xffe2a8)),
        'window_lit_warm': dict(color=srgb(0x30302c), rough=0.15, emit=srgb(0xffc879)),
        'concourse_glass': dict(color=srgb(0x9fb8a2), rough=0.22, metal=0.2, emit=srgb(0xa8d6ac)),
        'window_glass': dict(color=srgb(0x2b3236), rough=0.1, metal=0.3),
        'platform_glow': dict(color=srgb(0xd9d4c2), rough=0.9, emit=srgb(0xfff1d6)),
        'interior_glow': dict(color=srgb(0x8a4a1a), rough=0.8, emit=srgb(0xffa04a)),
        'lamp': dict(color=srgb(0xffffff), rough=0.3, emit=srgb(0xfff6e0)),
        'steel_frame': dict(color=srgb(0x3b3d40), rough=0.5, metal=0.8),
        'steel_dark': dict(color=srgb(0x121314), rough=0.4, metal=0.6),
        'steel': dict(color=srgb(0x8d9196), rough=0.35, metal=1.0),
        'steel_white': dict(color=srgb(0xe8e9e8), rough=0.3, metal=0.6),
        'iron': dict(color=srgb(0x23201d), rough=0.5, metal=0.8),
        'plastic_black': dict(color=srgb(0x1b1c1d), rough=0.6),
        'solar': dict(tex=aux['solar'], rough=0.12, metal=0.4),
        'screen': dict(tex=st, rough=0.2, emit=(1, 1, 1), emit_tex=True),
        'sign_lit': dict(tex=st, rough=0.5, emit=(1, 1, 1), emit_tex=True),
        'decal_station': dict(tex=st, rough=0.8, alpha=0.5),
        'decal_temple': dict(tex=tp, rough=0.75, alpha=0.5),
        'decal_temple_cut': dict(tex=tp, rough=0.8, alpha=0.5, cull=False),
        'grime': dict(tex=aux['grime'], rough=0.95, alpha=0.0, blend=True),
        'flag': dict(tex=os.path.join(SRC, 'tricolour.png'), rough=0.7, cull=False),
        'flag_saffron': dict(color=srgb(0xff6a00), rough=0.7, cull=False),
        'marble': dict(color=srgb(0xf0e9dc), rough=0.62, tex=tp_marble(tp), normal=T(cc, 'NormalGL') if big else None, nstrength=0.42),
        'marble_cream': dict(color=srgb(0xe4d9c8), rough=0.74, tex=tp_marble(tp), normal=T(cc, 'NormalGL') if big else None, nstrength=0.38),
        'granite': dict(color=srgb(0x464a50), rough=0.48),
        'maroon': dict(color=srgb(0xa13c28), rough=0.68, tex=T(pp, 'Color'), normal=T(pp, 'NormalGL') if big else None, nstrength=0.45),
        'shikhara_white': dict(color=srgb(0xf5f1e6), rough=0.68, tex=T(pp, 'Color')),
        'gold': dict(color=srgb(0xe8ba38), rough=0.22, metal=1.0),
        'led_yellow': dict(color=srgb(0x6a5a20), rough=0.5, emit=srgb(0xffd23a)),
        'led_pink': dict(color=srgb(0x6e2444), rough=0.45, emit=srgb(0xff3898)),
        'led_purple': dict(color=srgb(0x4a2a5a), rough=0.5, emit=srgb(0x9b4aff)),
        'led_white': dict(color=srgb(0x6a6a6a), rough=0.5, emit=srgb(0xfff4dc)),
        'stall_yellow': dict(color=srgb(0xf2b705), rough=0.6, tex=T(pp, 'Color')),
        'stall_back': dict(color=srgb(0x7a1f12), rough=0.8),
    }
    return D


_MARBLE = {}


def tp_marble(tp):
    """crop the marble swatch from the temple atlas into its own tiling image"""
    if 'p' in _MARBLE:
        return _MARBLE['p']
    im = bpy.data.images.load(tp)
    W, H = im.size
    px = np.array(im.pixels[:], np.float32).reshape(H, W, 4)
    x, y, w, h = RECTS['temple']['marble']
    crop = px[H - (y + h):H - y, x:x + w][::2, ::2]    # 512²
    _MARBLE['p'] = save_np('marble.png', np.flipud(crop))
    bpy.data.images.remove(im)
    return _MARBLE['p']


def tricolour():
    W, H = 600, 400
    a = np.ones((H, W, 4), np.float32)
    a[:H // 3, :, 0:3] = srgb(0xff9933); a[H // 3:2 * H // 3, :, 0:3] = 1.0; a[2 * H // 3:, :, 0:3] = srgb(0x138808)
    yy, xx = np.mgrid[0:H, 0:W]
    r = np.hypot(xx - W / 2, yy - H / 2); ang = np.arctan2(yy - H / 2, xx - W / 2)
    navy = srgb(0x000080)
    wheel = (np.abs(r - 58) < 5) | ((r < 58) & (np.abs(((ang / TAU * 24) % 1) - 0.5) > 0.45)) | (r < 9)
    a[wheel] = (*navy, 1)
    return save_np('tricolour.png', a)


def export(name, defs):
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o, do_unlink=True)
    mats = {}
    root = bpy.data.objects.new(name, None); bpy.context.scene.collection.objects.link(root)
    for mname, mesh in MESHES.items():
        if not mesh.f:
            continue
        if mname not in mats:
            d = dict(defs[mname]); mats[mname] = material(mname, **d)
        me = bpy.data.meshes.new(name + '_' + mname)
        verts = [(p[0], -p[2], p[1]) for p in mesh.v]
        me.from_pydata(verts, [], mesh.f)
        uvl = me.uv_layers.new(name='UVMap')
        k = 0
        for poly, uvs in zip(me.polygons, mesh.uv):
            if mname.startswith('window_lit'):
                cx, cy, cz = (sum(mesh.v[i][axis] for i in poly.vertices) / len(poly.vertices) for axis in range(3))
                key = round(cx * 13.3 + cy * 67.7 + cz * 37.1)
                uvs = [(key, 0)] * len(poly.vertices)
            for li, uv in zip(poly.loop_indices, uvs):
                uvl.data[li].uv = uv
            poly.use_smooth = False
        for poly, sm in zip(me.polygons, mesh.sm):
            poly.use_smooth = sm
        me.validate(); me.update()
        me.materials.append(mats[mname])
        ob = bpy.data.objects.new(mname, me); ob.parent = root
        bpy.context.scene.collection.objects.link(ob)
    if name.startswith(('station', 'mahavir-mandir', 'golghar', 'karuna-stupa')):
        bake_vertex_ao(root)
    path = os.path.join(OUT, name + '.glb')
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_yup=True, export_apply=True, export_image_format='AUTO',
                              export_materials='EXPORT', use_selection=False, export_extras=False, export_vertex_color='ACTIVE')
    tris = sum(sum(len(f) - 2 for f in m.f) for m in MESHES.values())
    print(f'[landmarks] {name}: {len(MESHES)} materials, {tris} tris -> {path}')


def run():
    aux = make_aux_textures()
    tricolour()
    info = {}
    for lod in (0, 1):
        defs = make_materials(aux, lod)
        for which, fn in (('station', build_station), ('mahavir-mandir', build_temple)):
            if ONLY and ONLY != which:
                continue
            MESHES.clear(); SCALE.clear()
            F = fn(lod)
            export(which + ('' if lod == 0 else '_lod1'), defs)
            info[which] = {'x': round(F['x'], 2), 'z': round(F['z'], 2), 'yaw': round(F['yaw'], 5), 'hw': round(F['hw'], 2), 'hl': round(F['hl'], 2),
                           'pts': [[round(a, 2), round(b, 2)] for a, b in F['pts']]}
    info['flag'] = FLAGINFO.get('station')
    info['colliders'] = COLL
    info['note'] = 'Patna Junction frame: x metres north, z metres east of 25.6030 N 85.1370 E. Model local +z = front; world = R_y(yaw) * local + (x, 0, z).'
    if not ONLY:
        json.dump(info, open(os.path.join(OUT, 'landmarks.json'), 'w'), indent=1)
    print('[landmarks] PLACEMENT ' + json.dumps(info))


if __name__ == "__main__":
    run()
