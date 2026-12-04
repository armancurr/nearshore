/**
 * Action mapping (§6.1). Gameplay code asks for actions, never for keys, so
 * every control is rebindable and the gamepad works through the same table.
 */
export const ACTIONS = [
  'moveForward',
  'moveBack',
  'moveLeft',
  'moveRight',
  'lookUp',
  'lookDown',
  'lookLeft',
  'lookRight',
  'jump',
  'sprint',
  'interact',
  'drop',
  'slot1',
  'slot2',
  'slot3',
  'slot4',
  'slot5',
  'slotNext',
  'slotPrev',
  'journal',
  'map',
  'attack',
  'mount',
  'camera',
  'pause',
  'debugOverlay',
  'debugTimeFaster',
  'debugTimeSlower',
] as const;

export type Action = (typeof ACTIONS)[number];

export type Binding =
  | { device: 'key'; code: string }
  | { device: 'mouse'; button: number }
  | { device: 'padButton'; button: number }
  /** A half-axis: `sign` picks which direction of the stick triggers the action. */
  | { device: 'padAxis'; axis: number; sign: 1 | -1 };

export type Bindings = Record<Action, Binding[]>;

const key = (code: string): Binding => ({ device: 'key', code });
const pad = (button: number): Binding => ({ device: 'padButton', button });
const axis = (index: number, sign: 1 | -1): Binding => ({ device: 'padAxis', axis: index, sign });

/** Standard gamepad layout: https://w3c.github.io/gamepad/#remapping */
const PAD = {
  a: 0,
  b: 1,
  x: 2,
  y: 3,
  lb: 4,
  rb: 5,
  lt: 6,
  rt: 7,
  select: 8,
  start: 9,
  l3: 10,
  dpadUp: 12,
  dpadDown: 13,
  dpadLeft: 14,
  dpadRight: 15,
} as const;

export const DEFAULT_BINDINGS: Bindings = {
  moveForward: [key('KeyW'), key('ArrowUp'), axis(1, -1)],
  moveBack: [key('KeyS'), key('ArrowDown'), axis(1, 1)],
  moveLeft: [key('KeyA'), key('ArrowLeft'), axis(0, -1)],
  moveRight: [key('KeyD'), key('ArrowRight'), axis(0, 1)],
  lookUp: [axis(3, -1)],
  lookDown: [axis(3, 1)],
  lookLeft: [axis(2, -1)],
  lookRight: [axis(2, 1)],
  jump: [key('Space'), pad(PAD.a)],
  sprint: [key('ShiftLeft'), key('ShiftRight'), pad(PAD.l3), pad(PAD.lb)],
  interact: [key('KeyE'), pad(PAD.x)],
  drop: [key('KeyG'), pad(PAD.dpadDown)],
  slot1: [key('Digit1')],
  slot2: [key('Digit2')],
  slot3: [key('Digit3')],
  slot4: [key('Digit4')],
  slot5: [key('Digit5')],
  // The mouse wheel also steps through slots (InputManager.consumeWheel).
  slotNext: [pad(PAD.dpadRight), pad(PAD.rb)],
  slotPrev: [pad(PAD.dpadLeft)],
  journal: [key('Tab'), pad(PAD.select)],
  map: [key('KeyM'), pad(PAD.dpadUp)],
  attack: [{ device: 'mouse', button: 0 }, pad(PAD.rt)],
  mount: [key('KeyF'), pad(PAD.y)],
  // First person / over the shoulder.
  camera: [key('KeyV')],
  pause: [pad(PAD.start)],
  debugOverlay: [key('F3'), key('Backquote')],
  debugTimeFaster: [key('BracketRight')],
  debugTimeSlower: [key('BracketLeft')],
};

export interface LookSettings {
  /** Radians per pixel of mouse movement. */
  mouseSensitivity: number;
  /** Radians per second at full stick deflection. */
  padSensitivity: number;
  /** Stick values below this are ignored. */
  padDeadzone: number;
  invertY: boolean;
}

export const DEFAULT_LOOK: LookSettings = {
  mouseSensitivity: 0.0022,
  padSensitivity: 2.8,
  padDeadzone: 0.15,
  invertY: false,
};

/** Rescales a stick value so the deadzone edge maps to 0 and full tilt stays 1. */
export function applyDeadzone(value: number, deadzone: number): number {
  const abs = Math.abs(value);
  if (abs <= deadzone) return 0;
  return (Math.sign(value) * (abs - deadzone)) / (1 - deadzone);
}
