# Shared gore helpers (blood burst particles). Stateless; call Gore.spawn_blood(...).
class_name Gore
extends RefCounted

static func spawn_blood(parent: Node, pos: Vector3, dir: Vector3, amount: int = 40) -> void:
    var p := GPUParticles3D.new()
    p.amount = amount
    p.lifetime = 1.0
    p.one_shot = true
    p.explosiveness = 1.0
    var pm := ParticleProcessMaterial.new()
    var d := dir.normalized() if dir.length() > 0.001 else Vector3.UP
    pm.direction = d
    pm.spread = 35.0
    pm.initial_velocity_min = 1.5
    pm.initial_velocity_max = 3.5
    pm.gravity = Vector3(0, -9.8, 0)
    pm.color = Color(0.6, 0.02, 0.02)
    p.process_material = pm
    var mesh := SphereMesh.new()
    mesh.radius = 0.02
    mesh.height = 0.04
    var mat := StandardMaterial3D.new()
    mat.albedo_color = Color(0.6, 0.02, 0.02)
    mesh.material = mat
    p.draw_pass_1 = mesh
    parent.add_child(p)
    p.global_position = pos
    p.emitting = true
    parent.get_tree().create_timer(2.0).timeout.connect(p.queue_free)
