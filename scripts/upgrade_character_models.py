import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix, Euler

OUT_DIR = "/workspace/assets/models"
TEX_DIR = "/workspace/assets/textures"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def load_image_cached(filename, colorspace="sRGB"):
    path = os.path.join(TEX_DIR, filename)
    if not os.path.exists(path):
        return None
    img = bpy.data.images.load(path, check_existing=True)
    try:
        img.colorspace_settings.name = colorspace
    except Exception:
        pass
    return img


def make_mat(
    name,
    roughness=0.65,
    metallic=0.0,
    emission=None,
    emission_strength=0.0,
    coat_weight=0.0,
    coat_roughness=0.1,
    use_vcol=True,
    base_color=(0.8, 0.8, 0.8),
    color_tex=None,
    normal_tex=None,
    rough_tex=None,
    normal_strength=0.75,
    uv_scale=1.0,
    vcol_multiply=False,
    alpha=1.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic

    if "Coat Weight" in bsdf.inputs and coat_weight > 0.0:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness

    if alpha < 0.999:
        bsdf.inputs["Alpha"].default_value = alpha
        mat.blend_method = "BLEND"

    mapping_out = None
    if color_tex or normal_tex or rough_tex:
        tex_coord = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (uv_scale, uv_scale, uv_scale)
        links.new(tex_coord.outputs["UV"], mapping.inputs["Vector"])
        mapping_out = mapping.outputs["Vector"]

    if color_tex is not None:
        img = load_image_cached(color_tex, "sRGB")
        if img is not None:
            tex_node = nodes.new("ShaderNodeTexImage")
            tex_node.image = img
            links.new(mapping_out, tex_node.inputs["Vector"])
            if use_vcol and vcol_multiply:
                vcol = nodes.new("ShaderNodeVertexColor")
                vcol.layer_name = "Col"
                mix = nodes.new("ShaderNodeMix")
                mix.data_type = "RGBA"
                mix.blend_type = "MULTIPLY"
                mix.inputs["Factor"].default_value = 1.0
                links.new(tex_node.outputs["Color"], mix.inputs["A"])
                links.new(vcol.outputs["Color"], mix.inputs["B"])
                links.new(mix.outputs["Result"], bsdf.inputs["Base Color"])
            else:
                links.new(tex_node.outputs["Color"], bsdf.inputs["Base Color"])
        elif use_vcol:
            vcol = nodes.new("ShaderNodeVertexColor")
            vcol.layer_name = "Col"
            links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    elif use_vcol:
        vcol = nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (*base_color, 1.0)

    if rough_tex is not None:
        img_r = load_image_cached(rough_tex, "Non-Color")
        if img_r is not None:
            r_node = nodes.new("ShaderNodeTexImage")
            r_node.image = img_r
            links.new(mapping_out, r_node.inputs["Vector"])
            links.new(r_node.outputs["Color"], bsdf.inputs["Roughness"])

    if normal_tex is not None:
        img_n = load_image_cached(normal_tex, "Non-Color")
        if img_n is not None:
            n_node = nodes.new("ShaderNodeTexImage")
            n_node.image = img_n
            nmap = nodes.new("ShaderNodeNormalMap")
            nmap.inputs["Strength"].default_value = normal_strength
            links.new(mapping_out, n_node.inputs["Vector"])
            links.new(n_node.outputs["Color"], nmap.inputs["Color"])
            links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

    if emission is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (*emission, 1.0)
            bsdf.inputs["Emission Strength"].default_value = emission_strength
        elif "Emission" in bsdf.inputs:
            bsdf.inputs["Emission"].default_value = (*emission, 1.0)

    return mat


def hash_noise(x, y, z):
    v = math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453
    return v - math.floor(v)


def smooth_noise(x, y, z):
    return (
        math.sin(x * 6.3 + y * 4.1) * math.cos(z * 5.7 - x * 2.9) * 0.5
        + math.sin(y * 11.2 + z * 8.4) * 0.3
        + math.cos(x * 15.1 - z * 13.7) * 0.2
    )


def create_multi_mat_mesh(
    name,
    bm,
    materials,
    color_fn=None,
    base_color=(0.75, 0.75, 0.75),
    pivot=(0, 0, 0),
    parent=None,
    smooth=True,
    uv_scale=0.5,
    ao_strength=0.22,
):
    """Finalize a bmesh with per-face material indices, UVs, directional AO vertex colors, and local pivot."""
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
        up_ao = 0.88 + 0.14 * max(-0.5, min(1.0, n.z))
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                u, v = co.x * uv_scale, co.y * uv_scale
            elif ax >= ay and ax >= az:
                u, v = co.y * uv_scale, co.z * uv_scale
            else:
                u, v = co.x * uv_scale, co.z * uv_scale
            loop[uv_layer].uv = (u + 0.5, v + 0.5)

            t = (co.z - z_min) / z_span
            ao = (1.0 - ao_strength) + ao_strength * t
            ao *= up_ao
            if color_fn is not None:
                c = color_fn(co, n, t, f.material_index)
            else:
                c = base_color
            loop[col_layer] = (
                min(1.0, max(0.0, c[0] * ao)),
                min(1.0, max(0.0, c[1] * ao)),
                min(1.0, max(0.0, c[2] * ao)),
                1.0,
            )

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
        poly.use_smooth = smooth

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    for m in materials:
        obj.data.materials.append(m)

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


def _assign_mat(verts, mat_idx):
    if mat_idx == 0:
        return
    vset = set(verts)
    seen = set()
    for v in verts:
        for f in v.link_faces:
            if f not in seen and all(fv in vset for fv in f.verts):
                f.material_index = mat_idx
                seen.add(f)


def add_ellipsoid(bm, center, radii, segs=16, rings=10, mat_idx=0, rot_euler=None, noise_amp=0.0, seed=0.0):
    res = bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    rx, ry, rz = radii
    rot_m = Euler(rot_euler, "XYZ").to_matrix() if rot_euler else None
    for v in verts:
        px, py, pz = v.co.x, v.co.y, v.co.z
        disp = 1.0
        if noise_amp > 0.0:
            n = math.sin(px * 4.1 + seed) * math.cos(py * 3.7 - seed) + 0.5 * math.sin(pz * 5.3 + seed * 1.7)
            disp = 1.0 + noise_amp * n
        p = Vector((px * rx * disp, py * ry * disp, pz * rz * disp))
        if rot_m is not None:
            p = rot_m @ p
        v.co = p + Vector((cx, cy, cz))
    _assign_mat(verts, mat_idx)
    return verts


def add_icosphere(bm, center, radii, subdivisions=2, mat_idx=0, noise_amp=0.14, seed=0.0):
    res = bmesh.ops.create_icosphere(bm, subdivisions=subdivisions, radius=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    rx, ry, rz = radii
    for v in verts:
        px, py, pz = v.co.x, v.co.y, v.co.z
        n = (
            math.sin(px * 3.9 + seed) * math.cos(py * 3.5 - seed * 0.6)
            + 0.45 * math.sin(pz * 6.1 + px * 2.7 + seed * 1.3)
        )
        disp = 1.0 + noise_amp * n
        v.co = Vector((px * rx * disp + cx, py * ry * disp + cy, pz * rz * disp + cz))
    _assign_mat(verts, mat_idx)
    return verts


def add_box(bm, center, size, bevel=0.0, segs=2, mat_idx=0, rot_euler=None):
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    sx, sy, sz = size
    for v in verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co.z *= sz
    if bevel > 0.0:
        edges = list({e for v in verts for e in v.link_edges})
        bev = bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=segs, affect="EDGES", clamp_overlap=True)
        verts = [v for v in bev["verts"] if v.is_valid]
    rot_m = Euler(rot_euler, "XYZ").to_matrix() if rot_euler else None
    for v in verts:
        p = v.co.copy()
        if rot_m is not None:
            p = rot_m @ p
        v.co = p + Vector((cx, cy, cz))
    _assign_mat(verts, mat_idx)
    return verts


def add_tapered_limb(bm, p0, p1, r0, r1, segs=12, mat_idx=0, sx=1.0, sy=1.0):
    v0 = Vector(p0)
    v1 = Vector(p1)
    axis = v1 - v0
    length = axis.length
    if length < 1e-5:
        return []
    res = bmesh.ops.create_cone(
        bm, cap_ends=True, cap_tris=False, segments=segs, radius1=r0, radius2=r1, depth=length
    )
    verts = res["verts"]
    rot = Vector((0, 0, 1)).rotation_difference(axis.normalized()).to_matrix()
    mid = (v0 + v1) * 0.5
    for v in verts:
        v.co.x *= sx
        v.co.y *= sy
        v.co = rot @ v.co + mid
    _assign_mat(verts, mat_idx)
    return verts


def add_lofted_chain(bm, points_radii, segs=14, mat_idx=0, cap_start=True, cap_end=True):
    """Creates a smooth organic lofted mesh along a sequence of (center, rx, ry) rings."""
    rings = []
    n_pts = len(points_radii)
    for i, item in enumerate(points_radii):
        c = Vector(item[0])
        rx = item[1]
        ry = item[2] if len(item) > 2 else rx
        if i == 0:
            tangent = (Vector(points_radii[1][0]) - c).normalized()
        elif i == n_pts - 1:
            tangent = (c - Vector(points_radii[i - 1][0])).normalized()
        else:
            tangent = (Vector(points_radii[i + 1][0]) - Vector(points_radii[i - 1][0])).normalized()
        if tangent.length < 1e-5:
            tangent = Vector((0, 1, 0))
        up_ref = Vector((0, 0, 1)) if abs(tangent.z) < 0.92 else Vector((0, 1, 0))
        right = tangent.cross(up_ref).normalized()
        up = right.cross(tangent).normalized()

        ring_verts = []
        for s in range(segs):
            ang = s * (2.0 * math.pi / segs)
            p = c + right * (math.cos(ang) * rx) + up * (math.sin(ang) * ry)
            ring_verts.append(bm.verts.new(p))
        rings.append(ring_verts)

    all_verts = [v for r in rings for v in r]
    for i in range(n_pts - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                f = bm.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
                f.material_index = mat_idx
            except ValueError:
                pass

    if cap_start:
        c0 = bm.verts.new(Vector(points_radii[0][0]))
        all_verts.append(c0)
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                f = bm.faces.new((rings[0][sn], rings[0][s], c0))
                f.material_index = mat_idx
            except ValueError:
                pass
    if cap_end:
        c1 = bm.verts.new(Vector(points_radii[-1][0]))
        all_verts.append(c1)
        for s in range(segs):
            sn = (s + 1) % segs
            try:
                f = bm.faces.new((rings[-1][s], rings[-1][sn], c1))
                f.material_index = mat_idx
            except ValueError:
                pass
    return all_verts


def add_knobby_wheel(bm, center, radius, width, tire_mat_idx=0, rim_mat_idx=1, brake_mat_idx=2, segs=24, spokes=6, tread_blocks=16):
    """Creates a detailed off-road tire with tread lugs, recessed alloy rim, spokes, lug nuts, and brake disc."""
    cx, cy, cz = center
    # Main tire carcass
    add_tapered_limb(bm, (cx - width * 0.48, cy, cz), (cx + width * 0.48, cy, cz), radius * 0.96, radius * 0.96, segs=segs, mat_idx=tire_mat_idx)
    # Beveled tire sidewalls
    add_tapered_limb(bm, (cx - width * 0.54, cy, cz), (cx - width * 0.44, cy, cz), radius * 0.72, radius * 0.94, segs=segs, mat_idx=tire_mat_idx)
    add_tapered_limb(bm, (cx + width * 0.44, cy, cz), (cx + width * 0.54, cy, cz), radius * 0.94, radius * 0.72, segs=segs, mat_idx=tire_mat_idx)
    # Sculpted off-road tread blocks around circumference
    for i in range(tread_blocks):
        ang = i * (2.0 * math.pi / tread_blocks)
        ty = cy + math.cos(ang) * (radius * 0.965)
        tz = cz + math.sin(ang) * (radius * 0.965)
        # Staggered left/right shoulder tread lugs
        for side_x in (-0.28, 0.28):
            add_box(
                bm,
                (cx + side_x * width, ty, tz),
                (width * 0.36, radius * 0.14, radius * 0.08),
                bevel=0.008,
                segs=1,
                mat_idx=tire_mat_idx,
                rot_euler=(ang + math.pi * 0.5, 0, 0),
            )
    # Recessed alloy wheel rim barrel
    add_tapered_limb(bm, (cx - width * 0.46, cy, cz), (cx + width * 0.46, cy, cz), radius * 0.64, radius * 0.64, segs=segs, mat_idx=rim_mat_idx)
    # Outer metallic rim lip
    for sx in (-1, 1):
        add_tapered_limb(bm, (cx + sx * width * 0.46, cy, cz), (cx + sx * width * 0.52, cy, cz), radius * 0.66, radius * 0.62, segs=segs, mat_idx=rim_mat_idx)
    # Center hub cap + lug bolts
    add_tapered_limb(bm, (cx - width * 0.55, cy, cz), (cx + width * 0.55, cy, cz), radius * 0.17, radius * 0.17, segs=12, mat_idx=rim_mat_idx)
    # Spokes
    for i in range(spokes):
        ang = i * (2.0 * math.pi / spokes)
        dy = math.cos(ang) * radius * 0.60
        dz = math.sin(ang) * radius * 0.60
        for sx in (-1, 1):
            add_tapered_limb(
                bm,
                (cx + sx * width * 0.47, cy, cz),
                (cx + sx * width * 0.44, cy + dy, cz + dz),
                radius * 0.062,
                radius * 0.044,
                segs=6,
                mat_idx=rim_mat_idx,
            )
    # Inner brake rotor disc
    add_tapered_limb(bm, (cx - width * 0.18, cy, cz), (cx + width * 0.18, cy, cz), radius * 0.46, radius * 0.46, segs=16, mat_idx=brake_mat_idx)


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


# =========================================================
# 1. WILD FOX (Sculpted Red Fox with layered fur shading, expressive ears/snout, bushy tail)
# =========================================================
def build_fox():
    clear_scene()
    fur_mat = make_mat("FoxFur", roughness=0.80, metallic=0.0)
    nose_mat = make_mat("FoxNose", roughness=0.16, metallic=0.05, coat_weight=0.5)
    claw_mat = make_mat("FoxClaw", roughness=0.38, metallic=0.05)
    eye_mat = make_mat("FoxEye", roughness=0.08, metallic=0.05, emission=(0.30, 0.92, 0.85), emission_strength=0.18, coat_weight=0.8)

    root = bpy.data.objects.new("FoxRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Body (lofted sleek anatomical spine + muscular haunches + fluffy chest ruff) ---
    bm = bmesh.new()
    add_lofted_chain(
        bm,
        [
            ((0, -0.35, 0.43), 0.10, 0.10),
            ((0, -0.24, 0.45), 0.15, 0.155),
            ((0, -0.07, 0.44), 0.125, 0.135),
            ((0, 0.11, 0.45), 0.155, 0.17),
            ((0, 0.25, 0.46), 0.145, 0.155),
            ((0, 0.34, 0.49), 0.105, 0.11),
        ],
        segs=18,
        mat_idx=0,
    )
    # Shoulder blades & thigh muscles
    for sx in (-1, 1):
        add_ellipsoid(bm, (sx * 0.10, 0.18, 0.44), (0.075, 0.11, 0.11), segs=12, rings=8, mat_idx=0)
        add_ellipsoid(bm, (sx * 0.10, -0.23, 0.42), (0.08, 0.12, 0.125), segs=12, rings=8, mat_idx=0)
    # Layered fluffy white chest ruff tufts
    add_ellipsoid(bm, (0, 0.29, 0.41), (0.135, 0.13, 0.14), segs=14, rings=10, mat_idx=0, noise_amp=0.08, seed=1.2)
    add_ellipsoid(bm, (0, 0.33, 0.46), (0.10, 0.09, 0.09), segs=12, rings=8, mat_idx=0, noise_amp=0.07, seed=2.4)

    def fox_body_col(co, n, t, mi):
        fur_var = 0.05 * smooth_noise(co.x * 2.5, co.y * 2.5, co.z * 2.5)
        # Soft cream chest & belly with smooth organic blend
        if co.z < 0.37 or (co.y > 0.21 and co.z < 0.49):
            return (0.96 + fur_var * 0.4, 0.92 + fur_var * 0.4, 0.85 + fur_var * 0.3)
        # Darker rich russet saddle along dorsal spine
        dorsal = max(0.0, n.z) * (1.0 - min(1.0, abs(co.x) / 0.14))
        return (
            0.88 - 0.12 * dorsal + fur_var,
            0.35 - 0.09 * dorsal + fur_var * 0.5,
            0.10 - 0.03 * dorsal,
        )

    body = create_multi_mat_mesh("body", bm, [fur_mat], color_fn=fox_body_col, pivot=(0, 0, 0.43), parent=root)

    # --- Head (sculpted cranium, brow, cheek ruffs, tapered muzzle, lower jaw, glossy black nose) ---
    bm = bmesh.new()
    # Neck transition
    add_tapered_limb(bm, (0, 0.28, 0.49), (0, 0.40, 0.61), 0.105, 0.092, segs=14, mat_idx=0)
    # Cranium
    add_ellipsoid(bm, (0, 0.44, 0.64), (0.12, 0.135, 0.108), segs=16, rings=12, mat_idx=0)
    # Sculpted brow ridges
    for sx in (-1, 1):
        add_ellipsoid(bm, (sx * 0.065, 0.51, 0.69), (0.042, 0.052, 0.028), segs=10, rings=6, mat_idx=0)
        # Expressive fluffy cheek ruffs sweeping back
        add_ellipsoid(bm, (sx * 0.105, 0.43, 0.595), (0.065, 0.095, 0.058), segs=12, rings=8, mat_idx=0, rot_euler=(0, 0, sx * -0.35), noise_amp=0.08, seed=sx)
    # Tapered upper muzzle bridge
    add_lofted_chain(
        bm,
        [
            ((0, 0.49, 0.635), 0.072, 0.058),
            ((0, 0.58, 0.615), 0.052, 0.044),
            ((0, 0.68, 0.590), 0.032, 0.028),
            ((0, 0.73, 0.585), 0.018, 0.016),
        ],
        segs=14,
        mat_idx=0,
    )
    # Lower jaw & chin
    add_tapered_limb(bm, (0, 0.49, 0.575), (0, 0.68, 0.562), 0.055, 0.022, segs=10, mat_idx=0)
    # Glossy wet black nose tip (mat_idx=1)
    add_ellipsoid(bm, (0, 0.742, 0.586), (0.024, 0.020, 0.018), segs=12, rings=8, mat_idx=1)

    def fox_head_col(co, n, t, mi):
        if mi == 1:
            return (0.06, 0.05, 0.05)  # wet black nose
        fur_var = 0.04 * smooth_noise(co.x * 4.0, co.y * 4.0, co.z * 4.0)
        # Dark tear-stripe marking from eye toward muzzle
        if co.y > 0.53 and co.y < 0.66 and abs(co.x) > 0.032 and abs(co.x) < 0.065 and co.z > 0.60 and co.z < 0.645:
            return (0.22, 0.12, 0.08)
        # Crisp white cheeks, upper lip & jaw
        if co.z < 0.605 and co.y > 0.36:
            return (0.97, 0.94, 0.88)
        return (0.89 + fur_var, 0.36 + fur_var * 0.5, 0.11)

    head = create_multi_mat_mesh("head", bm, [fur_mat, nose_mat], color_fn=fox_head_col, pivot=(0, 0.34, 0.55), parent=body)

    # --- Expressive Cupped Fox Ears (outer dark-tipped russet + inner cream ear fluff) ---
    for side, sname in [(-1, "ear_l"), (1, "ear_r")]:
        bm = bmesh.new()
        # Outer ear shell
        add_lofted_chain(
            bm,
            [
                ((side * 0.075, 0.41, 0.705), 0.052, 0.038),
                ((side * 0.092, 0.42, 0.79), 0.044, 0.026),
                ((side * 0.112, 0.435, 0.875), 0.024, 0.014),
                ((side * 0.122, 0.442, 0.915), 0.008, 0.006),
            ],
            segs=12,
            mat_idx=0,
        )
        # Inner cream ear fur tuft
        add_ellipsoid(bm, (side * 0.088, 0.435, 0.76), (0.028, 0.018, 0.055), segs=8, rings=6, mat_idx=0)

        def ear_col(co, n, t, mi, s=side):
            if t > 0.62 and n.y < 0.25:
                return (0.08, 0.07, 0.07)  # iconic jet-black outer ear tips
            if n.y > 0.35 and t < 0.72:
                return (0.95, 0.90, 0.82)  # pale inner ear fluff
            return (0.88, 0.35, 0.11)

        create_multi_mat_mesh(sname, bm, [fur_mat], color_fn=ear_col, pivot=(side * 0.08, 0.41, 0.71), parent=head)

    # --- Expressive Golden-Amber Fox Eyes ---
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.072, 0.535, 0.652), (0.021, 0.022, 0.019), segs=12, rings=8, mat_idx=0)
        create_multi_mat_mesh(sname, bm, [eye_mat], base_color=(0.98, 0.78, 0.18), pivot=(side * 0.072, 0.535, 0.652), parent=head)

    # --- Lush Layered Bushy Fox Tail ---
    bm = bmesh.new()
    add_lofted_chain(
        bm,
        [
            ((0, -0.34, 0.44), 0.058, 0.058),
            ((0, -0.48, 0.40), 0.115, 0.110),
            ((0, -0.66, 0.35), 0.138, 0.128),
            ((0, -0.84, 0.33), 0.105, 0.098),
            ((0, -0.96, 0.35), 0.052, 0.048),
            ((0, -1.03, 0.37), 0.014, 0.014),
        ],
        segs=16,
        mat_idx=0,
    )
    # Fluffy fur tufts along tail silhouette
    add_ellipsoid(bm, (0, -0.64, 0.36), (0.142, 0.16, 0.125), segs=12, rings=8, mat_idx=0, noise_amp=0.10, seed=3.1)

    def tail_col(co, n, t, mi):
        fur_var = 0.04 * smooth_noise(co.x * 3.5, co.y * 3.5, co.z * 3.5)
        if co.y < -0.80:
            return (0.98, 0.96, 0.91)  # bright fluffy white tip
        if co.y > -0.45 and n.z > 0.3:
            return (0.72 + fur_var, 0.25, 0.09)  # rich dark-russet upper tail base
        return (0.88 + fur_var, 0.36 + fur_var * 0.4, 0.11)

    create_multi_mat_mesh("tail", bm, [fur_mat], color_fn=tail_col, pivot=(0, -0.34, 0.44), parent=body)

    # --- 4 Articulated Legs with dark stockings & sculpted paws grounded at z=0 ---
    leg_defs = [
        ("leg_fl", -0.10, 0.20, True),
        ("leg_fr", 0.10, 0.20, True),
        ("leg_bl", -0.10, -0.24, False),
        ("leg_br", 0.10, -0.24, False),
    ]
    for lname, lx, ly, is_front in leg_defs:
        bm = bmesh.new()
        knee_y = ly - 0.025 if is_front else ly - 0.045
        ankle_y = ly - 0.01 if is_front else ly - 0.055
        add_lofted_chain(
            bm,
            [
                ((lx, ly, 0.41), 0.058, 0.062),
                ((lx, knee_y, 0.24), 0.040, 0.044),
                ((lx, ankle_y, 0.12), 0.028, 0.030),
                ((lx, ly + 0.005, 0.032), 0.025, 0.026),
            ],
            segs=12,
            mat_idx=0,
        )
        # Sculpted paw & toes grounded at z=0
        add_ellipsoid(bm, (lx, ly + 0.035, 0.026), (0.034, 0.048, 0.026), segs=10, rings=6, mat_idx=0)
        for tx in (-0.014, 0.0, 0.014):
            add_ellipsoid(bm, (lx + tx, ly + 0.072, 0.016), (0.011, 0.018, 0.014), segs=6, rings=5, mat_idx=1)

        def leg_col(co, n, t, mi):
            if mi == 1:
                return (0.14, 0.12, 0.12)
            if co.z < 0.21:
                return (0.10, 0.09, 0.09)  # jet-black fox stockings
            return (0.87, 0.35, 0.11)

        create_multi_mat_mesh(lname, bm, [fur_mat, claw_mat], color_fn=leg_col, pivot=(lx, ly, 0.40), parent=body)

    export_glb(os.path.join(OUT_DIR, "fox.glb"))


# =========================================================
# 2. HUMAN SCOUT (Detailed Wilderness Explorer: Jacket, Scarf, Backpack, Straps, Boots, Goggles)
# =========================================================
def build_human_scout():
    clear_scene()
    cloth_mat = make_mat("ScoutCloth", roughness=0.84, metallic=0.0)
    leather_mat = make_mat("ScoutLeather", roughness=0.46, metallic=0.05)
    brass_mat = make_mat("ScoutBrass", roughness=0.26, metallic=0.88)
    skin_mat = make_mat("ScoutSkin", roughness=0.60, metallic=0.0)
    visor_mat = make_mat("ScoutVisor", roughness=0.08, metallic=0.25, coat_weight=0.9)
    eye_mat = make_mat("ScoutEye", roughness=0.12, metallic=0.0, emission=(0.30, 0.92, 0.85), emission_strength=0.14)

    root = bpy.data.objects.new("HumanRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Hips / Pelvis + Utility Belt + Brass Buckle + Side Pouch ---
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0, 0.90), (0.165, 0.118, 0.115), segs=16, rings=10, mat_idx=0)
    # Rugged leather belt
    add_tapered_limb(bm, (0, 0, 0.945), (0, 0, 1.015), 0.168, 0.168, segs=16, mat_idx=1, sx=1.0, sy=0.76)
    # Brass belt buckle
    add_box(bm, (0, 0.132, 0.98), (0.062, 0.022, 0.052), bevel=0.005, mat_idx=2)
    # Leather field pouch on right hip & canteen on left hip
    add_box(bm, (0.175, 0.01, 0.93), (0.055, 0.095, 0.105), bevel=0.012, mat_idx=1)
    add_ellipsoid(bm, (-0.175, -0.02, 0.92), (0.042, 0.055, 0.068), segs=10, rings=8, mat_idx=2)

    def hips_col(co, n, t, mi):
        if mi == 2:
            return (0.82, 0.66, 0.32)  # brushed brass
        if mi == 1:
            return (0.34, 0.21, 0.12)  # saddle leather
        return (0.25, 0.24, 0.20)  # rugged field trousers

    hips = create_multi_mat_mesh("hips", bm, [cloth_mat, leather_mat, brass_mat], color_fn=hips_col, pivot=(0, 0, 0.92), parent=root)

    # --- Torso (Layered Wilderness Jacket, Lapels, Cross-Chest Strap, Scarf, Detailed Backpack + Bedroll) ---
    bm = bmesh.new()
    # Athletic tapered torso
    add_lofted_chain(
        bm,
        [
            ((0, 0, 0.97), 0.155, 0.110),
            ((0, 0.005, 1.15), 0.170, 0.120),
            ((0, 0.010, 1.34), 0.205, 0.132),
            ((0, 0.0, 1.44), 0.185, 0.118),
        ],
        segs=18,
        mat_idx=0,
    )
    # Jacket hem flare
    add_tapered_limb(bm, (0, 0, 0.87), (0, 0, 0.99), 0.182, 0.165, segs=16, mat_idx=0, sx=1.0, sy=0.75)
    # Structured shoulder pads / yoke
    add_ellipsoid(bm, (0, 0, 1.41), (0.245, 0.132, 0.075), segs=14, rings=8, mat_idx=0)
    # Layered terracotta explorer scarf & trailing tail
    add_ellipsoid(bm, (0, 0.015, 1.475), (0.145, 0.138, 0.062), segs=16, rings=8, mat_idx=0, noise_amp=0.05, seed=1.1)
    add_box(bm, (0.07, 0.135, 1.35), (0.065, 0.025, 0.17), bevel=0.008, mat_idx=0, rot_euler=(0.1, 0, -0.15))
    # Leather shoulder pack straps across chest + brass D-rings
    for sx in (-0.11, 0.11):
        add_box(bm, (sx, 0.125, 1.24), (0.036, 0.024, 0.34), bevel=0.006, mat_idx=1)
        add_box(bm, (sx, 0.140, 1.28), (0.042, 0.018, 0.026), bevel=0.003, mat_idx=2)
    # Cross-chest sternum strap
    add_box(bm, (0, 0.134, 1.28), (0.23, 0.020, 0.026), bevel=0.004, mat_idx=1)
    # Detailed expedition leather backpack
    add_box(bm, (0, -0.19, 1.22), (0.29, 0.16, 0.35), bevel=0.035, mat_idx=1)
    # Top flap & side pockets on pack
    add_box(bm, (0, -0.22, 1.34), (0.28, 0.14, 0.08), bevel=0.02, mat_idx=1)
    for sx in (-0.15, 0.15):
        add_box(bm, (sx, -0.20, 1.15), (0.06, 0.11, 0.15), bevel=0.015, mat_idx=1)
    # Brass buckles on backpack flap
    for sx in (-0.08, 0.08):
        add_box(bm, (sx, -0.28, 1.24), (0.028, 0.018, 0.038), bevel=0.004, mat_idx=2)
    # Canvas rolled bedroll strapped on top of pack
    add_tapered_limb(bm, (-0.175, -0.19, 1.43), (0.175, -0.19, 1.43), 0.062, 0.062, segs=14, mat_idx=0)
    for sx in (-0.10, 0.10):
        add_tapered_limb(bm, (sx - 0.014, -0.19, 1.43), (sx + 0.014, -0.19, 1.43), 0.066, 0.066, segs=12, mat_idx=1)

    def torso_col(co, n, t, mi):
        if mi == 2:
            return (0.84, 0.68, 0.34)  # brass hardware
        if mi == 1:
            return (0.42, 0.26, 0.14)  # warm distressed leather pack & straps
        if co.y < -0.12 and co.z > 1.36:
            return (0.76, 0.68, 0.48)  # woven canvas bedroll
        if co.z > 1.43 or (co.y > 0.11 and co.x > 0.02 and co.z > 1.24):
            return (0.72, 0.30, 0.16)  # warm terracotta scarf
        # Forest ranger jacket with subtle darker shoulder yoke
        if co.z > 1.35:
            return (0.19, 0.36, 0.27)
        return (0.24, 0.45, 0.33)

    torso = create_multi_mat_mesh("torso", bm, [cloth_mat, leather_mat, brass_mat], color_fn=torso_col, pivot=(0, 0, 0.98), parent=hips)

    # --- Head (Sculpted face, nose, jaw, layered explorer hair + forehead expedition goggles!) ---
    bm = bmesh.new()
    # Neck
    add_tapered_limb(bm, (0, 0, 1.47), (0, 0, 1.565), 0.056, 0.052, segs=12, mat_idx=3)
    # Cranium & jaw
    add_ellipsoid(bm, (0, 0.01, 1.655), (0.098, 0.110, 0.122), segs=18, rings=12, mat_idx=3)
    add_ellipsoid(bm, (0, 0.032, 1.595), (0.072, 0.082, 0.065), segs=12, rings=8, mat_idx=3)
    # Nose & Ears
    add_ellipsoid(bm, (0, 0.120, 1.645), (0.016, 0.022, 0.024), segs=8, rings=6, mat_idx=3)
    for sx in (-1, 1):
        add_ellipsoid(bm, (sx * 0.100, 0.005, 1.645), (0.018, 0.024, 0.032), segs=8, rings=6, mat_idx=3)
    # Layered styled hair (back & windswept crown)
    add_ellipsoid(bm, (0, -0.022, 1.695), (0.110, 0.120, 0.105), segs=16, rings=10, mat_idx=0, noise_amp=0.05, seed=2.2)
    add_ellipsoid(bm, (0, -0.045, 1.625), (0.102, 0.092, 0.085), segs=12, rings=8, mat_idx=0)
    # Explorer goggles resting on forehead (leather strap + brass frames + tinted lenses)
    add_tapered_limb(bm, (0, -0.005, 1.710), (0, -0.005, 1.738), 0.116, 0.116, segs=18, mat_idx=1, sx=0.98, sy=1.08)
    for sx in (-0.044, 0.044):
        add_tapered_limb(bm, (sx, 0.095, 1.724), (sx, 0.126, 1.724), 0.031, 0.031, segs=14, mat_idx=2)
        add_ellipsoid(bm, (sx, 0.125, 1.724), (0.025, 0.010, 0.025), segs=12, rings=8, mat_idx=4)

    def head_col(co, n, t, mi):
        if mi == 4:
            return (0.16, 0.42, 0.48)  # teal-tinted optical glass lens
        if mi == 2:
            return (0.82, 0.65, 0.30)  # brass goggle rims
        if mi == 1:
            return (0.30, 0.18, 0.11)  # leather goggle strap
        if mi == 0:
            return (0.20, 0.13, 0.09)  # rich dark chestnut hair
        return (0.87, 0.69, 0.56)  # warm skin tone

    head = create_multi_mat_mesh(
        "head", bm, [cloth_mat, leather_mat, brass_mat, skin_mat, visor_mat], color_fn=head_col, pivot=(0, 0, 1.50), parent=torso
    )

    # --- Eyes ---
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.038, 0.104, 1.662), (0.014, 0.012, 0.012), segs=10, rings=6, mat_idx=0)
        create_multi_mat_mesh(sname, bm, [eye_mat], base_color=(0.30, 0.78, 0.80), pivot=(side * 0.038, 0.104, 1.662), parent=head)

    # --- Arms (Rolled jacket sleeves, leather bracers with brass studs, fingerless gloves) ---
    for side, sname in [(-1, "arm_l"), (1, "arm_r")]:
        bm = bmesh.new()
        sx = side * 0.24
        # Upper sleeve
        add_tapered_limb(bm, (sx, 0, 1.40), (sx + side * 0.03, 0, 1.13), 0.060, 0.048, segs=12, mat_idx=0)
        # Elbow cuff
        add_ellipsoid(bm, (sx + side * 0.03, 0, 1.13), (0.052, 0.052, 0.038), segs=10, rings=6, mat_idx=0)
        # Forearm leather bracer
        add_tapered_limb(bm, (sx + side * 0.03, 0, 1.12), (sx + side * 0.04, 0.04, 0.90), 0.048, 0.037, segs=12, mat_idx=1)
        # Brass buckle band on bracer
        add_tapered_limb(bm, (sx + side * 0.035, 0.02, 1.01), (sx + side * 0.037, 0.025, 0.99), 0.046, 0.045, segs=10, mat_idx=2)
        # Hand / glove
        add_ellipsoid(bm, (sx + side * 0.04, 0.05, 0.855), (0.036, 0.042, 0.050), segs=10, rings=8, mat_idx=3)

        def arm_col(co, n, t, mi):
            if mi == 3:
                return (0.85, 0.67, 0.55)  # hand
            if mi == 2:
                return (0.82, 0.66, 0.32)  # brass stud
            if mi == 1:
                return (0.38, 0.23, 0.13)  # leather bracer
            return (0.24, 0.44, 0.32)  # jacket sleeve

        create_multi_mat_mesh(sname, bm, [cloth_mat, leather_mat, brass_mat, skin_mat], color_fn=arm_col, pivot=(sx, 0, 1.40), parent=torso)

    # --- Legs (Rugged trousers, knee patches, laced wilderness leather boots grounded at z=0) ---
    for side, sname in [(-1, "leg_l"), (1, "leg_r")]:
        bm = bmesh.new()
        lx = side * 0.105
        # Thigh
        add_tapered_limb(bm, (lx, 0, 0.88), (lx, 0.01, 0.47), 0.080, 0.060, segs=14, mat_idx=0)
        # Leather knee guard
        add_ellipsoid(bm, (lx, 0.048, 0.48), (0.050, 0.026, 0.056), segs=10, rings=6, mat_idx=1)
        # Upper shin trouser
        add_tapered_limb(bm, (lx, 0.01, 0.47), (lx, 0.005, 0.30), 0.060, 0.056, segs=12, mat_idx=0)
        # Leather boot cuff & shaft
        add_tapered_limb(bm, (lx, 0.005, 0.32), (lx, 0.0, 0.05), 0.062, 0.050, segs=14, mat_idx=1)
        # Boot toe & sole grounded cleanly at z=0
        add_ellipsoid(bm, (lx, 0.055, 0.048), (0.054, 0.115, 0.046), segs=12, rings=8, mat_idx=1)
        add_box(bm, (lx, 0.048, 0.014), (0.106, 0.225, 0.028), bevel=0.006, mat_idx=1)

        def leg_col(co, n, t, mi):
            if mi == 1:
                if co.z < 0.03:
                    return (0.14, 0.11, 0.09)  # dark rubberized boot sole
                return (0.31, 0.19, 0.11)  # worn leather boot & knee patch
            return (0.28, 0.26, 0.21)  # rugged canvas trousers

        create_multi_mat_mesh(sname, bm, [cloth_mat, leather_mat], color_fn=leg_col, pivot=(lx, 0, 0.88), parent=hips)

    export_glb(os.path.join(OUT_DIR, "human_scout.glb"))


