"""Build the native Patna map from the district and city exports."""

import hashlib
import json
import struct
import runpy
from collections import defaultdict
from pathlib import Path
from math import atan2, degrees, hypot

import unreal


ROOT = "/Game/PatnaJunction"
LEVEL = ROOT + "/PatnaJunction"
GENERATED_TAG = "PatnaJunctionGenerated"
IMPORT_DIR = Path(unreal.Paths.project_dir()).resolve() / "Import"
CACHE_FILE = IMPORT_DIR.parent / "Saved" / "PatnaImportAssets.json"
SURFACES = runpy.run_path(str(Path(__file__).with_name("road-material.py")))["SURFACES"]


def unreal_position(x, y, z):
    """The glTF importer changes Y-up metre coordinates to Unreal centimetres."""
    return unreal.Vector(x * 100, z * 100, y * 100)


def look_at(start, end):
    delta = end - start
    return unreal.Rotator(
        pitch=degrees(atan2(delta.z, hypot(delta.x, delta.y))),
        yaw=degrees(atan2(delta.y, delta.x)),
        roll=0,
    )


def import_geometry(files):
    asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
    cache = json.loads(CACHE_FILE.read_text()) if CACHE_FILE.exists() else {}
    output = {}
    for file in files:
        source = IMPORT_DIR / file
        with source.open("rb") as handle:
            digest = hashlib.file_digest(handle, "sha256").hexdigest()
        previous = cache.get(file, {})
        meshes = []
        if previous.get("digest") == digest:
            paths = previous.get("meshes", [])
            if all(unreal.EditorAssetLibrary.does_asset_exist(path) for path in paths):
                meshes = [unreal.EditorAssetLibrary.load_asset(path) for path in paths]
        if not meshes:
            task = unreal.AssetImportTask()
            task.set_editor_properties({
                "filename": str(source),
                "destination_path": ROOT + "/Geometry/" + source.stem,
                "automated": True,
                "replace_existing": True,
                "save": True,
            })
            asset_tools.import_asset_tasks([task])
            meshes = [obj for obj in task.get_objects() if isinstance(obj, unreal.StaticMesh)]
        if not meshes or not all(isinstance(mesh, unreal.StaticMesh) for mesh in meshes):
            raise RuntimeError(f"{file} produced no static meshes")
        indexed = {mesh.get_path_name(): mesh for mesh in meshes}
        cache[file] = {"digest": digest, "meshes": list(indexed)}
        temporary = CACHE_FILE.with_suffix(".tmp")
        temporary.write_text(json.dumps(cache), encoding="utf-8")
        temporary.replace(CACHE_FILE)
        output.update(indexed)
        unreal.log(f"[Patna] {file} ready: {len(meshes)} static mesh assets")
    return output


def spawn(actors, actor_class, label, position=None, rotation=None):
    actor = actors.spawn_actor_from_class(
        actor_class, position or unreal.Vector(), rotation or unreal.Rotator()
    )
    if not actor:
        raise RuntimeError(f"Could not spawn {label}")
    actor.set_actor_label(label)
    actor.set_editor_property("tags", [GENERATED_TAG])
    return actor


def add_lighting(actors):
    sun = spawn(actors, unreal.DirectionalLight, "Patna afternoon sun",
                rotation=unreal.Rotator(pitch=-43, yaw=-151, roll=0))
    sun.light_component.set_editor_properties({
        "mobility": unreal.ComponentMobility.MOVABLE,
        "intensity": 51000.0,
        "use_temperature": True,
        "temperature": 5750.0,
        "atmosphere_sun_light": True,
        "light_source_angle": 0.65,
    })
    spawn(actors, unreal.SkyAtmosphere, "Patna sky atmosphere",
          unreal.Vector(0, 0, -10))
    sky = spawn(actors, unreal.SkyLight, "Skylight and reflections")
    sky.light_component.set_editor_properties({
        "mobility": unreal.ComponentMobility.MOVABLE,
        "real_time_capture": True,
        "intensity": 0.85,
    })
    haze = spawn(actors, unreal.ExponentialHeightFog, "Ganges plain haze")
    haze.component.set_editor_properties({
        "fog_density": 0.012,
        "fog_height_falloff": 0.28,
        "start_distance": 850.0,
    })
    volume = spawn(actors, unreal.PostProcessVolume, "Patna exposure")
    volume.set_editor_property("unbound", True)
    settings = volume.get_editor_property("settings")
    settings.set_editor_properties({
        "override_auto_exposure_min_brightness": True,
        "override_auto_exposure_max_brightness": True,
        "auto_exposure_min_brightness": 9.0,
        "auto_exposure_max_brightness": 15.0,
        "override_auto_exposure_bias": True,
        "auto_exposure_bias": -0.35,
    })
    volume.set_editor_property("settings", settings)


