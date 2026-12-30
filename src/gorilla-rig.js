import * as THREE from 'three';

// Legless low-poly GTag/Capuchin-style gorilla body.
// Head and torso sit on the camera/rig and follow head yaw. Shoulders anchor the arms.
// Each arm is a two-bone IK chain (upper arm, forearm, elbow joint) solved from the shoulder to the
// controller, with an outward/down elbow pole. Hands follow controller orientation.
// Vertex colors are baked per face so the PS1 dither ShaderMaterial shades facets flat.

const FUR = 0x3b2a20;
const FUR_DARK = 0x221912;
const FACE = 0x1a1210;
const PALM = 0x5a4234;

const UP = new THREE.Vector3(0, 1, 0);
const FWD_REF = new THREE.Vector3(0, 0, -1);
const BASE_UPPER = 0.3;
const BASE_FORE = 0.28;
const SHOULDER_HALF_WIDTH = 0.2;
const SHOULDER_Y = 0.1;
const REST_OFFSET = new THREE.Vector3(0.15, -0.45, -0.25);

// Flat per-face shade (deterministic) baked into vertex colors.
function paint(geo, hex, shade = 1) {
  const g = geo.toNonIndexed();
  const base = new THREE.Color(hex);
  const count = g.attributes.position.count;
  const colors = new Float32Array(count * 3);
  for (let f = 0; f < count; f += 3) {
    const s = shade * (0.85 + 0.15 * ((f / 3) % 3) / 2);
    for (let k = 0; k < 3; k++) {
      const i = (f + k) * 3;
      colors[i] = base.r * s;
      colors[i + 1] = base.g * s;
      colors[i + 2] = base.b * s;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

// Unit bone: cylinder from origin up to (0,1,0), stretched between joints by setBone.
function boneGeometry(rTop, rBottom) {
  return new THREE.CylinderGeometry(rTop, rBottom, 1, 6, 1).translate(0, 0.5, 0);
}

const _dir = new THREE.Vector3();
function setBone(mesh, a, b) {
  _dir.copy(b).sub(a);
  const len = Math.max(_dir.length(), 1e-4);
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(UP, _dir.divideScalar(len));
  mesh.scale.set(1, len, 1);
}

export function createGorillaRig({ camera, rig, hands, ownerState, material }) {
  const headGroup = new THREE.Group();
  const torsoGroup = new THREE.Group();
  rig.add(headGroup, torsoGroup);

  // Head: low-poly skull, brow, dark face, ears. Local origin is the eye line.
  const skull = new THREE.Mesh(paint(new THREE.IcosahedronGeometry(0.14, 1).scale(1, 0.95, 1.05), FUR), material);
  const brow = new THREE.Mesh(paint(new THREE.BoxGeometry(0.2, 0.04, 0.08), FUR_DARK), material);
  brow.position.set(0, 0.05, -0.1);
  const face = new THREE.Mesh(paint(new THREE.IcosahedronGeometry(0.075, 0).scale(1, 0.8, 0.7), FACE), material);
  face.position.set(0, -0.04, -0.12);
  const earGeo = paint(new THREE.IcosahedronGeometry(0.04, 0), FUR_DARK);
  const earL = new THREE.Mesh(earGeo, material);
  const earR = new THREE.Mesh(earGeo, material);
  earL.position.set(-0.13, 0.01, 0);
  earR.position.set(0.13, 0.01, 0);
  headGroup.add(skull, brow, face, earL, earR);

  // Torso: chest mass that yaws with the head.
  const chest = new THREE.Mesh(paint(new THREE.IcosahedronGeometry(0.26, 1).scale(1.05, 1.15, 0.85), FUR), material);
  torsoGroup.add(chest);

  // Shoulder anchors in torso-local space: index 0 = left, 1 = right.
  const shoulderLocal = [
    new THREE.Vector3(-SHOULDER_HALF_WIDTH, SHOULDER_Y, 0),
    new THREE.Vector3(SHOULDER_HALF_WIDTH, SHOULDER_Y, 0),
  ];
  const shoulderGeo = paint(new THREE.IcosahedronGeometry(0.08, 0), FUR_DARK);
  const shoulderMeshes = shoulderLocal.map(() => {
    const m = new THREE.Mesh(shoulderGeo, material);
    rig.add(m);
    return m;
  });

  const upperGeo = paint(boneGeometry(0.06, 0.045), FUR);
  const foreGeo = paint(boneGeometry(0.05, 0.04), FUR);
  const elbowGeo = paint(new THREE.IcosahedronGeometry(0.045, 0), FUR_DARK);
  const handGeo = paint(new THREE.BoxGeometry(0.07, 0.06, 0.1).translate(0, 0, -0.04), PALM);

  // Arm i follows hands[i]. Side is -1 for index 0 (left) and +1 for index 1 (right).
  const arms = hands.map((controller, i) => {
    const side = i === 0 ? -1 : 1;
    const parts = {
      upper: new THREE.Mesh(upperGeo, material),
      fore: new THREE.Mesh(foreGeo, material),
      elbow: new THREE.Mesh(elbowGeo, material),
      hand: new THREE.Mesh(handGeo, material),
    };
    rig.add(parts.upper, parts.fore, parts.elbow, parts.hand);
    return { controller, side, shoulderIdx: i, ...parts, connected: false };
  });
  hands.forEach((c, i) => {
    c.addEventListener('connected', (e) => {
      arms[i].connected = true;
      if (e.data && e.data.handedness === 'left') arms[i].side = -1;
      if (e.data && e.data.handedness === 'right') arms[i].side = 1;
    });
    c.addEventListener('disconnected', () => (arms[i].connected = false));
  });

  const yawQ = new THREE.Quaternion();
  const headPos = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const shoulder = new THREE.Vector3();
  const target = new THREE.Vector3();
  const toT = new THREE.Vector3();
  const u = new THREE.Vector3();
  const wrist = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const v = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const offset = new THREE.Vector3();

  function update() {
    // Head position from the camera, expressed in rig-local space.
    camera.getWorldPosition(headPos);
    rig.worldToLocal(headPos);

    // Yaw only: torso and shoulders face where the head faces, staying upright.
    camera.getWorldDirection(fwd);
    fwd.y = 0;
    if (fwd.lengthSq() < 1e-6) fwd.set(0, 0, -1);
    fwd.normalize();
    yawQ.setFromUnitVectors(FWD_REF, fwd);

    headGroup.position.copy(headPos).add(offset.set(0, -0.05, 0));
    // Full head rotation from the camera (rig child, so this is rig-local).
    headGroup.quaternion.copy(camera.quaternion);

    torsoGroup.position.copy(headPos).add(offset.set(0, -0.3, 0));
    torsoGroup.quaternion.copy(yawQ);

    // Long arms scale bone lengths. Off = 1x.
    const reach = ownerState.longArms ? (ownerState.longArmMultiplier ?? 1) : 1;
    const L1 = BASE_UPPER * reach;
    const L2 = BASE_FORE * reach;

    arms.forEach((arm) => {
      // Shoulder anchor in rig-local space.
      shoulder.copy(shoulderLocal[arm.shoulderIdx]).applyQuaternion(yawQ).add(torsoGroup.position);
      shoulderMeshes[arm.shoulderIdx].position.copy(shoulder);
      shoulderMeshes[arm.shoulderIdx].quaternion.copy(yawQ);

      // Target: tracked controller, or a rest pose in front of the chest when disconnected.
      if (arm.connected) {
        target.copy(arm.controller.position);
      } else {
        offset.set(arm.side * REST_OFFSET.x, REST_OFFSET.y, REST_OFFSET.z).applyQuaternion(yawQ);
        target.copy(shoulder).add(offset);
      }

      // Two-bone IK: clamp the shoulder-to-target distance to the reachable band.
      toT.copy(target).sub(shoulder);
      const maxD = (L1 + L2) * 0.999;
      const minD = Math.abs(L1 - L2) + 0.01;
      const d = THREE.MathUtils.clamp(toT.length(), minD, maxD);
      if (toT.lengthSq() < 1e-8) u.set(0, -1, 0);
      else u.copy(toT).normalize();
      wrist.copy(shoulder).addScaledVector(u, d);

      // Elbow pole: outward, down, and back. Projected perpendicular to the reach direction.
      pole.set(arm.side * 0.6, -0.8, 0.4).applyQuaternion(yawQ);
      v.copy(pole).addScaledVector(u, -pole.dot(u)).normalize();

      // Law of cosines places the elbow on the circle around the shoulder-wrist axis.
      const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
      const h = Math.sqrt(Math.max(L1 * L1 - a * a, 0));
      elbow.copy(shoulder).addScaledVector(u, a).addScaledVector(v, h);

      setBone(arm.upper, shoulder, elbow);
      setBone(arm.fore, elbow, wrist);
      arm.elbow.position.copy(elbow);

      arm.hand.position.copy(wrist);
      if (arm.connected) arm.hand.quaternion.copy(arm.controller.quaternion);
      else arm.hand.quaternion.copy(yawQ);
    });
  }

  return { update, arms, headGroup };
}
