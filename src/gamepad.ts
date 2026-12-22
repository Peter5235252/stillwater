/**
 * Standard-mapping gamepad reader for Stillwater.
 * Pure helpers are exported for tests; GamepadReader tracks button edges across polls.
 */

export interface GamepadSnapshot {
  id: string;
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  triggerForward: number;
  triggerBack: number;
  jumpHeld: boolean;
  diveHeld: boolean;
  sprintHeld: boolean;
  jumpPressed: boolean;
  divePressed: boolean;
  interactPressed: boolean;
  zoomPressed: boolean;
  photoPressed: boolean;
  cameraPressed: boolean;
  pausePressed: boolean;
}

export interface GamepadPollResult {
  snapshot: GamepadSnapshot | null;
  connected: boolean;
  id: string;
  connectionChanged: boolean;
}

const STICK_DEADZONE = 0.16;

export function applyDeadzone(value: number, deadzone = STICK_DEADZONE): number {
  if (!Number.isFinite(value)) return 0;
  const mag = Math.abs(value);
  if (mag <= deadzone) return 0;
  return Math.sign(value) * Math.min(1, (mag - deadzone) / (1 - deadzone));
}

function buttonValue(pad: Gamepad, index: number): number {
  const b = pad.buttons[index];
  if (!b) return 0;
  const value = typeof b.value === 'number' ? b.value : b.pressed ? 1 : 0;
  return Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0;
}

function buttonDown(pad: Gamepad, index: number): boolean {
  const b = pad.buttons[index];
  if (!b) return false;
  return Boolean(b.pressed) || (typeof b.value === 'number' && b.value > 0.5);
}

function axisValue(pad: Gamepad, index: number): number {
  const a = pad.axes[index];
  return typeof a === 'number' && Number.isFinite(a) ? Math.max(-1, Math.min(1, a)) : 0;
}

export function mapGamepad(
  pad: Gamepad,
  prevButtons: readonly boolean[] = []
): { snapshot: GamepadSnapshot; buttons: boolean[] } {
  const buttons = pad.buttons.map((_, i) => buttonDown(pad, i));
  const edge = (i: number) => Boolean(buttons[i]) && !prevButtons[i];

  const dpadX = (buttons[15] ? 1 : 0) - (buttons[14] ? 1 : 0);
  const dpadY = (buttons[13] ? 1 : 0) - (buttons[12] ? 1 : 0);
  const moveX = Math.max(-1, Math.min(1, applyDeadzone(axisValue(pad, 0)) + dpadX));
  const moveY = Math.max(-1, Math.min(1, applyDeadzone(axisValue(pad, 1)) + dpadY));
  const lookX = applyDeadzone(axisValue(pad, 2), 0.14);
  const lookY = applyDeadzone(axisValue(pad, 3), 0.14);

  const triggerForward = buttonValue(pad, 7) > 0.05 ? buttonValue(pad, 7) : buttons[7] ? 1 : 0;
  const triggerBack = buttonValue(pad, 6) > 0.05 ? buttonValue(pad, 6) : buttons[6] ? 1 : 0;

  return {
    buttons,
    snapshot: {
      id: pad.id || 'Gamepad',
      moveX,
      moveY,
      lookX,
      lookY,
      triggerForward,
      triggerBack,
      jumpHeld: buttons[0],
      diveHeld: buttons[1],
      sprintHeld: buttons[4],
      jumpPressed: edge(0),
      divePressed: edge(1),
      interactPressed: edge(2),
      zoomPressed: edge(3),
      photoPressed: edge(5),
      cameraPressed: edge(8),
      pausePressed: edge(9),
    },
  };
}

export class GamepadReader {
  private prevButtons: boolean[] = [];
  private lastConnected = false;
  private lastId = '';

  poll(): GamepadPollResult {
    let pad: Gamepad | null = null;
    if (typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function') {
      const pads = navigator.getGamepads();
      for (const candidate of pads) {
        if (candidate && candidate.connected) {
          pad = candidate;
          break;
        }
      }
    }

    if (!pad) {
      const connectionChanged = this.lastConnected;
      this.lastConnected = false;
      this.lastId = '';
      this.prevButtons = [];
      return { snapshot: null, connected: false, id: '', connectionChanged };
    }

    const id = pad.id || 'Gamepad';
    const connectionChanged = !this.lastConnected || this.lastId !== id;
    this.lastConnected = true;
    this.lastId = id;

    const mapped = mapGamepad(pad, this.prevButtons);
    this.prevButtons = mapped.buttons;
    return { snapshot: mapped.snapshot, connected: true, id, connectionChanged };
  }
}