def vertex_color_parent(source, surface="", paint=False):
    editing = unreal.MaterialEditingLibrary
    path = ROOT + "/Materials/" + source.get_name() + material_suffix(surface, paint)
    cached = unreal.EditorAssetLibrary.load_asset(path) if unreal.EditorAssetLibrary.does_asset_exist(path) else None
    if cached:
        return cached
    material = unreal.EditorAssetLibrary.duplicate_asset(source.get_path_name(), path)
    base_color = unreal.MaterialProperty.MP_BASE_COLOR
    attributes = unreal.MaterialProperty.MP_MATERIAL_ATTRIBUTES
    color = editing.get_material_property_input_node(material, base_color)
    attributes_node = editing.get_material_property_input_node(material, attributes)
    if not color and not attributes_node:
        unreal.log_warning(f"[Patna] No patchable base color on {source.get_name()}")
        return None
    color_output = editing.get_material_property_input_node_output_name(material, base_color)
    combine = editing.create_material_expression(material, unreal.MaterialExpressionMultiply, 120, -100)
    vertex = editing.create_material_expression(material, unreal.MaterialExpressionVertexColor, -180, 20)
    connect = editing.connect_material_expressions
    if surface:
        from_color = combine
        uv = editing.create_material_expression(material, unreal.MaterialExpressionTextureCoordinate, -390, 130)
        uv.set_editor_property("coordinate_index", 1)
        projected = editing.create_material_expression(material, unreal.MaterialExpressionTextureCoordinate, -390, 245)
        height = editing.create_material_expression(material, unreal.MaterialExpressionComponentMask, -200, 245)
        height.set_editor_properties({"r": False, "g": True, "b": False, "a": False})
        connect(projected, "", height, "")
        combine = editing.create_material_expression(material, unreal.MaterialExpressionCustom, 120, -100)
        inputs = []
        for name in ("Surface", "Data", "Layout", "Height"):
            port = unreal.CustomInput()
            port.set_editor_property("input_name", name)
            inputs.append(port)
        combine.set_editor_properties({
            "output_type": unreal.CustomMaterialOutputType.CMOT_FLOAT3,
            "code": SURFACES[surface],
            "inputs": inputs,
        })
        if not (connect(vertex, "", combine, "Data") and connect(uv, "", combine, "Layout")
                and connect(height, "", combine, "Height")):
            raise RuntimeError(f"Could not wire {surface} surface parameters")
        editing.delete_material_expression(material, from_color)
    elif paint:
        rgb = []
        for channel in range(3):
            data = editing.create_material_expression(material, unreal.MaterialExpressionPerInstanceCustomData,
                                                      -560, 90 + channel * 100)
            data.set_editor_properties({"data_index": channel, "const_default_value": 1.0})
            rgb.append(data)
        rg = editing.create_material_expression(material, unreal.MaterialExpressionAppendVector, -400, 120)
        tint = editing.create_material_expression(material, unreal.MaterialExpressionAppendVector, -250, 150)
        interpolator = editing.create_material_expression(material, unreal.MaterialExpressionVertexInterpolator, -100, 150)
        paint_mix = editing.create_material_expression(material, unreal.MaterialExpressionMultiply, 250, -100)
        if not (connect(rgb[0], "", rg, "A") and connect(rgb[1], "", rg, "B")
                and connect(rg, "", tint, "A") and connect(rgb[2], "", tint, "B")
                and connect(tint, "", interpolator, "")
                and connect(interpolator, "", paint_mix, "B") and connect(combine, "", paint_mix, "A")):
            raise RuntimeError("Could not wire per-vehicle paint")
    output_node = paint_mix if paint else combine

    def connect_color(node, output):
        return connect(node, output, combine, "Surface" if surface else "A") and (
            bool(surface) or connect(vertex, "", combine, "B")
        )

    if attributes_node:
        attribute_output = editing.get_material_property_input_node_output_name(material, attributes)
        split = editing.create_material_expression(material, unreal.MaterialExpressionBreakMaterialAttributes, -180, -180)
        patch = editing.create_material_expression(material, unreal.MaterialExpressionSetMaterialAttributes, 350, -120)
        patch.set_editor_property("attribute_set_types", [unreal.Guid(0x69B8D336, 0x16ED4D49, 0x9AA49729, 0x2F050F7A)])
        connected = (
            connect(attributes_node, attribute_output, split, "")
            and connect_color(split, "Base Color")
            and connect(attributes_node, attribute_output, patch, "")
            and connect(output_node, "", patch, "BaseColor")
            and editing.connect_material_property(patch, "", attributes)
        )
    else:
        connected = (
            connect_color(color, color_output)
            and editing.connect_material_property(output_node, "", base_color)
        )
    if not connected:
        raise RuntimeError(f"Could not wire vertex color into {source.get_name()}")
    editing.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    return material


