import * as THREE from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import { AdminWatch, ownerState } from './admin-watch.js';
import { createPokeCompanion } from './poke-companion.js';
import { createCosmetics } from './cosmetics.js';
import { createGorillaRig } from './gorilla-rig.js';

// PS1-style dither: ordered Bayer dither in screen space plus vertex snapping.
const ditherVert = `
varying vec3 vColor;
uniform float uSnap;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec4 clip = projectionMatrix * mv;
  clip.xyz /= clip.w;
  clip.xy = floor(clip.xy * uSnap) / uSnap;
  clip.xyz *= clip.w;
  gl_Position = clip;
  vColor = color;
}
`;
const ditherFrag = `
varying vec3 vColor;
uniform float uDither;
float bayer4(vec2 p){
  int x = int(mod(p.x, 4.0));
  int y = int(mod(p.y, 4.0));
  int idx = x + y * 4;
  float m[16];
  m[0]=0.0;m[1]=8.0;m[2]=2.0;m[3]=10.0;m[4]=12.0;m[5]=4.0;m[6]=14.0;m[7]=6.0;
  m[8]=3.0;m[9]=11.0;m[10]=1.0;m[11]=9.0;m[12]=15.0;m[13]=7.0;m[14]=13.0;m[15]=5.0;
  for (int i = 0; i < 16; i++) { if (i == idx) return m[i] / 16.0; }
  return 0.0;
}
void main() {
  float level = dot(vColor, vec3(0.299, 0.587, 0.114));
  float t = bayer4(gl_FragCoord.xy);
  float q = floor(level * 8.0 + (t - 0.5) * uDither) / 8.0;
  gl_FragColor = vec4(vColor * (q / max(level, 0.001)), 1.0);
}
`;

const ditherMaterial = new THREE.ShaderMaterial({
  vertexShader: ditherVert,
  fragmentShader: ditherFrag,
  uniforms: { uSnap: { value: 120.0 }, uDither: { value: 1.0 } },
  vertexColors: true,
});

const renderer = new THREE.WebGLRenderer({ antialias: false });
renderer.setPixelRatio(1);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.xr.enabled = true;
document.body.appendChild(renderer.domElement);
document.body.appendChild(VRButton.createButton(renderer));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x050405);
scene.fog = new THREE.Fog(0x050405, 2, 18);

const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 50);
const rig = new THREE.Group();
rig.add(camera);
scene.add(rig);

// Placeholder room
const floor = new THREE.Mesh(
  new THREE.PlaneGeometry(20, 20),
  new THREE.MeshStandardMaterial({ color: 0x2a1f1f })
);
floor.rotation.x = -Math.PI / 2;
scene.add(floor);
scene.add(new THREE.HemisphereLight(0xffffff, 0x221111, 0.8));

// GTag-style arm locomotion: hand velocity relative to the body moves the rig.
const hands = [0, 1].map((i) => {
  const c = renderer.xr.getController(i);
  c.userData.prev = new THREE.Vector3();
  c.userData.grabbing = false;
  rig.add(c);
  return c;
});
const tmp = new THREE.Vector3();
let lastGrab = [false, false];
function updateLocomotion(dt) {
  hands.forEach((c, i) => {
    const pressed = c.userData.squeezed === true;
    if (pressed && !lastGrab[i]) c.userData.prev.copy(c.getWorldPosition(tmp));
    if (pressed) {
      const now = c.getWorldPosition(tmp).clone();
      const delta = c.userData.prev.clone().sub(now);
      // Owner speed multiplier (1x / 2.5x / 5x).
      delta.multiplyScalar(0.9 * ownerState.speed);
      // Without fly, the rig stays on the floor plane; with fly, vertical hand motion propels it.
      if (!ownerState.fly) delta.y = 0;
      rig.position.add(delta);
      c.userData.prev.copy(now);
    }
    lastGrab[i] = pressed;
  });
  if (!ownerState.fly) rig.position.y = 0;
}
hands.forEach((c) => {
  c.addEventListener('squeezestart', () => (c.userData.squeezed = true));
  c.addEventListener('squeezeend', () => (c.userData.squeezed = false));
});

// Stalking entity: slow approach when the player is not looking at it.
const STALKER_START = new THREE.Vector3(0, 0.9, -8);
const stalker = new THREE.Mesh(
  new THREE.CapsuleGeometry(0.3, 1.4, 4, 8),
  ditherMaterial
);
stalker.position.copy(STALKER_START);
scene.add(stalker);

// ESP: bright wireframe drawn over walls on the stalker.
const espMesh = new THREE.Mesh(
  stalker.geometry,
  new THREE.MeshBasicMaterial({ color: 0xff3030, wireframe: true, depthTest: false, transparent: true, opacity: 0.9 })
);
espMesh.renderOrder = 999;
espMesh.visible = false;
stalker.add(espMesh);

const stalkerDir = new THREE.Vector3();
function updateStalker(dt) {
  if (ownerState.resetStalkerRequested) {
    stalker.position.copy(STALKER_START);
    ownerState.resetStalkerRequested = false;
  }
  espMesh.visible = ownerState.esp;
  // Owner freeze: skip movement entirely.
  if (ownerState.freezeStalker) return;
  camera.getWorldDirection(stalkerDir);
  const toStalker = stalker.position.clone().sub(camera.getWorldPosition(tmp)).normalize();
  const looking = stalkerDir.dot(toStalker) > 0.6;
  if (!looking) {
    const speed = 0.8 * dt;
    const toPlayer = rig.position.clone().sub(stalker.position).setY(0);
    if (toPlayer.length() > 1.2) stalker.position.add(toPlayer.normalize().multiplyScalar(speed));
  }
}

// Room networking stub: swap for a WebSocket or WebRTC session later.
// hostId/localId let the admin watch decide who may moderate.
const room = { id: 'local', players: [], hostId: 'local', localId: 'local' };
function joinRoom(id) {
  room.id = id;
  // TODO: connect to signaling server, sync rig and stalker state
}
joinRoom('local');

// Admin Watch: moderation panel, troll soundboard, and owner cheats on the wrist.
// Admin actions are local until networking exists; onAdminAction is the hook for it.
const adminWatch = new AdminWatch({
  renderer,
  controllers: hands,
  room,
  localId: room.localId,
  onAdminAction: (action, playerId) => {
    // TODO: broadcast action to the room server
    console.log('[admin]', action, playerId);
  },
});

// Poke companion (OWNER tab: POKE BOT) and player cosmetics (long arms, tiara/bow/nails, badge).
const pokeCompanion = createPokeCompanion({ scene, camera, ownerState });
// Gorilla body: head and torso follow the camera, arms IK to the controllers. Legless.
const gorilla = createGorillaRig({ camera, rig, hands, ownerState, material: ditherMaterial });
const cosmetics = createCosmetics({ camera, rig, hands, ownerState, headAnchor: gorilla.headGroup });

// Gore mist: simple particle layer (placeholder).
const mistGeo = new THREE.BufferGeometry();
const mistPos = new Float32Array(300 * 3).map(() => (Math.random() - 0.5) * 10);
mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
scene.add(new THREE.Points(mistGeo, new THREE.PointsMaterial({ color: 0x5a0000, size: 0.05 })));

let prev = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min((now - prev) / 1000, 0.1);
  prev = now;
  updateLocomotion(dt);
  updateStalker(dt);
  gorilla.update();
  cosmetics.update();
  pokeCompanion.update(dt);
  adminWatch.update();
  renderer.render(scene, camera);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