# =========================================================
# 3. ANCIENT STONEBACK (Cracked Granite PBR Plates, Lush Moss Caps, Glowing Rune Veins, Imposing Silhouette)
# =========================================================
def build_stoneback():
    clear_scene()
    stone_mat = make_mat(
        "StonebackGranite",
        roughness=0.88,
        metallic=0.04,
        use_vcol=True,
    )
    moss_mat = make_mat(
        "StonebackMoss",
        roughness=0.84,
        metallic=0.0,
        use_vcol=True,
    )
    rune_mat = make_mat(
        "StonebackRune",
        roughness=0.14,
        metallic=0.15,
        emission=(0.18, 0.96, 0.88),
        emission_strength=2.3,
        coat_weight=0.7,
    )

    root = bpy.data.objects.new("StonebackRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Massive Armored Torso + Overlapping Faceted Stone Plates + Moss Cushions ---
    bm = bmesh.new()
    # Core hulking chest & haunches
    add_icosphere(bm, (0, 0.16, 1.46), (0.82, 0.76, 0.66), subdivisions=2, mat_idx=0, noise_amp=0.10, seed=1.0)
    add_icosphere(bm, (0, -0.38, 1.28), (0.64, 0.56, 0.52), subdivisions=2, mat_idx=0, noise_amp=0.10, seed=2.3)
    # Layered jagged dorsal boulder armor plates (imposing silhouette!)
    plate_defs = [
        ((0, 0.42, 2.04), (0.60, 0.36, 0.30), 3.1),
        ((0, -0.02, 2.22), (0.72, 0.44, 0.36), 4.7),
        ((0, -0.46, 1.98), (0.56, 0.36, 0.28), 5.9),
        ((-0.56, 0.14, 1.88), (0.34, 0.40, 0.26), 6.4),
        ((0.56, 0.14, 1.88), (0.34, 0.40, 0.26), 7.2),
        # Chest armor monolith plate
        ((0, 0.78, 1.38), (0.52, 0.24, 0.42), 8.5),
    ]
    for center, rad, seed in plate_defs:
        add_icosphere(bm, center, rad, subdivisions=2, mat_idx=0, noise_amp=0.18, seed=seed)

    # Lush emerald moss blankets clinging to upper back & shoulder shelves (mat_idx=1)
    moss_defs = [
        ((0, 0.35, 2.24), (0.52, 0.28, 0.13), 1.4),
        ((0, -0.04, 2.46), (0.62, 0.34, 0.15), 2.8),
        ((0, -0.45, 2.18), (0.48, 0.28, 0.12), 4.1),
        ((-0.58, 0.16, 2.06), (0.28, 0.30, 0.11), 5.5),
        ((0.58, 0.16, 2.06), (0.28, 0.30, 0.11), 6.2),
    ]
    for center, rad, seed in moss_defs:
        add_icosphere(bm, center, rad, subdivisions=2, mat_idx=1, noise_amp=0.22, seed=seed)

    def stone_col(co, n, t, mi):
        if mi == 1:
            return (0.42 + 0.18 * max(0.0, n.z), 0.78 + 0.16 * max(0.0, n.z), 0.44)
        # Subtle granite tonal contrast (lighter sunlit plates, darker slate crevices)
        tone = 0.62 + 0.26 * max(0.0, n.z) + 0.08 * smooth_noise(co.x * 2.0, co.y * 2.0, co.z * 2.0)
        return (tone * 0.96, tone * 1.0, tone * 0.98)

    body = create_multi_mat_mesh("body", bm, [stone_mat, moss_mat], color_fn=stone_col, pivot=(0, 0, 1.35), parent=root, smooth=False)

    # --- Glowing Rune Plates & Inlaid Energy Veins across Back, Shoulders & Chest ---
    bm = bmesh.new()
    # Dorsal crystal-rune spires
    for ry, rz, sx, sy, sz in [
        (0.45, 2.14, 0.12, 0.10, 0.22),
        (0.02, 2.38, 0.15, 0.12, 0.28),
        (-0.40, 2.16, 0.11, 0.10, 0.20),
    ]:
        add_tapered_limb(bm, (0, ry, rz - sz * 0.6), (0, ry, rz + sz), sx, 0.02, segs=6, mat_idx=0)
    # Chest ancient rune sigil (diamond + vertical energy vein)
    add_box(bm, (0, 0.94, 1.44), (0.22, 0.08, 0.22), bevel=0.015, mat_idx=0, rot_euler=(0, math.pi * 0.25, 0))
    add_tapered_limb(bm, (0, 0.94, 1.15), (0, 0.94, 1.72), 0.035, 0.035, segs=6, mat_idx=0)
    # Glowing energy veins branching across flanks
    for side in (-1, 1):
        add_tapered_limb(bm, (side * 0.42, 0.62, 1.54), (side * 0.74, 0.22, 1.76), 0.042, 0.028, segs=6, mat_idx=0)
        add_tapered_limb(bm, (side * 0.74, 0.22, 1.76), (side * 0.52, -0.34, 1.66), 0.032, 0.022, segs=6, mat_idx=0)
    create_multi_mat_mesh("rune_plates", bm, [rune_mat], base_color=(0.30, 1.0, 0.92), pivot=(0, 0, 1.35), parent=body, smooth=False)

    # --- Heavy Horned Stone Head + Carved Jaw + Mossy Crown ---
    bm = bmesh.new()
    add_icosphere(bm, (0, 0.94, 1.58), (0.38, 0.42, 0.34), subdivisions=2, mat_idx=0, noise_amp=0.12, seed=3.3)
    # Heavy granite brow ridge
    add_box(bm, (0, 1.18, 1.74), (0.68, 0.26, 0.16), bevel=0.04, mat_idx=0)
    # Armored lower jaw
    add_box(bm, (0, 1.08, 1.34), (0.48, 0.34, 0.18), bevel=0.04, mat_idx=0)
    # Curved ancient stone horns / tusks
    for side in (-1, 1):
        add_tapered_limb(bm, (side * 0.26, 1.04, 1.44), (side * 0.40, 1.36, 1.58), 0.088, 0.042, segs=8, mat_idx=0)
        add_tapered_limb(bm, (side * 0.40, 1.36, 1.58), (side * 0.38, 1.48, 1.74), 0.042, 0.014, segs=8, mat_idx=0)
    # Moss tuft on head crown
    add_icosphere(bm, (0, 0.94, 1.88), (0.28, 0.26, 0.10), subdivisions=1, mat_idx=1, noise_amp=0.2, seed=4.4)
    head = create_multi_mat_mesh("head", bm, [stone_mat, moss_mat], color_fn=stone_col, pivot=(0, 0.72, 1.55), parent=body, smooth=False)

    # --- Glowing Ancient Guardian Eyes ---
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.165, 1.28, 1.635), (0.060, 0.042, 0.036), segs=10, rings=6, mat_idx=0)
        create_multi_mat_mesh(sname, bm, [rune_mat], base_color=(0.32, 1.0, 0.92), pivot=(side * 0.165, 1.28, 1.635), parent=head)

    # --- Massive Front Knuckle-Walking Pillar Arms with Gauntlet Plates & Mossy Pauldrons (grounded at z=0) ---
    for side, sname in [(-1, "arm_l"), (1, "arm_r")]:
        bm = bmesh.new()
        ax = side * 0.84
        # Massive boulder pauldron
        add_icosphere(bm, (ax, 0.34, 1.56), (0.38, 0.38, 0.34), subdivisions=2, mat_idx=0, noise_amp=0.16, seed=side * 2.1)
        add_icosphere(bm, (ax, 0.34, 1.84), (0.26, 0.26, 0.10), subdivisions=1, mat_idx=1, noise_amp=0.22, seed=side * 3.1)
        # Upper pillar arm
        add_tapered_limb(bm, (ax, 0.35, 1.46), (ax + side * 0.09, 0.45, 0.72), 0.27, 0.22, segs=10, mat_idx=0)
        # Massive stone gauntlet forearm
        add_tapered_limb(bm, (ax + side * 0.09, 0.45, 0.74), (ax + side * 0.06, 0.54, 0.12), 0.25, 0.31, segs=10, mat_idx=0)
        # Knuckle armor ridges & grounded fist at z=0
        add_icosphere(bm, (ax + side * 0.06, 0.58, 0.14), (0.30, 0.32, 0.14), subdivisions=2, mat_idx=0, noise_amp=0.12, seed=side * 4.2)
        # Glowing rune inlay on forearm
        add_box(bm, (ax + side * 0.28, 0.50, 0.48), (0.05, 0.10, 0.28), bevel=0.01, mat_idx=2)
        create_multi_mat_mesh(sname, bm, [stone_mat, moss_mat, rune_mat], color_fn=stone_col, pivot=(ax, 0.35, 1.50), parent=body, smooth=False)

    # --- Sturdy Pillar Hind Legs (grounded at z=0) ---
    for side, sname in [(-1, "leg_l"), (1, "leg_r")]:
        bm = bmesh.new()
        lx = side * 0.56
        add_icosphere(bm, (lx, -0.45, 1.12), (0.28, 0.28, 0.26), subdivisions=1, mat_idx=0, noise_amp=0.14, seed=side * 5.0)
        add_tapered_limb(bm, (lx, -0.45, 1.12), (lx, -0.48, 0.52), 0.25, 0.21, segs=10, mat_idx=0)
        add_tapered_limb(bm, (lx, -0.48, 0.52), (lx, -0.42, 0.09), 0.21, 0.25, segs=10, mat_idx=0)
        add_icosphere(bm, (lx, -0.37, 0.10), (0.25, 0.28, 0.10), subdivisions=1, mat_idx=0, noise_amp=0.10, seed=side * 6.0)
        create_multi_mat_mesh(sname, bm, [stone_mat], color_fn=stone_col, pivot=(lx, -0.45, 1.12), parent=body, smooth=False)

    export_glb(os.path.join(OUT_DIR, "stoneback.glb"))


