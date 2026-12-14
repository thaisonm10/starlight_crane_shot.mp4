import * as THREE from '../node_modules/three/build/three.module.js';

/**
 * Seeded PRNG (Mulberry32) so every particle has deterministic persistent position,
 * depth, velocity, and lifetime — NEVER randomized per frame!
 */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Smooth 3D flow-current function with 3 distinct merging/splitting streams
 * leaving empty dark channels between them!
 */
function evaluateCurrent(x, y, z, t) {
  // Stream 1: gentle upper ribbon sweeping right-and-slightly-up
  const stream1Y = 3.8 + 1.15 * Math.sin(x * 0.14 + 0.5) + 0.45 * Math.cos(z * 0.18);
  // Stream 2: mid-level current merging with Stream 1 near x = 2, splitting near x = 8
  const stream2Y = 0.6 + 1.35 * Math.sin(x * 0.11 - 0.8) + 0.6 * Math.sin(t * 0.25 + x * 0.08);
  // Stream 3: low sea-mist current drifting over the water
  const stream3Y = -3.1 + 0.65 * Math.cos(x * 0.16 + 1.4);

  const d1 = Math.abs(y - stream1Y);
  const d2 = Math.abs(y - stream2Y);
  const d3 = Math.abs(y - stream3Y);
  const minD = Math.min(d1, d2, d3);

  // Velocity follows the ribbon curvature
  const vx = 0.42 + 0.18 * Math.cos(y * 0.35 + z * 0.12);
  const vy = 0.16 * Math.cos(x * 0.13 + z * 0.15) + 0.06 * Math.sin(t * 0.4 + x * 0.2);
  const vz = 0.09 * Math.sin(x * 0.10 - y * 0.22);

  return { vx, vy, vz, minD };
}

