"""Authored cloth patterns and material setup for the opt-in adult cast."""
from math import cos, exp, pi, sin, tau

import bmesh
import bpy
import numpy as np
from mathutils import Vector, kdtree


def import_adult_accessories(body, profile, assets, human, adjust):
    packs = assets.parent
    skin = profile["skin"]
    skin_dir = packs / "skins01-pack" / "skins" if skin.startswith("cutoff3d") else assets / "skins"
    human.set_character_skin(str(skin_dir / skin / (skin + ".mhmat")), body, skin_type="GAMEENGINE")
    adjust(body, "NPC_Skin", .68)
    specs = [
        (assets / "eyes", "high-poly", "Eyes", "Eyes", .22),
        (assets / "eyebrows", profile["brows"], "Eyebrows", "Eyebrows", .76),
        (assets / "eyelashes", "eyelashes01", "Eyelashes", "Lashes", .76),
        (assets / "hair", profile["hair"], "Hair", "Hair", .68),
        (packs / "shoes02-pack" / "clothes", profile["shoes"], "Clothes", "Shoes", .71),
    ]
    if pants := profile.get("pants"):
        specs.append((packs / "pants01-pack" / "clothes", pants, "Clothes", "Trousers", .84))
    for folder, asset, kind, name, rough in specs:
        obj = human.add_mhclo_asset(str(folder / asset / (asset + ".mhclo")), body, asset_type=kind,
                                    subdiv_levels=0, material_type="GAMEENGINE", import_subrig=False)
        obj.name = name
        if not obj.data.materials:
            obj.data.materials.append(bpy.data.materials.new(name))
            obj.data.materials[0].use_nodes = True
        shader = adjust(obj, "NPC_" + name, rough)
        if name == "Eyes":
            fit_eye_uv(obj)
            for link in list(shader.inputs["Base Color"].links):
                shader.id_data.links.remove(link)
            node = shader.id_data.nodes.new("ShaderNodeTexImage")
            node.image = iris_map(profile)
            shader.id_data.links.new(node.outputs["Color"], shader.inputs["Base Color"])
            shader.inputs["Coat Weight"].default_value = .26
            shader.inputs["Coat Roughness"].default_value = .16
            shader.inputs["Specular IOR Level"].default_value = .36
        if name == "Hair" and profile["outfit"] == "saree":
            head = body.parent.data.bones["mixamorig:Head"].head_local
            for vert in obj.data.vertices:
                if vert.co.y > head.y + .043 and vert.co.z < head.z + .08:
                    fall = min(1, (head.z + .08 - vert.co.z) / .10)
                    vert.co.z += (head.z - .025 - vert.co.z) * .69 * fall
                    vert.co.y += (head.y + .078 - vert.co.y) * .31 * fall
        if name == "Trousers":
            for link in list(shader.inputs["Base Color"].links):
                shader.id_data.links.remove(link)
            shader.inputs["Base Color"].default_value = (*profile["trouserColor"], 1)
    source = "male_casualsuit03" if profile["gender"] else (
        "female_elegantsuit01" if profile["outfit"] == "uniform" else "female_casualsuit01")
    fit_top(body, human, assets, source, profile)


def fit_eye_uv(eyes):
    mesh = eyes.data
    group = [[v.co for v in mesh.vertices if v.co.x * side > 0] for side in (-1, 1)]
    axes = []
    for points in group:
        lower = np.min(points, axis=0)
        upper = np.max(points, axis=0)
        axes.append(((lower + upper) * .5, upper - lower))
    uv = mesh.uv_layers.active
    for face in mesh.polygons:
        for idx in face.loop_indices:
            co = mesh.vertices[mesh.loops[idx].vertex_index].co
            center, width = axes[int(co.x > 0)]
            uv.data[idx].uv = (.5 + (co.x - center[0]) / width[0] * .91,
                               .5 + (co.z - center[2]) / width[2] * .91)


