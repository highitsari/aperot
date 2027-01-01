# Gorilla Tag style physics rig: arm-swing locomotion, physical hand colliders,
# wall surfing (tangential momentum kept on walls) and grip climbing.
class_name PlayerRig
extends CharacterBody3D

const GRAVITY := 9.8
const SWING_GAIN := 1.4       # planted hand push multiplier
const AIR_SWING_GAIN := 0.35  # gripping while airborne, weaker push
const MAX_SPEED := 7.0
const WALL_SURF_BOOST := 1.08
const SNAP_TURN_DEG := 45.0
const HAND_RADIUS := 0.08
const GRIP_THRESHOLD := 0.6

var origin: XROrigin3D
var camera: XRCamera3D
var hands := {}
var _turning := false

func _ready() -> void:
    origin = XROrigin3D.new()
    add_child(origin)
    camera = XRCamera3D.new()
    origin.add_child(camera)

    var col := CollisionShape3D.new()
    var cap := CapsuleShape3D.new()
    cap.radius = 0.3
    cap.height = 1.8
    col.shape = cap
    col.position.y = 0.9
    add_child(col)

    for side in ["left", "right"]:
        hands[side] = _make_hand(side)

func _make_hand(side: String) -> Dictionary:
    var ctrl := XRController3D.new()
    ctrl.tracker = side + "_hand"
    origin.add_child(ctrl)

    # Physical hand collider: AnimatableBody3D pushes rigid bodies (limbs, props).
    var body := AnimatableBody3D.new()
    body.collision_layer = 2
    body.collision_mask = 0
    var shape := CollisionShape3D.new()
    var sphere := SphereShape3D.new()
    sphere.radius = HAND_RADIUS
    shape.shape = sphere
    body.add_child(shape)
    add_child(body)

    # Sensor used to detect whether the hand is touching world geometry.
    var sense := Area3D.new()
    sense.collision_mask = 1
    var sense_shape := CollisionShape3D.new()
    var sense_sphere := SphereShape3D.new()
    sense_sphere.radius = HAND_RADIUS * 1.8
    sense_shape.shape = sense_sphere
    sense.add_child(sense_shape)
    body.add_child(sense)

    return {"ctrl": ctrl, "body": body, "sense": sense, "last": Vector3.ZERO, "vel": Vector3.ZERO, "grip": false, "touching": false, "initialized": false}

func get_hand_state(side: String) -> Dictionary:
    return hands[side]

func _is_touching(h: Dictionary) -> bool:
    for b in h.sense.get_overlapping_bodies():
        if b != self:
            return true
    return false

func _physics_process(delta: float) -> void:
    var plant := Vector3.ZERO
    var plant_count := 0
    var air_push := Vector3.ZERO

    for side in hands:
        var h: Dictionary = hands[side]
        var ctrl: XRController3D = h.ctrl
        var target: Vector3 = ctrl.global_position
        h.body.global_position = target
        if not h.initialized:
            h.last = target
            h.initialized = true
        var last: Vector3 = h.last
        var hand_vel: Vector3 = (target - last) / maxf(delta, 0.0001)
        h.last = target
        h.vel = hand_vel
        h.grip = ctrl.get_float("grip") > GRIP_THRESHOLD
        h.touching = h.grip and _is_touching(h)

        if h.touching:
            # Hand is planted: body moves opposite to the hand, which is arm-swing
            # locomotion on ground and grip climbing on walls.
            plant += -hand_vel * SWING_GAIN
            plant_count += 1
        elif h.grip:
            air_push += -hand_vel * AIR_SWING_GAIN

    var anchored := plant_count > 0
    if anchored:
        var avg: Vector3 = plant / plant_count
        velocity = avg.limit_length(MAX_SPEED * 1.5)
    else:
        if not is_on_floor():
            velocity.y -= GRAVITY * delta
        velocity.x += air_push.x
        velocity.z += air_push.z
        var h_vel := Vector3(velocity.x, 0, velocity.z).limit_length(MAX_SPEED)
        velocity.x = h_vel.x
        velocity.z = h_vel.z
        if is_on_floor():
            velocity.x = lerpf(velocity.x, 0.0, 0.12)
            velocity.z = lerpf(velocity.z, 0.0, 0.12)

    var before := velocity
    move_and_slide()

    # Wall surfing: keep tangential momentum along the wall instead of stopping dead.
    if is_on_wall() and not is_on_floor() and not anchored:
        var n := get_wall_normal()
        var tangent := Vector3(before.x, 0, before.z).slide(n)
        if tangent.length() > 0.01:
            tangent = tangent.normalized() * Vector3(before.x, 0, before.z).length() * WALL_SURF_BOOST
            velocity.x = tangent.x
            velocity.z = tangent.z

    _handle_snap_turn()

func _handle_snap_turn() -> void:
    var stick: Vector2 = hands["right"].ctrl.get_vector2("primary")
    if absf(stick.x) > 0.7 and not _turning:
        origin.rotate_y(deg_to_rad(-signf(stick.x) * SNAP_TURN_DEG))
        _turning = true
    elif absf(stick.x) < 0.3:
        _turning = false
