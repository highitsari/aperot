import * as THREE from 'three';

// PS1-style skydome: an inside-out sphere with a dark vertical gradient, a moon disc,
// sparse stars, and ordered dither quantized to a 16-level palette. One draw call, no textures.
// The dome follows the camera so it never clips. Palette follows the game mode.
const PALETTES = {
  lobby: { top: [0.05, 0.08, 0.07], horizon: [0.16, 0.22, 0.16], moon: [0.6, 0.68, 0.5] },
  freeplay: { top: [0.05, 0.06, 0.12], horizon: [0.14, 0.16, 0.26], moon: [0.62, 0.66, 0.82] },
  horror: { top: [0.02, 0.0, 0.01], horizon: [0.2, 0.02, 0.03], moon: [0.8, 0.22, 0.15] },
};

const vert = `
varying vec3 vDir;
uniform float uSnap;
void main() {
  vDir = position;
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  clip.xyz /= clip.w;
  clip.xy = floor(clip.xy * uSnap) / uSnap;
  clip.xyz *= clip.w;
  gl_Position = clip;
}
`;

const frag = `
varying vec3 vDir;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uMoon;
uniform vec3 uMoonDir;
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uTop, pow(h, 0.5));
  // Moon: hard-edged disc, reads as a chunky low-res sprite.
  float moon = step(0.9935, dot(d, normalize(uMoonDir)));
  col = mix(col, uMoon, moon);
  // Stars: coarse grid hash, only above the horizon band.
  vec2 g = floor(d.xz / max(d.y, 0.05) * 60.0);
  float s = fract(sin(dot(g, vec2(12.9898, 78.233))) * 43758.5453);
  col += step(0.996, s) * step(0.15, h) * 0.5;
  // Ordered 2x2 dither, then quantize to 16 levels per channel.
  float t = (mod(floor(gl_FragCoord.x), 2.0) + 2.0 * mod(floor(gl_FragCoord.y), 2.0)) / 4.0;
  col = floor(col * 15.0 + (t - 0.375)) / 15.0;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export function createSkydome({ scene, camera, radius = 30, snap = 120 }) {
  const uniforms = {
    uTop: { value: new THREE.Color() },
    uHorizon: { value: new THREE.Color() },
    uMoon: { value: new THREE.Color() },
    uMoonDir: { value: new THREE.Vector3(-0.4, 0.55, -0.7).normalize() },
    uSnap: { value: snap },
  };
  const material = new THREE.ShaderMaterial({
    vertexShader: vert,
    fragmentShader: frag,
    uniforms,
    side: THREE.BackSide,
    depthTest: false,
    depthWrite: false,
  });
  // Low segment count keeps the dome cheap on standalone Quest.
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 16, 10), material);
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  scene.add(mesh);

  const tmp = new THREE.Vector3();

  function setMode(mode) {
    const p = PALETTES[mode] || PALETTES.lobby;
    uniforms.uTop.value.setRGB(...p.top);
    uniforms.uHorizon.value.setRGB(...p.horizon);
    uniforms.uMoon.value.setRGB(...p.moon);
  }

  // Call once per frame so the dome stays centered on the player.
  function update() {
    mesh.position.copy(camera.getWorldPosition(tmp));
  }

  setMode('lobby');
  return { mesh, setMode, update };
}
