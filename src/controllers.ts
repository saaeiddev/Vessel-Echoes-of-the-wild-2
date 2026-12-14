import * as THREE from 'three';
import type { BirdFlightMode, VesselTelemetry } from './types';

export interface VesselControlInput {
  forward: number; // +1 = W (forward), -1 = S (back/brake)
  right: number;   // +1 = D (right), -1 = A (left)
  ascend: boolean; // Space
  descend: boolean; // Left Ctrl
  boost: boolean;  // Left Shift
  handbrake: boolean; // Space for Car/Motorcycle
  flapJustPressed: boolean; // Space edge trigger for Bird
  camYaw: number;
  camPitch: number;
}

export interface WorldPhysicsBridge {
  getTerrainHeight(x: number, z: number): number;
  resolveCollision(
    pos: THREE.Vector3,
    radius: number,
    height: number,
    canFloat: boolean,
    isEcho: boolean,
    isStoneback?: boolean,
    isAerial?: boolean
  ): boolean;
  dronePadPos: THREE.Vector3;
  birdPerchPos: THREE.Vector3;
}

export interface VehiclePoseState {
  pitch: number;       // X rotation (terrain slope + accel/brake squat)
  roll: number;        // Z rotation (cornering roll / motorcycle lean / drone roll / bird bank)
  heave: number;       // Y suspension bounce
  steerAngle: number;  // Front wheel / handlebar steering radians
  wheelSpin: number;   // Cumulative wheel roll radians
  rotorSpin: number;   // Cumulative rotor spin radians
  wingAngle: number;   // Bird wing flap/glide angle
  wingFold: number;    // 0 = spread, 1 = folded on perch
  headlightOn: boolean;
  brakelightOn: boolean;
}

export function createDefaultPose(): VehiclePoseState {
  return {
    pitch: 0,
    roll: 0,
    heave: 0,
    steerAngle: 0,
    wheelSpin: 0,
    rotorSpin: 0,
    wingAngle: 0,
    wingFold: 1,
    headlightOn: false,
    brakelightOn: false,
  };
}

export function createDefaultTelemetry(): VesselTelemetry {
  return {
    speedKmh: 0,
    altitude: 0,
    battery: 100,
    stamina: 100,
    flightMode: 'PERCHED',
    braking: false,
    boosting: false,
    skidIntensity: 0,
    rotorThrottle: 0,
    zoomLevel: 1.0,
  };
}

/**
 * Dedicated Automobile Driving Controller (Ackermann-style steering, mass & momentum,
 * speed-dependent steering sensitivity, handbrake drift, suspension squat/dive/roll, terrain slope).
 */
export class CarController {
  public forwardSpeed = 0; // m/s signed along car forward (-Z local)
  public lateralSpeed = 0; // m/s drift velocity
  public steerAngle = 0;
  public wheelSpin = 0;
  private suspHeave = 0;
  private suspVel = 0;
  private suspPitch = 0;
  private suspRoll = 0;
  private prevGroundY = 0;
  private impactCooldown = 0;

  public reset(): void {
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.steerAngle = 0;
    this.suspHeave = 0;
    this.suspVel = 0;
    this.suspPitch = 0;
    this.suspRoll = 0;
  }

  public update(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    yawRef: { yaw: number },
    input: VesselControlInput,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState,
    tel: VesselTelemetry,
    onImpact?: (strength: number) => void
  ): void {
    if (this.impactCooldown > 0) this.impactCooldown -= dt;

    const maxFwd = input.boost ? 25.5 : 19.5; // ~70-92 km/h feel in valley scale
    const maxRev = -7.5;
    const engineAccel = input.boost ? 15.5 : 10.5;
    const brakeDecel = 22.0;
    const handbrakeDecel = 15.0;

    let braking = false;
    let accelCmd = 0;

    if (input.forward > 0.05) {
      if (this.forwardSpeed < -0.5) {
        // Braking from reverse
        this.forwardSpeed = Math.min(0, this.forwardSpeed + brakeDecel * dt);
        braking = true;
      } else {
        accelCmd = engineAccel * input.forward;
        this.forwardSpeed = Math.min(maxFwd, this.forwardSpeed + accelCmd * dt);
      }
    } else if (input.forward < -0.05) {
      if (this.forwardSpeed > 0.5) {
        // Foot brake
        this.forwardSpeed = Math.max(0, this.forwardSpeed - brakeDecel * dt);
        braking = true;
      } else {
        accelCmd = -7.0 * Math.abs(input.forward);
        this.forwardSpeed = Math.max(maxRev, this.forwardSpeed + accelCmd * dt);
      }
    } else {
      // Natural rolling resistance + engine drag
      const drag = (2.6 + Math.abs(this.forwardSpeed) * 0.14) * dt;
      if (Math.abs(this.forwardSpeed) <= drag) this.forwardSpeed = 0;
      else this.forwardSpeed -= Math.sign(this.forwardSpeed) * drag;
    }

    if (input.handbrake) {
      braking = true;
      const hb = handbrakeDecel * dt;
      if (Math.abs(this.forwardSpeed) <= hb) this.forwardSpeed = 0;
      else this.forwardSpeed -= Math.sign(this.forwardSpeed) * hb;
    }

    // Speed-dependent steering sensitivity (high agility at low speed, stable at high speed)
    const absSpeed = Math.abs(this.forwardSpeed);
    const speedNorm = Math.min(1, absSpeed / 20);
    const maxSteer = THREE.MathUtils.lerp(0.56, 0.24, speedNorm);
    const targetSteer = -input.right * maxSteer;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 8.5);

