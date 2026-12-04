"""
Blender (5.x, headless) half of build-avatars.ts: turns Microsoft Rocketbox
avatars (FBX, 3ds Max Biped rig) into one GLB each, with the shared clips
from the Rocketbox animation library attached as named animations.

  blender -b --factory-startup -P avatars.py -- <source dir> <out dir> <avatar>:<texture prefix>... -- <clip>=<fbx>...

Materials are rebuilt as plain PBR (base color + normal map, constant
roughness): the FBX references 3ds Max texture paths that don't exist here.
Each clip is baked onto the avatar's own bones through world-space
constraints (the clips' rest pose differs from the avatars'); the travel
across the ground is dropped, so the clips play in place.
"""
import os
import sys

import bpy

argv = sys.argv[sys.argv.index("--") + 1 :]
split = argv.index("--")
SOURCE, OUT, *AVATARS = argv[:split]
CLIPS = [a.split("=", 1) for a in argv[split + 1 :]]

ROUGHNESS = {"body": 0.78, "head": 0.55}


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = 30


def import_fbx(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.fbx(filepath=path, automatic_bone_orientation=False, use_anim=True)
    return [o for o in bpy.data.objects if o not in before]


def image(path, non_color=False):
    img = bpy.data.images.load(path)
    if non_color:
        img.colorspace_settings.name = "Non-Color"
    return img


def rebuild_material(mat, textures, prefix):
    part = "head" if mat.name.endswith("_head") else "body"
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    bsdf = nodes.new("ShaderNodeBsdfPrincipled")
    links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    color = nodes.new("ShaderNodeTexImage")
    color.image = image(os.path.join(textures, f"{prefix}_{part}_color.tga"))
    links.new(color.outputs["Color"], bsdf.inputs["Base Color"])
    normal = nodes.new("ShaderNodeTexImage")
    normal.image = image(os.path.join(textures, f"{prefix}_{part}_normal.tga"), non_color=True)
    nmap = nodes.new("ShaderNodeNormalMap")
    links.new(normal.outputs["Color"], nmap.inputs["Color"])
    links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])
    bsdf.inputs["Roughness"].default_value = ROUGHNESS[part]
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.name = f"{prefix}_{part}"


def fcurves_of(action):
    """Every F-curve of a (slotted, Blender 4.4+) action."""
    curves = []
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                curves.extend((bag, fc) for fc in bag.fcurves)
    return curves


def bake_clip(name, path, rig, frames):
    """
    Imports a clip's FBX and bakes it onto `rig`: each bone copies the clip
    rig's bone in world space (the clips' rest pose isn't the avatar's, so the
    raw keys would leave the arms in the bind pose), the pelvis its height too.
    The travel across the ground is dropped first (the game moves the body).
    """
    objects = import_fbx(path)
    src = next(o for o in objects if o.type == "ARMATURE")
    action = src.animation_data.action
    for bag, fc in fcurves_of(action):
        if fc.data_path == "location" and fc.array_index in (0, 1):
            bag.fcurves.remove(fc)
    src.location.x = 0
    src.location.y = 0
    start, end = (int(f) for f in action.frame_range)
    if frames:
        end = min(end, start + frames)

    for pb in rig.pose.bones:
        if pb.name not in src.pose.bones:
            continue
        c = pb.constraints.new("COPY_ROTATION")
        c.target = src
        c.subtarget = pb.name
        if pb.parent is None:
            c = pb.constraints.new("COPY_LOCATION")
            c.target = src
            c.subtarget = pb.name

    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="POSE")
    bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.nla.bake(
        frame_start=start,
        frame_end=end,
        only_selected=False,
        visual_keying=True,
        clear_constraints=True,
        use_current_action=False,
        bake_types={"POSE"},
    )
    bpy.ops.object.mode_set(mode="OBJECT")
    baked = rig.animation_data.action
    baked.name = name
    baked.use_fake_user = True
    rig.animation_data.action = None
    for o in objects:
        if o.animation_data and o.animation_data.action:
            bpy.data.actions.remove(o.animation_data.action)
        bpy.data.objects.remove(o, do_unlink=True)
    return baked


for spec in AVATARS:
    name, prefix = spec.split(":")
    reset()
    folder = os.path.join(SOURCE, "Assets/Avatars/Professions", name)
    objects = import_fbx(os.path.join(folder, "Export", f"{name}.fbx"))
    for o in list(objects):
        if o.type == "EMPTY":
            bpy.data.objects.remove(o, do_unlink=True)
    rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
    skin = next(o for o in bpy.data.objects if o.type == "MESH")
    rig.name = name
    skin.name = f"{name}_skin"
    if rig.animation_data and rig.animation_data.action:
        bpy.data.actions.remove(rig.animation_data.action)
    for mat in skin.data.materials:
        rebuild_material(mat, os.path.join(folder, "Textures"), prefix)

    ad = rig.animation_data_create()
    for clip, rel in CLIPS:
        # `path#frames` keeps only the first `frames` frames (a held pose from a long take).
        rel, _, frames = rel.partition("#")
        action = bake_clip(clip, os.path.join(SOURCE, rel), rig, int(frames) if frames else 0)
        track = ad.nla_tracks.new()
        track.name = clip
        strip = track.strips.new(clip, int(action.frame_range[0]), action)
        strip.name = clip
        track.mute = True
    ad.action = None

    bpy.ops.export_scene.gltf(
        filepath=os.path.join(OUT, f"{name}.glb"),
        export_format="GLB",
        export_animation_mode="NLA_TRACKS",
        export_force_sampling=True,
        export_optimize_animation_size=True,
        export_def_bones=True,
        export_morph=False,
        export_image_format="JPEG",
        export_yup=True,
    )
    print("WROTE", name)
