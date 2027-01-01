// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSignatureProfiles } from './useSignatureProfiles';
import { useAudioMasteringEffects } from '../useAudioMasteringEffects';
import { useCrossfeedSettings } from '../useCrossfeedSettings';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import type { DspEngineType } from '../../types/playback';

const loc = getTranslations('en');

async function setup(engine: DspEngineType = 'RubberBand') {
  const showMessage = vi.fn();
  const persistDspSettings = vi.fn();
  const setActiveDspVibe = vi.fn();
  const { result } = renderHook(() => {
    const effects = useAudioMasteringEffects({ showMessage, loc });
    const crossfeed = useCrossfeedSettings({ showMessage, loc });
    const { handleApplySignatureProfile } = useSignatureProfiles({
      status: { ...DEFAULT_PLAYBACK_STATUS, engine },
      setStatus: vi.fn(),
      setActiveDspVibe,
      showMessage,
      loc,
      persistDspSettings,
      ...effects,
      ...crossfeed,
    });
    return { effects, crossfeed, apply: handleApplySignatureProfile };
  });
  await act(async () => {});
  return { result, showMessage, persistDspSettings, setActiveDspVibe, apply: (id: string) => act(() => result.current.apply(id)) };
}

const setting = (key: string, value: string) => ['set_app_setting', { key, value }] as const;

function failOn(command: string) {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === command) throw new Error('engine down');
    return null;
  });
}

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockReset();
  invokeMock.mockResolvedValue(null);
});

describe('useSignatureProfiles', () => {
  it.each<[DspEngineType, DspEngineType]>([
    ['RubberBandR3', 'RubberBandR3'],
    ['RubberBand', 'RubberBand'],
    ['Bypass', 'RubberBand'],
    ['SoundTouch', 'RubberBand'],
  ])('a Rubber Band profile applied while %s runs uses %s', async (current, expected) => {
    const { apply, persistDspSettings } = await setup(current);

    await apply('nightcore');

    expect(invokeMock).toHaveBeenCalledWith('set_dsp_params', expect.objectContaining({ engine: expected }));
    expect(persistDspSettings).toHaveBeenCalledWith(
      expect.objectContaining({ engine: expected, pitch_semitones: 2, tempo_ratio: 1.25, rate_ratio: 1.25 }),
    );
  });

  it('switches the limiter, widener and crossfeed off visibly, saves that and keeps their values', async () => {
    const { result, apply, showMessage } = await setup();
    await act(() => result.current.effects.applyStereoWidener(true, 0.6));
    await act(() => result.current.crossfeed.applyCrossfeed(true, 'JanMeier'));

    await apply('bit_perfect');

    expect(result.current.effects.limiterEnabled).toBe(false);
    expect(result.current.effects.stereoWidenerActive).toBe(false);
    expect(result.current.effects.stereoWidenerAmount).toBe(0.6);
    expect(result.current.crossfeed.crossfeedEnabled).toBe(false);
    expect(result.current.crossfeed.crossfeedPreset).toBe('JanMeier');
    expect(invokeMock).toHaveBeenCalledWith(...setting('limiter_enabled', 'false'));
    expect(invokeMock).toHaveBeenCalledWith(...setting('stereo_widener_active', 'false'));
    expect(showMessage).toHaveBeenCalledTimes(1);
  });

  it('shows and saves the widener amount a profile sets', async () => {
    const { result, apply, showMessage } = await setup();

    await apply('nightcore');

    expect(result.current.effects.stereoWidenerActive).toBe(true);
    expect(result.current.effects.stereoWidenerAmount).toBe(0.4);
    expect(result.current.effects.limiterEnabled).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(...setting('stereo_widener_amount', '0.4'));
    expect(showMessage).toHaveBeenCalledTimes(1);
  });

  it('shows the crossfeed values the engine got, not a custom setting from before', async () => {
    const { result, apply } = await setup();
    await act(() => result.current.crossfeed.applyCrossfeed(false, 'Custom', 1200, 100));

    await apply('lofi_tape');

    expect(invokeMock).toHaveBeenCalledWith('set_crossfeed_config', {
      config: { enabled: true, preset: 'Default', fcut_hz: 700, feed_tenth_db: 45 },
    });
    expect(result.current.crossfeed).toMatchObject({
      crossfeedEnabled: true,
      crossfeedPreset: 'Default',
      crossfeedFcut: 700,
      crossfeedFeed: 45,
    });
  });

  it('leaves the switch of a part that failed where it was', async () => {
    failOn('set_limiter_enabled');
    const { result, apply, showMessage } = await setup();

    await apply('bit_perfect');

    expect(result.current.effects.limiterEnabled).toBe(true);
    expect(invokeMock).not.toHaveBeenCalledWith(...setting('limiter_enabled', 'false'));
    expect(showMessage).toHaveBeenCalledTimes(1);
    expect(showMessage).toHaveBeenCalledWith(expect.stringContaining('engine down'), true);
  });

  it('no longer shows a vibe as chosen', async () => {
    const { apply, setActiveDspVibe } = await setup();

    await apply('nightcore');

    expect(setActiveDspVibe).toHaveBeenCalledWith(null);
  });

  it('does not remember a sound the engine refused', async () => {
    failOn('set_dsp_params');
    const { apply, persistDspSettings } = await setup();

    await apply('slowed');

    expect(persistDspSettings).not.toHaveBeenCalled();
  });
});