def iris_map(profile):
    rng = np.random.default_rng(sum(map(ord, profile["id"])))
    u, v = np.meshgrid(np.linspace(-1, 1, 384), np.linspace(-1, 1, 384))
    radius = np.sqrt(u * u + v * v)
    angle = np.arctan2(v, u)
    ivory = np.stack([.80 - .21 * radius, .77 - .22 * radius, .73 - .23 * radius], axis=-1)
    sclera = .89 + .06 * np.cos(angle * 16 + radius * 31) + rng.normal(0, .018, radius.shape)
    ivory *= np.minimum(1, sclera[:, :, None] + .11)
    fibre = .12 * np.sin(angle * 95 + radius * 13) + .074 * np.sin(angle * 182 + radius * 23)
    structure = .46 + fibre + .30 * np.exp(-((radius - .27) / .071) ** 2)
    ring = np.clip((.46 - radius) * 19, .09, 1)
    iris = (structure * ring)[:, :, None] * np.array([.52, .34, .23]) + .025
    blend = np.clip((.445 - radius) * 85, 0, 1)[:, :, None]
    colour = ivory * (1 - blend) + iris * blend
    pupil = np.clip((.172 - radius) * 120, 0, 1)[:, :, None]
    pixels = np.ones((*radius.shape, 4))
    pixels[:, :, :3] = colour * (1 - pupil) + pupil * .024
    return write_image("Brown iris " + profile["id"], pixels, "sRGB")


def fit_top(body, human, assets, source, profile):
    shirt = human.add_mhclo_asset(str(assets / "clothes" / source / (source + ".mhclo")), body,
                                  asset_type="Clothes", subdiv_levels=0, material_type="GAMEENGINE")
    shirt.name = "Fitted shirt"
    hip = body.parent.data.bones["mixamorig:Hips"].head_local.z
    mesh = bmesh.new()
    mesh.from_mesh(shirt.data)
    remaining = set(mesh.verts)
    remove = []
    while remaining:
        component = [remaining.pop()]
        for vertex in component:
            for edge in vertex.link_edges:
                other = edge.other_vert(vertex)
                if other in remaining:
                    remaining.remove(other)
                    component.append(other)
        if max(v.co.z for v in component) < hip + .20:
            remove.extend(component)
    bmesh.ops.delete(mesh, geom=remove, context='VERTS')
    mesh.to_mesh(shirt.data)
    mesh.free()
    # The asset's delete group also covers its original trousers or skirt.
    cut = body.vertex_groups.get("Delete." + source)
    if cut:
        cut.remove([v.index for v in body.data.vertices if v.co.z < hip + .005])
    if profile["outfit"] == "saree":
        # Short fitted blouse leaves room for the sari waist and pallu.
        floor = hip + .147
        for vert in shirt.data.vertices:
            if vert.co.z < floor:
                vert.co.z = floor + .11 * (vert.co.z - floor)


def write_image(name, rgba, color_space):
    size_y, size_x = rgba.shape[:2]
    image = bpy.data.images.new(name, width=size_x, height=size_y, alpha=True)
    image.colorspace_settings.name = color_space
    image.pixels.foreach_set(rgba.astype(np.float32).ravel())
    image.pack()
    return image


