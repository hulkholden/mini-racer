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
  steerAngle: number;
  wheelSpin: number;
  rearWheelWorldPositions: [THREE.Vector3, THREE.Vector3];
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
  private readonly wallCollider: RAPIER.Collider;
  private readonly groundOnlyFilter: (collider: RAPIER.Collider) => boolean;
  private readonly spawn: TrackSpawn;

  private steerAngle = 0;
  private wheelSpin = 0;
  private grounded = false;
  private drifting = false;
  private braking = false;
  private forwardSpeed = 0;
  private lateralSpeed = 0;
  private wasTouchingWall = false;
  private lastWallImpactSpeed = 0;
  private airborneTicks = 0;
  private peakFallSpeed = 0;
  private lastLandingIntensity = 0;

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
    wallCollider: RAPIER.Collider,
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

    // Static raised arcade walls: zero friction & zero Rapier restitution so cars glide cleanly
    // without catching on triangle seams; crisp one-shot bounce is handled by our arcade resolver.
    const wallBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    const wallDesc = RAPIER.ColliderDesc.trimesh(
      colliderData.wallVertices,
      colliderData.wallIndices,
    )
      .setFriction(0.0)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0.0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const wallCollider = world.createCollider(wallDesc, wallBody);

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
    // Total half-extents: X = 0.32 + 0.24 = 0.56m, Y = 0.06 + 0.24 = 0.30m, Z = 0.72 + 0.24 = 0.96m
    const chassisDesc = RAPIER.ColliderDesc.roundCuboid(0.32, 0.06, 0.72, 0.24)
      .setMass(1.0)
      .setFriction(0.0)
      .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
      .setRestitution(0.0)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Min);
    const carCollider = world.createCollider(chassisDesc, carBody);

    return new ArcadeCarPhysics(world, carBody, carCollider, groundCollider, wallCollider, spawn);
  }

  reset(): void {
    const q = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      this.spawn.headingYaw,
    );
    this.carBody.setTranslation(
      { x: this.spawn.position.x, y: this.spawn.position.y, z: this.spawn.position.z },
      true,
    );
    this.carBody.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true);
    this.carBody.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.carBody.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.steerAngle = 0;
    this.wheelSpin = 0;
    this.grounded = false;
    this.drifting = false;
    this.braking = false;
    this.forwardSpeed = 0;
    this.lateralSpeed = 0;
    this.wasTouchingWall = false;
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
  private sampleWallContactNormal(outNormal: THREE.Vector3): boolean {
    let nx = 0;
    let nz = 0;
    let count = 0;

    this.world.contactPair(this.carCollider, this.wallCollider, (manifold, flipped) => {
      const nContacts = manifold.numContacts();
      if (nContacts === 0) return;

      let touching = false;
      for (let i = 0; i < nContacts; i++) {
        if (manifold.contactDist(i) <= 0.05) {
          touching = true;
          break;
        }
      }
      if (!touching) return;

      const n = manifold.normal();
      // Verified against Rapier: flipped=true means normal already points wall -> car (inward);
      // flipped=false means normal points car -> wall (outward), so negate it.
      const sign = flipped ? 1 : -1;
      nx += n.x * sign;
      nz += n.z * sign;
      count++;
    });

    if (count === 0) return false;
    const len = Math.hypot(nx, nz);
    if (len < 1e-4) return false;
    outNormal.set(nx / len, 0, nz / len);
    return true;
  }

  step(input: CarInput, params: PhysicsParams): void {
    Object.assign(this.prevPose, this.currPose);
    this.lastWallImpactSpeed = 0;
    this.lastLandingIntensity = 0;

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

    // Check active wall contact from previous tick so drive/steering never fight the wall
    const touchingWallPre = this.sampleWallContactNormal(this.wallNormal);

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

      if (hit && hit.timeOfImpact <= rayLength) {
        groundedCount++;
        this.avgNormal.x += hit.normal.x;
        this.avgNormal.y += hit.normal.y;
        this.avgNormal.z += hit.normal.z;
        totalCompression += Math.max(0, (rayLength - hit.timeOfImpact) / params.suspensionRest);
      }
    }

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
      (input.brake > 0.1 && vFwd > 1.0) || (input.throttle > 0.1 && vFwd < -1.0);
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
      // Longitudinal acceleration / braking / reverse
      let accel = 0;
      if (input.throttle > 0.01) {
        if (vFwd < -0.6) {
          accel = params.brakeDecel * input.throttle;
        } else {
          const speedRatio = Math.max(0, Math.min(1, vFwd / params.maxSpeed));
          const torqueCurve = 1.28 - 0.62 * speedRatio;
          accel = params.engineAccel * torqueCurve * input.throttle;
          if (vFwd >= params.maxSpeed) accel = 0;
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

      if (input.drift && Math.abs(vFwd) > 4.0) {
        accel -= Math.sign(vFwd) * 2.2;
      }

      const fwdImpulse = accel * mass * FIXED_DT;

      // Lateral grip (softened slightly while touching a wall so car glides freely along the barrier)
      const baseGrip = input.drift ? params.driftGrip : params.lateralGrip;
      const grip = touchingWallPre ? Math.min(baseGrip, 2.5) : baseGrip;
      const maxLatCancel = Math.abs(vLat) / FIXED_DT;
      const latDecel = Math.min(maxLatCancel, Math.abs(vLat) * grip);
      const latImpulse = -Math.sign(vLat) * latDecel * mass * FIXED_DT;

      this.driveImpulse
        .copy(this.groundFwd)
        .multiplyScalar(fwdImpulse)
        .addScaledVector(this.groundRight, latImpulse);

      // Strip any component of drive/grip impulse pushing INTO the wall
      if (touchingWallPre) {
        const intoWall = this.driveImpulse.dot(this.wallNormal);
        if (intoWall < 0) {
          this.driveImpulse.addScaledVector(this.wallNormal, -intoWall);
        }
      }

      this.carBody.applyImpulse(
        { x: this.driveImpulse.x, y: this.driveImpulse.y, z: this.driveImpulse.z },
        true,
      );

      // Snappy car-relative yaw steering
      const absSpeed = Math.abs(vFwd);
      const moveFactor = Math.min(1, absSpeed / 2.6);
      const dirSign = vFwd >= -0.25 ? 1 : -1;
      const speedNorm = Math.min(1, absSpeed / params.maxSpeed);
      const speedCurve = THREE.MathUtils.lerp(params.steerLowSpeedBoost, 0.84, speedNorm);
      const driftMult = input.drift ? params.driftSteerBoost : 1.0;

      let targetYawRate =
        input.steer * params.steerRate * moveFactor * speedCurve * driftMult * dirSign;

      let yawBlend = Math.min(0.45, 16.0 * FIXED_DT);
      if (touchingWallPre) {
        const noseDotWall =
          this.localFwd.x * this.wallNormal.x + this.localFwd.z * this.wallNormal.z;
        // Cross(localFwd, wallNormal).y gives the yaw sign that turns the nose AWAY from the wall
        const awayYawSign = Math.sign(
          this.localFwd.z * this.wallNormal.x - this.localFwd.x * this.wallNormal.z,
        );

        if (noseDotWall < -0.04 && awayYawSign !== 0) {
          // Don't let steering jam the nose deeper into the barrier
          if (targetYawRate * awayYawSign < 0) {
            targetYawRate = 0;
          }
          // Smoothly guide the nose parallel to the barrier when driving forward against it
          if (input.throttle > 0.1 || vFwd > 1.2) {
            targetYawRate += awayYawSign * Math.min(2.4, -noseDotWall * 3.4);
          }
        }
        yawBlend = Math.min(0.32, 10.0 * FIXED_DT);
      }

      nextYawRate = yawRateCurrent + (targetYawRate - yawRateCurrent) * yawBlend;
    } else {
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

    // 3. Clean post-step arcade wall bounce & anti-stick slide resolution
    const touchingWallPost = this.sampleWallContactNormal(this.postWallNormal);
    if (touchingWallPost) {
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

      if (!this.wasTouchingWall && preIntoWall > 2.2) {
        this.lastWallImpactSpeed = preIntoWall;
      }

      if (!this.wasTouchingWall && preIntoWall > 3.0) {
        // Crisp single-shot arcade bounce on initial hit while preserving tangential glide
        const bounceSpeed = Math.min(8.5, preIntoWall * params.wallRestitution);
        const tangX = vx - wn.x * (vx * wn.x + vz * wn.z);
        const tangZ = vz - wn.z * (vx * wn.x + vz * wn.z);
        vx = wn.x * bounceSpeed + tangX * 0.92;
        vz = wn.z * bounceSpeed + tangZ * 0.92;
      } else if (postNormalSpeed < 0.55) {
        // Gentle separation cushion so the car never sticks or grinds against the wall
        const sep = 0.55 - Math.max(0, postNormalSpeed);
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

    // Safety net: auto-reset if car somehow escapes far below track
    const postPos = this.carBody.translation();
    if (postPos.y < -8) {
      this.reset();
      return;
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
      steerAngle: this.steerAngle,
      wheelSpin: this.wheelSpin,
      rearWheelWorldPositions: [this.rearLeftWorld.clone(), this.rearRightWorld.clone()],
    };
  }
}
