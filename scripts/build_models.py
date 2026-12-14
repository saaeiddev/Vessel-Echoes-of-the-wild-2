import bpy
import bmesh
import math
import os
from mathutils import Vector, Euler

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.65, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    # Wire Vertex Color (COLOR_0) multiplied/blended or direct into Base Color
    vcol = nodes.new("ShaderNodeVertexColor")
    vcol.layer_name = "Col"
    links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])

    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emission, 1.0)
    return mat


def create_sculpted_mesh(name, bm, mat, color_fn=None, base_color=(0.8, 0.5, 0.3), pivot=(0, 0, 0), parent=None):
    """Finalize a bmesh into a Blender mesh object with UVs, vertex colors, smooth shading, and local pivot."""
    # Ensure normals
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)

    # Box-project UVs cleanly in bmesh
    uv_layer = bm.loops.layers.uv.new("UVMap")
    col_layer = bm.loops.layers.color.new("Col")

    # Compute bounds for AO-like vertical gradient
    zs = [v.co.z for v in bm.verts]
    z_min = min(zs) if zs else 0.0
    z_max = max(zs) if zs else 1.0
    z_span = max(z_max - z_min, 0.001)

    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x, co.y
            elif ax >= ay and ax >= az:
                u, v = co.y, co.z
            else:
                u, v = co.x, co.z
            loop[uv_layer].uv = (u * 0.5 + 0.5, v * 0.5 + 0.5)

            # Color with subtle vertical shading + optional custom coloring
            t = (co.z - z_min) / z_span
            ao = 0.78 + 0.28 * t
            if color_fn is not None:
                c = color_fn(co, t)
            else:
                c = base_color
            r = min(1.0, max(0.0, c[0] * ao))
            g = min(1.0, max(0.0, c[1] * ao))
            b = min(1.0, max(0.0, c[2] * ao))
            loop[col_layer] = (r, g, b, 1.0)

    # Shift geometry so pivot is at local origin
    px, py, pz = pivot
    if px != 0 or py != 0 or pz != 0:
        for v in bm.verts:
            v.co.x -= px
            v.co.y -= py
            v.co.z -= pz

    mesh = bpy.data.meshes.new(name + "_mesh")
    bm.to_mesh(mesh)
    bm.free()

    for poly in mesh.polygons:
        poly.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.location = (px, py, pz)
    if parent is not None:
        # Compute parent's accumulated world location
        wx, wy, wz = 0.0, 0.0, 0.0
        cur = parent
        while cur is not None:
            wx += cur.location.x
            wy += cur.location.y
            wz += cur.location.z
            cur = cur.parent
        obj.parent = parent
        obj.location = (px - wx, py - wy, pz - wz)
    return obj


def add_ellipsoid(bm, center, radii, segs=12, rings=8):
    res = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    rx, ry, rz = radii
    for v in verts:
        v.co.x = v.co.x * rx + cx
        v.co.y = v.co.y * ry + cy
        v.co.z = v.co.z * rz + cz
    return verts


def add_tapered_limb(bm, p0, p1, r0, r1, segs=10):
    """Create a tapered cylinder between 3D points p0 and p1."""
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-5:
        return []
    res = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r0,
        radius2=r1,
        depth=length,
    )
    verts = res["verts"]
    z_axis = Vector((0, 0, 1))
    rot = z_axis.rotation_difference(axis.normalized()).to_matrix()
    mid = (v0 + v1) * 0.5
    for v in verts:
        v.co = rot @ v.co + mid
    return verts


def export_glb(filepath):
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        export_lights=False,
        export_cameras=False,
        export_apply=True,
        export_vertex_color="ACTIVE",
        export_image_format="AUTO",
        export_image_quality=85,
    )
    print(f"Exported {filepath}")


