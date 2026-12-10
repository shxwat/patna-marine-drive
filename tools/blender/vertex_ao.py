"""Bake restrained linear ambient occlusion into glTF COLOR_0, without a texture."""
import bpy
import numpy as np


def bake_vertex_ao(root, distance=1.4):
    scene = bpy.context.scene
    meshes = [obj for obj in root.children_recursive if obj.type == 'MESH']
    if not meshes:
        return
    bpy.ops.object.select_all(action='DESELECT')
    for obj in meshes:
        colors = obj.data.color_attributes
        layer = colors.new(name='Baked AO', type='BYTE_COLOR', domain='POINT')
        colors.active_color = layer
        colors.render_color_index = colors.find(layer.name)
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    scene.render.engine = 'CYCLES'
    scene.cycles.samples = 12
    if scene.world is None:
        scene.world = bpy.data.worlds.new('AO Bake World')
    scene.world.light_settings.distance = distance
    bpy.ops.object.bake(type='AO', target='VERTEX_COLORS')
    for obj in meshes:
        layer = obj.data.color_attributes.active_color
        values = np.empty(len(layer.data) * 4, dtype=np.float32)
        layer.data.foreach_get('color', values)
        rgba = values.reshape(-1, 4)
        # Keep windows and intentional saturated paint readable in direct light.
        rgba[:, :3] = .39 + .61 * np.clip(rgba[:, :3], 0, 1)
        rgba[:, 3] = 1
        layer.data.foreach_set('color', values)
