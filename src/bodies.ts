import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createDefaultPose, type VehiclePoseState } from './controllers';
import {
  createEchoAuraMaterial,
  createEchoCoreMaterial,
  createEchoWispRingMaterial,
  createRotorBlurTexture,
  createSoftGlowTexture,
} from './graphics';
import type { BodyConfig, BodySpecies, HostSpecies } from './types';

export const BODY_CONFIGS: Record<BodySpecies, BodyConfig> = {
  echo: {
    id: 'echo',
    name: 'The Echo',
    speciesTag: 'Spiritual Form',
    category: 'spirit',
    moveSpeed: 7.2,
    sprintSpeed: 11.2,
    accel: 18,
    turnSpeed: 12,
    jumpVelocity: 6.5,
    gravity: 11,
    radius: 0.42,
    height: 1.45,
    canFloat: true,
    cameraDistance: 4.8,
    cameraMinDist: 2.8,
    cameraMaxDist: 8.0,
    cameraHeight: 1.5,
    cameraFov: 60,
    stepInterval: 0.5,
    abilityName: 'Spirit Pulse',
    abilityDesc: 'Sense nearby living & mechanical vessels',
    abilityCooldown: 2.5,
    iconSvg: `<svg viewBox="0 0 32 32"><polygon points="16,3 25,16 16,29 7,16"/><circle cx="16" cy="16" r="4" fill="currentColor"/></svg>`,
  },
  fox: {
    id: 'fox',
    name: 'Wild Fox',
    speciesTag: 'Agile Animal Vessel',
    category: 'biological',
    moveSpeed: 8.6,
    sprintSpeed: 13.8,
    accel: 26,
    turnSpeed: 14,
    jumpVelocity: 9.8,
    gravity: 21,
    radius: 0.36,
    height: 0.85,
    canFloat: false,
    cameraDistance: 4.4,
    cameraMinDist: 2.6,
    cameraMaxDist: 7.5,
    cameraHeight: 1.15,
    cameraFov: 64,
    stepInterval: 0.24,
    abilityName: 'Scent Vision & Dash',
    abilityDesc: 'Reveal hidden trails & lunge forward',
    abilityCooldown: 2.2,
    iconSvg: `<svg viewBox="0 0 32 32"><path d="M6 7 L12 13 L20 13 L26 7 L24 20 L16 26 L8 20 Z"/><circle cx="12" cy="18" r="1.2" fill="currentColor"/><circle cx="20" cy="18" r="1.2" fill="currentColor"/></svg>`,
  },
  human: {
    id: 'human',
    name: 'Human Scout',
    speciesTag: 'Explorer Vessel',
    category: 'biological',
    moveSpeed: 5.4,
    sprintSpeed: 8.6,
    accel: 16,
    turnSpeed: 10,
    jumpVelocity: 7.8,
    gravity: 20,
    radius: 0.44,
    height: 1.8,
    canFloat: false,
    cameraDistance: 5.8,
    cameraMinDist: 3.4,
    cameraMaxDist: 9.5,
    cameraHeight: 1.75,
    cameraFov: 58,
    stepInterval: 0.38,
    abilityName: 'Ancient Resonance',
    abilityDesc: 'Operate runes, switches & mechanisms',
    abilityCooldown: 1.2,
    iconSvg: `<svg viewBox="0 0 32 32"><circle cx="16" cy="8" r="4"/><path d="M9 28 L11 16 L21 16 L23 28"/><line x1="11" y1="18" x2="6" y2="24"/><line x1="21" y1="18" x2="26" y2="24"/></svg>`,
  },
  stoneback: {
    id: 'stoneback',
    name: 'Ancient Stoneback',
    speciesTag: 'Mythical Guardian Vessel',
    category: 'biological',
    moveSpeed: 3.9,
    sprintSpeed: 5.8,
    accel: 7.5,
    turnSpeed: 4.5,
    jumpVelocity: 5.4,
    gravity: 24,
    radius: 1.05,
    height: 2.45,
    canFloat: false,
    cameraDistance: 8.8,
    cameraMinDist: 5.5,
    cameraMaxDist: 13.5,
    cameraHeight: 2.55,
    cameraFov: 62,
    stepInterval: 0.56,
    abilityName: 'Seismic Smash',
    abilityDesc: 'Shatter cracked stone & shake the earth',
    abilityCooldown: 1.8,
    iconSvg: `<svg viewBox="0 0 32 32"><polygon points="6,24 9,10 16,6 23,10 26,24"/><path d="M12 16 L16 12 L20 16 L16 21 Z" fill="currentColor"/></svg>`,
  },
  car: {
    id: 'car',
    name: 'Valley Rover',
    speciesTag: 'Automobile Vessel',
    category: 'mechanical',
    moveSpeed: 19.5,
    sprintSpeed: 25.5,
    accel: 10.5,
    turnSpeed: 3.2,
    jumpVelocity: 0,
    gravity: 22,
    radius: 1.32,
    height: 1.75,
    canFloat: false,
    cameraDistance: 7.4,
    cameraMinDist: 4.8,
    cameraMaxDist: 12.0,
    cameraHeight: 2.15,
    cameraFov: 64,
    stepInterval: 1.0,
    abilityName: 'High-Beam Pulse',
    abilityDesc: 'Toggle expedition beams & turbo surge',
    abilityCooldown: 2.0,
    iconSvg: `<svg viewBox="0 0 32 32"><path d="M5 19 L7 12 L11 9 L21 9 L25 12 L27 19 L27 23 L5 23 Z"/><circle cx="10" cy="23" r="3" fill="currentColor"/><circle cx="22" cy="23" r="3" fill="currentColor"/><line x1="9" y1="14" x2="23" y2="14"/></svg>`,
  },
  motorcycle: {
    id: 'motorcycle',
    name: 'Trail Scrambler',
    speciesTag: 'Motorcycle Vessel',
    category: 'mechanical',
    moveSpeed: 23.0,
    sprintSpeed: 30.0,
    accel: 14.2,
    turnSpeed: 4.5,
    jumpVelocity: 0,
    gravity: 22,
    radius: 0.62,
    height: 1.35,
    canFloat: false,
    cameraDistance: 5.4,
    cameraMinDist: 3.5,
    cameraMaxDist: 9.0,
    cameraHeight: 1.55,
    cameraFov: 66,
    stepInterval: 1.0,
    abilityName: 'Overdrive Surge',
    abilityDesc: 'Burst acceleration & high-beam flash',
    abilityCooldown: 2.2,
    iconSvg: `<svg viewBox="0 0 32 32"><circle cx="8" cy="22" r="4.2"/><circle cx="24" cy="22" r="4.2"/><path d="M8 22 L14 13 L21 13 L24 22"/><path d="M19 10 L23 10 L21 13"/></svg>`,
  },
  drone: {
    id: 'drone',
    name: 'Survey Quadcopter',
    speciesTag: 'Aerial Mechanical Vessel',
    category: 'aerial_mechanical',
    moveSpeed: 12.0,
    sprintSpeed: 17.5,
    accel: 8.0,
    turnSpeed: 9.0,
    jumpVelocity: 0,
    gravity: 0,
    radius: 0.58,
    height: 0.42,
    canFloat: true,
    cameraDistance: 4.2,
    cameraMinDist: 2.2,
    cameraMaxDist: 7.5,
    cameraHeight: 0.85,
    cameraFov: 62,
    stepInterval: 1.0,
    abilityName: 'Aerial Vision',
    abilityDesc: 'Scan valley clues, paths & vessels from above',
    abilityCooldown: 3.0,
    iconSvg: `<svg viewBox="0 0 32 32"><circle cx="8" cy="9" r="3.5"/><circle cx="24" cy="9" r="3.5"/><circle cx="8" cy="23" r="3.5"/><circle cx="24" cy="23" r="3.5"/><line x1="10.5" y1="11.5" x2="21.5" y2="20.5"/><line x1="21.5" y1="11.5" x2="10.5" y2="20.5"/><circle cx="16" cy="16" r="3" fill="currentColor"/></svg>`,
  },
  bird: {
    id: 'bird',
    name: 'Golden Falcon',
    speciesTag: 'Avian Flying Vessel',
    category: 'aerial_biological',
    moveSpeed: 16.5,
    sprintSpeed: 24.0,
    accel: 6.0,
    turnSpeed: 3.5,
    jumpVelocity: 6.5,
    gravity: 6.5,
    radius: 0.45,
    height: 0.55,
    canFloat: true,
    cameraDistance: 4.9,
    cameraMinDist: 3.0,
    cameraMaxDist: 8.5,
    cameraHeight: 1.05,
    cameraFov: 68,
    stepInterval: 1.0,
    abilityName: 'Eagle Vision',
    abilityDesc: 'Highlight distant paths, ruins & all vessels',
    abilityCooldown: 3.0,
    iconSvg: `<svg viewBox="0 0 32 32"><path d="M3 14 Q10 6 16 14 Q22 6 29 14 Q22 16 16 25 Q10 16 3 14 Z"/><circle cx="16" cy="14" r="2" fill="currentColor"/></svg>`,
  },
};