# ---------------------------------------------------------
# 1. THE FOX (Articulated Red Fox, facing +Y in Blender -> -Z/+Z in glTF)
# Note: Blender +Y maps to glTF -Z (forward in Three.js if facing -Z, or we align in Three.js)
# Let's build all characters facing +Y in Blender (which is -Z in glTF, standard Three.js forward!)
# ---------------------------------------------------------
def build_fox():
    clear_scene()
    fur_mat = make_mat("FoxFur", (0.82, 0.34, 0.12), roughness=0.78)
    eye_mat = make_mat("FoxEye", (0.95, 0.78, 0.2), roughness=0.2, emission=(0.3, 0.9, 0.85), emission_strength=0.15)

    root = bpy.data.objects.new("FoxRoot", None)
    bpy.context.collection.objects.link(root)

    # Torso / Body (pivot at center of mass z=0.42)
    bm = bmesh.new()
    # Ribcage + waist + haunches
    add_ellipsoid(bm, (0, 0.12, 0.44), (0.16, 0.24, 0.16), segs=14, rings=10)
    add_ellipsoid(bm, (0, -0.06, 0.43), (0.13, 0.20, 0.13), segs=12, rings=8)
    add_ellipsoid(bm, (0, -0.24, 0.44), (0.15, 0.18, 0.15), segs=12, rings=8)
    # Fluffy white chest ruff
    add_ellipsoid(bm, (0, 0.28, 0.42), (0.13, 0.14, 0.13), segs=12, rings=8)

    def fox_body_col(co, t):
        if co.z < 0.38 or (co.y > 0.20 and co.z < 0.48):
            return (0.95, 0.92, 0.86)  # cream belly & chest
        return (0.86, 0.34, 0.11)  # rich fox russet

    body = create_sculpted_mesh("body", bm, fur_mat, color_fn=fox_body_col, pivot=(0, 0, 0.43), parent=root)

    # Neck + Head (pivot at neck base)
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0.28, 0.48), (0, 0.40, 0.60), 0.11, 0.095, segs=10)
    # Cranium
    add_ellipsoid(bm, (0, 0.44, 0.63), (0.125, 0.14, 0.11), segs=12, rings=8)
    # Cheek ruffs
    add_ellipsoid(bm, (-0.09, 0.43, 0.60), (0.06, 0.08, 0.06), segs=8, rings=6)
    add_ellipsoid(bm, (0.09, 0.43, 0.60), (0.06, 0.08, 0.06), segs=8, rings=6)
    # Tapered snout
    add_tapered_limb(bm, (0, 0.50, 0.61), (0, 0.70, 0.57), 0.075, 0.028, segs=10)
    # Black nose tip
    add_ellipsoid(bm, (0, 0.71, 0.575), (0.025, 0.022, 0.020), segs=8, rings=6)

    def fox_head_col(co, t):
        if co.y > 0.68:
            return (0.08, 0.07, 0.07)  # black nose
        if co.z < 0.60 and co.y > 0.36:
            return (0.96, 0.93, 0.88)  # white cheeks & jaw
        return (0.88, 0.35, 0.11)

    head = create_sculpted_mesh("head", bm, fur_mat, color_fn=fox_head_col, pivot=(0, 0.34, 0.55), parent=body)

    # Ears (pivoted at base on head)
    for side, sname in [(-1, "ear_l"), (1, "ear_r")]:
        bm = bmesh.new()
        add_tapered_limb(bm, (side * 0.08, 0.41, 0.71), (side * 0.11, 0.43, 0.88), 0.055, 0.012, segs=8)
        def ear_col(co, t):
            if t > 0.65:
                return (0.10, 0.08, 0.08)  # black ear tips
            return (0.88, 0.36, 0.12)
        create_sculpted_mesh(sname, bm, fur_mat, color_fn=ear_col, pivot=(side * 0.08, 0.41, 0.71), parent=head)

    # Eyes
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.075, 0.53, 0.65), (0.022, 0.022, 0.022), segs=8, rings=6)
        create_sculpted_mesh(sname, bm, eye_mat, base_color=(0.95, 0.78, 0.22), pivot=(side * 0.075, 0.53, 0.65), parent=head)

    # Bushy Tail (pivoted at rump)
    bm = bmesh.new()
    add_tapered_limb(bm, (0, -0.34, 0.44), (0, -0.56, 0.38), 0.06, 0.125, segs=10)
    add_tapered_limb(bm, (0, -0.56, 0.38), (0, -0.82, 0.32), 0.125, 0.085, segs=10)
    add_tapered_limb(bm, (0, -0.82, 0.32), (0, -0.96, 0.34), 0.085, 0.018, segs=10)

    def tail_col(co, t):
        if co.y < -0.78:
            return (0.97, 0.95, 0.90)  # iconic white tail tip
        return (0.85, 0.33, 0.10)

    create_sculpted_mesh("tail", bm, fur_mat, color_fn=tail_col, pivot=(0, -0.34, 0.44), parent=body)

    # 4 Legs (pivoted at shoulder/hip, feet touching z = 0.0!)
    leg_defs = [
        ("leg_fl", -0.10, 0.20),
        ("leg_fr", 0.10, 0.20),
        ("leg_bl", -0.10, -0.24),
        ("leg_br", 0.10, -0.24),
    ]
    for lname, lx, ly in leg_defs:
        bm = bmesh.new()
        # Upper leg
        add_tapered_limb(bm, (lx, ly, 0.40), (lx, ly - 0.02, 0.19), 0.055, 0.036, segs=8)
        # Lower leg
        add_tapered_limb(bm, (lx, ly - 0.02, 0.19), (lx, ly + 0.01, 0.03), 0.035, 0.026, segs=8)
        # Paw grounded at z=0
        add_ellipsoid(bm, (lx, ly + 0.03, 0.028), (0.034, 0.048, 0.028), segs=8, rings=6)

        def leg_col(co, t):
            if co.z < 0.18:
                return (0.12, 0.10, 0.10)  # dark fox socks
            return (0.86, 0.35, 0.11)

        create_sculpted_mesh(lname, bm, fur_mat, color_fn=leg_col, pivot=(lx, ly, 0.40), parent=body)

    export_glb(os.path.join(OUT_DIR, "fox.glb"))


