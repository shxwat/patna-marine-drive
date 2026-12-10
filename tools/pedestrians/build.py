"""Build the isolated pedestrian GLB cast with Blender and MPFB.

blender -b -t 3 --factory-startup --python-exit-code 1 -P tools/pedestrians/build.py \
  -- /path/to/mpfb2/src /path/to/extracted/system-assets /tmp/patna-npc-raw [id ...]
"""
import gzip
import json
from math import cos, pi, sin
from pathlib import Path
import sys

import addon_utils
import bpy
import numpy as np

source, assets, output, *only = sys.argv[sys.argv.index("--") + 1:]
adults = "--adults" in only
if adults:
    only.remove("--adults")
    sys.path.insert(0, str(Path(__file__).with_name("adults")))
    from tailoring import finish_adult, import_adult_accessories
sys.path.insert(0, source)
assets, output = Path(assets), Path(output)
output.mkdir(parents=True, exist_ok=True)
# MPFB's source package is loaded directly for reproducible batch authoring.
# Blender otherwise expects an installed extension repo for its data path.
extension_path_user = bpy.utils.extension_path_user
bpy.utils.extension_path_user = lambda package, *args, **kwargs: (
    str(output.parent / "mpfb-batch") if package == "mpfb"
    else extension_path_user(package, *args, **kwargs))
if addon_utils.enable("mpfb", default_set=True, persistent=True) is None:
    raise RuntimeError("MPFB registration failed")
bpy.utils.extension_path_user = extension_path_user

from mpfb.services.exportservice import ExportService
from mpfb.services.humanservice import HumanService
from mpfb.services.locationservice import LocationService
from mpfb.services.targetservice import TargetService

TARGETS = Path(LocationService.get_mpfb_data("targets"))
manifest = Path(__file__).parent / ("adults/people.json" if adults else "people.json")
profiles = json.loads(manifest.read_text())


def adjust_material(obj, name, roughness, normal_strength=0.55):
    mat = obj.data.materials[0]
    mat.name = name
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    shader = next(node for node in nodes if node.type == "BSDF_PRINCIPLED")
    for key, value in (("Roughness", roughness), ("Metallic", 0.0),
                       ("Emission Strength", 0.0), ("Specular IOR Level", 0.32)):
        for link in list(shader.inputs[key].links):
            links.remove(link)
        shader.inputs[key].default_value = value
    for node in nodes:
        if node.type == "NORMAL_MAP":
            node.inputs["Strength"].default_value = normal_strength
    return shader


def texture(shader, socket, image):
    tree = shader.id_data
    node = tree.nodes.new("ShaderNodeTexImage")
    node.image = image
    tree.links.new(node.outputs["Color"], shader.inputs[socket])
    return node


def detail_maps(shader, age):
    # Tile-free detail for the MakeHuman skin UVs. The base colour stays the source skin.
    # Seed and strength are fixed so all skins share the same frequency spectrum.
    rng = np.random.default_rng(417)
    size = 512
    pore = rng.normal(0, 1, (size, size)).astype(np.float32)
    normal = bpy.data.images.get("npc-skin-normal")
    rough = bpy.data.images.get("npc-skin-rough-old" if age > .78 else "npc-skin-rough")
    if normal is None:
        normal = bpy.data.images.new("npc-skin-normal", size, size, alpha=False)
        normal.colorspace_settings.name = "Non-Color"
        pixels = np.ones((size, size, 4), dtype=np.float32)
        pixels[:, :, 0] = np.clip(.5 + (np.roll(pore, 1, 1) - pore) * .055, 0, 1)
        pixels[:, :, 1] = np.clip(.5 + (np.roll(pore, 1, 0) - pore) * .055, 0, 1)
        normal.pixels.foreach_set(pixels.ravel())
    if rough is None:
        rough = bpy.data.images.new("npc-skin-rough-old" if age > .78 else "npc-skin-rough", size, size, alpha=False)
        rough.colorspace_settings.name = "Non-Color"
        pixels = np.ones((size, size, 4), dtype=np.float32)
        pixels[:, :, :3] = np.clip((.67 if age > .78 else .57) + pore * .046, .38, .82)[:, :, None]
        rough.pixels.foreach_set(pixels.ravel())
    normal_node = shader.id_data.nodes.new("ShaderNodeNormalMap")
    normal_node.inputs["Strength"].default_value = .22
    texture(normal_node, "Color", normal)
    shader.id_data.links.new(normal_node.outputs["Normal"], shader.inputs["Normal"])
    node = shader.id_data.nodes.new("ShaderNodeTexImage")
    node.image = rough
    separate = shader.id_data.nodes.new("ShaderNodeSeparateColor")
    shader.id_data.links.new(node.outputs["Color"], separate.inputs[0])
    shader.id_data.links.new(separate.outputs["Green"], shader.inputs["Roughness"])