def import_leaf_atlas():
    # Use the original PNG bytes from the GLB so the leaf mask survives Interchange's
    # shared glTF material and texture defaults.
    path = ROOT + "/Materials/T_PatnaLeafAtlas"
    with (IMPORT_DIR / "Foliage.glb").open("rb") as glb:
        magic, version, _, json_size, _ = struct.unpack("<4s4I", glb.read(20))
        if magic != b"glTF" or version != 2:
            raise RuntimeError("Invalid foliage GLB")
        document = json.loads(glb.read(json_size))
        leaf, = [m for m in document["materials"] if m["name"].startswith("Patna_leaf_sprays")]
        texture = document["textures"][leaf["pbrMetallicRoughness"]["baseColorTexture"]["index"]]
        image = document["images"][texture["source"]]
        view = document["bufferViews"][image["bufferView"]]
        if image["mimeType"] != "image/png" or view["buffer"] != 0:
            raise RuntimeError("The leaf atlas must be an embedded PNG")
        glb.seek(28 + json_size + view.get("byteOffset", 0))
        png = glb.read(view["byteLength"])
    source = IMPORT_DIR / "T_PatnaLeafAtlas.png"
    if source.exists() and source.read_bytes() == png and unreal.EditorAssetLibrary.does_asset_exist(path):
        return unreal.EditorAssetLibrary.load_asset(path)
    source.write_bytes(png)
    task = unreal.AssetImportTask()
    task.set_editor_properties({
        "filename": str(source), "destination_path": ROOT + "/Materials",
        "automated": True, "replace_existing": True, "save": True,
    })
    unreal.AssetToolsHelpers.get_asset_tools().import_asset_tasks([task])
    atlas, = [asset for asset in task.get_objects() if isinstance(asset, unreal.Texture2D)]
    return atlas


