"""
Blender (5.x, headless) half of build-horses.ts: turns a realistic but
barely rigged horse (one bone chain for both forelegs, one for both hind
legs) into a game horse with a full four-legged rig and its gaits.

  blender -b --factory-startup -P horse.py -- <source glb> <out glb>

1. The mesh is frozen in its rest (standing) pose, scaled to a 1.65 m draft
   horse, hooves on the ground, centred between its hooves, facing -y.
2. A new rig is fitted to it from measured landmarks (scapula, humerus,
   radius, cannon and pastern on each foreleg; femur, tibia, cannon and
   pastern on each hind leg; back, neck, head, tail) and skinned with
   automatic (bone heat) weights.
3. Each gait is authored as hoof paths (stance: the hoof slides back along
   the ground at the clip's speed; swing: it lifts, folds and swings forward),
   solved onto the legs with two-bone IK, plus body bob and pitch, neck nod
   and tail; then baked to plain bone keys. One loop per clip, in place.
"""
import math
import sys

import bpy
from mathutils import Matrix, Quaternion, Vector

argv = sys.argv[sys.argv.index("--") + 1 :]
SRC, OUT = argv[0], argv[1]

FPS = 30
# Source model units to metres: withers at 4.18 units -> 1.65 m.
SCALE = 0.395
# Source landmarks (model units, +x left, -y forward, z up). Legs are given for the +x side.
SRC_GROUND = -0.07
SRC_CENTRE_Y = 0.15  # midway between fore and hind hooves
L = {
    # trunk
    "body": ((0, 0.15, 3.0), (0, -0.6, 3.0)),
    "hips": ((0, 0.25, 3.45), (0, 1.75, 3.7)),
    "spine": ((0, 0.25, 3.45), (0, -1.25, 3.35)),
    "neck1": ((0, -1.25, 3.35), (0, -2.15, 3.85)),
    "neck2": ((0, -2.15, 3.85), (0, -2.95, 4.35)),
    "head": ((0, -2.95, 4.35), (0, -4.05, 3.3)),
    "tail1": ((0, 2.4, 3.6), (0, 2.75, 3.0)),
    "tail2": ((0, 2.75, 3.0), (0, 2.95, 2.1)),
    "tail3": ((0, 2.95, 2.1), (0, 3.1, 0.9)),
    # foreleg (+x side)
    "scapula": ((0.45, -1.2, 3.85), (0.55, -1.7, 2.75)),
    "humerus": ((0.55, -1.7, 2.75), (0.62, -1.0, 1.98)),
    "radius": ((0.62, -1.0, 1.98), (0.67, -1.0, 1.05)),
    "fcannon": ((0.67, -1.0, 1.05), (0.68, -0.9, 0.45)),
    "fpastern": ((0.68, -0.9, 0.45), (0.68, -1.02, 0.08)),
    # hind leg (+x side)
    "femur": ((0.42, 1.45, 3.1), (0.5, 0.75, 2.3)),
    "tibia": ((0.5, 0.75, 2.3), (0.49, 1.62, 1.48)),
    "hcannon": ((0.49, 1.62, 1.48), (0.49, 1.4, 0.48)),
    "hpastern": ((0.49, 1.4, 0.48), (0.48, 1.15, 0.08)),
}
PARENT = {
    "body": "root",
    "hips": "body",
    "spine": "body",
    "neck1": "spine",
    "neck2": "neck1",
    "head": "neck2",
    "tail1": "hips",
    "tail2": "tail1",
    "tail3": "tail2",
    "scapula": "spine",
    "humerus": "scapula",
    "radius": "humerus",
    "fcannon": "radius",
    "fpastern": "fcannon",
    "femur": "hips",
    "tibia": "femur",
    "hcannon": "tibia",
    "hpastern": "hcannon",
}
FORE = ["scapula", "humerus", "radius", "fcannon", "fpastern"]
HIND = ["femur", "tibia", "hcannon", "hpastern"]
# The four legs: name, source chain, side (+1 left / -1 right).
LEGS = [
    ("LF", FORE, 1),
    ("RF", FORE, -1),
    ("LH", HIND, 1),
    ("RH", HIND, -1),
]


def P(p, side=1):
    x, y, z = p
    return Vector((x * side * SCALE, (y - SRC_CENTRE_Y) * SCALE, (z - SRC_GROUND) * SCALE))


