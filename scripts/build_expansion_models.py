import bpy
import bmesh
import math
import os
from mathutils import Vector, Matrix

OUT_DIR = "/workspace/assets/models"
os.makedirs(OUT_DIR, exist_ok=True)


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def make_mat(name, base_color, roughness=0.5, metallic=0.0, emission=None, emission_strength=0.0):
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


def create_sculpted_mesh(name, bm, mat, color_fn=None, base_color=(0.5, 0.5, 0.5), pivot=(0, 0, 0), parent=None, smooth=True):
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
                u, v = co.x, co.y
            elif ax >= ay and ax >= az:
                u, v = co.y, co.z
            else:
                u, v = co.x, co.z
            loop[uv_layer].uv = (u * 0.5 + 0.5, v * 0.5 + 0.5)

            t = (co.z - z_min) / z_span
            ao = 0.80 + 0.24 * t
            c = color_fn(co, t) if color_fn is not None else base_color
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


def add_box(bm, center, size, bevel=0.0):
    res = bmesh.ops.create_cube(bm, size=1.0)
    verts = res["verts"]
    cx, cy, cz = center
    sx, sy, sz = size
    for v in verts:
        v.co.x = v.co.x * sx + cx
        v.co.y = v.co.y * sy + cy
        v.co.z = v.co.z * sz + cz
    if bevel > 0.0:
        edges = list({e for v in verts for e in v.link_edges})
        bmesh.ops.bevel(bm, geom=edges, offset=bevel, segments=2, affect="EDGES", clamp_overlap=True)
    return verts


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


def add_tapered_limb(bm, p0, p1, r0, r1, segs=12):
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
        v.co = rot @ v.co + mid
    return verts


