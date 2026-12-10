"""Generate JP Ganga Path modules in metres, Blender Z-up / glTF Y-up.

Run Blender in background mode and pass --output, --modules, or --size after --.
The default bakes 2048px PBR atlases and exports Draco GLBs.
"""

import argparse
import json
import math
from pathlib import Path
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from vertex_ao import bake_vertex_ao


PALETTE = {
    "asphalt": ((0.217, 0.206, 0.194), 0.85, 0.23, "grain"),
    "concrete": ((0.58, 0.55, 0.49), 0.88, 0.15, "concrete"),
    "road_white": ((0.77, 0.75, 0.66), 0.75, 0.09, "paint"),
    "safety_yellow": ((0.70, 0.51, 0.11), 0.76, 0.15, "paint"),
    "black": ((0.13, 0.12, 0.11), 0.82, 0.11, "grain"),
    "steel": ((0.56, 0.58, 0.56), 0.41, 0.055, "metal"),
    "stone": ((0.54, 0.49, 0.42), 0.9, 0.23, "stone"),
    "sand": ((0.64, 0.54, 0.39), 0.91, 0.19, "ripples"),
    "wood": ((0.42, 0.27, 0.14), 0.77, 0.145, "wood"),
    "tarp": ((0.13, 0.34, 0.58), 0.65, 0.075, "fabric"),
    "aluminum": ((0.67, 0.65, 0.61), 0.38, 0.055, "metal"),
    "red": ((0.52, 0.14, 0.10), 0.43, 0.065, "paint"),
    "cream": ((0.74, 0.69, 0.55), 0.54, 0.055, "paint"),
    "tire": ((0.13, 0.13, 0.13), 0.83, 0.18, "grain"),
    "glass": ((0.21, 0.26, 0.28), 0.24, 0.032, "metal"),
    "body": ((0.61, 0.63, 0.61), 0.25, 0.025, "metal"),
}
GRID = 4