# =========================================================
# 4. GOLDEN FALCON (Bird: Layered Wing Feathers, Fanned Tail, Hooked Beak, Talons, Natural Plumage)
# =========================================================
def build_bird():
    clear_scene()
    feather_mat = make_mat("BirdPlumage", roughness=0.68, metallic=0.04)
    beak_mat = make_mat("BirdBeak", roughness=0.24, metallic=0.08, coat_weight=0.4)
    talon_mat = make_mat("BirdTalon", roughness=0.32, metallic=0.08)
    eye_mat = make_mat("BirdEye", roughness=0.08, metallic=0.05, emission=(0.30, 0.95, 0.85), emission_strength=0.18, coat_weight=0.9)

    root = bpy.data.objects.new("BirdRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Sleek Aerodynamic Torso + Feathered Thighs + Sculpted Talons grounded at z=0 ---
    bm = bmesh.new()
    add_lofted_chain(
        bm,
        [
            ((0, -0.24, 0.29), 0.058, 0.052),
            ((0, -0.08, 0.30), 0.115, 0.105),
            ((0, 0.08, 0.32), 0.132, 0.125),
            ((0, 0.21, 0.36), 0.098, 0.098),
            ((0, 0.27, 0.39), 0.068, 0.068),
        ],
        segs=16,
        mat_idx=0,
    )
    # Feathered drumsticks & golden scaled legs + curved dark talons reaching z=0
    for sx in (-0.062, 0.062):
        add_ellipsoid(bm, (sx, 0.02, 0.21), (0.042, 0.050, 0.065), segs=10, rings=6, mat_idx=0)
        add_tapered_limb(bm, (sx, 0.01, 0.17), (sx, 0.00, 0.036), 0.020, 0.013, segs=8, mat_idx=1)
        # 3 forward toes + 1 rear hallux + curved dark claws grounded at z=0
        for ang, length in [(-0.42, 0.085), (0.0, 0.098), (0.42, 0.085), (math.pi, 0.068)]:
            tx = sx + math.sin(ang) * length
            ty = math.cos(ang) * length
            add_tapered_limb(bm, (sx, 0.0, 0.032), (tx, ty, 0.012), 0.011, 0.006, segs=6, mat_idx=1)
            add_tapered_limb(bm, (tx, ty, 0.012), (tx + math.sin(ang) * 0.024, ty + math.cos(ang) * 0.024, 0.002), 0.006, 0.002, segs=5, mat_idx=2)

    def bird_body_col(co, n, t, mi):
        if mi == 2:
            return (0.10, 0.09, 0.09)  # sharp dark claws
        if mi == 1:
            return (0.90, 0.68, 0.18)  # golden legs & toes
        # Speckled cream-gold breast vs rich chestnut-golden mantle
        speckle = 0.08 * math.sin(co.x * 42.0 + co.y * 38.0) * math.cos(co.z * 34.0)
        if co.z < 0.30 and n.z < 0.25:
            return (0.92 + speckle, 0.85 + speckle, 0.70 + speckle * 0.8)
        return (0.46 + speckle * 0.5, 0.28 + speckle * 0.3, 0.14)

    body = create_multi_mat_mesh("body", bm, [feather_mat, beak_mat, talon_mat], color_fn=bird_body_col, pivot=(0, 0, 0.30), parent=root)

    # --- Raptor Head, Crown Crest, Fierce Brow & Hooked Beak ---
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.32, 0.41), (0.080, 0.105, 0.078), segs=16, rings=10, mat_idx=0)
    # Fierce supraorbital brow ridges
    for sx in (-1, 1):
        add_box(bm, (sx * 0.055, 0.36, 0.442), (0.036, 0.060, 0.018), bevel=0.005, mat_idx=0, rot_euler=(0.15, sx * 0.2, 0))
    # Swept crown crest feathers
    for ci in range(3):
        add_tapered_limb(bm, (0, 0.31 - ci * 0.025, 0.465), (0, 0.19 - ci * 0.02, 0.485 - ci * 0.015), 0.036 - ci * 0.006, 0.008, segs=8, mat_idx=0)
    # Golden cere (beak base) + curved hooked raptor beak (2-segment curve)
    add_ellipsoid(bm, (0, 0.405, 0.412), (0.034, 0.026, 0.028), segs=10, rings=6, mat_idx=1)
    add_tapered_limb(bm, (0, 0.415, 0.410), (0, 0.495, 0.398), 0.032, 0.018, segs=10, mat_idx=1)
    add_tapered_limb(bm, (0, 0.490, 0.400), (0, 0.532, 0.358), 0.018, 0.004, segs=8, mat_idx=2)
    # Lower mandible
    add_tapered_limb(bm, (0, 0.40, 0.382), (0, 0.475, 0.382), 0.024, 0.008, segs=8, mat_idx=1)

    def bird_head_col(co, n, t, mi):
        if mi == 2:
            return (0.14, 0.13, 0.14)  # dark gunmetal hooked beak tip
        if mi == 1:
            return (0.94, 0.72, 0.16)  # golden-amber cere & upper beak
        if co.z > 0.42:
            return (0.34, 0.20, 0.10)  # dark falcon hood/crown
        if abs(co.x) > 0.055 and co.y > 0.31 and co.z < 0.40:
            return (0.28, 0.17, 0.10)  # iconic falcon malar stripe
        return (0.94, 0.89, 0.78)  # pale cream cheeks

    head = create_multi_mat_mesh("head", bm, [feather_mat, beak_mat, talon_mat], color_fn=bird_head_col, pivot=(0, 0.24, 0.37), parent=body)

    # --- Glowing Golden Predator Eyes ---
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.062, 0.355, 0.418), (0.017, 0.018, 0.017), segs=10, rings=6, mat_idx=0)
        create_multi_mat_mesh(sname, bm, [eye_mat], base_color=(1.0, 0.80, 0.16), pivot=(side * 0.062, 0.355, 0.418), parent=head)

    # --- Layered 7-Feather Fanned Tail with Barred Markings ---
    bm = bmesh.new()
    for i in range(-3, 4):
        ang = i * 0.115
        f_len = 0.42 - abs(i) * 0.022
        tx = math.sin(ang) * f_len
        ty = -0.20 - math.cos(ang) * f_len
        tz = 0.285 - abs(i) * 0.004
        # Flat wide sculpted feather vane
        add_tapered_limb(bm, (i * 0.016, -0.20, 0.295), (tx, ty, tz), 0.030, 0.038, segs=6, mat_idx=0, sx=1.4, sy=0.22)

    def tail_col(co, n, t, mi):
        # Barred raptor tail bands + dark terminal band + pale edge
        if co.y < -0.56:
            return (0.90, 0.84, 0.70)  # pale tail tip trim
        if co.y < -0.47:
            return (0.18, 0.12, 0.09)  # bold dark subterminal band
        band = 0.5 + 0.5 * math.sin(co.y * 34.0)
        return (0.42 + 0.28 * band, 0.25 + 0.18 * band, 0.13 + 0.08 * band)

    create_multi_mat_mesh("tail", bm, [feather_mat], color_fn=tail_col, pivot=(0, -0.20, 0.30), parent=body)

    # --- Sculpted Layered Wings (Coverts + Secondary Feathers + Swept Slotted Primary Feathers) ---
    for side, wname in [(-1, "wing_l"), (1, "wing_r")]:
        bm = bmesh.new()
        sx = side * 0.10
        # Muscular leading-edge wing arm & covert airfoil
        add_lofted_chain(
            bm,
            [
                ((side * 0.10, 0.08, 0.35), 0.065, 0.045),
                ((side * 0.32, 0.12, 0.36), 0.095, 0.034),
                ((side * 0.56, 0.09, 0.365), 0.078, 0.024),
                ((side * 0.78, 0.03, 0.355), 0.042, 0.014),
            ],
            segs=12,
            mat_idx=0,
        )
        # 7 overlapping secondary flight feathers (trailing inner wing)
        for si in range(7):
            u = si / 6.0
            bx = side * (0.14 + u * 0.44)
            by = 0.09 - u * 0.02
            flen = 0.26 - abs(u - 0.4) * 0.05
            add_tapered_limb(
                bm,
                (bx, by, 0.352),
                (bx + side * 0.04, by - flen, 0.342),
                0.036,
                0.028,
                segs=6,
                mat_idx=0,
                sx=1.35,
                sy=0.20,
            )
        # 6 long swept slotted primary flight feathers (outer wing tip silhouette!)
        for pi in range(6):
            u = pi / 5.0
            bx = side * (0.56 + u * 0.22)
            by = 0.08 - u * 0.06
            ex = side * (1.06 - u * 0.16)
            ey = 0.06 - u * 0.26
            ez = 0.365 - u * 0.020
            add_tapered_limb(
                bm,
                (bx, by, 0.356),
                (ex, ey, ez),
                0.028,
                0.009,
                segs=6,
                mat_idx=0,
                sx=1.35,
                sy=0.18,
            )

        def wing_col(co, n, t, mi):
            dist_x = abs(co.x)
            # Dark espresso flight feather tips
            if dist_x > 0.72 or co.y < -0.10:
                return (0.19, 0.13, 0.09)
            # Warm pale barred underwing
            if n.z < -0.2:
                bar = 0.5 + 0.5 * math.sin(dist_x * 26.0)
                return (0.86 - 0.12 * bar, 0.78 - 0.12 * bar, 0.62 - 0.10 * bar)
            # Golden-chestnut upper covert plumage with sunlit golden shoulder highlight
            gold = max(0.0, 1.0 - dist_x / 0.55)
            return (0.56 + 0.20 * gold, 0.35 + 0.15 * gold, 0.16 + 0.04 * gold)

        create_multi_mat_mesh(wname, bm, [feather_mat], color_fn=wing_col, pivot=(sx, 0.06, 0.34), parent=body)

    export_glb(os.path.join(OUT_DIR, "bird.glb"))