    // Ackermann-like yaw rate proportional to speed & steering angle
    const wheelbase = 2.52;
    const steerGrip = input.handbrake ? 1.35 : 1.0;
    const yawRate = (this.forwardSpeed / wheelbase) * Math.tan(this.steerAngle) * steerGrip;
    yawRef.yaw += yawRate * dt;

    // Lateral tire slip / handbrake drift
    const centrip = yawRate * this.forwardSpeed * 0.18;
    const targetLat = input.handbrake ? centrip * 1.45 : centrip * 0.22;
    const latGrip = input.handbrake ? 2.8 : 9.5;
    this.lateralSpeed += (targetLat - this.lateralSpeed) * Math.min(1, dt * latGrip);

    // Convert local forward (-Z) and right (+X) to world velocity
    const sinY = Math.sin(yawRef.yaw);
    const cosY = Math.cos(yawRef.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    vel.x = fwdX * this.forwardSpeed + rightX * this.lateralSpeed;
    vel.z = fwdZ * this.forwardSpeed + rightZ * this.lateralSpeed;

    const preX = pos.x;
    const preZ = pos.z;
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;

    const hit = world.resolveCollision(pos, 1.32, 1.75, false, false, false, false);
    if (hit) {
      const moved = Math.hypot(pos.x - preX, pos.z - preZ);
      const expected = Math.hypot(vel.x, vel.z) * dt;
      if (expected > 0.04 && moved < expected * 0.65) {
        if (absSpeed > 3.5 && this.impactCooldown <= 0) {
          onImpact?.(Math.min(1, absSpeed / 16));
          this.impactCooldown = 0.45;
        }
        this.forwardSpeed *= -0.25;
        this.lateralSpeed *= 0.3;
      }
    }

    // Terrain grounding & 4-wheel slope alignment
    const groundY = world.getTerrainHeight(pos.x, pos.z);
    const dyGround = groundY - this.prevGroundY;
    this.prevGroundY = groundY;
    pos.y = groundY;

    const hF = world.getTerrainHeight(pos.x + fwdX * 1.3, pos.z + fwdZ * 1.3);
    const hB = world.getTerrainHeight(pos.x - fwdX * 1.3, pos.z - fwdZ * 1.3);
    const hL = world.getTerrainHeight(pos.x - rightX * 0.9, pos.z - rightZ * 0.9);
    const hR = world.getTerrainHeight(pos.x + rightX * 0.9, pos.z + rightZ * 0.9);
    const terrainPitch = Math.atan2(hF - hB, 2.6);
    const terrainRoll = Math.atan2(hL - hR, 1.8);

    // Spring-damper suspension heave + accel squat / brake dive / cornering roll
    this.suspVel += (-dyGround * 3.8 - this.suspHeave * 42 - this.suspVel * 7.5) * dt;
    this.suspHeave = THREE.MathUtils.clamp(this.suspHeave + this.suspVel * dt, -0.11, 0.11);

    const targetSuspPitch = (braking ? -0.055 : accelCmd * 0.0032);
    const targetSuspRoll = THREE.MathUtils.clamp(yawRate * this.forwardSpeed * 0.0085, -0.10, 0.10);
    this.suspPitch += (targetSuspPitch - this.suspPitch) * Math.min(1, dt * 7);
    this.suspRoll += (targetSuspRoll - this.suspRoll) * Math.min(1, dt * 7);

    // Wheel spin (radius = 0.38m)
    this.wheelSpin -= (this.forwardSpeed * dt) / 0.38;

    pose.pitch = terrainPitch + this.suspPitch;
    pose.roll = terrainRoll + this.suspRoll;
    pose.heave = this.suspHeave;
    pose.steerAngle = this.steerAngle;
    pose.wheelSpin = this.wheelSpin;
    pose.headlightOn = true;
    pose.brakelightOn = braking || this.forwardSpeed < -0.2;

    const skid =
      absSpeed > 2.5
        ? Math.min(1, (input.handbrake ? 0.9 : 0) + Math.abs(this.lateralSpeed) * 0.25 + (braking && absSpeed > 6 ? 0.55 : 0))
        : 0;

    tel.speedKmh = Math.round(absSpeed * 3.6);
    tel.altitude = 0;
    tel.braking = braking;
    tel.boosting = input.boost && this.forwardSpeed > 2;
    tel.skidIntensity = skid;
  }

