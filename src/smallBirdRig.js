import * as THREE from '../node_modules/three/build/three.module.js';

function smoothstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

function smootherstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function buildSmallFeather(length, width) {
  const segsL = 6;
  const segsW = 2;
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let i = 0; i <= segsL; i++) {
    const u = i / segsL;
    const x = -u * length; // points backward (-X) for tail, or along Z for wing
    const archY = Math.sin(u * Math.PI) * length * 0.05;
    for (let j = 0; j <= segsW; j++) {
      const v = j / segsW;
      const z = (v - 0.5) * width;
      positions.push(x, archY, z);
      uvs.push(u, v);
    }
  }
  const stride = segsW + 1;
  for (let i = 0; i < segsL; i++) {
    for (let j = 0; j < segsW; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  return geom;
}

/**
 * Create the articulated Small Bird with EXACTLY ONE GOLD TAIL FEATHER.
 * Scale: ~1/11th the crane so the starlight crane reads as truly enormous,
 * yet large enough in the wide frame that its silhouette, wingbeats, and
 * single luminous gold tail feather read unmistakably at normal and 100% view.
 */
export function createSmallBirdRig(bodyMat, goldTailMat) {
  const root = new THREE.Group();
  root.name = 'SmallBirdRoot';

  const body = new THREE.Group();
  body.scale.setScalar(1.22); // Crisp silhouette readability while crane still reads as enormous!
  root.add(body);

  // Sculpted plump songbird/swallow torso
  const torsoGeom = new THREE.SphereGeometry(0.22, 18, 14);
  torsoGeom.scale(1.65, 0.88, 0.82);
  const torsoMesh = new THREE.Mesh(torsoGeom, bodyMat);
  body.add(torsoMesh);

  // Head + tiny pointed beak
  const headGroup = new THREE.Group();
  headGroup.position.set(0.32, 0.08, 0);
  body.add(headGroup);

  const headGeom = new THREE.SphereGeometry(0.135, 14, 12);
  headGeom.scale(1.12, 1.0, 0.92);
  headGroup.add(new THREE.Mesh(headGeom, bodyMat));

  const beakGeom = new THREE.ConeGeometry(0.038, 0.16, 8);
  beakGeom.rotateZ(-Math.PI * 0.5);
  const beakMesh = new THREE.Mesh(beakGeom, bodyMat);
  beakMesh.position.set(0.18, -0.01, 0);
  headGroup.add(beakMesh);

  // Tail Fan: 7 distinct feathers — 6 dark nocturnal slate-indigo, EXACTLY ONE luminous gold!
  const tailPivot = new THREE.Group();
  tailPivot.position.set(-0.30, 0.02, 0);
  body.add(tailPivot);

  let goldTailMesh = null;
  const tailCount = 7;
  const goldIndex = 5; // Outer-near side tail feather so it gleams clearly toward the camera!
  for (let i = 0; i < tailCount; i++) {
    const frac = (i / (tailCount - 1)) * 2 - 1; // -1..1
    const isGold = i === goldIndex;
    // The single gold tail feather is slightly longer & graceful so it reads as a distinct story beat
    const len = isGold ? 0.88 : (0.56 + Math.abs(frac) * 0.08);
    const wid = isGold ? 0.145 : 0.105;
    const geom = buildSmallFeather(len, wid);
    const mesh = new THREE.Mesh(geom, isGold ? goldTailMat : bodyMat);
    mesh.rotation.y = frac * 0.34;
    mesh.rotation.z = -0.04 + (isGold ? -0.03 : 0);
    mesh.position.set(0, isGold ? 0.012 : -Math.abs(frac) * 0.01, frac * 0.04);
    tailPivot.add(mesh);
    if (isGold) goldTailMesh = mesh;
  }

  // Articulated Wings (inner arm + outer hand for crisp agile small-bird motion)
  function buildSmallWing(sideSign) {
    const mirror = new THREE.Group();
    mirror.scale.z = sideSign;
    body.add(mirror);

    const shoulder = new THREE.Group();
    shoulder.position.set(0.08, 0.05, 0.14);
    mirror.add(shoulder);

    // Inner wing volume
    const innerGeom = new THREE.BoxGeometry(0.32, 0.045, 0.48, 4, 2, 4);
    // Taper trailing edge gently
    const pos = innerGeom.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i) + 0.24; // 0..0.48
      const x = pos.getX(i);
      const y = pos.getY(i);
      const taper = 1.0 - (z / 0.48) * 0.22;
      pos.setXYZ(i, x * taper - 0.04, y * (x > 0 ? 1.1 : 0.45), z);
    }
    innerGeom.computeVertexNormals();
    shoulder.add(new THREE.Mesh(innerGeom, bodyMat));

    // Outer wing hand
    const wrist = new THREE.Group();
    wrist.position.set(0.0, 0.0, 0.46);
    shoulder.add(wrist);

    const outerGeom = new THREE.BoxGeometry(0.24, 0.028, 0.54, 4, 2, 6);
    const opos = outerGeom.attributes.position;
    for (let i = 0; i < opos.count; i++) {
      const z = opos.getZ(i) + 0.27; // 0..0.54
      const s = z / 0.54;
      const x = opos.getX(i) * (1.0 - s * 0.72) - s * s * 0.14;
      const y = opos.getY(i) * (1.0 - s * 0.65);
      opos.setXYZ(i, x, y, z);
    }
    outerGeom.computeVertexNormals();
    wrist.add(new THREE.Mesh(outerGeom, bodyMat));

    return { shoulder, wrist };
  }

  const nearWing = buildSmallWing(1);
  const farWing = buildSmallWing(-1);

  /**
   * Update small bird position & articulated response to the crane's lift!
   * - Starts BELOW the crane (0.0s - 1.85s), fluttering briskly in the lower air.
   * - Feels the crane's slow wingbeat updraft with a natural weight-offset lag (~0.35s after downstroke start):
   *   tilts nose-up, spreads its wings into a buoyant rising curve, and lifts smoothly
   *   all the way up LEVEL WITH THE CRANE'S SHOULDER!
   * - Brief buoyant overshoot around t = 4.35s, then quiet recovery gliding alongside the crane's shoulder,
   *   its single gold tail feather gleaming warmly!
   */
  function update(t, craneState) {
    const sh = craneState.shoulderWorld;

    // Curved lift trajectory relative to the crane's shoulder:
    // Starts ~2.95 units BELOW the crane's shoulder and slightly trailing/ahead so it reads clearly in silhouette!
    const liftCurve = smootherstep(1.95, 4.15, t);
    const overshoot = 0.24 * Math.sin(smoothstep(3.85, 5.25, t) * Math.PI);

    // Horizontal offset relative to crane shoulder: positioned cleanly just ahead of shoulder
    // so it rises level with the crane's shoulder without colliding into the crane's neck/head!
    const relX = THREE.MathUtils.lerp(0.65, 0.88, smootherstep(1.85, 4.65, t))
                 + 0.14 * Math.sin(t * 1.15);
    // Vertical offset relative to crane shoulder: starts ~3.10 below, rises smoothly to level with shoulder!
    const relY = THREE.MathUtils.lerp(-3.10, -0.06, liftCurve) + overshoot
                 + 0.08 * Math.sin(t * 2.6) * (1.0 - liftCurve * 0.7);
    // Z offset: slightly closer to camera (+2.75) so it reads cleanly in depth beside the crane's shoulder!
    const relZ = THREE.MathUtils.lerp(2.55, 2.85, liftCurve) + 0.10 * Math.sin(t * 0.9);

    root.position.set(sh.x + relX, sh.y + relY, sh.z + relZ);

    // Pitch follows vertical climb velocity (nose tilts up gracefully during lift, levels out at shoulder!)
    const climbVel = (
      smootherstep(1.95, 4.15, t + 0.04) - smootherstep(1.95, 4.15, t - 0.04)
    ) / 0.08;
    const pitch = climbVel * 0.34 - 0.04 * Math.sin(smoothstep(4.2, 5.8, t) * Math.PI);
    const bank = 0.14 * Math.sin(smoothstep(1.9, 4.3, t) * Math.PI) + 0.05 * Math.sin(t * 1.8);
    const yaw = -0.14 + 0.08 * smootherstep(3.6, 5.6, t); // subtly angles toward distant V flock at end
    root.rotation.set(bank, yaw, pitch);

    // Head looks slightly forward-up toward the crane shoulder & distant V flock
    headGroup.rotation.z = -pitch * 0.45 + 0.06 * smootherstep(3.5, 5.5, t);
    headGroup.rotation.y = 0.06 * smootherstep(3.8, 5.6, t);

    // Tail fans & flexes slightly with updraft!
    tailPivot.rotation.z = -0.06 - climbVel * 0.14 + 0.05 * Math.sin(t * 3.8);

    // Wing animation:
    // - Before lift (t < 2.2s): quick agile wingbeats (non-uniform frequency, organic cadence)
    // - During crane updraft lift (t = 2.2s..4.3s): wings spread wide to ride the rising air with only 1-2 buoyant adjustments!
    // - Settling at shoulder (t = 4.3s..6.0s): quiet gliding trim with a gentle balancing beat
    const flapEnergy = 1.0 - 0.78 * smoothstep(2.15, 2.85, t) * (1.0 - smoothstep(4.25, 5.20, t));
    // Non-linear phase progression so it never looks like a robotic sine loop
    const flapPhase = t * 13.5 + 0.65 * Math.sin(t * 2.3);
    const flapAngle = Math.sin(flapPhase) * 0.82 * flapEnergy - 0.16 * (1.0 - flapEnergy);
    const wristBend = Math.sin(flapPhase - 0.75) * 0.55 * flapEnergy - 0.06;

    for (const w of [nearWing, farWing]) {
      w.shoulder.rotation.x = flapAngle;
      w.shoulder.rotation.y = -0.10 + 0.14 * (1.0 - flapEnergy);
      w.wrist.rotation.x = wristBend;
      w.wrist.rotation.y = -0.15 * Math.max(0, -Math.sin(flapPhase)) * flapEnergy;
    }

    root.updateMatrixWorld(true);
    const goldWorldPos = new THREE.Vector3(-0.45, 0, 0);
    goldTailMesh.localToWorld(goldWorldPos);

    return {
      pos: root.position.clone(),
      goldWorldPos,
    };
  }

  return { root, update };
}