def leaf_cutout():
    editing = unreal.MaterialEditingLibrary
    directory = ROOT + "/Materials"
    path = directory + "/M_PatnaLeafCutout"
    texture = import_leaf_atlas()
    if unreal.EditorAssetLibrary.does_asset_exist(path):
        return unreal.EditorAssetLibrary.load_asset(path)
    material = unreal.AssetToolsHelpers.get_asset_tools().create_asset(
        "M_PatnaLeafCutout", directory, unreal.Material, unreal.MaterialFactoryNew()
    )
    material.set_editor_properties({
        "blend_mode": unreal.BlendMode.BLEND_MASKED,
        "two_sided": True,
        "opacity_mask_clip_value": 0.45,
        "shading_model": unreal.MaterialShadingModel.MSM_TWO_SIDED_FOLIAGE,
    })
    node = editing.create_material_expression
    atlas = node(material, unreal.MaterialExpressionTextureSample, -380, -80)
    atlas.set_editor_property("texture", texture)
    tint = node(material, unreal.MaterialExpressionVertexColor, -380, 150)
    color = node(material, unreal.MaterialExpressionMultiply, -95, -55)
    roughness = node(material, unreal.MaterialExpressionConstant, -100, 390)
    roughness.set_editor_property("r", 0.9)
    connect = editing.connect_material_expressions
    prop = editing.connect_material_property
    if not all((
        connect(atlas, "RGB", color, "A"),
        connect(tint, "", color, "B"),
        prop(color, "", unreal.MaterialProperty.MP_BASE_COLOR),
        prop(color, "", unreal.MaterialProperty.MP_SUBSURFACE_COLOR),
        prop(atlas, "A", unreal.MaterialProperty.MP_OPACITY_MASK),
        prop(roughness, "", unreal.MaterialProperty.MP_ROUGHNESS),
    )):
        raise RuntimeError("Could not wire the leaf color and alpha mask")
    for usage in (unreal.MaterialUsage.MATUSAGE_NANITE, unreal.MaterialUsage.MATUSAGE_INSTANCED_STATIC_MESHES):
        editing.set_base_material_usage(material, usage, True)
    editing.recompile_material(material)
    unreal.EditorAssetLibrary.save_loaded_asset(material)
    return material


def material_suffix(surface, paint):
    if surface:
        return "_PatnaNativeConcrete2" if surface == "NativeConcrete" else f"_Patna{surface}"
    return "_PatnaVehiclePaint" if paint else "_PatnaVertexColor"


def road_surface(material):
    name = material.get_name().lower()
    if name.startswith("marked_"):
        return "NativeDeck"
    return next((surface for surface in SURFACES if surface.lower() in name), "")


def configure_materials(meshes):
    editing = unreal.MaterialEditingLibrary
    nanite = unreal.MaterialUsage.MATUSAGE_NANITE
    instancing = unreal.MaterialUsage.MATUSAGE_INSTANCED_STATIC_MESHES
    used = {}
    canonical = {}
    parents = {}
    mesh_editor = unreal.get_editor_subsystem(unreal.StaticMeshEditorSubsystem)
    for path, mesh in sorted(meshes.items()):
        uses_instances = "/Vehicles/" in path or "/Foliage/" in path
        mesh_changed = False
        uses_road_uv = False
        for index, slot in enumerate(mesh.get_editor_property("static_materials")):
            material = slot.get_editor_property("material_interface")
            if "/Foliage/" in path and material and material.get_name().startswith("Patna_leaf_sprays"):
                mesh.set_material(index, leaf_cutout())
                mesh_changed = True
                continue
            if isinstance(material, unreal.MaterialInstanceConstant):
                uses_road_uv |= bool(road_surface(material))
                original = material
                material = canonical.setdefault(material.get_name(), material)
                if original != material:
                    mesh.set_material(index, material)
                    mesh_changed = True
                name = material.get_path_name()
                used[name] = (material, uses_instances or used.get(name, (None, False))[1])
        if uses_road_uv and mesh_editor:
            settings = mesh_editor.get_lod_build_settings(mesh, 0)
            if not settings.use_full_precision_u_vs or settings.generate_lightmap_u_vs:
                settings.use_full_precision_u_vs = True
                settings.generate_lightmap_u_vs = False
                mesh_editor.set_lod_build_settings(mesh, 0, settings)
                mesh_changed = True
        if mesh_changed:
            unreal.EditorAssetLibrary.save_loaded_asset(mesh)
    for material, instanced in used.values():
        changed = False
        base = material.get_base_material()
        surface = road_surface(material)
        paint = material.get_name().lower().startswith("trafficpaint_")
        if base and not base.get_name().endswith(material_suffix(surface, paint)):
            if surface == "NativeConcrete" and base.get_name().endswith("_PatnaNativeConcrete"):
                base = unreal.load_asset("/InterchangeAssets/gltf/M_Default.M_Default")
                if not base:
                    raise RuntimeError("Missing the stock glTF concrete template")
            key = (base.get_path_name(), surface, paint)
            if key not in parents:
                parents[key] = vertex_color_parent(base, surface, paint)
            if parents[key]:
                editing.set_material_instance_parent(material, parents[key])
                changed = True
        for usage in (nanite, instancing) if instanced else (nanite,):
            if not editing.has_material_usage(material, usage):
                editing.set_material_usage_override(material, usage, True, True)
                changed = True
        if changed:
            editing.update_material_instance(material)
            unreal.EditorAssetLibrary.save_loaded_asset(material)
    unreal.log(f"[Patna] Prepared {len(used)} scene materials and {len(parents)} parent variants")