  public updateIdleParked(dt: number, pos: THREE.Vector3, vel: THREE.Vector3, world: WorldPhysicsBridge, pose: VehiclePoseState): void {
    // Gently coast to a halt if exited while rolling
    if (Math.abs(this.forwardSpeed) > 0.05) {
      this.forwardSpeed *= Math.pow(0.06, dt);
      this.wheelSpin -= (this.forwardSpeed * dt) / 0.38;
    } else {
      this.forwardSpeed = 0;
    }
    vel.set(0, 0, 0);
    pos.y = world.getTerrainHeight(pos.x, pos.z);
    pose.heave *= Math.pow(0.05, dt);
    pose.steerAngle *= Math.pow(0.1, dt);
    pose.wheelSpin = this.wheelSpin;
    pose.headlightOn = false;
    pose.brakelightOn = false;
  }
}

/**
 * Dedicated Adventure Motorcycle Controller:
 * Distinct nimble two-wheel dynamics, high acceleration, counter-lean banking into turns,
 * fork dive on emergency brake, wheelie pitch on boost, and kickstand tilt when parked.
 */
export class MotorcycleController {
  public forwardSpeed = 0;
  public steerAngle = 0;
  public leanAngle = 0;
  public wheelSpin = 0;
  private suspPitch = 0;
  private suspHeave = 0;
  private suspVel = 0;
  private prevGroundY = 0;
  private impactCooldown = 0;

  public reset(): void {
    this.forwardSpeed = 0;
    this.steerAngle = 0;
    this.leanAngle = 0;
    this.suspPitch = 0;
    this.suspHeave = 0;
    this.suspVel = 0;
  }

