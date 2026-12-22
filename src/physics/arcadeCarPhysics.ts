import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  FIXED_DT,
  FLAG_BRAKING,
  FLAG_DRIFTING,
  FLAG_GROUNDED,
  type CarInput,
  type PhysicsParams,
  type VehiclePose,
} from '../types';
import type { TrackColliderData, TrackSpawn } from '../track/figureEightTrack';

export interface CarTelemetry {
  speed: number; // m/s
  forwardSpeed: number;
  lateralSpeed: number;
  grounded: boolean;
  drifting: boolean;
  braking: boolean;
  offTrack: number; // 0..1 off-track drag intensity
  steerAngle: number;
  wheelSpin: number;
  rearWheelWorldPositions: [THREE.Vector3, THREE.Vector3];
}

export interface WheelRayDebug {
  origin: THREE.Vector3;
  end: THREE.Vector3;
  hit: boolean;
}

export interface PhysicsDebugInfo {
  wheelRays: [WheelRayDebug, WheelRayDebug, WheelRayDebug, WheelRayDebug];
  groundedCount: number;
  wallContactCount: number;
  wallSlideTimer: number;
  wallMinDist: number;
  wallFlipped: boolean;
  wallNormal: THREE.Vector3;
  vel: THREE.Vector3;
  driveImpulse: THREE.Vector3;
  vFwd: number;
  vLat: number;
  angVelY: number;
}

const WHEEL_OFFSETS: ReadonlyArray<[number, number, number]> = [
  [-0.52, 0.02, -0.68], // FL
  [0.52, 0.02, -0.68], // FR
  [-0.52, 0.02, 0.66], // RL
  [0.52, 0.02, 0.66], // RR
];

const WHEEL_RADIUS = 0.25;

export class ArcadeCarPhysics {
  readonly world: RAPIER.World;
  readonly carBody: RAPIER.RigidBody;
  private readonly carCollider: RAPIER.Collider;
  private readonly groundCollider: RAPIER.Collider;
  private readonly wallCollider: RAPIER.Collider | null;
  private readonly groundOnlyFilter: (collider: RAPIER.Collider) => boolean;
  private readonly spawn: TrackSpawn;

  private steerAngle = 0;
  private wheelSpin = 0;
  private grounded = false;
  private drifting = false;
  private braking = false;
  private offTrack = 0;
  private forwardSpeed = 0;
  private lateralSpeed = 0;
  private wasTouchingWall = false;
  private wallSlideTimer = 0;
  private wallBounceCooldown = 0;
  private lastWallImpactSpeed = 0;
  private airborneTicks = 0;
  private peakFallSpeed = 0;
  private lastLandingIntensity = 0;
  private dbgGroundedCount = 0;
  private dbgWallContactCount = 0;
  private dbgWallMinDist = 0;
  private dbgWallFlipped = false;
  private readonly activeWallNormal = new THREE.Vector3();
  private readonly wallTangent = new THREE.Vector3();
  private readonly dbgWallNormal = new THREE.Vector3();
  private readonly dbgWheelRays: [WheelRayDebug, WheelRayDebug, WheelRayDebug, WheelRayDebug] = [
    { origin: new THREE.Vector3(), end: new THREE.Vector3(), hit: false },
    { origin: new THREE.Vector3(), end: new THREE.Vector3(), hit: false },
    { origin: new THREE.Vector3(), end: new THREE.Vector3(), hit: false },
    { origin: new THREE.Vector3(), end: new THREE.Vector3(), hit: false },
  ];

  readonly prevPose: VehiclePose;
  readonly currPose: VehiclePose;

  // Scratch vectors to avoid per-tick garbage
  private readonly pos = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();
  private readonly linvel = new THREE.Vector3();
  private readonly angvel = new THREE.Vector3();
  private readonly localUp = new THREE.Vector3();
  private readonly localFwd = new THREE.Vector3();
  private readonly localRight = new THREE.Vector3();
  private readonly rayOrigin = new THREE.Vector3();
  private readonly rayDir = new THREE.Vector3();
  private readonly avgNormal = new THREE.Vector3();
  private readonly groundFwd = new THREE.Vector3();
  private readonly groundRight = new THREE.Vector3();
  private readonly relWheel = new THREE.Vector3();
  private readonly crossTmp = new THREE.Vector3();
  private readonly wallNormal = new THREE.Vector3();
  private readonly postWallNormal = new THREE.Vector3();
  private readonly preLinvel = new THREE.Vector3();
  private readonly driveImpulse = new THREE.Vector3();
  private readonly targetUp = new THREE.Vector3();
  private readonly desiredNonYawAng = new THREE.Vector3();
  private readonly rearLeftWorld = new THREE.Vector3();
  private readonly rearRightWorld = new THREE.Vector3();

