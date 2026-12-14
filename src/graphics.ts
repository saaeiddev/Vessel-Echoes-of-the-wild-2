import * as THREE from 'three';

/**
 * Generates a soft radial Gaussian glow orb CanvasTexture so particles
 * (Echo trail, fireflies, pollen motes, waterfall mist) render as luminous orbs
 * instead of hard-edged squares.
 */
export function createSoftGlowTexture(
  innerRgba = 'rgba(255, 255, 255, 1.0)',
  midRgba = 'rgba(140, 255, 240, 0.55)',
  outerRgba = 'rgba(80, 235, 215, 0.0)'
): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, innerRgba);
  grad.addColorStop(0.28, midRgba);
  grad.addColorStop(0.68, outerRgba);
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedural gradient sky dome with warm golden-hour horizon haze, deep azure zenith,
 * glowing sun disc + Mie corona, and subtle drifting stylized clouds.
 */
export function createProceduralSkyDome(sunDir: THREE.Vector3): {
  mesh: THREE.Mesh;
  uniforms: { uTime: { value: number }; uSunDir: { value: THREE.Vector3 } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uZenithColor: { value: new THREE.Color(0x1f6aa8) },
    uMidSkyColor: { value: new THREE.Color(0x5fa9d6) },
    uHorizonColor: { value: new THREE.Color(0xd7e8d8) },
    uWarmHorizonColor: { value: new THREE.Color(0xf7dfb4) },
    uSunColor: { value: new THREE.Color(0xfff5d6) },
  };

  const skyMat = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uWarmHorizonColor;
      uniform vec3 uSunColor;
      varying vec3 vWorldDir;

      // Lightweight smooth value noise for stylized drifting clouds
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbmClouds(vec2 p) {
        float v = 0.0;
        float a = 0.52;
        mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
        for (int i = 0; i < 4; i++) {
          v += a * noise2D(p);
          p = rot * p * 2.05 + vec2(3.1, 1.7);
          a *= 0.48;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, 0.0, 1.0);

        // Multi-band atmospheric gradient (warm horizon haze -> cerulean -> deep azure zenith)
        float sunDot = max(dot(dir, normalize(uSunDir)), 0.0);
        vec3 horiz = mix(uHorizonColor, uWarmHorizonColor, pow(sunDot, 2.2) * 0.68);
        vec3 sky = mix(horiz, uMidSkyColor, smoothstep(0.0, 0.28, h));
        sky = mix(sky, uZenithColor, smoothstep(0.24, 0.85, h));

        // Below-horizon soft bounce tint matching fog
        if (dir.y < 0.0) {
          sky = mix(horiz, vec3(0.70, 0.82, 0.78), clamp(-dir.y * 4.0, 0.0, 1.0));
        }

        // Subtle stylized drifting clouds projected onto upper sky plane
        if (dir.y > 0.03) {
          vec2 cloudUV = dir.xz / (dir.y + 0.16) * 0.95;
          cloudUV += vec2(uTime * 0.011, uTime * 0.004);
          float c1 = fbmClouds(cloudUV);
          float c2 = fbmClouds(cloudUV * 1.9 - vec2(uTime * 0.007, 0.0));
          float cloudMask = smoothstep(0.49, 0.76, c1 * 0.72 + c2 * 0.32);
          // Fade clouds gently near horizon so they blend cleanly into haze
          float horizonFade = smoothstep(0.03, 0.22, dir.y) * smoothstep(0.95, 0.55, dir.y);
          cloudMask *= horizonFade * 0.62;

          // Warm golden sunlit cloud rim vs soft cool cloud shadow
          vec3 cloudShadow = vec3(0.84, 0.90, 0.94);
          vec3 cloudLit = mix(vec3(1.0, 0.98, 0.94), uSunColor, pow(sunDot, 3.0) * 0.55);
          vec3 cloudCol = mix(cloudShadow, cloudLit, smoothstep(0.42, 0.78, c1));
          sky = mix(sky, cloudCol, cloudMask);
        }

        // Glowing sun disc + soft Mie atmospheric halo
        float sunHalo = pow(sunDot, 10.0) * 0.34 + pow(sunDot, 64.0) * 0.55;
        float sunDisc = smoothstep(0.9965, 0.9990, sunDot) * 1.45;
        sky += uSunColor * (sunHalo + sunDisc);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(210, 32, 20), skyMat);
  mesh.renderOrder = -10;
  return { mesh, uniforms };
}