  public update(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    yawRef: { yaw: number },
    input: VesselControlInput,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState,
    tel: VesselTelemetry,
    onImpact?: (strength: number) => void
  ): void {
    if (this.impactCooldown > 0) this.impactCooldown -= dt;

    const maxFwd = input.boost ? 30.0 : 23.0; // Faster, nimbler than Car!
    const maxRev = -3.8; // Controlled foot-walk reverse
    const engineAccel = input.boost ? 21.0 : 14.2;
    const brakeDecel = 25.0;
    const emergencyDecel = 34.0;

    let braking = false;
    let accelCmd = 0;

    if (input.forward > 0.05) {
      if (this.forwardSpeed < -0.3) {
        this.forwardSpeed = Math.min(0, this.forwardSpeed + brakeDecel * dt);
        braking = true;
      } else {
        accelCmd = engineAccel * input.forward;
        this.forwardSpeed = Math.min(maxFwd, this.forwardSpeed + accelCmd * dt);
      }
    } else if (input.forward < -0.05) {
      if (this.forwardSpeed > 0.35) {
        this.forwardSpeed = Math.max(0, this.forwardSpeed - brakeDecel * dt);
        braking = true;
      } else {
        this.forwardSpeed = Math.max(maxRev, this.forwardSpeed - 4.8 * Math.abs(input.forward) * dt);
      }
    } else {
      const drag = (2.2 + Math.abs(this.forwardSpeed) * 0.12) * dt;
      if (Math.abs(this.forwardSpeed) <= drag) this.forwardSpeed = 0;
      else this.forwardSpeed -= Math.sign(this.forwardSpeed) * drag;
    }

    if (input.handbrake) {
      braking = true;
      const eb = emergencyDecel * dt;
      if (Math.abs(this.forwardSpeed) <= eb) this.forwardSpeed = 0;
      else this.forwardSpeed -= Math.sign(this.forwardSpeed) * eb;
    }

    const absSpeed = Math.abs(this.forwardSpeed);
    const speedNorm = Math.min(1, absSpeed / 22);

    // Nimble handlebar steering + tight turn radius
    const maxHandle = THREE.MathUtils.lerp(0.62, 0.22, speedNorm);
    const targetSteer = -input.right * maxHandle;
    this.steerAngle += (targetSteer - this.steerAngle) * Math.min(1, dt * 11);

    const turnRate = (this.forwardSpeed / 1.48) * Math.tan(this.steerAngle) * 0.92;
    yawRef.yaw += turnRate * dt;

    // Realistic motorcycle cornering lean into the turn (up to ~34 degrees)
    const targetLean =
      absSpeed > 0.8
        ? THREE.MathUtils.clamp(input.right * (0.18 + speedNorm * 0.44) * Math.sign(this.forwardSpeed), -0.60, 0.60)
        : 0;
    this.leanAngle += (targetLean - this.leanAngle) * Math.min(1, dt * 7.5);

    const sinY = Math.sin(yawRef.yaw);
    const cosY = Math.cos(yawRef.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;

    vel.x = fwdX * this.forwardSpeed;
    vel.z = fwdZ * this.forwardSpeed;

    const preX = pos.x;
    const preZ = pos.z;
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;

    const hit = world.resolveCollision(pos, 0.62, 1.35, false, false, false, false);
    if (hit) {
      const moved = Math.hypot(pos.x - preX, pos.z - preZ);
      const expected = Math.hypot(vel.x, vel.z) * dt;
      if (expected > 0.04 && moved < expected * 0.65) {
        if (absSpeed > 3.5 && this.impactCooldown <= 0) {
          onImpact?.(Math.min(1, absSpeed / 16));
          this.impactCooldown = 0.45;
        }
        this.forwardSpeed *= -0.2;
      }
    }

    const groundY = world.getTerrainHeight(pos.x, pos.z);
    const dyGround = groundY - this.prevGroundY;
    this.prevGroundY = groundY;
    pos.y = groundY;

    const hF = world.getTerrainHeight(pos.x + fwdX * 0.85, pos.z + fwdZ * 0.85);
    const hB = world.getTerrainHeight(pos.x - fwdX * 0.85, pos.z - fwdZ * 0.85);
    const terrainPitch = Math.atan2(hF - hB, 1.7);

    // Responsive off-road fork suspension + slight wheelie under boost
    this.suspVel += (-dyGround * 4.5 - this.suspHeave * 54 - this.suspVel * 8.5) * dt;
    this.suspHeave = THREE.MathUtils.clamp(this.suspHeave + this.suspVel * dt, -0.09, 0.09);

    const targetPitch = braking
      ? -0.085
      : input.boost && this.forwardSpeed > 4
        ? 0.11
        : accelCmd * 0.003;
    this.suspPitch += (targetPitch - this.suspPitch) * Math.min(1, dt * 8.5);

    this.wheelSpin -= (this.forwardSpeed * dt) / 0.34;

    pose.pitch = terrainPitch + this.suspPitch;
    pose.roll = -this.leanAngle; // Lean INTO the turn!
    pose.heave = this.suspHeave;
    pose.steerAngle = this.steerAngle;
    pose.wheelSpin = this.wheelSpin;
    pose.headlightOn = true;
    pose.brakelightOn = braking;

    tel.speedKmh = Math.round(absSpeed * 3.6);
    tel.altitude = 0;
    tel.braking = braking;
    tel.boosting = input.boost && this.forwardSpeed > 2;
    tel.skidIntensity = braking && absSpeed > 5 ? Math.min(1, (input.handbrake ? 0.9 : 0.45)) : 0;
  }

  public updateIdleParked(dt: number, pos: THREE.Vector3, vel: THREE.Vector3, world: WorldPhysicsBridge, pose: VehiclePoseState): void {
    if (Math.abs(this.forwardSpeed) > 0.05) {
      this.forwardSpeed *= Math.pow(0.05, dt);
      this.wheelSpin -= (this.forwardSpeed * dt) / 0.34;
    } else {
      this.forwardSpeed = 0;
    }
    vel.set(0, 0, 0);
    pos.y = world.getTerrainHeight(pos.x, pos.z);
    // Natural parked kickstand lean
    this.leanAngle += (0.14 - this.leanAngle) * Math.min(1, dt * 5);
    pose.roll = -this.leanAngle;
    pose.pitch *= Math.pow(0.1, dt);
    pose.heave *= Math.pow(0.05, dt);
    pose.steerAngle += (0.28 - pose.steerAngle) * Math.min(1, dt * 4);
    pose.wheelSpin = this.wheelSpin;
    pose.headlightOn = false;
    pose.brakelightOn = false;
  }
}

/**
 * Dedicated Stabilized Quadcopter Drone Controller:
 * True 3D flight with auto-hover stabilization, vertical takeoff/landing, strafe,
 * mouse-aligned yaw, pitch/roll thrust tilt, 3D obstacle collision, and non-blocking battery.
 */
export class DroneController {
  public battery = 100;
  public zoomLevel = 1.0;
  private tiltPitch = 0;
  private tiltRoll = 0;
  private hoverPhase = 0;
  private rotorSpeed = 0;
  private takeoffBoostTimer = 0;