  private constructor(
    world: RAPIER.World,
    carBody: RAPIER.RigidBody,
    carCollider: RAPIER.Collider,
    groundCollider: RAPIER.Collider,
    wallCollider: RAPIER.Collider | null,
    spawn: TrackSpawn,
  ) {
    this.world = world;
    this.carBody = carBody;
    this.carCollider = carCollider;
    this.groundCollider = groundCollider;
    this.wallCollider = wallCollider;
    const groundHandle = groundCollider.handle;
    this.groundOnlyFilter = (c) => c.handle === groundHandle;
    this.spawn = spawn;

    this.prevPose = this.capturePose();
    this.currPose = this.capturePose();
  }

  static async create(
    colliderData: TrackColliderData,
    spawn: TrackSpawn,
    params: PhysicsParams,
  ): Promise<ArcadeCarPhysics> {
    await RAPIER.init();

    const world = new RAPIER.World({ x: 0, y: -params.gravity, z: 0 });
    world.timestep = FIXED_DT;

    // Static ground heightfield trimesh
    const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const groundDesc = RAPIER.ColliderDesc.trimesh(
      colliderData.groundVertices,
      colliderData.groundIndices,
    )
      .setFriction(0.02)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0.0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const groundCollider = world.createCollider(groundDesc, groundBody);

    // Static raised arcade walls (optional — open-edge tracks have empty wall geometry).
    // Zero friction & zero Rapier restitution so cars glide cleanly without catching on seams.
    let wallCollider: RAPIER.Collider | null = null;
    if (colliderData.wallVertices.length > 0 && colliderData.wallIndices.length > 0) {
      const wallBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
      const wallDesc = RAPIER.ColliderDesc.trimesh(
        colliderData.wallVertices,
        colliderData.wallIndices,
      )
        .setFriction(0.0)
        .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0.0)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
      wallCollider = world.createCollider(wallDesc, wallBody);
    }