# ---------------------------------------------------------------- mesh

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = FPS
bpy.ops.import_scene.gltf(filepath=SRC)
old_rig = next(o for o in bpy.data.objects if o.type == "ARMATURE")
old_rig.animation_data.action = None
old_rig.data.pose_position = "REST"
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)
bpy.context.view_layer.update()

meshes = [o for o in bpy.data.objects if o.type == "MESH" and o.name != "Icosphere"]
dg = bpy.context.evaluated_depsgraph_get()
parts = []
for o in meshes:
    # Freeze the rest pose in world space.
    ev = o.evaluated_get(dg)
    me = bpy.data.meshes.new_from_object(ev, preserve_all_data_layers=True, depsgraph=dg)
    me.transform(o.matrix_world)
    obj = bpy.data.objects.new(o.name, me)
    bpy.context.scene.collection.objects.link(obj)
    parts.append(obj)
for o in list(bpy.data.objects):
    if o not in parts:
        bpy.data.objects.remove(o, do_unlink=True)

bpy.ops.object.select_all(action="DESELECT")
for o in parts:
    o.select_set(True)
    o.vertex_groups.clear()
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
horse = bpy.context.view_layer.objects.active
horse.name = "Horse_body"
horse.data.name = "Horse_body"
horse.data.transform(
    Matrix.Diagonal((SCALE, SCALE, SCALE, 1.0)) @ Matrix.Translation((0, -SRC_CENTRE_Y, -SRC_GROUND))
)
horse.data.update()

# ---------------------------------------------------------------- rig

arm_data = bpy.data.armatures.new("Horse")
rig = bpy.data.objects.new("Horse", arm_data)
bpy.context.scene.collection.objects.link(rig)
bpy.context.view_layer.objects.active = rig
rig.select_set(True)
bpy.ops.object.mode_set(mode="EDIT")
eb = arm_data.edit_bones
X = Vector((1, 0, 0))


def add_bone(name, head, tail, parent=None, deform=True):
    b = eb.new(name)
    b.head = head
    b.tail = tail
    # Local x = world x (sideways), so a turn about local x swings the bone fore and aft.
    b.align_roll(X.cross((tail - head).normalized()))
    b.use_deform = deform
    if parent:
        b.parent = eb[parent]
        b.use_connect = (parent in eb) and (eb[parent].tail - head).length < 1e-4
    return b


add_bone("root", Vector((0, 0, 0)), Vector((0, -0.4, 0)), deform=False)
for name in ["body", "hips", "spine", "neck1", "neck2", "head", "tail1", "tail2", "tail3"]:
    h, t = L[name]
    add_bone(name, P(h), P(t), PARENT[name], deform=name != "body")
for leg, chain, side in LEGS:
    for name in chain:
        h, t = L[name]
        parent = PARENT[name]
        parent = parent if parent in ("spine", "hips") else f"{PARENT[name]}.{leg}"
        add_bone(f"{name}.{leg}", P(h, side), P(t, side), parent)
    # Controls: the hoof (fetlock to hoof, like the pastern) and the knee/hock pole.
    pastern = eb[f"{chain[-1]}.{leg}"]
    add_bone(f"foot.{leg}", pastern.head.copy(), pastern.tail.copy(), "root", deform=False)
    joint = eb[f"{chain[-2]}.{leg}"].head  # carpus (fore) or hock (hind)
    ahead = -1 if chain is FORE else 1  # the knee bends forward, the hock back
    pole = joint + Vector((0, ahead * 0.6, 0))
    upper = chain[1] if chain is FORE else chain[0]  # humerus or femur
    add_bone(f"pole.{leg}", pole, pole + Vector((0, 0, 0.1)), f"{upper}.{leg}", deform=False)
bpy.ops.object.mode_set(mode="OBJECT")

# Skin. (Bone heat fails on this mesh: alpha-card hair, loose eyes.) Each
# vertex takes the bones nearest it, distance measured against each bone's
# flesh radius; leg bones only reach their own side, and the hair and eyes
# only the trunk, neck, head and tail.
RADIUS = {
    "hips": 0.33, "spine": 0.33, "neck1": 0.2, "neck2": 0.15, "head": 0.12,
    "tail1": 0.07, "tail2": 0.06, "tail3": 0.06,
    "scapula": 0.14, "humerus": 0.12, "radius": 0.08, "fcannon": 0.06, "fpastern": 0.09,
    "femur": 0.17, "tibia": 0.1, "hcannon": 0.06, "hpastern": 0.09,
}
TOP_K = 3
POWER = 8