  public reset(): void {
    this.tiltPitch = 0;
    this.tiltRoll = 0;
    this.rotorSpeed = 0;
    this.takeoffBoostTimer = 0;
    this.zoomLevel = 1.0;
  }

  public triggerTakeoff(): void {
    this.takeoffBoostTimer = 0.65;
  }

  public adjustZoom(delta: number): void {
    this.zoomLevel = THREE.MathUtils.clamp(this.zoomLevel + delta, 1.0, 3.0);
  }

  public update(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    yawRef: { yaw: number },
    input: VesselControlInput,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState,
    tel: VesselTelemetry
  ): void {
    this.hoverPhase += dt;

    // Smoothly align drone yaw to camera look direction
    let diff = input.camYaw - yawRef.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    yawRef.yaw += diff * Math.min(1, dt * 9.5);

    const sinY = Math.sin(yawRef.yaw);
    const cosY = Math.cos(yawRef.yaw);
    const fwdX = -sinY;
    const fwdZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    // Non-blocking eco mode if battery drops very low (still lets player explore & return to pad)
    const ecoFactor = this.battery < 10 ? 0.72 : 1.0;
    const maxHoriz = (input.boost ? 17.5 : 12.0) * ecoFactor;
    const maxVert = 8.2 * ecoFactor;

    let targetVx = (fwdX * input.forward + rightX * input.right) * maxHoriz;
    let targetVz = (fwdZ * input.forward + rightZ * input.right) * maxHoriz;
    const hMag = Math.hypot(targetVx, targetVz);
    if (hMag > maxHoriz) {
      targetVx = (targetVx / hMag) * maxHoriz;
      targetVz = (targetVz / hMag) * maxHoriz;
    }

    let targetVy = 0;
    if (this.takeoffBoostTimer > 0) {
      this.takeoffBoostTimer = Math.max(0, this.takeoffBoostTimer - dt);
      targetVy = 3.2;
    } else if (input.ascend) {
      targetVy = maxVert;
    } else if (input.descend) {
      targetVy = -maxVert;
    }

    // Stabilized hover damping when controls are released
    const accelRate = Math.abs(input.forward) + Math.abs(input.right) > 0.05 ? 6.5 : 5.2;
    vel.x += (targetVx - vel.x) * Math.min(1, dt * accelRate);
    vel.z += (targetVz - vel.z) * Math.min(1, dt * accelRate);
    vel.y += (targetVy - vel.y) * Math.min(1, dt * 6.2);

    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;

    // 3D Collision against terrain, trees, and structures (can fly OVER ridges & walls!)
    world.resolveCollision(pos, 0.58, 0.42, true, false, false, true);

    const groundY = Math.max(-0.25, world.getTerrainHeight(pos.x, pos.z));
    const maxCeiling = 48.0;
    if (pos.y < groundY) {
      pos.y = groundY;
      if (vel.y < 0) vel.y = 0;
      vel.x *= Math.pow(0.08, dt);
      vel.z *= Math.pow(0.08, dt);
    } else if (pos.y > maxCeiling) {
      pos.y = maxCeiling;
      if (vel.y > 0) vel.y = 0;
    }

    const altitude = Math.max(0, pos.y - groundY);
    const airborne = altitude > 0.15;

    // Battery gently drains in flight, recharges fast near charging pad or when landed
    const distPad = Math.hypot(pos.x - world.dronePadPos.x, pos.z - world.dronePadPos.z);
    if (distPad < 3.5 && altitude < 1.8) {
      this.battery = Math.min(100, this.battery + dt * 28.0);
    } else if (airborne) {
      const drain = 0.65 + (Math.hypot(vel.x, vel.z) / maxHoriz) * 0.55;
      this.battery = Math.max(5, this.battery - dt * drain);
    } else {
      this.battery = Math.min(100, this.battery + dt * 4.0);
    }

    // Quadcopter dynamic pitch & roll from local velocity
    const localFwd = vel.x * fwdX + vel.z * fwdZ;
    const localRight = vel.x * rightX + vel.z * rightZ;
    const targetPitch = airborne ? THREE.MathUtils.clamp(-localFwd * 0.026, -0.34, 0.34) : 0;
    const targetRoll = airborne ? THREE.MathUtils.clamp(-localRight * 0.026, -0.34, 0.34) : 0;
    this.tiltPitch += (targetPitch - this.tiltPitch) * Math.min(1, dt * 8);
    this.tiltRoll += (targetRoll - this.tiltRoll) * Math.min(1, dt * 8);

    const throttle = airborne ? Math.min(1.2, 0.45 + Math.hypot(vel.x, vel.y, vel.z) / 18) : 0.12;
    this.rotorSpeed += (throttle * 42 - this.rotorSpeed) * Math.min(1, dt * 6);
    pose.rotorSpin += this.rotorSpeed * dt;
    pose.pitch = this.tiltPitch;
    pose.roll = this.tiltRoll;
    pose.heave = airborne ? Math.sin(this.hoverPhase * 3.4) * 0.045 : 0;

    tel.speedKmh = Math.round(Math.hypot(vel.x, vel.y, vel.z) * 3.6);
    tel.altitude = Math.round(altitude * 10) / 10;
    tel.battery = Math.round(this.battery);
    tel.rotorThrottle = throttle;
    tel.zoomLevel = this.zoomLevel;
  }