/**
 * Animated turquoise river shader with multi-layered procedural ripple normals,
 * Fresnel reflection, golden sun specular glints, depth tinting, shoreline foam,
 * and exponential distance fog matching the scene.
 */
export function createAnimatedWaterMaterial(
  sunDir: THREE.Vector3,
  fogColor: THREE.Color,
  fogDensity: number
): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number }; uSunDir: { value: THREE.Vector3 } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uSunDir: { value: sunDir.clone().normalize() },
    uDeepColor: { value: new THREE.Color(0x0d6c72) },
    uShallowColor: { value: new THREE.Color(0x3ad1c7) },
    uSkyReflectColor: { value: new THREE.Color(0x9ce2ea) },
    uSunColor: { value: new THREE.Color(0xfff1cc) },
    uFoamColor: { value: new THREE.Color(0xe9fffa) },
    uFogColor: { value: fogColor.clone() },
    uFogDensity: { value: fogDensity },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying float vFogDepth;

      void main() {
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        // Gentle vertex wave undulation along the river flow
        float w1 = sin(worldPos.x * 0.55 + uTime * 1.9 + worldPos.z * 0.35) * 0.035;
        float w2 = cos(worldPos.x * 0.95 - uTime * 1.4 - worldPos.z * 0.65) * 0.022;
        worldPos.y += w1 + w2;

        vWorldPos = worldPos.xyz;
        vec4 mvPos = viewMatrix * worldPos;
        vFogDepth = -mvPos.z;
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uDeepColor;
      uniform vec3 uShallowColor;
      uniform vec3 uSkyReflectColor;
      uniform vec3 uSunColor;
      uniform vec3 uFoamColor;
      uniform vec3 uFogColor;
      uniform float uFogDensity;

      varying vec3 vWorldPos;
      varying float vFogDepth;

      // Analytical multi-wave ripple height for crisp normal perturbation
      float rippleHeight(vec2 p, float t) {
        float h = 0.0;
        h += sin(p.x * 1.45 + p.y * 0.85 + t * 2.1) * 0.35;
        h += sin(p.x * 2.60 - p.y * 1.75 + t * 2.8) * 0.22;
        h += cos(p.x * 4.10 + p.y * 3.40 - t * 3.3) * 0.12;
        h += sin(p.x * 6.80 - p.y * 5.20 + t * 4.1) * 0.06;
        return h;
      }

      void main() {
        // Compute perturbed water surface normal via finite differences
        vec2 uv = vWorldPos.xz;
        float eps = 0.08;
        float hC = rippleHeight(uv, uTime);
        float hX = rippleHeight(uv + vec2(eps, 0.0), uTime);
        float hZ = rippleHeight(uv + vec2(0.0, eps), uTime);
        vec3 N = normalize(vec3((hC - hX) * 0.65, 1.0, (hC - hZ) * 0.65));

        vec3 V = normalize(cameraPosition - vWorldPos);
        vec3 L = normalize(uSunDir);

        // Analytical river channel center matches world.ts: riverZ = -22 + sin(x * 0.08) * 3.5
        float riverCenterZ = -22.0 + sin(vWorldPos.x * 0.08) * 3.5;
        float distFromCenter = abs(vWorldPos.z - riverCenterZ);
        float bankFactor = clamp(distFromCenter / 4.4, 0.0, 1.0);

        // Depth tint: deep emerald-turquoise in center, bright sunlit aquamarine near banks
        vec3 waterCol = mix(uDeepColor, uShallowColor, smoothstep(0.2, 0.95, bankFactor));

        // Subtle animated caustic shimmer in shallow/mid water
        float caustic = sin(uv.x * 2.3 + uTime * 2.0 + sin(uv.y * 2.1 - uTime * 1.4)) * 0.5 + 0.5;
        waterCol += vec3(0.05, 0.13, 0.12) * caustic * (0.45 + 0.55 * bankFactor);

        // Schlick Fresnel sky reflection
        float NdotV = max(dot(N, V), 0.0);
        float fresnel = 0.06 + 0.94 * pow(1.0 - NdotV, 3.6);
        waterCol = mix(waterCol, uSkyReflectColor, fresnel * 0.62);

        // Crisp golden sun specular glints + broader warm sheen
        vec3 H = normalize(L + V);
        float specTight = pow(max(dot(N, H), 0.0), 110.0) * 1.65;
        float specBroad = pow(max(dot(N, H), 0.0), 22.0) * 0.28;
        waterCol += uSunColor * (specTight + specBroad);

        // Delicate organic shoreline edge foam & waterfall splash foam near (-24, -22)
        float foamNoise = sin(uv.x * 1.9 + uv.y * 1.3 + uTime * 1.6) * 0.5 + 0.5;
        float foamEdge = smoothstep(0.82, 0.98, bankFactor) * (0.55 + 0.45 * foamNoise);

        float wfDist = length(vWorldPos.xz - vec2(-23.8, -22.0));
        float wfFoam = smoothstep(4.6, 0.9, wfDist) * (0.50 + 0.50 * sin(wfDist * 4.0 - uTime * 4.5));

        float totalFoam = clamp(foamEdge * 0.46 + wfFoam * 0.80, 0.0, 1.0);
        waterCol = mix(waterCol, uFoamColor, totalFoam);

        // Exponential distance fog matching scene.fog
        float fogFactor = 1.0 - exp(-uFogDensity * uFogDensity * vFogDepth * vFogDepth);
        waterCol = mix(waterCol, uFogColor, clamp(fogFactor, 0.0, 1.0));

        float alpha = mix(0.84, 0.96, clamp(fresnel * 0.5 + totalFoam * 0.6, 0.0, 1.0));
        gl_FragColor = vec4(waterCol, alpha);
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Animated cascading waterfall sheet material with scrolling foam streaks & soft edges.
 */
export function createWaterfallMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number } };
} {
  const uniforms = {
    uTime: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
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
        // Horizontal soft edge fade
        float edgeFade = smoothstep(0.0, 0.22, vUv.x) * smoothstep(1.0, 0.78, vUv.x);
        float topBottom = smoothstep(0.0, 0.10, vUv.y) * smoothstep(1.0, 0.90, vUv.y);

        // Scrolling waterfall foam ribbons
        float flow1 = sin(vUv.x * 18.0 + sin(vUv.y * 8.0 + uTime * 5.2)) * 0.5 + 0.5;
        float flow2 = sin(vUv.x * 32.0 - uTime * 1.5 + vUv.y * 14.0 + uTime * 7.5) * 0.5 + 0.5;
        float foam = smoothstep(0.35, 0.85, flow1 * 0.6 + flow2 * 0.4);
        float splashBottom = smoothstep(0.28, 0.0, vUv.y);

        vec3 col = mix(vec3(0.32, 0.86, 0.84), vec3(0.92, 1.0, 0.99), clamp(foam * 0.65 + splashBottom * 0.5, 0.0, 1.0));
        float alpha = edgeFade * topBottom * (0.48 + 0.36 * foam + 0.2 * splashBottom);
        gl_FragColor = vec4(col, alpha);
      }
    `,
  });
  return { material, uniforms };
}

/**
 * Enhances a MeshStandardMaterial for terrain to eliminate distant grass texture tiling
 * by blending a second rotated macro-scale UV sample with smooth low-frequency variation.
 */
export function applyAntiTilingTerrainShader(mat: THREE.MeshStandardMaterial): void {
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vTerrainWorldPos;`
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
          // Primary detail sample + rotated macro sample to break up periodic tiling on distant hills
          vec4 texNear = texture2D(map, vMapUv);
          mat2 rotMat = mat2(0.7986, -0.6018, 0.6018, 0.7986);
          vec2 macroUv = rotMat * (vMapUv * 0.33) + vec2(0.37, 0.71);
          vec4 texMacro = texture2D(map, macroUv);

          // Smooth organic world-space blend mask + gentle hill/slope macro color variation
          float macroWave = sin(vTerrainWorldPos.x * 0.075) * cos(vTerrainWorldPos.z * 0.075)
                          + 0.5 * sin((vTerrainWorldPos.x + vTerrainWorldPos.z) * 0.14);
          float blendMask = smoothstep(-0.7, 0.85, macroWave) * 0.52;

          // Fade more toward macro texture at distance so far hillsides look velvety & natural
          float camDist = length(cameraPosition - vTerrainWorldPos);
          float distMix = smoothstep(22.0, 72.0, camDist) * 0.45;
          vec4 sampledDiffuseColor = mix(texNear, texMacro, clamp(blendMask + distMix, 0.0, 0.78));

          // Subtle organic sunlight/moss dapple across slopes
          float dapple = 0.92 + 0.14 * (sin(vTerrainWorldPos.x * 0.11 + vTerrainWorldPos.z * 0.09) * 0.5 + 0.5);
          sampledDiffuseColor.rgb *= dapple;

          diffuseColor *= sampledDiffuseColor;
        #endif`
      );
  };
  mat.customProgramCacheKey = () => 'valley-anti-tiling-terrain-v1';
}

