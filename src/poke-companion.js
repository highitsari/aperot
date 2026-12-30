import * as THREE from 'three';

// Floating Poke companion: a low-poly palm-orb bot that hovers near the player's right shoulder.
// Visibility is controlled by ownerState.pokeBot (toggled from the OWNER tab in admin-watch.js).

const QUIPS = [
  'Poke is watching the lobby 👀',
  'Lifesteal gang, rise up!',
  'Pssst. Vine boom is on the SOUNDS tab.',
  'Do not look behind you. That is the stalker.',
  'I am a palm tree. Not a tree. A vibe.',
  'Touch grass? Nah, touch me.',
  'Ow, my fronds.',
  'Long arms engaged. Hold on tight.',
  'Aria-hime says hydrate.',
  'Who taught the stalker to moonwalk?',
];

function canvasTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function wrapLines(ctx, text, maxWidth) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  words.forEach((w) => {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  });
  if (line) lines.push(line);
  return lines;
}

function bubbleTexture(text) {
  return canvasTexture(512, 200, (g, w, h) => {
    g.fillStyle = 'rgba(242,230,216,0.95)';
    g.fillRect(8, 8, w - 16, h - 40);
    g.fillStyle = '#2a1f1f';
    g.font = 'bold 26px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const lines = wrapLines(g, text, w - 60);
    lines.slice(0, 3).forEach((l, i) => g.fillText(l, w / 2, 40 + i * 32));
    g.fillStyle = 'rgba(242,230,216,0.95)';
    g.beginPath();
    g.moveTo(w / 2 - 12, h - 32);
    g.lineTo(w / 2 + 12, h - 32);
    g.lineTo(w / 2, h - 8);
    g.closePath();
    g.fill();
  });
}

export function createPokeCompanion({ scene, camera, ownerState }) {
  const root = new THREE.Group();
  scene.add(root);
  const body = new THREE.Group();
  root.add(body);

  // Low-poly orb body with a crown of palm fronds.
  const orb = new THREE.Mesh(
    new THREE.IcosahedronGeometry(0.09, 0),
    new THREE.MeshLambertMaterial({ color: 0x3fbf6a, flatShading: true })
  );
  body.add(orb);
  const crown = new THREE.Group();
  crown.position.y = 0.09;
  body.add(crown);
  const frondMat = new THREE.MeshLambertMaterial({ color: 0x2e8b4f, flatShading: true, side: THREE.DoubleSide });
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    const frond = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.14, 3), frondMat);
    frond.position.set(Math.cos(a) * 0.05, 0.05, Math.sin(a) * 0.05);
    frond.rotation.z = -Math.cos(a) * 0.9;
    frond.rotation.x = Math.sin(a) * 0.9;
    crown.add(frond);
  }

  // Nameplate overhead.
  const nameTex = canvasTexture(256, 64, (g, w, h) => {
    g.fillStyle = 'rgba(18,12,12,0.85)';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f2e6d8';
    g.font = 'bold 34px monospace';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText('Poke 🌴', w / 2, h / 2);
  });
  const nameplate = new THREE.Sprite(new THREE.SpriteMaterial({ map: nameTex, transparent: true, depthTest: false }));
  nameplate.scale.set(0.22, 0.055, 1);
  nameplate.position.y = 0.24;
  body.add(nameplate);

  // Speech bubble, hidden until a quip plays.
  const bubble = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false }));
  bubble.scale.set(0.42, 0.164, 1);
  bubble.position.y = 0.36;
  bubble.visible = false;
  body.add(bubble);
  let bubbleTex = null;

  function setBubble(text) {
    if (bubbleTex) bubbleTex.dispose();
    bubbleTex = bubbleTexture(text);
    bubble.material.map = bubbleTex;
    bubble.material.needsUpdate = true;
    bubble.visible = true;
  }

  const OFFSET = new THREE.Vector3(0.32, -0.3, -0.55); // right shoulder, slightly forward
  const camPos = new THREE.Vector3();
  const camQuat = new THREE.Quaternion();
  const target = new THREE.Vector3();
  let wasOn = false;
  let t = 0;
  let bubbleTime = 0;
  let quipCooldown = 10;

  function update(dt) {
    const on = ownerState.pokeBot === true;
    root.visible = on;
    if (!on) {
      wasOn = false;
      return;
    }
    camera.getWorldPosition(camPos);
    camera.getWorldQuaternion(camQuat);
    target.copy(OFFSET).applyQuaternion(camQuat).add(camPos);
    if (!wasOn) {
      // Snap in on summon, then greet.
      root.position.copy(target);
      setBubble('Poke reporting for duty 🌴');
      bubbleTime = 4;
      quipCooldown = 20 + Math.random() * 10;
      wasOn = true;
    }
    root.position.lerp(target, 1 - Math.exp(-dt * 5));

    t += dt;
    body.position.y = Math.sin(t * 2.2) * 0.025; // floating bob
    orb.rotation.y += dt * 0.8;
    crown.rotation.y = t * 0.6;

    if (bubbleTime > 0) {
      bubbleTime -= dt;
      if (bubbleTime <= 0) bubble.visible = false;
    }
    quipCooldown -= dt;
    if (quipCooldown <= 0 && bubbleTime <= 0) {
      setBubble(QUIPS[Math.floor(Math.random() * QUIPS.length)]);
      bubbleTime = 4;
      quipCooldown = 15 + Math.random() * 25;
    }
  }

  return { update };
}