  public updateIdleAutonomous(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState
  ): void {
    this.hoverPhase += dt;
    vel.multiplyScalar(Math.pow(0.08, dt));
    const groundY = Math.max(-0.25, world.getTerrainHeight(pos.x, pos.z));
    const altitude = pos.y - groundY;

    // If left near ground or charging pad, rest gently; if left high in air, hold gentle auto-hover
    if (altitude < 1.2) {
      pos.y += (groundY - pos.y) * Math.min(1, dt * 3);
      this.rotorSpeed += (4.0 - this.rotorSpeed) * Math.min(1, dt * 3);
      pose.heave = 0;
    } else {
      this.rotorSpeed += (24.0 - this.rotorSpeed) * Math.min(1, dt * 4);
      pose.heave = Math.sin(this.hoverPhase * 2.6) * 0.06;
    }
    pose.rotorSpin += this.rotorSpeed * dt;
    pose.pitch *= Math.pow(0.08, dt);
    pose.roll *= Math.pow(0.08, dt);

    // Recharge when near pad
    const distPad = Math.hypot(pos.x - world.dronePadPos.x, pos.z - world.dronePadPos.z);
    if (distPad < 3.5 && altitude < 1.8) {
      this.battery = Math.min(100, this.battery + dt * 20);
    }
  }
}

/**
 * Dedicated Biological Avian Flight Controller (Golden Valley Falcon):
 * Completely distinct from Drone — uses forward airspeed momentum, wing-flapping thrust,
 * continuous gliding with natural sink, banking turns, high-speed Dive maneuver, and perching.
 */
export class BirdController {
  public flightMode: BirdFlightMode = 'PERCHED';
  public airspeed = 0;
  public stamina = 100;
  private bankAngle = 0;
  private pitchAngle = 0;
  private flapPhase = 0;
  private flapBurstTimer = 0;
  private wingFold = 1.0;
  private aiCircleAngle = 0;
  private aiPerching = true;

  public reset(perched = true): void {
    this.flightMode = perched ? 'PERCHED' : 'GLIDE';
    this.airspeed = perched ? 0 : 12;
    this.stamina = 100;
    this.bankAngle = 0;
    this.pitchAngle = 0;
    this.flapBurstTimer = 0;
    this.wingFold = perched ? 1.0 : 0.0;
  }

  public triggerTakeoff(pos: THREE.Vector3, vel: THREE.Vector3, yaw: number): void {
    this.flightMode = 'FLAP';
    this.airspeed = Math.max(this.airspeed, 10.5);
    vel.y = 6.2;
    pos.y += 0.35;
    this.flapBurstTimer = 0.65;
    this.wingFold = 0;
    this.aiPerching = false;
    // Set initial horizontal velocity along yaw
    vel.x = -Math.sin(yaw) * this.airspeed;
    vel.z = -Math.cos(yaw) * this.airspeed;
  }