export interface HostJoints {
  body?: THREE.Object3D;
  hips?: THREE.Object3D;
  torso?: THREE.Object3D;
  head?: THREE.Object3D;
  tail?: THREE.Object3D;
  ear_l?: THREE.Object3D;
  ear_r?: THREE.Object3D;
  leg_fl?: THREE.Object3D;
  leg_fr?: THREE.Object3D;
  leg_bl?: THREE.Object3D;
  leg_br?: THREE.Object3D;
  arm_l?: THREE.Object3D;
  arm_r?: THREE.Object3D;
  leg_l?: THREE.Object3D;
  leg_r?: THREE.Object3D;
  eye_l?: THREE.Object3D;
  eye_r?: THREE.Object3D;
  rune_plates?: THREE.Object3D;
  // Mechanical & Avian joints
  chassis?: THREE.Object3D;
  steering_wheel?: THREE.Object3D;
  handlebars?: THREE.Object3D;
  wheel_fl?: THREE.Object3D;
  wheel_fr?: THREE.Object3D;
  wheel_bl?: THREE.Object3D;
  wheel_br?: THREE.Object3D;
  wheel_f?: THREE.Object3D;
  wheel_r?: THREE.Object3D;
  headlights?: THREE.Object3D;
  brakelights?: THREE.Object3D;
  camera_gimbal?: THREE.Object3D;
  rotor_fl?: THREE.Object3D;
  rotor_fr?: THREE.Object3D;
  rotor_bl?: THREE.Object3D;
  rotor_br?: THREE.Object3D;
  status_led?: THREE.Object3D;
  wing_l?: THREE.Object3D;
  wing_r?: THREE.Object3D;
}

/**
 * The Echo: luminous floating spiritual consciousness with organic Fresnel plasma core,
 * inner crystalline seed, layered Fresnel aura shell, flowing energy wisp ribbons,
 * orbiting spirit motes, point light, and smooth tapered particle trail.
 */
export class EchoVisual {
  public readonly group = new THREE.Group();
  private bodyRig = new THREE.Group();
  private core: THREE.Mesh;
  private coreUniforms: { uTime: { value: number }; uIntensity: { value: number } };
  private innerSeed: THREE.Mesh;
  private outerShell: THREE.Mesh;
  private auraUniforms: { uTime: { value: number }; uIntensity: { value: number } };
  private auraSprite: THREE.Sprite;
  private ring1: THREE.Mesh;
  private ring2: THREE.Mesh;
  private ring3: THREE.Mesh;
  private ringUniforms: Array<{ uTime: { value: number }; uIntensity: { value: number } }> = [];
  private orbitMotes: THREE.Sprite[] = [];
  private light: THREE.PointLight;
  private trailPoints: THREE.Points;
  private trailPositions: Float32Array;
  private trailCount = 64;
  private history: THREE.Vector3[] = [];
  private time = 0;

