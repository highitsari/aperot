import * as THREE from 'three';

// Player cosmetics: long arms, head cosmetics (tiara / pink bow), pink nails, and an owner badge.
// When headAnchor is given (the gorilla head group), head cosmetics follow its position and rotation.
// All of these are local visuals. The local camera sits inside the head, so most of them are
// seen by other players once networking exists; the owner can check them with a mirror or the ESP view.

const PINK = 0xff7fc0;
const GOLD = 0xf2c14e;
const CRYSTAL = 0xff9ad5;

function canvasTexture(w, h, draw) {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  draw(cv.getContext('2d'), w, h);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createCosmetics({ camera, rig, hands, ownerState, headAnchor = null }) {
  // Avatar root: on the gorilla head when provided, otherwise it rides the camera inside the rig.
  const avatar = new THREE.Group();
  if (headAnchor) headAnchor.add(avatar);
  else rig.add(avatar);

  // Tiara: gold band with pink crystals.
  const tiara = new THREE.Group();
  const band = new THREE.Mesh(
    new THREE.TorusGeometry(0.07, 0.008, 4, 12),
    new THREE.MeshLambertMaterial({ color: GOLD, flatShading: true })
  );
  band.rotation.x = Math.PI / 2;
  tiara.add(band);
  const crystalMat = new THREE.MeshLambertMaterial({ color: CRYSTAL, flatShading: true });
  for (let i = 0; i < 3; i++) {
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.014, 0), crystalMat);
    gem.position.set((i - 1) * 0.035, 0.012, -0.068 + Math.abs(i - 1) * 0.01);
    tiara.add(gem);
  }
  tiara.position.set(0, 0.12, 0);
  avatar.add(tiara);

  // Pink satin bow.
  const bow = new THREE.Group();
  const bowMat = new THREE.MeshLambertMaterial({ color: PINK, flatShading: true, side: THREE.DoubleSide });
  [-1, 1].forEach((side) => {
    const loop = new THREE.Mesh(new THREE.ConeGeometry(0.035, 0.06, 4), bowMat);
    loop.rotation.z = (side * Math.PI) / 2;
    loop.position.set(side * 0.04, 0, 0);
    bow.add(loop);
  });
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.014, 6, 4), bowMat);
  bow.add(knot);
  bow.position.set(-0.05, 0.12, -0.06);
  bow.rotation.y = 0.3;
  avatar.add(bow);

  // Owner badge over the head.
  const badgeTex = canvasTexture(512, 160, (g, w, h) => {
    g.fillStyle = 'rgba(18,12,12,0.85)';
    g.fillRect(0, 0, w, h);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#f2c14e';
    g.font = 'bold 56px monospace';
    g.fillText('👑 Aria-hime', w / 2, 56);
    g.fillStyle = '#ff9ad5';
    g.font = 'bold 30px monospace';
    g.fillText('Princess of Lifesteal', w / 2, 112);
  });
  const badge = new THREE.Sprite(new THREE.SpriteMaterial({ map: badgeTex, transparent: true, depthTest: false }));
  badge.scale.set(0.36, 0.113, 1);
  badge.position.set(0, 0.26, 0);
  avatar.add(badge);

  // Pink nails on each controller, plus long-arm sleeves that stretch back toward the shoulder.
  const nailMat = new THREE.MeshLambertMaterial({ color: PINK, flatShading: true });
  const nails = [];
  const armGeo = new THREE.CylinderGeometry(0.025, 0.03, 1, 6);
  armGeo.rotateX(Math.PI / 2); // lay along local z
  const armMat = new THREE.MeshLambertMaterial({ color: 0x2a1f1f, flatShading: true });
  const arms = hands.map((c) => {
    const cluster = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const nail = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.004, 0.012), nailMat);
      nail.position.set((i - 1) * 0.014, 0.01, -0.08);
      cluster.add(nail);
    }
    cluster.visible = false;
    c.add(cluster);
    nails.push(cluster);

    const arm = new THREE.Mesh(armGeo, armMat);
    arm.visible = false;
    c.add(arm);
    return arm;
  });

  const armBase = 0.4;
  const cp = new THREE.Vector3();

  function update() {
    if (!headAnchor) {
      // Fallback: head follows the camera inside the rig, yaw only.
      camera.getWorldPosition(cp);
      rig.worldToLocal(cp);
      avatar.position.set(cp.x, cp.y, cp.z);
      avatar.rotation.set(0, camera.rotation.y, 0);
    }

    const cos = ownerState.cosmeticIndex; // 0 OFF, 1 TIARA, 2 BOW, 3 NAILS
    tiara.visible = cos === 1;
    bow.visible = cos === 2;
    badge.visible = ownerState.badge === true;

    nails.forEach((n) => (n.visible = cos === 3));

    const mult = ownerState.longArms ? ownerState.longArmMultiplier : 0;
    arms.forEach((arm) => {
      arm.visible = ownerState.longArms === true;
      const len = armBase * mult;
      arm.scale.set(1, 1, Math.max(len, 0.001));
      arm.position.set(0, 0, len / 2);
    });
  }

  return { update };
}
