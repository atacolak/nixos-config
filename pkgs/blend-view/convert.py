"""Run only under Blender in the viewer's read-only import sandbox."""
import json
import sys
from pathlib import Path
import bpy

scenes = list(bpy.data.scenes)
choice = int(sys.argv[-1])
scene = bpy.context.scene if choice < 0 else scenes[choice]
bpy.context.window.scene = scene
scene.frame_set(scene.frame_start)
# Some files use separate Eevee and Cycles outputs. glTF expects a general output.
for material in bpy.data.materials:
    if not material.node_tree or material.library:
        continue
    outputs = [n for n in material.node_tree.nodes if n.type == "OUTPUT_MATERIAL"]
    if not any(n.target == "ALL" for n in outputs):
        for n in outputs:
            links = n.inputs["Surface"].links
            if links and links[0].from_node.type == "BSDF_PRINCIPLED":
                n.target = "ALL"
                n.is_active_output = True
                break

r = scene.render
meta = {
    "scenes": [s.name for s in scenes],
    "index": scenes.index(scene),
    "camera": scene.camera.name if scene.camera else None,
    "start": scene.frame_start,
    "end": scene.frame_end,
    "fps": r.fps / r.fps_base,
    "aspect": (r.resolution_x * r.pixel_aspect_x) / (r.resolution_y * r.pixel_aspect_y),
    "markers": sorted([[m.frame, m.name] for m in scene.timeline_markers]),
    "missing": sum(1 for i in bpy.data.images if i.source == "FILE" and not i.packed_file
                   and i.filepath and not Path(bpy.path.abspath(i.filepath, library=i.library)).is_file()),
}
# Sample the evaluated scene as a single clip, including constraints and Bullet.
moving = bool(scene.rigidbody_world) or any(
    o.animation_data or o.constraints or getattr(o.data, "animation_data", None)
    or getattr(getattr(o.data, "shape_keys", None), "animation_data", None)
    for o in scene.objects
)
options = dict(
    filepath="/out/scene.glb", export_format="GLB", check_existing=False,
    use_active_scene=True, use_renderable=True, export_cameras=True,
    export_apply=True, export_gn_mesh=True, export_animations=moving,
    export_animation_mode="SCENE", export_anim_scene_split_object=False,
    export_bake_animation=True, export_frame_range=True, export_anim_slide_to_zero=False,
    export_optimize_animation_size=True,
)
try:
    result = bpy.ops.export_scene.gltf(**options)
except RuntimeError:
    if not moving:
        raise
    # Animated geometry and some rigs can trip Blender's scene sampler.
    scene.frame_set(scene.frame_start)
    options["export_animations"] = False
    result = bpy.ops.export_scene.gltf(**options)
    meta["staticFallback"] = True
if "FINISHED" not in result:
    raise RuntimeError("GLB export failed")
Path("/out/meta.json").write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