def add_wheel_mesh(bm, center, radius, width, segs=20):
    """Creates a realistic tire + recessed alloy rim centered at `center`, axle along X."""
    cx, cy, cz = center
    # Outer tire cylinder along X
    add_tapered_limb(bm, (cx - width * 0.5, cy, cz), (cx + width * 0.5, cy, cz), radius, radius, segs=segs)
    # Sidewall bevel rings
    add_tapered_limb(bm, (cx - width * 0.54, cy, cz), (cx - width * 0.44, cy, cz), radius * 0.82, radius * 0.96, segs=segs)
    add_tapered_limb(bm, (cx + width * 0.44, cy, cz), (cx + width * 0.54, cy, cz), radius * 0.96, radius * 0.82, segs=segs)
    # Hubcap + 5 spokes
    add_tapered_limb(bm, (cx - width * 0.56, cy, cz), (cx + width * 0.56, cy, cz), radius * 0.22, radius * 0.22, segs=10)
    for i in range(5):
        ang = i * (2 * math.pi / 5.0)
        dy = math.cos(ang) * radius * 0.56
        dz = math.sin(ang) * radius * 0.56
        for sx in (-1, 1):
            add_tapered_limb(
                bm,
                (cx + sx * width * 0.48, cy, cz),
                (cx + sx * width * 0.48, cy + dy, cz + dz),
                radius * 0.07,
                radius * 0.05,
                segs=6,
            )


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
# 1. AUTOMOBILE (Original Off-Road Valley Rover, facing +Y -> -Z in Three.js)
# Length ~4.1m, Width ~1.9m, Height ~1.68m, grounded at z = 0
# ---------------------------------------------------------
def build_car():
    clear_scene()
    body_mat = make_mat("RoverBody", (0.20, 0.36, 0.30), roughness=0.35, metallic=0.35)
    tire_mat = make_mat("RoverTire", (0.12, 0.12, 0.13), roughness=0.82, metallic=0.1)
    headlight_mat = make_mat("RoverHeadlight", (1.0, 0.96, 0.82), roughness=0.15, emission=(1.0, 0.95, 0.78), emission_strength=0.4)
    brakelight_mat = make_mat("RoverBrakelight", (0.85, 0.10, 0.08), roughness=0.2, emission=(0.95, 0.12, 0.08), emission_strength=0.3)

    root = bpy.data.objects.new("CarRoot", None)
    bpy.context.collection.objects.link(root)

    # Chassis (pivoted at suspension center z=0.65)
    bm = bmesh.new()
    # Lower rugged skid chassis & rocker panels
    add_box(bm, (0, 0.0, 0.54), (1.76, 3.85, 0.34), bevel=0.06)
    # Sculpted hood (front +Y)
    add_box(bm, (0, 1.25, 0.84), (1.68, 1.35, 0.34), bevel=0.07)
    # Main mid body beltline
    add_box(bm, (0, -0.45, 0.88), (1.74, 2.25, 0.42), bevel=0.06)
    # Cabin / greenhouse (tapered roof)
    add_box(bm, (0, -0.35, 1.34), (1.52, 1.85, 0.52), bevel=0.09)
    # Sloped windshield cowl
    add_tapered_limb(bm, (0, 0.62, 1.04), (0, 0.45, 1.56), 0.72, 0.66, segs=4)
    # Front & rear heavy off-road bumpers
    add_box(bm, (0, 1.98, 0.54), (1.84, 0.24, 0.26), bevel=0.04)
    add_box(bm, (0, -1.96, 0.54), (1.82, 0.22, 0.26), bevel=0.04)
    # Flared wheel arch fenders
    for sx in (-0.86, 0.86):
        for sy in (1.26, -1.24):
            add_box(bm, (sx, sy, 0.78), (0.22, 0.86, 0.16), bevel=0.04)
    # Roof expedition rack rails + crossbars
    for sx in (-0.64, 0.64):
        add_tapered_limb(bm, (sx, -1.15, 1.64), (sx, 0.35, 1.64), 0.028, 0.028, segs=8)
    for ry in (-1.05, -0.4, 0.25):
        add_tapered_limb(bm, (-0.64, ry, 1.64), (0.64, ry, 1.64), 0.022, 0.022, segs=8)
    # Expedition storage case on roof
    add_box(bm, (-0.24, -0.65, 1.72), (0.58, 0.82, 0.16), bevel=0.03)
    # Rear-mounted spare tire
    add_tapered_limb(bm, (0, -2.02, 0.92), (0, -2.24, 0.92), 0.34, 0.34, segs=16)
    # Side mirrors
    for sx in (-1, 1):
        add_box(bm, (sx * 0.94, 0.54, 1.16), (0.18, 0.11, 0.10), bevel=0.02)
    # Front grille slats
    add_box(bm, (0, 1.93, 0.82), (0.92, 0.08, 0.26), bevel=0.02)

    def car_col(co, t):
        # Dark slate bumpers, fender flares, roof rack, grille, spare tire
        if co.z < 0.62 or abs(co.y) > 1.88 or co.z > 1.60:
            if co.z > 1.65 and co.x < 0.1:
                return (0.68, 0.56, 0.34)  # tan expedition roof crate
            return (0.15, 0.17, 0.18)
        if abs(co.x) > 0.82 and co.z < 0.92:
            return (0.14, 0.16, 0.17)  # fender flares
        # Tinted glass windows
        if co.z > 1.10 and co.z < 1.54 and co.y < 0.62 and co.y > -1.24:
            if abs(co.x) > 0.68 or co.y > 0.42 or co.y < -1.16:
                return (0.12, 0.20, 0.24)  # tinted glass
        # Heritage expedition sage-emerald & warm cream roof
        if co.z > 1.52:
            return (0.88, 0.84, 0.74)  # cream safari roof
        return (0.18, 0.40, 0.32)  # metallic forest teal-green panels

    chassis = create_sculpted_mesh("chassis", bm, body_mat, color_fn=car_col, pivot=(0, 0, 0.65), parent=root)

    # Steering wheel visible through windshield
    bm = bmesh.new()
    for i in range(12):
        a0 = i * (2 * math.pi / 12)
        a1 = (i + 1) * (2 * math.pi / 12)
        r = 0.16
        add_tapered_limb(
            bm,
            (-0.34 + math.cos(a0) * r, 0.36, 1.14 + math.sin(a0) * r),
            (-0.34 + math.cos(a1) * r, 0.36, 1.14 + math.sin(a1) * r),
            0.018, 0.018, segs=6,
        )
    create_sculpted_mesh("steering_wheel", bm, tire_mat, base_color=(0.15, 0.15, 0.16), pivot=(-0.34, 0.36, 1.14), parent=chassis)

    # Headlights (front +Y)
    bm = bmesh.new()
    for sx in (-0.64, 0.64):
        add_box(bm, (sx, 1.94, 0.84), (0.26, 0.08, 0.14), bevel=0.02)
    create_sculpted_mesh("headlights", bm, headlight_mat, base_color=(1.0, 0.96, 0.82), pivot=(0, 1.94, 0.84), parent=chassis)

    # Taillights / Brake lights (rear -Y)
    bm = bmesh.new()
    for sx in (-0.68, 0.68):
        add_box(bm, (sx, -1.91, 0.86), (0.24, 0.08, 0.18), bevel=0.02)
    create_sculpted_mesh("brakelights", bm, brakelight_mat, base_color=(0.95, 0.14, 0.10), pivot=(0, -1.91, 0.86), parent=chassis)

    # 4 Wheels grounded at z = 0.0 (radius = 0.38)
    wheel_defs = [
        ("wheel_fl", -0.88, 1.26, 0.38),
        ("wheel_fr", 0.88, 1.26, 0.38),
        ("wheel_bl", -0.88, -1.24, 0.38),
        ("wheel_br", 0.88, -1.24, 0.38),
    ]
    for wname, wx, wy, wz in wheel_defs:
        bm = bmesh.new()
        add_wheel_mesh(bm, (wx, wy, wz), radius=0.38, width=0.28, segs=18)

        def wheel_col(co, t, cx=wx, cy=wy, cz=wz):
            d = math.hypot(co.y - cy, co.z - cz)
            if d < 0.24:
                return (0.72, 0.74, 0.72)  # brushed alloy rim
            return (0.11, 0.11, 0.12)  # rubber off-road tire

        create_sculpted_mesh(wname, bm, tire_mat, color_fn=wheel_col, pivot=(wx, wy, wz), parent=root)

    export_glb(os.path.join(OUT_DIR, "car.glb"))


