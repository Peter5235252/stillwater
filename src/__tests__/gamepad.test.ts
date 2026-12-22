import { describe, expect, test } from 'bun:test';
import { applyDeadzone, mapGamepad } from '../gamepad';

function makePad(overrides: Partial<{ axes: number[]; buttons: Array<{ pressed: boolean; value: number }>; id: string }> = {}): Gamepad {
  const buttons = overrides.buttons ?? Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  return {
    id: overrides.id ?? 'Test Pad',
    index: 0,
    connected: true,
    mapping: 'standard',
    timestamp: 0,
    axes: overrides.axes ?? [0, 0, 0, 0],
    buttons: buttons as unknown as GamepadButton[],
    vibrationActuator: null,
    hapticActuators: [],
  } as unknown as Gamepad;
}

function button(index: number, pressed: boolean, value = pressed ? 1 : 0) {
  const arr = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  arr[index] = { pressed, value };
  return arr;
}

describe('gamepad mapping', () => {
  test('deadzone removes stick drift and rescales movement', () => {
    expect(applyDeadzone(0.1)).toBe(0);
    expect(applyDeadzone(-0.1)).toBe(0);
    expect(applyDeadzone(0.58)).toBeCloseTo(0.5, 5);
    expect(applyDeadzone(1)).toBe(1);
  });

  test('maps left/right sticks and triggers', () => {
    const b = button(7, true, 0.9);
    b[6] = { pressed: false, value: 0.3 };
    const pad = makePad({ axes: [0.6, -0.8, -0.7, 0.5], buttons: b });
    const { snapshot } = mapGamepad(pad);
    expect(snapshot.moveX).toBeCloseTo((0.6 - 0.16) / 0.84, 5);
    expect(snapshot.moveY).toBeLessThan(-0.7);
    expect(snapshot.lookX).toBeCloseTo((-0.7 + 0.14) / 0.86, 5);
    expect(snapshot.lookY).toBeCloseTo((0.5 - 0.14) / 0.86, 5);
    expect(snapshot.triggerForward).toBeCloseTo(0.9, 5);
    expect(snapshot.triggerBack).toBeCloseTo(0.3, 5);
  });

  test('reports button edges only on the first frame', () => {
    const pad = makePad({ buttons: button(2, true) });
    const first = mapGamepad(pad, []);
    expect(first.snapshot.interactPressed).toBe(true);
    const second = mapGamepad(pad, first.buttons);
    expect(second.snapshot.interactPressed).toBe(false);
  });

  test('maps D-pad and face buttons', () => {
    const b = button(0, true);
    b[3] = { pressed: true, value: 1 };
    b[9] = { pressed: true, value: 1 };
    b[15] = { pressed: true, value: 1 };
    const pad = makePad({ buttons: b });
    const { snapshot } = mapGamepad(pad);
    expect(snapshot.jumpHeld).toBe(true);
    expect(snapshot.jumpPressed).toBe(true);
    expect(snapshot.zoomPressed).toBe(true);
    expect(snapshot.pausePressed).toBe(true);
    expect(snapshot.moveX).toBe(1);
  });
});
