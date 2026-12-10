"""Build Golghar and Karuna Stupa from the supplied Patna aerial references.

Run from the repository root with Blender -b --factory-startup --python tools/blender/build_patna_park_landmarks.py.
Coordinates and dimensions are in metres, with the model origin at ground level.
"""
import math
from pathlib import Path
import sys
import tempfile

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_patna_landmarks as mesh

TAU = math.tau
GOLGHAR = [(17.65,0),(17.35,.64),(17.18,2.5),(16.93,6),(16.17,10.3),(15.04,14.7),
           (13.18,19),(10.73,22.8),(7.5,25.6),(4,27.5),(1.85,28.55),(1.3,28.9)]


def polar(radius, angle, y):
    return (radius * math.cos(angle), y, radius * math.sin(angle))


def radius_at(height):
    for (r0,y0),(r1,y1) in zip(GOLGHAR,GOLGHAR[1:]):
        if height <= y1:
            return r0+(r1-r0)*(height-y0)/(y1-y0)
    return GOLGHAR[-1][0]


def circular_band(mat, inner, outer, low, high, begin=0, end=TAU, samples=96):
    for i in range(samples):
        a, b = begin+(end-begin)*i/samples, begin+(end-begin)*(i+1)/samples
        mesh.quad(mat, [polar(outer,b,low),polar(outer,a,low),polar(outer,a,high),polar(outer,b,high)])
        mesh.quad(mat, [polar(inner,a,low),polar(inner,b,low),polar(inner,b,high),polar(inner,a,high)])
        mesh.quad(mat, [polar(inner,b,high),polar(outer,b,high),polar(outer,a,high),polar(inner,a,high)])
    if end-begin < TAU-.0001:
        for angle, reverse in ((begin,True),(end,False)):
            face = [polar(inner,angle,low),polar(outer,angle,low),polar(outer,angle,high),polar(inner,angle,high)]
            mesh.quad(mat,face[::-1] if reverse else face)


