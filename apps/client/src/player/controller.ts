import * as THREE from 'three';
import {
  CHARACTER_STEP,
  createCharacter,
  stepCharacter,
  type CharacterInput,
  type CharacterState,
  type CollisionWorld,
  type MoveInput,
  type MoveMode,
  type Vec3,
} from '@nearshore/sim';

export interface ControllerInput {
  move: MoveInput;
  sprint: boolean;
  /** A jump press waiting to be used. */
  jump: boolean;
}

const MAX_PITCH = THREE.MathUtils.degToRad(89);
/** Visual correction after a server reconcile decays with this rate (1/s). */
const CORRECTION_DECAY = 12;

/**
 * First-person character: the shared sim controller (`stepCharacter`) on
 * fixed steps, so the server runs exactly the same movement. Look is applied
 * every render frame; `renderPosition()` interpolates between steps, and
 * server corrections are smoothed out instead of snapping the camera.
 */
export class PlayerController {
  state: CharacterState;
  private prev: CharacterState;
  yaw = 0;
  pitch = 0;
  /** Render offset left over from a reconcile; fades to zero. */
  private readonly correction = new THREE.Vector3();

  constructor(
    private readonly world: CollisionWorld,
    private readonly spawn: Vec3,
    yaw = 0,
  ) {
    this.state = createCharacter(spawn.x, spawn.y, spawn.z);
    this.prev = this.state;
    this.yaw = yaw;
  }

  teleport(p: Vec3): void {
    this.state = createCharacter(p.x, p.y, p.z);
    this.prev = this.state;
    this.correction.set(0, 0, 0);
  }

  /** Mouse/stick look, applied every render frame for zero added latency. */
  addLook(dYaw: number, dPitch: number): void {
    this.yaw = (this.yaw + dYaw) % (Math.PI * 2);
    this.pitch = THREE.MathUtils.clamp(this.pitch + dPitch, -MAX_PITCH, MAX_PITCH);
  }

  /** One fixed step (`CHARACTER_STEP`). Returns the input it used, for the server. */
  fixedStep(input: ControllerInput): CharacterInput {
    const step: CharacterInput = { mx: input.move.x, my: input.move.y, yaw: this.yaw, sprint: input.sprint, jump: input.jump };
    this.prev = this.state;
    this.state = stepCharacter(this.world, this.state, step, CHARACTER_STEP);
    if (this.state.y < -60) this.teleport(this.spawn);
    return step;
  }

  /**
   * Server correction: replace the state with the server's and replay the
   * inputs it hasn't seen yet. Any visible jump is smoothed out.
   */
  reconcile(server: CharacterState, pending: readonly CharacterInput[]): void {
    let s = server;
    for (const input of pending) s = stepCharacter(this.world, s, input, CHARACTER_STEP);
    const dx = this.state.x - s.x;
    const dy = this.state.y - s.y;
    const dz = this.state.z - s.z;
    if (dx * dx + dy * dy + dz * dz > 25) {
      // Far off (teleport, respawn): snap.
      this.correction.set(0, 0, 0);
    } else {
      this.correction.x += dx;
      this.correction.y += dy;
      this.correction.z += dz;
    }
    this.prev = { ...this.prev, x: this.prev.x - dx, y: this.prev.y - dy, z: this.prev.z - dz };
    this.state = s;
  }

  /** Feet position interpolated between the last two fixed steps, plus any fading correction. */
  renderPosition(alpha: number, dt: number, out: THREE.Vector3): THREE.Vector3 {
    this.correction.multiplyScalar(Math.exp(-CORRECTION_DECAY * dt));
    return out
      .set(
        this.prev.x + (this.state.x - this.prev.x) * alpha,
        this.prev.y + (this.state.y - this.prev.y) * alpha,
        this.prev.z + (this.state.z - this.prev.z) * alpha,
      )
      .add(this.correction);
  }

  get grounded(): boolean {
    return this.state.grounded;
  }

  get mode(): MoveMode {
    return this.state.mode;
  }

  get speed(): number {
    return Math.hypot(this.state.vx, this.state.vz);
  }
}
