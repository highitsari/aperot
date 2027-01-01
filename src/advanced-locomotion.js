import * as THREE from 'three';

// Advanced locomotion for the player rig.
//  1. Wall surfing: steep surfaces touching the body (moving into them) or a pressed hand remove the
//     into-wall velocity and keep the tangent component. Friction against walls is low, so momentum is kept.
//  2. Grip-to-climb: pressing grip near a mesh with userData.climbable anchors that hand to the world point.
//     The rig moves so the anchored hand stays put. On release the climb velocity is carried over as a launch.
//  3. Props: a pole and a ball can be grabbed. A pole planted on the floor turns the arm's push into a reactive
//     push on the rig (vault). A ball held on the floor turns the arm's push into a reactive push on the rig.
//     Released balls keep their velocity, bounce, and roll.
// update(dt) runs once per frame AFTER main's hand-pull step and owns the final rig position.
// main.js must skip the plain hand pull for hands where isHandBusy(i) is true.

const GRAVITY = 9.8;
const GROUND_FRICTION = 4;   // per second, on the floor
const WALL_FRICTION = 0.3;  // per second while touching a wall (low, so momentum is preserved)
const MAX_SPEED = 14;
const LAUNCH_MAX = 12;
const STEEP = 0.5;          // |normal.y| below this counts as a wall
const BODY_PROBE = 0.3;     // torso sits this far below the head camera
const BODY_RADIUS = 0.25;
const HAND_CONTACT = 0.08;
const GRIP_REACH = 0.12;
const PROP_GRAB = 0.2;
const POLE_LEN = 1.2;
const POLE_RADIUS = 0.03;
const POLE_TRANSFER = 6;    // per second, how strongly a planted pole pushes the rig
const BALL_RADIUS = 0.2;
const BALL_TRANSFER = 4;    // per second, how strongly a pushed ball pushes the rig
const BALL_BOUNCE = 0.5;
const BALL_ROLL_FRICTION = 2;
const UP = new THREE.Vector3(0, 1, 0);
const PROBE_DIRS = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0),
  new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, -1, 0),
  new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];

// Orient a unit-height mesh (base at origin) from point a to point b.
function setSegment(mesh, a, b) {
  const d = new THREE.Vector3().subVectors(b, a);
  const len = Math.max(d.length(), 1e-3);
  mesh.position.copy(a);
  mesh.quaternion.setFromUnitVectors(UP, d.divideScalar(len));
  mesh.scale.set(1, len, 1);
}

function closestOnSegment(p, a, b) {
  const s = new THREE.Vector3().subVectors(b, a);
  const t = THREE.MathUtils.clamp(new THREE.Vector3().subVectors(p, a).dot(s) / Math.max(s.lengthSq(), 1e-6), 0, 1);
  return a.clone().addScaledVector(s, t);
}

function slideAll(v, normals) {
  for (const n of normals) {
    const d = v.dot(n);
    if (d < 0) v.addScaledVector(n, -d);
  }
}