def baked_images(size):
    """Evaluate tileable surface recipes directly into three aligned UV maps."""
    pix = size // GRID
    a = np.linspace(0, 1, pix, endpoint=False, dtype=np.float32)
    x, y = np.meshgrid(a, a)
    rng = np.random.default_rng(3821)
    base = np.ones((size, size, 4), dtype=np.float32)
    rough = base.copy()
    normal = base.copy()
    for i, (name, (tone, r, strength, style)) in enumerate(PALETTE.items()):
        noise = rng.standard_normal((pix, pix), dtype=np.float32)
        wide = np.sin(2 * np.pi * (5 * x + 3 * y)) * np.sin(2 * np.pi * (7 * x - 4 * y))
        grain = noise * 0.09 + wide * 0.14
        if style == "wood":
            grain += np.sin(2 * np.pi * (x * 64 + np.sin(y * 4 * np.pi) * 2.3)) * 0.22
        elif style == "stone":
            mortar = np.minimum(np.abs(np.sin(np.pi * y * 9)),
                                np.abs(np.sin(np.pi * (x * 7 + (np.floor(y * 9) % 2) * 0.5))))
            grain -= np.exp(-mortar * 12) * 0.44
        elif style == "ripples":
            grain += np.sin(2 * np.pi * (x * 19 + y * 5 + np.sin(y * 2 * np.pi))) * 0.15
        elif style in ("fabric", "metal"):
            grain += np.sin(2 * np.pi * (y * (55 if style == 'fabric' else 31))) * 0.085
        elif style in ("paint", "concrete"):
            wear = (noise > 1.45) & (wide > 0.20)
            grain -= wear * (0.39 if name == "safety_yellow" else 0.26)
        region = np.s_[i // GRID * pix:(i // GRID + 1) * pix, i % GRID * pix:(i % GRID + 1) * pix]
        tint = np.array(tone, dtype=np.float32)
        base[region][:, :, :3] = np.clip((tint * (1 + grain[:, :, None])) ** 2.2, 0.001, 1)
        rough[region][:, :, :3] = np.clip(r + grain[:, :, None] * 0.28, 0.05, 1)
        dx = (np.roll(grain, -1, 1) - np.roll(grain, 1, 1)) * strength
        dy = (np.roll(grain, -1, 0) - np.roll(grain, 1, 0)) * strength
        length = np.sqrt(1 + dx * dx + dy * dy)
        normal[region][:, :, :3] = 0.5 + np.stack((-dx / length, -dy / length, 1 / length), axis=2) * 0.5
    for label, data, colorspace in (("BaseColor", base, "sRGB"), ("Roughness", rough, "Non-Color"), ("Normal", normal, "Non-Color")):
        image = bpy.data.images.new("GangaPath_" + label + f"_{size}", width=size, height=size, alpha=False)
        image.colorspace_settings.name = colorspace
        # Blender's pixel API accepts scene-linear values for an sRGB image.
        image.pixels.foreach_set(data.ravel())
        image.update()
        image.pack()
        yield image


def pbr_material(images, metal=False, vertex_color=False):
    mat = bpy.data.materials.new("Galvanized metal" if metal else "Patna surfaces")
    mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    for image in images:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = image
        if "BaseColor" in image.name:
            if vertex_color:
                colors = nodes.new("ShaderNodeVertexColor")
                colors.layer_name = "Alluvial tint"
                mult = nodes.new("ShaderNodeMix")
                mult.data_type = "RGBA"
                mult.blend_type = "MULTIPLY"
                mult.inputs[0].default_value = 1
                a, b = [socket for socket in mult.inputs if socket.type == "RGBA"]
                links.new(tex.outputs["Color"], a)
                links.new(colors.outputs["Color"], b)
                links.new(next(socket for socket in mult.outputs if socket.type == "RGBA"), bsdf.inputs["Base Color"])
            else:
                links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if "Roughness" in image.name:
            separate = nodes.new("ShaderNodeSeparateColor")
            links.new(tex.outputs["Color"], separate.inputs["Color"])
            links.new(separate.outputs["Green"], bsdf.inputs["Roughness"])
        if "Normal" in image.name:
            nm = nodes.new("ShaderNodeNormalMap")
            links.new(tex.outputs["Color"], nm.inputs["Color"])
            links.new(nm.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Metallic"].default_value = 0.71 if metal else 0.0
    return mat


def light_material():
    mat = bpy.data.materials.new("Warm white lamps")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (0.94, 0.69, 0.37, 1)
    bsdf.inputs["Emission Color"].default_value = (1, 0.68, 0.37, 1)
    bsdf.inputs["Emission Strength"].default_value = 2.5
    return mat


class Builder:
    def __init__(self, name, images):
        self.name = name
        self.opaque = pbr_material(images)
        self.metal = pbr_material(images, metal=True)
        self.ground = pbr_material(images, vertex_color=True)
        self.glass = pbr_material(images)
        self.glass.name = "Cabin glass"
        self.glass.surface_render_method = "BLENDED"
        self.glass.node_tree.nodes.get("Principled BSDF").inputs["Alpha"].default_value = .57
        self.emits = light_material()
        self.root = self.anchor(name, (0, 0, 0), None)
        self.root["units"] = "meters"
        self.root["placement"] = "local origin; pivot on walking/driving surface"

    def anchor(self, name, point, parent):
        obj = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(obj)
        obj.location = point
        obj.parent = parent
        return obj

    def surface(self, obj, kind, parent=None, name=None):
        obj.name = name or kind
        obj.parent = self.root if parent is None else parent
        if kind == "light":
            obj.data.materials.append(self.emits)
            return obj
        obj.data.materials.append(self.metal if kind in ("metal", "steel", "aluminum")
                                  else self.ground if kind == "sand" else self.glass if kind == "glass" else self.opaque)
        tile = list(PALETTE).index(kind)
        u0, v0 = tile % GRID / GRID, tile // GRID / GRID
        uv = obj.data.uv_layers.active or obj.data.uv_layers.new(name="PBR atlas")
        pad = 0.006
        for loop in uv.data:
            x, y = loop.uv
            loop.uv = (u0 + pad + (x % 1 if x < 0 or x > 1 else x) * (1 / GRID - 2 * pad),
                       v0 + pad + (y % 1 if y < 0 or y > 1 else y) * (1 / GRID - 2 * pad))
        return obj

    def box(self, size, at, kind, name=None, bevel=0.025, parent=None):
        bpy.ops.mesh.primitive_cube_add(size=1, location=at)
        obj = bpy.context.object
        obj.dimensions = size
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        if bevel:
            mod = obj.modifiers.new("Rounded edges", "BEVEL")
            mod.width, mod.segments = bevel, 2
            obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
        return self.surface(obj, kind, parent, name)

    def cylinder(self, radius, length, at, kind, name=None, parent=None, segments=18):
        bpy.ops.mesh.primitive_cylinder_add(vertices=segments, radius=radius, depth=length, location=at)
        obj = bpy.context.object
        for face in obj.data.polygons:
            face.use_smooth = len(face.vertices) == 4
        return self.surface(obj, kind, parent, name)

    def beam(self, a, b, radius, kind, name=None, segments=12):
        vector = Vector(b) - Vector(a)
        piece = self.cylinder(radius, vector.length, (Vector(a) + Vector(b)) / 2, kind, name, segments=segments)
        piece.rotation_euler = vector.to_track_quat('Z', 'Y').to_euler()
        return piece

    def ellipse(self, size, at, kind, name=None, parent=None):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=10, location=at)
        obj = bpy.context.object
        obj.scale = size
        for face in obj.data.polygons:
            face.use_smooth = True
        return self.surface(obj, kind, parent, name)

    def mesh(self, name, points, faces, kind):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(points, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        uv = mesh.uv_layers.new(name="Planar")
        x = [p[0] for p in points]
        y = [p[1] for p in points]
        w, length = max(max(x) - min(x), 0.001), max(max(y) - min(y), 0.001)
        for loop in mesh.loops:
            p = points[loop.vertex_index]
            uv.data[loop.index].uv = ((p[0] - min(x)) / w, (p[1] - min(y)) / length)
        return self.surface(obj, kind, name=name)

    def join(self, name, parent=None):
        """Combine direct child meshes to emit one Draco primitive per material."""
        parent = parent or self.root
        objects = [obj for obj in parent.children if obj.type == "MESH"]
        if not objects:
            return
        bpy.ops.object.select_all(action="DESELECT")
        for obj in objects:
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            for mod in list(obj.modifiers):
                bpy.ops.object.modifier_apply(modifier=mod.name)
        bpy.context.view_layer.objects.active = objects[0]
        bpy.ops.object.join()
        obj = bpy.context.object
        obj.name = name
        bpy.context.scene.cursor.location = self.root.location
        bpy.ops.object.origin_set(type="ORIGIN_CURSOR")
        return obj


def road(b):
    length = 72
    b.box((25.6, length, 1.14), (0, 0, -0.60), "concrete", "Precast deck")
    for side in (-1, 1):
        b.box((10.9, length, 0.075), (side * 6.99, 0, -0.011), "asphalt", bevel=0.012)
        for y in range(-34, 33, 8):
            b.box((0.13, 4.6, 0.012), (side * 5.34, y, 0.034), "road_white", bevel=0.003)
        for x in (side * 1.79, side * 12.15):
            b.box((0.12, length, 0.014), (x, 0, 0.034), "road_white", bevel=0.003)
        b.box((1.00, length, 0.14), (side * 12.96, 0, 0.04), "concrete")
        b.box((0.16, length, 0.22), (side * 13.24, 0, 0.98), "steel")
        for y in range(-34, 35, 4):
            b.box((0.08, 0.09, 0.99), (side * 13.24, y, 0.53), "steel")
    for y in range(-35, 36, 2):
        vertices = [(x, y + d, z) for d in (-0.97, 0.97) for z, x in [(0.02, -0.65), (0.02, 0.65), (0.34, 0.45), (0.93, 0.20), (0.93, -0.20), (0.34, -0.45)]]
        faces = [(i, (i+1)%6, (i+1)%6+6, i+6) for i in range(6)] + [tuple(range(5, -1, -1)), tuple(range(6, 12))]
        b.mesh("Jersey barrier", vertices, faces, "safety_yellow" if y % 4 == 1 else "black")
    for y in (-18, 18):
        b.box((17, 2.1, 1.22), (0, y, -1.39), "concrete")
        for x in (-5.4, 5.4):
            b.box((2.25, 1.92, 7.5), (x, y, -5.4), "concrete", bevel=0.16)
            b.box((4.6, 4.4, 0.63), (x, y, -9.36), "concrete", bevel=0.08)
        b.box((25.2, 0.071, 0.008), (0, y+17.8, 0.040), "black", "Expansion joint", bevel=0)
        b.cylinder(0.14, 9.6, (0, y, 5.65), "steel", "Galvanized pole")
        for x in (-3.6, 3.6):
            b.beam((0, y, 10.37), (x, y, 10.52), 0.055, "steel")
            b.box((0.82, 0.29, 0.12), (x, y, 10.49), "steel")
            b.box((0.63, 0.22, 0.026), (x, y, 10.422), "light")
    b.join("RoadDeck")


def bank(b):
    n, m = 33, 49
    points = []
    for j in range(m):
        y = j / (m - 1) * 84 - 42
        for i in range(n):
            x = i / (n - 1) * 84 - 42
            t = i / (n - 1)
            z = -0.25 - t * 2.12 + math.sin(x * 0.33 + math.sin(y*0.12)) * 0.18 + math.sin(y*0.23) * 0.13
            points.append((x, y, z))
    faces = [(j*n+i, j*n+i+1, (j+1)*n+i+1, (j+1)*n+i) for j in range(m-1) for i in range(n-1)]
    surface = b.mesh("Diyaara alluvial surface", points, faces, "sand")
    vcol = surface.data.color_attributes.new(name="Alluvial tint", type='BYTE_COLOR', domain='POINT')
    for i, (x, y, _) in enumerate(points):
        t = min(1, max(0, (x - 6 + math.sin(y*0.14)*8) / 36))
        vcol.data[i].color = (1.0 - t*0.49, 0.92 - t*0.47, 0.73 - t*0.39, 1)
    for y in range(-40, 41, 5):
        abutment = b.box((15, 5, 0.32), (-35, y, 2.06), "stone", bevel=0.031)
        abutment.rotation_euler.y = math.radians(17)
    for i in range(20):
        b.box((0.65, 8.7, 0.31), (-41 + i*0.65, 0, 5.6-i*0.31), "concrete", "Ghat tread", bevel=0.025)
    for side in (-1, 1):
        b.beam((-41, side*4.73, 6.48), (-28.5, side*4.73, 0.72), 0.045, "steel")
        for i in range(0, 20, 4):
            b.cylinder(0.037, 1.03, (-41 + i*0.65, side*4.73, 6.1-i*0.31), "steel")
    # Keep the sand vertex colors an independent primitive.
    surface.parent = b.anchor("SandSurface", (0, 0, 0), b.root)
    b.join("GhatRevetment")


def thela(b):
    b.box((1.47, 2.24, .12), (0, 0, .95), "wood", "Counter top", bevel=.032)
    b.box((1.21, 1.91, .49), (0, 0, .69), "wood")
    for j in range(5):
        b.box((.058, 1.85, .044), (-.62, 0, .49+j*.10), "wood", bevel=.01)
    for x in (-.67, .67):
        for y in (-.94, .94):
            b.cylinder(.024, 1.48, (x, y, 1.73), "steel", segments=12)
        ring = b.cylinder(.36, .075, (x, .14, .37), "tire", "Cart tire", segments=32)
        ring.rotation_euler.y = math.pi/2
        rim = b.cylinder(.28, .079, (x, .14, .37), "steel", segments=26)
        rim.rotation_euler.y = math.pi/2
        dark = b.cylinder(.252, .086, (x, .14, .37), "black", segments=24)
        dark.rotation_euler.y = math.pi/2
        for k in range(18):
            a = k*math.tau/18
            b.beam((x+.05, .14, .37), (x+.05, .14+math.cos(a)*.279, .37+math.sin(a)*.279), .009, "steel", segments=7)
    points = []
    for j in range(13):
        for i in range(9):
            u, v = i/8, j/12
            points.append(((u-.5)*1.90, (v-.5)*2.58, 2.54+.09*math.sin(v*math.pi)-.29*(u-.55)**2+.015*math.sin(v*37)))
    faces = [(j*9+i, j*9+i+1, (j+1)*9+i+1, (j+1)*9+i) for j in range(12) for i in range(8)]
    canopy = b.mesh("Stretched tarpaulin", points, faces, "tarp")
    canopy.modifiers.new("Fabric thickness", "SOLIDIFY").thickness = .025
    for z, r in [(1.055,.27),(1.19,.24),(1.29,.265),(1.40,.241)]:
        b.cylinder(r,.105,(-.23,-.49,z),"aluminum", "Stacked aluminium steamer", segments=32)
    b.ellipse((.062,.06,.04),(-.23,-.49,1.49),"black", "Steamer lid knob")
    b.cylinder(.19,.53,(.42,.68,.32),"red", "LPG cylinder", segments=24)
    b.cylinder(.085,.12,(.42,.68,.63),"steel")
    for x, y in [(-.32,.14),(-.31,.44),(.23,-.17),(.25,.19)]:
        b.cylinder(.055,.115,(x,y,1.04),"cream","Kulhad",segments=14)
    for i in range(2):
        x,y = .82 + i*.53, -.66+i*.41
        b.box((.37,.38,.045), (x,y,.42),"red","Molded plastic stool",bevel=.037)
        for dx in (-.142,.142):
            for dy in (-.142,.142):
                b.beam((x+dx*1.15,y+dy*1.15,.016),(x+dx,y+dy,.4),.022,"red",segments=8)
    b.beam((-.41,.43,2.53),(-.41,.43,2.26),.008,"black")
    b.ellipse((.052,.052,.074),(-.41,.43,2.21),"light","Hanging bulb")
    b.anchor("SteamEmitter",(-.23,-.49,1.498),b.root)
    b.anchor("LampEmitter",(-.41,.43,2.21),b.root)
    b.join("Thela")


def tire(b, vehicle, i, x, y, radius, width, spokes):
    pivot = b.anchor("Axle" + str(i), (0, 0, 0), b.root)
    at = (x,y,radius)
    wheel = b.cylinder(radius,width,at,"tire",parent=pivot,segments=36)
    wheel.rotation_euler.y = math.pi/2
    for side in (-1,1):
        xx = x + side*width*.52
        rim = b.cylinder(radius*.68,.015,(xx,y,radius),"black",parent=pivot,segments=32)
        rim.rotation_euler.y = math.pi/2
        hub = b.cylinder(radius*.20,.022,(xx+side*.008,y,radius),"aluminum",parent=pivot)
        hub.rotation_euler.y = math.pi/2
        for k in range(spokes):
            angle = math.tau*k/spokes
            bar = b.box((.018,radius*.08,radius*.59),(xx+side*.012,y+math.sin(angle)*radius*.39,radius+math.cos(angle)*radius*.39),"aluminum",parent=pivot,bevel=.006)
            bar.rotation_euler.x = -angle
    b.join("wheel"+str(i)+"_"+vehicle,pivot)


def loft(b, name, rows, kind, bevel=0.024):
    points = []
    for y, w, floor, crown in rows:
        points.extend([(w*.89,y,floor),(w,y,floor+.08),(w*.97,y,crown-.11),(w*.80,y,crown),
                       (-w*.80,y,crown),(-w*.97,y,crown-.11),(-w,y,floor+.08),(-w*.89,y,floor)])
    faces = [(row*8+k,(row+1)*8+k,(row+1)*8+(k+1)%8,row*8+(k+1)%8) for row in range(len(rows)-1) for k in range(8)]
    faces.extend([tuple(range(8)),tuple(range(len(points)-1,len(points)-9,-1))])
    hull = b.mesh(name,points,faces,kind)
    beveler = hull.modifiers.new("Panel shoulder", "BEVEL")
    beveler.width, beveler.segments = bevel, 3
    hull.modifiers.new("Body normals", "WEIGHTED_NORMAL")
    return hull


def nexon(b):
    shell = loft(b,"Compact crossover body",[(-2.00,.76,.37,.95),(-1.76,.89,.34,1.08),(-.80,.92,.32,1.10),
        (.51,.91,.32,1.09),(1.63,.87,.34,1.12),(1.91,.76,.37,1.02)],"body",.048)
    loft(b,"Cabin glass belt",[(-.80,.75,1.02,1.10),(-.32,.74,1.03,1.56),
        (.65,.72,1.03,1.59),(1.34,.72,1.03,1.44),(1.62,.72,1.03,1.08)],"glass")
    loft(b,"Sloping roof",[(-.35,.65,1.50,1.57),(.65,.68,1.53,1.60),(1.33,.66,1.39,1.46)],"black")
    for x in (-.895,.895):
        b.box((.037,2.79,.15),(x,.04,.44),"black",bevel=.024)
        b.box((.032,.055,.41),(x*.83,.34,1.3),"black",bevel=.012)
        b.box((.13,.23,.12),(x,-.49,1.29),"body",bevel=.031)
        b.box((.035,.17,.052),(x,-.08,1.005),"steel",bevel=.011)
        b.box((.035,.17,.052),(x,.94,1.01),"steel",bevel=.011)
    b.box((1.26,.085,.21),(0,-1.97,.54),"black",bevel=.027)
    b.box((1.39,.092,.15),(0,1.88,.49),"black",bevel=.037)
    for i, (x,y) in enumerate([(x,y) for y in (-1.23,1.19) for x in (-.79,.79)]):
        cutter = b.cylinder(.358,.54,(x,y,.315),"black",segments=40)
        cutter.rotation_euler.y=math.pi/2
        cut=shell.modifiers.new("Wheel opening","BOOLEAN")
        cut.operation="DIFFERENCE";cut.object=cutter
        bpy.context.view_layer.objects.active = shell
        bpy.ops.object.modifier_apply(modifier=cut.name)
        bpy.data.objects.remove(cutter,do_unlink=True)
        tire(b,"Nexon",i,x,y,.315,.194,7)
    for x in (-.58,.58):
        b.box((.31,.054,.052),(x,-1.982,.922),"light","head_Nexon",bevel=.012)
        b.box((.15,.063,.165),(x,-1.984,.706),"glass",bevel=.019)
        b.box((.37,.063,.055),(x,1.904,1.02),"red","tail_Nexon",bevel=.012)


def bike(b, scooter):
    name="Activa" if scooter else "Bullet"
    wheel_z=.24 if scooter else .30
    for idx,y in enumerate((-.65,.63)):
        tire(b,name,idx,0,y,wheel_z,.104,7 if scooter else 16)
    if scooter:
        loft(b,"Pressed steel side covers",[(-.99,.14,.36,.69),(-.56,.22,.33,.87),
             (-.06,.17,.26,.54),(.28,.24,.27,.78),(.89,.20,.36,.74)],"body",.040)
        b.box((.43,.59,.09),(0,.05,.37),"black",bevel=.044)
        b.ellipse((.246,.37,.11),(0,.36,.78),"black","Vinyl saddle")
        b.ellipse((.20,.18,.25),(0,-.55,.76),"body","Front leg shield")
        b.ellipse((.16,.21,.13),(0,-.64,1.05),"body","Handlebar cover")
        lamp=b.ellipse((.106,.045,.074),(0,-.82,1.047),"light","head_Activa")
    else:
        b.ellipse((.18,.36,.17),(0,-.09,.85),"red","Teardrop tank")
        b.ellipse((.20,.38,.085),(0,.43,.88),"black","Split saddle")
        for z in range(5):
            b.box((.30,.22,.024),(0,.025,.48+z*.062),"aluminum",bevel=.008)
        b.ellipse((.14,.24,.13),(0,.045,.445),"steel","Crankcase")
        b.beam((-.18,-.02,.46),(-.22,.77,.33),.045,"steel")
        b.ellipse((.115,.087,.113),(0,-.76,1.002),"light","head_Bullet")
    for x in (-.074,.074):
        b.beam((x,-.67,.27),(x,-.52,.93),.023,"steel")
    b.beam((-.34,-.52,1.03),(.34,-.52,1.03),.023,"steel")
    for y in (-.65,.63):
        b.ellipse((.108,.32,.09),(0,y,wheel_z+.16),"body","Wheel mudguard")
    b.box((.16,.049,.066),(0,.9,.68),"red","tail_"+name,bevel=.018)
    b.box((.17,.018,.065),(0,.905,.54),"cream","Registration plate",bevel=.007)


VEHICLES = {"Nexon":nexon, "Activa":lambda b: bike(b,True), "Bullet":lambda b: bike(b,False)}
MODULES = {"road_flyover":road,"riverbank_ghat":bank,"thela":thela,**VEHICLES}


def options():
    argv = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1] / "sources" / "generated")
    parser.add_argument("--modules", nargs="+", choices=MODULES, default=list(MODULES))
    parser.add_argument("--size", type=int, default=2048, choices=(512,1024,2048))
    return parser.parse_args(argv)