def add_asset(body, folder, asset, kind):
    path = assets / folder / asset / (asset + ".mhclo")
    obj = HumanService.add_mhclo_asset(str(path), body, asset_type=kind, subdiv_levels=0,
                                      material_type="GAMEENGINE", import_subrig=False)
    obj.name = kind
    return obj


def add_face_target(body, name, units):
    if body.data.shape_keys is None:
        body.shape_key_add(name="Basis", from_mix=False)
    key = body.shape_key_add(name=name, from_mix=False)
    coords = np.zeros(len(body.data.vertices) * 3, dtype=np.float32)
    body.data.shape_keys.reference_key.data.foreach_get("co", coords)
    coords = coords.reshape((-1, 3))
    for unit in units:
        with gzip.open(TARGETS / "expression/units/asian" / (unit + ".target.gz"), "rt") as source_file:
            for line in source_file:
                terms = line.split()
                if not terms or terms[0].startswith("#"):
                    continue
                index, x, y, z = terms
                coords[int(index)] += np.array([float(x), -float(z), float(y)]) * .1
    key.data.foreach_set("co", coords.ravel())


def police_cap(body, traffic=False):
    rig = body.parent
    head = rig.data.bones["mixamorig:Head"]
    top = max(vertex.co.z for vertex in body.data.vertices)
    x = head.head_local.x
    y = head.head_local.y - (.012 if traffic else .025)
    if traffic:
        hair = bpy.data.objects["Hair"]
        # Tuck the crown of the fitted hair under the service cap.
        for vert in hair.data.vertices:
            vert.co.z = min(top - .012, vert.co.z)
    segments = 48 if traffic else 32
    verts, faces, materials = [], [], []
    rings = ((.081, .087, top - .050), (.085, .090, top - .028),
             (.098, .104, top - .010), (.092, .099, top + .014)) if traffic else (
             (.085, .094, top - .044), (.091, .104, top - .018),
             (.107, .115, top + .004), (.104, .110, top + .024))
    for rx, ry, z in rings:
        verts.extend((x + cos(i * 2*pi/segments) * rx, y + sin(i * 2*pi/segments) * ry, z)
                     for i in range(segments))
    for ring in range(3):
        for i in range(segments):
            j = (i + 1) % segments
            faces.append((ring*segments+i, ring*segments+j, (ring+1)*segments+j, (ring+1)*segments+i))
            materials.append(1 if ring == 0 else 0)
    faces.append(tuple(range(3*segments, 4*segments)))
    materials.append(0)
    visor = len(verts)
    for i in range(15):
        t = -1.0 + i / 7
        curve = (1 - t*t) ** .5
        verts.extend(((x + .085*t, y - .086*curve, top - (.043 if traffic else .032)),
                      (x + .102*t, y - (.145 if traffic else .164)*curve, top - (.052 if traffic else .044))))
    for i in range(14):
        j = visor + 2*i
        faces.append((j, j+1, j+3, j+2))
        materials.append(1)
    badge = len(verts)
    zbadge = top - (.014 if traffic else -.002)
    wbadge, hbadge = (.008, .010) if traffic else (.013, .017)
    verts.extend((x + wbadge*cos(i * pi/4), y - (.105 if traffic else .115),
                  zbadge + hbadge*sin(i * pi/4)) for i in range(8))
    faces.append(tuple(range(badge, badge + 8)))
    materials.append(2)
    mesh = bpy.data.meshes.new("PeakedCap")
    mesh.from_pydata(verts, [], faces)
    obj = bpy.data.objects.new("PeakedCap", mesh)
    bpy.context.collection.objects.link(obj)
    for name, colour, roughness in (
        ("NPC_CapFabric", ((.035, .061, .111, 1) if traffic else (.4, .31, .18, 1)), .82),
        ("NPC_CapPeak", (.034, .025, .019, 1), .6),
        ("NPC_CapBadge", (.47, .39, .25, 1), .42),
    ):
        mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"].default_value = colour
        mat.node_tree.nodes.get("Principled BSDF").inputs["Roughness"].default_value = roughness
        mesh.materials.append(mat)
    for face, material in zip(mesh.polygons, materials):
        face.material_index = material
        face.use_smooth = material == 0
    obj.parent = rig
    obj.matrix_world = body.matrix_world.copy()
    group = obj.vertex_groups.new(name=head.name)
    group.add(list(range(len(verts))), 1, 'REPLACE')
    obj.modifiers.new("Cap skin", 'ARMATURE').object = rig