/**
 * Generates a lightweight PMREM environment cubemap from the procedural sunlit valley sky
 * and emerald ground bounce so metallic, clearcoat, glass, and glossy PBR materials
 * reflect realistic golden-hour sky & forest highlights.
 */
export function createValleyEnvironmentMap(
  renderer: THREE.WebGLRenderer,
  sunDir: THREE.Vector3
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  const sky = createProceduralSkyDome(sunDir);
  sky.mesh.scale.setScalar(0.12);
  envScene.add(sky.mesh);

  // Lush emerald-moss ground bounce disc for realistic lower-hemisphere reflections
  const groundMat = new THREE.MeshBasicMaterial({ color: 0x2c4e30, side: THREE.DoubleSide });
  const ground = new THREE.Mesh(new THREE.CircleGeometry(28, 24), groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -3.0;
  envScene.add(ground);

  const renderTarget = pmrem.fromScene(envScene, 0.03);
  sky.mesh.geometry.dispose();
  (sky.mesh.material as THREE.Material).dispose();
  ground.geometry.dispose();
  groundMat.dispose();
  pmrem.dispose();

  return renderTarget.texture;
}

/**
 * Organic pulsing plasma + Fresnel shader for The Echo's luminous spiritual core.
 */
export function createEchoCoreMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number }; uIntensity: { value: number } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vLocalPos = position;
        // Gentle organic liquid-light breathing displacement
        float n = sin(position.x * 7.5 + uTime * 3.2)
                * cos(position.y * 7.5 - uTime * 2.7)
                * sin(position.z * 7.5 + uTime * 2.4);
        vec3 displaced = position + normal * (n * 0.018);

        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vLocalPos;

      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(vViewDir);
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = pow(1.0 - ndotv, 2.2);

        // Swirling internal spiritual plasma filaments
        float swirl = sin(vLocalPos.x * 11.0 + uTime * 2.8 + sin(vLocalPos.y * 9.0 - uTime * 2.1)) * 0.5 + 0.5;
        float swirl2 = cos(vLocalPos.z * 13.0 - uTime * 3.1 + vLocalPos.y * 8.0) * 0.5 + 0.5;
        float plasma = swirl * 0.6 + swirl2 * 0.4;

        vec3 hotCore = vec3(0.95, 1.0, 0.99);
        vec3 aquaMid = vec3(0.32, 0.96, 0.89);
        vec3 goldRim = vec3(1.0, 0.88, 0.55);

        vec3 col = mix(aquaMid, hotCore, pow(ndotv, 1.2) * (0.65 + 0.35 * plasma));
        col = mix(col, goldRim, fresnel * (0.45 + 0.40 * swirl));
        col *= (1.28 + 0.32 * fresnel + 0.15 * plasma) * uIntensity;

        gl_FragColor = vec4(col, 0.96);
      }
    `,
    transparent: true,
    depthWrite: true,
  });
  return { material, uniforms };
}

/**
 * Translucent Fresnel aura shell for The Echo — transparent center, luminous turquoise-gold rim.
 */
export function createEchoAuraMaterial(): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number }; uIntensity: { value: number } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        vPos = position;
        float ripple = sin(position.y * 6.0 + uTime * 2.6) * cos(position.x * 5.0 - uTime * 2.1) * 0.016;
        vec3 displaced = position + normal * ripple;
        vec4 worldPos = modelMatrix * vec4(displaced, 1.0);
        vNormal = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      varying vec3 vNormal;
      varying vec3 vViewDir;
      varying vec3 vPos;
      void main() {
        float ndotv = clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0);
        float rim = pow(1.0 - ndotv, 2.6);
        float wisp = 0.65 + 0.35 * sin(vPos.x * 8.0 + vPos.y * 6.0 - uTime * 3.4);
        vec3 col = mix(vec3(0.28, 0.95, 0.88), vec3(0.98, 0.87, 0.56), pow(rim, 1.8) * 0.55);
        float alpha = rim * wisp * 0.68 * uIntensity;
        gl_FragColor = vec4(col * 1.15, alpha);
      }
    `,
  });
  return { material, uniforms };
}