def golghar():
    mesh.SCALE.update({'brick_walk': 3.0, 'park_grass': 6.0, 'planter_wall': 2.5, 'pink_stone': 2.5, 'sandstone_trim': 2.5, 'tread': 1.8})
    # Raised sandstone-and-brick circular compound promenade + low retaining planter curb + park lawn (as in Patna Golghar Park photos)
    mesh.cyl('brick_walk',0,0,-.18,.04,24.8,seg=96)
    mesh.cyl('park_grass',0,0,-.22,-.04,34.4,seg=96)
    circular_band('planter_wall',24.8,25.4,-.10,.64,samples=96)
    circular_band('sandstone_trim',24.75,25.45,.62,.72,samples=96)
    mesh.cyl('pink_stone',0,0,.04,.66,18.04,18.04,seg=96)
    for i in range(96):
        a,b=i*TAU/96,(i+1)*TAU/96
        for (r0,y0),(r1,y1) in zip(GOLGHAR,GOLGHAR[1:]):
            face=[polar(r0,b,y0),polar(r0,a,y0),polar(r1,a,y1),polar(r1,b,y1)]
            uv=[((i+1)/96,y0/29),(i/96,y0/29),(i/96,y1/29),((i+1)/96,y1/29)]
            mesh.quad('weathered_lime',face,uv,True)
    mesh.cyl('sandstone_trim',0,0,28.87,29.05,1.52,seg=40)
    circular_band('sandstone_trim',1.35,1.50,29.05,29.75,samples=40)
    mesh.cyl('dark_opening',0,0,29.00,29.03,.34,seg=24)
    # Two continuous pale lime-plaster spiral staircases with cantilevered stone resting steps & black iron handrails
    steps = 145
    bearing = -.48
    for side in (-1,1):
        def point(t, edge, level):
            y=.4+t*28.51
            sweep=3.28*(1-t)
            angle=bearing+side*sweep
            r=radius_at(y)+.055+edge
            return polar(r,angle,level)
        for i in range(steps):
            t0,t1=i/steps,(i+1)/steps
            y0,y1=.4+t0*28.51,.4+t1*28.51
            width=1.36
            surface=[point(t0,0,y0),point(t0,width,y0),point(t1,width,y0),point(t1,0,y0)]
            riser=[point(t1,0,y0),point(t1,width,y0),point(t1,width,y1),point(t1,0,y1)]
            cheek=[point(t0,width,y0-.49),point(t1,width,y1-.49),point(t1,width,y1+.08),point(t0,width,y0+.08)]
            rail=[point(t0,width,y0+.58),point(t1,width,y1+.58),point(t1,width-.22,y1+.58),point(t0,width-.22,y0+.58)]
            inside=[point(t0,width-.22,y0+.08),point(t1,width-.22,y1+.08),point(t1,width-.22,y1+.58),point(t0,width-.22,y0+.58)]
            outer=[point(t0,width,y0+.08),point(t1,width,y1+.08),point(t1,width,y1+.58),point(t0,width,y0+.58)]
            for mat, face in [('tread',surface),('pink_stone',riser),('pink_stone',cheek),('sandstone_trim',rail),
                              ('sandstone_trim',inside),('sandstone_trim',outer)]:
                mesh.quad(mat,face)
            # Black tubular wrought-iron handrail above the parapet
            if i % 2 == 0:
                p_top0 = point(t0, width - .11, y0 + .92)
                p_top1 = point(t1, width - .11, y1 + .92)
                p_bot0 = point(t0, width - .11, y0 + .56)
                mesh.quad('wrought_iron', [p_bot0, point(t0, width - .07, y0 + .56), point(t0, width - .07, y0 + .92), p_top0])
                mesh.quad('wrought_iron', [point(t0, width - .11, y0 + .90), point(t1, width - .11, y1 + .90), p_top1, p_top0])
            # Iconic cantilevered stone ledge slabs sticking outward along stair cheeks (ref_1.jpg)
            if i > 12 and i < 138 and i % 14 == 4:
                t_a, t_b = i / steps, min(1.0, (i + 2.2) / steps)
                ya, yb = .4 + t_a * 28.51, .4 + t_b * 28.51
                for dy_s in (.10, .24):
                    mesh.quad('sandstone_trim', [point(t_a, width - .02, ya + dy_s), point(t_a, width + .52, ya + dy_s), point(t_b, width + .52, yb + dy_s), point(t_b, width - .02, yb + dy_s)])
    # Weathered arched bottom doorway surround with black iron gate
    yaw=math.pi/2-bearing
    for mat,rad,half,height,depth in [('sandstone_trim',17.21,1.25,3.85,.42),('dark_opening',17.52,.84,3.15,.14)]:
        mesh.obox(mat,rad*math.cos(bearing),rad*math.sin(bearing),yaw,half,depth,0.55,height)
    # Vintage black Victorian park lampposts around the circular promenade (ref_2.jpg)
    for k in range(8):
        a = k * TAU / 8 + .25
        lx, lz = 22.8 * math.cos(a), 22.8 * math.sin(a)
        mesh.cyl('wrought_iron', lx, lz, .04, .55, .18, .12, seg=8)
        mesh.cyl('wrought_iron', lx, lz, .55, 3.6, .08, .055, seg=8)
        mesh.cyl('park_lamp_glow', lx, lz, 3.6, 4.08, .15, .22, seg=8)
        mesh.cyl('wrought_iron', lx, lz, 4.08, 4.28, .24, .04, seg=8)


def stupa():
    # A wide apron, three low retaining walls and gaps on the approach axis.
    mesh.cyl('apron',0,0,-.11,.06,44,seg=112)
    for radius, height in ((41,.56),(33,2.24),(25.9,5.0)):
        mesh.cyl('stone',0,0,-.08,height,radius,seg=96)
        circular_band('pale_edge',radius-.6,radius+.16,height-.12,height+.13)
    # Stair flights interrupt the rings on the north and south approach.
    for side in (-1,1):
        for r0,r1,y0,y1 in [(33,36.8,.56,2.24),(25.9,30.8,2.24,5.0)]:
            count=round((y1-y0)/.155)
            for i in range(count):
                z0=side*(r0+(r1-r0)*i/count)
                z1=side*(r0+(r1-r0)*(i+1)/count)
                mesh.box('pale_edge',-3.05,3.05,y0-.10,y1-(y1-y0)*i/count,min(z0,z1),max(z0,z1),skip='-y')
    # Low dark-glazed relic hall, expressed as individual green glass panels in a shadowed frame.
    mesh.cyl('stone',0,0,4.98,6.12,20.7,seg=96)
    for i in range(96):
        a,b=i*TAU/96,(i+1)*TAU/96
        mesh.quad('glass', [polar(20.45,b,6.02),polar(20.45,a,6.02),polar(20.45,a,11.3),polar(20.45,b,11.3)])
        x,z=20.49*math.cos(a),20.49*math.sin(a)
        mesh.obox('mullion',x,z,math.pi/2-a,.04,.09,6.05,11.35)
    for y in (6.08,8.76,11.28):
        circular_band('mullion',20.43,20.54,y,y+.084)
    mesh.cyl('pale_edge',0,0,11.3,12.1,21.6,seg=96)
    mesh.cyl('stone',0,0,12.1,12.54,21.3,seg=96)
    mesh.dome('dome_stone',0,0,12.52,18.9,20.9,seg=96,rings=30)
    mesh.obox('pale_edge',0,0,0,2.25,2.25,33.3,35.5)
    mesh.cyl('dome_stone',0,0,35.5,46.9,.38,.16,seg=12)
    for i in range(7):
        y=35.5+i*1.66
        radius=2.54-i*.28
        mesh.cyl('pale_edge',0,0,y,y+.32,radius,radius*.84,seg=28)
    # Preserve the published 200 ft total height while broadening the terraces to match the aerial view.
    for part in mesh.MESHES.values():
        part.v=[(x, y*61/46.9, z) for x,y,z in part.v]