def make_fabric(name, tone, texture, style="plain", border=None):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.diffuse_color = (*tone, 1)
    shader = mat.node_tree.nodes["Principled BSDF"]
    shader.inputs["Roughness"].default_value = .86
    shader.inputs["Specular IOR Level"].default_value = .24
    shader.inputs["Emission Strength"].default_value = 0
    size = 512
    u, v = np.meshgrid(np.arange(size) / size, np.arange(size) / size)
    threads = np.cos(u * tau * 102) * np.cos(v * tau * 116)
    fade = np.cos(u * tau * 7 + .3) * np.cos(v * tau * 5)
    rng = np.random.default_rng(412)
    dye = .95 + .021 * threads + .028 * fade + rng.normal(0, .014, (size, size))
    pixels = np.ones((size, size, 4))
    pixels[:, :, :3] = np.array(tone) * dye[:, :, None]
    if style in {"check", "stripe"}:
        warp = np.abs(np.sin(u * pi * (38 if style == "check" else 87))) < .21
        weft = np.abs(np.sin(v * pi * (18 if style == "check" else 45))) < .14
        pixels[:, :, :3][warp] *= .64
        pixels[:, :, :3][weft] *= 1.11 if style == "check" else .9
    if style == "print":
        block = np.maximum(np.abs(np.sin(u * pi * 34)), np.abs(np.sin(v * pi * 26))) < .22
        pixels[:, :, :3][block] = np.array(border) * .64
    if border:
        if style == "print":
            edge = v < .043
        elif style == "saree":
            edge = v < .084
        else:
            edge = (u < .075) | (u > .925)
        braid = .94 + .08 * np.cos((u - v) * tau * 83) * np.cos((u + v) * tau * 51)
        pixels[:, :, :3][edge] = np.array(border) * braid[edge, None]
    texture(shader, "Base Color", write_image(name + "-dye", pixels, "sRGB"))
    return mat


def finish_skin(body, profile, texture):
    shader = body.data.materials[0].node_tree.nodes.get("Principled BSDF")
    size = 1024
    rng = np.random.default_rng(sum(map(ord, profile["id"])))
    y, x = np.indices((size, size)) / size
    fine = rng.normal(0, .016, (size, size))
    irregular = .014 * np.sin(x * 152 + np.sin(y * 10) * 2) * np.cos(y * 97)
    texture_value = fine + irregular
    pixels = np.ones((size, size, 4))
    pixels[:, :, 0] = .5 + np.roll(texture_value, 1, axis=1) - texture_value
    pixels[:, :, 1] = .5 + np.roll(texture_value, 1, axis=0) - texture_value
    node = shader.id_data.nodes.new("ShaderNodeNormalMap")
    node.inputs["Strength"].default_value = .34
    texture(node, "Color", write_image("Skin micro normal", pixels, "Non-Color"))
    shader.id_data.links.new(node.outputs["Normal"], shader.inputs["Normal"])
    pixels[:, :, :3] = (.66 + .07 * profile["age"] + fine + irregular * 3)[:, :, None]
    channel = shader.id_data.nodes.new("ShaderNodeSeparateColor")
    texture(channel, "Color", write_image("Skin roughness", pixels, "Non-Color"))
    shader.id_data.links.new(channel.outputs["Green"], shader.inputs["Roughness"])
    shader.inputs["Specular IOR Level"].default_value = .24