def add_instances(actors, meshes, instances, group, label):
    if not instances:
        return
    templates = {mesh.get_name(): mesh for path, mesh in meshes.items() if f"/{group}/" in path}
    groups = defaultdict(list)
    for item in instances:
        yaw = -degrees(item["yaw"])
        scale = item.get("scale", 1.0)
        transform = unreal.Transform(
            location=unreal_position(item["x"], item["y"], item["z"]),
            rotation=unreal.Rotator(pitch=0, yaw=yaw, roll=0),
            scale=unreal.Vector(scale, scale, scale),
        )
        groups[item["mesh"]].append((transform, item.get("color")))
    district = spawn(actors, unreal.Actor, label)
    subsystem = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem)
    library = unreal.SubobjectDataBlueprintFunctionLibrary
    root = subsystem.k2_gather_subobject_data_for_instance(district)[0]
    cull_distances = (17500, 23500) if group == "Vehicles" else (32500, 43000)
    for name, entries in sorted(groups.items()):
        handle, failure = subsystem.add_new_subobject(unreal.AddNewSubobjectParams(
            parent_handle=root, new_class=unreal.HierarchicalInstancedStaticMeshComponent,
        ))
        if str(failure):
            raise RuntimeError(f"Could not instance {name}: {failure}")
        component = library.get_associated_object(library.get_data(handle))
        district.get_editor_property("root_component").set_mobility(unreal.ComponentMobility.STATIC)
        component.set_mobility(unreal.ComponentMobility.STATIC)
        component.set_static_mesh(templates[name])
        component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
        component.set_cull_distances(*cull_distances)
        component.add_instances([transform for transform, _ in entries], False, True, False)
        if any(color is not None for _, color in entries):
            component.set_num_custom_data_floats(3)
            for index, (_, color) in enumerate(entries):
                for channel, value in enumerate(color or (1.0, 1.0, 1.0)):
                    final = index == len(entries) - 1 and channel == 2
                    if not component.set_custom_data_value(index, channel, value, final):
                        raise RuntimeError(f"Could not set paint for {name} at {index}")
        if component.get_instance_count() != len(entries):
            raise RuntimeError(f"Unexpected instance count for {name}")
    unreal.log(f"[Patna] Instanced {len(instances)} {label.lower()} using {len(groups)} mesh variants")


def create_city_fly_mode():
    assets = unreal.EditorAssetLibrary
    blueprints = unreal.BlueprintEditorLibrary
    pawn_path, mode_path = ROOT + "/BP_PatnaSurveyPawn", ROOT + "/BP_PatnaFlyMode"
    pawn = assets.load_asset(pawn_path) if assets.does_asset_exist(pawn_path) else (
        blueprints.create_blueprint_asset_with_parent(pawn_path, unreal.DefaultPawn)
    )
    mode = assets.load_asset(mode_path) if assets.does_asset_exist(mode_path) else (
        blueprints.create_blueprint_asset_with_parent(mode_path, unreal.GameModeBase)
    )
    pawn_class = unreal.load_class(None, pawn_path + ".BP_PatnaSurveyPawn_C")
    pawn_defaults = unreal.get_default_object(pawn_class)
    pawn_defaults.set_actor_enable_collision(False)
    pawn_defaults.get_editor_property("collision_component").set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
    pawn_defaults.get_movement_component().set_editor_properties({
        "max_speed": 4200.0,
        "acceleration": 2400.0,
        "deceleration": 3200.0,
    })
    unreal.get_default_object(unreal.load_class(None, mode_path + ".BP_PatnaFlyMode_C")).set_editor_property("default_pawn_class", pawn_class)
    for blueprint in (pawn, mode):
        assets.save_loaded_asset(blueprint, False)