# ---------------------------------------------------------
# 2. THE HUMAN SCOUT (Articulated Wilderness Explorer, height ~1.78m)
# ---------------------------------------------------------
def build_human_scout():
    clear_scene()
    cloth_mat = make_mat("ScoutCloth", (0.28, 0.42, 0.30), roughness=0.80)
    eye_mat = make_mat("ScoutEye", (0.25, 0.55, 0.50), roughness=0.25, emission=(0.3, 0.9, 0.85), emission_strength=0.1)

    root = bpy.data.objects.new("HumanRoot", None)
    bpy.context.collection.objects.link(root)

    # Hips / Pelvis
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0, 0.90), (0.17, 0.12, 0.11), segs=12, rings=8)
    # Leather belt
    add_tapered_limb(bm, (0, 0, 0.95), (0, 0, 1.01), 0.165, 0.165, segs=14)
    def hips_col(co, t):
        if co.z > 0.945:
            return (0.32, 0.20, 0.12)  # leather belt
        return (0.26, 0.24, 0.20)  # trousers
    hips = create_sculpted_mesh("hips", bm, cloth_mat, color_fn=hips_col, pivot=(0, 0, 0.92), parent=root)

    # Torso (tunic + explorer scarf + shoulder pads)
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0, 0.98), (0, 0, 1.44), 0.155, 0.205, segs=14)
    # Shoulders
    add_ellipsoid(bm, (0, 0, 1.42), (0.24, 0.13, 0.08), segs=12, rings=8)
    # Scarf/collar
    add_ellipsoid(bm, (0, 0.02, 1.47), (0.14, 0.13, 0.055), segs=12, rings=6)
    # Explorer backpack
    add_ellipsoid(bm, (0, -0.18, 1.24), (0.16, 0.09, 0.20), segs=10, rings=8)
    # Rolled bedroll on top of pack
    add_tapered_limb(bm, (-0.16, -0.18, 1.42), (0.16, -0.18, 1.42), 0.055, 0.055, segs=10)

    def torso_col(co, t):
        if co.y < -0.11:
            if co.z > 1.37:
                return (0.72, 0.62, 0.42)  # canvas bedroll
            return (0.42, 0.27, 0.15)  # leather pack
        if co.z > 1.43:
            return (0.68, 0.32, 0.18)  # warm terracotta explorer scarf
        return (0.24, 0.44, 0.32)  # forest green ranger tunic

    torso = create_sculpted_mesh("torso", bm, cloth_mat, color_fn=torso_col, pivot=(0, 0, 0.98), parent=hips)

    # Head + Hair
    bm = bmesh.new()
    # Neck
    add_tapered_limb(bm, (0, 0, 1.47), (0, 0, 1.56), 0.06, 0.055, segs=10)
    # Head
    add_ellipsoid(bm, (0, 0.01, 1.65), (0.105, 0.115, 0.125), segs=14, rings=10)
    # Hair cap / explorer hood-hair
    add_ellipsoid(bm, (0, -0.02, 1.69), (0.112, 0.122, 0.105), segs=12, rings=8)
    # Nose
    add_ellipsoid(bm, (0, 0.125, 1.64), (0.018, 0.022, 0.025), segs=6, rings=6)

    def head_col(co, t):
        if co.z > 1.68 or co.y < -0.04:
            return (0.22, 0.15, 0.10)  # dark brown hair
        return (0.85, 0.68, 0.56)  # warm skin

    head = create_sculpted_mesh("head", bm, cloth_mat, color_fn=head_col, pivot=(0, 0, 1.50), parent=torso)

    # Eyes
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.042, 0.105, 1.665), (0.016, 0.014, 0.014), segs=8, rings=6)
        create_sculpted_mesh(sname, bm, eye_mat, base_color=(0.3, 0.7, 0.75), pivot=(side * 0.042, 0.105, 1.665), parent=head)

    # Arms (pivoted at shoulder)
    for side, sname in [(-1, "arm_l"), (1, "arm_r")]:
        bm = bmesh.new()
        sx = side * 0.24
        add_tapered_limb(bm, (sx, 0, 1.40), (sx + side * 0.03, 0, 1.13), 0.055, 0.045, segs=10)
        add_tapered_limb(bm, (sx + side * 0.03, 0, 1.13), (sx + side * 0.04, 0.04, 0.88), 0.044, 0.034, segs=10)
        add_ellipsoid(bm, (sx + side * 0.04, 0.05, 0.84), (0.038, 0.042, 0.052), segs=8, rings=6)

        def arm_col(co, t):
            if co.z < 0.89:
                return (0.84, 0.67, 0.55)  # hand
            if co.z < 1.05:
                return (0.36, 0.23, 0.13)  # leather bracer
            return (0.25, 0.44, 0.32)  # tunic sleeve

        create_sculpted_mesh(sname, bm, cloth_mat, color_fn=arm_col, pivot=(sx, 0, 1.40), parent=torso)

    # Legs (pivoted at hip, boots grounded at z = 0.0!)
    for side, sname in [(-1, "leg_l"), (1, "leg_r")]:
        bm = bmesh.new()
        lx = side * 0.105
        # Thigh
        add_tapered_limb(bm, (lx, 0, 0.88), (lx, 0.01, 0.46), 0.078, 0.058, segs=10)
        # Shin + Boot
        add_tapered_limb(bm, (lx, 0.01, 0.46), (lx, 0.0, 0.05), 0.058, 0.048, segs=10)
        # Boot foot grounded at z=0
        add_ellipsoid(bm, (lx, 0.055, 0.045), (0.052, 0.115, 0.045), segs=10, rings=6)

        def leg_col(co, t):
            if co.z < 0.32:
                return (0.28, 0.18, 0.11)  # leather wilderness boots
            return (0.30, 0.27, 0.22)  # rugged pants

        create_sculpted_mesh(sname, bm, cloth_mat, color_fn=leg_col, pivot=(lx, 0, 0.88), parent=hips)

    export_glb(os.path.join(OUT_DIR, "human_scout.glb"))


