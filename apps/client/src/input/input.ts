import {
  ACTIONS,
  applyDeadzone,
  DEFAULT_BINDINGS,
  DEFAULT_LOOK,
  type Action,
  type Binding,
  type Bindings,
  type LookSettings,
} from './actions.ts';

/** Keys the browser should never act on while playing (scrolling, find bar, …). */
const SWALLOWED_KEYS = new Set(['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'F3', 'Tab']);

/**
 * Input layer (§6.1): Pointer Lock + keyboard + mouse + Gamepad API, resolved
 * through an action-mapping table.
 *
 * Call `poll()` once per frame. `value()`/`held()` give the current state;
 * `pressed()` is true for one poll after an action goes down; `consume()`
 * latches a press until a fixed-step consumer takes it (so a jump tapped
 * between physics steps is never lost).
 */
export class InputManager {
  bindings: Bindings;
  look: LookSettings;

  private readonly keys = new Set<string>();
  private readonly mouseButtons = new Set<number>();
  /** Went down since the last poll, so a tap shorter than one frame still counts. */
  private readonly tappedKeys = new Set<string>();
  private readonly tappedButtons = new Set<number>();
  private mouseDX = 0;
  private mouseDY = 0;
  private wheel = 0;
  private pad: Gamepad | null = null;
  private readonly values = new Map<Action, number>();
  private readonly prevHeld = new Set<Action>();
  private readonly justPressed = new Set<Action>();
  private readonly latched = new Set<Action>();
  private padActive = false;
  private readonly lockListeners = new Set<(active: boolean) => void>();
  private readonly disposers: (() => void)[] = [];

  constructor(
    private readonly canvas: HTMLCanvasElement,
    bindings: Bindings = DEFAULT_BINDINGS,
    look: LookSettings = DEFAULT_LOOK,
  ) {
    this.bindings = structuredClone(bindings);
    this.look = { ...look };

    this.listen(window, 'keydown', (e) => {
      const debugKey = this.bindings.debugOverlay.some((b) => b.device === 'key' && b.code === e.code);
      if (!this.active && !debugKey) return;
      if (SWALLOWED_KEYS.has(e.code)) e.preventDefault();
      if (!e.repeat) this.tappedKeys.add(e.code);
      this.keys.add(e.code);
    });
    this.listen(window, 'keyup', (e) => this.keys.delete(e.code));
    this.listen(canvas, 'mousedown', (e) => {
      if (!this.pointerLocked) return;
      this.mouseButtons.add(e.button);
      this.tappedButtons.add(e.button);
    });
    this.listen(window, 'mouseup', (e) => this.mouseButtons.delete(e.button));
    this.listen(window, 'mousemove', (e) => {
      if (!this.pointerLocked) return;
      this.mouseDX += e.movementX;
      this.mouseDY += e.movementY;
    });
    this.listen(window, 'wheel', (e) => {
      if (!this.pointerLocked) return;
      // Pixels; line-mode wheels report ~3 lines per notch. Trackpads send many small deltas.
      this.wheel += e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    });
    this.listen(window, 'blur', () => this.releaseAll());
    this.listen(document, 'pointerlockchange', () => {
      if (!this.pointerLocked) this.releaseAll();
      this.emitActive();
    });
    this.listen(window, 'gamepaddisconnected', () => {
      this.pad = null;
      if (this.padActive) {
        this.padActive = false;
        this.emitActive();
      }
    });
  }

  get pointerLocked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** True while the game should react to input: pointer locked, or playing on a gamepad. */
  get active(): boolean {
    return this.pointerLocked || this.padActive;
  }

  async requestPointerLock(): Promise<void> {
    if (this.pointerLocked) return;
    try {
      // Raw mouse input where supported (no OS acceleration).
      await this.canvas.requestPointerLock({ unadjustedMovement: true });
    } catch {
      try {
        await this.canvas.requestPointerLock();
      } catch {
        // User gesture missing or lock denied; the overlay stays up.
      }
    }
  }

  /** Leaves play mode (pointer lock and gamepad play). */
  release(): void {
    this.padActive = false;
    this.releaseAll();
    if (this.pointerLocked) document.exitPointerLock();
    else this.emitActive();
  }

  onActiveChange(listener: (active: boolean) => void): () => void {
    this.lockListeners.add(listener);
    return () => this.lockListeners.delete(listener);
  }

  poll(suspended = false): void {
    this.pad = suspended ? null : firstGamepad();
    if (this.pad && !this.padActive && !this.pointerLocked && this.pad.buttons.some((b) => b.pressed)) {
      this.padActive = true;
      this.emitActive();
    }

    this.justPressed.clear();
    for (const action of ACTIONS) {
      const debug = action === 'debugOverlay';
      const v = !suspended && (this.active || debug) ? this.resolve(this.bindings[action], debug) : 0;
      this.values.set(action, v);
      const isHeld = v > 0.5;
      if (isHeld && !this.prevHeld.has(action)) {
        this.justPressed.add(action);
        this.latched.add(action);
      }
      if (isHeld) this.prevHeld.add(action);
      else this.prevHeld.delete(action);
    }
    this.tappedKeys.clear();
    this.tappedButtons.clear();
  }

  /** Analog value 0..1 (keys and buttons are 0 or 1). */
  value(action: Action): number {
    return this.values.get(action) ?? 0;
  }

  held(action: Action): boolean {
    return this.value(action) > 0.5;
  }

  pressed(action: Action): boolean {
    return this.justPressed.has(action);
  }

  /** True once per press, whenever the consumer gets around to asking. */
  consume(action: Action): boolean {
    return this.latched.delete(action);
  }

  /** Movement axes: x = strafe right, y = forward. */
  move(): { x: number; y: number } {
    return {
      x: this.value('moveRight') - this.value('moveLeft'),
      y: this.value('moveForward') - this.value('moveBack'),
    };
  }

  /** Mouse wheel notches since the last call (positive = scrolled down / toward the user). */
  consumeWheel(): number {
    const NOTCH = 60;
    const steps = Math.trunc(this.wheel / NOTCH);
    this.wheel -= steps * NOTCH;
    return steps;
  }

  /** Look delta in radians since the last call (mouse + right stick). */
  consumeLook(dt: number): { yaw: number; pitch: number } {
    const { mouseSensitivity, padSensitivity, invertY } = this.look;
    const ySign = invertY ? -1 : 1;
    let yaw = -this.mouseDX * mouseSensitivity;
    let pitch = -this.mouseDY * mouseSensitivity * ySign;
    this.mouseDX = 0;
    this.mouseDY = 0;
    yaw += (this.value('lookLeft') - this.value('lookRight')) * padSensitivity * dt;
    pitch += (this.value('lookUp') - this.value('lookDown')) * padSensitivity * dt * ySign;
    return { yaw, pitch };
  }

  dispose(): void {
    for (const off of this.disposers) off();
    this.disposers.length = 0;
    this.lockListeners.clear();
  }

  private resolve(bindings: readonly Binding[], allowUnlockedKeys: boolean): number {
    let v = 0;
    for (const b of bindings) {
      v = Math.max(v, this.bindingValue(b, allowUnlockedKeys));
      if (v >= 1) break;
    }
    return v;
  }

  private bindingValue(b: Binding, allowUnlockedKeys: boolean): number {
    switch (b.device) {
      case 'key':
        return (allowUnlockedKeys || this.pointerLocked) && (this.keys.has(b.code) || this.tappedKeys.has(b.code)) ? 1 : 0;
      case 'mouse':
        return this.pointerLocked && (this.mouseButtons.has(b.button) || this.tappedButtons.has(b.button)) ? 1 : 0;
      case 'padButton':
        return this.pad?.buttons[b.button]?.value ?? 0;
      case 'padAxis': {
        const raw = this.pad?.axes[b.axis] ?? 0;
        return Math.max(0, applyDeadzone(raw, this.look.padDeadzone) * b.sign);
      }
    }
  }

  private releaseAll(): void {
    this.keys.clear();
    this.mouseButtons.clear();
    this.tappedKeys.clear();
    this.tappedButtons.clear();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.wheel = 0;
    this.latched.clear();
  }

  private emitActive(): void {
    for (const listener of this.lockListeners) listener(this.active);
  }

  private listen<K extends keyof WindowEventMap | 'pointerlockchange'>(
    target: Window | Document | HTMLElement,
    type: K,
    handler: (e: K extends keyof WindowEventMap ? WindowEventMap[K] : Event) => void,
  ): void {
    target.addEventListener(type, handler as EventListener);
    this.disposers.push(() => target.removeEventListener(type, handler as EventListener));
  }
}

function firstGamepad(): Gamepad | null {
  if (!('getGamepads' in navigator)) return null;
  for (const pad of navigator.getGamepads()) {
    if (pad?.connected) return pad;
  }
  return null;
}
