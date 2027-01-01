# Testing station: a static dummy with pinned limbs and a heart. Hold a limb or heart
# with grip and pull away fast enough to rip it off.
class_name TestingStation
extends Node3D

const RIP_SPEED := 2.2

var rig: PlayerRig
var torso: RigidBody3D
var limbs := {}
var heart: RigidBody3D
var heart_joint: PinJoint3D

func setup(player: PlayerRig) -> void:
    rig = player
    _build_dummy()

func _build_dummy() -> void:
    torso = _make_part(Vector3(0.6, 0.8, 0.35), 10.0, Vector3(0, 1.2, 0), "Torso", Color(0.8, 0.6, 0.5))
    torso.freeze = true
    torso.freeze_mode = RigidBody3D.FREEZE_MODE_STATIC
    add_child(torso)

    var limb_defs := {
        "ArmL": Vector3(-0.45, 0.3, 0), "ArmR": Vector3(0.45, 0.3, 0),
        "LegL": Vector3(-0.2, -0.4, 0), "LegR": Vector3(0.2, -0.4, 0),
    }
    for limb_name in limb_defs:
        var shoulder: Vector3 = torso.global_position + limb_defs[limb_name]
        var limb := _make_part(Vector3(0.25, 0.7, 0.25), 2.0, shoulder + Vector3(0, -0.35, 0), limb_name, Color(0.8, 0.6, 0.5))
        add_child(limb)
        var joint := _pin(torso, limb, shoulder)
        limbs[limb_name] = {"body": limb, "joint": joint}

    heart = _make_part(Vector3(0.3, 0.3, 0.25), 0.6, torso.global_position + Vector3(0.08, 0.15, 0.1), "Heart", Color(0.5, 0.02, 0.05))
    add_child(heart)
    heart_joint = _pin(torso, heart, heart.global_position)

func _make_part(size: Vector3, mass: float, pos: Vector3, part_name: String, color: Color) -> RigidBody3D:
    var b := RigidBody3D.new()
    b.name = part_name
    b.mass = mass
    b.position = pos
    var cs := CollisionShape3D.new()
    var bs := BoxShape3D.new()
    bs.size = size
    cs.shape = bs
    b.add_child(cs)
    var mi := MeshInstance3D.new()
    var bm := BoxMesh.new()
    bm.size = size
    mi.mesh = bm
    var mat := StandardMaterial3D.new()
    mat.albedo_color = color
    mi.material_override = mat
    b.add_child(mi)
    return b

func _pin(a: Node3D, b: Node3D, at: Vector3) -> PinJoint3D:
    var j := PinJoint3D.new()
    add_child(j)
    j.global_position = at
    j.node_a = j.get_path_to(a)
    j.node_b = j.get_path_to(b)
    return j

func _physics_process(_delta: float) -> void:
    if rig == null or torso == null:
        return
    for side in ["left", "right"]:
        var st: Dictionary = rig.get_hand_state(side)
        if not st.grip:
            continue
        var hand_pos: Vector3 = st.ctrl.global_position
        var away := (hand_pos - torso.global_position).normalized()
        if st.vel.dot(away) < RIP_SPEED:
            continue
        for b in st.sense.get_overlapping_bodies():
            if b == heart and is_instance_valid(heart_joint):
                _rip_heart(away)
                break
            for limb_name in limbs:
                var entry: Dictionary = limbs[limb_name]
                if b == entry.body and is_instance_valid(entry.joint):
                    _rip_limb(limb_name, away)
                    break

func _rip_limb(limb_name: String, dir: Vector3) -> void:
    var entry: Dictionary = limbs[limb_name]
    entry.joint.queue_free()
    entry.joint = null
    limbs[limb_name] = entry
    entry.body.apply_central_impulse(dir * 3.0)
    Gore.spawn_blood(self, entry.body.global_position, dir)

func _rip_heart(dir: Vector3) -> void:
    heart_joint.queue_free()
    heart_joint = null
    heart.apply_central_impulse(dir * 2.0)
    Gore.spawn_blood(self, heart.global_position, dir, 80)