# ---------------------------------------------------------
# 3. THE STONEBACK (Massive Mythical Granite Guardian, height ~2.5m)
# ---------------------------------------------------------
def build_stoneback():
    clear_scene()
    stone_mat = make_mat("StonebackArmor", (0.42, 0.45, 0.43), roughness=0.88)
    rune_mat = make_mat("StonebackRune", (0.20, 0.92, 0.85), roughness=0.25, emission=(0.18, 0.95, 0.85), emission_strength=1.8)

    root = bpy.data.objects.new("StonebackRoot", None)
    bpy.context.collection.objects.link(root)

    # Massive Hulking Torso with layered dorsal stone plates
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.15, 1.45), (0.78, 0.72, 0.65), segs=14, rings=10)
    add_ellipsoid(bm, (0, -0.38, 1.28), (0.62, 0.55, 0.52), segs=12, rings=8)
    # Jagged dorsal stone armor ridges
    for i, (ry, rz, sx, sy, sz) in enumerate([
        (0.30, 2.02, 0.52, 0.34, 0.28),
        (-0.08, 2.12, 0.60, 0.38, 0.32),
        (-0.46, 1.92, 0.48, 0.32, 0.25),
    ]):
        add_ellipsoid(bm, (0, ry, rz), (sx, sy, sz), segs=7, rings=5)

    def stone_col(co, t):
        # Mossy emerald tops + dark granite undersides
        if co.z > 1.88:
            return (0.28, 0.48, 0.30)  # ancient moss cap
        if co.z > 1.55:
            return (0.48, 0.50, 0.47)  # weathered granite
        return (0.32, 0.34, 0.35)  # deep slate underside

    body = create_sculpted_mesh("body", bm, stone_mat, color_fn=stone_col, pivot=(0, 0, 1.35), parent=root)

    # Glowing Rune Plates inlaid on back & chest
    bm = bmesh.new()
    for ry, rz in [(0.45, 1.88), (0.05, 2.24), (-0.32, 2.12), (0.82, 1.45)]:
        add_ellipsoid(bm, (0, ry, rz), (0.14, 0.12, 0.08), segs=8, rings=6)
    for side in (-1, 1):
        add_ellipsoid(bm, (side * 0.58, 0.22, 1.72), (0.10, 0.16, 0.08), segs=8, rings=6)
    create_sculpted_mesh("rune_plates", bm, rune_mat, base_color=(0.25, 0.96, 0.88), pivot=(0, 0, 1.35), parent=body)

    # Heavy Horned Stone Head
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.92, 1.58), (0.36, 0.40, 0.34), segs=10, rings=8)
    # Brow ridge
    add_ellipsoid(bm, (0, 1.12, 1.74), (0.34, 0.20, 0.12), segs=8, rings=6)
    # Stone tusks / horns
    for side in (-1, 1):
        add_tapered_limb(bm, (side * 0.24, 1.05, 1.45), (side * 0.36, 1.34, 1.62), 0.08, 0.02, segs=7)
    head = create_sculpted_mesh("head", bm, stone_mat, color_fn=stone_col, pivot=(0, 0.72, 1.55), parent=body)

    # Glowing Eyes
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.16, 1.24, 1.64), (0.055, 0.045, 0.042), segs=8, rings=6)
        create_sculpted_mesh(sname, bm, rune_mat, base_color=(0.3, 1.0, 0.9), pivot=(side * 0.16, 1.24, 1.64), parent=head)

    # Massive Front Arms / Knuckle-walking Pillars (grounded at z = 0)
    for side, sname in [(-1, "arm_l"), (1, "arm_r")]:
        bm = bmesh.new()
        ax = side * 0.82
        # Boulder shoulder
        add_ellipsoid(bm, (ax, 0.35, 1.52), (0.34, 0.34, 0.32), segs=9, rings=7)
        # Upper arm
        add_tapered_limb(bm, (ax, 0.35, 1.45), (ax + side * 0.08, 0.45, 0.72), 0.26, 0.22, segs=9)
        # Massive stone forearm/fist grounded at z=0
        add_tapered_limb(bm, (ax + side * 0.08, 0.45, 0.72), (ax + side * 0.06, 0.52, 0.12), 0.24, 0.29, segs=9)
        add_ellipsoid(bm, (ax + side * 0.06, 0.56, 0.12), (0.28, 0.30, 0.12), segs=9, rings=6)
        create_sculpted_mesh(sname, bm, stone_mat, color_fn=stone_col, pivot=(ax, 0.35, 1.50), parent=body)

    # Sturdy Hind Legs (grounded at z = 0)
    for side, sname in [(-1, "leg_l"), (1, "leg_r")]:
        bm = bmesh.new()
        lx = side * 0.56
        add_tapered_limb(bm, (lx, -0.45, 1.15), (lx, -0.48, 0.52), 0.24, 0.20, segs=9)
        add_tapered_limb(bm, (lx, -0.48, 0.52), (lx, -0.42, 0.08), 0.20, 0.23, segs=9)
        add_ellipsoid(bm, (lx, -0.38, 0.09), (0.23, 0.26, 0.09), segs=9, rings=6)
        create_sculpted_mesh(sname, bm, stone_mat, color_fn=stone_col, pivot=(lx, -0.45, 1.12), parent=body)

    export_glb(os.path.join(OUT_DIR, "stoneback.glb"))