# =========================================================
# 5. VALLEY ROVER (Car: Metallic Paint, Reflective Tinted Glass, Suspension, Knobby Tires, Crisp Lights)
# =========================================================
def build_car():
    clear_scene()
    paint_mat = make_mat("RoverPaint", roughness=0.22, metallic=0.58, coat_weight=0.85, coat_roughness=0.08)
    trim_mat = make_mat("RoverTrim", roughness=0.68, metallic=0.16)
    glass_mat = make_mat("RoverGlass", roughness=0.05, metallic=0.18, coat_weight=1.0, coat_roughness=0.03)
    chrome_mat = make_mat("RoverChrome", roughness=0.18, metallic=0.92)
    crate_mat = make_mat("RoverCrate", roughness=0.62, metallic=0.08)

    tire_mat = make_mat("RoverTire", roughness=0.86, metallic=0.04)
    rim_mat = make_mat("RoverAlloyRim", roughness=0.24, metallic=0.88)
    brake_mat = make_mat("RoverBrakeDisc", roughness=0.35, metallic=0.78)

    headlight_mat = make_mat("RoverHeadlight", roughness=0.10, metallic=0.1, emission=(1.0, 0.96, 0.84), emission_strength=0.45, coat_weight=0.9)
    brakelight_mat = make_mat("RoverBrakelight", roughness=0.14, metallic=0.1, emission=(0.98, 0.10, 0.06), emission_strength=0.35, coat_weight=0.8)

    root = bpy.data.objects.new("CarRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Chassis (pivot at z=0.65) ---
    # Materials: 0=paint, 1=trim, 2=glass, 3=chrome, 4=crate
    bm = bmesh.new()

    # Underbody skid pan & axles/suspension struts (trim + chrome springs)
    add_box(bm, (0, 0.0, 0.48), (1.46, 3.65, 0.22), bevel=0.04, mat_idx=1)
    for ay in (1.26, -1.24):
        add_tapered_limb(bm, (-0.82, ay, 0.38), (0.82, ay, 0.38), 0.055, 0.055, segs=10, mat_idx=1)
        for sx in (-0.64, 0.64):
            add_tapered_limb(bm, (sx, ay, 0.38), (sx, ay, 0.72), 0.048, 0.048, segs=10, mat_idx=3)

    # Lower metallic rocker panels & side steps
    add_box(bm, (0, 0.0, 0.62), (1.76, 3.82, 0.26), bevel=0.05, mat_idx=0)
    for sx in (-0.92, 0.92):
        add_box(bm, (sx, 0.0, 0.44), (0.14, 1.65, 0.06), bevel=0.015, mat_idx=1)

    # Sculpted Hood with central power dome (front +Y)
    add_box(bm, (0, 1.24, 0.88), (1.68, 1.38, 0.32), bevel=0.07, mat_idx=0)
    add_box(bm, (0, 1.22, 1.04), (0.94, 1.12, 0.08), bevel=0.03, mat_idx=0)
    # Main mid-body beltline
    add_box(bm, (0, -0.45, 0.90), (1.74, 2.26, 0.42), bevel=0.06, mat_idx=0)
    # Cream safari roof cap + A/B/C pillars
    add_box(bm, (0, -0.42, 1.60), (1.50, 1.88, 0.11), bevel=0.05, mat_idx=0)
    # Corner cabin pillars
    pillar_coords = [
        ((-0.68, 0.56, 1.06), (-0.64, 0.42, 1.58)),
        ((0.68, 0.56, 1.06), (0.64, 0.42, 1.58)),
        ((-0.72, -0.28, 1.08), (-0.68, -0.28, 1.58)),
        ((0.72, -0.28, 1.08), (0.68, -0.28, 1.58)),
        ((-0.70, -1.32, 1.08), (-0.66, -1.28, 1.58)),
        ((0.70, -1.32, 1.08), (0.66, -1.28, 1.58)),
    ]
    for p0, p1 in pillar_coords:
        add_tapered_limb(bm, p0, p1, 0.048, 0.044, segs=8, mat_idx=0)

    # Dedicated Reflective Tinted Window Glass (mat_idx=2)
    # Sloped windshield
    add_box(bm, (0, 0.50, 1.33), (1.36, 0.05, 0.54), bevel=0.015, mat_idx=2, rot_euler=(0.24, 0, 0))
    # Rear window
    add_box(bm, (0, -1.31, 1.33), (1.34, 0.05, 0.48), bevel=0.015, mat_idx=2, rot_euler=(-0.08, 0, 0))
    # Left & Right side windows (front + rear cabin)
    for sx in (-0.70, 0.70):
        add_box(bm, (sx, 0.08, 1.33), (0.05, 0.74, 0.44), bevel=0.012, mat_idx=2)
        add_box(bm, (sx, -0.80, 1.33), (0.05, 0.88, 0.44), bevel=0.012, mat_idx=2)
    # Dark interior cabin core behind glass
    add_box(bm, (0, -0.44, 1.28), (1.28, 1.60, 0.46), bevel=0.04, mat_idx=1)

    # Heavy off-road steel bumpers + front bull bar + recovery tow hooks
    add_box(bm, (0, 1.99, 0.54), (1.84, 0.24, 0.24), bevel=0.04, mat_idx=1)
    add_box(bm, (0, -1.97, 0.54), (1.82, 0.22, 0.24), bevel=0.04, mat_idx=1)
    # Front bull bar tubes
    for sx in (-0.42, 0.42):
        add_tapered_limb(bm, (sx, 2.08, 0.58), (sx, 2.12, 0.98), 0.028, 0.028, segs=8, mat_idx=1)
    add_tapered_limb(bm, (-0.44, 2.12, 0.96), (0.44, 2.12, 0.96), 0.028, 0.028, segs=8, mat_idx=1)
    # Chrome skid plate lip & tow shackles
    add_box(bm, (0, 2.02, 0.40), (0.86, 0.16, 0.08), bevel=0.015, mat_idx=3)
    for sx in (-0.54, 0.54):
        add_box(bm, (sx, 2.12, 0.54), (0.06, 0.09, 0.09), bevel=0.01, mat_idx=3)

    # Front Grille with chrome surround + vertical slats
    add_box(bm, (0, 1.94, 0.86), (0.96, 0.06, 0.28), bevel=0.015, mat_idx=1)
    for gx in (-0.36, -0.24, -0.12, 0.0, 0.12, 0.24, 0.36):
        add_box(bm, (gx, 1.96, 0.86), (0.032, 0.04, 0.24), bevel=0.005, mat_idx=3)

    # Flared off-road wheel arch fenders
    for sx in (-0.88, 0.88):
        for sy in (1.26, -1.24):
            add_box(bm, (sx, sy, 0.80), (0.24, 0.90, 0.14), bevel=0.04, mat_idx=1)

    # Side Mirrors + Door Handles + Snorkel Intake
    for sx in (-1, 1):
        add_tapered_limb(bm, (sx * 0.82, 0.52, 1.12), (sx * 0.96, 0.52, 1.15), 0.022, 0.018, segs=6, mat_idx=1)
        add_box(bm, (sx * 0.99, 0.50, 1.17), (0.14, 0.10, 0.12), bevel=0.02, mat_idx=1)
        # Chrome door handles
        add_box(bm, (sx * 0.88, -0.05, 0.98), (0.04, 0.14, 0.035), bevel=0.008, mat_idx=3)
        add_box(bm, (sx * 0.88, -0.78, 0.98), (0.04, 0.14, 0.035), bevel=0.008, mat_idx=3)
    # Right-side A-pillar air snorkel
    add_tapered_limb(bm, (0.86, 0.68, 0.96), (0.76, 0.44, 1.56), 0.042, 0.038, segs=8, mat_idx=1)

    # Roof Expedition Rack + Tan Hard-Case Crate + Rolled Awning
    for sx in (-0.65, 0.65):
        add_tapered_limb(bm, (sx, -1.22, 1.69), (sx, 0.38, 1.69), 0.026, 0.026, segs=8, mat_idx=1)
    for ry in (-1.15, -0.62, -0.10, 0.32):
        add_tapered_limb(bm, (-0.65, ry, 1.69), (0.65, ry, 1.69), 0.020, 0.020, segs=8, mat_idx=1)
    add_box(bm, (-0.22, -0.68, 1.78), (0.62, 0.86, 0.16), bevel=0.025, mat_idx=4)
    add_tapered_limb(bm, (0.42, -1.16, 1.76), (0.42, 0.24, 1.76), 0.075, 0.075, segs=10, mat_idx=4)

    # Rear-mounted Spare Wheel with metallic center hub
    add_tapered_limb(bm, (0, -2.02, 0.94), (0, -2.26, 0.94), 0.36, 0.36, segs=18, mat_idx=1)
    add_tapered_limb(bm, (0, -2.24, 0.94), (0, -2.29, 0.94), 0.20, 0.20, segs=14, mat_idx=3)

    # Chrome taillight/headlight bezels
    for sx in (-0.64, 0.64):
        add_box(bm, (sx, 1.93, 0.86), (0.30, 0.05, 0.18), bevel=0.012, mat_idx=3)
    for sx in (-0.68, 0.68):
        add_box(bm, (sx, -1.90, 0.88), (0.28, 0.05, 0.22), bevel=0.012, mat_idx=1)

    def car_col(co, n, t, mi):
        if mi == 4:
            return (0.72, 0.58, 0.36)  # tan expedition crate
        if mi == 3:
            return (0.86, 0.88, 0.90)  # brushed chrome/alloy
        if mi == 2:
            return (0.09, 0.17, 0.22)  # sleek tinted glass
        if mi == 1:
            return (0.14, 0.15, 0.16)  # matte charcoal trim/bumpers
        # Heritage metallic sage-emerald body + warm cream safari roof
        if co.z > 1.54:
            return (0.91, 0.87, 0.77)
        return (0.16, 0.42, 0.32)

    chassis = create_multi_mat_mesh(
        "chassis",
        bm,
        [paint_mat, trim_mat, glass_mat, chrome_mat, crate_mat],
        color_fn=car_col,
        pivot=(0, 0, 0.65),
        parent=root,
        ao_strength=0.14,
    )

    # Steering wheel
    bm = bmesh.new()
    for i in range(14):
        a0 = i * (2 * math.pi / 14)
        a1 = (i + 1) * (2 * math.pi / 14)
        r = 0.16
        add_tapered_limb(
            bm,
            (-0.34 + math.cos(a0) * r, 0.36, 1.14 + math.sin(a0) * r),
            (-0.34 + math.cos(a1) * r, 0.36, 1.14 + math.sin(a1) * r),
            0.018, 0.018, segs=6, mat_idx=0,
        )
    create_multi_mat_mesh("steering_wheel", bm, [trim_mat], base_color=(0.14, 0.14, 0.15), pivot=(-0.34, 0.36, 1.14), parent=chassis)

    # Crisp Recessed LED Headlights (front +Y)
    bm = bmesh.new()
    for sx in (-0.64, 0.64):
        add_box(bm, (sx, 1.96, 0.86), (0.24, 0.05, 0.13), bevel=0.015, mat_idx=0)
    # Roof auxiliary lightbar pods
    for lx in (-0.36, -0.12, 0.12, 0.36):
        add_box(bm, (lx, 0.40, 1.72), (0.14, 0.06, 0.07), bevel=0.01, mat_idx=0)
    create_multi_mat_mesh("headlights", bm, [headlight_mat], base_color=(1.0, 0.97, 0.86), pivot=(0, 1.96, 0.86), parent=chassis)

    # Crisp Sculpted Taillights / Brake lights (rear -Y)
    bm = bmesh.new()
    for sx in (-0.68, 0.68):
        add_box(bm, (sx, -1.93, 0.88), (0.22, 0.05, 0.17), bevel=0.015, mat_idx=0)
    # High-mount center brake bar
    add_box(bm, (0, -1.36, 1.58), (0.34, 0.04, 0.045), bevel=0.008, mat_idx=0)
    create_multi_mat_mesh("brakelights", bm, [brakelight_mat], base_color=(0.98, 0.12, 0.08), pivot=(0, -1.93, 0.88), parent=chassis)

    # 4 Knobby Off-Road Wheels with 6-Spoke Alloy Rims & Brake Discs (grounded at z=0)
    wheel_defs = [
        ("wheel_fl", -0.88, 1.26, 0.38),
        ("wheel_fr", 0.88, 1.26, 0.38),
        ("wheel_bl", -0.88, -1.24, 0.38),
        ("wheel_br", 0.88, -1.24, 0.38),
    ]
    for wname, wx, wy, wz in wheel_defs:
        bm = bmesh.new()
        add_knobby_wheel(bm, (wx, wy, wz), radius=0.38, width=0.28, tire_mat_idx=0, rim_mat_idx=1, brake_mat_idx=2, segs=24, spokes=6, tread_blocks=16)

        def wheel_col(co, n, t, mi):
            if mi == 2:
                return (0.58, 0.60, 0.62)  # steel brake disc
            if mi == 1:
                return (0.82, 0.84, 0.84)  # brushed alloy rim
            return (0.11, 0.11, 0.12)  # dark rubber tire

        create_multi_mat_mesh(wname, bm, [tire_mat, rim_mat, brake_mat], color_fn=wheel_col, pivot=(wx, wy, wz), parent=root, ao_strength=0.10)

    export_glb(os.path.join(OUT_DIR, "car.glb"))


# =========================================================
# 6. TRAIL SCRAMBLER (Motorcycle: Metallic Tank, Engine Fins, Chrome Exhaust, Gold Forks, Knobby Tires)
# =========================================================
def build_motorcycle():
    clear_scene()
    paint_mat = make_mat("MotoPaint", roughness=0.20, metallic=0.65, coat_weight=0.85, coat_roughness=0.06)
    frame_mat = make_mat("MotoFrame", roughness=0.45, metallic=0.42)
    leather_mat = make_mat("MotoLeather", roughness=0.52, metallic=0.04)
    chrome_mat = make_mat("MotoChrome", roughness=0.16, metallic=0.92)
    gold_mat = make_mat("MotoGoldAnodized", roughness=0.22, metallic=0.88)
    glass_mat = make_mat("MotoWindscreen", roughness=0.06, metallic=0.18, coat_weight=1.0)

    tire_mat = make_mat("MotoTire", roughness=0.86, metallic=0.04)
    rim_mat = make_mat("MotoRim", roughness=0.22, metallic=0.88)
    brake_mat = make_mat("MotoBrake", roughness=0.32, metallic=0.80)

    headlight_mat = make_mat("MotoHeadlight", roughness=0.10, metallic=0.1, emission=(1.0, 0.96, 0.84), emission_strength=0.50, coat_weight=0.9)
    brakelight_mat = make_mat("MotoBrakelight", roughness=0.14, metallic=0.1, emission=(0.98, 0.10, 0.06), emission_strength=0.40, coat_weight=0.8)

    root = bpy.data.objects.new("MotoRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Chassis (pivot at ground z=0 for natural leaning!) ---
    # Materials: 0=paint, 1=frame, 2=leather, 3=chrome, 4=gold
    bm = bmesh.new()
    # Sculpted teardrop metallic fuel tank + fuel cap
    add_lofted_chain(
        bm,
        [
            ((0, -0.06, 0.80), 0.13, 0.10),
            ((0, 0.14, 0.85), 0.20, 0.155),
            ((0, 0.34, 0.87), 0.18, 0.145),
            ((0, 0.48, 0.84), 0.11, 0.095),
        ],
        segs=16,
        mat_idx=0,
    )
    add_tapered_limb(bm, (0, 0.28, 0.99), (0, 0.28, 1.02), 0.042, 0.040, segs=12, mat_idx=3)

    # Ribbed saddle-leather adventure seat
    add_box(bm, (0, -0.30, 0.78), (0.24, 0.64, 0.11), bevel=0.045, mat_idx=2)
    for ry in (-0.48, -0.38, -0.28, -0.18, -0.08):
        add_box(bm, (0, ry, 0.838), (0.21, 0.032, 0.016), bevel=0.005, mat_idx=2)

    # Detailed Twin-Cylinder Air-Cooled Engine Block + Cooling Fins
    add_box(bm, (0, 0.06, 0.46), (0.26, 0.40, 0.30), bevel=0.035, mat_idx=1)
    # Cylinder barrels & cooling fins
    for cy_off, tilt in [(0.16, 0.25), (-0.04, -0.20)]:
        add_box(bm, (0, cy_off, 0.56), (0.22, 0.14, 0.22), bevel=0.015, mat_idx=1, rot_euler=(tilt, 0, 0))
        for fz in (0.49, 0.53, 0.57, 0.61, 0.65):
            add_box(bm, (0, cy_off, fz), (0.26, 0.17, 0.012), bevel=0.002, mat_idx=3, rot_euler=(tilt, 0, 0))
    # Crankcase side covers
    for sx in (-0.14, 0.14):
        add_tapered_limb(bm, (sx, 0.04, 0.40), (sx + (0.03 if sx > 0 else -0.03), 0.04, 0.40), 0.11, 0.095, segs=12, mat_idx=3)

    # Tubular steel trellis frame & rear swingarm + gold monoshock spring
    for sx in (-0.125, 0.125):
        add_tapered_limb(bm, (sx, -0.60, 0.72), (sx, 0.48, 0.86), 0.022, 0.022, segs=8, mat_idx=1)
        add_tapered_limb(bm, (sx, -0.15, 0.38), (sx, 0.46, 0.78), 0.022, 0.022, segs=8, mat_idx=1)
        add_tapered_limb(bm, (sx * 1.12, -0.16, 0.36), (sx * 1.12, -0.72, 0.34), 0.030, 0.022, segs=8, mat_idx=1)
    # Rear coil-over shock (anodized gold)
    add_tapered_limb(bm, (0, -0.34, 0.40), (0, -0.22, 0.68), 0.045, 0.045, segs=10, mat_idx=4)

    # Swept Chrome Scrambler Exhaust Header + Muffler
    add_tapered_limb(bm, (0.14, 0.24, 0.46), (0.18, 0.12, 0.35), 0.028, 0.028, segs=10, mat_idx=3)
    add_tapered_limb(bm, (0.18, 0.12, 0.35), (0.19, -0.26, 0.44), 0.028, 0.034, segs=10, mat_idx=3)
    add_tapered_limb(bm, (0.19, -0.26, 0.44), (0.20, -0.74, 0.58), 0.048, 0.054, segs=14, mat_idx=3)

    # Rear mudguard, luggage rack & aluminum skid plate
    add_box(bm, (0, -0.74, 0.73), (0.20, 0.42, 0.055), bevel=0.02, mat_idx=0)
    add_box(bm, (0, 0.14, 0.28), (0.24, 0.44, 0.04), bevel=0.01, mat_idx=3)

    def moto_col(co, n, t, mi):
        if mi == 4:
            return (0.86, 0.68, 0.22)  # anodized gold shock
        if mi == 3:
            return (0.86, 0.88, 0.88)  # brushed chrome exhaust & fins
        if mi == 2:
            return (0.32, 0.19, 0.11)  # stitched saddle leather
        if mi == 1:
            return (0.15, 0.16, 0.18)  # satin charcoal frame & engine
        # Burnt amber-copper metallic tank with cream racing stripe
        if abs(co.x) < 0.045 and co.y > -0.05 and co.z > 0.85:
            return (0.94, 0.90, 0.80)
        return (0.86, 0.34, 0.10)

    chassis = create_multi_mat_mesh(
        "chassis", bm, [paint_mat, frame_mat, leather_mat, chrome_mat, gold_mat], color_fn=moto_col, pivot=(0, 0, 0), parent=root, ao_strength=0.14
    )

    # Rear brake light
    bm = bmesh.new()
    add_box(bm, (0, -0.95, 0.735), (0.15, 0.05, 0.065), bevel=0.012, mat_idx=0)
    create_multi_mat_mesh("brakelights", bm, [brakelight_mat], base_color=(0.98, 0.12, 0.08), pivot=(0, -0.95, 0.735), parent=chassis)

    # --- Steerable Front Fork & Handlebars (pivot at (0, 0.52, 0.88)) ---
    # Materials: 0=paint, 1=frame, 2=gold, 3=chrome, 4=glass
    bm = bmesh.new()
    # Twin anodized gold inverted telescopic forks + chrome lower stanchions
    for sx in (-0.11, 0.11):
        add_tapered_limb(bm, (sx, 0.51, 0.96), (sx, 0.62, 0.64), 0.030, 0.028, segs=12, mat_idx=2)
        add_tapered_limb(bm, (sx, 0.62, 0.64), (sx, 0.72, 0.34), 0.022, 0.020, segs=10, mat_idx=3)
    # Triple clamps
    add_box(bm, (0, 0.53, 0.92), (0.26, 0.08, 0.035), bevel=0.008, mat_idx=1)
    add_box(bm, (0, 0.58, 0.74), (0.26, 0.08, 0.035), bevel=0.008, mat_idx=1)
    # Wide adventure handlebars + grips + handguards
    add_tapered_limb(bm, (-0.43, 0.44, 1.02), (0.0, 0.50, 0.99), 0.017, 0.020, segs=10, mat_idx=1)
    add_tapered_limb(bm, (0.0, 0.50, 0.99), (0.43, 0.44, 1.02), 0.020, 0.017, segs=10, mat_idx=1)
    for sx in (-1, 1):
        add_box(bm, (sx * 0.38, 0.50, 1.02), (0.14, 0.03, 0.065), bevel=0.01, mat_idx=0)
    # Instrument gauge pod + smoked glass windscreen
    add_tapered_limb(bm, (0, 0.57, 0.99), (0, 0.57, 1.04), 0.055, 0.052, segs=12, mat_idx=1)
    add_box(bm, (0, 0.63, 1.11), (0.24, 0.028, 0.24), bevel=0.012, mat_idx=4, rot_euler=(-0.22, 0, 0))
    # High adventure front beak fender + headlight bezel bucket
    add_box(bm, (0, 0.73, 0.73), (0.16, 0.40, 0.045), bevel=0.018, mat_idx=0)
    add_tapered_limb(bm, (0, 0.54, 0.90), (0, 0.66, 0.90), 0.105, 0.102, segs=16, mat_idx=3)

    def fork_col(co, n, t, mi):
        if mi == 4:
            return (0.10, 0.18, 0.24)  # smoked glass windscreen
        if mi == 3:
            return (0.86, 0.88, 0.90)  # chrome stanchions & headlight rim
        if mi == 2:
            return (0.88, 0.70, 0.22)  # gold inverted forks
        if mi == 0:
            return (0.86, 0.34, 0.10)  # amber fender & handguards
        return (0.14, 0.15, 0.17)

    handlebars = create_multi_mat_mesh(
        "handlebars", bm, [paint_mat, frame_mat, gold_mat, chrome_mat, glass_mat], color_fn=fork_col, pivot=(0, 0.52, 0.88), parent=chassis, ao_strength=0.12
    )

    # Round LED Headlight lens attached to handlebars
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0.63, 0.90), (0, 0.695, 0.90), 0.090, 0.084, segs=16, mat_idx=0)
    create_multi_mat_mesh("headlights", bm, [headlight_mat], base_color=(1.0, 0.97, 0.86), pivot=(0, 0.64, 0.90), parent=handlebars)

    # Front & Rear Knobby Adventure Wheels (grounded at z=0)
    for wname, wy, ww, par in [("wheel_f", 0.72, 0.14, handlebars), ("wheel_r", -0.72, 0.18, chassis)]:
        bm = bmesh.new()
        add_knobby_wheel(bm, (0, wy, 0.34), radius=0.34, width=ww, tire_mat_idx=0, rim_mat_idx=1, brake_mat_idx=2, segs=22, spokes=8, tread_blocks=16)

        def mw_col(co, n, t, mi):
            if mi == 2:
                return (0.62, 0.64, 0.66)
            if mi == 1:
                return (0.84, 0.86, 0.86)
            return (0.10, 0.10, 0.11)

        create_multi_mat_mesh(wname, bm, [tire_mat, rim_mat, brake_mat], color_fn=mw_col, pivot=(0, wy, 0.34), parent=par, ao_strength=0.10)

    export_glb(os.path.join(OUT_DIR, "motorcycle.glb"))