/**
 * Flowing orbital energy wisp ribbon shader for The Echo's rings.
 */
export function createEchoWispRingMaterial(colorAHex: number, colorBHex: number): {
  material: THREE.ShaderMaterial;
  uniforms: { uTime: { value: number }; uIntensity: { value: number } };
} {
  const uniforms = {
    uTime: { value: 0 },
    uIntensity: { value: 1.0 },
    uColorA: { value: new THREE.Color(colorAHex) },
    uColorB: { value: new THREE.Color(colorBHex) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uIntensity;
      uniform vec3 uColorA;
      uniform vec3 uColorB;
      varying vec2 vUv;
      void main() {
        // Two flowing luminous energy streaks racing along the ring circumference
        float flow1 = pow(0.5 + 0.5 * sin(vUv.x * 6.2831853 - uTime * 3.2), 2.4);
        float flow2 = pow(0.5 + 0.5 * sin(vUv.x * 12.56637 + uTime * 2.1), 3.0) * 0.55;
        float energy = clamp(0.14 + flow1 * 0.82 + flow2, 0.0, 1.0);
        vec3 col = mix(uColorA, uColorB, flow1);
        gl_FragColor = vec4(col * (1.15 + 0.5 * flow1), energy * 0.78 * uIntensity);
      }
    `,
  });
  return { material, uniforms };
}

/**
 * Radial spinning propeller motion-blur disc texture with subtle amber safety tip ring.
 */
export function createRotorBlurTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const half = size * 0.5;

  // Soft translucent grey-carbon motion blur sweep
  const grad = ctx.createRadialGradient(half, half, 4, half, half, half);
  grad.addColorStop(0.0, 'rgba(30, 36, 40, 0.05)');
  grad.addColorStop(0.28, 'rgba(42, 48, 54, 0.24)');
  grad.addColorStop(0.76, 'rgba(55, 62, 70, 0.30)');
  grad.addColorStop(0.84, 'rgba(248, 172, 42, 0.58)');
  grad.addColorStop(0.93, 'rgba(110, 245, 232, 0.34)');
  grad.addColorStop(1.0, 'rgba(110, 245, 232, 0.0)');

  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(half, half, half, 0, Math.PI * 2);
  ctx.fill();

  // Subtle twin-blade directional blur streaks
  ctx.save();
  ctx.translate(half, half);
  for (let i = 0; i < 2; i++) {
    ctx.rotate(Math.PI);
    const streak = ctx.createLinearGradient(0, -10, 0, 10);
    streak.addColorStop(0, 'rgba(255,255,255,0)');
    streak.addColorStop(0.5, 'rgba(210,240,255,0.22)');
    streak.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = streak;
    ctx.fillRect(6, -10, half - 10, 20);
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