# ---------------------------------------------------------
# 4. ANCIENT TREE (Stylized Emerald Forest Pine/Oak)
# ---------------------------------------------------------
def build_ancient_tree():
    clear_scene()
    tree_mat = make_mat("TreeMat", (0.3, 0.5, 0.25), roughness=0.86)

    bm = bmesh.new()
    # Gnarled trunk with flared roots
    add_tapered_limb(bm, (0, 0, 0.0), (0, 0, 2.2), 0.55, 0.34, segs=10)
    add_tapered_limb(bm, (0, 0, 2.0), (0.15, 0.08, 4.8), 0.35, 0.18, segs=9)
    # Root buttresses
    for a in range(4):
        ang = a * math.pi * 0.5 + 0.3
        add_tapered_limb(bm, (0, 0, 0.8), (math.cos(ang) * 0.85, math.sin(ang) * 0.85, 0.0), 0.22, 0.10, segs=6)

    # Lush layered foliage clusters (emerald to sunlit warm green)
    canopy_clusters = [
        ((0.0, 0.0, 4.5), (2.4, 2.3, 1.4)),
        ((1.2, 0.8, 4.0), (1.5, 1.5, 1.1)),
        ((-1.3, 0.6, 4.1), (1.6, 1.4, 1.1)),
        ((0.3, -1.2, 4.2), (1.5, 1.5, 1.1)),
        ((0.1, 0.1, 5.8), (1.9, 1.8, 1.3)),
        ((0.0, 0.0, 7.0), (1.2, 1.2, 1.0)),
    ]
    for center, rad in canopy_clusters:
        add_ellipsoid(bm, center, rad, segs=9, rings=6)

    def tree_col(co, t):
        if co.z < 3.2 and (co.x * co.x + co.y * co.y) < 0.85:
            return (0.34, 0.23, 0.15)  # warm cedar bark
        # Lush emerald foliage with golden-green sunlit top
        h = max(0.0, min(1.0, (co.z - 3.0) / 4.5))
        return (0.12 + 0.18 * h, 0.42 + 0.24 * h, 0.18 + 0.05 * h)

    create_sculpted_mesh("ancient_tree", bm, tree_mat, color_fn=tree_col, pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "ancient_tree.glb"))