def configure_level(meshes, metadata):
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
    exists = unreal.EditorAssetLibrary.does_asset_exist(LEVEL)
    if not (levels.load_level(LEVEL) if exists else levels.new_level(LEVEL)):
        raise RuntimeError(f"Could not open {LEVEL}")
    for actor in actors.get_all_level_actors():
        if GENERATED_TAG in [str(tag) for tag in actor.get_editor_property("tags")]:
            actors.destroy_actor(actor)

    for path, mesh in sorted(meshes.items()):
        if '/Vehicles/' in path or '/Foliage/' in path:
            continue
        actor = spawn(actors, unreal.StaticMeshActor, mesh.get_name())
        actor.set_actor_enable_collision(False)
        component = actor.static_mesh_component
        component.set_mobility(unreal.ComponentMobility.STATIC)
        component.set_static_mesh(mesh)
        # This first district uses the native free-fly pawn. Imported material sections stay editable.
        component.set_collision_enabled(unreal.CollisionEnabled.NO_COLLISION)
        if "/Ground/" in path or "/Terrain_" in path or "/Water_" in path:
            component.set_cast_shadow(False)
        if "/CityStreets_" in path:
            component.set_cast_shadow(False)
            component.set_editor_property("ld_max_draw_distance", 165000.0)
        if "/CityBlocks_" in path:
            component.set_editor_property("ld_max_draw_distance", 325000.0)
        bounds = mesh.get_bounding_box()
        if "station/" in path or "mahavir_mandir/" in path:
            unreal.log(f"[Patna] {mesh.get_name()} bounds {bounds}")

    instances = metadata.get('instances', [])
    add_instances(actors, meshes, [i for i in instances if i['mesh'].startswith('Vehicle_')],
                  'Vehicles', 'City traffic and parked vehicles')
    add_instances(actors, meshes, [i for i in instances if i['mesh'].startswith('Tree_')],
                  'Foliage', 'Forecourt and city trees')
    add_lighting(actors)
    create_city_fly_mode()
    station, temple = metadata["station"], metadata["temple"]
    spawn_point = metadata["spawn"]
    view = unreal_position(spawn_point["x"] + 22, 25, spawn_point["z"] + 31)
    focus = unreal_position((station["x"] + temple["x"]) / 2, 12,
                            (station["z"] + temple["z"]) / 2)
    rotation = look_at(view, focus)
    spawn(actors, unreal.PlayerStart, "Station forecourt free-fly start", view, rotation)
    unreal.log(f"[Patna] Play start at {view} facing {rotation}")
    camera = spawn(actors, unreal.CameraActor, "Station forecourt overview", view, rotation)
    camera.camera_component.set_field_of_view(68.0)
    for view_data in metadata.get("views", []):
        point = unreal_position(view_data["x"], view_data["y"], view_data["z"])
        direction = view_data["yaw"]
        rotation = unreal.Rotator(pitch=-6, yaw=90 - degrees(direction), roll=0)
        view_camera = spawn(actors, unreal.CameraActor, view_data["name"], point, rotation)
        view_camera.camera_component.set_field_of_view(68.0)
    if not levels.save_current_level():
        raise RuntimeError(f"Could not save {LEVEL}")
    unreal.EditorAssetLibrary.save_directory(ROOT)
    unreal.log(f"[Patna] Saved {LEVEL} with {len(meshes)} native static mesh batches")


def main():
    metadata = json.loads((IMPORT_DIR / "PatnaJunction.json").read_text(encoding="utf-8"))
    if not metadata.get("files"):
        raise ValueError("Patna Junction export has no files")
    meshes = import_geometry(metadata["files"])
    configure_materials(meshes)
    configure_level(meshes, metadata)


if __name__ == "__main__":
    main()
