"""Rebuild the High Court's main historic range from OSM way 388216795.

Facade reference: https://commons.wikimedia.org/wiki/File:Patna_high_court1.jpg
Campus reference: https://patnahighcourt.gov.in/PDF/Annual_Report/Annual%20Report%202024-25.PDF
Run from repository root with Blender -b --factory-startup --python tools/blender/build_patna_high_court.py
"""
import math
import sys
import tempfile
from pathlib import Path

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_patna_landmarks as mesh

# World metres, north/east of the same origin as the city geometry.
OUTLINE = [
    (-1300.2, -1477.9), (-1322.6, -1488.8), (-1297.4, -1540.0), (-1318.0, -1550.1),
    (-1301.6, -1583.5), (-1281.8, -1573.7), (-1291.8, -1553.5), (-1284.1, -1549.7),
    (-1300.4, -1516.5), (-1276.2, -1504.6), (-1284.8, -1487.2), (-1250.6, -1470.4),
    (-1248.4, -1474.9), (-1230.1, -1466.0), (-1232.3, -1461.5), (-1197.6, -1444.4),
    (-1189.9, -1460.2), (-1163.7, -1447.4), (-1146.7, -1482.1), (-1138.9, -1478.2),
    (-1129.2, -1497.9), (-1110.4, -1488.7), (-1127.3, -1454.4), (-1146.5, -1463.9),
    (-1157.2, -1442.0), (-1135.2, -1431.2), (-1149.1, -1402.9), (-1196.4, -1426.1),
    (-1202.2, -1414.4), (-1306.3, -1465.4),
]
PLACEMENT = mesh.frame(OUTLINE, 116.1)
EAVES = 13.2
RIDGE = 16.7
PALETTE = {
    'lime_plaster': 0xE8D8AD, 'arcade_reveal': 0xD6C5AC, 'cornice': 0xF1DFB4,
    'trim': 0xC18F75, 'stone_plinth': 0x8C4B3B, 'dark_timber': 0x453129,
    'shutters': 0x444D3C, 'window_glass': 0x2C3836, 'terracotta': 0xFFFFFF,
    'paving': 0xBCB0A1, 'bronze': 0x93784E, 'flag_saffron': 0xDB8224, 'flag_white': 0xECEAE5,
    'flag_green': 0x297438, 'flag_wheel': 0x243866,
}


def in_frame(x, z):
    a = PLACEMENT['yaw']
    dx, dz = x - PLACEMENT['x'], z - PLACEMENT['z']
    return dx * math.cos(a) - dz * math.sin(a), dx * math.sin(a) + dz * math.cos(a)


def build():
    outline = PLACEMENT['pts']
    area = sum(a[0]*b[1] - b[0]*a[1] for a, b in zip(outline, outline[1:] + outline[:1]))
    if area > 0:
        outline = outline[::-1]
    edges = []
    for a, b in zip(outline, outline[1:] + outline[:1]):
        length = math.dist(a, b)
        ux, uz = (b[0]-a[0])/length, (b[1]-a[1])/length
        edges.append((a, b, length, ux, uz))
    front = max((e for e in edges if e[4] > -.4 and e[3] > .8), key=lambda e: e[2])
    for a, b, length, ux, uz in edges:
        facade(a, length, ux, uz, eaves=True)
    roof(outline, edges)
    entrance(front)
    cx, cz = in_frame(-1246, -1464)
    mesh.cyl('cornice', cx, cz, 14.9, 15.6, 8.5, seg=40)
    mesh.cyl('lime_plaster', cx, cz, 15.6, 20.0, 8.05, seg=16)
    for i in range(16):
        angle = (i+.5)*math.tau/16
        x, z = cx+7.98*math.cos(angle), cz+7.98*math.sin(angle)
        yaw = math.pi/2-angle
        mesh.obox('cornice', x, z, yaw, .18, .2, 15.8, 19.7)
    mesh.cyl('trim', cx, cz, 19.65, 19.96, 8.38, seg=40)
    mesh.cyl('cornice', cx, cz, 19.96, 20.42, 8.43, 8.15, seg=40)
    mesh.dome('lime_plaster', cx, cz, 20.42, 7.9, 5.4, seg=48, rings=16)
    mesh.cyl('cornice', cx, cz, 25.7, 26.3, .72, seg=20)
    mesh.cyl('bronze', cx, cz, 26.2, 32, .06, seg=10)
    for i, material in enumerate(('flag_green', 'flag_white', 'flag_saffron')):
        z = cz+.08
        y = 29.95 + i*.56
        mesh.quad(material, [(cx,y,z), (cx+2.45,y+.14,z+.15), (cx+2.45,y+.70,z+.15), (cx,y+.56,z)])
    disk = [(cx+1.18+math.cos(t*math.tau/20)*.15, 30.85+math.sin(t*math.tau/20)*.17, cz+.16) for t in range(20)]
    mesh.quad('flag_wheel', disk)