  public update(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    yawRef: { yaw: number },
    input: VesselControlInput,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState,
    tel: VesselTelemetry,
    onFlap?: () => void
  ): void {
    const groundY = Math.max(-0.2, world.getTerrainHeight(pos.x, pos.z));
    const distPerch = Math.hypot(pos.x - world.birdPerchPos.x, pos.z - world.birdPerchPos.z);
    const perchSurfaceY = distPerch < 1.35 ? world.birdPerchPos.y : groundY;
    const altitude = Math.max(0, pos.y - groundY);

    // 1. Perched State
    if (this.flightMode === 'PERCHED') {
      this.airspeed = 0;
      vel.set(0, 0, 0);
      this.stamina = Math.min(100, this.stamina + dt * 26);
      this.wingFold += (1.0 - this.wingFold) * Math.min(1, dt * 6);
      this.bankAngle *= Math.pow(0.05, dt);
      this.pitchAngle *= Math.pow(0.05, dt);

      // Look gently in camera direction while perched
      let diff = input.camYaw - yawRef.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yawRef.yaw += diff * Math.min(1, dt * 3.5);

      if (input.ascend || input.flapJustPressed || input.forward > 0.2) {
        this.triggerTakeoff(pos, vel, yawRef.yaw);
        onFlap?.();
      }

      pose.pitch = this.pitchAngle;
      pose.roll = this.bankAngle;
      pose.wingAngle = 0;
      pose.wingFold = this.wingFold;
      tel.speedKmh = 0;
      tel.altitude = Math.round(altitude * 10) / 10;
      tel.stamina = Math.round(this.stamina);
      tel.flightMode = 'PERCHED';
      return;
    }

    // 2. Airborne Biological Flight (Flapping, Gliding, Diving)
    this.wingFold += (0.0 - this.wingFold) * Math.min(1, dt * 8);

    // Turning with natural wing banking (A/D steers + gentle mouse assist)
    const turnInput = -input.right;
    const turnRate = turnInput * 2.15;
    yawRef.yaw += turnRate * dt;

    // Gentle alignment toward camera yaw when flying straight with W
    if (Math.abs(input.right) < 0.05 && input.forward > 0.1) {
      let diff = input.camYaw - yawRef.yaw;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      yawRef.yaw += diff * Math.min(1, dt * 1.4);
    }

    const targetBank = THREE.MathUtils.clamp(-turnInput * 0.68, -0.72, 0.72);
    this.bankAngle += (targetBank - this.bankAngle) * Math.min(1, dt * 6.0);

    // Flap burst on Space
    if (input.flapJustPressed && this.stamina > 6) {
      this.flapBurstTimer = 0.42;
      vel.y = Math.min(9.5, Math.max(vel.y + 4.8, 5.2));
      this.airspeed = Math.min(24.0, this.airspeed + 2.4);
      this.stamina = Math.max(0, this.stamina - 8);
      onFlap?.();
    } else if (input.ascend && this.flapBurstTimer <= 0 && this.stamina > 8) {
      // Sustained climbing flaps while holding Space
      this.flapBurstTimer = 0.38;
      vel.y = Math.min(8.5, Math.max(vel.y + 3.6, 4.4));
      this.stamina = Math.max(0, this.stamina - 6);
      onFlap?.();
    }

    // Determine flight state: DIVE vs FLAP vs GLIDE
    if (input.descend && altitude > 2.2) {
      this.flightMode = 'DIVE';
      // Diving converts altitude into high forward airspeed!
      this.airspeed = Math.min(31.0, this.airspeed + 14.5 * dt);
      vel.y += (-14.0 - vel.y) * Math.min(1, dt * 4.5);
      this.stamina = Math.min(100, this.stamina + dt * 12);
    } else if (this.flapBurstTimer > 0) {
      this.flightMode = 'FLAP';
      this.flapBurstTimer = Math.max(0, this.flapBurstTimer - dt);
      const cruiseTarget = input.boost ? 21.5 : 14.5;
      this.airspeed += (cruiseTarget - this.airspeed) * Math.min(1, dt * 2.2);
      vel.y -= 6.5 * dt;
    } else {
      this.flightMode = 'GLIDE';
      // Biological glide: maintains forward momentum while descending gently
      const targetSpeed = input.boost
        ? 22.0
        : input.forward > 0.1
          ? 16.5
          : input.forward < -0.1
            ? 5.5 // Airbrake flare to prepare for landing!
            : 12.2;
      this.airspeed += (targetSpeed - this.airspeed) * Math.min(1, dt * (input.forward < -0.1 ? 3.8 : 1.6));
      if (input.boost && this.stamina > 5) {
        this.stamina = Math.max(0, this.stamina - dt * 7);
      } else {
        this.stamina = Math.min(100, this.stamina + dt * 11);
      }
      // Natural aerodynamic glide sink rate (less sink at higher airspeed)
      const sinkRate = input.forward < -0.1 ? -3.4 : -1.35 - Math.max(0, (10 - this.airspeed) * 0.25);
      vel.y += (sinkRate - vel.y) * Math.min(1, dt * 3.0);
    }

    const sinY = Math.sin(yawRef.yaw);
    const cosY = Math.cos(yawRef.yaw);
    vel.x = -sinY * this.airspeed;
    vel.z = -cosY * this.airspeed;

    pos.x += vel.x * dt;
    pos.y += vel.y * dt;
    pos.z += vel.z * dt;

    // 3D obstacle collision (can soar over ridges & cliffs!)
    world.resolveCollision(pos, 0.45, 0.45, true, false, false, true);

    // Ceiling cap
    if (pos.y > 54.0) {
      pos.y = 54.0;
      if (vel.y > 0) vel.y = 0;
    }

    // Natural landing on ground or perch when low and descending
    if (pos.y <= perchSurfaceY + 0.08 && vel.y <= 0.5) {
      pos.y = perchSurfaceY;
      if (this.airspeed < 11.5 || input.forward < -0.05 || input.descend) {
        this.flightMode = 'PERCHED';
        this.airspeed = 0;
        vel.set(0, 0, 0);
      } else {
        // Skim upward slightly if flying fast along ground
        vel.y = 1.5;
      }
    }

    // Pitch follows vertical climb/dive angle
    const targetPitch = THREE.MathUtils.clamp(Math.atan2(vel.y, Math.max(4, this.airspeed)), -0.68, 0.52);
    this.pitchAngle += (targetPitch - this.pitchAngle) * Math.min(1, dt * 6.5);

    // Wing flap vs outstretched glide vs tucked dive
    if (this.flightMode === 'FLAP') {
      this.flapPhase += dt * 17.5;
      pose.wingAngle = Math.sin(this.flapPhase) * 0.72;
    } else if (this.flightMode === 'DIVE') {
      pose.wingAngle += (-0.42 - pose.wingAngle) * Math.min(1, dt * 8);
    } else {
      // Gentle thermal glide micro-motion
      this.flapPhase += dt * 2.2;
      pose.wingAngle += (0.08 + Math.sin(this.flapPhase) * 0.06 - pose.wingAngle) * Math.min(1, dt * 6);
    }

    pose.pitch = this.pitchAngle;
    pose.roll = this.bankAngle;
    pose.wingFold = this.wingFold;

    tel.speedKmh = Math.round(Math.hypot(vel.x, vel.y, vel.z) * 3.6);
    tel.altitude = Math.round(Math.max(0, pos.y - groundY) * 10) / 10;
    tel.stamina = Math.round(this.stamina);
    tel.flightMode = this.flightMode;
    tel.boosting = input.boost;
  }

