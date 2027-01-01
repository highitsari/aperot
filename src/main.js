import * as THREE from 'three';
import { VRButton } from 'three/examples/jsm/webxr/VRButton.js';
import { AdminWatch, ownerState } from './admin-watch.js';
import { createPokeCompanion } from './poke-companion.js';
import { createCosmetics } from './cosmetics.js';
import { createGorillaRig } from './gorilla-rig.js';
import { createTestingStation } from './testing-station.js';
import { createAdvancedLocomotion } from './advanced-locomotion.js';
import { createSkydome } from './skydome.js';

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

// Colliders for locomotion raycasts (walls, props, climbables). Filled by the modules that add geometry.
const solids = [];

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
// Advanced locomotion (wall surf, grip-to-climb, props). Created below; the loop calls it after this pull.
let locomotion = null;
function updateLocomotion(dt) {
  hands.forEach((c, i) => {
    const pressed = c.userData.squeezed === true;
    if (pressed && !lastGrab[i]) c.userData.prev.copy(c.getWorldPosition(tmp));
    // Hands anchored to a climbable or holding a prop are handled by the locomotion module.
    const busy = locomotion ? locomotion.isHandBusy(i) : false;
    if (pressed && !busy) {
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

// Game modes: 'lobby' (default, no stalker), 'freeplay' (no stalker), 'horror' (stalker active).
// Preset with ?mode=horror in the URL. Switch in-world with the mode pedestal below.
const GAME_MODES = ['lobby', 'freeplay', 'horror'];
const MODE_COLORS = { lobby: 0x2a6a2a, freeplay: 0x2a4a8a, horror: 0x8a1a1a };
const urlMode = new URLSearchParams(window.location.search).get('mode');
let gameMode = GAME_MODES.includes(urlMode) ? urlMode : 'lobby';

// Mode pedestal: a world object (not on the admin watch). Squeeze a hand near it to cycle modes.
const modePedestal = new THREE.Mesh(
  new THREE.BoxGeometry(0.3, 0.3, 0.3),
  new THREE.MeshStandardMaterial({ color: MODE_COLORS[gameMode] })
);
modePedestal.position.set(-2, 1.0, -2);
scene.add(modePedestal);

// PS1-style skydome: palette follows the game mode. Low segment count, one draw call.
const sky = createSkydome({ scene, camera });
sky.setMode(gameMode);

const STALKER_START = new THREE.Vector3(0, 0.9, -8);

function setGameMode(mode) {
  if (!GAME_MODES.includes(mode)) return;
  gameMode = mode;
  modePedestal.material.color.setHex(MODE_COLORS[mode]);
  sky.setMode(mode);
  if (mode !== 'horror') stalker.position.copy(STALKER_START);
  console.log('[mode]', mode);
}

function cycleGameMode() {
  setGameMode(GAME_MODES[(GAME_MODES.indexOf(gameMode) + 1) % GAME_MODES.length]);
}

const PEDESTAL_RANGE = 0.4;
hands.forEach((c) => {
  c.addEventListener('squeezestart', () => {
    const handPos = c.getWorldPosition(new THREE.Vector3());
    const pedPos = modePedestal.getWorldPosition(new THREE.Vector3());
    if (handPos.distanceTo(pedPos) < PEDESTAL_RANGE) cycleGameMode();
  });
});

// Stalking entity: slow approach when the player is not looking at it. Horror mode only.
const stalker = new THREE.Mesh(
  new THREE.CapsuleGeometry(0.3, 1.4, 4, 8),
  ditherMaterial
);
stalker.position.copy(STALKER_START);
stalker.visible = gameMode === 'horror';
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
  // Stalker exists only in horror mode; hidden and inactive in lobby/freeplay.
  const active = gameMode === 'horror';
  stalker.visible = active;
  espMesh.visible = active && ownerState.esp;
  if (!active) return;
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

// Admin Watch: moderation panel, troll soundboard (plus MP4 clips), and owner cheats on the wrist.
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

// Testing / Dissection Station: lobby portal at (-2, 1, -3.2) leads to a mannequin with detachable limbs
// and a heart-rip mechanic. Hooks (onSound, onKill, onDetach) are for networking and moderation later.
const testingStation = createTestingStation({
  scene,
  rig,
  hands,
  material: ditherMaterial,
  onSound: (kind, detail) => console.log('[station:sound]', kind, detail ?? ''),
  onKill: (how) => console.log('[station:kill]', how),
  onDetach: (limb) => console.log('[station:detach]', limb),
});

// Advanced locomotion: wall surfing, grip-to-climb, and pole / ball props. Adds its test geometry to solids.
locomotion = createAdvancedLocomotion({ scene, rig, camera, hands, solids, ownerState });

// Gore mist: simple particle layer (placeholder). Horror mode only.
const mistGeo = new THREE.BufferGeometry();
const mistPos = new Float32Array(300 * 3).map(() => (Math.random() - 0.5) * 10);
mistGeo.setAttribute('position', new THREE.BufferAttribute(mistPos, 3));
const mist = new THREE.Points(mistGeo, new THREE.PointsMaterial({ color: 0x5a0000, size: 0.05 }));
mist.visible = gameMode === 'horror';
scene.add(mist);

let prev = performance.now();
renderer.setAnimationLoop(() => {
  const now = performance.now();
  const dt = Math.min((now - prev) / 1000, 0.1);
  prev = now;
  mist.visible = gameMode === 'horror';
  sky.update();
  updateLocomotion(dt);
  locomotion.update(dt);
  updateStalker(dt);
  gorilla.update();
  cosmetics.update();
  pokeCompanion.update(dt);
  testingStation.update(dt);
  adminWatch.update();
  renderer.render(scene, camera);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});
