import { describe, expect, test } from 'bun:test';
import {
  GRAPHICS_PRESETS,
  clonePreset,
  loadGraphicsState,
  type GraphicsPresetId,
} from '../graphics';

function withMockStorage(value: string | null, fn: () => void) {
  const hadWindow = 'window' in globalThis;
  const prevWindow = (globalThis as any).window;
  (globalThis as any).window = {
    localStorage: {
      getItem: () => value,
      setItem: () => {},
      removeItem: () => {},
    },
  };
  try {
    fn();
  } finally {
    if (hadWindow) (globalThis as any).window = prevWindow;
    else delete (globalThis as any).window;
  }
}

describe('graphics presets', () => {
  test('High and Ultra default to TAA with dynamic resolution', () => {
    expect(GRAPHICS_PRESETS.high.aaMode).toBe('taa');
    expect(GRAPHICS_PRESETS.high.dynamicResolutionEnabled).toBe(true);
    expect(GRAPHICS_PRESETS.ultra.aaMode).toBe('taa');
    expect(GRAPHICS_PRESETS.ultra.dynamicResolutionEnabled).toBe(true);
    expect(GRAPHICS_PRESETS.low.aaMode).toBe('fxaa');
    expect(GRAPHICS_PRESETS.low.dynamicResolutionEnabled).toBe(false);
    expect(GRAPHICS_PRESETS.medium.dynamicResolutionEnabled).toBe(false);
  });

  test('cloning a preset returns an independent copy', () => {
    const a = clonePreset('high');
    const b = clonePreset('high');
    a.aaMode = 'off';
    a.dynamicResolutionEnabled = false;
    expect(b.aaMode).toBe('taa');
    expect(b.dynamicResolutionEnabled).toBe(true);
  });

  test('persisted invalid AA modes and missing dynamic resolution fields migrate safely', () => {
    const persisted = JSON.stringify({
      preset: 'custom',
      customSettings: { aaMode: 'bogus-mode', resolutionScale: 0.8 },
      targetFps: 60,
    });
    withMockStorage(persisted, () => {
      const state = loadGraphicsState();
      expect(state.preset).toBe('custom');
      expect(state.customSettings.aaMode).toBe('taa');
      expect(state.customSettings.dynamicResolutionEnabled).toBe(true);
      expect(state.customSettings.resolutionScale).toBe(0.8);
    });
  });

  test('persisted dynamic resolution false is preserved', () => {
    const persisted = JSON.stringify({
      preset: 'custom',
      customSettings: { aaMode: 'taa', resolutionScale: 1, dynamicResolutionEnabled: false },
      targetFps: 45,
    });
    withMockStorage(persisted, () => {
      const state = loadGraphicsState();
      expect(state.customSettings.aaMode).toBe('taa');
      expect(state.customSettings.dynamicResolutionEnabled).toBe(false);
      expect(state.targetFps).toBe(45);
    });
  });
});