# ---------------------------------------------------------
# 5. ANCIENT RUIN ARCHWAY
# ---------------------------------------------------------
def build_ruin_arch():
    clear_scene()
    stone_mat = make_mat("RuinStone", (0.58, 0.56, 0.50), roughness=0.88)

    bm = bmesh.new()
    # Two weathered stone pillars
    for side in (-1, 1):
        px = side * 2.6
        add_tapered_limb(bm, (px, 0, 0.0), (px, 0, 0.55), 0.72, 0.62, segs=8)
        add_tapered_limb(bm, (px, 0, 0.55), (px, 0, 4.4), 0.54, 0.48, segs=8)
        add_tapered_limb(bm, (px, 0, 4.4), (px, 0, 4.9), 0.62, 0.68, segs=8)
    # Massive carved lintel beam across top
    add_tapered_limb(bm, (-3.4, 0, 5.15), (3.4, 0, 5.15), 0.52, 0.52, segs=8)
    # Keystone
    add_ellipsoid(bm, (0, 0, 5.35), (0.65, 0.58, 0.62), segs=8, rings=6)

    def ruin_col(co, t):
        if co.z > 5.05 and abs(co.x) < 1.2:
            return (0.34, 0.52, 0.34)  # mossy lintel crown
        if co.z < 0.7:
            return (0.36, 0.46, 0.34)  # mossy base
        return (0.62, 0.60, 0.54)

    create_sculpted_mesh("ruin_arch", bm, stone_mat, color_fn=ruin_col, pivot=(0, 0, 0))
    export_glb(os.path.join(OUT_DIR, "ruin_arch.glb"))


