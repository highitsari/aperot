import * as THREE from 'three';

// Testing / Dissection Station: a mannequin dummy with detachable limbs and an organ-ripping mechanic.
// Entry: squeeze the cyan portal pedestal in the lobby (-2, 1, -3.2). Inside: the orange pedestal resets the dummy,
// the cyan pedestal returns to the lobby.
// Limbs: squeeze a hand near a limb and yank it fast to tear it off (gore burst, sound, debris).
// Heart: move a hand fast and outward from inside the chest box to rip the heart out. The dummy dies instantly.
// Gore and sound are local effects. onSound and onKill are hooks for networking later.

const STATION_POS = new THREE.Vector3(8, 0, -8);
const ENTRY_POS = new THREE.Vector3(5.5, 0, -8);
const LOBBY_RETURN_POS = new THREE.Vector3(-2, 0, -1.2);
const PORTAL_LOBBY_POS = new THREE.Vector3(-2, 1.0, -3.2);
const RESET_PEDESTAL_POS = new THREE.Vector3(6.4, 0.6, -8);
const RETURN_PEDESTAL_POS = new THREE.Vector3(6.4, 0.6, -7);
const PLATFORM_Y = 0.1;
const PEDESTAL_RANGE = 0.4;
const GRAB_RADIUS = 0.2;
const YANK_SPEED = 1.6; // m/s, hand speed needed to tear a limb off
const RIP_SPEED = 2.5; // m/s, hand speed needed to rip the heart
const RIP_ALIGN = 0.6; // min dot(handVelocityDir, outwardDir)
const GRAVITY = 9.8;
const MAX_PARTICLES = 240;
const MAX_DECALS = 40;
const CHEST_BOX = new THREE.Box3(new THREE.Vector3(-0.25, -0.075, -0.14), new THREE.Vector3(0.25, 0.475, 0.14));
const CHEST_PAD = 0.05;
const CHEST_CENTER = new THREE.Vector3(0, 0.2, 0);
const HEART_HOME = new THREE.Vector3(0, 0.2, 0.17);

const SKIN = 0x8a7f78;
const CHEST_COLOR = 0x5a1418;
const DARK = 0x2a1a18;
const HEART_COLOR = 0x9a0f1c;

