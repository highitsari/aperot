# Boots OpenXR (falls back to flat desktop view), builds the arena, player rig and testing station.
extends Node3D

var player: PlayerRig
var station: TestingStation

func _ready() -> void:
    var xr := XRServer.find_interface("OpenXR")
    var xr_ok := false
    if xr and xr.initialize():
        xr_ok = true
    get_viewport().use_xr = xr_ok

    _build_arena()

    player = PlayerRig.new()
    player.position = Vector3(0, 0, 4)
    add_child(player)

    station = TestingStation.new()
    station.position = Vector3(0, 0, -4)
    add_child(station)
    station.setup(player)

    if not xr_ok:
        push_warning("OpenXR not available, running flat fallback camera")
        var cam := Camera3D.new()
        cam.position = Vector3(0, 1.6, 0)
        cam.current = true
        player.origin.add_child(cam)

func _build_arena() -> void:
    var ps1 := _ps1_material(Color(0.5, 0.5, 0.55))
    add_child(_box(Vector3(30, 0.2, 30), Vector3(0, -0.1, 0), ps1))
    add_child(_box(Vector3(30, 8, 0.4), Vector3(0, 4, -15), ps1))
    add_child(_box(Vector3(30, 8, 0.4), Vector3(0, 4, 15), ps1))
    add_child(_box(Vector3(0.4, 8, 30), Vector3(-15, 4, 0), ps1))
    add_child(_box(Vector3(0.4, 8, 30), Vector3(15, 4, 0), ps1))
    # climbable pillar and a wall for surfing
    add_child(_box(Vector3(0.6, 3, 0.6), Vector3(3, 1.5, -2), _ps1_material(Color(0.7, 0.6, 0.45))))
    add_child(_box(Vector3(12, 6, 0.3), Vector3(-6, 3, 8), _ps1_material(Color(0.4, 0.45, 0.5))))

func _box(size: Vector3, pos: Vector3, mat: Material) -> StaticBody3D:
    var body := StaticBody3D.new()
    body.position = pos
    var cs := CollisionShape3D.new()
    var bs := BoxShape3D.new()
    bs.size = size
    cs.shape = bs
    body.add_child(cs)
    var mi := MeshInstance3D.new()
    var bm := BoxMesh.new()
    bm.size = size
    mi.mesh = bm
    mi.material_override = mat
    body.add_child(mi)
    return body

func _ps1_material(tint: Color) -> ShaderMaterial:
    var mat := ShaderMaterial.new()
    mat.shader = load("res://shaders/ps1.gdshader")
    mat.set_shader_parameter("albedo_tex", _checker_texture())
    mat.set_shader_parameter("tint", tint)
    return mat

func _checker_texture() -> ImageTexture:
    var img := Image.create(8, 8, false, Image.FORMAT_RGBA8)
    for x in 8:
        for y in 8:
            var v := 0.85 if (x + y) % 2 == 0 else 0.55
            img.set_pixel(x, y, Color(v, v, v, 1.0))
    return ImageTexture.create_from_image(img)
