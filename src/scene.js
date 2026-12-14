import * as THREE from '../node_modules/three/build/three.module.js';
import {
  createCranePlumageMaterial,
  createFeatherVaneMaterial,
  createSmallBirdMaterial,
  createGoldTailFeatherMaterial,
  createSeaMaterial,
} from './materials.js';
import { createCraneRig } from './craneRig.js';
import { createSmallBirdRig } from './smallBirdRig.js';
import { createFlockRig } from './flockRig.js';
import { createLuminousDustSystem } from './dustSystem.js';

const WIDTH = 1920;
const HEIGHT = 816;
const FPS = 24;
const TOTAL_FRAMES = 144;

function smootherstep(e0, e1, x) {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function loadTexture(loader, url, srgb = true) {
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => {
        tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = 8;
        resolve(tex);
      },
      undefined,
      reject
    );
  });
}

async function init() {
  const renderer = new THREE.WebGLRenderer({
    antialias: false, // We use high-res FBO + 5-subframe temporal supersampling!
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setSize(WIDTH, HEIGHT, false);
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.NoToneMapping; // Handled in our custom filmic post shader!
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x050914);

  // Very wide cinematic 2.35:1 camera (FOV 34° vertical -> ~72° horizontal)
  const camera = new THREE.PerspectiveCamera(34, WIDTH / HEIGHT, 0.5, 450);

  // Load our high-resolution hand-painted matte paintings and material maps!
  const texLoader = new THREE.TextureLoader();
  const [skyTex, cliffsTex, mistTex, featherAlbedoTex, featherNormalTex] = await Promise.all([
    loadTexture(texLoader, '../assets/sky_moon_matte.png', true),
    loadTexture(texLoader, '../assets/cliffs_matte.png', true),
    loadTexture(texLoader, '../assets/mist_wisps.png', true),
    loadTexture(texLoader, '../assets/feather_albedo.png', true),
    loadTexture(texLoader, '../assets/feather_normal.png', false),
  ]);

  // Moon light direction: matches the pale moon painted slightly left-of-center & upper-mid in sky_moon_matte.png!
  const moonDir = new THREE.Vector3(-0.24, 0.34, -0.91).normalize();

  // Subtle scene lights for standard materials (beak, legs)
  const dirLight = new THREE.DirectionalLight(0xdce6f5, 1.6);
  dirLight.position.copy(moonDir).multiplyScalar(100);
  scene.add(dirLight);
  scene.add(new THREE.HemisphereLight(0x283a58, 0x0a1324, 0.85));

  // =========================================================================
  // 1. FAR SKY & PALE MOON MATTE PAINTING (stable during subject motion!)
  // =========================================================================
  // Sky matte is 16:9; place far back at z = -175 so it has minimal parallax (sky stays stable!)
  const skyPlaneW = 285;
  const skyPlaneH = skyPlaneW * (9 / 16);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: skyTex },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap;
      varying vec2 vUv;
      void main() {
        vec3 col = texture2D(uMap, vUv).rgb;
        // Preserve rich hand-painted nocturnal indigo sky gradient (avoid crushing to pure black!)
        col = pow(max(col, 0.0), vec3(1.55));
        float lum = dot(col, vec3(0.299, 0.587, 0.114));
        // Reserve warm ivory highlight for the pale moon core!
        float moonBoost = smoothstep(0.50, 0.90, lum);
        col *= (0.76 + 0.52 * moonBoost);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
    depthWrite: false,
  });
  const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(skyPlaneW, skyPlaneH), skyMat);
  // Position sky so the pale moon sits right behind the crane's mid-shot glide path!
  skyMesh.position.set(16.0, 12.0, -175.0);
  scene.add(skyMesh);

  // =========================================================================
  // 2. LAYERED COASTAL CLIFFS IN MIST + DISTANT AMBER LIGHTHOUSE (2 Depth Planes!)
  // =========================================================================
  function createCliffPlane(zPos, width, yOffset, hazeMix, brightness, hasLighthouse) {
    const h = width * (9 / 16);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: cliffsTex },
        uHazeColor: { value: new THREE.Color(0x0c1524) },
        uHazeMix: { value: hazeMix },
        uBright: { value: brightness },
        uHasLighthouse: { value: hasLighthouse ? 1.0 : 0.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform vec3 uHazeColor;
        uniform float uHazeMix;
        uniform float uBright;
        uniform float uHasLighthouse;
        varying vec2 vUv;
        void main() {
          vec4 tex = texture2D(uMap, vUv);
          if (tex.a < 0.02) discard;

          // Smoothly feather left, right, and bottom edges into nocturnal sea haze (ZERO rectangular cutoffs!)
          float sideFade = smoothstep(0.0, 0.10, vUv.x) * smoothstep(1.0, 0.90, vUv.x);
          float baseFade = smoothstep(0.04, 0.24, vUv.y);
          float alpha = tex.a * sideFade * baseFade;
          if (alpha < 0.01) discard;

          vec3 col = pow(max(tex.rgb, 0.0), vec3(1.85)) * uBright;
          // Preserve warm amber lighthouse pinpoint ONLY on main cliff plane!
          float warmth = max(col.r - col.b, 0.0);
          float isLighthouse = smoothstep(0.16, 0.50, warmth) * smoothstep(0.22, 0.60, col.r);
          // On far cliff plane, suppress the duplicated lighthouse into normal misty rock
          if (uHasLighthouse < 0.5 && isLighthouse > 0.05) {
            col = uHazeColor * 0.85;
            isLighthouse = 0.0;
          }
          // Push distant ridges into desaturated blue-grey atmospheric perspective
          float luma = dot(col, vec3(0.299, 0.587, 0.114));
          vec3 desat = mix(col, vec3(luma * 0.84, luma * 0.96, luma * 1.14), uHazeMix * 0.70);
          col = mix(desat, uHazeColor, uHazeMix * (1.0 - isLighthouse));
          col += vec3(1.4, 0.72, 0.20) * isLighthouse * 1.15 * uHasLighthouse;
          gl_FragColor = vec4(col, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, h), mat);
    mesh.position.set(0, yOffset, zPos);
    return mesh;
  }

  // Far misty headland silhouette (horizontally flipped & lighthouse suppressed -> pure atmospheric depth!)
  const farCliffs = createCliffPlane(-138, 265, -3.5, 0.62, 0.48, false);
  farCliffs.scale.x = -1;
  farCliffs.position.x = 12.0;
  scene.add(farCliffs);

  // Main painted coastal cliffs with EXACTLY ONE distant amber lighthouse on left-mid headland!
  const mainCliffs = createCliffPlane(-105, 224, -6.2, 0.36, 0.72, true);
  mainCliffs.position.x = -4.0;
  scene.add(mainCliffs);

  // Pixel-accurate lighthouse lantern glow locked onto (u = 0.2835, v = 0.5066) of mainCliffs!
  const lhWorldX = mainCliffs.position.x + (0.2835 - 0.5) * 224;
  const lhWorldY = mainCliffs.position.y + (0.5066 - 0.5) * (224 * 9 / 16);
  const lhWorldZ = mainCliffs.position.z + 0.6;

  const lhGlowMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 } },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      varying vec2 vUv;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0;
        float r = length(p);
        if (r > 1.0) discard;
        // Gentle slow lighthouse beacon pulse (real miniature lighthouse feel!)
        float pulse = 0.78 + 0.28 * pow(0.5 + 0.5 * sin(uTime * 1.15 - 0.6), 2.5);
        float core = exp(-r * r * 140.0) * 2.4;
        float halo = exp(-r * r * 8.5) * 0.26;
        // Ultra-subtle horizontal atmospheric lens/mist scatter
        float beam = exp(-abs(p.y) * 18.0) * exp(-abs(p.x) * 2.2) * 0.14 * pulse;
        vec3 col = mix(vec3(0.95, 0.52, 0.14), vec3(1.25, 1.08, 0.78), clamp(core, 0.0, 1.0));
        gl_FragColor = vec4(col * (core + halo + beam) * pulse, clamp(core + halo + beam, 0.0, 1.0));
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const lhGlowMesh = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), lhGlowMat);
  lhGlowMesh.position.set(lhWorldX, lhWorldY, lhWorldZ);
  scene.add(lhGlowMesh);

  // =========================================================================
  // 3. 3D PHYSICAL BLUE-BLACK SEA (rolling swells + moon path + amber glint)
  // =========================================================================
  const seaMat = createSeaMaterial(moonDir);
  const seaGeom = new THREE.PlaneGeometry(460, 260, 220, 140);
  seaGeom.rotateX(-Math.PI * 0.5);
  const seaMesh = new THREE.Mesh(seaGeom, seaMat);
  seaMesh.position.set(0, -7.8, -85);
  scene.add(seaMesh);

  // =========================================================================
  // 4. MULTI-PLANE VOLUMETRIC SEA MIST / HAZE LAYERS (overlapping planes & gaps!)
  // =========================================================================
  // Soft horizon sea-haze band dissolving any hard sea/cliff horizon seam!
  const horizonVeilMat = new THREE.ShaderMaterial({
    uniforms: { uColor: { value: new THREE.Color(0x0c1524) } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying vec2 vUv;
      void main() {
        // Soft vertical Gaussian bell peaking right along the distant horizon line
        float dy = (vUv.y - 0.5) * 2.0;
        float a = exp(-dy * dy * 4.8) * 0.72;
        gl_FragColor = vec4(uColor, a);
      }
    `,
    transparent: true,
    depthWrite: false,
  });
  const horizonVeil = new THREE.Mesh(new THREE.PlaneGeometry(340, 22), horizonVeilMat);
  horizonVeil.position.set(0, -6.4, -101);
  scene.add(horizonVeil);

  const mistLayers = [];
  const mistSpecs = [
    { x: -18, y: -5.5, z: -92, w: 145, h: 36, opacity: 0.26, speed: 0.35 },
    { x:  28, y: -4.2, z: -76, w: 130, h: 32, opacity: 0.22, speed: -0.28 },
    { x: -12, y: -5.8, z: -48, w: 105, h: 24, opacity: 0.18, speed: 0.42 },
    { x:  14, y: -5.2, z: -24, w:  85, h: 20, opacity: 0.13, speed: 0.55 },
    { x:  -4, y: -6.4, z:  -6, w:  62, h: 14, opacity: 0.09, speed: 0.65 },
  ];
  for (const ms of mistSpecs) {
    const mMat = new THREE.MeshBasicMaterial({
      map: mistTex,
      color: 0x5c7391,
      transparent: true,
      opacity: ms.opacity,
      depthWrite: false,
    });
    const mMesh = new THREE.Mesh(new THREE.PlaneGeometry(ms.w, ms.h), mMat);
    mMesh.position.set(ms.x, ms.y, ms.z);
    scene.add(mMesh);
    mistLayers.push({ mesh: mMesh, baseX: ms.x, speed: ms.speed });
  }

  // =========================================================================
  // 5. ARTICULATED CHARACTERS: CRANE, SMALL BIRD (1 GOLD FEATHER), DISTANT FLOCK
  // =========================================================================
  const cranePlumageMat = createCranePlumageMaterial(featherAlbedoTex, featherNormalTex, moonDir);
  const craneFeatherMat = createFeatherVaneMaterial(featherAlbedoTex, featherNormalTex, moonDir);
  const craneRig = createCraneRig(cranePlumageMat, craneFeatherMat);
  scene.add(craneRig.root);

  const smallBirdBodyMat = createSmallBirdMaterial(featherAlbedoTex, moonDir);
  const goldTailMat = createGoldTailFeatherMaterial(moonDir);
  const smallBirdRig = createSmallBirdRig(smallBirdBodyMat, goldTailMat);
  scene.add(smallBirdRig.root);

  const flockRig = createFlockRig(moonDir);
  scene.add(flockRig.root);

  // =========================================================================
  // 6. PERSISTENT LUMINOUS DUST & STABLE STARFIELD
  // =========================================================================
  const dustSystem = createLuminousDustSystem();
  scene.add(dustSystem.group);

  // =========================================================================
  // 7. CINEMATIC MULTI-SUBFRAME ACCUMULATION + DOF + RESTRAINED BLOOM PIPELINE
  // =========================================================================
  const sceneRT = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, {
    type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
  });
  sceneRT.depthTexture = new THREE.DepthTexture(WIDTH, HEIGHT);
  sceneRT.depthTexture.type = THREE.UnsignedIntType;

  // Ping-pong accumulation targets for 5-subframe physical shutter motion blur!
  const accumA = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType });
  const accumB = new THREE.WebGLRenderTarget(WIDTH, HEIGHT, { type: THREE.HalfFloatType });

  // Half-res bloom targets for restrained physical bloom on tiny bright cores
  const bloomW = Math.floor(WIDTH / 2);
  const bloomH = Math.floor(HEIGHT / 2);
  const bloomRT1 = new THREE.WebGLRenderTarget(bloomW, bloomH, { type: THREE.HalfFloatType });
  const bloomRT2 = new THREE.WebGLRenderTarget(bloomW, bloomH, { type: THREE.HalfFloatType });

  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quadGeom = new THREE.PlaneGeometry(2, 2);

  // Subframe accumulation shader
  const accumMat = new THREE.ShaderMaterial({
    uniforms: {
      uPrev: { value: null },
      uCurr: { value: null },
      uWeight: { value: 1.0 },
      uFirst: { value: 1.0 },
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uPrev;
      uniform sampler2D uCurr;
      uniform float uWeight;
      uniform float uFirst;
      varying vec2 vUv;
      void main() {
        vec3 curr = texture2D(uCurr, vUv).rgb * uWeight;
        vec3 prev = uFirst > 0.5 ? vec3(0.0) : texture2D(uPrev, vUv).rgb;
        gl_FragColor = vec4(prev + curr, 1.0);
      }
    `,
  });

  // Restrained bloom bright-pass shader (threshold > 0.78 so only tiny bright cores bloom!)
  const brightPassMat = new THREE.ShaderMaterial({
    uniforms: { uTex: { value: null } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      varying vec2 vUv;
      void main() {
        vec3 c = texture2D(uTex, vUv).rgb;
        float lum = dot(c, vec3(0.299, 0.587, 0.114));
        float soft = smoothstep(0.68, 1.18, lum);
        gl_FragColor = vec4(c * soft, 1.0);
      }
    `,
  });

  // Separable Gaussian blur shader for bloom
  const blurMat = new THREE.ShaderMaterial({
    uniforms: {
      uTex: { value: null },
      uDir: { value: new THREE.Vector2(1 / bloomW, 0) },
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uTex;
      uniform vec2 uDir;
      varying vec2 vUv;
      void main() {
        vec3 sum = vec3(0.0);
        sum += texture2D(uTex, vUv - uDir * 4.0).rgb * 0.05;
        sum += texture2D(uTex, vUv - uDir * 3.0).rgb * 0.09;
        sum += texture2D(uTex, vUv - uDir * 2.0).rgb * 0.12;
        sum += texture2D(uTex, vUv - uDir * 1.0).rgb * 0.15;
        sum += texture2D(uTex, vUv).rgb * 0.18;
        sum += texture2D(uTex, vUv + uDir * 1.0).rgb * 0.15;
        sum += texture2D(uTex, vUv + uDir * 2.0).rgb * 0.12;
        sum += texture2D(uTex, vUv + uDir * 3.0).rgb * 0.09;
        sum += texture2D(uTex, vUv + uDir * 4.0).rgb * 0.05;
        gl_FragColor = vec4(sum, 1.0);
      }
    `,
  });

  // Final Composite Pass: Selective Focus (DoF) + Restrained Bloom + Filmic Nocturne Grading + Film Grain
  const finalMat = new THREE.ShaderMaterial({
    uniforms: {
      uColorTex: { value: null },
      uDepthTex: { value: null },
      uBloomTex: { value: null },
      uResolution: { value: new THREE.Vector2(WIDTH, HEIGHT) },
      uFocusDist: { value: 24.5 },
      uNear: { value: camera.near },
      uFar: { value: camera.far },
      uFrame: { value: 0 },
    },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uColorTex;
      uniform sampler2D uDepthTex;
      uniform sampler2D uBloomTex;
      uniform vec2 uResolution;
      uniform float uFocusDist;
      uniform float uNear;
      uniform float uFar;
      uniform float uFrame;
      varying vec2 vUv;

      float linearizeDepth(float d) {
        float z = d * 2.0 - 1.0;
        return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
      }

      // ACES-inspired filmic curve preserving deep translucent indigo shadows
      vec3 filmicNocturne(vec3 x) {
        const float a = 2.51;
        const float b = 0.03;
        const float c = 2.43;
        const float d = 0.59;
        const float e = 0.14;
        return clamp((x * (a * x + b)) / (x * (c * x + d) + e), 0.0, 1.0);
      }

      float hash12(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * 0.1031);
        p3 += dot(p3, p3.yzx + 33.33);
        return fract((p3.x + p3.y) * p3.z);
      }

      void main() {
        vec2 texel = 1.0 / uResolution;
        float depth = linearizeDepth(texture2D(uDepthTex, vUv).r);

        // Subtle selective focus: crane & small bird at ~24.5u are tack-sharp;
        // distant cliffs/flock/horizon get gentle dreamy cinema softness (max ~1.6px)
        float coc = clamp(abs(depth - uFocusDist) / 48.0, 0.0, 1.0);
        // Never blur the sharp crane edges by checking neighbor depth
        float blurR = coc * 1.45;

        vec3 col = texture2D(uColorTex, vUv).rgb;
        if (blurR > 0.15) {
          vec3 acc = col * 0.36;
          float wSum = 0.36;
          vec2 offsets[8];
          offsets[0] = vec2( 1.0,  0.0);
          offsets[1] = vec2(-1.0,  0.0);
          offsets[2] = vec2( 0.0,  1.0);
          offsets[3] = vec2( 0.0, -1.0);
          offsets[4] = vec2( 0.707,  0.707);
          offsets[5] = vec2(-0.707,  0.707);
          offsets[6] = vec2( 0.707, -0.707);
          offsets[7] = vec2(-0.707, -0.707);
          for (int i = 0; i < 8; i++) {
            vec2 suv = vUv + offsets[i] * texel * blurR;
            float sd = linearizeDepth(texture2D(uDepthTex, suv).r);
            // Prevent background blur from bleeding over sharp foreground crane
            float w = smoothstep(uFocusDist + 2.0, uFocusDist + 10.0, sd) * 0.08;
            acc += texture2D(uColorTex, suv).rgb * w;
            wSum += w;
          }
          col = acc / wSum;
        }

        // Restrained physical bloom on tiny bright cores (moon, lighthouse, gold tail feather, dust cores)
        vec3 bloom = texture2D(uBloomTex, vUv).rgb;
        col += bloom * 0.34;

        // Subtle exposure & filmic tone mapping
        col *= 1.12;
        col = filmicNocturne(col);

        // Gentle nocturnal lens vignette (quiet negative space framing)
        vec2 vp = (vUv - 0.5) * vec2(1.25, 1.0);
        float vig = 1.0 - dot(vp, vp) * 0.24;
        col *= clamp(vig, 0.68, 1.0);

        // Convert linear -> sRGB
        col = pow(max(col, 0.0), vec3(1.0 / 2.2));

        // Subtle organic 35mm film grain + dithering (zero dark-indigo banding!)
        float grain = (hash12(gl_FragCoord.xy + vec2(uFrame * 17.3, uFrame * 31.7)) - 0.5) * 0.016;
        col = clamp(col + grain, 0.0, 1.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  const quadMesh = new THREE.Mesh(quadGeom, accumMat);
  quadScene.add(quadMesh);

  // =========================================================================
  // 8. UPDATE WORLD & CAMERA AT TIME t (Lens follows a fraction late!)
  // =========================================================================
  function updateSceneAtTime(t) {
    const craneState = craneRig.update(t);
    const smallBirdState = smallBirdRig.update(t, craneState);
    flockRig.update(t);
    dustSystem.update(t, craneState, smallBirdState);

    // Update shaders with dynamic time & gold tail feather warm light position
    seaMat.uniforms.uTime.value = t;
    lhGlowMat.uniforms.uTime.value = t;
    goldTailMat.uniforms.uTime.value = t;
    smallBirdBodyMat.uniforms.uGoldPos.value.copy(smallBirdState.goldWorldPos);
    cranePlumageMat.uniforms.uWarmLightPos.value.copy(smallBirdState.goldWorldPos);
    craneFeatherMat.uniforms.uWarmLightPos.value.copy(smallBirdState.goldWorldPos);

    // Drift mist layers slowly
    for (const ml of mistLayers) {
      ml.mesh.position.x = ml.baseX + t * ml.speed;
    }

    // CAMERA: Settle into a still, very wide composition;
    // the lens follows a fraction late, easing gently through the action!
    const tLag = Math.max(0, t - 0.42); // Follows ~10 frames late!
    const panEase = smootherstep(0.0, 6.0, tLag);
    const liftEase = smootherstep(1.9, 4.6, tLag);

    const camX = -2.8 + panEase * 3.6;
    const camY = 0.65 + liftEase * 0.62;
    const camZ = 22.8 - panEase * 0.6;
    camera.position.set(camX, camY, camZ);

    // Look slightly ahead/right of center so the wide composition holds:
    // - Left-mid: pale moon & distant amber lighthouse on misty cliffs
    // - Center: enormous crane gliding across half the moon & lifting small bird
    // - Far right: distant flock banking back into a V with one open space!
    const lookX = -0.8 + panEase * 4.4;
    const lookY = 1.65 + liftEase * 0.72;
    const lookZ = -10.0;
    camera.lookAt(lookX, lookY, lookZ);
    camera.updateMatrixWorld(true);

    // Update focal distance to the crane/small-bird plane
    const focusDist = camera.position.distanceTo(craneState.cranePos);
    finalMat.uniforms.uFocusDist.value = focusDist;
  }

  // =========================================================================
  // 9. RENDER FRAME WITH 5-SUBFRAME VELOCITY-BASED SHUTTER BLUR (180° SHUTTER)
  // =========================================================================
  const SUBFRAMES = 5;
  const SHUTTER_ANGLE = 0.5; // 180-degree cinematic film shutter!
  const SUB_WEIGHTS = [0.16, 0.22, 0.24, 0.22, 0.16]; // Smooth Gaussian-like shutter envelope

  function renderFrame(frameIndex) {
    const baseT = frameIndex / FPS;
    const dtShutter = SHUTTER_ANGLE / FPS;

    let readAccum = accumA;
    let writeAccum = accumB;

    for (let s = 0; s < SUBFRAMES; s++) {
      const frac = s / (SUBFRAMES - 1) - 0.5; // -0.5 .. +0.5
      const subT = Math.max(0, baseT + frac * dtShutter);
      updateSceneAtTime(subT);

      // Render 3D scene to HalfFloat HDR target
      renderer.setRenderTarget(sceneRT);
      renderer.clear(true, true, false);
      renderer.render(scene, camera);

      // Accumulate into shutter buffer
      accumMat.uniforms.uPrev.value = readAccum.texture;
      accumMat.uniforms.uCurr.value = sceneRT.texture;
      accumMat.uniforms.uWeight.value = SUB_WEIGHTS[s];
      accumMat.uniforms.uFirst.value = s === 0 ? 1.0 : 0.0;
      quadMesh.material = accumMat;
      renderer.setRenderTarget(writeAccum);
      renderer.render(quadScene, quadCam);

      const tmp = readAccum;
      readAccum = writeAccum;
      writeAccum = tmp;
    }

    // Re-render center-time depth pass so DoF depth matches the center of the shutter interval!
    updateSceneAtTime(baseT);
    renderer.setRenderTarget(sceneRT);
    renderer.clear(true, true, false);
    renderer.render(scene, camera);

    // Restrained Bloom Pass: bright-pass -> H-blur -> V-blur -> H-blur -> V-blur
    brightPassMat.uniforms.uTex.value = readAccum.texture;
    quadMesh.material = brightPassMat;
    renderer.setRenderTarget(bloomRT1);
    renderer.render(quadScene, quadCam);

    for (let pass = 0; pass < 2; pass++) {
      const step = pass === 0 ? 1.5 : 3.2;
      blurMat.uniforms.uTex.value = bloomRT1.texture;
      blurMat.uniforms.uDir.value.set(step / bloomW, 0);
      quadMesh.material = blurMat;
      renderer.setRenderTarget(bloomRT2);
      renderer.render(quadScene, quadCam);

      blurMat.uniforms.uTex.value = bloomRT2.texture;
      blurMat.uniforms.uDir.value.set(0, step / bloomH);
      quadMesh.material = blurMat;
      renderer.setRenderTarget(bloomRT1);
      renderer.render(quadScene, quadCam);
    }

    // Final Composite Pass to Screen
    finalMat.uniforms.uColorTex.value = readAccum.texture;
    finalMat.uniforms.uDepthTex.value = sceneRT.depthTexture;
    finalMat.uniforms.uBloomTex.value = bloomRT1.texture;
    finalMat.uniforms.uFrame.value = frameIndex;
    quadMesh.material = finalMat;
    renderer.setRenderTarget(null);
    renderer.render(quadScene, quadCam);
  }

  // Expose deterministic frame renderer for Puppeteer!
  window.__renderFrame = renderFrame;
  window.__TOTAL_FRAMES = TOTAL_FRAMES;
  window.__READY = true;

  // Render frame 72 (3.0s) initially for quick preview
  renderFrame(72);
}

init().catch((err) => {
  console.error('SCENE_INIT_ERROR:', err);
  window.__ERROR = String(err && err.stack ? err.stack : err);
});
