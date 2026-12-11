"""Convert Digital Reality Lab HSRD-100 scans to Blender-authored review GLBs.

blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/pedestrians/scans/export_scans.py \
  -- /path/to/downloaded/archives /path/to/raw-output [scan-id]
"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
import sys

import bpy
import bmesh
from math import pi
from mathutils import Vector, kdtree
import numpy as np

source, output, *selection = sys.argv[sys.argv.index("--") + 1:]
source, output = Path(source), Path(output)
output.mkdir(parents=True, exist_ok=True)
profiles = json.loads(Path(__file__).with_name("sources.json").read_text())


def open_scan(profile, lod, temp):
    archive = source / f'{profile["pose"]}-Scan-LOD{lod}.zip'
    with ZipFile(archive) as bundle:
        names = bundle.namelist()
        model = next(name for name in names if name.endswith(".obj"))
        diffuse = next(name for name in names if name.endswith("_diffuse.png"))
        for name in (model, diffuse):
            (temp / Path(name).name).write_bytes(bundle.read(name))
    bpy.ops.wm.obj_import(filepath=str(temp / Path(model).name), forward_axis='Y', up_axis='Z')
    obj = bpy.context.object
    obj.name = f"PhotogrammetryLOD{lod}"
    x, y = profile["origin"]
    obj.rotation_euler.z = pi
    obj.location = (x, y, 0)
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    for vertex in obj.data.vertices:
        vertex.co.z = max(0, vertex.co.z)
    clean_capture_floor(obj, profile.get("stage_margin", .032))
    mat = bpy.data.materials.new(f"PhotogrammetryLOD{lod}")
    mat.use_nodes = True
    mat.diffuse_color = (.75, .75, .75, 1)
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = .79
    shader.inputs["Metallic"].default_value = 0
    shader.inputs["Specular IOR Level"].default_value = .23
    color = mat.node_tree.nodes.new("ShaderNodeTexImage")
    color.image = bpy.data.images.load(str(temp / Path(diffuse).name), check_existing=True)
    mat.node_tree.links.new(color.outputs["Color"], shader.inputs["Base Color"])
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    for face in obj.data.polygons:
        face.use_smooth = True
    return obj


def clean_capture_floor(obj, stage_margin):
    mesh = bmesh.new()
    mesh.from_mesh(obj.data)
    # Loose stage fragments have no vertical extent or attachment to the subject.
    visited = set()
    debris = []
    for root in mesh.verts:
        if root in visited:
            continue
        part = [root]
        visited.add(root)
        for vertex in part:
            for edge in vertex.link_edges:
                other = edge.other_vert(vertex)
                if other not in visited:
                    visited.add(other)
                    part.append(other)
        if len(part) < 18 or max(v.co.z for v in part) < .042:
            debris.extend(part)
    bmesh.ops.delete(mesh, geom=debris, context='VERTS')
    # Remove connected flat scan overspill under the soles using nearby raised shoe geometry.
    tree = kdtree.KDTree(sum(v.co.z >= .025 and v.co.z < .19 for v in mesh.verts))
    count = 0
    for vertex in mesh.verts:
        if .025 <= vertex.co.z < .19:
            tree.insert((vertex.co.x, vertex.co.y, 0), count)
            count += 1
    tree.balance()
    flat = [vertex for vertex in mesh.verts if vertex.co.z < .012 and tree.find(vertex.co)[2] > stage_margin]
    bmesh.ops.delete(mesh, geom=flat, context='VERTS')
    mesh.to_mesh(obj.data)
    mesh.free()
    obj.data.validate(clean_customdata=False)


def coordinate_array(obj):
    coords = np.empty(len(obj.data.vertices) * 3, dtype=np.float32)
    obj.data.vertices.foreach_get("co", coords)
    return coords.reshape((-1, 3))


def section_y(vertices, x, z, width=.052):
    dx, _, dz = (vertices - (x, 0, z)).T
    between = vertices[(abs(dx) < width) & (abs(dz) < .045)]
    if len(between) < 5:
        raise ValueError(f"Landmark at {(x, z)} missed the captured mesh")
    low, high = np.quantile(between[:, 1], [.18, .82])
    return float((low + high) * .5)


def build_rig(obj, profile):
    verts = coordinate_array(obj)
    skeleton = bpy.data.armatures.new("CapturedHumanSkeleton")
    rig = bpy.data.objects.new("CapturedHumanRig", skeleton)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bones = skeleton.edit_bones

    def chain(names, points, parent=None):
        for name, a, b in zip(names, points, points[1:]):
            bone = bones.new(name)
            bone.head, bone.tail, bone.parent = a, b, parent
            bone.align_roll(Vector((0, -1, .13)))
            parent = bone

    hip, shoulder, neck = [profile[key] for key in ("hip", "shoulder", "neck")]
    height = float(verts[:, 2].max())
    torso = [(0, section_y(verts, 0, h), h)
             for h in (hip, hip+.085, hip+.175, shoulder-.064, neck-.045, neck+.034, height-.025)]
    chain(["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head"], torso)
    for side, s, marks in zip(("Left", "Right"), (1,-1), profile["landmarks"]):
        shoulder_x, elbow_x, wrist_x, palm_x, hip_x, knee_x, ankle_x, toe_x, knee_z, ankle_z = marks
        arm_z = shoulder-.031
        wrist_z = hip-.104
        arm_points = [(shoulder_x, section_y(verts, shoulder_x, arm_z), arm_z),
                      (elbow_x, section_y(verts, elbow_x, (arm_z+wrist_z)/2), (arm_z+wrist_z)/2),
                      (wrist_x, section_y(verts, wrist_x, wrist_z, .033), wrist_z),
                      (palm_x, section_y(verts, palm_x, wrist_z-.07, .034), wrist_z-.07)]
        shoulder_base = (.045 * s, torso[3][1], arm_z+.027)
        chain([side + name for name in ("Shoulder","Arm","ForeArm","Hand")], [shoulder_base, *arm_points], bones["Spine2"])
        ankles = verts[(s * verts[:, 0] > .019) & (abs(verts[:, 2] - ankle_z) < .048)]
        ankle_y = float(np.median(ankles[:, 1]))
        shoes = verts[(s * verts[:, 0] > .019) & (verts[:, 2] < ankle_z-.024)]
        toe_y, toe_z = np.quantile(shoes[:, 1], .2), np.quantile(shoes[:, 2], .25)
        leg_points = [(hip_x, section_y(verts, hip_x, hip-.02), hip-.02),
                      (knee_x, section_y(verts, knee_x, knee_z), knee_z),
                      (ankle_x, ankle_y, ankle_z),
                      (toe_x, toe_y, toe_z),
                      (toe_x, toe_y-.047, toe_z)]
        chain([side + name for name in ("UpLeg","Leg","Foot","ToeBase")], leg_points, bones["Hips"])
    bpy.ops.object.mode_set(mode="OBJECT")
    return rig


def bind_weights(obj, rig):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    rig.select_set(True)
    bpy.context.view_layer.objects.active = rig
    bpy.ops.object.parent_set(type='ARMATURE_AUTO')
    unbound = sum(not vertex.groups for vertex in obj.data.vertices)
    if unbound > 5:
        print(f'INCOMPLETE WEIGHTS {obj.name}: {unbound}/{len(obj.data.vertices)}', flush=True)
    src = coordinate_array(obj)
    tree = kdtree.KDTree(len(src) - unbound)
    for vert in obj.data.vertices:
        if vert.groups:
            tree.insert(vert.co, vert.index)
    tree.balance()
    if not len(obj.vertex_groups) or unbound >= len(src) * .05:
        raise RuntimeError("Bone heat did not bind the captured mesh")
    for vert in obj.data.vertices:
        if not vert.groups:
            _, nearest, _ = tree.find(vert.co)
            for weight in obj.data.vertices[nearest].groups:
                obj.vertex_groups[weight.group].add([vert.index], weight.weight, 'REPLACE')


def transfer_weights(src, dest, rig):
    tree = kdtree.KDTree(len(src.data.vertices))
    for vertex in src.data.vertices:
        tree.insert(vertex.co, vertex.index)
    tree.balance()
    groups = [dest.vertex_groups.new(name=group.name) for group in src.vertex_groups]
    for vertex in dest.data.vertices:
        samples = {}
        for _, index, distance in tree.find_n(vertex.co, 3):
            for weight in src.data.vertices[index].groups:
                samples[weight.group] = samples.get(weight.group, 0.) + weight.weight / max(distance, .0005)
        best = sorted(samples.items(), key=lambda item: item[1], reverse=True)[:4]
        total = sum(weight for _, weight in best)
        for index, weight in best:
            groups[index].add([vertex.index], weight/total, 'REPLACE')
    dest.parent = rig
    modifier = dest.modifiers.new("Skin", 'ARMATURE')
    modifier.object = rig


for profile in profiles:
    if selection and profile["id"] not in selection:
        continue
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete(use_global=False)
    bpy.data.orphans_purge(do_recursive=True)
    with TemporaryDirectory() as cache:
        near, far = [open_scan(profile, lod, Path(cache)) for lod in (1, 2)]
        # Always export the original scan pose for reference comparison. Share the same
        # Blender skeleton between both mesh resolutions once deformation is validated.
        for obj in (near, far):
            obj.data.materials[0].node_tree.nodes.get("Image Texture").image.pack()
        try:
            rig = build_rig(far, profile)
            bind_weights(far, rig)
            transfer_weights(far, near, rig)
            print("RIG OK", profile["id"], flush=True)
        except (ValueError, RuntimeError) as error:
            print("RIG REJECTED", profile["id"], error, flush=True)
            for obj in (near, far):
                obj.parent = None
                for modifier in list(obj.modifiers):
                    obj.modifiers.remove(modifier)
            if rig := bpy.data.objects.get("CapturedHumanRig"):
                bpy.data.objects.remove(rig, do_unlink=True)
        bpy.ops.export_scene.gltf(filepath=str(output / f'{profile["id"]}.glb'), export_format="GLB",
                                  export_animations=False, export_all_influences=False)
