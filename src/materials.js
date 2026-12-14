import * as THREE from '../node_modules/three/build/three.module.js';

/**
 * Custom GLSL shaders for the luminous nocturne aesthetic:
 * - Hand-painted matte richness + miniature-set physical presence
 * - Translucent deep indigo shadows with visible feather texture
 * - Grazing silver-blue starlight & warm ivory story light (no blown-out white, no uniform cyan outlines!)
 */

export function createCranePlumageMaterial(featherAlbedoTex, featherNormalTex, moonDir) {
  featherAlbedoTex.wrapS = THREE.RepeatWrapping;
  featherAlbedoTex.wrapT = THREE.RepeatWrapping;
  featherNormalTex.wrapS = THREE.RepeatWrapping;
  featherNormalTex.wrapT = THREE.RepeatWrapping;

  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedoMap: { value: featherAlbedoTex },
      uNormalMap: { value: featherNormalTex },
      uMoonDir: { value: moonDir.clone().normalize() },
      uWarmLightPos: { value: new THREE.Vector3(0, -2, 0) },
      uWarmLightIntensity: { value: 0.26 },
      uUvScale: { value: new THREE.Vector2(6.5, 5.2) },
      uStarlightTint: { value: new THREE.Color(0x88acd4) },
      uIvoryTint: { value: new THREE.Color(0xf4e6ca) },
      uShadowIndigo: { value: new THREE.Color(0x091022) },
      uSeaBounce: { value: new THREE.Color(0x112038) },
      uFogColor: { value: new THREE.Color(0x0b1322) },
      uFogDensity: { value: 0.0040 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec3 vLocalPos;

      void main() {
        vUv = uv;
        vLocalPos = position;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAlbedoMap;
      uniform sampler2D uNormalMap;
      uniform vec3 uMoonDir;
      uniform vec3 uWarmLightPos;
      uniform float uWarmLightIntensity;
      uniform vec2 uUvScale;
      uniform vec3 uStarlightTint;
      uniform vec3 uIvoryTint;
      uniform vec3 uShadowIndigo;
      uniform vec3 uSeaBounce;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying vec3 vLocalPos;

      float hash31(vec3 p) {
        p = fract(p * 0.1031);
        p += dot(p, p.yzx + 33.33);
        return fract((p.x + p.y) * p.z);
      }

      float noise3(vec3 p) {
        vec3 i = floor(p);
        vec3 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(mix(hash31(i), hash31(i + vec3(1,0,0)), f.x),
              mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
          mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
              mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
          f.z
        );
      }

      void main() {
        vec2 uv = vUv * uUvScale;
        vec3 texAlbedo = texture2D(uAlbedoMap, uv).rgb;
        // Contrast-stretched feather detail so hand-painted overlapping plumage reads crisply at 100% crop!
        float rawLuma = dot(texAlbedo, vec3(0.299, 0.587, 0.114));
        float texDetail = smoothstep(0.10, 0.56, rawLuma);
        vec3 texLin = mix(vec3(0.06, 0.10, 0.19), vec3(0.42, 0.54, 0.72), texDetail);
        vec3 texNormal = texture2D(uNormalMap, uv).rgb * 2.0 - 1.0;

        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 up = abs(N.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
        vec3 T = normalize(cross(up, N));
        vec3 B = cross(N, T);
        // Strong barbule micro-normal so light catches individual painted feather ridges!
        vec3 bumpedN = normalize(N + (T * texNormal.x + B * texNormal.y) * 0.78);

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uMoonDir);

        float NdotL = dot(bumpedN, L);
        float keyDiff = smoothstep(-0.12, 0.92, NdotL);
        float wrapDiff = clamp((NdotL + 0.30) / 1.30, 0.0, 1.0);

        // Directional grazing moonlight ONLY where moon grazes the edge (never a uniform outline!)
        float fresnel = pow(1.0 - max(dot(bumpedN, V), 0.0), 3.2);
        float moonGrazeMask = smoothstep(-0.18, 0.65, dot(N, L) + 0.22);
        float grazingSheen = fresnel * moonGrazeMask;

        // Restrained specular glint on feather barbules
        vec3 H = normalize(L + V);
        float spec = pow(max(dot(bumpedN, H), 0.0), 28.0) * (0.20 + 0.80 * texDetail);

        // Object-space painterly imperfection (zero texture crawl!)
        float grain = (noise3(vLocalPos * 16.0) - 0.5) * 0.14 + (noise3(vLocalPos * 46.0) - 0.5) * 0.08;
        float starMottle = smoothstep(0.52, 0.90, noise3(vLocalPos * 3.8 + vec3(2.1, 1.3, 0.7)));

        // Rich silver-blue starlight plumage modulated strongly by painted feather texture
        vec3 litPlumage = mix(vec3(0.10, 0.17, 0.31), vec3(0.48, 0.62, 0.80), texDetail);
        litPlumage = mix(litPlumage, uStarlightTint * 0.82, starMottle * 0.35);

        // Translucent deep indigo shadow retains clear hand-painted feather texture!
        vec3 shadowCol = uShadowIndigo * (0.55 + 1.65 * texDetail);
        float upFactor = bumpedN.y * 0.5 + 0.5;
        vec3 ambient = mix(uSeaBounce * (0.45 + 1.25 * texDetail), shadowCol * 1.25, upFactor);

        // Calibrated nocturnal luminance (never clips to flat white!)
        vec3 color = ambient * 0.85;
        color += litPlumage * keyDiff * mix(uStarlightTint, uIvoryTint, 0.24) * 0.82;
        color += litPlumage * wrapDiff * 0.16;

        // Grazing silver-blue & subtle ivory highlight along moon-kissed crests
        vec3 grazeCol = mix(uStarlightTint * 1.08, uIvoryTint * 0.92, smoothstep(0.25, 0.85, NdotL));
        color += grazeCol * grazingSheen * (0.35 + 0.65 * texDetail);
        color += uIvoryTint * spec * 0.26;

        // Localized warm golden-ivory bounce ONLY when small bird's gold feather is close!
        vec3 toWarm = uWarmLightPos - vWorldPos;
        float distWarm = length(toWarm);
        float warmAtten = uWarmLightIntensity / (1.0 + distWarm * distWarm * 0.65);
        float warmNdotL = clamp((dot(bumpedN, normalize(toWarm)) + 0.25) / 1.25, 0.0, 1.0);
        color += vec3(1.0, 0.80, 0.42) * warmAtten * warmNdotL * (0.40 + 0.85 * texDetail);

        color *= (1.0 + grain);

        // Gentle atmospheric distance haze
        float camDist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(camDist * uFogDensity, 1.6));
        color = mix(color, uFogColor, clamp(fogAmt, 0.0, 0.65));

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
}

export function createFeatherVaneMaterial(featherAlbedoTex, featherNormalTex, moonDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedoMap: { value: featherAlbedoTex },
      uNormalMap: { value: featherNormalTex },
      uMoonDir: { value: moonDir.clone().normalize() },
      uWarmLightPos: { value: new THREE.Vector3(0, -2, 0) },
      uWarmLightIntensity: { value: 0.42 },
      uStarlightTint: { value: new THREE.Color(0x8eb2da) },
      uIvoryTint: { value: new THREE.Color(0xf4e6ca) },
      uShadowIndigo: { value: new THREE.Color(0x0c1428) },
      uFogColor: { value: new THREE.Color(0x0b1322) },
      uFogDensity: { value: 0.0040 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vTipMask;

      void main() {
        vUv = uv;
        vTipMask = uv.x;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAlbedoMap;
      uniform sampler2D uNormalMap;
      uniform vec3 uMoonDir;
      uniform vec3 uWarmLightPos;
      uniform float uWarmLightIntensity;
      uniform vec3 uStarlightTint;
      uniform vec3 uIvoryTint;
      uniform vec3 uShadowIndigo;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      varying float vTipMask;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        float distFromRachis = abs(vUv.y - 0.56);
        float rachis = exp(-pow(distFromRachis * 26.0, 2.0));

        // Organic rounded crane feather tip & asymmetric vanes (not rigid triangles!)
        float tipTaper = smoothstep(1.0, 0.62, vUv.x);
        float baseTaper = smoothstep(0.0, 0.08, vUv.x);
        float halfWidth = (vUv.y > 0.56 ? 0.41 : 0.53) * pow(tipTaper, 0.36) * (0.72 + 0.28 * baseTaper);
        // Delicate organic barbule separation notches near outer edges
        float notch = 0.025 * sin(vUv.x * 34.0 + hash21(vec2(floor(vUv.x * 14.0), 1.0)) * 6.28) * smoothstep(0.35, 0.95, vUv.x);
        float edgeDist = halfWidth - distFromRachis - notch;
        float alpha = smoothstep(-0.025, 0.05, edgeDist);
        if (alpha < 0.08) discard;

        // Fine angled feather barbules branching smoothly from the central rachis
        float barbCoord = (vUv.x * 46.0 - distFromRachis * 20.0);
        float barbules = 0.62 + 0.38 * sin(barbCoord * 6.28318);

        vec2 texUv = vec2(vUv.y * 1.5, vUv.x * 2.0);
        vec3 paintedTex = pow(max(texture2D(uAlbedoMap, texUv).rgb, 0.0), vec3(1.85));
        float texDetail = dot(paintedTex, vec3(0.3, 0.5, 0.2));

        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uMoonDir);

        float NdotL = dot(N, L);
        float diffuse = smoothstep(-0.22, 0.88, NdotL);

        // Translucent starlight scattering through thin outer vane edges when backlit by moon!
        float backLight = pow(clamp(dot(V, -L), 0.0, 1.0), 2.0) * 0.6 + clamp(-NdotL, 0.0, 1.0) * 0.45;
        float thinness = smoothstep(0.05, 0.42, distFromRachis) * (0.35 + 0.65 * vTipMask);
        float sss = backLight * thinness * barbules;

        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.8);
        float moonGraze = smoothstep(-0.18, 0.72, NdotL + 0.25);

        // Soft root-to-tip shading so feather bases blend seamlessly into the sculpted wing-arm coverts
        float rootBlend = smoothstep(0.0, 0.28, vTipMask);
        vec3 baseColor = mix(vec3(0.10, 0.16, 0.28), vec3(0.44, 0.58, 0.76), rootBlend * 0.65 + texDetail * 0.55);
        baseColor = mix(baseColor, vec3(0.66, 0.74, 0.86), rachis * 0.50);
        baseColor *= (0.74 + 0.32 * barbules);

        vec3 shadowCol = uShadowIndigo * (0.65 + 1.1 * paintedTex);
        vec3 color = mix(shadowCol, baseColor * mix(uStarlightTint, uIvoryTint, 0.22), diffuse * 0.76 + 0.12);

        color += mix(uStarlightTint, uIvoryTint, 0.40) * sss * 0.42;
        color += mix(uStarlightTint, uIvoryTint, 0.32) * fresnel * moonGraze * (0.25 + 0.42 * vTipMask);

        // Localized warm gold bounce from small bird
        vec3 toWarm = uWarmLightPos - vWorldPos;
        float distWarm = length(toWarm);
        float warmAtten = uWarmLightIntensity / (1.0 + distWarm * distWarm * 0.65);
        color += vec3(1.0, 0.80, 0.42) * warmAtten * 0.48;

        float camDist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(camDist * uFogDensity, 1.6));
        color = mix(color, uFogColor, clamp(fogAmt, 0.0, 0.65));

        gl_FragColor = vec4(color, alpha);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    alphaTest: 0.14,
  });
}