class Tailor:
    def __init__(self, body):
        self.body = body
        self.rig = body.parent
        body_group = body.vertex_groups["body"].index
        skin = [v for v in body.data.vertices if any(g.group == body_group for g in v.groups)]
        self.ids = [v.index for v in skin]
        self.coords = np.array([v.co[:] for v in skin])
        self.body_weights = [[(body.vertex_groups[g.group].name, g.weight) for g in v.groups
                              if body.vertex_groups[g.group].name in self.rig.data.bones] for v in skin]
        self.tree = kdtree.KDTree(len(self.coords))
        for index, coord in enumerate(self.coords):
            self.tree.insert(coord, index)
        self.tree.balance()
        get = self.rig.data.bones.get
        self.hip = get("mixamorig:Hips").head_local.z
        self.neck = get("mixamorig:Neck").head_local.z
        self.shoulder = abs(get("mixamorig:LeftArm").head_local.x)
        self.knee = get("mixamorig:LeftLeg").head_local.z
        self.ankle = get("mixamorig:LeftFoot").head_local.z
        self.hide = set()

    def surface(self, name, verts, faces, uv, mat, weight=None):
        mesh = bpy.data.meshes.new(name)
        mesh.from_pydata(verts, [], faces)
        mesh.update()
        obj = bpy.data.objects.new(name, mesh)
        bpy.context.collection.objects.link(obj)
        mesh.materials.append(mat)
        map_layer = mesh.uv_layers.new(name="Fabric pattern")
        groups = {}
        for face in mesh.polygons:
            face.use_smooth = True
            values = [uv[index] for index in face.vertices]
            crossed = max(u for u, _ in values) - min(u for u, _ in values) > .52
            for loop, (u, v) in zip(face.loop_indices, values):
                map_layer.data[loop].uv = (u + (1 if crossed and u < .5 else 0), v)
        for i, vertex in enumerate(verts):
            weights = weight(vertex) if weight else self.weights_at(vertex)
            for key, strength in weights:
                if key not in groups:
                    groups[key] = obj.vertex_groups.new(name=key)
                groups[key].add([i], strength, "REPLACE")
        obj.parent = self.rig
        obj.matrix_world = self.body.matrix_world.copy()
        obj.modifiers.new("Garment skin", 'ARMATURE').object = self.rig
        return obj

    def weights_at(self, vertex):
        totals = {}
        for _, index, dist in self.tree.find_n(vertex, 4):
            for key, value in self.body_weights[index]:
                totals[key] = totals.get(key, 0) + value / max(dist, .003)
        strongest = sorted(totals.items(), key=lambda p: p[1], reverse=True)[:4]
        total = sum(value for _, value in strongest)
        return [(key, value / total) for key, value in strongest]

    def section(self, z):
        points = self.coords[(abs(self.coords[:, 2] - z) < .048) & (abs(self.coords[:, 0]) < self.shoulder + .04)]
        if not len(points):
            raise ValueError("Could not fit garment cross section")
        left, front, _ = np.min(points, axis=0)
        right, back, _ = np.max(points, axis=0)
        return .5 * (back + front), max(right, -left), .5 * (back - front)

    def wrap(self, name, mat, hem, waist, flare, hide_legs, ease=.031):
        steps, rings = 56, 19
        center, width, depth = self.section(waist)
        vertices, texcoords, faces = [], [], []
        for level in range(rings):
            f = level / (rings - 1)
            for j in range(steps):
                t = j * tau / steps
                pleats = (.004 + .015 * (1 - f)) * (sin(11 * t + f * 1.7) + .38 * sin(22 * t + f * 3))
                pleats += .014 * sin(37 * t) * exp(-((t - .21) / .38) ** 2)
                x = sin(t) * (width + ease + (1 - f) * flare + pleats)
                y = center - cos(t) * (depth + ease + (1 - f) * flare * .61 + pleats)
                z = hem + f * (waist - hem) + (1 - f) * (.012 * sin(t * 4) + .01 * sin(9 * t))
                vertices.append((x, y, z))
                texcoords.append((j / steps, f))
                if level:
                    n = level * steps
                    faces.append((n - steps + j, n - steps + (j + 1) % steps, n + (j + 1) % steps, n + j))
        def cloth_weights(point):
            x, _, z = point
            travel = min(.88, max(0, (waist - z) / max(.14, waist - self.knee)))
            left = .5 + .46 * max(-1, min(1, x / (width * .68)))
            shin = .67 * min(1, max(0, (self.knee - z) / max(.1, self.knee - self.ankle)))
            return [("mixamorig:Hips", 1 - travel),
                    ("mixamorig:LeftUpLeg", travel * left * (1 - shin)),
                    ("mixamorig:RightUpLeg", travel * (1 - left) * (1 - shin)),
                    ("mixamorig:LeftLeg", travel * left * shin),
                    ("mixamorig:RightLeg", travel * (1 - left) * shin)]
        self.surface(name, vertices, faces, texcoords, mat, cloth_weights)
        if hide_legs:
            self.hide.update(i for i, (_, _, z) in zip(self.ids, self.coords) if hem + .06 < z < waist - .028)

    def ribbon(self, name, points, width, mat, ripple=.008):
        verts, uv, faces = [], [], []
        columns, resolution = 9, 8
        vectors = [Vector(p) for p in points]
        for segment, (a, b) in enumerate(zip(vectors, vectors[1:])):
            for row in range(resolution + (segment == len(points) - 2)):
                center = a.lerp(b, row / resolution)
                part = (segment + row / resolution) / (len(points) - 1)
                for i in range(columns):
                    across = i / (columns - 1)
                    x = (across - .5) * width * (1 - .32 * sin(part * pi))
                    verts.append((center.x + x, center.y + ripple * cos(across * tau * 3), center.z - .21 * x))
                    uv.append((across, part))
                    if len(verts) > columns and i:
                        n = len(verts) - 1
                        faces.append((n - columns - 1, n - columns, n, n - 1))
        self.surface(name, verts, faces, uv, mat)

    def front_at(self, shirt, x, z):
        near = [v.co.y for v in shirt.data.vertices if abs(v.co.x - x) < .044 and abs(v.co.z - z) < .033]
        if near:
            return min(near) - .008
        center, _, depth = self.section(z)
        return center - depth - .021

    def hairline(self, profile, texture):
        hair = bpy.data.objects["Hair"]
        rng = np.random.default_rng(sum(map(ord, profile["id"])))
        points = np.array([v.co[:] for v in hair.data.vertices])
        front = np.quantile(points[:, 1], .36)
        top = np.quantile(points[:, 2], .93)
        fringe = points[(points[:, 1] < front) & (points[:, 2] > top - .091)]
        if not len(fringe):
            return
        shader_mat = bpy.data.materials.new("NPC_Hairline")
        shader_mat.use_nodes = True
        shader = shader_mat.node_tree.nodes["Principled BSDF"]
        shader.inputs["Roughness"].default_value = .69
        shader.inputs["Specular IOR Level"].default_value = .22
        u, v = np.meshgrid(np.linspace(0, 1, 64), np.linspace(0, 1, 128))
        pixels = np.ones((*u.shape, 4), dtype=np.float32)
        fade = np.clip((1 - v) * 8, 0, 1) * np.exp(-((u - .5) * 4.9) ** 2)
        pixels[:, :, :3] *= .13 + profile["gray"] * .32
        pixels[:, :, 3] = fade
        alpha = texture(shader, "Base Color", write_image("Fine scalp strands", pixels, "sRGB"))
        shader.id_data.links.new(alpha.outputs["Alpha"], shader.inputs["Alpha"])
        vertices, uv, faces = [], [], []
        for root in fringe[rng.integers(0, len(fringe), 58)]:
            length, width = rng.uniform(.007, .016), rng.uniform(.0007, .0015)
            root = root + rng.normal(0, .002, 3)
            sweep = rng.uniform(.004, .017) * (-1 if profile["gender"] else 1)
            for row in range(5):
                f = row / 4
                point = root + (sweep * f, -(.001 + .005 * f), length * f - length * .6 * f * f)
                for side in (-1, 1):
                    vertices.append((point[0] + side * width * (1 - .67 * f), point[1], point[2]))
                    uv.append((.25 if side < 0 else .75, f))
                if row:
                    n = len(vertices)
                    faces.append((n - 4, n - 3, n - 1, n - 2))
        self.surface("Hairline strands", vertices, faces, uv, shader_mat, lambda _: [("mixamorig:Head", 1)])

    def remove_under_fabric(self):
        # Material construction used the unchanged anatomical mesh. Removing only the
        # hidden vertices afterward also preserves the original eyelid and mouth keys.
        if self.body.data.shape_keys:
            hide = self.body.vertex_groups.new(name="Under tailored cloth")
            hide.add(list(self.hide), 1, 'REPLACE')
            modifier = self.body.modifiers.new("Tailored cloth mask", 'MASK')
            modifier.vertex_group = hide.name
            modifier.invert_vertex_group = True