def facade(a, length, ux, uz, eaves):
    nx, nz = -uz, ux
    yaw = math.atan2(nx, nz)
    def point(u, y, d=0):
        return (a[0] + ux*u + nx*d, y, a[1] + uz*u + nz*d)
    def plane(mat, u0, u1, y0, y1, d=0):
        mesh.quad(mat, [point(u0,y0,d), point(u1,y0,d), point(u1,y1,d), point(u0,y1,d)])
    def block(mat, u, width, y0, y1, center, depth):
        x, _, z = point(u, 0, center)
        mesh.obox(mat, x, z, yaw, width/2, depth/2, y0, y1)

    bays = max(1, round(length/5.2))
    width = length/bays
    plane('lime_plaster', 0, length, 6.3, EAVES)
    plane('stone_plinth', 0, length, -.36, .55, .06)
    plane('arcade_reveal', 0, length, .05, 6.35, -.72)
    for b in range(bays):
        center = (b+.5)*width
        span = width*.35
        left, right = center-span, center+span
        plane('lime_plaster', b*width, left, .52, 6.3)
        plane('lime_plaster', right, (b+1)*width, .52, 6.3)
        path = [(center-span*math.cos(math.pi*j/10), 3.7+span*math.sin(math.pi*j/10)) for j in range(11)]
        for (p, py), (q, qy) in zip(path, path[1:]):
            mesh.quad('lime_plaster', [point(p,py), point(q,qy), point(q,6.31), point(p,6.31)])
            mesh.quad('arcade_reveal', [point(p,py), point(p,py,-.72), point(q,qy,-.72), point(q,qy)])
            mesh.quad('trim', [point(p,py,.035), point(q,qy,.035), point(q,qy+.22,.035), point(p,py+.22,.035)])
        for u, d in ((left,-.72),(right,0)):
            end = -.72-d
            mesh.quad('arcade_reveal', [point(u,.55,d),point(u,.55,end),point(u,3.7,end),point(u,3.7,d)])
        plane('dark_timber', center-.55, center+.55, .55, 2.95, -.7)
        plane('shutters', center-.46, center+.46, .78, 2.8, -.69)
        block('trim', center, width*.64, 6.65, 10.92, .023, .15)
        plane('window_glass', center-width*.292, center+width*.292, 8.18, 10.72, .144)
        plane('arcade_reveal', center-width*.28, center+width*.28, 6.86, 7.78, .15)
        for t in range(1, 7):
            u = center-width*.292 + t*width*.584/7
            plane('cornice', u-.026, u+.026, 8.18, 10.72, .178)
        for y in (8.18, 8.82, 9.45, 10.08, 10.72):
            plane('cornice', center-width*.3, center+width*.3, y-.031, y+.031, .181)
        if b:
            block('lime_plaster', b*width, width*.16, .53, 11.45, .09, .4)
            block('cornice', b*width, width*.21, 11.05, 11.58, .12, .52)
    for y, h, d, mat in ((6.1,.24,.10,'trim'), (11.54,.3,.22,'cornice'),
                         (12.63,.29,.32,'trim'), (13.0,.2,.49,'cornice')):
        block(mat,length/2,length,y,y+h,d,.31)
    if eaves:
        for i in range(1, round(length/.95)):
            block('trim', i*.95, .17, 12.48, 13.04, .42, .34)


def roof(outline, edges):
    # Miter the hip across each surveyed corner, preserving the exterior footprint.
    inside = []
    for i, a in enumerate(outline):
        _, _, _, ux, uz = edges[i-1]
        _, _, _, vx, vz = edges[i]
        den = max(.52, 1+ux*vx+uz*vz)
        inside.append((a[0]+2.5*(uz+vz)/den, a[1]-2.5*(ux+vx)/den))
    for i, (a, b, length, ux, uz) in enumerate(edges):
        j = (i+1) % len(outline)
        p, q = inside[i], inside[j]
        ax, az = a[0]-uz*.22, a[1]+ux*.22
        bx, bz = b[0]-uz*.22, b[1]+ux*.22
        mesh.quad('terracotta', [(ax,EAVES,az),(bx,EAVES,bz),(q[0],RIDGE,q[1]),(p[0],RIDGE,p[1])],
                  [(0,0),(length/3.2,0),(length/3.2,2),(0,2)])
    mesh.prism('terracotta', inside, RIDGE-.01, RIDGE, walls=False, caps='top')