# =========================================================
# 7. SURVEY QUADCOPTER (Drone: Carbon Chassis, White Aero Shell, Gold Motors, Optical Gimbal, Airfoil Rotors)
# =========================================================
def build_drone():
    clear_scene()
    carbon_mat = make_mat("DroneCarbon", roughness=0.34, metallic=0.48, coat_weight=0.35)
    shell_mat = make_mat("DroneAeroShell", roughness=0.20, metallic=0.15, coat_weight=0.85, coat_roughness=0.06)
    gold_mat = make_mat("DroneGoldMotor", roughness=0.20, metallic=0.90)
    lens_mat = make_mat("DroneOptics", roughness=0.04, metallic=0.22, coat_weight=1.0, coat_roughness=0.02)
    rotor_mat = make_mat("DroneRotor", roughness=0.32, metallic=0.28)
    led_mat = make_mat("DroneLED", roughness=0.15, metallic=0.1, emission=(0.25, 0.98, 0.90), emission_strength=2.4)

    root = bpy.data.objects.new("DroneRoot", None)
    bpy.context.collection.objects.link(root)

    # --- Quadcopter Chassis (pivot at z=0.22) ---
    # Materials: 0=carbon, 1=aero_shell, 2=gold
    bm = bmesh.new()
    # Lower carbon avionics tray & cooling fins
    add_box(bm, (0, 0.0, 0.215), (0.24, 0.38, 0.055), bevel=0.018, mat_idx=0)
    # Sleek sculpted white-titanium aerodynamic top canopy
    add_lofted_chain(
        bm,
        [
            ((0, -0.24, 0.25), 0.09, 0.035),
            ((0, -0.06, 0.275), 0.145, 0.055),
            ((0, 0.14, 0.268), 0.125, 0.048),
            ((0, 0.28, 0.245), 0.065, 0.028),
        ],
        segs=16,
        mat_idx=1,
    )
    # GPS mast dome on rear top
    add_tapered_limb(bm, (0, -0.14, 0.29), (0, -0.14, 0.34), 0.012, 0.012, segs=8, mat_idx=0)
    add_ellipsoid(bm, (0, -0.14, 0.348), (0.044, 0.044, 0.018), segs=12, rings=6, mat_idx=1)

    # 4 Diagonal sculpted carbon-fiber arms + brushless gold-anodized motor bells + rotor guard arcs
    arm_coords = [(-0.42, 0.40), (0.42, 0.40), (-0.42, -0.40), (0.42, -0.40)]
    for ax, ay in arm_coords:
        add_tapered_limb(bm, (0, 0, 0.235), (ax, ay, 0.260), 0.034, 0.024, segs=10, mat_idx=0, sx=1.2, sy=0.75)
        # Motor mount collar
        add_tapered_limb(bm, (ax, ay, 0.215), (ax, ay, 0.265), 0.052, 0.050, segs=14, mat_idx=0)
        # Gold-anodized brushless motor bell
        add_tapered_limb(bm, (ax, ay, 0.265), (ax, ay, 0.305), 0.048, 0.044, segs=16, mat_idx=2)

    # Dual carbon landing skids with rubber feet grounded at z=0
    for sx in (-0.19, 0.19):
        add_tapered_limb(bm, (sx, -0.28, 0.016), (sx, 0.28, 0.016), 0.016, 0.016, segs=10, mat_idx=0)
        add_tapered_limb(bm, (sx * 0.68, 0.14, 0.20), (sx, 0.19, 0.016), 0.014, 0.013, segs=8, mat_idx=0)
        add_tapered_limb(bm, (sx * 0.68, -0.14, 0.20), (sx, -0.19, 0.016), 0.014, 0.013, segs=8, mat_idx=0)

    def drone_col(co, n, t, mi):
        if mi == 2:
            return (0.88, 0.66, 0.22)  # gold motor bells
        if mi == 1:
            return (0.90, 0.92, 0.90)  # pearl aero shell
        # Woven carbon pattern micro-variation
        weave = 0.03 * math.sin(co.x * 65.0) * math.sin(co.y * 65.0)
        return (0.14 + weave, 0.16 + weave, 0.19 + weave)

    chassis = create_multi_mat_mesh(
        "chassis", bm, [carbon_mat, shell_mat, gold_mat], color_fn=drone_col, pivot=(0, 0, 0.22), parent=root, ao_strength=0.12
    )

    # --- Crisp Navigation & Status LEDs ---
    bm = bmesh.new()
    # Front visor status strip
    add_box(bm, (0, 0.275, 0.242), (0.11, 0.025, 0.020), bevel=0.005, mat_idx=0)
    # Under-motor arm LED pods
    for ax, ay in arm_coords:
        add_ellipsoid(bm, (ax * 0.88, ay * 0.88, 0.232), (0.024, 0.024, 0.016), segs=8, rings=6, mat_idx=0)
    create_multi_mat_mesh("status_led", bm, [led_mat], base_color=(0.30, 1.0, 0.92), pivot=(0, 0, 0.24), parent=chassis)

    # --- 3-Axis Stabilized Optical Camera Gimbal with Glass Lens ---
    bm = bmesh.new()
    # Gimbal yoke arms
    add_box(bm, (0, 0.18, 0.175), (0.11, 0.04, 0.025), bevel=0.006, mat_idx=0)
    # Camera housing sphere + metallic lens barrel + deep optical glass lens
    add_ellipsoid(bm, (0, 0.18, 0.125), (0.068, 0.075, 0.062), segs=14, rings=10, mat_idx=0)
    add_tapered_limb(bm, (0, 0.21, 0.125), (0, 0.275, 0.125), 0.046, 0.042, segs=16, mat_idx=1)
    add_ellipsoid(bm, (0, 0.274, 0.125), (0.036, 0.014, 0.036), segs=14, rings=8, mat_idx=2)

    def cam_col(co, n, t, mi):
        if mi == 2:
            return (0.06, 0.34, 0.44)  # coated cyan optical glass
        if mi == 1:
            return (0.86, 0.68, 0.24)  # gold anodized lens ring
        return (0.16, 0.18, 0.21)

    create_multi_mat_mesh("camera_gimbal", bm, [carbon_mat, gold_mat, lens_mat], color_fn=cam_col, pivot=(0, 0.18, 0.16), parent=chassis)

    # --- 4 Sculpted Airfoil Propellers ---
    rotor_names = ["rotor_fl", "rotor_fr", "rotor_bl", "rotor_br"]
    for rname, (ax, ay) in zip(rotor_names, arm_coords):
        bm = bmesh.new()
        # Conical spinner hub
        add_tapered_limb(bm, (ax, ay, 0.305), (ax, ay, 0.335), 0.026, 0.010, segs=12, mat_idx=1)
        # Swept pitched airfoil blades (2-blade high-efficiency carbon props with amber tips)
        for ang in (0.0, math.pi):
            dx = math.cos(ang)
            dy = math.sin(ang)
            add_tapered_limb(
                bm,
                (ax + dx * 0.02, ay + dy * 0.02, 0.314),
                (ax + dx * 0.22, ay + dy * 0.22, 0.314),
                0.022,
                0.014,
                segs=8,
                mat_idx=0,
                sx=1.35,
                sy=0.22,
            )

        def prop_col(co, n, t, mi, cx=ax, cy=ay):
            if mi == 1:
                return (0.88, 0.68, 0.24)  # gold spinner nut
            if math.hypot(co.x - cx, co.y - cy) > 0.165:
                return (0.98, 0.64, 0.14)  # high-vis amber safety tips
            return (0.14, 0.16, 0.18)

        create_multi_mat_mesh(rname, bm, [rotor_mat, gold_mat], color_fn=prop_col, pivot=(ax, ay, 0.312), parent=chassis)

    export_glb(os.path.join(OUT_DIR, "drone.glb"))


if __name__ == "__main__":
    build_fox()
    build_human_scout()
    build_stoneback()
    build_bird()
    build_car()
    build_motorcycle()
    build_drone()
    print("All 7 character & vessel models upgraded successfully.")