def patina(path, normal_path, plaster_dir):
    size = 1024
    y,x=np.mgrid[0:size,0:size].astype(np.float32)/size
    rng=np.random.default_rng(1786)
    # The granary's lime render survives in irregular sheets over warm exposed brick.
    # Repeat around the circumference, using independent variation along brick courses.
    def field(across, up):
        values = rng.random((up + 1, across))
        u, v = x * across, y * up
        ix, iy = u.astype(int), v.astype(int)
        fx, fy = u - ix, v - iy
        fx, fy = fx * fx * (3 - 2 * fx), fy * fy * (3 - 2 * fy)
        right = (ix + 1) % across
        return ((values[iy, ix] * (1 - fx) + values[iy, right] * fx) * (1 - fy) +
                (values[iy + 1, ix] * (1 - fx) + values[iy + 1, right] * fx) * fy)

    exposed = .44 * field(8, 8) + .34 * field(23, 26) + .22 * field(67, 78)
    lime = np.clip((exposed - .47 - .12 * y) * 2.65, 0, .75)
    lime = np.maximum(lime, .77 * np.clip((.12 - y) * 6, 0, 1))
    # Project the scan around the dome at brick scale, wrapping at the back seam.
    # The blend follows the surviving render rather than adding a second painted grid.
    u = (x * 37) % 1
    v = (y * 13) % 1

    def sample_scan(file, normal=False):
        image = bpy.data.images.load(str(file))
        if normal:
            image.colorspace_settings.name = 'Non-Color'
        width, height = image.size
        pixels = np.empty(width * height * 4, np.float32)
        image.pixels.foreach_get(pixels)
        scan = pixels.reshape(height, width, 4)
        px = (u * width).astype(int) % width
        py = (v * height).astype(int) % height
        result = scan[py, px, :3]
        bpy.data.images.remove(image)
        return result

    brick_dir = Path('assets/tex/houses')
    brick = sample_scan(brick_dir / 'red_bricks_04_diff_1k.jpg')
    plaster = sample_scan(plaster_dir / 'Plaster001_1K-JPG_Color.jpg')
    weights = np.array([.25, .65, .10], np.float32)
    def tinted(scan, tone):
        brightness = scan @ weights
        response = np.clip(brightness / max(.04, brightness.mean()), .42, 1.6)
        return response[..., None] * np.array(tone, np.float32)

    masonry = tinted(brick, [.245, .167, .121])
    render = tinted(plaster, [.414, .313, .224])
    coat = lime[..., None]
    rgb = np.clip(masonry * (1 - coat) + render * coat, 0, 1)
    brick_normal = sample_scan(brick_dir / 'red_bricks_04_nor_gl_1k.jpg', normal=True)
    plaster_normal = sample_scan(plaster_dir / 'Plaster001_1K-JPG_NormalGL.jpg', normal=True)
    normal = brick_normal * (1 - coat) + plaster_normal * coat
    export_scan(path, rgb)
    export_scan(normal_path, normal, normal=True)


def export_scan(path, rgb, normal=False):
    h, w = rgb.shape[:2]
    image = bpy.data.images.new(path.stem, w, h)
    if normal:
        image.colorspace_settings.name = 'Non-Color'
    rgba = np.dstack([rgb, np.ones((h, w), np.float32)]).astype(np.float32)
    image.pixels.foreach_set(rgba.ravel())
    image.filepath_raw = str(path)
    image.file_format = 'PNG'
    image.save()
    bpy.data.images.remove(image)


def save_tex(name, rgb):
    h, w = rgb.shape[:2]
    image = bpy.data.images.new(name, w, h)
    image.pixels.foreach_set(np.dstack([np.clip(rgb, 0, 1), np.ones((h, w), np.float32)]).astype(np.float32).ravel())
    p = str(Path(tempfile.gettempdir()) / f'gol_{name}.png')
    image.filepath_raw = p; image.file_format = 'PNG'; image.save()
    bpy.data.images.remove(image)
    return p


