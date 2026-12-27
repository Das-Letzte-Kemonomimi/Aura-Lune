// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useBitPerfectReset, type UseBitPerfectResetOptions } from './useBitPerfectReset';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';
import type { ProcessingStage } from '../types/playback';

function setup(stages: ProcessingStage[]) {
  const options: UseBitPerfectResetOptions = {
    status: { ...DEFAULT_PLAYBACK_STATUS, processing_stages: stages },
    setStatus: vi.fn(),
    showMessage: vi.fn(),
    loc: getTranslations('en'),
    dsp: {
      handleResetDsp: vi.fn(),
      handleEngineChange: vi.fn(),
      handleUpdateReverb: vi.fn(),
      handlePreampChange: vi.fn(),
      handleRestoreOriginalTrack: vi.fn(),
    },
    effects: {
      handleBassBoostChange: vi.fn(),
      handleToggleStereoWidener: vi.fn(),
      handleToggleLimiter: vi.fn(),
      handleCrossfadeDurationChange: vi.fn(),
      crossfadeDuration: 1500,
    },
    audio: {
      handleSetReplayGain: vi.fn(),
      handleSetCrossfeed: vi.fn(),
      replaygainPreAmp: 2,
      crossfeedPreset: 'ChuMoy',
    },
  };
  const { result } = renderHook(() => useBitPerfectReset(options));
  return {
    options,
    reset: () => act(() => result.current.handleResetBitPerfect()),
    turnOff: (stage: ProcessingStage) => act(() => result.current.handleTurnOffStage(stage)),
  };
}

describe('useBitPerfectReset', () => {
  it('switches off each active stage through the handler that owns it', async () => {
    const { options, reset } = setup(['dsp_engine', 'preamp', 'crossfeed', 'replay_gain', 'limiter']);

    await reset();

    expect(options.dsp.handleEngineChange).toHaveBeenCalledWith('Bypass');
    expect(options.dsp.handlePreampChange).toHaveBeenCalledWith(0);
    expect(options.audio.handleSetCrossfeed).toHaveBeenCalledWith(false, 'ChuMoy');
    expect(options.audio.handleSetReplayGain).toHaveBeenCalledWith('Off', 2);
    expect(options.effects.handleToggleLimiter).toHaveBeenCalledWith(false);
    expect(options.effects.handleBassBoostChange).not.toHaveBeenCalled();
  });

  it('turns off the compressor and saturator without touching the limiter settings', async () => {
    const dynamics = {
      compressor: { enabled: true, ratio: 3 },
      saturator: { enabled: true, drive: 2 },
      limiter: { enabled: true, ceiling_db: -0.2 },
    };
    invokeMock.mockImplementation(async (cmd) => (cmd === 'get_dynamics_state' ? dynamics : undefined));
    const { reset } = setup(['compressor', 'saturator']);

    await reset();

    expect(invokeMock).toHaveBeenCalledWith('set_dynamics_state', {
      dynamicsState: {
        compressor: { enabled: false, ratio: 3 },
        saturator: { enabled: false, drive: 2 },
        limiter: { enabled: true, ceiling_db: -0.2 },
      },
    });
    expect(invokeMock).toHaveBeenCalledWith('set_app_setting', {
      key: 'dynamics_state',
      value: JSON.stringify({ compressor: { enabled: false, ratio: 3 }, saturator: { enabled: false, drive: 2 } }),
    });
  });

  it('turns crossfade off, so the next change of track is not mixed', async () => {
    const { options, reset } = setup([]);

    await reset();

    expect(options.effects.handleCrossfadeDurationChange).toHaveBeenCalledWith(0);
  });

  it('does not claim success when something could not be switched off', async () => {
    const { options, reset } = setup(['reverb', 'limiter']);
    vi.mocked(options.dsp.handleUpdateReverb).mockResolvedValue(false);

    await reset();

    // The rest is still switched off.
    expect(options.effects.handleToggleLimiter).toHaveBeenCalledWith(false);
    expect(options.showMessage).not.toHaveBeenCalledWith(options.loc.notifications.resetBitPerfect);
    expect(options.showMessage).toHaveBeenCalledWith(expect.any(String), true);
  });

  it('does not claim bit-perfect while the output still converts the audio', async () => {
    const { options, reset } = setup(['resample', 'limiter']);

    await reset();

    expect(options.effects.handleToggleLimiter).toHaveBeenCalledWith(false);
    expect(options.showMessage).not.toHaveBeenCalledWith(options.loc.notifications.resetBitPerfect);
    expect(options.showMessage).toHaveBeenCalledWith(options.loc.notifications.resetBitPerfectIncomplete);
  });

  it('leaves the volume where it is', async () => {
    const { reset } = setup(['volume']);

    await reset();

    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('switches off a single stage and leaves the others alone', async () => {
    const { options, turnOff } = setup(['replay_gain', 'limiter', 'reverb']);

    await turnOff('replay_gain');

    expect(options.audio.handleSetReplayGain).toHaveBeenCalledWith('Off', 2);
    expect(options.effects.handleToggleLimiter).not.toHaveBeenCalled();
    expect(options.dsp.handleUpdateReverb).not.toHaveBeenCalled();
    expect(options.effects.handleCrossfadeDurationChange).not.toHaveBeenCalled();
    expect(options.showMessage).not.toHaveBeenCalled();
  });

  it('switches off the compressor without the saturator', async () => {
    const dynamics = { compressor: { enabled: true }, saturator: { enabled: true }, limiter: { enabled: true } };
    invokeMock.mockImplementation(async (cmd) => (cmd === 'get_dynamics_state' ? dynamics : undefined));
    const { turnOff } = setup(['compressor', 'saturator']);

    await turnOff('compressor');

    expect(invokeMock).toHaveBeenCalledWith('set_dynamics_state', {
      dynamicsState: { ...dynamics, compressor: { enabled: false } },
    });
  });

  it('says so when a single stage could not be switched off', async () => {
    const { options, turnOff } = setup(['reverb']);
    vi.mocked(options.dsp.handleUpdateReverb).mockResolvedValue(false);

    await turnOff('reverb');

    expect(options.showMessage).toHaveBeenCalledWith(expect.any(String), true);
  });
});