# ---------------------------------------------------------
# 2. MOTORCYCLE (Original Adventure Trail Scrambler, facing +Y -> -Z)
# Length ~2.18m, Height ~1.18m, grounded at z = 0
# ---------------------------------------------------------
def build_motorcycle():
    clear_scene()
    frame_mat = make_mat("MotoFrame", (0.76, 0.34, 0.14), roughness=0.35, metallic=0.45)
    tire_mat = make_mat("MotoTire", (0.12, 0.12, 0.13), roughness=0.84, metallic=0.1)
    headlight_mat = make_mat("MotoHeadlight", (1.0, 0.96, 0.84), roughness=0.15, emission=(1.0, 0.95, 0.80), emission_strength=0.45)
    brakelight_mat = make_mat("MotoBrakelight", (0.92, 0.12, 0.08), roughness=0.2, emission=(0.95, 0.12, 0.08), emission_strength=0.35)

    root = bpy.data.objects.new("MotoRoot", None)
    bpy.context.collection.objects.link(root)

    # Chassis / Frame (pivoted at ground contact z=0 so roll leans naturally into turns!)
    bm = bmesh.new()
    # Sculpted fuel tank
    add_ellipsoid(bm, (0, 0.22, 0.84), (0.19, 0.32, 0.16), segs=14, rings=10)
    # Contoured adventure saddle seat
    add_box(bm, (0, -0.28, 0.78), (0.24, 0.62, 0.11), bevel=0.04)
    # Engine block & cylinders
    add_box(bm, (0, 0.08, 0.46), (0.28, 0.42, 0.32), bevel=0.04)
    # Tubular trellis frame rails
    for sx in (-0.12, 0.12):
        add_tapered_limb(bm, (sx, -0.58, 0.72), (sx, 0.48, 0.86), 0.025, 0.025, segs=8)
        add_tapered_limb(bm, (sx, -0.15, 0.38), (sx, 0.46, 0.76), 0.024, 0.024, segs=8)
        # Rear swingarm to rear axle
        add_tapered_limb(bm, (sx * 1.1, -0.16, 0.36), (sx * 1.1, -0.72, 0.34), 0.032, 0.024, segs=8)
    # High-mount scrambler exhaust pipe (right side)
    add_tapered_limb(bm, (0.16, 0.20, 0.36), (0.18, -0.68, 0.56), 0.038, 0.048, segs=10)
    # Rear mudguard & luggage rack
    add_box(bm, (0, -0.74, 0.72), (0.20, 0.40, 0.06), bevel=0.02)
    # Skid plate
    add_box(bm, (0, 0.14, 0.28), (0.24, 0.42, 0.04), bevel=0.01)

    def moto_col(co, t):
        if co.z > 0.72 and co.y < -0.02 and co.y > -0.62:
            return (0.28, 0.18, 0.11)  # saddle brown leather seat
        if co.z > 0.70 and co.y > -0.05 and co.y < 0.55:
            return (0.84, 0.36, 0.12)  # burnt amber-copper fuel tank
        if co.x > 0.13 and co.y < 0.25 and co.z > 0.32 and co.z < 0.62:
            return (0.72, 0.73, 0.70)  # brushed steel exhaust
        if co.z < 0.33:
            return (0.62, 0.64, 0.62)  # aluminum skid plate
        return (0.16, 0.18, 0.19)  # matte charcoal frame & engine

    chassis = create_sculpted_mesh("chassis", bm, frame_mat, color_fn=moto_col, pivot=(0, 0, 0), parent=root)

    # Rear brake light
    bm = bmesh.new()
    add_box(bm, (0, -0.94, 0.73), (0.14, 0.05, 0.07), bevel=0.01)
    create_sculpted_mesh("brakelights", bm, brakelight_mat, base_color=(0.95, 0.12, 0.08), pivot=(0, -0.94, 0.73), parent=chassis)

    # Steerable Front Fork & Handlebars (pivoted at steering head (0, 0.52, 0.88))
    bm = bmesh.new()
    # Twin front telescopic forks
    for sx in (-0.11, 0.11):
        add_tapered_limb(bm, (sx, 0.52, 0.94), (sx, 0.72, 0.34), 0.026, 0.022, segs=8)
    # Wide adventure handlebars
    add_tapered_limb(bm, (-0.42, 0.44, 1.02), (0.0, 0.50, 0.99), 0.018, 0.020, segs=8)
    add_tapered_limb(bm, (0.0, 0.50, 0.99), (0.42, 0.44, 1.02), 0.020, 0.018, segs=8)
    # Windscreen & instrument cluster
    add_box(bm, (0, 0.62, 1.06), (0.24, 0.04, 0.22), bevel=0.01)
    # High adventure front beak fender
    add_box(bm, (0, 0.72, 0.72), (0.16, 0.38, 0.05), bevel=0.02)

    def fork_col(co, t):
        if co.z > 0.98 and abs(co.x) < 0.15:
            return (0.16, 0.24, 0.28)  # tinted windscreen
        if co.z > 0.68 and co.z < 0.77:
            return (0.84, 0.36, 0.12)  # amber front fender
        if co.z < 0.65:
            return (0.76, 0.64, 0.30)  # anodized gold fork tubes
        return (0.15, 0.16, 0.17)

    handlebars = create_sculpted_mesh("handlebars", bm, frame_mat, color_fn=fork_col, pivot=(0, 0.52, 0.88), parent=chassis)

    # Headlight attached to handlebars
    bm = bmesh.new()
    add_tapered_limb(bm, (0, 0.60, 0.90), (0, 0.69, 0.90), 0.095, 0.088, segs=14)
    create_sculpted_mesh("headlights", bm, headlight_mat, base_color=(1.0, 0.96, 0.84), pivot=(0, 0.64, 0.90), parent=handlebars)

    # Front wheel (child of handlebars so it steers with the fork!) grounded at z=0
    bm = bmesh.new()
    add_wheel_mesh(bm, (0, 0.72, 0.34), radius=0.34, width=0.14, segs=18)
    def moto_wheel_col(co, t, cy=0.72, cz=0.34):
        return (0.72, 0.74, 0.72) if math.hypot(co.y - cy, co.z - cz) < 0.22 else (0.10, 0.10, 0.11)
    create_sculpted_mesh("wheel_f", bm, tire_mat, color_fn=moto_wheel_col, pivot=(0, 0.72, 0.34), parent=handlebars)

    # Rear wheel (child of chassis) grounded at z=0
    bm = bmesh.new()
    add_wheel_mesh(bm, (0, -0.72, 0.34), radius=0.34, width=0.17, segs=18)
    def moto_rwheel_col(co, t, cy=-0.72, cz=0.34):
        return (0.72, 0.74, 0.72) if math.hypot(co.y - cy, co.z - cz) < 0.22 else (0.10, 0.10, 0.11)
    create_sculpted_mesh("wheel_r", bm, tire_mat, color_fn=moto_rwheel_col, pivot=(0, -0.72, 0.34), parent=chassis)

    export_glb(os.path.join(OUT_DIR, "motorcycle.glb"))