def build(profile):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    macro = TargetService.get_default_macro_info_dict()
    macro.update({key: profile[key] for key in ("gender", "age", "height", "weight")})
    macro["race"] = {"asian": .67, "african": .19, "caucasian": .14}
    macro["muscle"] = profile.get("muscle", .55 if profile["role"] == "police" else .43)
    body = HumanService.create_human(macro_detail_dict=macro)
    for amount, part, target in zip(profile["face"], ("nose", "chin"), ("nose-scale-horiz", "chin-jaw-drop")):
        filename = target + ("-incr.target.gz" if amount >= 0 else "-decr.target.gz")
        TargetService.load_target(body, str(TARGETS / part / filename), weight=abs(amount))
    for path, weight in profile.get("details", {}).items():
        TargetService.load_target(body, str(TARGETS / (path + ".target.gz")), weight=weight)
    TargetService.bake_targets(body)
    HumanService.add_builtin_rig(body, "mixamo")
    if adults:
        import_adult_accessories(body, profile, assets, HumanService, adjust_material)
    else:
        skin = profile["skin"]
        HumanService.set_character_skin(str(assets / "skins" / skin / (skin + ".mhmat")), body, skin_type="GAMEENGINE")
        detail_maps(adjust_material(body, "NPC_Skin", .6), profile["age"])
        for folder, asset, kind, rough in (
            ("eyes", "low-poly", "Eyes", .23),
            ("eyebrows", "eyebrow003" if profile["gender"] else "eyebrow007", "Eyebrows", .79),
            ("hair", profile["hair"], "Hair", .72),
            ("clothes", profile["clothes"], "Wardrobe", .83),
            ("clothes", profile["shoes"], "Shoes", .76),
        ):
            obj = add_asset(body, folder, asset, "Clothes" if kind in ("Wardrobe", "Shoes") else kind)
            obj.name = kind
            adjust_material(obj, "NPC_" + kind, rough)
    add_face_target(body, "Blink", ["eye-left-closure", "eye-right-closure"])
    add_face_target(body, "Speak", ["mouth-parling"])
    body.name = "Skin"
    if adults:
        finish_adult(body, profile, texture)
    ExportService.bake_modifiers_remove_helpers(body, bake_masks=True, remove_helpers=True)
    if profile["role"] == "police":
        police_cap(body, traffic=adults)
    bpy.ops.export_scene.gltf(filepath=str(output / (profile["id"] + ".glb")), export_format="GLB",
                              export_animations=False, export_morph_normal=adults, export_all_influences=False)
    print("BUILT", profile["id"], flush=True)


for profile in profiles:
    if not only or profile["id"] in only:
        build(profile)