def finish_adult(body, profile, texture):
    finish_skin(body, profile, texture)
    tailor = Tailor(body)
    kind = profile["outfit"]
    dye = profile["fabric"]
    mat = make_fabric("NPC_Wardrobe", dye, texture, "stripe" if kind == "button-shirt" else "plain")
    shirt = bpy.data.objects["Fitted shirt"]
    original = shirt.data.materials[0]
    original_shader = original.node_tree.nodes.get("Principled BSDF")
    fold = original_shader.inputs["Normal"]
    if fold.is_linked:
        normal_map = fold.links[0].from_node
        if normal_map.type == "NORMAL_MAP" and normal_map.inputs["Color"].is_linked:
            source = normal_map.inputs["Color"].links[0].from_node
            if source.type == "TEX_IMAGE":
                shader = mat.node_tree.nodes["Principled BSDF"]
                bump = mat.node_tree.nodes.new("ShaderNodeNormalMap")
                bump.inputs["Strength"].default_value = .36
                texture(bump, "Color", source.image)
                mat.node_tree.links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    shirt.data.materials[0] = mat
    if kind == "kurti":
        print_mat = make_fabric("NPC_Kurti", dye, texture, "print", profile["border"])
        hem = tailor.knee + .075
        tailor.wrap("Kurti panels", print_mat, hem, tailor.hip + .075, .098, False, ease=.020)
        thighs = [tailor.rig.data.bones["mixamorig:" + side + "UpLeg"].head_local for side in ("Left", "Right")]
        for vertex in bpy.data.objects["Trousers"].data.vertices:
            blend = min(1, max(0, (vertex.co.z - hem + .05) / .12))
            center = thighs[int(vertex.co.x < 0)]
            vertex.co.x += (center.x - vertex.co.x) * .23 * blend
            vertex.co.y += (center.y - vertex.co.y) * .44 * blend
    if kind == "uniform":
        # Give the tucked shirt clearance over the waistband.
        for vert in shirt.data.vertices:
            if tailor.hip - .08 < vert.co.z < tailor.hip + .25:
                blend = max(0, 1 - abs(vert.co.z - (tailor.hip + .075)) / .175)
                vert.co.x *= 1 + .16 * blend
                vert.co.y *= 1 + .23 * blend
        patch = make_fabric("NPC_UniformPatch", (.10, .19, .29), texture)
        shoulder = tailor.shoulder
        z = tailor.rig.data.bones["mixamorig:LeftArm"].head_local.z + .035
        for side in (-1, 1):
            center, _, depth = tailor.section(z)
            tailor.ribbon("Shoulder tab", [(side * shoulder * .81, center - depth + .063, z),
                            (side * shoulder * .81, center + depth * .38, z + .004)], .033, patch, ripple=.001)
    if kind == "lungi":
        wrap = make_fabric("NPC_Lungi", profile["wrap"], texture, "check")
        tailor.wrap("Checked lungi", wrap, tailor.ankle + .17, tailor.hip + .085, .051, True)
    if kind == "saree":
        waist = tailor.hip + .113
        border = profile["border"]
        wrap = make_fabric("NPC_Saree", profile["wrap"], texture, "saree", border)
        tailor.wrap("Pleated saree", wrap, tailor.ankle + .027, waist, .062, True)
        pallu = make_fabric("NPC_Pallu", profile["wrap"], texture, "pallu", border)
        _, w, _ = tailor.section(waist)
        lower, chest, shoulder = waist - .020, waist + .18, tailor.neck - .052
        acc = -tailor.shoulder * .61
        rear, _, depth = tailor.section(waist + .12)
        points = [(w * .64, tailor.front_at(shirt, w * .64, lower) - .026, lower),
                  (.034, tailor.front_at(shirt, .028, chest) - .021, chest),
                  (acc, tailor.front_at(shirt, acc, shoulder) - .014, shoulder),
                  (acc - .013, .032, shoulder + .006),
                  (-.086, rear + depth + .034, waist + .12),
                  (-.065, rear + depth + .052, waist - .144)]
        tailor.ribbon("Shoulder to waist pallu", points, .176, pallu, ripple=.005)
    if kind != "uniform":
        tailor.hairline(profile, texture)
    tailor.remove_under_fabric()