def segment_distance(p, a, b):
    ab = b - a
    t = max(0.0, min(1.0, (p - a).dot(ab) / ab.length_squared))
    return (p - (a + ab * t)).length


bones = [b for b in rig.data.bones if b.use_deform]
groups = {b.name: horse.vertex_groups.new(name=b.name) for b in bones}
mesh = horse.data
# The source's own weights survive the join under the old group indexes; wipe them.
everything = list(range(len(mesh.vertices)))
for g in groups.values():
    g.remove(everything)
body_mat = next(i for i, m in enumerate(mesh.materials) if "HorseMain" in m.name)
on_body = [False] * len(mesh.vertices)
for poly in mesh.polygons:
    if poly.material_index == body_mat:
        for v in poly.vertices:
            on_body[v] = True
for v in mesh.vertices:
    p = v.co
    scores = []
    for b in bones:
        base, _, leg = b.name.partition(".")
        if leg:
            if not on_body[v.index]:
                continue
            side = 1 if leg[0] == "L" else -1
            if p.x * side < -0.02:
                continue
        d = segment_distance(p, b.head_local, b.tail_local) / RADIUS[base]
        scores.append((1.0 / max(d, 0.05) ** POWER, b.name))
    scores.sort(reverse=True)
    best = scores[:TOP_K]
    total = sum(w for w, _ in best)
    for w, name in best:
        if w / total > 0.01:
            groups[name].add([v.index], w / total, "REPLACE")
horse.parent = rig
mod = horse.modifiers.new("Armature", "ARMATURE")
mod.object = rig
unweighted = sum(1 for v in horse.data.vertices if sum(g.weight for g in v.groups) < 1e-4)
print("UNWEIGHTED", unweighted, "of", len(horse.data.vertices))

# IK on each leg's two bones above the fetlock, the pastern following the hoof control.
bpy.context.view_layer.objects.active = rig
bpy.ops.object.mode_set(mode="POSE")
pb = rig.pose.bones
for b in pb:
    b.rotation_mode = "QUATERNION"
for leg, chain, side in LEGS:
    cannon = pb[f"{chain[-2]}.{leg}"]
    ik = cannon.constraints.new("IK")
    ik.target = rig
    ik.subtarget = f"foot.{leg}"
    ik.pole_target = rig
    ik.pole_subtarget = f"pole.{leg}"
    ik.chain_count = 2
    ik.use_stretch = False
    ik.iterations = 500
    cr = pb[f"{chain[-1]}.{leg}"].constraints.new("COPY_ROTATION")
    cr.target = rig
    cr.subtarget = f"foot.{leg}"


def rest_error(leg, chain):
    bpy.context.view_layer.update()
    joint = f"{chain[-2]}.{leg}"
    return (pb[joint].head - rig.data.bones[joint].head_local).length + (
        pb[joint].tail - rig.data.bones[joint].tail_local
    ).length


# The pole angle that leaves the rest pose where it was.
for leg, chain, side in LEGS:
    ik = pb[f"{chain[-2]}.{leg}"].constraints[0]
    best = min(range(-180, 180, 15), key=lambda a: (setattr(ik, "pole_angle", math.radians(a)), rest_error(leg, chain))[1])
    ik.pole_angle = math.radians(best)
    print("POLE", leg, best, round(rest_error(leg, chain), 4))

# ---------------------------------------------------------------- gaits

REST = {b.name: b.matrix_local.copy() for b in rig.data.bones}


def rest_head(name):
    return REST[name].to_translation()


# Gait timing: frames per loop, duty factor (share of the loop a hoof is down),
# stride (how far a hoof slides back while down, m), hoof lift (m), fold (rad),
# and each leg's phase (share of the loop at which it lands).
GAITS = {
    "walk": dict(frames=34, duty=0.62, stride=0.95, lift=0.13, fold=0.9,
                 phase={"LH": 0.0, "LF": 0.25, "RH": 0.5, "RF": 0.75},
                 bob=0.018, bobs=2, pitch=0.012, nod=0.07, nods=2, tail=0.04, tail_lift=0.0),
    "trot": dict(frames=22, duty=0.42, stride=0.95, lift=0.2, fold=1.5,
                 phase={"LF": 0.0, "RH": 0.0, "RF": 0.5, "LH": 0.5},
                 bob=0.045, bobs=2, pitch=0.01, nod=0.03, nods=2, tail=0.06, tail_lift=0.1),
    "canter": dict(frames=18, duty=0.36, stride=1.05, lift=0.24, fold=1.6,
                   phase={"LH": 0.0, "RH": 0.18, "LF": 0.22, "RF": 0.38},
                   bob=0.07, bobs=1, pitch=0.07, nod=0.14, nods=1, tail=0.08, tail_lift=0.18),
    "gallop": dict(frames=14, duty=0.3, stride=1.15, lift=0.28, fold=1.8,
                   phase={"LH": 0.0, "RH": 0.1, "LF": 0.36, "RF": 0.46},
                   bob=0.06, bobs=1, pitch=0.08, nod=0.16, nods=1, tail=0.1, tail_lift=0.3),
}


