// PS1-style spatial shader: vertex jitter (screen-space grid snap) and color banding.
// Note: true per-pixel affine texture mapping is not exposed in Godot's shading language,
// so texture warping is approximated by disabling perspective-correct filtering (nearest sampling).
shader_type spatial;
render_mode cull_back, diffuse_lambert, specular_disabled;

uniform sampler2D albedo_tex : source_color, filter_nearest, repeat_enable;
uniform vec4 tint : source_color = vec4(1.0);
uniform float screen_grid = 120.0;
uniform float jitter_strength = 1.0;
uniform float color_levels = 16.0;

varying vec2 uv_v;

void vertex() {
	uv_v = UV;
	vec4 clip = PROJECTION_MATRIX * (MODELVIEW_MATRIX * vec4(VERTEX, 1.0));
	vec2 ndc = clip.xy / clip.w;
	ndc = mix(ndc, floor(ndc * screen_grid) / screen_grid, jitter_strength);
	clip.xy = ndc * clip.w;
	POSITION = clip;
}

void fragment() {
	vec4 col = texture(albedo_tex, uv_v) * tint;
	ALBEDO = floor(col.rgb * color_levels) / color_levels;
}