export function createAdvancedLocomotion({ scene, rig, camera, hands, solids, ownerState }) {
  const ray = new THREE.Raycaster();
  const fwd = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const armVel = new THREE.Vector3();
  const head = new THREE.Vector3();
  const horiz = new THREE.Vector3();
  const scratch = new THREE.Vector3();
  const move = new THREE.Vector3();
  const end = new THREE.Vector3();
  const pulled = new THREE.Vector3();
  const corr = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const climbVel = new THREE.Vector3();
  const lastEnd = rig.position.clone();

  // First hit along a unit direction within dist. Normal is returned in world space.
  function firstHit(origin, dir, dist) {
    ray.set(origin, dir);
    ray.far = dist;
    const hit = ray.intersectObjects(solids, true)[0];
    if (!hit || !hit.face) return null;
    const normal = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
    return { hit, normal, climbable: hit.object.userData.climbable === true };
  }

  // Test geometry: a climbable wall, a steep surf wall, a pole, and a ball.
  const climbWall = new THREE.Mesh(
    new THREE.BoxGeometry(0.2, 3, 4),
    new THREE.MeshStandardMaterial({ color: 0x4a3a30 })
  );
  climbWall.position.set(3, 1.5, -4);
  climbWall.userData.climbable = true;
  const surfWall = new THREE.Mesh(
    new THREE.BoxGeometry(8, 3, 0.2),
    new THREE.MeshStandardMaterial({ color: 0x3a3a44 })
  );
  surfWall.position.set(0, 1.5, -7);
  scene.add(climbWall, surfWall);
  solids.push(climbWall, surfWall);

  const poleMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(POLE_RADIUS, POLE_RADIUS, 1, 6, 1).translate(0, 0.5, 0),
    new THREE.MeshStandardMaterial({ color: 0x6a5a40 })
  );
  const ballMesh = new THREE.Mesh(
    new THREE.IcosahedronGeometry(BALL_RADIUS, 1),
    new THREE.MeshStandardMaterial({ color: 0x8a2a2a })
  );
  scene.add(poleMesh, ballMesh);
  const pole = {
    a: new THREE.Vector3(1.5, 0, -2),
    b: new THREE.Vector3(1.5, POLE_LEN, -2),
    heldBy: -1,
    pinned: false,
    pinPoint: new THREE.Vector3(),
  };
  setSegment(poleMesh, pole.a, pole.b);
  const ball = { pos: new THREE.Vector3(1, BALL_RADIUS, -1.5), vel: new THREE.Vector3(), heldBy: -1 };
  ballMesh.position.copy(ball.pos);

  // Per-hand state. now and handVel are world space, updated each frame.
  const grips = hands.map(() => ({
    wasPressed: false,
    ready: false,
    anchor: null,
    holding: null,
    now: new THREE.Vector3(),
    prev: new THREE.Vector3(),
    handVel: new THREE.Vector3(),
  }));

  function probeGrip(p) {
    let best = null;
    for (const d of PROBE_DIRS) {
      const r = firstHit(p, d, GRIP_REACH);
      if (r && r.climbable && (!best || r.hit.distance < best.hit.distance)) best = r;
    }
    return best ? best.hit : null;
  }

  function onPress(i) {
    const g = grips[i];
    if (ball.heldBy < 0 && ball.pos.distanceTo(g.now) < BALL_RADIUS + PROP_GRAB) {
      ball.heldBy = i;
      g.holding = 'ball';
      return;
    }
    if (pole.heldBy < 0 && closestOnSegment(g.now, pole.a, pole.b).distanceTo(g.now) < PROP_GRAB) {
      pole.heldBy = i;
      pole.pinned = false;
      g.holding = 'pole';
      return;
    }
    const hit = probeGrip(g.now);
    if (hit) g.anchor = hit.point.clone();
  }

  function onRelease(i) {
    const g = grips[i];
    if (ball.heldBy === i) {
      // Released ball keeps the hand's velocity (throw).
      ball.heldBy = -1;
      ball.vel.clampLength(0, MAX_SPEED);
    }
    if (pole.heldBy === i) {
      const dir = hands[i].getWorldDirection(fwd).negate().setY(0);
      if (dir.lengthSq() < 1e-4) dir.set(0, 0, -1);
      dir.normalize();
      const base = pole.pinned ? pole.pinPoint : g.now.clone().setY(0);
      // The pole falls and lies on the floor where it was released.
      pole.a.copy(base).setY(POLE_RADIUS);
      pole.b.copy(pole.a).addScaledVector(dir, POLE_LEN).setY(POLE_RADIUS);
      pole.heldBy = -1;
      pole.pinned = false;
      setSegment(poleMesh, pole.a, pole.b);
    }
    g.holding = null;
  }

  function updatePole(dt) {
    const h = pole.heldBy;
    if (h < 0) return;
    const g = grips[h];
    hands[h].getWorldDirection(fwd).negate();
    tip.copy(fwd).multiplyScalar(POLE_LEN).add(g.now);
    if (!pole.pinned) {
      setSegment(poleMesh, g.now, tip);
      // Planting: the tip reaches the floor while the arm pushes down.
      if (tip.y <= 0.02 && g.handVel.y < -0.2) {
        pole.pinned = true;
        pole.pinPoint.set(tip.x, 0, tip.z);
      }
    } else if (tip.y > 0.05) {
      pole.pinned = false;
    } else {
      setSegment(poleMesh, pole.pinPoint, g.now);
      // Reaction: the arm's motion relative to the rig is pushed back onto the rig (vault).
      armVel.copy(g.handVel).sub(vel);
      vel.addScaledVector(armVel, -Math.min(1, POLE_TRANSFER * dt));
    }
  }

  function updateBall(dt) {
    const h = ball.heldBy;
    if (h >= 0) {
      const g = grips[h];
      ball.pos.copy(g.now);
      if (ball.pos.y < BALL_RADIUS) ball.pos.y = BALL_RADIUS;
      ball.vel.copy(g.handVel);
      // Pushing a ball along the floor: the arm's horizontal push is reacted onto the rig.
      if (g.now.y < BALL_RADIUS + 0.1) {
        armVel.copy(g.handVel).sub(vel);
        armVel.y = 0;
        vel.addScaledVector(armVel, -Math.min(1, BALL_TRANSFER * dt));
      }
    } else {
      ball.vel.y -= GRAVITY * dt;
      const speed = ball.vel.length();
      let moved = false;
      if (speed > 1e-4) {
        scratch.copy(ball.vel).divideScalar(speed);
        const r = firstHit(ball.pos, scratch, BALL_RADIUS + speed * dt);
        if (r && Math.abs(r.normal.y) < STEEP) {
          ball.vel.reflect(r.normal).multiplyScalar(BALL_BOUNCE);
          ball.pos.copy(r.hit.point).addScaledVector(r.normal, BALL_RADIUS);
          moved = true;
        }
      }
      if (!moved) ball.pos.addScaledVector(ball.vel, dt);
      if (ball.pos.y < BALL_RADIUS) {
        ball.pos.y = BALL_RADIUS;
        if (ball.vel.y < 0) ball.vel.y = Math.abs(ball.vel.y) < 0.6 ? 0 : -ball.vel.y * BALL_BOUNCE;
        const k = Math.exp(-BALL_ROLL_FRICTION * dt);
        ball.vel.x *= k;
        ball.vel.z *= k;
      }
      ball.vel.clampLength(0, MAX_SPEED);
    }
    ballMesh.position.copy(ball.pos);
  }

  function update(dt) {
    if (!(dt > 0)) return;
    const fly = !!ownerState.fly;

    // 1. Hand state: world position, velocity, press and release, grabs and anchors.
    let launch = false;
    hands.forEach((c, i) => {
      const g = grips[i];
      c.getWorldPosition(g.now);
      if (g.ready) g.handVel.copy(g.now).sub(g.prev).divideScalar(dt);
      else g.handVel.set(0, 0, 0);
      g.ready = true;
      g.prev.copy(g.now);
      const pressed = c.userData.squeezed === true;
      if (pressed && !g.wasPressed) onPress(i);
      if (!pressed && g.wasPressed) {
        if (g.anchor) {
          g.anchor = null;
          launch = true;
        }
        onRelease(i);
      }
      g.wasPressed = pressed;
    });

    // 2. Anchor correction: move the rig so each anchored hand stays at its anchor point.
    corr.set(0, 0, 0);
    let n = 0;
    grips.forEach((g) => {
      if (g.anchor) {
        corr.add(scratch.copy(g.anchor).sub(g.now));
        n++;
      }
    });
    if (n) corr.divideScalar(n);
    const anchored = n > 0;
    if (anchored) {
      climbVel.copy(corr).divideScalar(dt);
      vel.set(0, 0, 0);
    } else if (launch) {
      // Release: carry the climb velocity forward as a launch.
      vel.copy(climbVel).clampLength(0, LAUNCH_MAX);
      climbVel.set(0, 0, 0);
    }

    // 3. Props: pole vault and ball push-off reactions.
    updatePole(dt);
    updateBall(dt);

    // 4. Contacts: a moving body probe and each pressed, non-anchored hand touching a steep surface.
    pulled.subVectors(rig.position, lastEnd);
    const contacts = [];
    hands.forEach((c, i) => {
      const g = grips[i];
      if (g.anchor || g.holding || c.userData.squeezed !== true) return;
      let best = null;
      for (const d of PROBE_DIRS) {
        const r = firstHit(g.now, d, HAND_CONTACT);
        if (r && Math.abs(r.normal.y) < STEEP && (!best || r.hit.distance < best.hit.distance)) best = r;
      }
      if (best) contacts.push(best.normal);
    });
    if (!anchored) {
      camera.getWorldPosition(head);
      head.y -= BODY_PROBE;
      horiz.copy(pulled).addScaledVector(vel, dt);
      horiz.y = 0;
      const hl = horiz.length();
      if (hl > 1e-5) {
        horiz.divideScalar(hl);
        const r = firstHit(head, horiz, BODY_RADIUS + hl);
        if (r && Math.abs(r.normal.y) < STEEP) contacts.push(r.normal);
      }
    }
    const touching = !anchored && contacts.length > 0;

    // 5. Integrate: gravity, then move = plain hand pull + velocity + anchor correction.
    if (!fly && !anchored) vel.y -= GRAVITY * dt;
    move.copy(pulled).addScaledVector(vel, dt).add(corr);
    if (touching) {
      // Wall surfing: remove the into-wall component and keep the tangent.
      slideAll(move, contacts);
      slideAll(vel, contacts);
    }
    const onFloor = !fly && lastEnd.y + move.y <= 0;
    if (onFloor) {
      move.y = -lastEnd.y;
      if (vel.y < 0) vel.y = 0;
    }

    // 6. Friction: low against walls (momentum kept), higher on the floor, none in the air or while anchored.
    if (!fly && !anchored) {
      const rate = touching ? WALL_FRICTION : onFloor ? GROUND_FRICTION : 0;
      const k = Math.exp(-rate * dt);
      vel.x *= k;
      vel.z *= k;
    }
    vel.clampLength(0, MAX_SPEED);

    end.copy(lastEnd).add(move);
    rig.position.copy(end);
    lastEnd.copy(end);
  }

  return {
    update,
    // True while a hand is anchored to a climbable surface or holding a prop. main.js skips its plain hand pull.
    isHandBusy: (i) => !!(grips[i].anchor || grips[i].holding),
  };
}