export function createSmallBirdMaterial(featherAlbedoTex, moonDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAlbedoMap: { value: featherAlbedoTex },
      uMoonDir: { value: moonDir.clone().normalize() },
      uGoldPos: { value: new THREE.Vector3(0, 0, 0) },
      uFogColor: { value: new THREE.Color(0x0b1322) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D uAlbedoMap;
      uniform vec3 uMoonDir;
      uniform vec3 uGoldPos;
      uniform vec3 uFogColor;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vec3 tex = pow(max(texture2D(uAlbedoMap, vUv * 2.5).rgb, 0.0), vec3(1.8));
        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uMoonDir);
        float diff = smoothstep(-0.18, 0.85, dot(N, L));
        float graze = pow(1.0 - max(dot(N, V), 0.0), 2.5) * smoothstep(-0.2, 0.65, dot(N, L) + 0.25);

        // Deep velvety nocturnal indigo-charcoal so the silhouette and ONE gold tail feather pop unmistakably!
        vec3 shadowCol = vec3(0.008, 0.014, 0.032) * (0.65 + 1.15 * tex);
        vec3 litCol = vec3(0.055, 0.082, 0.145) * (0.60 + 1.10 * tex);
        vec3 col = mix(shadowCol, litCol, diff * 0.85 + 0.08);
        col += vec3(0.55, 0.68, 0.86) * graze * 0.24;

        // Delicate warm golden bounce ONLY near its single gold tail feather
        vec3 toG = uGoldPos - vWorldPos;
        float d = length(toG);
        float bounce = 0.22 / (1.0 + d * d * 12.0);
        col += vec3(1.0, 0.76, 0.32) * bounce * (0.25 + 0.75 * max(dot(N, normalize(toG)), 0.0));

        float camDist = length(cameraPosition - vWorldPos);
        float fogAmt = 1.0 - exp(-pow(camDist * 0.0038, 1.6));
        col = mix(col, uFogColor, clamp(fogAmt, 0.0, 0.55));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
    side: THREE.DoubleSide,
  });
}