def smooth(s):
    return 0.5 - 0.5 * math.cos(math.pi * s)


def hoof(u, g):
    """Hoof offset at loop share u (0 = touch-down): forward (m), lift (m), fold (rad)."""
    duty, stride = g["duty"], g["stride"]
    if u < duty:
        s = u / duty
        fwd = stride / 2 - stride * s
        # Heel rolls off at the end of the stance.
        fold = 0.25 * g["fold"] * max(0.0, (s - 0.8) / 0.2) ** 2
        return fwd, 0.0, fold
    s = (u - duty) / (1 - duty)
    # Swing forward a little past the landing spot, then reach back onto it.
    fwd = -stride / 2 + (stride * 1.12) * smooth(min(1.0, s / 0.85))
    if s > 0.85:
        fwd -= stride * 0.12 * smooth((s - 0.85) / 0.15)
    lift = g["lift"] * math.sin(math.pi * s**0.75)
    fold = g["fold"] * math.sin(math.pi * min(1.0, s * 1.15)) ** 1.5
    fold += 0.25 * g["fold"] * (1 - s) ** 6
    return fwd, lift, fold


def rot_x(a):
    return Matrix.Rotation(a, 4, "X")


def set_world(name, M):
    pb[name].matrix = M
    bpy.context.view_layer.update()


def key(name, frame):
    b = pb[name]
    b.keyframe_insert("location", frame=frame)
    b.keyframe_insert("rotation_quaternion", frame=frame)


def local_x(name, a, z=0.0):
    pb[name].rotation_quaternion = Quaternion((1, 0, 0), a) @ Quaternion((0, 0, 1), z)


def author(name, g):
    """Keys the controls for one loop of a gait (frames 0..n, frame n = frame 0)."""
    n = g["frames"]
    rig.animation_data_create()
    rig.animation_data.action = None
    for f in range(n + 1):
        u = f / n
        for b in pb:
            b.location = (0, 0, 0)
            b.rotation_quaternion = (1, 0, 0, 0)
        bpy.context.view_layer.update()
        tau = 2 * math.pi
        # Body: bob and pitch (canter and gallop rock once per loop, nose low as the forelegs land).
        if g["bobs"] == 2:
            bob = -g["bob"] * math.cos(2 * tau * u)
            pitch = g["pitch"] * math.sin(2 * tau * u)
        else:
            bob = -g["bob"] * math.cos(tau * (u - 0.2))
            pitch = g["pitch"] * math.sin(tau * (u - 0.05))
        body_head = rest_head("body")
        M = Matrix.Translation(body_head + Vector((0, 0, bob))) @ rot_x(pitch) @ Matrix.Translation(-body_head) @ REST["body"]
        set_world("body", M)
        # Neck and head nod against the body's pitch; the tail swings and, faster, lifts.
        nod = g["nod"] * math.sin(g["nods"] * tau * (u - 0.1))
        local_x("neck1", -pitch * 0.6 + nod * 0.5)
        local_x("neck2", nod * 0.3)
        local_x("head", -nod * 0.4)
        local_x("tail1", g["tail_lift"] + g["tail"] * math.sin(tau * u), g["tail"] * 0.6 * math.sin(tau * u + 1))
        local_x("tail2", g["tail_lift"] * 0.5 + g["tail"] * math.sin(tau * u - 0.6), g["tail"] * 0.8 * math.sin(tau * u + 0.4))
        local_x("tail3", g["tail_lift"] * 0.3 + g["tail"] * math.sin(tau * u - 1.2), g["tail"] * math.sin(tau * u - 0.2))
        for leg, chain, side in LEGS:
            fwd, lift, fold = hoof((u - g["phase"][leg]) % 1.0, g)
            foot = f"foot.{leg}"
            head = rest_head(foot)
            M = Matrix.Translation(head + Vector((0, -fwd, lift))) @ rot_x(fold) @ Matrix.Translation(-head) @ REST[foot]
            set_world(foot, M)
            # The upper leg swings toward the hoof (the IK can't reach the far ends of a stride alone).
            upper = f"{chain[1] if chain is FORE else chain[0]}.{leg}"  # humerus or femur
            top = rest_head(upper)
            reach = math.atan2(fwd, top.z - lift)
            local_x(upper, -(0.55 if chain is FORE else 0.5) * reach)
            if chain is FORE:
                local_x(f"scapula.{leg}", -0.25 * reach)
        bpy.context.view_layer.update()
        for b in pb:
            key(b.name, f)
    return rig.animation_data.action