  /**
   * Unpossessed Bird AI: perches calmly on its branch when landed,
   * or circles gracefully through the valley sky if released mid-flight!
   */
  public updateIdleAutonomous(
    dt: number,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    yawRef: { yaw: number },
    homePos: THREE.Vector3,
    world: WorldPhysicsBridge,
    pose: VehiclePoseState
  ): void {
    const groundY = world.getTerrainHeight(pos.x, pos.z);
    if (this.flightMode === 'PERCHED' || (this.aiPerching && pos.y - groundY < 2.6)) {
      this.flightMode = 'PERCHED';
      vel.set(0, 0, 0);
      this.wingFold += (1.0 - this.wingFold) * Math.min(1, dt * 5);
      pose.wingFold = this.wingFold;
      pose.wingAngle = 0;
      pose.pitch *= Math.pow(0.1, dt);
      pose.roll *= Math.pow(0.1, dt);
      return;
    }

    // Gentle soaring circle around release point
    this.aiCircleAngle += dt * 0.42;
    const radius = 10.5;
    const targetX = homePos.x + Math.cos(this.aiCircleAngle) * radius;
    const targetZ = homePos.z + Math.sin(this.aiCircleAngle) * radius;
    const targetY = Math.max(world.getTerrainHeight(targetX, targetZ) + 6.5, homePos.y);

    const dx = targetX - pos.x;
    const dz = targetZ - pos.z;
    const dy = targetY - pos.y;
    const len = Math.max(0.1, Math.hypot(dx, dz));
    const speed = 7.5;
    vel.set((dx / len) * speed, THREE.MathUtils.clamp(dy * 0.8, -2.5, 2.5), (dz / len) * speed);
    pos.addScaledVector(vel, dt);

    const targetYaw = Math.atan2(-vel.x, -vel.z);
    let diff = targetYaw - yawRef.yaw;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    yawRef.yaw += diff * Math.min(1, dt * 3.5);

    this.flapPhase += dt * 6.5;
    const gliding = Math.sin(this.aiCircleAngle * 2.0) > 0;
    pose.wingFold = 0;
    pose.wingAngle = gliding ? 0.08 : Math.sin(this.flapPhase) * 0.55;
    pose.roll = -0.26;
    pose.pitch = THREE.MathUtils.clamp(vel.y * 0.06, -0.2, 0.2);
  }
}
