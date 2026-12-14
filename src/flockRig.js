import * as THREE from '../node_modules/three/build/three.module.js';

function smootherstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Create the Distant Flock ahead on the right.
 * Choreographed to bank smoothly back into a V formation,
 * leaving ONE CLEAR OPEN SPACE in the nearer/left arm of the V for the small bird!
 */
export function createFlockRig(moonDir) {
  const root = new THREE.Group();
  root.name = 'DistantFlockRoot';

  const flockMat = new THREE.ShaderMaterial({
    uniforms: {
      uMoonDir: { value: moonDir.clone().normalize() },
      uHazeColor: { value: new THREE.Color(0x182538) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uMoonDir;
      uniform vec3 uHazeColor;
      varying vec3 vWorldNormal;
      varying vec3 vWorldPos;
      void main() {
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        float diff = smoothstep(-0.1, 0.85, dot(N, uMoonDir));
        // Soft desaturated distant blue-grey silhouette with subtle moonlit rim
        vec3 col = mix(vec3(0.08, 0.12, 0.20), vec3(0.42, 0.52, 0.66), diff * 0.72);
        // Atmospheric perspective pushes distant flock softly into sea haze
        float camDist = length(cameraPosition - vWorldPos);
        float haze = 1.0 - exp(-pow(camDist * 0.0085, 1.4));
        col = mix(col, uHazeColor, clamp(haze * 0.62, 0.0, 0.68));
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });

  // V-formation slot definitions relative to flock lead bird (index 0).
  // Notice slot -3 on the lower/nearer arm is INTENTIONALLY OMITTED (the one open space!).
  const vSlots = [
    // Lead bird (apex of V, heading +X / slightly -Z)
    { id: 0, vx: 0.0,  vy: 0.0,  vz: 0.0,  phase: 0.2, freq: 6.4 },
    // Upper/far arm of V (4 birds, complete)
    { id: 1, vx: -1.3, vy: 0.42, vz: -1.1, phase: 1.4, freq: 6.1 },
    { id: 2, vx: -2.6, vy: 0.82, vz: -2.2, phase: 2.9, freq: 6.7 },
    { id: 3, vx: -3.9, vy: 1.18, vz: -3.3, phase: 4.1, freq: 5.9 },
    { id: 4, vx: -5.2, vy: 1.50, vz: -4.4, phase: 0.8, freq: 6.5 },
    // Lower/near arm of V (birds at 1, 2, [SLOT 3 OPEN!], 4, 5)
    { id: 5, vx: -1.35, vy: -0.32, vz: 1.15, phase: 3.5, freq: 6.2 },
    { id: 6, vx: -2.70, vy: -0.64, vz: 2.30, phase: 5.2, freq: 6.6 },
    // --> OPEN SPACE AT (-4.05, -0.96, 3.45) <-- unmistakably visible!
    { id: 7, vx: -5.45, vy: -1.26, vz: 4.55, phase: 1.9, freq: 6.0 },
    { id: 8, vx: -6.80, vy: -1.55, vz: 5.70, phase: 4.7, freq: 6.4 },
  ];

  const birds = [];
  const bodyGeom = new THREE.SphereGeometry(0.11, 8, 6);
  bodyGeom.scale(2.6, 0.55, 0.58);

  // Sleek arched distant bird wing (graceful gull/crane camber, no chunky diamonds!)
  const wingGeom = new THREE.BufferGeometry();
  const wVerts = new Float32Array([
    0.16,  0.00, 0.00,
   -0.16,  0.00, 0.00,
    0.12,  0.11, 0.52,
   -0.11,  0.06, 0.50,
   -0.02,  0.06, 1.02,
   -0.18,  0.01, 0.96,
   -0.24, -0.05, 1.48,
  ]);
  wingGeom.setAttribute('position', new THREE.BufferAttribute(wVerts, 3));
  wingGeom.setIndex([
    0, 1, 2,  1, 3, 2,
    2, 3, 4,  3, 5, 4,
    4, 5, 6,
  ]);
  wingGeom.computeVertexNormals();

  for (const slot of vSlots) {
    const g = new THREE.Group();
    g.add(new THREE.Mesh(bodyGeom, flockMat));

    const rw = new THREE.Mesh(wingGeom, flockMat);
    const lw = new THREE.Mesh(wingGeom, flockMat);
    lw.scale.z = -1;
    g.add(rw);
    g.add(lw);

    root.add(g);
    birds.push({ group: g, rw, lw, slot });
  }

  function update(t) {
    // Flock is ahead on the right in the distance (+X, -Z)
    // Early (0..2.2s): curving/banking gently back from a wider sweeping arc
    // Mid-to-late (2.2..6.0s): settles cleanly into the V formation with the one open space!
    const bankBlend = smootherstep(0.6, 4.4, t);
    const bankRoll = 0.48 * Math.sin(smootherstep(0.2, 4.5, t) * Math.PI);

    // Flock centroid glides slowly rightward-forward ahead of the crane
    const leadX = 16.5 + t * 1.15;
    const leadY = 4.35 + Math.sin(t * 0.45) * 0.35 + bankBlend * 0.35;
    const leadZ = -26.0 - t * 0.65;

    for (const b of birds) {
      const s = b.slot;
      // Early loose curved arc offsets that tighten smoothly into the V formation
      const arcX = s.vx * 0.75 + Math.sin(s.id * 1.1) * 1.15;
      const arcY = s.vy * 1.35 + Math.cos(s.id * 0.85) * 0.75;
      const arcZ = s.vz * 1.25 + (s.id % 2 === 0 ? 1.2 : -0.8);

      const x = leadX + THREE.MathUtils.lerp(arcX, s.vx, bankBlend);
      const y = leadY + THREE.MathUtils.lerp(arcY, s.vy, bankBlend) + Math.sin(t * 1.2 + s.phase) * 0.14;
      const z = leadZ + THREE.MathUtils.lerp(arcZ, s.vz, bankBlend);

      b.group.position.set(x, y, z);
      b.group.rotation.set(
        bankRoll * (0.75 + 0.25 * Math.sin(s.phase)),
        -0.32 + 0.16 * bankBlend,
        0.06 * Math.sin(t * 0.9 + s.phase)
      );

      // Asynchronous wingbeats with occasional gliding pauses (never synchronized sine loops!)
      const glidePause = 0.5 + 0.5 * Math.sin(t * 0.85 + s.phase * 1.7);
      const amp = 0.22 + 0.52 * glidePause;
      const flap = Math.sin(t * s.freq + s.phase) * amp;
      b.rw.rotation.x = flap;
      b.lw.rotation.x = flap;
    }
  }

  return { root, update };
}