def author_idle():
    """A standing loop: breathing, weight shifting, a slow head drop and a tail swish."""
    n = 150
    rig.animation_data_create()
    rig.animation_data.action = None
    tau = 2 * math.pi
    for f in range(n + 1):
        u = f / n
        for b in pb:
            b.location = (0, 0, 0)
            b.rotation_quaternion = (1, 0, 0, 0)
        bpy.context.view_layer.update()
        M = Matrix.Translation(Vector((0.006 * math.sin(tau * u), 0, 0.004 * math.sin(2 * tau * u)))) @ REST["body"]
        set_world("body", M)
        local_x("spine", 0.006 * math.sin(3 * tau * u))
        local_x("neck1", 0.08 + 0.05 * math.sin(tau * u))
        local_x("neck2", 0.04 * math.sin(tau * u - 0.5))
        local_x("head", -0.06 + 0.05 * math.sin(tau * u + 0.8), 0.06 * math.sin(tau * u))
        swish = 0.25 * max(0.0, math.sin(2 * tau * u)) ** 3
        local_x("tail1", 0.02, swish)
        local_x("tail2", 0.0, swish * 1.3)
        local_x("tail3", 0.0, swish * 1.6)
        for leg, chain, side in LEGS:
            set_world(f"foot.{leg}", REST[f"foot.{leg}"])
        bpy.context.view_layer.update()
        for b in pb:
            key(b.name, f)
    return rig.animation_data.action, n


def fcurves_of(action):
    curves = []
    for layer in action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                curves.extend((bag, fc) for fc in bag.fcurves)
    return curves


def bake(name, src, n):
    rig.animation_data.action = src
    bpy.ops.pose.select_all(action="SELECT")
    bpy.ops.nla.bake(
        frame_start=0,
        frame_end=n,
        only_selected=False,
        visual_keying=True,
        clear_constraints=False,
        use_current_action=False,
        bake_types={"POSE"},
    )
    baked = rig.animation_data.action
    baked.name = name
    baked.use_fake_user = True
    rig.animation_data.action = None
    bpy.data.actions.remove(src)
    # Drop the control bones' keys (the controls are deleted before export).
    for bag, fc in fcurves_of(baked):
        if '"foot.' in fc.data_path or '"pole.' in fc.data_path:
            bag.fcurves.remove(fc)
    return baked


clips = []
idle_src, idle_n = author_idle()
clips.append(bake("idle", idle_src, idle_n))
for gname, g in GAITS.items():
    clips.append(bake(gname, author(gname, g), g["frames"]))
    # Clip ground speed: a hoof's slide while down, over the time it is down.
    speed = g["stride"] / (g["duty"] * g["frames"] / FPS)
    print("GAIT", gname, "speed", round(speed, 2), "m/s", "loop", round(g["frames"] / FPS, 3), "s")

# Strip the controls: constraints, then the control bones.
for b in pb:
    for c in list(b.constraints):
        b.constraints.remove(c)
    b.location = (0, 0, 0)
    b.rotation_quaternion = (1, 0, 0, 0)
bpy.ops.object.mode_set(mode="EDIT")
for b in list(arm_data.edit_bones):
    if b.name.startswith(("foot.", "pole.")):
        arm_data.edit_bones.remove(b)
bpy.ops.object.mode_set(mode="OBJECT")

ad = rig.animation_data
for action in clips:
    track = ad.nla_tracks.new()
    track.name = action.name
    strip = track.strips.new(action.name, 0, action)
    strip.name = action.name
    track.mute = True
ad.action = None

bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_animation_mode="NLA_TRACKS",
    export_force_sampling=True,
    export_optimize_animation_size=True,
    export_def_bones=False,
    export_morph=False,
    export_image_format="AUTO",
    export_yup=True,
)
print("WROTE", OUT)
