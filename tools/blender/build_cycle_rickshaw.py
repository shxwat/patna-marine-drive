"""Patna passenger cycle-rickshaw, in metres, with separable wheel pivots.

Photo reference: https://www.nativeplanet.com/travel-guide/places-visit-patna-bihar-001042.html
Street reference: https://www.youtube.com/watch?v=zZcs2rze_RU
Run from repository root with Blender -b --factory-startup --python tools/blender/build_cycle_rickshaw.py
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

sys.path.insert(0,str(Path(__file__).resolve().parent))
import build_patna_landmarks as mesh

TAU = math.tau
WHEELS = [(0,.34,1.10),(-.51,.35,-.73),(.51,.35,-.73)]
COLORS = {
    'frame_blue': (0x2D5962,.71,.28), 'bare_steel': (0x81847D,.43,.74),
    'dusty_rubber': (0x2B2824,.94,0), 'chrome': (0xA8ABA3,.32,.75),
    'canvas': (0x39312F,.88,0), 'canvas_seam': (0x655047,.91,0),
    'maroon_vinyl': (0x81352E,.54,0), 'floorboards': (0x6B4933,.95,0),
    'gold_strip': (0xC69043,.63,.25), 'reflector': (0x9C3329,.32,0),
}


def tube(mat, a, b, radius, sides=8):
    a,b=Vector(a),Vector(b)
    axis=(b-a).normalized()
    u=axis.cross(Vector((0,1,0)))
    if u.length_squared < .001:
        u=axis.cross(Vector((1,0,0)))
    u.normalize()
    v=axis.cross(u)
    ring=[radius*(u*math.cos(i*TAU/sides)+v*math.sin(i*TAU/sides)) for i in range(sides)]
    for i,p in enumerate(ring):
        q=ring[(i+1)%sides]
        mesh.quad(mat,[a+p,a+q,b+q,b+p],smooth=True)


def wheel(mat, radius, width, minor, segments=40, sides=8):
    rings=[]
    for k in range(segments):
        a=k*TAU/segments
        rings.append([(width*math.cos(i*TAU/sides),
                       math.cos(a)*(radius+minor*math.sin(i*TAU/sides)),
                       math.sin(a)*(radius+minor*math.sin(i*TAU/sides))) for i in range(sides)])
    for a,b in zip(rings,rings[1:]+rings[:1]):
        for i in range(sides):
            j=(i+1)%sides
            mesh.quad(mat,[a[i],a[j],b[j],b[i]],smooth=True)


def make_wheel(radius):
    wheel('dusty_rubber',radius-.019,.023,.019)
    wheel('chrome',radius-.046,.018,.012,sides=6)
    tube('bare_steel',(-.052,0,0),(.052,0,0),.039,12)
    for i in range(32):
        a=i*TAU/32
        shift = .72*(-1 if i%4<2 else 1)
        axle = (-.041 if i%2 else .041,.035*math.cos(a+shift),.035*math.sin(a+shift))
        rim = (0,(radius-.052)*math.cos(a),(radius-.052)*math.sin(a))
        tube('bare_steel',axle,rim,.00165,4)


def body():
    blue='frame_blue'
    metal='bare_steel'
    for x in (-.43,.43):
        frame=[(x,.45,-1.32),(x,.45,-.03),(x,.33,.26),(x,.33,-1.27)]
        for a,b in zip(frame,frame[1:]+frame[:1]):
            tube(blue,a,b,.023)
        tube(blue,(x,.43,-.66),(0,.52,.39),.026)
        tube(blue,(x,.45,-1.28),(x*.92,.77,-1.23),.026)
        tube(blue,(x,.42,-.09),(x*.95,.77,-.31),.024)
        tube(metal,(x,.82,-1.23),(x,.81,-.32),.022)
        for z in (-1.26,-.26):
            tube('gold_strip',(x,.79,z),(x,.99,z),.016,6)
        mesh.box(blue,x-.035,x+.035,.46,.79,-1.34,-.28)
        for z in (-1.19,-.97,-.72,-.47):
            mesh.box('gold_strip',x-.041,x+.041,.517,.54,z-.105,z+.10)
        # Blue enamel fenders over the rear spoked wheels.
        hub_x=math.copysign(.51,x)
        for i in range(14):
            a=.06+i*math.pi/14
            b=.06+(i+1)*math.pi/14
            def p(t,offset):
                return (hub_x+offset,.35+.385*math.sin(t),-.73+.385*math.cos(t))
            mesh.quad(blue,[p(a,-.041),p(a,.041),p(b,.041),p(b,-.041)],smooth=True)
    for y,z in ((.37,-1.21),(.42,-.72),(.39,-.03)):
        tube(blue,(-.45,y,z),(.45,y,z),.025)
    tube(metal,(-.56,.35,-.73),(.56,.35,-.73),.023)
    for i in range(11):
        x=-.435+i*.081
        mesh.box('floorboards',x,x+.075,.439,.466,-1.32,-.14)
    # Upholstered bench and reclined back with sewn edges.
    mesh.box('maroon_vinyl',-.435,.435,.67,.80,-1.26,-.55)
    mesh.box('canvas_seam',-.44,.44,.69,.71,-1.27,-.54)
    mesh.quad('maroon_vinyl',[(-.43,.80,-1.22),(.43,.80,-1.22),(.42,1.36,-1.34),(-.42,1.36,-1.34)])
    mesh.quad(blue,[(.43,.78,-1.28),(-.43,.78,-1.28),(-.42,1.37,-1.40),(.42,1.37,-1.40)])
    for x in (-.43,.43):
        tube('canvas_seam',(x,.79,-1.22),(x,1.36,-1.34),.024)
        mesh.box('reflector',x-.042,x+.042,.585,.637,-1.359,-1.33)
    for y in (.84,1.03,1.30):
        z=-1.22-(y-.80)*.215
        tube('canvas_seam',(-.414,y,z+.012),(.414,y,z+.012),.011,6)

    # Bowed rexine hood and its folding stays. Hand stitching shows along the front lip.
    profiles=[(-1.37,1.48),(-1.28,1.71),(-1.10,1.82),(-.87,1.86),(-.62,1.85),(-.39,1.79)]
    rows=[]
    for z,h in profiles:
        rows.append([(-.49+i*.098,h+.084*math.sin(i*math.pi/10),z) for i in range(11)])
    for a,b in zip(rows,rows[1:]):
        for i in range(10):
            mesh.quad('canvas',[a[i],b[i],b[i+1],a[i+1]],smooth=True)
    for row in (rows[0],rows[-1]):
        for a,b in zip(row,row[1:]):
            tube('canvas_seam',a,b,.012,6)
    for side in (-1,1):
        x=side*.477
        tube(metal,(x,.85,-1.21),(x,1.79,-.39),.017)
        tube('gold_strip',(x,.85,-1.20),(x,1.77,-.58),.011,6)
        tube(blue,(x,.80,-1.22),(x,1.50,-1.37),.018)
        for i in range(18):
            x0=-.47+i*.055
            mesh.box('gold_strip',x0,x0+.018,1.723,1.763,-.394,-.386)

    # Bicycle front triangle, fork, crankset, chain guard and swept handlebars.
    crank=(0,.39,.43)
    saddle=(0,1.03,.44)
    head=(0,1.00,.91)
    for a,b,r in [(crank,saddle,.023),(crank,head,.030),(saddle,head,.021),
                  ((0,.38,-.33),crank,.028),((0,.72,-.32),(0,.87,.41),.024)]:
        tube(blue,a,b,r)
    for x in (-.067,.067):
        tube(blue,(x,.34,1.10),(x,.84,.96),.019)
    tube('chrome',(0,.85,.95),(0,1.20,.85),.019)
    for side in (-1,1):
        x=side*.285
        tube('chrome',(0,1.20,.85),(x,1.29,.79),.014)
        tube('dusty_rubber',(x,1.29,.79),(x*1.15,1.28,.70),.016)
        tube(metal,(0,.39,.43),(side*.13,.39,.43),.016)
        z=.43+side*.15
        tube('chrome',(side*.13,.39,.43),(side*.13,.39,z),.013)
        mesh.box('dusty_rubber',min(side*.13,side*.25),max(side*.13,side*.25),.371,.408,z-.05,z+.05)
    mesh.box('dusty_rubber',-.12,.12,1.015,1.093,.31,.55)
    mesh.box('frame_blue',.072,.105,.324,.47,-.36,.50)
    for i in range(18):
        a=-.30+i*math.pi/18
        b=-.30+(i+1)*math.pi/18
        def p(t,x):
            return (x,.34+.383*math.sin(t),1.10+.383*math.cos(t))
        mesh.quad(blue,[p(a,-.039),p(a,.039),p(b,.039),p(b,-.039)],smooth=True)
    mesh.cyl('gold_strip',-.19,.81,1.31,1.332,.032,seg=12)


def make_group(name, parent, position, materials):
    group=bpy.data.objects.new(name,None)
    bpy.context.scene.collection.objects.link(group)
    group.parent=parent
    x,y,z=position
    group.location=(x,-z,y)
    for key, part in mesh.MESHES.items():
        geo=bpy.data.meshes.new(name+'_'+key)
        geo.from_pydata([(x,-z,y) for x,y,z in part.v],[],part.f)
        geo.update()
        for face,smooth in zip(geo.polygons,part.sm):
            face.use_smooth=smooth
        obj=bpy.data.objects.new(key,geo)
        geo.materials.append(materials[key])
        bpy.context.scene.collection.objects.link(obj)
        obj.parent=group
    mesh.MESHES.clear()
    return group


if __name__=='__main__':
    for o in list(bpy.data.objects):
        bpy.data.objects.remove(o,do_unlink=True)
    materials={
        key:mesh.material(key,mesh.srgb(color),roughness,metal,cull=key not in ('canvas','frame_blue','maroon_vinyl'))
        for key,(color,roughness,metal) in COLORS.items()
    }
    root=bpy.data.objects.new('veh_CycleRickshaw',None)
    bpy.context.scene.collection.objects.link(root)
    body()
    body_group=make_group('body',root,(0,0,0),materials)
    for i,(x,y,z) in enumerate(WHEELS):
        make_wheel(y)
        make_group(f'wheel{i}_CycleRickshaw',body_group,(x,y,z),materials)
    path=Path('assets/models/cars/CycleRickshaw.glb').resolve()
    bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_yup=True)
    bpy.context.view_layer.update()
    for geo in bpy.data.meshes:
        geo.calc_loop_triangles()
    print('CycleRickshaw triangles:',sum(len(geo.loop_triangles) for geo in bpy.data.meshes))
