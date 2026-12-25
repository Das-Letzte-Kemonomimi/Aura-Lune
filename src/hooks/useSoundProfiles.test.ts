import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../i18n';
import { invokeMock } from '../test/ipcMock';
import type { AppliedSoundProfile } from '../types/soundProfiles';
import { useSoundProfiles, type UseSoundProfilesOptions } from './useSoundProfiles';

const applied: AppliedSoundProfile = {
  device_label: 'Headphones',
  profile: {
    equalizer_enabled: true,
    equalizer_bands: [3, 2, 1, 0, 0, 0, 0, -1, -2, -3],
    equalizer_preamp_db: -4,
    auto_eq_name: 'HD 600',
    parametric_eq: { enabled: false, preamp_db: 0, bands: [] },
    crossfeed: { enabled: true, preset: 'ChuMoy', fcut_hz: 700, feed_tenth_db: 60 },
    replaygain: { mode: 'Album', pre_amp_db: 2, fallback_gain_db: -6, prevent_clipping: false },
  },
};

function setup(): UseSoundProfilesOptions {
  return {
    audio: {
      setCrossfeedEnabled: vi.fn(),
      setCrossfeedPreset: vi.fn(),
      setCrossfeedFcut: vi.fn(),
      setCrossfeedFeed: vi.fn(),
      setReplaygainMode: vi.fn(),
      setReplaygainPreAmp: vi.fn(),
      setReplaygainFallbackGain: vi.fn(),
      setReplaygainPreventClipping: vi.fn(),
    },
    adoptEqualizer: vi.fn(),
    settingsRestored: { current: Promise.resolve() },
    showMessage: vi.fn(),
    loc: getTranslations('en'),
  };
}

describe('useSoundProfiles', () => {
  it('moves the controls to the sound loaded at start-up', async () => {
    invokeMock.mockImplementation(async (command) => (command === 'start_sound_profiles' ? applied : undefined));
    const options = setup();

    renderHook(() => useSoundProfiles(options));

    await waitFor(() => expect(options.adoptEqualizer).toHaveBeenCalled());
    expect(options.audio.setCrossfeedEnabled).toHaveBeenCalledWith(true);
    expect(options.audio.setReplaygainMode).toHaveBeenCalledWith('Album');
    expect(options.adoptEqualizer).toHaveBeenCalledWith(applied.profile.equalizer_bands, -4, 'HD 600');
  });

  it('starts only after the saved settings reached the engine', async () => {
    let restored: () => void = () => {};
    const options = setup();
    options.settingsRestored.current = new Promise<void>((resolve) => {
      restored = resolve;
    });

    const started = () => invokeMock.mock.calls.some(([command]) => command === 'start_sound_profiles');

    renderHook(() => useSoundProfiles(options));
    // Lets every promise that is already settled run its callbacks.
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(started()).toBe(false);

    await act(async () => restored());
    expect(started()).toBe(true);
  });

  it('keeps the overview returned by forgetting a device', async () => {
    const overview = { current: null, saved: [] };
    invokeMock.mockImplementation(async (command) => (command === 'forget_sound_profile' ? overview : null));
    const options = setup();
    const { result } = renderHook(() => useSoundProfiles(options));

    await act(() => result.current.forgetSoundProfile('bt'));

    expect(result.current.soundProfiles).toEqual(overview);
  });
});