  constructor(scene: THREE.Scene) {
    this.group.add(this.bodyRig);

    // 1. Inner rotating crystalline energy seed suspended inside the plasma core
    const seedGeo = new THREE.OctahedronGeometry(0.115, 0);
    const seedMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.innerSeed = new THREE.Mesh(seedGeo, seedMat);
    this.bodyRig.add(this.innerSeed);

    // 2. Organic liquid-light Fresnel plasma core
    const coreGeo = new THREE.IcosahedronGeometry(0.24, 4);
    const coreFx = createEchoCoreMaterial();
    this.coreUniforms = coreFx.uniforms;
    this.core = new THREE.Mesh(coreGeo, coreFx.material);
    this.bodyRig.add(this.core);

    // 3. Translucent Fresnel aura shell (clear center, luminous turquoise-gold grazing rim)
    const shellGeo = new THREE.SphereGeometry(0.46, 28, 20);
    const auraFx = createEchoAuraMaterial();
    this.auraUniforms = auraFx.uniforms;
    this.outerShell = new THREE.Mesh(shellGeo, auraFx.material);
    this.bodyRig.add(this.outerShell);

    // 4. Soft volumetric glow halo sprite
    const auraTex = createSoftGlowTexture(
      'rgba(235, 255, 252, 0.92)',
      'rgba(94, 245, 228, 0.36)',
      'rgba(80, 225, 210, 0.0)'
    );
    const auraMat = new THREE.SpriteMaterial({
      map: auraTex,
      color: 0x9efdf2,
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.auraSprite = new THREE.Sprite(auraMat);
    this.auraSprite.scale.set(1.75, 1.75, 1.0);
    this.bodyRig.add(this.auraSprite);

    // 5. Three layered flowing orbital energy wisp ribbons
    const ringGeo1 = new THREE.TorusGeometry(0.56, 0.014, 8, 56);
    const ringGeo2 = new THREE.TorusGeometry(0.45, 0.011, 8, 48);
    const ringGeo3 = new THREE.TorusGeometry(0.66, 0.008, 6, 56);
    const rFx1 = createEchoWispRingMaterial(0x52f5e2, 0xffe69c);
    const rFx2 = createEchoWispRingMaterial(0x8ffcf0, 0x62d9f7);
    const rFx3 = createEchoWispRingMaterial(0xffe08a, 0x5ef2df);
    this.ringUniforms.push(rFx1.uniforms, rFx2.uniforms, rFx3.uniforms);

    this.ring1 = new THREE.Mesh(ringGeo1, rFx1.material);
    this.ring2 = new THREE.Mesh(ringGeo2, rFx2.material);
    this.ring3 = new THREE.Mesh(ringGeo3, rFx3.material);
    this.bodyRig.add(this.ring1, this.ring2, this.ring3);

    // 6. Four delicate orbiting spirit-mote sparks weaving around The Echo
    const moteTex = createSoftGlowTexture(
      'rgba(255, 255, 255, 1.0)',
      'rgba(255, 232, 158, 0.72)',
      'rgba(94, 242, 223, 0.0)'
    );
    for (let i = 0; i < 4; i++) {
      const moteMat = new THREE.SpriteMaterial({
        map: moteTex,
        color: i % 2 === 0 ? 0xaefcf4 : 0xffe6a0,
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mote = new THREE.Sprite(moteMat);
      mote.scale.setScalar(0.16 + (i % 2) * 0.05);
      this.orbitMotes.push(mote);
      this.bodyRig.add(mote);
    }

    this.light = new THREE.PointLight(0x66f5e3, 3.4, 12, 1.55);
    this.bodyRig.add(this.light);

    // 7. Smooth 64-particle tapered luminous stardust trail with per-particle size attenuation
    this.trailPositions = new Float32Array(this.trailCount * 3);
    const trailColors = new Float32Array(this.trailCount * 3);
    const trailSizes = new Float32Array(this.trailCount);
    const cNear = new THREE.Color(0xe6fffc);
    const cMid = new THREE.Color(0x58f4e2);
    const cFar = new THREE.Color(0xf2cb74);
    const tmpCol = new THREE.Color();

    for (let i = 0; i < this.trailCount; i++) {
      this.history.push(new THREE.Vector3(0, 2, 42));
      const t = i / (this.trailCount - 1);
      if (t < 0.42) {
        tmpCol.copy(cNear).lerp(cMid, t / 0.42);
      } else {
        tmpCol.copy(cMid).lerp(cFar, (t - 0.42) / 0.58);
      }
      const fade = Math.pow(1.0 - t, 1.45);
      trailColors[i * 3] = tmpCol.r * fade;
      trailColors[i * 3 + 1] = tmpCol.g * fade;
      trailColors[i * 3 + 2] = tmpCol.b * fade;
      trailSizes[i] = (0.48 * Math.pow(1.0 - t, 0.85) + 0.06);
    }

    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(this.trailPositions, 3));
    tGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
    tGeo.setAttribute('aSize', new THREE.BufferAttribute(trailSizes, 1));

    const trailTex = createSoftGlowTexture(
      'rgba(255, 255, 255, 1.0)',
      'rgba(130, 255, 240, 0.55)',
      'rgba(70, 220, 200, 0.0)'
    );
    const tMat = new THREE.ShaderMaterial({
      uniforms: {
        uMap: { value: trailTex },
        uOpacity: { value: 0.90 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        varying vec3 vColor;
        void main() {
          vColor = color;
          vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * (290.0 / max(1.0, -mvPos.z)), 2.0, 72.0);
          gl_Position = projectionMatrix * mvPos;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uMap;
        uniform float uOpacity;
        varying vec3 vColor;
        void main() {
          vec4 tex = texture2D(uMap, gl_PointCoord);
          if (tex.a < 0.01) discard;
          gl_FragColor = vec4(vColor * tex.rgb, tex.a * uOpacity);
        }
      `,
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.trailPoints = new THREE.Points(tGeo, tMat);
    this.trailPoints.frustumCulled = false;

    scene.add(this.group);
    scene.add(this.trailPoints);
  }

  public setVisible(visible: boolean): void {
    this.group.visible = visible;
    this.trailPoints.visible = visible;
  }

  public snapTrail(pos: THREE.Vector3): void {
    for (let i = 0; i < this.trailCount; i++) {
      this.history[i].copy(pos);
    }
  }

  public update(dt: number, worldPos: THREE.Vector3, intensity = 1.0): void {
    this.time += dt;
    this.group.position.copy(worldPos);
    const bob = Math.sin(this.time * 2.9) * 0.11;
    this.bodyRig.position.y = bob;

    const pulse = (1.0 + Math.sin(this.time * 4.2) * 0.065) * intensity;
    this.core.scale.setScalar(pulse);
    this.outerShell.scale.setScalar(pulse * 1.03);
    this.innerSeed.rotation.set(this.time * 1.8, this.time * 2.5, this.time * 1.1);
    this.innerSeed.scale.setScalar((0.92 + Math.sin(this.time * 5.6) * 0.12) * intensity);

    this.coreUniforms.uTime.value = this.time;
    this.coreUniforms.uIntensity.value = intensity;
    this.auraUniforms.uTime.value = this.time;
    this.auraUniforms.uIntensity.value = intensity;
    for (let i = 0; i < this.ringUniforms.length; i++) {
      this.ringUniforms[i].uTime.value = this.time * (1.0 + i * 0.25);
      this.ringUniforms[i].uIntensity.value = intensity;
    }

    const auraScale = (1.68 + Math.sin(this.time * 3.6) * 0.14) * intensity;
    this.auraSprite.scale.set(auraScale, auraScale, 1.0);

    this.ring1.rotation.set(this.time * 1.25, this.time * 1.75, 0.45);
    this.ring2.rotation.set(-this.time * 1.55, this.time * 1.1, 1.35);
    this.ring3.rotation.set(this.time * 0.85, -this.time * 1.35, -0.75);

    for (let i = 0; i < this.orbitMotes.length; i++) {
      const phase = this.time * (2.1 + i * 0.35) + i * (Math.PI * 0.5);
      const r = 0.52 + Math.sin(this.time * 1.8 + i) * 0.12;
      this.orbitMotes[i].position.set(
        Math.cos(phase) * r,
        Math.sin(phase * 1.4 + i) * 0.28,
        Math.sin(phase) * r
      );
    }

    this.light.intensity = 3.4 * intensity;

    // Smooth high-rate trail advection so fast movement never leaves gaps
    const followRate = Math.min(1, dt * 24);
    for (let i = this.trailCount - 1; i > 0; i--) {
      this.history[i].lerp(this.history[i - 1], followRate);
    }
    this.history[0].set(worldPos.x, worldPos.y + bob, worldPos.z);

    for (let i = 0; i < this.trailCount; i++) {
      const p = this.history[i];
      const frac = i / this.trailCount;
      const swirl = frac * 0.22;
      this.trailPositions[i * 3] = p.x + Math.sin(this.time * 3.4 + i * 0.42) * swirl;
      this.trailPositions[i * 3 + 1] = p.y + Math.cos(this.time * 2.9 + i * 0.36) * swirl * 0.55;
      this.trailPositions[i * 3 + 2] = p.z + Math.cos(this.time * 3.4 + i * 0.42) * swirl;
    }
    this.trailPoints.geometry.attributes.position.needsUpdate = true;
  }
}

/**
 * Possessable Vessel Entity — supports both living creatures (Fox, Human, Stoneback, Bird)
 * and mechanical vessels (Car, Motorcycle, Drone).
 */
export class HostEntity {
  public readonly species: HostSpecies;
  public readonly config: BodyConfig;
  public readonly root = new THREE.Group();
  public readonly position = new THREE.Vector3();
  public readonly velocity = new THREE.Vector3();
  public yaw = 0;
  public grounded = true;
  public isPossessed = false;
  public readonly pose: VehiclePoseState = createDefaultPose();

  // Animation & material state
  private joints: HostJoints = {};
  private animPhase = 0;
  private idleTime = 0;
  private abilityTimer = 0;
  private landSquash = 0;
  private eyeGlowTimer = 0;
  private lightFlashTimer = 0;
  private eyeMaterials: THREE.MeshStandardMaterial[] = [];
  private headlightMats: THREE.MeshStandardMaterial[] = [];
  private brakelightMats: THREE.MeshStandardMaterial[] = [];
  private runeMaterials: THREE.MeshStandardMaterial[] = [];
  private rotorBlurMats: THREE.MeshBasicMaterial[] = [];
  private prevRotorSpin = 0;
  private headlightBeam: THREE.PointLight | null = null;

  private static stonebackPbrMaps: {
    stoneMap: THREE.Texture;
    stoneNormal: THREE.Texture;
    stoneRough: THREE.Texture;
    mossMap: THREE.Texture;
    mossNormal: THREE.Texture;
    mossRough: THREE.Texture;
  } | null = null;

  private static getStonebackPbrMaps() {
    if (!HostEntity.stonebackPbrMaps) {
      const tl = new THREE.TextureLoader();
      const prep = (url: string, srgb: boolean, rep: number) => {
        const tex = tl.load(url);
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(rep, rep);
        if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
        return tex;
      };
      HostEntity.stonebackPbrMaps = {
        stoneMap: prep('assets/textures/ancient_stone.png', true, 1.8),
        stoneNormal: prep('assets/textures/ancient_stone_normal.png', false, 1.8),
        stoneRough: prep('assets/textures/ancient_stone_roughness.png', false, 1.8),
        mossMap: prep('assets/textures/grass_moss.png', true, 2.2),
        mossNormal: prep('assets/textures/grass_moss_normal.png', false, 2.2),
        mossRough: prep('assets/textures/grass_moss_roughness.png', false, 2.2),
      };
    }
    return HostEntity.stonebackPbrMaps;
  }

  // Target selection halo ring & aerial/eagle vision beacon
  private targetRing: THREE.Mesh;
  private auraLight: THREE.PointLight;
  private visionBeacon: THREE.Mesh;

  // Autonomous AI patrol state (for biological ground hosts & bird home)
  public readonly homePos = new THREE.Vector3();
  private patrolTarget = new THREE.Vector3();
  private patrolWait = 1.5;

  constructor(species: HostSpecies, spawnPos: THREE.Vector3) {
    this.species = species;
    this.config = BODY_CONFIGS[species];
    this.position.copy(spawnPos);
    this.homePos.copy(spawnPos);
    this.patrolTarget.copy(spawnPos);
    this.root.position.copy(spawnPos);

    // Subtle targeting ring under host/vessel
    const ringRadius = this.config.radius * 1.45 + 0.4;
    const ringGeo = new THREE.RingGeometry(ringRadius * 0.82, ringRadius, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x5ef2df,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.targetRing = new THREE.Mesh(ringGeo, ringMat);
    this.targetRing.position.y = 0.09;
    this.root.add(this.targetRing);

    this.auraLight = new THREE.PointLight(0x5ef2df, 0, 8, 1.6);
    this.auraLight.position.y = this.config.height * 0.65;
    this.root.add(this.auraLight);

    // Aerial Vision / Eagle Vision tall luminous highlight column
    const beaconGeo = new THREE.CylinderGeometry(0.18, 0.36, 18, 10, 1, true);
    const beaconMat = new THREE.MeshBasicMaterial({
      color: this.config.category.includes('mechanical') ? 0x5ef2df : 0xf5d46e,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.visionBeacon = new THREE.Mesh(beaconGeo, beaconMat);
    this.visionBeacon.position.y = 9.0;
    this.visionBeacon.visible = false;
    this.root.add(this.visionBeacon);

    // Forward headlight illumination for Car & Motorcycle
    if (species === 'car' || species === 'motorcycle') {
      this.headlightBeam = new THREE.PointLight(0xfff1c9, 0, 16, 1.5);
      this.headlightBeam.position.set(0, 0.9, species === 'car' ? -2.8 : -1.8);
      this.root.add(this.headlightBeam);
    }
  }

  public async loadModel(loader: GLTFLoader): Promise<void> {
    const fileMap: Record<HostSpecies, string> = {
      fox: 'assets/models/fox.glb',
      human: 'assets/models/human_scout.glb',
      stoneback: 'assets/models/stoneback.glb',
      car: 'assets/models/car.glb',
      motorcycle: 'assets/models/motorcycle.glb',
      drone: 'assets/models/drone.glb',
      bird: 'assets/models/bird.glb',
    };
    const gltf = await loader.loadAsync(fileMap[this.species]);
    const model = gltf.scene;

    const box = new THREE.Box3().setFromObject(model);
    if (Number.isFinite(box.min.y)) {
      model.position.y -= box.min.y;
    }

    const jointKeys: ReadonlySet<string> = new Set([
      'body', 'hips', 'torso', 'head', 'tail', 'ear_l', 'ear_r',
      'leg_fl', 'leg_fr', 'leg_bl', 'leg_br', 'arm_l', 'arm_r', 'leg_l', 'leg_r',
      'eye_l', 'eye_r', 'rune_plates',
      'chassis', 'steering_wheel', 'handlebars',
      'wheel_fl', 'wheel_fr', 'wheel_bl', 'wheel_br', 'wheel_f', 'wheel_r',
      'headlights', 'brakelights', 'camera_gimbal',
      'rotor_fl', 'rotor_fr', 'rotor_bl', 'rotor_br', 'status_led',
      'wing_l', 'wing_r',
    ]);

    const stoneMaps = this.species === 'stoneback' ? HostEntity.getStonebackPbrMaps() : null;

    model.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;

        const stdMat = mesh.material as THREE.MeshStandardMaterial | undefined;
        if (stdMat && stdMat.isMeshStandardMaterial) {
          const matName = stdMat.name || '';
          const nodeName = mesh.name;
          const parentName = mesh.parent?.name || '';

          // Tune environment reflection intensity per material class for stylized-realism PBR balance
          if (/Glass|Windscreen|Visor|Optics|Chrome|Gold|Brass|Paint|AeroShell|Rim|Eye|Nose/i.test(matName)) {
            stdMat.envMapIntensity = 1.35;
          } else if (/Leather|Carbon|Frame|Brake|Beak|Talon/i.test(matName)) {
            stdMat.envMapIntensity = 0.85;
          } else {
            stdMat.envMapIntensity = 0.42;
          }

          // Bind real cracked-granite & emerald-moss PBR maps on Stoneback
          if (stoneMaps) {
            if (matName.includes('StonebackGranite')) {
              stdMat.map = stoneMaps.stoneMap;
              stdMat.normalMap = stoneMaps.stoneNormal;
              stdMat.normalScale = new THREE.Vector2(1.05, 1.05);
              stdMat.roughnessMap = stoneMaps.stoneRough;
              stdMat.roughness = 0.92;
              stdMat.needsUpdate = true;
            } else if (matName.includes('StonebackMoss')) {
              stdMat.map = stoneMaps.mossMap;
              stdMat.normalMap = stoneMaps.mossNormal;
              stdMat.normalScale = new THREE.Vector2(0.85, 0.85);
              stdMat.roughnessMap = stoneMaps.mossRough;
              stdMat.roughness = 0.88;
              stdMat.needsUpdate = true;
            } else if (matName.includes('StonebackRune')) {
              const cloned = stdMat.clone();
              mesh.material = cloned;
              this.runeMaterials.push(cloned);
            }
          }

          if (
            nodeName === 'eye_l' || nodeName === 'eye_r' || nodeName === 'status_led' ||
            parentName === 'eye_l' || parentName === 'eye_r' || parentName === 'status_led'
          ) {
            const cloned = stdMat.clone();
            mesh.material = cloned;
            this.eyeMaterials.push(cloned);
          } else if (nodeName === 'headlights' || parentName === 'headlights') {
            const cloned = stdMat.clone();
            mesh.material = cloned;
            this.headlightMats.push(cloned);
          } else if (nodeName === 'brakelights' || parentName === 'brakelights') {
            const cloned = stdMat.clone();
            mesh.material = cloned;
            this.brakelightMats.push(cloned);
          }
        }
      }

      if (jointKeys.has(child.name)) {
        this.joints[child.name as keyof HostJoints] = child;
        if (child.name === 'wheel_fl' || child.name === 'wheel_fr') {
          child.rotation.order = 'YXZ';
        }
      }
    });

    // Attach translucent motion-blur rotor discs to Survey Quadcopter propellers
    if (this.species === 'drone') {
      const blurTex = createRotorBlurTexture();
      const discGeo = new THREE.CircleGeometry(0.225, 24);
      discGeo.rotateX(-Math.PI / 2);
      const rotorJoints = [this.joints.rotor_fl, this.joints.rotor_fr, this.joints.rotor_bl, this.joints.rotor_br];
      for (const rj of rotorJoints) {
        if (!rj) continue;
        const blurMat = new THREE.MeshBasicMaterial({
          map: blurTex,
          transparent: true,
          opacity: 0.0,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const disc = new THREE.Mesh(discGeo, blurMat);
        disc.position.y = 0.004;
        rj.add(disc);
        this.rotorBlurMats.push(blurMat);
      }
    }

    this.root.add(model);
  }

  public setHome(pos: THREE.Vector3): void {
    this.homePos.copy(pos);
    this.patrolTarget.copy(pos);
  }

  public triggerEyeGlow(duration = 2.2): void {
    this.eyeGlowTimer = duration;
  }

  public triggerLightFlash(duration = 1.1): void {
    this.lightFlashTimer = duration;
  }

  public triggerAbilityAnim(duration = 0.75): void {
    this.abilityTimer = duration;
  }

  public triggerLanding(): void {
    this.landSquash = 1.0;
  }

  public setTargeted(targeted: boolean, dt: number): void {
    const mat = this.targetRing.material as THREE.MeshBasicMaterial;
    const targetOpacity = targeted ? 0.82 : 0.0;
    mat.opacity += (targetOpacity - mat.opacity) * Math.min(1, dt * 10);
    if (targeted) {
      this.targetRing.rotation.y += dt * 1.6;
      const s = 1.0 + Math.sin(this.idleTime * 5) * 0.06;
      this.targetRing.scale.setScalar(s);
    }
  }

  public setVisionHighlight(intensity: number): void {
    const show = !this.isPossessed && intensity > 0.04;
    this.visionBeacon.visible = show;
    if (show) {
      (this.visionBeacon.material as THREE.MeshBasicMaterial).opacity =
        intensity * (0.28 + 0.12 * Math.sin(this.idleTime * 4.0));
    }
  }

  public updateAutonomousAI(
    dt: number,
    getTerrainHeight: (x: number, z: number) => number,
    resolveCollision: (pos: THREE.Vector3, r: number, h: number, canFloat: boolean, isEcho: boolean) => boolean
  ): void {
    if (this.isPossessed) return;
    // Only ground biological hosts use ground patrol AI here (Vehicles/Drone/Bird have dedicated idle AI)
    if (this.species !== 'fox' && this.species !== 'human' && this.species !== 'stoneback') return;

    this.patrolWait -= dt;
    const dx = this.patrolTarget.x - this.position.x;
    const dz = this.patrolTarget.z - this.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist > 0.35 && this.patrolWait <= 0) {
      const patrolSpeed = this.species === 'fox' ? 1.8 : this.species === 'human' ? 1.15 : 0.75;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      this.velocity.x = dirX * patrolSpeed;
      this.velocity.z = dirZ * patrolSpeed;
      this.position.x += this.velocity.x * dt;
      this.position.z += this.velocity.z * dt;
      resolveCollision(this.position, this.config.radius, this.config.height, false, false);
      this.position.y = getTerrainHeight(this.position.x, this.position.z);

      const targetYaw = Math.atan2(-dirX, -dirZ);
      let diff = targetYaw - this.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      this.yaw += diff * Math.min(1, dt * 5);
    } else {
      this.velocity.x *= 0.85;
      this.velocity.z *= 0.85;
      this.position.y = getTerrainHeight(this.position.x, this.position.z);
      if (this.patrolWait <= 0) {
        const wanderR = this.species === 'fox' ? 4.2 : this.species === 'human' ? 2.8 : 2.2;
        const ang = Math.random() * Math.PI * 2;
        const r = 0.8 + Math.random() * wanderR;
        this.patrolTarget.set(
          this.homePos.x + Math.cos(ang) * r,
          this.position.y,
          this.homePos.z + Math.sin(ang) * r
        );
        this.patrolWait = 2.4 + Math.random() * 3.0;
      }
    }
  }

  public updateAnimation(dt: number, horizontalSpeed: number, sprinting: boolean): void {
    this.idleTime += dt;
    this.root.position.copy(this.position);
    this.root.rotation.order = 'YXZ';
    this.root.rotation.set(0, this.yaw, 0);

    if (this.abilityTimer > 0) this.abilityTimer = Math.max(0, this.abilityTimer - dt);
    if (this.landSquash > 0) this.landSquash = Math.max(0, this.landSquash - dt * 4.5);
    if (this.lightFlashTimer > 0) this.lightFlashTimer = Math.max(0, this.lightFlashTimer - dt);

    // Eye / LED glow & possession aura
    if (this.eyeGlowTimer > 0) this.eyeGlowTimer = Math.max(0, this.eyeGlowTimer - dt);
    const glowStrength = this.eyeGlowTimer > 0 ? 3.8 : this.isPossessed ? 1.45 : 0.25;
    for (const mat of this.eyeMaterials) {
      mat.emissive.setHex(0x5ef2df);
      mat.emissiveIntensity = glowStrength;
    }
    const targetAura = this.eyeGlowTimer > 0 ? 5.2 : this.isPossessed ? 1.0 : 0.0;
    this.auraLight.intensity += (targetAura - this.auraLight.intensity) * Math.min(1, dt * 8);

    // Ancient Stoneback rune veins & dorsal crystals breathe with spiritual energy
    if (this.runeMaterials.length > 0) {
      const basePulse = 1.45 + Math.sin(this.idleTime * 2.6) * 0.42;
      const abilityFlare = this.abilityTimer > 0 ? 2.6 : 0.0;
      const possessBoost = this.isPossessed ? 0.95 : 0.0;
      const runeIntensity = basePulse + abilityFlare + possessBoost;
      for (const rmat of this.runeMaterials) {
        rmat.emissiveIntensity = runeIntensity;
      }
    }

    // Mechanical & Avian vessels use dedicated animation paths
    if (this.species === 'car') {
      this.animateCar();
      return;
    }
    if (this.species === 'motorcycle') {
      this.animateMotorcycle();
      return;
    }
    if (this.species === 'drone') {
      this.animateDrone();
      return;
    }
    if (this.species === 'bird') {
      this.animateBird();
      return;
    }

    // Existing Ground Biological Hosts (Fox, Human, Stoneback)
    const speedRatio = Math.min(1.4, horizontalSpeed / Math.max(1, this.config.moveSpeed));
    const moving = horizontalSpeed > 0.25;
    if (moving) {
      const freq = this.species === 'fox' ? 11.5 : this.species === 'human' ? 8.2 : 5.0;
      this.animPhase += dt * freq * (sprinting ? 1.32 : Math.max(0.55, speedRatio));
    }

    const squashY = 1.0 - Math.sin(this.landSquash * Math.PI) * 0.12;
    const squashXZ = 1.0 + Math.sin(this.landSquash * Math.PI) * 0.07;
    this.root.scale.set(squashXZ, squashY, squashXZ);

    if (this.species === 'fox') {
      this.animateFox(speedRatio, moving);
    } else if (this.species === 'human') {
      this.animateHuman(speedRatio, moving);
    } else if (this.species === 'stoneback') {
      this.animateStoneback(speedRatio, moving);
    }
  }

  private animateCar(): void {
    const j = this.joints;
    const p = this.pose;
    const flash = this.lightFlashTimer > 0 ? 1.5 : 0;

    if (j.chassis) {
      j.chassis.rotation.x = p.pitch;
      j.chassis.rotation.z = p.roll;
      j.chassis.position.y = 0.65 + p.heave;
    }
    if (j.steering_wheel) {
      j.steering_wheel.rotation.z = p.steerAngle * 2.4;
    }
    if (j.wheel_fl) {
      j.wheel_fl.rotation.y = p.steerAngle;
      j.wheel_fl.rotation.x = p.wheelSpin;
    }
    if (j.wheel_fr) {
      j.wheel_fr.rotation.y = p.steerAngle;
      j.wheel_fr.rotation.x = p.wheelSpin;
    }
    if (j.wheel_bl) j.wheel_bl.rotation.x = p.wheelSpin;
    if (j.wheel_br) j.wheel_br.rotation.x = p.wheelSpin;

    const headIntensity = (p.headlightOn ? 2.4 : 0.12) + flash * 2.5 + (this.abilityTimer > 0 ? 3.0 : 0);
    for (const m of this.headlightMats) m.emissiveIntensity = headIntensity;
    if (this.headlightBeam) {
      this.headlightBeam.intensity = p.headlightOn || flash > 0 ? 4.8 + flash * 4 + (this.abilityTimer > 0 ? 5 : 0) : 0;
    }

    const brakeIntensity = (p.brakelightOn ? 3.6 : p.headlightOn ? 0.8 : 0.1) + flash * 1.8;
    for (const m of this.brakelightMats) m.emissiveIntensity = brakeIntensity;
  }

  private animateMotorcycle(): void {
    const j = this.joints;
    const p = this.pose;
    const flash = this.lightFlashTimer > 0 ? 1.5 : 0;

    if (j.chassis) {
      j.chassis.rotation.x = p.pitch;
      j.chassis.rotation.z = p.roll;
      j.chassis.position.y = p.heave;
    }
    if (j.handlebars) {
      j.handlebars.rotation.y = p.steerAngle;
    }
    if (j.wheel_f) j.wheel_f.rotation.x = p.wheelSpin;
    if (j.wheel_r) j.wheel_r.rotation.x = p.wheelSpin;

    const headIntensity = (p.headlightOn ? 2.8 : 0.12) + flash * 2.5 + (this.abilityTimer > 0 ? 3.2 : 0);
    for (const m of this.headlightMats) m.emissiveIntensity = headIntensity;
    if (this.headlightBeam) {
      this.headlightBeam.intensity = p.headlightOn || flash > 0 ? 4.2 + flash * 4 : 0;
    }

    const brakeIntensity = (p.brakelightOn ? 3.8 : p.headlightOn ? 0.75 : 0.1) + flash * 1.8;
    for (const m of this.brakelightMats) m.emissiveIntensity = brakeIntensity;
  }

  private animateDrone(): void {
    const j = this.joints;
    const p = this.pose;

    if (j.chassis) {
      j.chassis.rotation.x = p.pitch;
      j.chassis.rotation.z = p.roll;
      j.chassis.position.y = 0.22 + p.heave;
    }
    if (j.camera_gimbal) {
      // Stabilize gimbal pitch opposite to chassis tilt
      j.camera_gimbal.rotation.x = -p.pitch * 0.75;
    }
    // Counter-rotating quadcopter propellers + dynamic motion-blur rotor discs
    if (j.rotor_fl) j.rotor_fl.rotation.y = p.rotorSpin;
    if (j.rotor_fr) j.rotor_fr.rotation.y = -p.rotorSpin;
    if (j.rotor_bl) j.rotor_bl.rotation.y = -p.rotorSpin;
    if (j.rotor_br) j.rotor_br.rotation.y = p.rotorSpin;

    const spinDelta = Math.abs(p.rotorSpin - this.prevRotorSpin);
    this.prevRotorSpin = p.rotorSpin;
    const blurAlpha = Math.min(0.82, Math.max(0.0, (spinDelta - 0.04) * 2.2));
    for (const bm of this.rotorBlurMats) {
      bm.opacity += (blurAlpha - bm.opacity) * 0.25;
    }
  }

  private animateBird(): void {
    const j = this.joints;
    const p = this.pose;

    if (j.body) {
      j.body.rotation.x = p.pitch;
      j.body.rotation.z = p.roll;
    }
    if (j.wing_l && j.wing_r) {
      const fold = p.wingFold;
      // Folded on perch vs outstretched flapping/gliding
      const flap = p.wingAngle * (1 - fold);
      j.wing_l.rotation.z = flap - fold * 1.18;
      j.wing_r.rotation.z = -flap + fold * 1.18;
      j.wing_l.rotation.y = fold * 0.72;
      j.wing_r.rotation.y = -fold * 0.72;
    }
    if (j.tail) {
      j.tail.rotation.x = -p.pitch * 0.45 + Math.sin(this.idleTime * 2.5) * 0.04;
    }
    if (j.head) {
      j.head.rotation.y = p.wingFold > 0.5 ? Math.sin(this.idleTime * 1.6) * 0.35 : -p.roll * 0.25;
      j.head.rotation.x = -p.pitch * 0.35;
    }
  }

  private animateFox(speedRatio: number, moving: boolean): void {
    const j = this.joints;
    const s = Math.sin(this.animPhase);
    const c = Math.cos(this.animPhase);
    const amp = moving ? 0.58 * Math.min(1.25, speedRatio) : 0;

    if (j.leg_fl) j.leg_fl.rotation.x = this.grounded ? s * amp : -0.65;
    if (j.leg_fr) j.leg_fr.rotation.x = this.grounded ? -s * amp : -0.55;
    if (j.leg_bl) j.leg_bl.rotation.x = this.grounded ? -s * amp : 0.65;
    if (j.leg_br) j.leg_br.rotation.x = this.grounded ? s * amp : 0.55;

    if (j.body) {
      j.body.rotation.x = moving ? c * 0.08 * speedRatio : Math.sin(this.idleTime * 2.2) * 0.02;
    }
    if (j.tail) {
      j.tail.rotation.y = Math.sin(this.idleTime * (moving ? 9 : 3.2)) * (moving ? 0.35 : 0.22);
      j.tail.rotation.x = moving ? -0.15 + Math.cos(this.animPhase) * 0.12 : 0.05;
    }
    if (j.head) {
      j.head.rotation.y = moving ? 0 : Math.sin(this.idleTime * 1.4) * 0.16;
      j.head.rotation.x = this.abilityTimer > 0 ? -0.25 : 0;
    }
    if (j.ear_l) j.ear_l.rotation.z = Math.sin(this.idleTime * 3.7) * 0.08;
    if (j.ear_r) j.ear_r.rotation.z = -Math.sin(this.idleTime * 3.7 + 0.7) * 0.08;
  }

  private animateHuman(speedRatio: number, moving: boolean): void {
    const j = this.joints;
    const s = Math.sin(this.animPhase);
    const amp = moving ? 0.55 * Math.min(1.25, speedRatio) : 0;

    if (j.leg_l) j.leg_l.rotation.x = this.grounded ? s * amp : -0.35;
    if (j.leg_r) j.leg_r.rotation.x = this.grounded ? -s * amp : 0.25;

    if (this.abilityTimer > 0) {
      const reach = Math.sin((this.abilityTimer / 0.75) * Math.PI);
      if (j.arm_r) j.arm_r.rotation.x = -1.35 * reach;
      if (j.arm_l) j.arm_l.rotation.x = -0.65 * reach;
    } else {
      if (j.arm_l) j.arm_l.rotation.x = this.grounded ? -s * amp * 0.85 : -0.55;
      if (j.arm_r) j.arm_r.rotation.x = this.grounded ? s * amp * 0.85 : -0.45;
    }

    if (j.torso) {
      j.torso.rotation.x = moving ? 0.08 * speedRatio : Math.sin(this.idleTime * 2.0) * 0.015;
    }
    if (j.head) {
      j.head.rotation.y = moving ? 0 : Math.sin(this.idleTime * 1.1) * 0.12;
    }
  }

  private animateStoneback(speedRatio: number, moving: boolean): void {
    const j = this.joints;
    const s = Math.sin(this.animPhase);
    const amp = moving ? 0.42 * Math.min(1.2, speedRatio) : 0;

    if (this.abilityTimer > 0) {
      const p = 1.0 - this.abilityTimer / 0.85;
      const slam = p < 0.45 ? -(p / 0.45) * 1.25 : -1.25 + ((p - 0.45) / 0.55) * 1.75;
      if (j.arm_l) j.arm_l.rotation.x = slam;
      if (j.arm_r) j.arm_r.rotation.x = slam;
      if (j.body) j.body.rotation.x = p < 0.45 ? -0.25 * (p / 0.45) : 0.22 * ((p - 0.45) / 0.55);
    } else {
      if (j.arm_l) j.arm_l.rotation.x = s * amp;
      if (j.arm_r) j.arm_r.rotation.x = -s * amp;
      if (j.leg_l) j.leg_l.rotation.x = -s * amp * 0.85;
      if (j.leg_r) j.leg_r.rotation.x = s * amp * 0.85;
      if (j.body) {
        j.body.rotation.z = moving ? s * 0.06 : 0;
        j.body.rotation.x = Math.sin(this.idleTime * 1.5) * 0.025;
      }
    }
    if (j.head) {
      j.head.rotation.y = moving ? 0 : Math.sin(this.idleTime * 0.9) * 0.10;
    }
  }
}
