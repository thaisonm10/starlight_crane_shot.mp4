import * as THREE from '../node_modules/three/build/three.module.js';

function buildLoftGeometry(rings, radialSegs = 20) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const u = i / (rings.length - 1);
    for (let j = 0; j <= radialSegs; j++) {
      const v = j / radialSegs;
      const theta = v * Math.PI * 2;
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      let dy = sinT * r.ry;
      if (sinT < 0 && r.keel) dy *= 1.0 + r.keel * (-sinT);
      const dz = cosT * r.rz;
      positions.push(r.x, r.y + dy, r.z + dz);
      uvs.push(u * 2.4, v);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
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
 * Build ONE CONTINUOUS SEAMLESS 3D AIRFOIL WING-ARM MESH spanning from
 * torso root -> shoulder -> elbow -> wrist -> wingtip!
 * Updated smoothly every frame from the articulated bone chain so there are ZERO joint seams!
 */
function createSeamlessWingArmMesh(plumageMat, spanSegs = 28, chordSegs = 18) {
  const vertCount = (spanSegs + 1) * (chordSegs + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices = [];

  for (let i = 0; i <= spanSegs; i++) {
    const s = i / spanSegs;
    for (let j = 0; j <= chordSegs; j++) {
      const t = j / chordSegs;
      const idx = (i * (chordSegs + 1) + j) * 2;
      uvs[idx] = s * 3.8;
      uvs[idx + 1] = t * 1.8;
    }
  }

  const stride = chordSegs + 1;
  for (let i = 0; i < spanSegs; i++) {
    for (let j = 0; j < chordSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geom.setIndex(indices);

  const mesh = new THREE.Mesh(geom, plumageMat);
  mesh.frustumCulled = false;

  // Reusable math temporaries
  const pRoot = new THREE.Vector3();
  const pShoulder = new THREE.Vector3();
  const pElbow = new THREE.Vector3();
  const pWrist = new THREE.Vector3();
  const pTip = new THREE.Vector3();
  const qS = new THREE.Quaternion();
  const qE = new THREE.Quaternion();
  const qW = new THREE.Quaternion();
  const qInterp = new THREE.Quaternion();
  const center = new THREE.Vector3();
  const xAxis = new THREE.Vector3();
  const yAxis = new THREE.Vector3();

  // Smooth Catmull-Rom interpolation helper along the 5 wing-bone control points
  const curve = new THREE.CatmullRomCurve3([pRoot, pShoulder, pElbow, pWrist, pTip], false, 'centripetal', 0.45);

  function updateSkin(mirrorGroup, shoulder, elbow, wrist, manusTipLocal) {
    mirrorGroup.updateMatrixWorld(true);
    const invMirror = mirrorGroup.matrixWorld.clone().invert();

    // Extract bone positions in mirrorGroup local space
    pRoot.set(0.42, 0.14, 0.08); // Tucked smoothly inside the torso breast!
    pShoulder.copy(shoulder.position);

    pElbow.set(0, 0, 0);
    elbow.localToWorld(pElbow).applyMatrix4(invMirror);

    pWrist.set(0, 0, 0);
    wrist.localToWorld(pWrist).applyMatrix4(invMirror);

    pTip.copy(manusTipLocal);
    wrist.localToWorld(pTip).applyMatrix4(invMirror);

    // Extract local bone rotations relative to mirrorGroup
    const mS = new THREE.Matrix4().multiplyMatrices(invMirror, shoulder.matrixWorld);
    const mE = new THREE.Matrix4().multiplyMatrices(invMirror, elbow.matrixWorld);
    const mW = new THREE.Matrix4().multiplyMatrices(invMirror, wrist.matrixWorld);
    qS.setFromRotationMatrix(mS);
    qE.setFromRotationMatrix(mE);
    qW.setFromRotationMatrix(mW);

    const posAttr = geom.attributes.position;

    for (let i = 0; i <= spanSegs; i++) {
      const s = i / spanSegs; // 0 = torso root, ~0.12 = shoulder, ~0.44 = elbow, ~0.78 = wrist, 1.0 = manus tip
      curve.getPoint(s, center);

      // Smooth quaternion blend along the bone chain
      if (s < 0.44) {
        const u = Math.max(0, (s - 0.08) / 0.36);
        qInterp.copy(qS).slerp(qE, u * u * (3 - 2 * u));
      } else if (s < 0.78) {
        const u = (s - 0.44) / 0.34;
        qInterp.copy(qE).slerp(qW, u * u * (3 - 2 * u));
      } else {
        qInterp.copy(qW);
      }

      xAxis.set(1, 0, 0).applyQuaternion(qInterp).normalize();
      yAxis.set(0, 1, 0).applyQuaternion(qInterp).normalize();

      // Natural crane airfoil chord & thickness tapering gracefully from root -> shoulder -> elbow -> wrist -> tip
      const chord = s < 0.78
        ? THREE.MathUtils.lerp(1.48, 0.96, s / 0.78)
        : THREE.MathUtils.lerp(0.96, 0.24, (s - 0.78) / 0.22);
      const thick = s < 0.78
        ? THREE.MathUtils.lerp(0.32, 0.135, Math.pow(s / 0.78, 0.85))
        : THREE.MathUtils.lerp(0.135, 0.035, (s - 0.78) / 0.22);
      const camber = thick * 0.48;

      for (let j = 0; j <= chordSegs; j++) {
        const t = j / chordSegs;
        const angle = t * Math.PI * 2;
        const cParam = 0.5 * (1.0 - Math.cos(angle));
        const xLocal = (cParam - 0.28) * chord;
        const yt = Math.sin(angle) * thick * (0.52 + 0.65 * Math.sqrt(Math.max(cParam, 0.001)) * (1.0 - 0.45 * cParam));
        const yc = camber * Math.sin(cParam * Math.PI);
        const yLocal = yc + yt;

        const vIdx = (i * stride + j) * 3;
        posAttr.array[vIdx] = center.x + xAxis.x * xLocal + yAxis.x * yLocal;
        posAttr.array[vIdx + 1] = center.y + xAxis.y * xLocal + yAxis.y * yLocal;
        posAttr.array[vIdx + 2] = center.z + xAxis.z * xLocal + yAxis.z * yLocal;
      }
    }

    posAttr.needsUpdate = true;
    geom.computeVertexNormals();
  }

  return { mesh, updateSkin };
}

function buildFeatherBladeGeometry(length, width, lengthSegs = 12, widthSegs = 4) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i <= lengthSegs; i++) {
    const u = i / lengthSegs;
    const z = u * length;
    const baseCamberY = Math.sin(u * Math.PI) * length * 0.042 - u * u * length * 0.022;
    const baseSweepX = -u * u * length * 0.065;

    for (let j = 0; j <= widthSegs; j++) {
      const v = j / widthSegs;
      const xOffset = (v - 0.56) * width;
      const distRachis = Math.abs(v - 0.56);
      const yCross = (0.018 * (1.0 - distRachis * 1.5) - distRachis * distRachis * 0.032) * width;

      positions.push(baseSweepX + xOffset, baseCamberY + yCross, z);
      uvs.push(u, v);
    }
  }

  const stride = widthSegs + 1;
  for (let i = 0; i < lengthSegs; i++) {
    for (let j = 0; j < widthSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geom = new THREE.BufferGeometry();
  const basePos = new Float32Array(positions);
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.setIndex(indices);
  geom.computeVertexNormals();
  geom.userData.basePositions = basePos;
  geom.userData.lengthSegs = lengthSegs;
  geom.userData.widthSegs = widthSegs;
  geom.userData.length = length;
  return geom;
}

function deformFeatherBlade(geom, bendUp, bendBack, twistRad) {
  const posAttr = geom.attributes.position;
  const base = geom.userData.basePositions;
  const lenSegs = geom.userData.lengthSegs;
  const widSegs = geom.userData.widthSegs;
  const L = geom.userData.length;
  const stride = widSegs + 1;

  for (let i = 0; i <= lenSegs; i++) {
    const u = i / lenSegs;
    const flex = u * u * (0.50 + 0.50 * u);
    const dy = bendUp * flex * L;
    const dx = -bendBack * flex * L;
    const dz = -0.28 * (bendUp * bendUp + bendBack * bendBack) * flex * flex * L;

    const twist = twistRad * u * u;
    const cosTw = Math.cos(twist);
    const sinTw = Math.sin(twist);

    for (let j = 0; j <= widSegs; j++) {
      const idx = (i * stride + j) * 3;
      const bx = base[idx];
      const by = base[idx + 1];
      const bz = base[idx + 2];

      const rx = bx * cosTw - by * sinTw;
      const ry = bx * sinTw + by * cosTw;

      posAttr.array[idx] = rx + dx;
      posAttr.array[idx + 1] = ry + dy;
      posAttr.array[idx + 2] = bz + dz;
    }
  }
  posAttr.needsUpdate = true;
  geom.computeVertexNormals();
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function smootherstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

export function createCraneRig(plumageMat, featherMat) {
  const root = new THREE.Group();
  root.name = 'StarlightCraneRoot';

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // 1. SCULPTED VOLUMETRIC TORSO
  const torsoRings = [
    { x: -1.65, y: 0.08, z: 0, ry: 0.08, rz: 0.14, keel: 0.0 },
    { x: -1.25, y: 0.04, z: 0, ry: 0.25, rz: 0.30, keel: 0.05 },
    { x: -0.70, y: 0.00, z: 0, ry: 0.45, rz: 0.48, keel: 0.12 },
    { x: -0.10, y: -0.04, z: 0, ry: 0.58, rz: 0.58, keel: 0.22 },
    { x: 0.55,  y: -0.02, z: 0, ry: 0.56, rz: 0.54, keel: 0.20 },
    { x: 1.05,  y: 0.06, z: 0, ry: 0.42, rz: 0.40, keel: 0.08 },
    { x: 1.45,  y: 0.16, z: 0, ry: 0.24, rz: 0.23, keel: 0.0 },
  ];
  bodyPivot.add(new THREE.Mesh(buildLoftGeometry(torsoRings, 24), plumageMat));

  // 2. DRAPED TERTIAL BUSTLE & TAIL PLUMES
  const tailGroup = new THREE.Group();
  tailGroup.position.set(-1.35, 0.08, 0);
  bodyPivot.add(tailGroup);
  for (let i = 0; i < 9; i++) {
    const frac = (i / 8) * 2 - 1;
    const len = 1.38 - Math.abs(frac) * 0.26;
    const fGeom = buildFeatherBladeGeometry(len, 0.32, 8, 3);
    const fMesh = new THREE.Mesh(fGeom, featherMat);
    fMesh.rotation.order = 'YXZ';
    fMesh.rotation.y = -Math.PI * 0.5 + frac * 0.24;
    fMesh.rotation.x = 0.16 + Math.abs(frac) * 0.08;
    fMesh.position.set(-0.08, 0.06 - Math.abs(frac) * 0.05, frac * 0.14);
    tailGroup.add(fMesh);
  }

  // 3. ARTICULATED NECK & LEVEL-STABILIZED HEAD
  const neckJoints = [];
  const neckSegLengths = [0.46, 0.48, 0.46, 0.42, 0.36];
  const neckRadii = [0.22, 0.17, 0.14, 0.125, 0.115, 0.105];
  let parentJoint = new THREE.Group();
  parentJoint.position.set(1.38, 0.16, 0);
  bodyPivot.add(parentJoint);

  for (let i = 0; i < neckSegLengths.length; i++) {
    const segLen = neckSegLengths[i];
    const r0 = neckRadii[i];
    const r1 = neckRadii[i + 1];
    const segRings = [
      { x: -0.05, y: 0, z: 0, ry: r0 * 1.05, rz: r0 * 0.95, keel: 0 },
      { x: segLen * 0.5, y: 0, z: 0, ry: (r0 + r1) * 0.52, rz: (r0 + r1) * 0.48, keel: 0 },
      { x: segLen + 0.05, y: 0, z: 0, ry: r1 * 1.05, rz: r1 * 0.95, keel: 0 },
    ];
    parentJoint.add(new THREE.Mesh(buildLoftGeometry(segRings, 14), plumageMat));
    neckJoints.push(parentJoint);

    const nextJoint = new THREE.Group();
    nextJoint.position.set(segLen, 0, 0);
    parentJoint.add(nextJoint);
    parentJoint = nextJoint;
  }

  const headGroup = parentJoint;
  const headRings = [
    { x: -0.06, y: 0.0, z: 0, ry: 0.11, rz: 0.10, keel: 0 },
    { x: 0.12,  y: 0.04, z: 0, ry: 0.145, rz: 0.125, keel: 0 },
    { x: 0.30,  y: 0.02, z: 0, ry: 0.11, rz: 0.095, keel: 0 },
    { x: 0.44,  y: -0.01, z: 0, ry: 0.055, rz: 0.05, keel: 0 },
  ];
  headGroup.add(new THREE.Mesh(buildLoftGeometry(headRings, 14), plumageMat));

  const beakRings = [
    { x: 0.38, y: -0.01, z: 0, ry: 0.052, rz: 0.042, keel: 0 },
    { x: 0.72, y: -0.025, z: 0, ry: 0.028, rz: 0.022, keel: 0 },
    { x: 1.05, y: -0.038, z: 0, ry: 0.006, rz: 0.005, keel: 0 },
  ];
  const beakMat = new THREE.MeshStandardMaterial({
    color: 0x3b4d68,
    roughness: 0.45,
    metalness: 0.12,
  });
  headGroup.add(new THREE.Mesh(buildLoftGeometry(beakRings, 10), beakMat));

  // 4. LONG TRAILING LEGS
  const legs = [];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(-1.12, -0.18, side * 0.15);
    bodyPivot.add(hip);

    const shinLen = 1.65;
    hip.add(new THREE.Mesh(buildLoftGeometry([
      { x: 0, y: 0, z: 0, ry: 0.08, rz: 0.075, keel: 0 },
      { x: -0.45, y: 0, z: 0, ry: 0.048, rz: 0.045, keel: 0 },
      { x: -shinLen, y: 0, z: 0, ry: 0.032, rz: 0.030, keel: 0 },
    ], 10), plumageMat));

    const ankle = new THREE.Group();
    ankle.position.set(-shinLen, 0, 0);
    hip.add(ankle);

    const tarsusLen = 1.55;
    ankle.add(new THREE.Mesh(buildLoftGeometry([
      { x: 0, y: 0, z: 0, ry: 0.036, rz: 0.034, keel: 0 },
      { x: -tarsusLen * 0.5, y: 0, z: 0, ry: 0.024, rz: 0.022, keel: 0 },
      { x: -tarsusLen, y: 0, z: 0, ry: 0.022, rz: 0.020, keel: 0 },
    ], 8), beakMat));

    const foot = new THREE.Group();
    foot.position.set(-tarsusLen, 0, 0);
    ankle.add(foot);
    for (let t = -1; t <= 1; t++) {
      foot.add(new THREE.Mesh(buildLoftGeometry([
        { x: 0, y: 0, z: 0, ry: 0.015, rz: 0.014, keel: 0 },
        { x: -0.42 + Math.abs(t) * 0.08, y: -0.02, z: t * 0.055, ry: 0.005, rz: 0.005, keel: 0 },
      ], 6), beakMat));
    }
    legs.push({ hip, ankle, foot, side });
  }

  // 5. SEAMLESS VOLUMETRIC 3D ARTICULATED WINGS (Zero seams + lush overlapping feathers!)
  function buildWing(sideSign) {
    const mirror = new THREE.Group();
    mirror.scale.z = sideSign;
    bodyPivot.add(mirror);

    // Seamless continuous wing-arm skin spanning root -> shoulder -> elbow -> wrist -> tip!
    const wingSkin = createSeamlessWingArmMesh(plumageMat, 28, 18);
    mirror.add(wingSkin.mesh);

    // Articulated Bone Hierarchy
    const shoulder = new THREE.Group();
    shoulder.position.set(0.42, 0.14, 0.44);
    mirror.add(shoulder);

    const humerusLen = 1.92;
    // Lush overlapping inner tertials bridging shoulder to torso
    for (let i = 0; i < 8; i++) {
      const s = i / 7;
      const fLen = 1.48 + s * 0.34;
      const fGeom = buildFeatherBladeGeometry(fLen, 0.48, 8, 3);
      const fMesh = new THREE.Mesh(fGeom, featherMat);
      fMesh.rotation.order = 'YXZ';
      fMesh.rotation.y = -Math.PI * 0.52 - s * 0.05;
      fMesh.position.set(-0.22, -0.02 - i * 0.002, s * humerusLen * 0.94);
      shoulder.add(fMesh);
    }

    const elbow = new THREE.Group();
    elbow.position.set(-0.16, 0.02, humerusLen);
    shoulder.add(elbow);

    const forearmLen = 2.22;
    // 16 wide, lush overlapping 3D Secondary Flight Feathers (zero comb-like gaps!)
    const secondaries = [];
    for (let i = 0; i < 16; i++) {
      const s = i / 15;
      const fLen = 1.76 - s * 0.24;
      const fWidth = 0.46 - s * 0.06;
      const fGeom = buildFeatherBladeGeometry(fLen, fWidth, 10, 3);
      const fMesh = new THREE.Mesh(fGeom, featherMat);
      fMesh.rotation.order = 'YXZ';
      fMesh.rotation.y = -Math.PI * 0.49 + s * 0.11;
      fMesh.rotation.x = 0.035;
      fMesh.position.set(-0.20 + s * 0.05, -0.025 - i * 0.002, 0.04 + s * (forearmLen - 0.06));
      elbow.add(fMesh);
      secondaries.push({ mesh: fMesh, geom: fGeom, s });
    }

    const wrist = new THREE.Group();
    wrist.position.set(0.05, 0.01, forearmLen);
    elbow.add(wrist);

    const manusLen = 1.44;
    const manusTipLocal = new THREE.Vector3(-0.08, 0.0, manusLen);

    // Alula (thumb covert at wrist leading edge)
    const alulaMesh = new THREE.Mesh(buildFeatherBladeGeometry(0.72, 0.22, 6, 3), featherMat);
    alulaMesh.position.set(0.22, 0.05, 0.12);
    alulaMesh.rotation.set(0.06, 0.16, 0.04);
    wrist.add(alulaMesh);

    // 10 Individually Articulated 3D Primary Flight Feathers (P1 inner -> P10 outermost)
    // Inner primaries (P1-P5) overlap seamlessly; outer primaries (P6-P10) taper & slot gracefully!
    const primaries = [];
    for (let i = 0; i < 10; i++) {
      const pFrac = i / 9;
      const lenCurve = pFrac < 0.78
        ? THREE.MathUtils.lerp(1.62, 2.75, Math.pow(pFrac / 0.78, 0.82))
        : THREE.MathUtils.lerp(2.75, 2.42, (pFrac - 0.78) / 0.22);
      const fWidth = THREE.MathUtils.lerp(0.40, 0.24, Math.pow(pFrac, 1.15));
      const fGeom = buildFeatherBladeGeometry(lenCurve, fWidth, 12, 4);
      const fMesh = new THREE.Mesh(fGeom, featherMat);

      const pivot = new THREE.Group();
      pivot.position.set(
        THREE.MathUtils.lerp(-0.16, 0.06, pFrac),
        -0.015 - i * 0.003,
        THREE.MathUtils.lerp(0.04, manusLen * 0.94, pFrac)
      );
      pivot.add(fMesh);
      wrist.add(pivot);

      const baseYaw = THREE.MathUtils.lerp(-Math.PI * 0.42, 0.05, Math.pow(pFrac, 0.90));
      primaries.push({ pivot, mesh: fMesh, geom: fGeom, pFrac, baseYaw, index: i });
    }

    return { mirror, wingSkin, shoulder, elbow, wrist, manusTipLocal, secondaries, primaries, sideSign };
  }

  const nearWing = buildWing(1);
  const farWing = buildWing(-1);

  function update(t) {
    // 1. Flight Path: glides left-to-right across half the pale moon
    const thrustSurge = smootherstep(1.85, 3.35, t) * 0.68;
    const posX = -8.4 + t * 2.52 + thrustSurge;

    // Breast rises after the downstroke push, brief subtle overshoot, quiet recovery
    const preDip = -0.14 * Math.sin(smoothstep(1.10, 2.05, t) * Math.PI);
    const liftImpulse = smootherstep(2.08, 3.62, t) * 1.22;
    const overshoot = 0.13 * Math.sin(smoothstep(3.25, 4.90, t) * Math.PI);
    const gentleGlideDrop = -0.18 * smootherstep(4.65, 6.0, t);
    const posY = 2.08 + preDip + liftImpulse + overshoot + gentleGlideDrop;

    const posZ = -2.2 + Math.sin(t * 0.35) * 0.42 - t * 0.14;
    root.position.set(posX, posY, posZ);

    // Slight 3/4 yaw so far wing is clearly occluded by body & foreshortened
    const yaw = -0.20 + 0.04 * Math.sin(t * 0.42);
    const roll = 0.05 + 0.045 * Math.sin(smoothstep(1.6, 4.8, t) * Math.PI);
    const bodyPitch = 0.025 + 0.075 * Math.sin(smoothstep(1.85, 3.85, t) * Math.PI)
                      - 0.025 * smoothstep(4.2, 6.0, t);
    root.rotation.set(roll, yaw, bodyPitch);

    // 2. VESTIBULAR HEAD STABILIZATION (head stays serenely level!)
    const dyApprox = (
      smootherstep(2.08, 3.62, t + 0.04) - smootherstep(2.08, 3.62, t - 0.04)
    ) / 0.08 * 1.22;
    const neckCompPitch = -bodyPitch * 0.92 - dyApprox * 0.095;
    const neckS = [0.18, 0.08, -0.10, -0.12, -0.04];
    const compWeights = [0.34, 0.28, 0.18, 0.12, 0.08];
    for (let i = 0; i < neckJoints.length; i++) {
      neckJoints[i].rotation.z = neckS[i] + neckCompPitch * compWeights[i];
      neckJoints[i].rotation.y = 0.015 * Math.sin(t * 0.7 - i * 0.4);
    }
    const sumNeckZ = neckJoints.reduce((acc, j) => acc + j.rotation.z, 0);
    headGroup.rotation.z = -(bodyPitch + sumNeckZ) * 0.96;

    // 3. TRAILING LEGS (weight-offset drag behind breast rise)
    const legLag1 = smootherstep(2.30, 3.95, t) - smootherstep(2.08, 3.62, t);
    const legLag2 = smootherstep(2.55, 4.25, t) - smootherstep(2.30, 3.95, t);
    for (const leg of legs) {
      const asym = leg.side * 0.028;
      leg.hip.rotation.z = -0.06 - bodyPitch * 0.55 + legLag1 * 0.28 + asym;
      leg.ankle.rotation.z = -0.04 + legLag2 * 0.34 - asym * 0.5;
      leg.foot.rotation.z = -0.08 + legLag2 * 0.22;
      leg.hip.rotation.y = leg.side * 0.03;
    }
    tailGroup.rotation.z = -0.04 - bodyPitch * 0.35 + legLag1 * 0.18;

    // 4. WINGBEAT KINEMATICS
    const gather = smootherstep(1.15, 1.72, t) * (1.0 - smootherstep(1.72, 2.25, t));
    const downstroke = smootherstep(1.62, 3.08, t) * (1.0 - smootherstep(3.08, 4.70, t));
    // Natural organic recovery fold (elbow folds back/inward, wrist drops/tucks smoothly!)
    const recoveryFold = smootherstep(3.05, 3.85, t) * (1.0 - smootherstep(4.08, 5.15, t));
    const finalGlide = smootherstep(4.75, 5.85, t);

    const shoulderGlide = -0.14;
    const shoulderUpGather = -0.54;
    const shoulderDownPeak = 0.58;

    let shoulderX = shoulderGlide
      + gather * (shoulderUpGather - shoulderGlide)
      + downstroke * (shoulderDownPeak - shoulderGlide);
    shoulderX += recoveryFold * (-0.54); // Graceful high arched recovery lift!
    shoulderX += finalGlide * 0.03 * Math.sin((t - 4.75) * 2.2);

    const shoulderY = 0.06 * gather + 0.16 * downstroke - 0.28 * recoveryFold;
    const shoulderZ = -0.08 * downstroke + 0.12 * recoveryFold;

    // Elbow: folds smoothly back & gently arched on recovery (classic crane M-arch upstroke, reduces exposed area!)
    const elbowFlapX = -0.06 * gather + 0.20 * smoothstep(1.85, 3.02, t) * (1.0 - smoothstep(3.08, 4.25, t))
                       + 0.18 * recoveryFold;
    const elbowSweepY = -0.05 - 0.52 * recoveryFold;
    const elbowTwistZ = -0.06 * downstroke + 0.18 * recoveryFold;

    // Wrist: lags elbow by ~4 frames (consequence traveling down connected joints!)
    const wristDownLag = smootherstep(1.82, 3.24, t) * (1.0 - smootherstep(3.24, 4.80, t));
    const wristRecovLag = smootherstep(3.14, 3.98, t) * (1.0 - smootherstep(4.15, 5.25, t));
    const wristFlapX = -0.12 * gather + 0.24 * wristDownLag + 0.20 * wristRecovLag;
    const wristSweepY = -0.05 - 0.36 * wristRecovLag;
    const wristTwistZ = -0.10 * wristDownLag + 0.24 * wristRecovLag;

    // AEROELASTIC FLEX OF OUTER PRIMARIES!
    const aeroLoad = smootherstep(1.78, 2.24, t) * (1.0 - smootherstep(2.68, 3.16, t));
    const releaseSnap = -0.18 * Math.sin(smoothstep(2.90, 3.45, t) * Math.PI);
    const tipSeparation = smootherstep(3.10, 3.85, t) * (1.0 - smootherstep(4.25, 5.15, t));

    for (const wing of [nearWing, farWing]) {
      wing.shoulder.rotation.set(shoulderX, shoulderY, shoulderZ);
      wing.elbow.rotation.set(elbowFlapX, elbowSweepY, elbowTwistZ);
      wing.wrist.rotation.set(wristFlapX, wristSweepY, wristTwistZ);

      // Update seamless skinned wing-arm mesh from the live bone transforms!
      wing.wingSkin.updateSkin(wing.mirror, wing.shoulder, wing.elbow, wing.wrist, wing.manusTipLocal);

      for (const sec of wing.secondaries) {
        const sBendUp = (aeroLoad * 0.14 + releaseSnap * 0.06) * (0.4 + 0.6 * sec.s);
        const sBendBack = (aeroLoad * 0.11) * (0.5 + 0.5 * sec.s);
        deformFeatherBlade(sec.geom, sBendUp, sBendBack, aeroLoad * 0.08 - tipSeparation * 0.10);
      }

      for (const pri of wing.primaries) {
        const outerWeight = Math.pow(pri.pFrac, 1.25);

        const slotSpreadYaw = tipSeparation * (pri.pFrac - 0.30) * 0.28;
        const slotVenetianTwist = tipSeparation * (0.18 + 0.44 * outerWeight);
        const slotDroopX = tipSeparation * (0.06 + 0.16 * outerWeight);

        pri.pivot.rotation.order = 'YXZ';
        pri.pivot.rotation.y = pri.baseYaw - slotSpreadYaw - aeroLoad * 0.12 * outerWeight;
        pri.pivot.rotation.x = slotDroopX - aeroLoad * 0.10 * outerWeight;
        pri.pivot.rotation.z = slotVenetianTwist;

        // Strong readable aeroelastic bend back & up during downstroke load, then elastic release!
        const bendUp = (aeroLoad * 0.48 + releaseSnap * 0.24) * (0.20 + 0.95 * outerWeight) - tipSeparation * 0.06 * outerWeight;
        const bendBack = (aeroLoad * 0.42 + releaseSnap * 0.14) * (0.16 + 0.98 * outerWeight);
        const bladeTwist = -aeroLoad * 0.30 * outerWeight + tipSeparation * 0.34 * outerWeight;

        deformFeatherBlade(pri.geom, bendUp, bendBack, bladeTwist);
      }
    }

    root.updateMatrixWorld(true);
    const shoulderWorld = new THREE.Vector3();
    nearWing.shoulder.getWorldPosition(shoulderWorld);
    const wingTipWorld = new THREE.Vector3(0, 0, 2.2);
    nearWing.primaries[8].pivot.localToWorld(wingTipWorld);

    return {
      cranePos: root.position.clone(),
      shoulderWorld,
      wingTipWorld,
      downstrokePower: aeroLoad,
    };
  }

  return { root, update };
}
