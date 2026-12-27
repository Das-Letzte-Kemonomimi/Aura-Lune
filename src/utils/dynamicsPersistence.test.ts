import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { invokeMock } from '../test/ipcMock';
import type { DynamicsState } from '../types/dynamics';
import { applyDynamicsState, DYNAMICS_SAVE_DEBOUNCE_MS, flushDynamicsSave } from './dynamicsPersistence';

const state = (threshold_db: number): DynamicsState => ({
  compressor: { enabled: true, threshold_db, ratio: 3, soft_knee: true, makeup_gain_db: 0 },
  saturator: { enabled: true, mode: 'TapeSaturation', drive: 2, warmth: 0.3, mix: 0.5 },
  limiter: { enabled: false, ceiling_db: -0.2 },
});

const saves = () =>
  invokeMock.mock.calls.filter(([cmd]) => cmd === 'set_app_setting').map(([, args]) => args as { key: string; value: string });

describe('dynamicsPersistence', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    invokeMock.mockReset().mockResolvedValue(null);
  });
  afterEach(async () => {
    await flushDynamicsSave();
    vi.useRealTimers();
  });

  it('sends every step to the engine but saves only the last one, without the limiter', async () => {
    for (const threshold of [-10, -20, -30]) await applyDynamicsState(state(threshold));
    expect(saves()).toEqual([]);

    await vi.advanceTimersByTimeAsync(DYNAMICS_SAVE_DEBOUNCE_MS);

    expect(invokeMock.mock.calls.filter(([cmd]) => cmd === 'set_dynamics_state')).toHaveLength(3);
    expect(saves()).toHaveLength(1);
    expect(saves()[0].key).toBe('dynamics_state');
    const { compressor, saturator } = state(-30);
    expect(JSON.parse(saves()[0].value)).toEqual({ compressor, saturator });
  });

  it('does not save a state the engine refused', async () => {
    invokeMock.mockRejectedValueOnce(new Error('engine down'));
    await expect(applyDynamicsState(state(-10))).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(DYNAMICS_SAVE_DEBOUNCE_MS);
    expect(saves()).toEqual([]);
  });
});