# ---------------------------------------------------------
# 3. AERIAL DRONE (Original Survey Quadcopter, facing +Y -> -Z)
# Span ~1.1m, Height ~0.36m, grounded at z = 0
# ---------------------------------------------------------
def build_drone():
    clear_scene()
    body_mat = make_mat("DroneCarbon", (0.18, 0.22, 0.24), roughness=0.32, metallic=0.55)
    rotor_mat = make_mat("DroneRotor", (0.12, 0.14, 0.15), roughness=0.4, metallic=0.3)
    led_mat = make_mat("DroneLED", (0.25, 0.96, 0.88), roughness=0.2, emission=(0.25, 0.96, 0.88), emission_strength=2.2)

    root = bpy.data.objects.new("DroneRoot", None)
    bpy.context.collection.objects.link(root)

    # Main Quadcopter Frame & Landing Skids (pivoted at center z=0.22)
    bm = bmesh.new()
    # Sleek central avionics pod
    add_ellipsoid(bm, (0, 0, 0.24), (0.18, 0.28, 0.085), segs=14, rings=8)
    add_box(bm, (0, -0.02, 0.27), (0.20, 0.30, 0.06), bevel=0.02)
    # 4 Diagonal carbon arms + brushless motor housings
    arm_coords = [(-0.42, 0.40), (0.42, 0.40), (-0.42, -0.40), (0.42, -0.40)]
    for ax, ay in arm_coords:
        add_tapered_limb(bm, (0, 0, 0.24), (ax, ay, 0.26), 0.032, 0.024, segs=8)
        # Motor pod cylinder
        add_tapered_limb(bm, (ax, ay, 0.22), (ax, ay, 0.30), 0.048, 0.046, segs=12)
    # Dual landing skids grounded at z=0.0
    for sx in (-0.18, 0.18):
        add_tapered_limb(bm, (sx, -0.26, 0.018), (sx, 0.26, 0.018), 0.018, 0.018, segs=8)
        add_tapered_limb(bm, (sx * 0.72, 0.14, 0.20), (sx, 0.18, 0.018), 0.014, 0.014, segs=6)
        add_tapered_limb(bm, (sx * 0.72, -0.14, 0.20), (sx, -0.18, 0.018), 0.014, 0.014, segs=6)

    def drone_col(co, t):
        if co.z > 0.275 and abs(co.x) < 0.12:
            return (0.86, 0.88, 0.86)  # matte white-silver top shell
        if math.hypot(co.x, co.y) > 0.48:
            return (0.78, 0.56, 0.20)  # gold-anodized motor bells
        return (0.16, 0.19, 0.22)  # dark carbon fiber

    chassis = create_sculpted_mesh("chassis", bm, body_mat, color_fn=drone_col, pivot=(0, 0, 0.22), parent=root)

    # Status LEDs on front & arms
    bm = bmesh.new()
    add_box(bm, (0, 0.26, 0.25), (0.10, 0.03, 0.025), bevel=0.005)
    for ax, ay in arm_coords:
        add_ellipsoid(bm, (ax * 0.85, ay * 0.85, 0.23), (0.022, 0.022, 0.016), segs=6, rings=4)
    create_sculpted_mesh("status_led", bm, led_mat, base_color=(0.3, 1.0, 0.92), pivot=(0, 0, 0.24), parent=chassis)

    # Under-nose Optical Camera Gimbal
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.18, 0.13), (0.065, 0.075, 0.060), segs=12, rings=8)
    add_tapered_limb(bm, (0, 0.21, 0.13), (0, 0.27, 0.13), 0.042, 0.036, segs=12)
    def cam_col(co, t):
        return (0.10, 0.36, 0.42) if co.y > 0.24 else (0.18, 0.20, 0.22)
    create_sculpted_mesh("camera_gimbal", bm, body_mat, color_fn=cam_col, pivot=(0, 0.18, 0.16), parent=chassis)

    # 4 Spinning Propellers (pivoted at each motor shaft top z=0.31)
    rotor_names = ["rotor_fl", "rotor_fr", "rotor_bl", "rotor_br"]
    for rname, (ax, ay) in zip(rotor_names, arm_coords):
        bm = bmesh.new()
        # Hub cap
        add_ellipsoid(bm, (ax, ay, 0.315), (0.026, 0.026, 0.018), segs=8, rings=6)
        # Twin swept rotor blades
        add_box(bm, (ax, ay, 0.312), (0.42, 0.042, 0.008), bevel=0.002)
        add_box(bm, (ax, ay, 0.312), (0.042, 0.42, 0.008), bevel=0.002)
        def prop_col(co, t, cx=ax, cy=ay):
            return (0.92, 0.62, 0.16) if math.hypot(co.x - cx, co.y - cy) > 0.16 else (0.14, 0.16, 0.18)
        create_sculpted_mesh(rname, bm, rotor_mat, color_fn=prop_col, pivot=(ax, ay, 0.312), parent=chassis)

    export_glb(os.path.join(OUT_DIR, "drone.glb"))