def main():
    args = options()
    args.output.mkdir(parents=True, exist_ok=True)
    props = bpy.ops.export_scene.gltf.get_rna_type().properties
    for name in args.modules:
        bpy.ops.wm.read_factory_settings(use_empty=True)
        b = Builder(("veh_" if name in VEHICLES else "") + name, tuple(baked_images(args.size)))
        MODULES[name](b)
        if name == 'road_flyover':
            bake_vertex_ao(b.root, distance=1.8)
        file = args.output / (name + ".glb")
        flags = dict(filepath=str(file), export_format="GLB", export_draco_mesh_compression_enable=True,
                     export_draco_mesh_compression_level=6, export_apply=True, export_extras=True,
                     export_texcoords=True, export_normals=True, export_yup=True,
                     export_image_format="JPEG", export_image_quality=94)
        if "export_vertex_color" in props: flags["export_vertex_color"] = "ACTIVE"
        bpy.ops.export_scene.gltf(**flags)
        raw = file.read_bytes()
        n = int.from_bytes(raw[12:16], "little")
        gltf = json.loads(raw[20:20+n])
        if "KHR_draco_mesh_compression" not in gltf.get("extensionsUsed", []):
            raise RuntimeError(f"Draco was unavailable for {file.name}")
        if name == 'road_flyover':
            primitives = [part for mesh in gltf['meshes'] for part in mesh['primitives']]
            if any('COLOR_0' not in part['attributes'] for part in primitives):
                raise RuntimeError('The flyover mesh lost its baked AO vertex colors')
        if name == 'riverbank_ghat':
            sand = next(mesh for mesh in gltf['meshes'] if mesh['name'] == 'Diyaara alluvial surface')
            if 'COLOR_0' not in sand['primitives'][0]['attributes']:
                raise RuntimeError("The Diyaara mesh lost its alluvial vertex tint")
        print(f"EXPORTED {file} ({args.size} px PBR, Draco)", flush=True)


if __name__ == "__main__":
    main()
