import type RAPIER_NS from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import {
  approach,
  moveMode,
  PLAYER_MOVEMENT as P,
  SEA_LEVEL,
  speedFor,
  wishVelocity,
  type MoveInput,
  type MoveMode,
  type Vec3,
} from '@nearshore/sim';
import type { Physics } from '../physics/physics.ts';

export interface ControllerInput {
  move: MoveInput;
  sprint: boolean;
  /** A jump press waiting to be used. */
  jump: boolean;
}

const MAX_PITCH = THREE.MathUtils.degToRad(89);
const HALF_HEIGHT = P.height / 2 - P.radius;

/**
 * First-person character controller: Rapier's kinematic character controller
 * for collision, the shared sim rules for speeds and modes. Runs on fixed
 * steps; `renderPosition()` interpolates between them for smooth rendering.
 */
export class PlayerController {
  /** Feet position after the latest fixed step. */
  readonly position = new THREE.Vector3();
  private readonly prevPosition = new THREE.Vector3();
  private readonly velocity = new THREE.Vector3();
  yaw = 0;
  pitch = 0;
  grounded = false;
  mode: MoveMode = 'walk';

  private readonly body: RAPIER_NS.RigidBody;
  private readonly collider: RAPIER_NS.Collider;
  private readonly kcc: RAPIER_NS.KinematicCharacterController;
  private readonly spawn: Vec3;

  constructor(
    private readonly physics: Physics,
    spawn: Vec3,
    yaw = 0,
  ) {
    const { rapier, world } = physics;
    this.spawn = { ...spawn };
    this.yaw = yaw;
    this.body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased());
    this.collider = world.createCollider(rapier.ColliderDesc.capsule(HALF_HEIGHT, P.radius), this.body);

    this.kcc = world.createCharacterController(0.02);
    this.kcc.setUp({ x: 0, y: 1, z: 0 });
    this.kcc.setMaxSlopeClimbAngle(THREE.MathUtils.degToRad(P.maxSlopeDeg));
    this.kcc.setMinSlopeSlideAngle(THREE.MathUtils.degToRad(P.maxSlopeDeg + 5));
    this.kcc.enableAutostep(P.stepHeight, 0.2, false);
    this.kcc.enableSnapToGround(0.4);
    this.kcc.setSlideEnabled(true);

    this.teleport(spawn);
  }

  teleport(p: Vec3): void {
    this.position.set(p.x, p.y + 0.05, p.z);
    this.prevPosition.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.body.setTranslation(this.bodyCenter(this.position), true);
    this.physics.world.step();
  }

  /** Mouse/stick look, applied every render frame for zero added latency. */
  addLook(dYaw: number, dPitch: number): void {
    this.yaw = (this.yaw + dYaw) % (Math.PI * 2);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -MAX_PITCH, MAX_PITCH);
  }

  fixedStep(dt: number, input: ControllerInput): void {
    this.prevPosition.copy(this.position);

    this.mode = moveMode(this.position.y, input.sprint, input.move.y > 0.1);
    const wish = wishVelocity(input.move, this.yaw, speedFor(this.mode));

    if (this.mode === 'swim') {
      const h = approach({ x: this.velocity.x, z: this.velocity.z }, wish, P.groundAccel * 0.4 * dt);
      this.velocity.x = h.x;
      this.velocity.z = h.z;
      // Float with the head above water; bob toward the float line.
      const floatY = SEA_LEVEL - P.floatDepth;
      this.velocity.y = THREE.MathUtils.clamp((floatY - this.position.y) * 4, -3, 3);
    } else {
      const accel = this.grounded ? P.groundAccel : P.airAccel;
      const h = approach({ x: this.velocity.x, z: this.velocity.z }, wish, accel * dt);
      this.velocity.x = h.x;
      this.velocity.z = h.z;
      if (this.grounded && input.jump) {
        this.velocity.y = P.jumpSpeed;
        this.grounded = false;
      } else {
        this.velocity.y -= P.gravity * dt;
      }
    }

    const desired = { x: this.velocity.x * dt, y: this.velocity.y * dt, z: this.velocity.z * dt };
    this.kcc.computeColliderMovement(this.collider, desired);
    const moved = this.kcc.computedMovement();
    this.grounded = this.kcc.computedGrounded();

    this.position.x += moved.x;
    this.position.y += moved.y;
    this.position.z += moved.z;

    // Landed or bumped a ceiling: stop vertical motion.
    if ((this.grounded && this.velocity.y < 0) || (this.velocity.y > 0 && moved.y < desired.y * 0.5)) {
      this.velocity.y = 0;
    }
    // Blocked horizontally (tree, wall): don't keep pushing into it.
    if (dt > 0) {
      if (Math.abs(moved.x) < Math.abs(desired.x) * 0.5) this.velocity.x = moved.x / dt;
      if (Math.abs(moved.z) < Math.abs(desired.z) * 0.5) this.velocity.z = moved.z / dt;
    }

    this.body.setNextKinematicTranslation(this.bodyCenter(this.position));
    this.physics.world.step();

    if (this.position.y < -60) this.teleport(this.spawn);
  }

  /** Feet position interpolated between the last two fixed steps. */
  renderPosition(alpha: number, out: THREE.Vector3): THREE.Vector3 {
    return out.lerpVectors(this.prevPosition, this.position, alpha);
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  private bodyCenter(feet: THREE.Vector3): RAPIER_NS.Vector3 {
    return { x: feet.x, y: feet.y + P.height / 2, z: feet.z };
  }
}
