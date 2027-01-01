import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useAudioMasteringEffects } from './useAudioMasteringEffects';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';


describe('useAudioMasteringEffects', () => {
  const loc = getTranslations('en');

  /** The hook once the saved values are in. */
  const mount = async (showMessage = vi.fn()) => {
    const { result } = renderHook(() => useAudioMasteringEffects({ showMessage, loc }));
    await act(async () => {});
    return result;
  };

  beforeEach(() => {
    invokeMock.mockReset();
    invokeMock.mockResolvedValue(null);
  });

  it('clamps crossfade to the engine range before applying and saving', async () => {
    const result = await mount();
    await act(async () => {
      await result.current.handleCrossfadeDurationChange(12000);
    });
    expect(result.current.crossfadeDuration).toBe(8000);
    expect(invokeMock).toHaveBeenCalledWith('set_crossfade_duration', { durationMs: 8000 });
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'crossfade_duration', value: '8000' });
  });

  it('still persists the crossfade when the engine call fails', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'set_crossfade_duration') throw new Error('engine down');
      return null;
    });
    const result = await mount();
    await act(async () => {
      await result.current.handleCrossfadeDurationChange(3000);
    });
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'crossfade_duration', value: '3000' });
  });

  it('writes rapid crossfade changes in order so the last value is what is persisted', async () => {
    const saved: string[] = [];
    invokeMock.mockImplementation(async (cmd: string, args?: { key?: string; value?: string }) => {
      if (cmd !== 'set_app_setting') return null;
      // Earlier writes are slower; without serialisation they would land last.
      await new Promise((r) => setTimeout(r, saved.length === 0 ? 20 : 1));
      saved.push(args?.value ?? '');
      return null;
    });
    const result = await mount();
    await act(async () => {
      await Promise.all([
        result.current.handleCrossfadeDurationChange(1000),
        result.current.handleCrossfadeDurationChange(2000),
        result.current.handleCrossfadeDurationChange(4000),
      ]);
    });
    expect(saved).toEqual(['1000', '2000', '4000']);
  });

  it('toggles limiter on and off', async () => {
    const showMessage = vi.fn();
    const result = await mount(showMessage);

    await act(async () => {
      await result.current.handleToggleLimiter(false);
    });

    expect(result.current.limiterEnabled).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('set_limiter_enabled', { enabled: false });
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'limiter_enabled',
      value: 'false',
    });
    expect(showMessage).toHaveBeenCalledWith(loc.notifications.limiterOff);
  });

  it.each([
    ['set_limiter_enabled', 'handleToggleLimiter', false, 'limiterEnabled'],
    ['set_stereo_widener', 'handleToggleStereoWidener', true, 'stereoWidenerActive'],
    ['set_stereo_widener', 'handleStereoWidenerAmountChange', 0.5, 'stereoWidenerActive'],
  ] as const)('a failed %s leaves the switch of %s unchanged', async (command, handler, value, shown) => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === command) throw new Error('engine down');
      return null;
    });
    const result = await mount();
    const before = result.current[shown];

    await act(async () => {
      await (result.current[handler] as (v: typeof value) => Promise<unknown>)(value);
    });

    expect(result.current[shown]).toBe(before);
  });

  it('keeps the newest stereo width while the answers to older ones come in', async () => {
    const answers: (() => void)[] = [];
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'set_stereo_widener' ? new Promise<void>((resolve) => answers.push(resolve)) : Promise.resolve(null),
    );
    const result = await mount();
    act(() => void result.current.handleStereoWidenerAmountChange(0.3));
    act(() => void result.current.handleStereoWidenerAmountChange(0.6));

    await act(async () => answers.at(-2)?.());

    expect(result.current.stereoWidenerAmount).toBe(0.6);
  });

  it('applies bass boost through its own stage and never touches the EQ', async () => {
    const result = await mount();

    await act(async () => {
      await result.current.handleBassBoostChange(4.0);
    });
    await act(async () => {
      await result.current.handleBassBoostChange(0);
    });

    expect(result.current.bassBoost).toBe(0);
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'bass_boost', value: '4' });
    expect(invokeMock).toHaveBeenCalledWith('set_bass_boost', { boostDb: 4 });
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', { key: 'bass_boost', value: '0' });
    expect(invokeMock).toHaveBeenCalledWith('set_bass_boost', { boostDb: 0 });
    const touchedEq = invokeMock.mock.calls.some(([cmd]) => cmd.startsWith('set_equalizer'));
    expect(touchedEq).toBe(false);
  });

  it('remembers the saved Bass Boost level while the switch is off', async () => {
    invokeMock.mockImplementation(async (cmd: string, args?: { key?: string }) =>
      cmd === 'get_app_setting' && args?.key === 'bass_boost' ? '9' : null,
    );
    const result = await mount();
    await waitFor(() => expect(result.current.bassBoost).toBe(9));

    await act(() => result.current.handleBassBoostChange(0));

    expect(result.current.lastBassBoostRef.current).toBe(9);
  });
});