def entrance(edge):
    a, _, length, ux, uz = edge
    nx, nz = -uz, ux
    yaw = math.atan2(nx, nz)
    # The pediment covers the central pavilion. A shallow porch below shelters the entrances.
    dome_x, dome_z = in_frame(-1246, -1464)
    u = (dome_x-a[0])*ux+(dome_z-a[1])*uz
    def point(x,y,z):
        return (a[0]+(u+x)*ux+z*nx, y, a[1]+(u+x)*uz+z*nz)
    def block(mat,u,z,w,l,y0,y1):
        x, _, pz = point(u, 0, z)
        mesh.obox(mat, x, pz, yaw, w/2, l/2, y0, y1)
    def pediment(mat, half, base, peak, depth):
        mesh.quad(mat, [point(-half,base,depth),point(half,base,depth),point(0,peak,depth)])
    block('lime_plaster',0,1.1,24.0,2.6,0,13.5)
    pediment('trim',12.8,13.2,19.7,2.55)
    pediment('cornice',11.9,13.48,19.23,2.59)
    for side in (-1,1):
        for j in range(2,16):
            fraction=j/17
            block('trim',side*12.1*fraction,2.62,.15,.39,19.13-5.95*fraction,19.49-5.95*fraction)
        mesh.quad('terracotta', [point(side*13,13.2,2.87),point(0,19.8,2.87),point(0,19.8,-6),point(side*13,13.2,-6)][::side])
    for x in (-11,-8.25,8.25,11):
        block('cornice',x,2.5,1.0,.57,.45,12.6)
        block('trim',x,2.5,1.22,.78,11.85,12.36)
    for x,w in ((-6.1,1.45),(6.1,1.45)):
        block('trim',x,2.46,w+.27,.3,6.7,11.05)
        block('window_glass',x,2.64,w,.04,6.92,10.91)
        for j in range(1,round(w/.28)):
            block('cornice',x-w/2+j*.28,2.67,.046,.04,6.91,10.91)
        for j in range(12):
            y=7+j*.34
            block('cornice',x,2.67,w,.04,y,y+.045)
    for radius, depth, mat in ((2.12, 2.64, 'trim'), (1.94, 2.69, 'window_glass')):
        arch = [point(-radius,6.7,depth),point(radius,6.7,depth)]
        arch.extend(point(radius*math.cos(i*math.pi/16),9.34+radius*math.sin(i*math.pi/16),depth) for i in range(17))
        mesh.quad(mat, arch)
    for j in range(-6, 7):
        x = j*.28
        height = 9.34+math.sqrt(1.94**2-x**2)
        block('cornice',x,2.73,.046,.045,6.72,height)
    for j in range(13):
        y = 6.8+j*.34
        width = 2*math.sqrt(1.94**2-max(0,y-9.34)**2)
        block('cornice',0,2.75,width,.04,y,y+.04)
    for x in (-3.12,0,3.12):
        block('dark_timber',x,2.45,1.82,.18,.47,3.74)
        block('shutters',x,2.58,1.58,.05,.57,3.6)
    block('paving',0,18.8,3.3,24.0,-.22,.025)
    for x in (-4.7,-1.55,1.55,4.7):
        block('cornice',x,5.4,.64,.64,.4,4.2)
        block('stone_plinth',x,5.4,.85,.85,.38,.7)
        block('trim',x,5.4,.81,.81,3.89,4.19)
    block('cornice',0,4.1,11.3,4.23,4.12,4.47)
    block('trim',0,4.1,11.42,4.3,4.39,4.53)
    for i in range(3):
        block('arcade_reveal',0,5.8,11.7-.1*i,2.8-.5*i,-.20,.17+i*.17)


def roof_texture(path):
    # Weathered clay courses. The photographs guide the pattern and colour.
    size=512
    y,x=np.mgrid[0:size,0:size]
    row=y//16
    u=(x+(row%2)*8)%16/16
    v=(y%16)/16
    rng=np.random.default_rng(388216795)
    random_tiles=rng.normal(0,.027,(32,33))
    tile=random_tiles[row,((x+(row%2)*8)//16)]
    tone=.83+.15*np.sin(u*np.pi)-.19*(v<.12)-.14*(u<.075)+tile+rng.normal(0,.012,(size,size))
    rgb=np.clip((tone[...,None]*[.61,.295,.224]),0,1)
    image=bpy.data.images.new('Clay roof tiles',size,size)
    image.pixels.foreach_set(np.dstack([rgb,np.ones((size,size))]).astype(np.float32).ravel())
    image.filepath_raw=str(path)
    image.file_format='PNG'
    image.save()
    bpy.data.images.remove(image)


if __name__ == '__main__':
    build()
    mesh.OUT=str(Path('assets/models/landmarks').resolve())
    Path(mesh.OUT).mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory() as temp:
        tile_path=Path(temp)/'clay.png'
        roof_texture(tile_path)
        defs={k:dict(color=mesh.srgb(v),rough=.87,cull=k not in ('flag_green','flag_white','flag_saffron','flag_wheel')) for k,v in PALETTE.items()}
        defs['terracotta']['tex']=str(tile_path)
        defs['window_glass'].update(rough=.27,metal=.23)
        mesh.export('patna-high-court',defs)
    print('Court placement', {k:round(PLACEMENT[k],5) for k in ('x','z','yaw')})
