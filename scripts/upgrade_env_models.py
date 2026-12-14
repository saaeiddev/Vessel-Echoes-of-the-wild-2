import bpy
import bmesh
import math
import os
from mathutils import Vector

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, roughness=0.75, metallic=0.0, emission=None, emission_strength=0.0):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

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


def create_mesh_obj(name, bm, mat, color_fn, pivot=(0, 0, 0), parent=None, flat_shaded=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    uv_layer = bm.loops.layers.uv.new("UVMap")
    col_layer = bm.loops.layers.color.new("Col")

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
                u, v = co.x * 0.35, co.y * 0.35
            elif ax >= ay and ax >= az:
                u, v = co.y * 0.35, co.z * 0.35
            else:
                u, v = co.x * 0.35, co.z * 0.35
            loop[uv_layer].uv = (u, v)

            t = (co.z - z_min) / z_span
            c = color_fn(co, n, t)
            r = min(1.0, max(0.0, c[0]))
            g = min(1.0, max(0.0, c[1]))
            b = min(1.0, max(0.0, c[2]))
            loop[col_layer] = (r, g, b, 1.0)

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
        poly.use_smooth = not flat_shaded

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    obj.data.materials.append(mat)
    obj.location = (px, py, pz)
    if parent is not None:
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


def add_tapered_limb(bm, p0, p1, r0, r1, segs=10, flute_amp=0.0, flute_freq=6):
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
        if flute_amp > 0.0:
            ang = math.atan2(v.co.y, v.co.x)
            flute = 1.0 + flute_amp * math.sin(ang * flute_freq + v.co.z * 1.4)
            v.co.x *= flute
            v.co.y *= flute
        v.co = rot @ v.co + mid
    return verts


def add_organic_cluster(bm, center, radii, subdivisions=2, noise_amp=0.22, seed=0.0):
    """Creates a lush organic foliage tuft using an icosphere with deterministic organic displacement."""
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    rx, ry, rz = radii
    for v in verts:
        px, py, pz = v.co.x, v.co.y, v.co.z
        # Multi-frequency organic puffiness so clusters read as leafy boughs, not spheres
        n = (
            math.sin(px * 3.7 + seed) * math.cos(py * 3.3 - seed * 0.7)
            + 0.5 * math.sin(pz * 5.1 + px * 2.4 + seed * 1.3)
        )
        disp = 1.0 + noise_amp * n
        # Slightly flatten underside of leaf tufts for natural gravity-draped canopy
        z_squash = 0.78 if pz < 0 else 1.05
        v.co.x = px * rx * disp + cx
        v.co.y = py * ry * disp + cy
        v.co.z = pz * rz * disp * z_squash + cz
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
# 1. ENRICHED ANCIENT TREE (Gnarled bark trunk + spreading branches + 26 organic leaf clusters)
# ---------------------------------------------------------
def build_ancient_tree():
    clear_scene()
    bark_mat = make_mat("TreeBark", roughness=0.92)
    foliage_mat = make_mat("TreeFoliage", roughness=0.76)

    root = bpy.data.objects.new("AncientTreeRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Trunk, Roots & Spreading Branches ---
    bm_bark = bmesh.new()
    # Lower gnarled trunk with bark ridges
    add_tapered_limb(bm_bark, (0, 0, 0.0), (0.06, -0.04, 1.8), 0.58, 0.36, segs=12, flute_amp=0.10, flute_freq=7)
    add_tapered_limb(bm_bark, (0.06, -0.04, 1.7), (0.14, 0.08, 3.8), 0.37, 0.24, segs=10, flute_amp=0.07, flute_freq=6)
    add_tapered_limb(bm_bark, (0.14, 0.08, 3.7), (0.08, 0.04, 5.4), 0.24, 0.10, segs=8)

    # 5 flared root buttresses gripping the earth at z=0
    for i in range(5):
        ang = i * (math.pi * 2.0 / 5.0) + 0.25
        r_len = 0.85 + (i % 2) * 0.22
        add_tapered_limb(
            bm_bark,
            (math.cos(ang) * 0.18, math.sin(ang) * 0.18, 0.95),
            (math.cos(ang) * r_len, math.sin(ang) * r_len, 0.0),
            0.22,
            0.09,
            segs=7,
        )

    # 5 major spreading limbs reaching into the canopy
    branch_defs = [
        ((0.08, 0.02, 2.7), (1.75, 0.85, 4.15), 0.19, 0.07),
        ((0.08, 0.02, 2.9), (-1.65, 0.72, 4.25), 0.18, 0.07),
        ((0.10, 0.04, 3.0), (0.35, -1.75, 4.30), 0.18, 0.07),
        ((0.12, 0.06, 3.3), (-0.75, -1.35, 4.95), 0.15, 0.06),
        ((0.12, 0.06, 3.6), (0.95, -0.55, 5.35), 0.14, 0.05),
    ]
    for p0, p1, r0, r1 in branch_defs:
        add_tapered_limb(bm_bark, p0, p1, r0, r1, segs=7)

    def bark_col(co, n, t):
        # Warm weathered cedar bark with mossy root base and crevice darkening
        ridge = 0.5 + 0.5 * math.sin(math.atan2(co.y, co.x) * 7.0 + co.z * 2.0)
        base_r = 0.30 + 0.08 * ridge
        base_g = 0.20 + 0.06 * ridge
        base_b = 0.13 + 0.03 * ridge
        # Subtle emerald moss clinging to lower roots and upper branch faces
        if co.z < 0.75 and n.z > 0.25:
            m = max(0.0, (0.75 - co.z) / 0.75) * 0.65
            return (base_r * (1 - m) + 0.18 * m, base_g * (1 - m) + 0.38 * m, base_b * (1 - m) + 0.16 * m)
        return (base_r, base_g, base_b)

    create_mesh_obj("tree_trunk", bm_bark, bark_mat, bark_col, pivot=(0, 0, 0), parent=root)

    # --- Layered Organic Foliage Canopy Clusters ---
    bm_leaf = bmesh.new()
    # Lower bough clusters (wide, layered, irregular)
    clusters = [
        # Outer lower tier
        ((1.85, 0.95, 4.25), (1.35, 1.25, 0.78), 1.1),
        ((-1.75, 0.80, 4.35), (1.40, 1.20, 0.80), 2.3),
        ((0.40, -1.85, 4.35), (1.35, 1.30, 0.78), 3.7),
        ((-0.95, -1.45, 4.55), (1.25, 1.15, 0.75), 4.9),
        ((1.25, -1.05, 4.65), (1.20, 1.15, 0.72), 5.6),
        ((-0.45, 1.65, 4.45), (1.35, 1.20, 0.76), 6.2),
        ((0.85, 1.55, 4.55), (1.20, 1.15, 0.74), 7.4),
        ((-1.55, -0.55, 4.40), (1.20, 1.15, 0.72), 8.1),
        # Mid canopy tier
        ((0.05, 0.05, 5.15), (1.85, 1.75, 1.05), 9.3),
        ((1.30, 0.45, 5.35), (1.25, 1.15, 0.82), 10.5),
        ((-1.25, 0.35, 5.45), (1.25, 1.18, 0.80), 11.2),
        ((0.20, -1.15, 5.45), (1.25, 1.20, 0.82), 12.6),
        ((-0.25, 1.10, 5.50), (1.20, 1.15, 0.80), 13.4),
        ((0.85, -0.75, 5.65), (1.10, 1.05, 0.78), 14.1),
        ((-0.85, -0.70, 5.60), (1.10, 1.05, 0.78), 15.3),
        # Upper sunlit crown
        ((0.10, 0.08, 6.35), (1.45, 1.40, 0.92), 16.7),
        ((0.80, 0.45, 6.45), (0.95, 0.90, 0.70), 17.2),
        ((-0.75, 0.30, 6.50), (0.95, 0.90, 0.72), 18.8),
        ((0.05, -0.70, 6.55), (0.95, 0.92, 0.70), 19.5),
        ((0.08, 0.05, 7.25), (1.05, 1.00, 0.75), 20.9),
        ((0.45, -0.20, 7.45), (0.68, 0.65, 0.55), 21.4),
        ((-0.35, 0.30, 7.50), (0.65, 0.62, 0.52), 22.1),
    ]
    for center, radii, seed in clusters:
        add_organic_cluster(bm_leaf, center, radii, subdivisions=1, noise_amp=0.26, seed=seed)

    def leaf_col(co, n, t):
        # Rich canopy shading: deep cool forest shadow underneath, vibrant emerald mid, warm golden-green sunlit crown
        h = max(0.0, min(1.0, (co.z - 3.6) / 4.2))
        sun_facing = max(0.0, n.z * 0.65 + n.x * 0.25 + n.y * 0.15)
        ao = 0.52 + 0.48 * h
        # Variation per leaf tuft
        var = 0.06 * math.sin(co.x * 2.1 + co.y * 1.9 + co.z * 1.3)
        r = (0.09 + 0.22 * h + 0.10 * sun_facing + var) * ao
        g = (0.32 + 0.30 * h + 0.12 * sun_facing + var * 0.8) * ao
        b = (0.14 + 0.06 * h + 0.02 * sun_facing) * ao
        return (r, g, b)

    create_mesh_obj("tree_canopy", bm_leaf, foliage_mat, leaf_col, pivot=(0, 0, 0), parent=root, flat_shaded=False)
    export_glb(os.path.join(OUT_DIR, "ancient_tree.glb"))


# ---------------------------------------------------------
# 2. ENRICHED ANCIENT RUIN ARCHWAY (Carved stone + mossy caps + hanging vines + glowing rune keystone)
# ---------------------------------------------------------
def build_ruin_arch():
    clear_scene()
    stone_mat = make_mat("RuinStone", roughness=0.88)
    moss_mat = make_mat("RuinMoss", roughness=0.84)
    rune_mat = make_mat("RuinRune", roughness=0.2, emission=(0.25, 0.96, 0.88), emission_strength=1.6)

    root = bpy.data.objects.new("RuinArchRoot", None)
    bpy.context.collection.objects.link(root)

    bm_stone = bmesh.new()
    for side in (-1, 1):
        px = side * 2.6
        # Stepped carved plinth
        add_tapered_limb(bm_stone, (px, 0, 0.0), (px, 0, 0.35), 0.84, 0.76, segs=8)
        add_tapered_limb(bm_stone, (px, 0, 0.35), (px, 0, 0.65), 0.72, 0.60, segs=8)
        # Fluted weathered stone column
        add_tapered_limb(bm_stone, (px, 0, 0.65), (px, 0, 4.35), 0.56, 0.48, segs=12, flute_amp=0.05, flute_freq=8)
        # Decorative carved capital rings
        add_tapered_limb(bm_stone, (px, 0, 4.35), (px, 0, 4.65), 0.58, 0.68, segs=8)
        add_tapered_limb(bm_stone, (px, 0, 4.65), (px, 0, 4.95), 0.72, 0.74, segs=8)

    # Massive carved lintel beam with subtle beveled segments
    add_tapered_limb(bm_stone, (-3.55, 0, 5.20), (3.55, 0, 5.20), 0.54, 0.54, segs=8, flute_amp=0.03, flute_freq=4)
    add_tapered_limb(bm_stone, (-3.25, 0, 5.65), (3.25, 0, 5.65), 0.34, 0.34, segs=6)
    # Carved Keystone
    add_organic_cluster(bm_stone, (0, 0, 5.38), (0.68, 0.62, 0.66), subdivisions=1, noise_amp=0.08, seed=1.0)

    def stone_col(co, n, t):
        weath = 0.06 * math.sin(co.x * 2.3 + co.z * 3.1)
        if co.z < 0.85:
            # Damp mossy stone near ground
            return (0.42 + weath, 0.48 + weath, 0.38 + weath)
        if n.z > 0.55 and co.z > 4.6:
            return (0.48 + weath, 0.54 + weath, 0.42 + weath)
        return (0.66 + weath, 0.64 + weath, 0.57 + weath)

    create_mesh_obj("ruin_arch_stone", bm_stone, stone_mat, stone_col, pivot=(0, 0, 0), parent=root)

    # Moss pillows & hanging vine clusters draped on lintel and plinths
    bm_moss = bmesh.new()
    moss_spots = [
        ((-1.8, 0.25, 5.55), (0.95, 0.42, 0.28), 1.2),
        ((1.5, -0.22, 5.55), (0.85, 0.40, 0.26), 2.5),
        ((0.1, 0.15, 5.85), (0.75, 0.45, 0.22), 3.1),
        ((-2.6, 0.42, 0.55), (0.55, 0.35, 0.32), 4.4),
        ((2.6, -0.40, 0.52), (0.52, 0.38, 0.30), 5.3),
    ]
    for center, rad, seed in moss_spots:
        add_organic_cluster(bm_moss, center, rad, subdivisions=1, noise_amp=0.22, seed=seed)

    # Draped hanging vines from the lintel
    vine_hangs = [
        ((-1.95, 0.46, 5.35), (-2.02, 0.48, 3.85)),
        ((-1.62, 0.46, 5.30), (-1.58, 0.48, 4.25)),
        ((1.45, -0.46, 5.32), (1.52, -0.48, 3.95)),
        ((1.78, 0.44, 5.30), (1.82, 0.46, 4.35)),
    ]
    for p0, p1 in vine_hangs:
        add_tapered_limb(bm_moss, p0, p1, 0.08, 0.025, segs=5)

    def moss_col(co, n, t):
        h = max(0.0, min(1.0, t))
        return (0.14 + 0.10 * h, 0.40 + 0.16 * h, 0.16 + 0.04 * h)

    create_mesh_obj("ruin_arch_moss", bm_moss, moss_mat, moss_col, pivot=(0, 0, 0), parent=root)

    # Subtle glowing teal rune emblem on the arch keystone
    bm_rune = bmesh.new()
    add_organic_cluster(bm_rune, (0, 0.56, 5.35), (0.16, 0.06, 0.28), subdivisions=1, noise_amp=0.05, seed=0.5)
    add_organic_cluster(bm_rune, (0, -0.56, 5.35), (0.16, 0.06, 0.28), subdivisions=1, noise_amp=0.05, seed=0.5)
    create_mesh_obj("ruin_arch_rune", bm_rune, rune_mat, lambda co, n, t: (0.35, 0.98, 0.90), pivot=(0, 0, 0), parent=root)

    export_glb(os.path.join(OUT_DIR, "ruin_arch.glb"))


# ---------------------------------------------------------
# 3. ENRICHED AWAKENING SANCTUARY MONOLITH ALTAR
# ---------------------------------------------------------
def build_sanctuary():
    clear_scene()
    stone_mat = make_mat("SanctuaryStone", roughness=0.82)
    moss_mat = make_mat("SanctuaryMoss", roughness=0.86)
    rune_mat = make_mat("SanctuaryRune", roughness=0.18, emission=(0.22, 0.96, 0.88), emission_strength=1.9)
    crystal_mat = make_mat("SanctuaryCrystal", roughness=0.12, emission=(0.25, 0.98, 0.90), emission_strength=2.6)

    root = bpy.data.objects.new("SanctuaryRoot", None)
    bpy.context.collection.objects.link(root)

    bm = bmesh.new()
    # Stepped circular dais
    add_tapered_limb(bm, (0, 0, 0.0), (0, 0, 0.36), 5.7, 5.3, segs=24)
    add_tapered_limb(bm, (0, 0, 0.36), (0, 0, 0.72), 4.1, 3.8, segs=20)
    # Central altar pedestal
    add_tapered_limb(bm, (0, 0, 0.72), (0, 0, 1.05), 1.15, 0.96, segs=10)
    add_tapered_limb(bm, (0, 0, 1.05), (0, 0, 1.98), 0.88, 0.68, segs=10, flute_amp=0.04, flute_freq=6)

    # 6 Standing beveled rune monoliths around perimeter
    for i in range(6):
        ang = i * (math.pi * 2.0 / 6.0) + math.pi / 6.0
        mx = math.cos(ang) * 4.5
        my = math.sin(ang) * 4.5
        h = 4.7 + (i % 2) * 0.95
        add_tapered_limb(bm, (mx, my, 0.25), (mx * 0.93, my * 0.93, h), 0.64, 0.32, segs=7, flute_amp=0.05, flute_freq=5)

    def sanc_col(co, n, t):
        weath = 0.05 * math.sin(co.x * 1.8 + co.y * 1.8 + co.z * 2.5)
        if co.z < 0.75:
            return (0.46 + weath, 0.52 + weath, 0.45 + weath)
        return (0.58 + weath, 0.60 + weath, 0.56 + weath)

    create_mesh_obj("sanctuary_base", bm, stone_mat, sanc_col, pivot=(0, 0, 0), parent=root)

    # Glowing teal rune collars on the monoliths & dais ring
    bm_runes = bmesh.new()
    for i in range(6):
        ang = i * (math.pi * 2.0 / 6.0) + math.pi / 6.0
        mx = math.cos(ang) * 4.38
        my = math.sin(ang) * 4.38
        add_tapered_limb(bm_runes, (mx, my, 2.35), (mx, my, 2.60), 0.52, 0.50, segs=7)
    create_mesh_obj("sanctuary_runes", bm_runes, rune_mat, lambda co, n, t: (0.32, 0.98, 0.90), pivot=(0, 0, 0), parent=root)

    # Moss cushions around dais edge
    bm_moss = bmesh.new()
    for i in range(6):
        ang = i * (math.pi * 2.0 / 6.0)
        add_organic_cluster(bm_moss, (math.cos(ang) * 5.0, math.sin(ang) * 5.0, 0.32), (0.85, 0.55, 0.24), subdivisions=1, noise_amp=0.22, seed=i * 1.7)
    create_mesh_obj("sanctuary_moss", bm_moss, moss_mat, lambda co, n, t: (0.16, 0.42, 0.18), pivot=(0, 0, 0), parent=root)

    # Floating glowing Echo Core Crystal above altar (exact name 'sanctuary_crystal' preserved!)
    bm_crys = bmesh.new()
    add_tapered_limb(bm_crys, (0, 0, 2.25), (0, 0, 3.2), 0.04, 0.44, segs=6)
    add_tapered_limb(bm_crys, (0, 0, 3.2), (0, 0, 4.35), 0.44, 0.03, segs=6)
    create_mesh_obj("sanctuary_crystal", bm_crys, crystal_mat, lambda co, n, t: (0.35, 1.0, 0.92), pivot=(0, 0, 3.2), parent=root, flat_shaded=True)

    export_glb(os.path.join(OUT_DIR, "sanctuary.glb"))


if __name__ == "__main__":
    build_ancient_tree()
    build_ruin_arch()
    build_sanctuary()
    print("Upgraded environment models successfully.")