// Flat vertex color so the dither ShaderMaterial (vertexColors: true) can shade these props.
function paint(geo, hex) {
  const count = geo.attributes.position.count;
  const c = new THREE.Color(hex);
  const colors = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = c.r;
    colors[i * 3 + 1] = c.g;
    colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

function randomUpDir() {
  return new THREE.Vector3(Math.random() - 0.5, Math.random() * 0.8 + 0.2, Math.random() - 0.5).normalize();
}

// Sound: procedural noise burst through WebAudio. The AudioContext is created on the first squeeze (user gesture).
let audioCtx = null;
function getAudio() {
  if (!audioCtx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function playSfx(kind) {
  const ctx = getAudio();
  if (!ctx) return;
  const dur = kind === 'rip' ? 0.6 : 0.3;
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / data.length, 3);
  }
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const gain = ctx.createGain();
  gain.gain.value = kind === 'rip' ? 0.9 : 0.5;
  src.connect(gain).connect(ctx.destination);
  src.start();
}

export function createTestingStation({ scene, rig, hands, material, onSound = () => {}, onKill = () => {}, onDetach = () => {} }) {
  const tmpW = new THREE.Vector3();
  const tmpM = new THREE.Vector3();
  const tmpL = new THREE.Vector3();
  const tmpDir = new THREE.Vector3();
  const chestZone = CHEST_BOX.clone().expandByScalar(CHEST_PAD);

  // Station floor platform.
  const platform = new THREE.Mesh(
    paint(new THREE.BoxGeometry(3, 0.2, 3), 0x3d302c),
    material
  );
  platform.position.set(STATION_POS.x, PLATFORM_Y - 0.1, STATION_POS.z);
  scene.add(platform);

  // Mannequin root sits on the platform. Torso, arms, and head hang off the torso joint; legs off the root.
  const mannequin = new THREE.Group();
  mannequin.position.set(STATION_POS.x, PLATFORM_Y, STATION_POS.z);
  scene.add(mannequin);

  const torso = new THREE.Group();
  torso.position.set(0, 1.0, 0);
  mannequin.add(torso);

  const chest = new THREE.Mesh(paint(new THREE.BoxGeometry(0.5, 0.55, 0.28), CHEST_COLOR), material);
  chest.position.copy(CHEST_CENTER);
  torso.add(chest);

  // Dark cavity panel on the front of the chest. The heart sits in front of it.
  const cavity = new THREE.Mesh(paint(new THREE.BoxGeometry(0.3, 0.3, 0.02), DARK), material);
  cavity.position.set(0, 0.2, 0.15);
  torso.add(cavity);

  const heart = new THREE.Mesh(
    paint(new THREE.IcosahedronGeometry(0.07, 1).scale(1, 1.15, 0.9), HEART_COLOR),
    material
  );
  heart.position.copy(HEART_HOME);
  torso.add(heart);

  const pelvis = new THREE.Mesh(paint(new THREE.BoxGeometry(0.4, 0.15, 0.25), SKIN), material);
  pelvis.position.set(0, 0.9, 0);
  mannequin.add(pelvis);

  // Detachable limbs. Each pivot is the joint; the mesh hangs from it. reach = distance from joint to lowest point.
  function makeLimb(name, parent, pos, geo, offset, reach) {
    const pivot = new THREE.Group();
    pivot.position.copy(pos);
    parent.add(pivot);
    const mesh = new THREE.Mesh(paint(geo, SKIN), material);
    mesh.position.copy(offset);
    pivot.add(mesh);
    return {
      name,
      pivot,
      mesh,
      reach,
      home: { parent, pos: pos.clone(), quat: pivot.quaternion.clone() },
      detached: false,
      vel: new THREE.Vector3(),
      angVel: new THREE.Vector3(),
    };
  }
  const limbs = [
    makeLimb('head', torso, new THREE.Vector3(0, 0.6, 0), new THREE.SphereGeometry(0.12, 8, 6), new THREE.Vector3(0, 0.1, 0), 0.25),
    makeLimb('armL', torso, new THREE.Vector3(-0.34, 0.42, 0), new THREE.BoxGeometry(0.1, 0.5, 0.1), new THREE.Vector3(0, -0.25, 0), 0.5),
    makeLimb('armR', torso, new THREE.Vector3(0.34, 0.42, 0), new THREE.BoxGeometry(0.1, 0.5, 0.1), new THREE.Vector3(0, -0.25, 0), 0.5),
    makeLimb('legL', mannequin, new THREE.Vector3(-0.12, 0.9, 0), new THREE.BoxGeometry(0.13, 0.84, 0.13), new THREE.Vector3(0, -0.42, 0), 0.84),
    makeLimb('legR', mannequin, new THREE.Vector3(0.12, 0.9, 0), new THREE.BoxGeometry(0.13, 0.84, 0.13), new THREE.Vector3(0, -0.42, 0), 0.84),
  ];

  let heartRipped = false;
  let dead = false;

  // Pedestals: lobby portal, station reset, station return.
  function makePedestal(pos, hex) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.3, 0.3), new THREE.MeshStandardMaterial({ color: hex }));
    m.position.copy(pos);
    scene.add(m);
    return m;
  }
  makePedestal(PORTAL_LOBBY_POS, 0x2a8aa8);
  makePedestal(RESET_PEDESTAL_POS, 0xd08a2a);
  makePedestal(RETURN_PEDESTAL_POS, 0x2a8aa8);

  function teleport(pos) {
    rig.position.set(pos.x, 0, pos.z);
  }

  function resetMannequin() {
    for (const l of limbs) {
      if (!l.detached) continue;
      l.pivot.removeFromParent();
      l.home.parent.add(l.pivot);
      l.pivot.position.copy(l.home.pos);
      l.pivot.quaternion.copy(l.home.quat);
      l.detached = false;
      l.vel.set(0, 0, 0);
      l.angVel.set(0, 0, 0);
    }
    if (heartRipped) {
      heart.removeFromParent();
      torso.add(heart);
      heart.position.copy(HEART_HOME);
      heartRipped = false;
    }
    dead = false;
    torso.rotation.set(0, 0, 0);
    decals.forEach((d) => {
      scene.remove(d);
      d.geometry.dispose();
    });
    decals.length = 0;
  }

  const pedestals = [
    { pos: PORTAL_LOBBY_POS, action: () => teleport(ENTRY_POS) },
    { pos: RESET_PEDESTAL_POS, action: resetMannequin },
    { pos: RETURN_PEDESTAL_POS, action: () => teleport(LOBBY_RETURN_POS) },
  ];

  // Gore particles: a pooled Points layer. Dead slots are parked far below the floor.
  const PART_POS = new Float32Array(MAX_PARTICLES * 3).fill(-1000);
  const PART_VEL = new Float32Array(MAX_PARTICLES * 3);
  const PART_LIFE = new Float32Array(MAX_PARTICLES);
  let partCursor = 0;
  const partGeo = new THREE.BufferGeometry();
  partGeo.setAttribute('position', new THREE.BufferAttribute(PART_POS, 3));
  const partPoints = new THREE.Points(partGeo, new THREE.PointsMaterial({ color: 0x7a0010, size: 0.045 }));
  partPoints.frustumCulled = false;
  scene.add(partPoints);

  function burst(origin, count, speed) {
    for (let n = 0; n < count; n++) {
      const i = partCursor;
      partCursor = (partCursor + 1) % MAX_PARTICLES;
      const dir = randomUpDir();
      PART_POS[i * 3] = origin.x;
      PART_POS[i * 3 + 1] = origin.y;
      PART_POS[i * 3 + 2] = origin.z;
      PART_VEL[i * 3] = dir.x * speed * (0.5 + Math.random());
      PART_VEL[i * 3 + 1] = dir.y * speed * (0.5 + Math.random());
      PART_VEL[i * 3 + 2] = dir.z * speed * (0.5 + Math.random());
      PART_LIFE[i] = 0.8 + Math.random() * 0.7;
    }
  }

  function updateParticles(dt) {
    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (PART_LIFE[i] <= 0) continue;
      PART_LIFE[i] -= dt;
      PART_VEL[i * 3 + 1] -= GRAVITY * dt;
      for (let k = 0; k < 3; k++) PART_POS[i * 3 + k] += PART_VEL[i * 3 + k] * dt;
      if (PART_LIFE[i] <= 0 || PART_POS[i * 3 + 1] < 0) {
        PART_LIFE[i] = 0;
        PART_POS[i * 3] = PART_POS[i * 3 + 1] = PART_POS[i * 3 + 2] = -1000;
      }
    }
    partGeo.attributes.position.needsUpdate = true;
  }

  // Blood splatter decals on the platform, capped at MAX_DECALS.
  const decalMat = new THREE.MeshBasicMaterial({ color: 0x4a0008, transparent: true, opacity: 0.9, depthWrite: false });
  const decals = [];
  function splatter(x, z, n) {
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(0.06 + Math.random() * 0.12, 8), decalMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x + (Math.random() - 0.5) * 0.6, PLATFORM_Y + 0.005, z + (Math.random() - 0.5) * 0.6);
      scene.add(m);
      decals.push(m);
      if (decals.length > MAX_DECALS) {
        const old = decals.shift();
        scene.remove(old);
        old.geometry.dispose();
      }
    }
  }

  // Hand tracking. c.position is rig-local, so the rig's own movement does not add to hand speed.
  const handState = hands.map((c) => ({ controller: c, prev: c.position.clone(), vel: new THREE.Vector3(), holding: false, inited: false }));
  handState.forEach((h) => {
    h.controller.addEventListener('squeezestart', () => {
      h.holding = true;
      getAudio();
      const handPos = h.controller.getWorldPosition(new THREE.Vector3());
      for (const p of pedestals) {
        if (handPos.distanceTo(p.pos) < PEDESTAL_RANGE) p.action();
      }
    });
    h.controller.addEventListener('squeezeend', () => (h.holding = false));
  });

  function nearestAttachedLimb(handWorld) {
    let best = null;
    let bestD = GRAB_RADIUS;
    for (const l of limbs) {
      if (l.detached) continue;
      l.mesh.getWorldPosition(tmpM);
      const d = tmpM.distanceTo(handWorld);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  function detachLimb(l, handVel) {
    const pos = new THREE.Vector3();
    l.pivot.getWorldPosition(pos);
    scene.attach(l.pivot); // keeps world transform, moves the limb into the scene as debris
    l.detached = true;
    l.vel.copy(handVel).multiplyScalar(0.6).add(new THREE.Vector3(0, 0.8, 0));
    l.angVel.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(8);
    burst(pos, 30, 2.0);
    splatter(pos.x, pos.z, 3);
    playSfx('limb');
    onSound('limb', l.name);
    onDetach(l.name);
  }

  function updateDebris(dt) {
    for (const l of limbs) {
      if (!l.detached) continue;
      l.vel.y -= GRAVITY * dt;
      l.pivot.position.addScaledVector(l.vel, dt);
      if (l.pivot.position.y < l.reach) {
        // Floor contact: clamp, bounce a little, and damp sliding and spin.
        l.pivot.position.y = l.reach;
        l.vel.y *= -0.3;
        if (Math.abs(l.vel.y) < 0.05) l.vel.y = 0;
        l.vel.x *= 0.6;
        l.vel.z *= 0.6;
        l.angVel.multiplyScalar(0.7);
      }
      l.pivot.rotateX(l.angVel.x * dt);
      l.pivot.rotateY(l.angVel.y * dt);
      l.pivot.rotateZ(l.angVel.z * dt);
      l.angVel.multiplyScalar(Math.max(0, 1 - dt * 1.5));
    }
  }

  function ripHeart(h, handWorld) {
    heartRipped = true;
    dead = true;
    heart.removeFromParent();
    h.controller.add(heart); // heart now rides in the hand
    heart.position.set(0, 0, -0.08);
    torso.rotation.x = 0.35; // slump
    burst(handWorld, 70, 2.5);
    const chestWorld = torso.localToWorld(CHEST_CENTER.clone());
    splatter(chestWorld.x, chestWorld.z, 7);
    playSfx('rip');
    onSound('rip');
    onKill('heart');
  }

  function tryRipHeart(h, handWorld, speed) {
    if (heartRipped) return;
    torso.worldToLocal(tmpL.copy(handWorld));
    if (!chestZone.containsPoint(tmpL)) return;
    // Outward = from the chest center toward the hand. The mannequin is upright, so world and local directions match.
    const chestWorld = torso.localToWorld(CHEST_CENTER.clone());
    tmpDir.copy(handWorld).sub(chestWorld);
    if (tmpDir.lengthSq() < 1e-6) return;
    tmpDir.normalize();
    const vdir = h.vel.clone().divideScalar(speed);
    if (vdir.dot(tmpDir) < RIP_ALIGN) return;
    ripHeart(h, handWorld);
  }

  function update(dt) {
    if (dt > 0) {
      for (const h of handState) {
        if (h.inited) h.vel.copy(h.controller.position).sub(h.prev).divideScalar(dt);
        h.prev.copy(h.controller.position);
        h.inited = true;
      }
    }
    for (const h of handState) {
      const speed = h.vel.length();
      h.controller.getWorldPosition(tmpW);
      if (h.holding && speed > YANK_SPEED) {
        const limb = nearestAttachedLimb(tmpW);
        if (limb) detachLimb(limb, h.vel);
      }
      if (speed > RIP_SPEED) tryRipHeart(h, tmpW, speed);
    }
    updateDebris(dt);
    updateParticles(dt);
  }

  return {
    update,
    resetMannequin,
    teleport,
    isDead: () => dead,
    ENTRY_POS,
    STATION_POS,
  };
}