# ---------------------------------------------------------
# 4. FLYING BIRD (Original Golden Valley Falcon/Hawk, facing +Y -> -Z)
# Wingspan ~1.85m, Length ~0.82m, grounded at z = 0
# ---------------------------------------------------------
def build_bird():
    clear_scene()
    feather_mat = make_mat("BirdFeathers", (0.48, 0.32, 0.18), roughness=0.72)
    eye_mat = make_mat("BirdEye", (0.98, 0.78, 0.18), roughness=0.18, emission=(0.3, 0.95, 0.85), emission_strength=0.18)

    root = bpy.data.objects.new("BirdRoot", None)
    bpy.context.collection.objects.link(root)

    # Aerodynamic Feathered Torso + Perched Talons (grounded at z=0)
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.04, 0.30), (0.13, 0.27, 0.12), segs=14, rings=10)
    add_ellipsoid(bm, (0, 0.18, 0.34), (0.10, 0.13, 0.10), segs=12, rings=8)
    # Tucked/perched legs & golden talons reaching z=0
    for sx in (-0.06, 0.06):
        add_tapered_limb(bm, (sx, 0.02, 0.22), (sx, 0.00, 0.04), 0.032, 0.016, segs=8)
        add_tapered_limb(bm, (sx, 0.00, 0.03), (sx, 0.08, 0.01), 0.014, 0.008, segs=6)
        add_tapered_limb(bm, (sx, 0.00, 0.03), (sx, -0.06, 0.01), 0.014, 0.008, segs=6)

    def bird_body_col(co, t):
        if co.z < 0.12:
            return (0.86, 0.66, 0.18)  # golden talons
        if co.z < 0.28:
            return (0.92, 0.86, 0.72)  # cream speckled breast
        return (0.42, 0.26, 0.14)  # rich golden-brown mantle

    body = create_sculpted_mesh("body", bm, feather_mat, color_fn=bird_body_col, pivot=(0, 0, 0.30), parent=root)

    # Hawk Head & Hooked Beak
    bm = bmesh.new()
    add_ellipsoid(bm, (0, 0.31, 0.40), (0.082, 0.105, 0.080), segs=12, rings=8)
    # Crown crest feathers
    add_tapered_limb(bm, (0, 0.29, 0.45), (0, 0.18, 0.47), 0.048, 0.014, segs=8)
    # Curved golden-amber beak
    add_tapered_limb(bm, (0, 0.40, 0.40), (0, 0.51, 0.37), 0.036, 0.008, segs=8)

    def bird_head_col(co, t):
        if co.y > 0.40:
            return (0.90, 0.68, 0.16)  # hooked golden beak
        if co.z > 0.41:
            return (0.34, 0.20, 0.11)  # dark falcon cap
        return (0.92, 0.88, 0.78)  # pale cheeks

    head = create_sculpted_mesh("head", bm, feather_mat, color_fn=bird_head_col, pivot=(0, 0.24, 0.37), parent=body)

    # Glowing Hawk Eyes
    for side, sname in [(-1, "eye_l"), (1, "eye_r")]:
        bm = bmesh.new()
        add_ellipsoid(bm, (side * 0.062, 0.35, 0.415), (0.018, 0.018, 0.018), segs=8, rings=6)
        create_sculpted_mesh(sname, bm, eye_mat, base_color=(0.98, 0.78, 0.18), pivot=(side * 0.062, 0.35, 0.415), parent=head)

    # Fanned Tail Feathers (pivoted at rump)
    bm = bmesh.new()
    for i in range(-2, 3):
        ang = i * 0.14
        tx = math.sin(ang) * 0.36
        ty = -0.22 - math.cos(ang) * 0.36
        add_tapered_limb(bm, (i * 0.02, -0.20, 0.30), (tx, ty, 0.28), 0.036, 0.026, segs=6)
    def tail_col(co, t):
        return (0.24, 0.15, 0.10) if co.y < -0.46 else (0.68, 0.42, 0.20)
    create_sculpted_mesh("tail", bm, feather_mat, color_fn=tail_col, pivot=(0, -0.20, 0.30), parent=body)

    # Sculpted Articulated Wings (wing_l, wing_r pivoted at shoulders (±0.10, 0.06, 0.34))
    for side, wname in [(-1, "wing_l"), (1, "wing_r")]:
        bm = bmesh.new()
        sx = side * 0.10
        # Inner wing airfoil
        add_ellipsoid(bm, (side * 0.34, 0.05, 0.35), (0.28, 0.15, 0.036), segs=12, rings=6)
        # Outer tapered primary wing
        add_ellipsoid(bm, (side * 0.66, 0.00, 0.35), (0.26, 0.11, 0.024), segs=10, rings=6)
        # Swept individual primary tip feathers
        for fi in range(4):
            fy = 0.05 - fi * 0.055
            fx_end = side * (0.96 - fi * 0.07)
            add_tapered_limb(bm, (side * 0.68, fy, 0.35), (fx_end, fy - 0.06, 0.34), 0.026, 0.008, segs=6)

        def wing_col(co, t):
            if abs(co.x) > 0.65:
                return (0.22, 0.15, 0.10)  # dark flight tips
            if co.z < 0.34:
                return (0.86, 0.78, 0.62)  # warm pale underwing
            return (0.52, 0.32, 0.16)  # chestnut upper wing

        create_sculpted_mesh(wname, bm, feather_mat, color_fn=wing_col, pivot=(sx, 0.06, 0.34), parent=body)

    export_glb(os.path.join(OUT_DIR, "bird.glb"))


if __name__ == "__main__":
    build_car()
    build_motorcycle()
    build_drone()
    build_bird()
    print("All expansion models built successfully.")