def park_textures():
    rng = np.random.default_rng(1814)
    # Crisp staggered terracotta-sandstone herringbone brick promenade (512x512)
    S = 512
    brk = np.zeros((S, S, 3), np.float32)
    bw, bh = 32, 16
    for row in range(S // bh):
        off = (row % 2) * (bw // 2)
        for col in range(-1, S // bw + 1):
            x0, y0 = col * bw + off, row * bh
            x1, y1 = min(S, x0 + bw - 2), min(S, y0 + bh - 2)
            xs = max(0, x0 + 1)
            if x1 <= xs:
                continue
            tone = 0.84 + rng.random() * 0.28
            c = np.array([.50, .28, .21], np.float32) * tone
            if (row + col) % 5 == 0:
                c = np.array([.44, .37, .31], np.float32) * tone
            brk[y0 + 1:y1, xs:x1] = c
    # mortar joints & fine grit
    mask = (brk.sum(axis=-1) == 0)
    brk[mask] = np.array([.22, .20, .18], np.float32)
    brk *= (0.92 + rng.random((S, S, 1)) * 0.16)
    # Rich manicured Indian park lawn (512x512) with subtle mowing bands & organic patches (NOT flat solid green)
    yy, xx = np.mgrid[0:S, 0:S].astype(np.float32) / S
    mow = 0.94 + 0.06 * np.sin(xx * TAU * 8)
    broad = 0.85 + 0.15 * (np.sin(TAU * (3 * xx + .2 * yy)) * np.cos(TAU * (2 * yy - .3 * xx)))
    turf = np.zeros((S, S, 3), np.float32)
    turf[..., 0] = .11 * broad * mow + rng.normal(0, .016, (S, S))
    turf[..., 1] = .21 * broad * mow + rng.normal(0, .022, (S, S))
    turf[..., 2] = .07 * broad * mow + rng.normal(0, .012, (S, S))
    return save_tex('brick_paver', brk), save_tex('park_lawn', turf)


if __name__ == '__main__':
    mesh.OUT=str(Path('assets/models/landmarks').resolve())
    tex_dir = Path('tools/sources/patna-junction/tex').resolve()
    conc_col = str(tex_dir / 'Concrete034_1K-JPG_Color.jpg')
    conc_nor = str(tex_dir / 'Concrete034_1K-JPG_NormalGL.jpg')
    plas_col = str(tex_dir / 'Plaster001_1K-JPG_Color.jpg')
    plas_nor = str(tex_dir / 'Plaster001_1K-JPG_NormalGL.jpg')
    with tempfile.TemporaryDirectory() as temp:
        texture=Path(temp)/'golghar-plaster.png'
        normal = Path(temp) / 'golghar-masonry-normal.png'
        patina(texture, normal, tex_dir)
        brick_tex, grass_tex = park_textures()
        golghar()
        defs={k:dict(color=mesh.srgb(v),rough=.90,cull=False,tex=plas_col,normal=plas_nor,nstrength=.45) for k,v in {
            'pink_stone':0xd8cbb9,'sandstone_trim':0xe6dbd0,'tread':0xbeb1a3,'planter_wall':0xddd2c2}.items()}
        defs['dark_opening']=dict(color=mesh.srgb(0x241d19),rough=.92,cull=False)
        defs['wrought_iron']=dict(color=mesh.srgb(0x1d1f22),metal=.75,rough=.45,cull=False)
        defs['brick_walk']=dict(tex=brick_tex,rough=.86,normal=conc_nor,nstrength=.35,cull=False)
        defs['park_grass']=dict(tex=grass_tex,rough=.94,normal=conc_nor,nstrength=.25,cull=False)
        defs['park_lamp_glow']=dict(color=mesh.srgb(0xfff1d6),rough=.3,emit=mesh.srgb(0xffe1a8))
        defs['weathered_lime']=dict(tex=str(texture),normal=str(normal),nstrength=.52,rough=.94)
        mesh.export('golghar',defs)
        mesh.MESHES.clear()
        stupa()
        defs={k:dict(color=mesh.srgb(v),rough=.71) for k,v in {
            'apron':0xb1aaa0,'stone':0x787775,'pale_edge':0xd0cdc2,'dome_stone':0x85837d,
            'mullion':0x3d4742,'glass':0x283a35}.items()}
        defs['apron'].update(tex=conc_col, normal=conc_nor, nstrength=.48)
        defs['stone'].update(tex=conc_col, normal=conc_nor, nstrength=.52)
        defs['pale_edge'].update(tex=plas_col, normal=plas_nor, nstrength=.28)
        defs['dome_stone'].update(tex=plas_col, normal=plas_nor, nstrength=.36, rough=.86)
        defs['glass'].update(rough=.23,metal=.25)
        mesh.export('karuna-stupa',defs)