    // Dynamic car rigid body with CoM centered at local (0,0,0) and heavily rounded pill-like hull
    const spawnQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      spawn.headingYaw,
    );
    const carDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(spawn.position.x, spawn.position.y, spawn.position.z)
      .setRotation({ x: spawnQuat.x, y: spawnQuat.y, z: spawnQuat.z, w: spawnQuat.w })
      .setLinearDamping(0.12)
      .setAngularDamping(2.2)
      .setCanSleep(false)
      .setCcdEnabled(true);
    const carBody = world.createRigidBody(carDesc);

    // Centered at (0, 0, 0) so translation === center of mass.
    // Smooth corner-free circular bumper-car puck: horizontal radius = 0.62 + 0.14 = 0.76m,
    // vertical half-height = 0.10 + 0.14 = 0.24m. Rotationally symmetric around Y so steering
    // away from a wall can NEVER jam a front/rear corner into the barrier!
    const chassisDesc = RAPIER.ColliderDesc.roundCylinder(0.1, 0.62, 0.14)
      .setMass(1.0)
      .setFriction(0.0)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0.0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const carCollider = world.createCollider(chassisDesc, carBody);

    return new ArcadeCarPhysics(world, carBody, carCollider, groundCollider, wallCollider, spawn);
  }

  reset(): void {
    this.teleportTo(this.spawn.position, this.spawn.headingYaw);
  }

  teleportTo(position: THREE.Vector3, headingYaw: number): void {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), headingYaw);
    this.carBody.setTranslation({ x: position.x, y: position.y, z: position.z }, true);
    this.carBody.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.carBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.carBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.grounded = false;
    this.drifting = false;
    this.braking = false;
    this.offTrack = 0;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.wasTouchingWall = false;
    this.wallSlideTimer = 0;
    this.wallBounceCooldown = 0;
    this.lastWallImpactSpeed = 0;
    this.airborneTicks = 0;
    this.peakFallSpeed = 0;
    this.lastLandingIntensity = 0;

    const p = this.capturePose();
    Object.assign(this.prevPose, p);
    Object.assign(this.currPose, p);
  }

  /**
   * Queries Rapier narrow-phase contact manifolds between the car and the track walls.
   * Writes the normalized horizontal inward normal (pointing AWAY from the wall into the road)
   * into `outNormal` and returns true if actively in contact.
   */
  private sampleWallContactNormal(
    outNormal: THREE.Vector3,
    recordDebug = false,
  ): boolean {
    if (!this.wallCollider) {
      if (recordDebug) {
        this.dbgWallContactCount = 0;
        this.dbgWallMinDist = 0;
        this.dbgWallFlipped = false;
      }
      return false;
    }

    let nx = 0;
    let nz = 0;
    let count = 0;
    let minDist = Infinity;
    let lastFlipped = false;

    this.world.contactPair(this.carCollider, this.wallCollider, (manifold, flipped) => {
      const nContacts = manifold.numContacts();
      if (nContacts === 0) return;

      let touching = false;
      for (let i = 0; i < nContacts; i++) {
        const d = manifold.contactDist(i);
        if (d < minDist) minDist = d;
        if (d <= 0.05) {
          touching = true;
        }
      }
      if (!touching) return;

      const n = manifold.normal();
      // Verified against Rapier: flipped=true means normal already points wall -> car (inward);
      // flipped=false means normal points car -> wall (outward), so negate it.
      const sign = flipped ? 1 : -1;
      nx += n.x * sign;
      nz += n.z * sign;
      lastFlipped = flipped;
      count++;
    });

    if (recordDebug) {
      this.dbgWallContactCount = count;
      this.dbgWallMinDist = Number.isFinite(minDist) ? minDist : 0;
      this.dbgWallFlipped = lastFlipped;
    }

    if (count === 0) return false;
    const len = Math.hypot(nx, nz);
    if (len < 1e-4) return false;
    outNormal.set(nx / len, 0, nz / len);
    if (recordDebug) {
      this.dbgWallNormal.copy(outNormal);
    }
    return true;
  }

  step(input: CarInput, params: PhysicsParams, offTrackFactor = 0): void {
    Object.assign(this.prevPose, this.currPose);
    this.lastWallImpactSpeed = 0;
    this.lastLandingIntensity = 0;
    const clampedOffTrack = Math.max(0, Math.min(1, offTrackFactor));

    this.world.gravity = { x: 0, y: -params.gravity, z: 0 };

    const t = this.carBody.translation();
    const r = this.carBody.rotation();
    const lv = this.carBody.linvel();
    const av = this.carBody.angvel();

    this.pos.set(t.x, t.y, t.z);
    this.quat.set(r.x, r.y, r.z, r.w);
    this.linvel.set(lv.x, lv.y, lv.z);
    this.preLinvel.copy(this.linvel);
    this.angvel.set(av.x, av.y, av.z);

    this.localUp.set(0, 1, 0).applyQuaternion(this.quat).normalize();
    this.localFwd.set(0, 0, -1).applyQuaternion(this.quat).normalize();
    this.localRight.set(1, 0, 0).applyQuaternion(this.quat).normalize();

    const mass = this.carBody.mass();

    // Check active wall contact + smooth wall-slide hysteresis (prevents YES/NO flicker!)
    const touchingWallPre = this.sampleWallContactNormal(this.wallNormal);
    if (this.wallBounceCooldown > 0) {
      this.wallBounceCooldown = Math.max(0, this.wallBounceCooldown - FIXED_DT);
    }
    if (touchingWallPre) {
      this.activeWallNormal.copy(this.wallNormal);
      this.wallSlideTimer = 0.18;
    } else if (this.wallSlideTimer > 0) {
      this.wallSlideTimer = Math.max(0, this.wallSlideTimer - FIXED_DT);
      // Exit wall-slide early as soon as the car is cleanly pulling away from the barrier
      const noseAway =
        this.localFwd.x * this.activeWallNormal.x + this.localFwd.z * this.activeWallNormal.z;
      const velAway =
        this.linvel.x * this.activeWallNormal.x + this.linvel.z * this.activeWallNormal.z;
      if (noseAway > 0.28 && velAway > 1.5) {
        this.wallSlideTimer = 0;
      }
    }
    const inWallSlide = this.wallSlideTimer > 0;

    // 1. 4-corner raycast suspension — strictly filtered to GROUND ONLY (never hits walls!)
    // Aggregate suspension lift at center of mass + handle pitch/roll smoothly via angular velocity PD
    // so suspension is 100% immune to low-inertia roll oscillations.
    this.rayDir.copy(this.localUp).negate();
    const rayLength = params.suspensionRest + 0.08;
    let groundedCount = 0;
    let totalCompression = 0;
    this.avgNormal.set(0, 0, 0);

    for (let i = 0; i < WHEEL_OFFSETS.length; i++) {
      const [ox, oy, oz] = WHEEL_OFFSETS[i];
      this.relWheel.set(ox, oy, oz).applyQuaternion(this.quat);
      this.rayOrigin.copy(this.pos).add(this.relWheel);

      const ray = new RAPIER.Ray(
        { x: this.rayOrigin.x, y: this.rayOrigin.y, z: this.rayOrigin.z },
        { x: this.rayDir.x, y: this.rayDir.y, z: this.rayDir.z },
      );
      const hit = this.world.castRayAndGetNormal(
        ray,
        rayLength,
        true,
        undefined,
        undefined,
        undefined,
        this.carBody,
        this.groundOnlyFilter,
      );

      const dbgRay = this.dbgWheelRays[i]!;
      dbgRay.origin.copy(this.rayOrigin);

      if (hit && hit.timeOfImpact <= rayLength) {
        groundedCount++;
        this.avgNormal.x += hit.normal.x;
        this.avgNormal.y += hit.normal.y;
        this.avgNormal.z += hit.normal.z;
        totalCompression += Math.max(0, (rayLength - hit.timeOfImpact) / params.suspensionRest);
        dbgRay.hit = true;
        dbgRay.end.copy(this.rayOrigin).addScaledVector(this.rayDir, hit.timeOfImpact);
      } else {
        dbgRay.hit = false;
        dbgRay.end.copy(this.rayOrigin).addScaledVector(this.rayDir, rayLength);
      }
    }

    this.dbgGroundedCount = groundedCount;

    const wasGrounded = this.grounded;
    this.grounded = groundedCount > 0;
    if (!this.grounded) {
      this.airborneTicks++;
      if (-this.linvel.y > this.peakFallSpeed) {
        this.peakFallSpeed = -this.linvel.y;
      }
    } else {
      if (!wasGrounded && this.airborneTicks >= 7 && this.peakFallSpeed >= 2.0) {
        this.lastLandingIntensity = this.peakFallSpeed;
      }
      this.airborneTicks = 0;
      this.peakFallSpeed = 0;
    }

    if (this.grounded) {
      this.avgNormal.normalize();
      if (this.avgNormal.y < 0.35) {
        this.avgNormal.set(0, 1, 0);
      }

      // Critically damped central suspension lift (scales smoothly with how many wheels touch)
      const avgCompression = totalCompression / 4;
      const velAlongNormal = this.linvel.dot(this.avgNormal);
      // Scale stiffness & damping proportionally to mass for rock-solid ride height (~0.44m)
      const springAccel = Math.max(
        0,
        avgCompression * params.suspensionStiffness * 1.9 -
          velAlongNormal * params.suspensionDamping * 1.15,
      );
      const liftImpulse = Math.min(springAccel * mass * FIXED_DT, mass * 3.5);
      this.carBody.applyImpulse(
        {
          x: this.avgNormal.x * liftImpulse,
          y: this.avgNormal.y * liftImpulse,
          z: this.avgNormal.z * liftImpulse,
        },
        true,
      );
    } else {
      this.avgNormal.set(0, 1, 0);
    }

    // 2. Unconditionally stable pitch/roll orientation & car-relative yaw steering
    this.groundFwd
      .copy(this.localFwd)
      .addScaledVector(this.avgNormal, -this.localFwd.dot(this.avgNormal));
    if (this.groundFwd.lengthSq() < 1e-4) {
      this.groundFwd.copy(this.localFwd);
    } else {
      this.groundFwd.normalize();
    }
    this.groundRight.crossVectors(this.groundFwd, this.avgNormal).normalize();

    const vFwd = this.linvel.dot(this.groundFwd);
    const vLat = this.linvel.dot(this.groundRight);
    this.forwardSpeed = vFwd;
    this.lateralSpeed = vLat;

    const targetSteerVisual = input.steer * 0.48;
    this.steerAngle += (targetSteerVisual - this.steerAngle) * Math.min(1, 16 * FIXED_DT);
    this.wheelSpin += (vFwd / WHEEL_RADIUS) * FIXED_DT;

    this.braking =
      !input.hold &&
      ((input.brake > 0.1 && vFwd > 1.0) || (input.throttle > 0.1 && vFwd < -1.0));
    this.drifting =
      this.grounded &&
      ((input.drift && Math.abs(vFwd) > 6.0) || (Math.abs(vLat) > 5.2 && Math.abs(vFwd) > 8.0));

    // Desired pitch/roll angular velocity aligns car's Up smoothly to ground normal (or world Up in air)
    if (this.grounded) {
      this.targetUp.copy(this.avgNormal);
    } else {
      this.targetUp.set(0, 1, 0);
    }
    this.crossTmp.crossVectors(this.localUp, this.targetUp);
    const alignGain = this.grounded ? 10.0 : 5.5;
    this.desiredNonYawAng.copy(this.crossTmp).multiplyScalar(alignGain);
    // Clamp pitch/roll correction rate so jumps/landings stay natural
    const prMag = this.desiredNonYawAng.length();
    if (prMag > 5.0) {
      this.desiredNonYawAng.multiplyScalar(5.0 / prMag);
    }

    // Decompose current angular velocity into yaw (around localUp) + pitch/roll (orthogonal)
    const yawRateCurrent = this.angvel.dot(this.localUp);
    const curNonYawX = this.angvel.x - this.localUp.x * yawRateCurrent;
    const curNonYawY = this.angvel.y - this.localUp.y * yawRateCurrent;
    const curNonYawZ = this.angvel.z - this.localUp.z * yawRateCurrent;

    let nextYawRate = yawRateCurrent;

    if (this.grounded) {
      this.offTrack = clampedOffTrack;
      const offTrack = clampedOffTrack;
      // Off-track surface cap: ~52% of normal max speed when fully outside the chalk outline
      const effectiveMaxSpeed = params.maxSpeed * THREE.MathUtils.lerp(1.0, 0.52, offTrack);
      const offTrackTorqueMult = THREE.MathUtils.lerp(1.0, 0.72, offTrack);

      // Longitudinal acceleration / braking / reverse
      let accel = 0;
      if (input.hold) {
        // Starting-grid hold: cancel any longitudinal velocity without ever engaging reverse
        accel = -vFwd / FIXED_DT;
      } else if (input.throttle > 0.01) {
        if (vFwd < -0.6) {
          accel = params.brakeDecel * input.throttle;
        } else if (vFwd <= effectiveMaxSpeed) {
          const speedRatio = Math.max(0, Math.min(1, vFwd / Math.max(1, effectiveMaxSpeed)));
          const torqueCurve = 1.28 - 0.62 * speedRatio;
          accel = params.engineAccel * offTrackTorqueMult * torqueCurve * input.throttle;
        }
      } else if (input.brake > 0.01) {
        if (vFwd > 0.6) {
          accel = -params.brakeDecel * input.brake;
        } else {
          const revRatio = Math.max(0, Math.min(1, -vFwd / params.reverseMaxSpeed));
          accel = -params.engineAccel * 0.65 * (1.1 - 0.5 * revRatio) * input.brake;
          if (vFwd <= -params.reverseMaxSpeed) accel = 0;
        }
      } else {
        const drag = Math.min(Math.abs(vFwd), params.coastDrag * FIXED_DT);
        accel = (-Math.sign(vFwd) * drag) / FIXED_DT;
      }

      // Smooth off-track scrub drag when carrying excess speed outside the chalk lines
      if (!input.hold && offTrack > 0.01 && Math.abs(vFwd) > effectiveMaxSpeed) {
        const excess = Math.abs(vFwd) - effectiveMaxSpeed;
        const scrubDecel = Math.min(excess / FIXED_DT, (15.0 + excess * 1.35) * offTrack);
        accel -= Math.sign(vFwd) * scrubDecel;
      }

      if (input.drift && Math.abs(vFwd) > 4.0) {
        accel -= Math.sign(vFwd) * 2.2;
      }

      const fwdImpulse = accel * mass * FIXED_DT;

      // Determine wall orientation & whether player is steering away from the barrier
      let noseDotWall = 1;
      let awayYawSign = 0;
      let steeringAway = false;
      if (inWallSlide) {
        const wn = this.activeWallNormal;
        noseDotWall = this.localFwd.x * wn.x + this.localFwd.z * wn.z;
        // Cross(localFwd, wn).y gives the yaw sign that turns the nose AWAY from the wall
        awayYawSign = Math.sign(this.localFwd.z * wn.x - this.localFwd.x * wn.z);
        if (awayYawSign === 0) {
          awayYawSign = input.steer !== 0 ? Math.sign(input.steer) : 1;
        }
        steeringAway = input.steer * awayYawSign > 0.05;
      }

      if (inWallSlide && noseDotWall <= 0.05 && !steeringAway) {
        const wn = this.activeWallNormal;
        // Wall tangent aligned with car's forward heading (or travel direction if dead head-on)
        let tx = -wn.z;
        let tz = wn.x;
        const fwdDotT = this.localFwd.x * tx + this.localFwd.z * tz;
        if (Math.abs(fwdDotT) < 0.12) {
          const velDotT = this.linvel.x * tx + this.linvel.z * tz;
          const bias = input.steer !== 0 ? -input.steer : velDotT;
          if (bias < 0) {
            tx = -tx;
            tz = -tz;
          }
        } else if (fwdDotT < 0) {
          tx = -tx;
          tz = -tz;
        }
        this.wallTangent.set(tx, 0, tz);

        // Car is leaning into or scraping parallel to the wall: glide smoothly along wall tangent
        this.driveImpulse.copy(this.groundFwd).multiplyScalar(fwdImpulse);
        const intoWall = this.driveImpulse.dot(wn);
        if (intoWall < 0) {
          this.driveImpulse.addScaledVector(wn, -intoWall);
        }
        if (input.throttle > 0.05 && accel > 0) {
          const curTangImpulse = this.driveImpulse.dot(this.wallTangent);
          const minGlideImpulse = fwdImpulse * 0.78;
          if (curTangImpulse < minGlideImpulse) {
            this.driveImpulse.addScaledVector(
              this.wallTangent,
              minGlideImpulse - curTangImpulse,
            );
          }
        }
        const velIntoWall = this.linvel.dot(wn);
        if (velIntoWall < 0) {
          this.driveImpulse.addScaledVector(wn, -velIntoWall * mass);
        }
      } else {
        // Normal open-track drive & lateral grip (also active immediately when steering away from a wall!)
        const grip = input.drift ? params.driftGrip : params.lateralGrip;
        const maxLatCancel = Math.abs(vLat) / FIXED_DT;
        const latDecel = input.hold ? maxLatCancel : Math.min(maxLatCancel, Math.abs(vLat) * grip);
        const latImpulse = -Math.sign(vLat) * latDecel * mass * FIXED_DT;

        this.driveImpulse
          .copy(this.groundFwd)
          .multiplyScalar(fwdImpulse)
          .addScaledVector(this.groundRight, latImpulse);

        // Still prevent pushing deeper into the wall if momentarily angled inward while peeling away
        if (inWallSlide) {
          const intoWall = this.driveImpulse.dot(this.activeWallNormal);
          if (intoWall < 0) {
            this.driveImpulse.addScaledVector(this.activeWallNormal, -intoWall);
          }
        }
      }

      this.carBody.applyImpulse(
        { x: this.driveImpulse.x, y: this.driveImpulse.y, z: this.driveImpulse.z },
        true,
      );

      // Snappy car-relative yaw steering
      const totalHorizSpeed = Math.hypot(this.linvel.x, this.linvel.z);
      const effectiveSpeed = Math.max(Math.abs(vFwd), totalHorizSpeed);
      let moveFactor = Math.min(1, effectiveSpeed / 2.6);
      if (inWallSlide && (steeringAway || input.throttle > 0.05 || input.brake > 0.05)) {
        // Full steering authority against a barrier so peeling off is instant even from low speed
        moveFactor = Math.max(moveFactor, 0.95);
      }

      const dirSign =
        input.throttle > 0.05
          ? 1
          : input.brake > 0.05 && vFwd < 0.25
            ? -1
            : vFwd >= -0.35
              ? 1
              : -1;

      const speedNorm = Math.min(1, effectiveSpeed / params.maxSpeed);
      const speedCurve = THREE.MathUtils.lerp(params.steerLowSpeedBoost, 0.84, speedNorm);
      const driftMult = input.drift ? params.driftSteerBoost : 1.0;

      let targetYawRate = input.hold
        ? 0
        : input.steer * params.steerRate * moveFactor * speedCurve * driftMult * dirSign;

      let yawBlend = Math.min(0.45, 16.0 * FIXED_DT);
      if (inWallSlide) {
        if (steeringAway) {
          // Give extra snappy turn-away response when actively steering off the barrier
          targetYawRate *= 1.25;
          yawBlend = Math.min(0.5, 18.0 * FIXED_DT);
        } else if (noseDotWall < -0.04) {
          if (targetYawRate * awayYawSign < 0) {
            targetYawRate = 0;
          }
          if (input.throttle > 0.05 || totalHorizSpeed > 1.5) {
            const deflectRate = Math.min(3.4, 0.75 + -noseDotWall * 3.8);
            if (Math.abs(targetYawRate) < deflectRate) {
              targetYawRate = awayYawSign * deflectRate;
            }
          }
          yawBlend = Math.min(0.38, 12.0 * FIXED_DT);
        }
      }

      nextYawRate = yawRateCurrent + (targetYawRate - yawRateCurrent) * yawBlend;
    } else {
      this.offTrack = 0;
      // Gentle midair yaw nudge
      nextYawRate = yawRateCurrent + (input.steer * 0.9 - yawRateCurrent) * (2.5 * FIXED_DT);
    }

    // Blend pitch/roll angular velocity strictly with alpha <= 0.45 (mathematically oscillation-free!)
    const prBlend = this.grounded ? 0.35 : 0.2;
    const nextNonYawX = curNonYawX + (this.desiredNonYawAng.x - curNonYawX) * prBlend;
    const nextNonYawY = curNonYawY + (this.desiredNonYawAng.y - curNonYawY) * prBlend;
    const nextNonYawZ = curNonYawZ + (this.desiredNonYawAng.z - curNonYawZ) * prBlend;

    this.carBody.setAngvel(
      {
        x: nextNonYawX + this.localUp.x * nextYawRate,
        y: nextNonYawY + this.localUp.y * nextYawRate,
        z: nextNonYawZ + this.localUp.z * nextYawRate,
      },
      true,
    );

    // Step Rapier simulation by exact FIXED_DT
    this.world.step();

    // 3. Clean post-step arcade wall bounce & non-flickering slide resolution
    const touchingWallPost = this.sampleWallContactNormal(this.postWallNormal, true);
    if (touchingWallPost) {
      this.activeWallNormal.copy(this.postWallNormal);
      this.wallSlideTimer = 0.18;

      const postVel = this.carBody.linvel();
      let vx = postVel.x;
      const vy = postVel.y;
      let vz = postVel.z;

      const wn = this.postWallNormal;
      const preIntoWall = -(this.preLinvel.x * wn.x + this.preLinvel.z * wn.z);
      const postNormalSpeed = vx * wn.x + vz * wn.z;

      // Never allow velocity to remain directed into the wall
      if (postNormalSpeed < 0) {
        vx -= wn.x * postNormalSpeed;
        vz -= wn.z * postNormalSpeed;
      }

      if (!this.wasTouchingWall && this.wallBounceCooldown <= 0 && preIntoWall > 2.2) {
        this.lastWallImpactSpeed = preIntoWall;
      }

      if (!this.wasTouchingWall && this.wallBounceCooldown <= 0 && preIntoWall > 3.5) {
        // Crisp single-shot arcade bounce on initial hard hit (cooldown prevents double-bounce!)
        this.wallBounceCooldown = 0.22;
        const bounceSpeed = Math.min(7.5, preIntoWall * params.wallRestitution);
        const tangX = vx - wn.x * (vx * wn.x + vz * wn.z);
        const tangZ = vz - wn.z * (vx * wn.x + vz * wn.z);
        vx = wn.x * bounceSpeed + tangX * 0.94;
        vz = wn.z * bounceSpeed + tangZ * 0.94;
      } else if (postNormalSpeed < 0.08) {
        // Subtle 0.08 m/s release so hull glides flush along the wall without bouncing off & re-hitting
        const sep = 0.08 - Math.max(0, postNormalSpeed);
        vx += wn.x * sep;
        vz += wn.z * sep;
      }

      this.carBody.setLinvel({ x: vx, y: vy, z: vz }, true);

      // Keep corner impacts smooth by capping violent angular spikes
      const postAv = this.carBody.angvel();
      const clampedYaw = THREE.MathUtils.clamp(postAv.y, -4.0, 4.0);
      this.carBody.setAngvel(
        { x: postAv.x * 0.35, y: clampedYaw, z: postAv.z * 0.35 },
        true,
      );
    }
    this.wasTouchingWall = touchingWallPost;

    // Clamp top horizontal speed gently
    const finalVel = this.carBody.linvel();
    const hSpeed = Math.hypot(finalVel.x, finalVel.z);
    const hardCap = params.maxSpeed * 1.15;
    if (hSpeed > hardCap) {
      const s = hardCap / hSpeed;
      this.carBody.setLinvel({ x: finalVel.x * s, y: finalVel.y, z: finalVel.z * s }, true);
    }

    Object.assign(this.currPose, this.capturePose());
  }

  private capturePose(): VehiclePose {
    const t = this.carBody.translation();
    const r = this.carBody.rotation();
    let flags = 0;
    if (this.grounded) flags |= FLAG_GROUNDED;
    if (this.drifting) flags |= FLAG_DRIFTING;
    if (this.braking) flags |= FLAG_BRAKING;
    return {
      px: t.x,
      py: t.y,
      pz: t.z,
      qx: r.x,
      qy: r.y,
      qz: r.z,
      qw: r.w,
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      flags,
    };
  }

  getInterpolatedPose(alpha: number, outPos: THREE.Vector3, outQuat: THREE.Quaternion): {
    steerAngle: number;
    wheelSpin: number;
  } {
    const a = this.prevPose;
    const b = this.currPose;
    outPos.set(
      a.px + (b.px - a.px) * alpha,
      a.py + (b.py - a.py) * alpha,
      a.pz + (b.pz - a.pz) * alpha,
    );
    const q0 = new THREE.Quaternion(a.qx, a.qy, a.qz, a.qw);
    const q1 = new THREE.Quaternion(b.qx, b.qy, b.qz, b.qw);
    outQuat.slerpQuaternions(q0, q1, alpha);
    return {
      steerAngle: a.steerAngle + (b.steerAngle - a.steerAngle) * alpha,
      wheelSpin: a.wheelSpin + (b.wheelSpin - a.wheelSpin) * alpha,
    };
  }

  consumeWallImpactSpeed(): number {
    const s = this.lastWallImpactSpeed;
    this.lastWallImpactSpeed = 0;
    return s;
  }

  consumeLandingIntensity(): number {
    const v = this.lastLandingIntensity;
    this.lastLandingIntensity = 0;
    return v;
  }

  getVelocity(out: THREE.Vector3): THREE.Vector3 {
    const v = this.carBody.linvel();
    return out.set(v.x, v.y, v.z);
  }

  getDebugInfo(): PhysicsDebugInfo {
    const lv = this.carBody.linvel();
    const av = this.carBody.angvel();
    return {
      wheelRays: this.dbgWheelRays,
      groundedCount: this.dbgGroundedCount,
      wallContactCount: this.dbgWallContactCount,
      wallSlideTimer: this.wallSlideTimer,
      wallMinDist: this.dbgWallMinDist,
      wallFlipped: this.dbgWallFlipped,
      wallNormal: this.wallSlideTimer > 0 ? this.activeWallNormal : this.dbgWallNormal,
      vel: new THREE.Vector3(lv.x, lv.y, lv.z),
      driveImpulse: this.driveImpulse,
      vFwd: this.forwardSpeed,
      vLat: this.lateralSpeed,
      angVelY: av.y,
    };
  }

  getTelemetry(): CarTelemetry {
    const t = this.carBody.translation();
    const r = this.carBody.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const lv = this.carBody.linvel();

    this.rearLeftWorld
      .set(-0.52, -0.35, 0.66)
      .applyQuaternion(q)
      .add(new THREE.Vector3(t.x, t.y, t.z));
    this.rearRightWorld
      .set(0.52, -0.35, 0.66)
      .applyQuaternion(q)
      .add(new THREE.Vector3(t.x, t.y, t.z));

    return {
      speed: Math.hypot(lv.x, lv.z),
      forwardSpeed: this.forwardSpeed,
      lateralSpeed: this.lateralSpeed,
      grounded: this.grounded,
      drifting: this.drifting,
      braking: this.braking,
      offTrack: this.offTrack,
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      rearWheelWorldPositions: [this.rearLeftWorld.clone(), this.rearRightWorld.clone()],
    };
  }
}