export function createGoldTailFeatherMaterial(moonDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uMoonDir: { value: moonDir.clone().normalize() },
      uTime: { value: 0 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uMoonDir;
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;
      varying vec2 vUv;
      void main() {
        float distFromRachis = abs(vUv.y - 0.5);
        float taper = smoothstep(1.0, 0.58, vUv.x) * smoothstep(0.0, 0.10, vUv.x);
        float alpha = smoothstep(-0.02, 0.05, 0.48 * pow(taper, 0.36) - distFromRachis);
        if (alpha < 0.1) discard;

        float rachis = exp(-pow(distFromRachis * 20.0, 2.0));
        float barb = 0.80 + 0.20 * sin((vUv.x * 26.0 - distFromRachis * 12.0) * 6.28);

        vec3 N = normalize(vWorldNormal);
        if (!gl_FrontFacing) N = -N;
        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uMoonDir);
        float shimmer = 0.90 + 0.10 * sin(uTime * 3.2 + vUv.x * 5.0);

        // Warm luminous gold-ivory story light!
        vec3 deepGold = vec3(0.88, 0.56, 0.14);
        vec3 brightGold = vec3(1.18, 0.88, 0.42);
        vec3 ivoryCore = vec3(1.55, 1.32, 0.84); // Warm HDR core for restrained bloom

        vec3 col = mix(deepGold, brightGold, 0.42 + 0.52 * vUv.x) * barb;
        col = mix(col, ivoryCore, rachis * 0.65 + pow(1.0 - max(dot(N, V), 0.0), 2.0) * 0.32);
        col *= (0.88 + 0.30 * max(dot(N, L), 0.0)) * shimmer;

        gl_FragColor = vec4(col, alpha);
      }
    `,
    side: THREE.DoubleSide,
    transparent: true,
    alphaTest: 0.1,
  });
}

export function createSeaMaterial(moonDir) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uMoonDir: { value: moonDir.clone().normalize() },
      uLighthouseDir: { value: new THREE.Vector3(-0.42, 0.05, -0.91).normalize() },
      uHorizonColor: { value: new THREE.Color(0x0c1524) },
      uDeepWaterColor: { value: new THREE.Color(0x02050d) },
      uMoonColor: { value: new THREE.Color(0xebdcb8) },
      uAmberColor: { value: new THREE.Color(0xe88e35) },
    },
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vWaveH;

      float waveHeight(vec2 p, float t) {
        float h = 0.0;
        h += sin(p.x * 0.085 + p.y * 0.045 + t * 0.62) * 0.38;
        h += sin(p.x * -0.052 + p.y * 0.115 + t * 0.48) * 0.28;
        h += sin(p.x * 0.18 + p.y * -0.14 + t * 0.90) * 0.14;
        h += sin(p.x * 0.33 + p.y * 0.27 + t * 1.20) * 0.06;
        return h;
      }

      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        float h = waveHeight(wp.xz, uTime);
        float dist = length(wp.xz);
        h *= smoothstep(260.0, 40.0, dist);
        wp.y += h;
        vWorldPos = wp.xyz;
        vWaveH = h;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uMoonDir;
      uniform vec3 uLighthouseDir;
      uniform vec3 uHorizonColor;
      uniform vec3 uDeepWaterColor;
      uniform vec3 uMoonColor;
      uniform vec3 uAmberColor;

      varying vec3 vWorldPos;
      varying float vWaveH;

      float hash21(vec2 p) {
        p = fract(p * vec2(234.34, 435.345));
        p += dot(p, p + 34.23);
        return fract(p.x * p.y);
      }

      float noise2(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x),
          f.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise2(p);
          p = rot * p * 2.05;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 p = vWorldPos.xz;
        float camDist = length(cameraPosition - vWorldPos);
        float detailFade = smoothstep(240.0, 22.0, camDist);

        float t = uTime;
        float nx = 0.0;
        float nz = 0.0;
        nx += cos(p.x * 0.085 + p.y * 0.045 + t * 0.62) * 0.085 * 0.38;
        nz += cos(p.x * 0.085 + p.y * 0.045 + t * 0.62) * 0.045 * 0.38;
        nx += cos(p.x * -0.052 + p.y * 0.115 + t * 0.48) * -0.052 * 0.28;
        nz += cos(p.x * -0.052 + p.y * 0.115 + t * 0.48) * 0.115 * 0.28;

        float eps = 0.35;
        float r0 = fbm(p * 0.24 + vec2(t * 0.16, -t * 0.10));
        float rx = fbm((p + vec2(eps, 0.0)) * 0.24 + vec2(t * 0.16, -t * 0.10));
        float rz = fbm((p + vec2(0.0, eps)) * 0.24 + vec2(t * 0.16, -t * 0.10));
        nx += (rx - r0) * 0.55 * detailFade;
        nz += (rz - r0) * 0.55 * detailFade;

        vec3 N = normalize(vec3(-nx, 1.0, -nz));
        vec3 V = normalize(cameraPosition - vWorldPos);

        // Deep blue-black nocturnal sea with restrained Fresnel sky reflection!
        float fresnel = pow(1.0 - max(dot(N, V), 0.0), 4.6);
        vec3 skyRefl = mix(vec3(0.025, 0.045, 0.095), vec3(0.085, 0.135, 0.22), fresnel);
        vec3 col = mix(uDeepWaterColor, skyRefl, 0.24 + 0.55 * fresnel);

        // Restrained warm-ivory moon reflection path across dark rolling swells
        vec3 Lmoon = normalize(vec3(uMoonDir.x, max(uMoonDir.y, 0.16), uMoonDir.z));
        vec3 Hmoon = normalize(Lmoon + V);
        float specBroad = pow(max(dot(N, Hmoon), 0.0), 36.0);
        float specSharp = pow(max(dot(N, Hmoon), 0.0), 190.0);
        col += uMoonColor * (specBroad * 0.14 + specSharp * 0.48) * (0.30 + 0.70 * fresnel);

        // Subtle warm amber lighthouse reflection on distant left-mid water
        vec3 Llight = normalize(uLighthouseDir);
        vec3 Hlight = normalize(Llight + V);
        float lightSpec = pow(max(dot(N, Hlight), 0.0), 80.0);
        float lightDistMask = smoothstep(25.0, 100.0, camDist) * smoothstep(230.0, 115.0, camDist);
        col += uAmberColor * lightSpec * 0.24 * lightDistMask;

        // Subtle wave crest texture
        float crest = smoothstep(0.20, 0.65, vWaveH) * r0;
        col += vec3(0.04, 0.065, 0.115) * crest * 0.35 * detailFade;

        // Seamless distant sea haze dissolving into horizon (no clipped horizon line!)
        float haze = 1.0 - exp(-pow(camDist * 0.0072, 1.65));
        col = mix(col, uHorizonColor, clamp(haze, 0.0, 0.96));

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}