# ---------------------------------------------------------
# 6. AWAKENING SANCTUARY MONOLITH ALTAR
# ---------------------------------------------------------
def build_sanctuary():
    clear_scene()
    stone_mat = make_mat("SanctuaryStone", (0.52, 0.54, 0.50), roughness=0.82)
    crystal_mat = make_mat("SanctuaryCrystal", (0.25, 0.96, 0.88), roughness=0.15, emission=(0.20, 0.98, 0.88), emission_strength=2.2)

    root = bpy.data.objects.new("SanctuaryRoot", None)
    bpy.context.collection.objects.link(root)

    # Stepped circular dais + 6 surrounding standing monoliths
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0, 0.0), (0, 0, 0.35), 5.6, 5.2, segs=24)
    add_tapered_limb(bm, (0, 0, 0.35), (0, 0, 0.70), 4.0, 3.7, segs=20)
    # Central altar pedestal
    add_tapered_limb(bm, (0, 0, 0.70), (0, 0, 1.95), 0.95, 0.72, segs=10)

    # 6 Standing rune monoliths around perimeter
    for i in range(6):
        ang = i * (math.pi * 2.0 / 6.0) + math.pi / 6.0
        mx = math.cos(ang) * 4.5
        my = math.sin(ang) * 4.5
        h = 4.6 + (i % 2) * 0.9
        add_tapered_limb(bm, (mx, my, 0.25), (mx * 0.94, my * 0.94, h), 0.62, 0.34, segs=7)

    def sanc_col(co, t):
        if co.z < 0.75:
            return (0.48, 0.52, 0.46)
        return (0.56, 0.58, 0.55)

    create_sculpted_mesh("sanctuary_base", bm, stone_mat, color_fn=sanc_col, pivot=(0, 0, 0), parent=root)

    # Floating glowing Echo Core Crystal above altar
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0, 2.3), (0, 0, 3.2), 0.05, 0.42, segs=6)
    add_tapered_limb(bm, (0, 0, 3.2), (0, 0, 4.3), 0.42, 0.04, segs=6)
    create_sculpted_mesh("sanctuary_crystal", bm, crystal_mat, base_color=(0.30, 0.98, 0.90), pivot=(0, 0, 3.2), parent=root)

    export_glb(os.path.join(OUT_DIR, "sanctuary.glb"))


if __name__ == "__main__":
    build_fox()
    build_human_scout()
    build_stoneback()
    build_ancient_tree()
    build_ruin_arch()
    build_sanctuary()
    print("All models built successfully.")