export function createLuminousDustSystem() {
  const rand = mulberry32(48271);
  const group = new THREE.Group();
  group.name = 'LuminousDustSystem';

  // --- 1. SHARP DISTANT STARS (pinned to far sky dome, rock-solid stable!) ---
  const starCount = 135;
  const starPos = new Float32Array(starCount * 3);
  const starSize = new Float32Array(starCount);
  const starBright = new Float32Array(starCount);
  const starPhase = new Float32Array(starCount);

  for (let i = 0; i < starCount; i++) {
    // Spread across upper sky hemisphere behind the matte sky plane
    const x = (rand() - 0.5) * 280;
    const y = 8 + rand() * 72;
    const z = -158 - rand() * 8;
    // Avoid placing stars right on top of the moon disc (~x=-22, y=20)
    const dxMoon = x - (-22);
    const dyMoon = y - 20;
    if (dxMoon * dxMoon + dyMoon * dyMoon < 280) {
      starPos[i * 3] = x + 48;
    } else {
      starPos[i * 3] = x;
    }
    starPos[i * 3 + 1] = y;
    starPos[i * 3 + 2] = z;

    // Vary brightness FAR more than size!
    starSize[i] = 1.6 + rand() * 1.4;
    const bPow = Math.pow(rand(), 2.8);
    starBright[i] = 0.18 + bPow * 1.15;
    starPhase[i] = rand() * Math.PI * 2;
  }

  const starGeom = new THREE.BufferGeometry();
  starGeom.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeom.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));
  starGeom.setAttribute('aBright', new THREE.BufferAttribute(starBright, 1));
  starGeom.setAttribute('aPhase', new THREE.BufferAttribute(starPhase, 1));

  const starMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPixelRatio: { value: 1.0 } },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aBright;
      attribute float aPhase;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vBright;
      void main() {
        // Subtle gentle atmospheric twinkle in brightness only
        vBright = aBright * (0.86 + 0.14 * sin(uTime * 1.4 + aPhase));
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uPixelRatio;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vBright;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        if (r > 1.0) discard;
        // Tiny sharp bright core beneath soft falloff
        float core = exp(-r * r * 12.0);
        float halo = exp(-r * r * 3.2) * 0.35;
        vec3 col = mix(vec3(0.75, 0.85, 0.98), vec3(1.0, 0.96, 0.88), core) * vBright * (core + halo);
        gl_FragColor = vec4(col, clamp(core + halo, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const starPoints = new THREE.Points(starGeom, starMat);
  group.add(starPoints);

  // --- 2. PERSISTENT LUMINOUS DUST GRAINS (3 classes: cloudy wisps, fine silver shoals, rare near bokeh specks) ---
  // We pre-simulate a clean deterministic trajectory or integrate smoothly from t=0 on demand!
  // Better yet: because subframes render monotonically forward (and we may jump to any frame t for testing!),
  // we compute each particle's deterministic state as a smooth analytical+advected function of (seed, t)
  // PLUS a smooth wake-perturbation integral from the crane's wingbeat!
  // That guarantees 100% deterministic, jump-safe, zero-crawl persistent motion!
  const fineCount = 560;
  const cloudCount = 48;
  const nearCount = 13;
  const goldCount = 20;
  const totalDust = fineCount + cloudCount + nearCount + goldCount;

  const dustData = [];
  for (let i = 0; i < totalDust; i++) {
    let kind = 0; // 0=fine silver shoal, 1=cloudy nebular puff, 2=rare near bokeh speck, 3=gold tail wisp
    if (i >= fineCount && i < fineCount + cloudCount) kind = 1;
    else if (i >= fineCount + cloudCount && i < fineCount + cloudCount + nearCount) kind = 2;
    else if (i >= fineCount + cloudCount + nearCount) kind = 3;

    // Assign fine grains & clouds to one of 3 distinct currents (leaving empty dark channels!)
    const streamIdx = Math.floor(rand() * 3);
    let x0, y0, z0, size, bright, lifeDur, lifeOffset;

    if (kind === 0) {
      // Irregular shoals of fine silver grains clustered along the 3 currents
      const clusterCenterX = (rand() - 0.5) * 34;
      x0 = clusterCenterX + (rand() - 0.5) * 3.8;
      z0 = -28 + rand() * 36; // Depth spread from distant haze to near crane!
      const baseStreamY = streamIdx === 0
        ? (3.8 + 1.15 * Math.sin(x0 * 0.14 + 0.5))
        : streamIdx === 1
          ? (0.6 + 1.35 * Math.sin(x0 * 0.11 - 0.8))
          : (-3.1 + 0.65 * Math.cos(x0 * 0.16 + 1.4));
      // Tight irregular shoal ribbon -> leaves dark empty channels between currents!
      y0 = baseStreamY + (rand() - 0.5) * (rand() < 0.78 ? 1.15 : 2.6);
      // Vary brightness FAR more than size!
      size = 2.0 + rand() * 1.9;
      bright = 0.08 + Math.pow(rand(), 3.2) * 1.25;
      lifeDur = 4.5 + rand() * 5.0;
      lifeOffset = rand() * lifeDur;
    } else if (kind === 1) {
      // Faint cloudy volumetric dust puffs along the currents
      x0 = (rand() - 0.5) * 36;
      z0 = -24 + rand() * 26;
      const baseStreamY = streamIdx === 0 ? 3.9 : streamIdx === 1 ? 0.5 : -2.9;
      y0 = baseStreamY + (rand() - 0.5) * 1.8;
      size = 42.0 + rand() * 55.0;
      bright = 0.022 + rand() * 0.032; // Very faint cloudy depth!
      lifeDur = 8.0 + rand() * 6.0;
      lifeOffset = rand() * lifeDur;
    } else if (kind === 2) {
      // Rare defocused near specks close to lens (strong parallax + creamy bokeh!)
      x0 = -12 + rand() * 24;
      y0 = -3.0 + rand() * 8.5;
      z0 = 11.0 + rand() * 7.5; // Close to camera at z ~ 22!
      size = 16.0 + rand() * 22.0;
      bright = 0.10 + Math.pow(rand(), 1.8) * 0.24;
      lifeDur = 5.0 + rand() * 4.0;
      lifeOffset = rand() * lifeDur;
    } else {
      // Delicate persistent golden motes drifting in the wake of the small bird's single gold tail feather
      x0 = 0; y0 = 0; z0 = 0;
      size = 2.0 + rand() * 1.4;
      bright = 0.25 + Math.pow(rand(), 2.0) * 0.85;
      lifeDur = 1.8 + rand() * 1.6;
      lifeOffset = (i - (fineCount + cloudCount + nearCount)) / goldCount * 2.2;
    }

    dustData.push({
      kind,
      x0, y0, z0,
      vx0: 0.22 + rand() * 0.35,
      vy0: (rand() - 0.5) * 0.14,
      vz0: (rand() - 0.5) * 0.10,
      size,
      bright,
      lifeDur,
      lifeOffset,
      seed: rand() * 100.0,
      // For gold motes: deterministic offset from bird trail
      goldDriftX: -0.4 - rand() * 1.1,
      goldDriftY: (rand() - 0.5) * 0.45,
      goldDriftZ: (rand() - 0.5) * 0.35,
    });
  }

  const dustPos = new Float32Array(totalDust * 3);
  const dustSize = new Float32Array(totalDust);
  const dustBright = new Float32Array(totalDust);
  const dustKind = new Float32Array(totalDust);

  const dustGeom = new THREE.BufferGeometry();
  dustGeom.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeom.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
  dustGeom.setAttribute('aBright', new THREE.BufferAttribute(dustBright, 1));
  dustGeom.setAttribute('aKind', new THREE.BufferAttribute(dustKind, 1));

  const dustMat = new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: { value: 1.0 } },
    vertexShader: /* glsl */ `
      attribute float aSize;
      attribute float aBright;
      attribute float aKind;
      uniform float uPixelRatio;
      varying float vBright;
      varying float vKind;
      void main() {
        vBright = aBright;
        vKind = aKind;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        float dist = max(-mv.z, 1.5);
        // Perspective size scaling with clamped bounds
        float scale = (aKind > 0.5 && aKind < 1.5) ? (22.0 / dist) : (26.0 / dist);
        gl_PointSize = clamp(aSize * scale * uPixelRatio, 1.2, 140.0);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vBright;
      varying float vKind;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        float r = length(c) * 2.0;
        if (r > 1.0) discard;

        vec3 col;
        float alpha;

        if (vKind < 0.5) {
          // Fine silver grain: tiny sharp bright core beneath restrained soft bloom!
          float core = exp(-r * r * 18.0);
          float halo = exp(-r * r * 3.5) * 0.24;
          vec3 silver = vec3(0.72, 0.84, 0.98);
          vec3 coreWhite = vec3(1.15, 1.18, 1.25); // HDR core
          col = mix(silver, coreWhite, core) * vBright * (core + halo);
          alpha = clamp(core + halo, 0.0, 1.0);
        } else if (vKind < 1.5) {
          // Faint cloudy volumetric dust puff
          float cloud = pow(1.0 - r * r, 2.4);
          col = vec3(0.36, 0.48, 0.66) * vBright * cloud;
          alpha = cloud * vBright;
        } else if (vKind < 2.5) {
          // Rare defocused near speck: soft dreamy Gaussian bokeh puff (no hard ring border!)
          float bokeh = exp(-r * r * 3.8) * smoothstep(1.0, 0.2, r);
          col = vec3(0.76, 0.86, 0.98) * vBright * bokeh * 0.75;
          alpha = bokeh * vBright * 0.75;
        } else {
          // Warm ivory-gold mote from the small bird's single gold tail feather
          float core = exp(-r * r * 16.0);
          float halo = exp(-r * r * 3.2) * 0.28;
          vec3 gold = vec3(0.95, 0.72, 0.32);
          vec3 ivory = vec3(1.30, 1.15, 0.78);
          col = mix(gold, ivory, core) * vBright * (core + halo);
          alpha = clamp(core + halo, 0.0, 1.0);
        }

        gl_FragColor = vec4(col, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const dustPoints = new THREE.Points(dustGeom, dustMat);
  dustPoints.frustumCulled = false;
  group.add(dustPoints);

  function update(t, craneState, smallBirdState) {
    starMat.uniforms.uTime.value = t;

    const posAttr = dustGeom.attributes.position;
    const sizeAttr = dustGeom.attributes.aSize;
    const brightAttr = dustGeom.attributes.aBright;
    const kindAttr = dustGeom.attributes.aKind;

    const craneP = craneState.cranePos;
    const wingP = craneState.wingTipWorld;
    const downPower = craneState.downstrokePower;
    const goldP = smallBirdState.goldWorldPos;

    for (let i = 0; i < totalDust; i++) {
      const p = dustData[i];

      if (p.kind === 3) {
        // Persistent golden dust motes trailing smoothly behind the single gold tail feather
        const age = (t + p.lifeOffset) % p.lifeDur;
        const lifeFrac = age / p.lifeDur;
        const fade = Math.sin(lifeFrac * Math.PI) * (1.0 - lifeFrac * 0.4);
        const x = goldP.x + p.goldDriftX * age - 0.85 * age;
        const y = goldP.y + p.goldDriftY * age - 0.12 * age * age + 0.06 * Math.sin(t * 2.5 + p.seed);
        const z = goldP.z + p.goldDriftZ * age;

        posAttr.array[i * 3] = x;
        posAttr.array[i * 3 + 1] = y;
        posAttr.array[i * 3 + 2] = z;
        sizeAttr.array[i] = p.size * (1.0 - lifeFrac * 0.35);
        brightAttr.array[i] = p.bright * fade * 0.75;
        kindAttr.array[i] = 3.0;
        continue;
      }

      // Smooth deterministic advection along the merging/splitting currents
      const cur = evaluateCurrent(p.x0 + t * p.vx0, p.y0, p.z0, t);
      let x = p.x0 + (p.vx0 + cur.vx * 0.45) * t + 0.25 * Math.sin(t * 0.45 + p.seed);
      let y = p.y0 + (p.vy0 + cur.vy) * t + 0.18 * Math.cos(t * 0.52 + p.seed * 1.3);
      let z = p.z0 + (p.vz0 + cur.vz) * t;

      // Physical crane wingbeat wake impulse: nearby grains swirl gently downward/outward in the downwash!
      if (p.kind === 0 || p.kind === 1) {
        const dx = x - craneP.x;
        const dy = y - craneP.y;
        const dz = z - craneP.z;
        const distSq = dx * dx + dy * dy + dz * dz;
        if (distSq < 36.0) {
          const wake = Math.exp(-distSq / 14.0) * (0.35 + downPower * 1.45);
          // Smooth swirl & downward wash
          y -= wake * 0.85;
          x -= wake * 0.42;
          z += wake * Math.sin(p.seed) * 0.45;
        }
        // Extra subtle swirl near sweeping wingtip
        const wdx = x - wingP.x;
        const wdy = y - wingP.y;
        const wdz = z - wingP.z;
        const wDistSq = wdx * wdx + wdy * wdy + wdz * wdz;
        if (wDistSq < 12.0) {
          const tipSwirl = Math.exp(-wDistSq / 4.5) * (0.25 + downPower * 1.2);
          y += Math.sin(p.seed + t * 2.5) * tipSwirl * 0.55;
          x -= tipSwirl * 0.35;
        }
      }

      // Smooth lifetime envelope (no popping!)
      const lifeFrac = ((t + p.lifeOffset) % p.lifeDur) / p.lifeDur;
      const lifeFade = Math.sin(lifeFrac * Math.PI);
      const gentlePulse = 0.82 + 0.18 * Math.sin(t * 1.6 + p.seed);

      posAttr.array[i * 3] = x;
      posAttr.array[i * 3 + 1] = y;
      posAttr.array[i * 3 + 2] = z;
      sizeAttr.array[i] = p.size;
      brightAttr.array[i] = p.bright * (0.35 + 0.65 * lifeFade) * gentlePulse;
      kindAttr.array[i] = p.kind;
    }

    posAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    brightAttr.needsUpdate = true;
    kindAttr.needsUpdate = true;
  }

  return { group, update };
}
