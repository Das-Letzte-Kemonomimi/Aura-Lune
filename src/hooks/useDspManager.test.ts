import { renderHook, act, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useDspManager } from './useDspManager';
import type { DspPresetRecord, PlaybackStatus } from '../types/playback';
import { getTranslations } from '../i18n';
import { invokeMock as mockInvoke } from '../test/ipcMock';
import { fmt } from '../utils/fmt';


describe('useDspManager', () => {
  const loc = getTranslations('en');
  let mockStatus: PlaybackStatus;
  let setStatus: ReturnType<typeof vi.fn>;
  let showMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockStatus = {
      state: 'Stopped',
      position_ms: 0,
      duration_ms: 200000,
      volume: 0.8,
      tempo_ratio: 1.0,
      pitch_semitones: 0.0,
      rate_ratio: 1.0,
      engine: 'RubberBand',
      capabilities: {
        engine: 'RubberBand',
        name: 'RubberBand',
        min_pitch_semitones: -12,
        max_pitch_semitones: 12,
        min_tempo_ratio: 0.5,
        max_tempo_ratio: 2.0,
        supports_formants: true,
        description: 'RubberBand DSP',
      },
      current_track: null,
      stop_after_current: false,
      equalizer_enabled: false,
      equalizer_bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      parametric_eq_enabled: false,
      compressor_enabled: false,
      saturator_enabled: false,
      limiter_enabled: true,
    };

    setStatus = vi.fn((updater) => {
      if (typeof updater === 'function') {
        mockStatus = updater(mockStatus);
      } else {
        mockStatus = updater;
      }
    });

    showMessage = vi.fn();

    mockInvoke.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_dsp_presets') return [];
      if (cmd === 'get_equalizer_presets') return [];
      return null;
    });
  });

  function setupHook() {
    return renderHook(() =>
      useDspManager({
        status: mockStatus,
        setStatus: setStatus as any,
        showMessage: showMessage as any,
        loc,
      })
    );
  }

  describe('graphic EQ presets are selected by id', () => {
    const bass = { id: 'bass-boost', name: 'Bass Boost', bands: [6, 5, 4, 2, 0.5, 0, 0, 0, 0, 0] };

    async function setupWithPresets() {
      mockInvoke.mockImplementation(async (cmd: string) => (cmd === 'get_equalizer_presets' ? [bass] : null));
      const hook = setupHook();
      await waitFor(() => expect(hook.result.current.eqPresets).toHaveLength(1));
      return hook;
    }

    it('applies a preset by id and announces its localised name', async () => {
      const { result } = await setupWithPresets();
      await act(async () => {
        await result.current.handleApplyEqPreset('bass-boost');
      });
      expect(result.current.selectedEqPreset).toBe('bass-boost');
      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_params', { enabled: false, bands: bass.bands });
      expect(showMessage).toHaveBeenCalledWith(fmt(loc.notifications.eqAppliedPreset, loc.dsp.eqPreset['bass-boost']));
    });

    it('ignores an id that is not in the list', async () => {
      const { result } = await setupWithPresets();
      await act(async () => {
        await result.current.handleApplyEqPreset('Bass Boost');
      });
      expect(result.current.selectedEqPreset).toBe('flat');
      expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_params', expect.anything());
    });

    it('can apply flat before the preset list has loaded', async () => {
      const { result } = setupHook();
      await act(async () => {
        await result.current.handleApplyEqPreset('flat');
      });
      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_params', { enabled: false, bands: new Array(10).fill(0) });
    });

    it('does not enable the EQ when a band, preset or reset is applied while it is off', async () => {
      const { result } = await setupWithPresets();
      await act(async () => {
        await result.current.handleEqBandChange(3, 2.5);
        await result.current.handleApplyEqPreset('bass-boost');
        await result.current.handleResetEq();
      });
      expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_enabled', expect.anything());
      expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_params', expect.objectContaining({ enabled: true }));
    });

    it('moves a band before the backend has answered', async () => {
      const { result } = setupHook();
      mockInvoke.mockImplementationOnce(() => new Promise(() => {}));
      act(() => {
        void result.current.handleEqBandChange(3, 2.5);
      });
      expect(mockStatus.equalizer_bands?.[3]).toBe(2.5);
      expect(result.current.selectedEqPreset).toBe('custom');
    });

    it('marks the selection as custom after a band is dragged, and flat after a reset', async () => {
      const { result } = await setupWithPresets();
      await act(async () => {
        await result.current.handleApplyEqPreset('bass-boost');
      });
      await act(async () => {
        await result.current.handleEqBandChange(3, 2.5);
      });
      expect(result.current.selectedEqPreset).toBe('custom');
      await act(async () => {
        await result.current.handleResetEq();
      });
      expect(result.current.selectedEqPreset).toBe('flat');
    });
  });

  it('handleApplyDspVibe applies nightcore vibe', async () => {
    const { result } = setupHook();
    await act(async () => {
      await result.current.handleApplyDspVibe('nightcore');
    });
    expect(result.current.activeDspVibe).toBe('nightcore');
    expect(mockInvoke).toHaveBeenCalledWith('apply_dsp_profile', {
      engine: null,
      tempoRatio: 1.0,
      pitchSemitones: 0.0,
      rateRatio: 1.25,
      equalizerBands: [0, 0, 0, 0, 1.0, 1.5, 2.5, 3.0, 2.5, 2.0],
      equalizerEnabled: true,
    });
    // One IPC round trip for the whole profile.
    expect(mockInvoke.mock.calls.filter(([cmd]) => cmd === 'apply_dsp_profile')).toHaveLength(1);
    expect(mockInvoke).not.toHaveBeenCalledWith('set_rate', expect.anything());
  });

  it('handleApplyDspVibe toggles the active vibe off back to Bypass in one call', async () => {
    const { result } = setupHook();
    await act(async () => {
      await result.current.handleApplyDspVibe('slowed');
    });
    mockInvoke.mockClear();
    await act(async () => {
      await result.current.handleApplyDspVibe('slowed');
    });
    expect(result.current.activeDspVibe).toBeNull();
    expect(mockInvoke).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith('apply_dsp_profile', {
      engine: 'Bypass',
      tempoRatio: 1.0,
      pitchSemitones: 0.0,
      rateRatio: 1.0,
      equalizerBands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      equalizerEnabled: false,
    });
  });

  it('no longer shows a vibe as chosen once a preset was loaded', async () => {
    const { result } = setupHook();
    await act(() => result.current.handleApplyDspVibe('nightcore'));
    expect(result.current.activeDspVibe).toBe('nightcore');

    mockInvoke.mockResolvedValue({ ...mockStatus, tempo_ratio: 1 });
    await act(() => result.current.handleLoadPreset({ id: 1, name: 'Mine', engine: 'RubberBand' } as DspPresetRecord));

    expect(result.current.activeDspVibe).toBeNull();
  });

  it('starts with R3 when it is the saved start-up engine', async () => {
    mockInvoke.mockImplementation(async (cmd: string, args?: { key?: string }) => {
      if (cmd === 'get_app_setting') return args?.key === 'dsp_default_engine' ? 'RubberBandR3' : null;
      if (cmd === 'list_dsp_presets' || cmd === 'get_equalizer_presets') return [];
      return null;
    });
    const { result } = setupHook();
    await waitFor(() => expect(result.current.dspDefaultEngine).toBe('RubberBandR3'));

    await act(async () => {
      await result.current.handleSetDefaultDspEngine('RubberBand');
    });
    expect(showMessage).toHaveBeenLastCalledWith(fmt(loc.notifications.dspStartupEngineSaved, 'Rubber Band R2'));
  });

  it('saves the sound without the changes practice mode made', async () => {
    mockInvoke.mockImplementation(async (cmd: string, args?: { key?: string }) => {
      if (cmd === 'get_app_setting') return args?.key === 'dsp_restore_on_startup' ? 'true' : null;
      if (cmd === 'list_dsp_presets' || cmd === 'get_equalizer_presets') return [];
      return null;
    });
    mockStatus.tempo_ratio = 0.7;
    const { result } = setupHook();
    await act(async () => {});
    result.current.ownDspRef.current = (playing) => ({ ...playing, tempoRatio: 1 });

    act(() => result.current.handlePitchChange(2));

    await waitFor(() =>
      expect(mockInvoke).toHaveBeenCalledWith('set_app_setting', {
        key: 'dsp_saved_settings',
        value: JSON.stringify({ engine: 'RubberBand', pitch_semitones: 2, tempo_ratio: 1, rate_ratio: 1 }),
      }),
    );
  });

  describe('remembers the sound for the next start', () => {
    const saves = () => mockInvoke.mock.calls.filter(([cmd, args]) =>
      cmd === 'set_app_setting' && (args as { key?: string }).key === 'dsp_saved_settings');

    async function setupRemembering(remember: 'true' | 'false', profileFails = false) {
      vi.useFakeTimers();
      mockInvoke.mockImplementation(async (cmd: string, args?: { key?: string }) => {
        if (cmd === 'get_app_setting') return args?.key === 'dsp_restore_on_startup' ? remember : null;
        if (cmd === 'list_dsp_presets' || cmd === 'get_equalizer_presets') return [];
        if (cmd === 'load_dsp_preset') {
          return { ...mockStatus, engine: 'SoundTouch', pitch_semitones: 3, tempo_ratio: 1.1, rate_ratio: 0.9 };
        }
        if (cmd === 'apply_dsp_profile' && profileFails) throw new Error('engine down');
        return null;
      });
      const hook = setupHook();
      await act(async () => {});
      return hook;
    }

    async function settle(run: () => Promise<unknown>) {
      await act(async () => {
        await run();
      });
      await act(() => vi.advanceTimersByTimeAsync(300));
    }

    const saved = (engine: string, pitch: number, tempo: number, rate: number) => [
      'set_app_setting',
      {
        key: 'dsp_saved_settings',
        value: JSON.stringify({ engine, pitch_semitones: pitch, tempo_ratio: tempo, rate_ratio: rate }),
      },
    ];

    afterEach(() => vi.useRealTimers());

    it('saves a loaded preset', async () => {
      const { result } = await setupRemembering('true');
      const preset = { id: 1, name: 'Mine', engine: 'SoundTouch', pitch_semitones: 3, tempo_ratio: 1.1, rate_ratio: 0.9 };
      await settle(() => result.current.handleLoadPreset(preset));
      expect(saves()).toEqual([saved('SoundTouch', 3, 1.1, 0.9)]);
    });

    it('saves a vibe, and the plain sound after switching it off', async () => {
      mockStatus.engine = 'Bypass';
      const { result } = await setupRemembering('true');
      await settle(() => result.current.handleApplyDspVibe('slowed'));
      expect(saves()).toEqual([saved('RubberBand', -2, 0.85, 1)]);
      await settle(() => result.current.handleApplyDspVibe('slowed'));
      expect(saves()[1]).toEqual(saved('Bypass', 0, 1, 1));
    });

    it('does not save a vibe that could not be applied', async () => {
      const { result } = await setupRemembering('true', true);
      await settle(() => result.current.handleApplyDspVibe('slowed'));
      expect(saves()).toEqual([]);
    });

    it('saves nothing while the option is off', async () => {
      const { result } = await setupRemembering('false');
      await settle(() => result.current.handleApplyDspVibe('slowed'));
      expect(saves()).toEqual([]);
    });
  });

  describe('preamp', () => {
    function withSettings(settings: Record<string, string>) {
      mockInvoke.mockImplementation(async (cmd: string, args?: { key?: string }) => {
        if (cmd === 'get_app_setting') return settings[args?.key ?? ''] ?? null;
        if (cmd === 'list_dsp_presets' || cmd === 'get_equalizer_presets') return [];
        return null;
      });
    }

    it('restores the saved preamp controls on mount', async () => {
      withSettings({ preamp_db: '-3.5', preamp_auto: 'true' });
      const { result } = setupHook();
      await waitFor(() => expect(result.current.preampDb).toBe(-3.5));
      expect(result.current.preampAuto).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith('set_preamp', { preampDb: -3.5 });
    });

    it('sends the clamped preamp and saves it', async () => {
      const { result } = setupHook();
      // Let the mount-time settings read settle first.
      await act(async () => {});
      await act(async () => {
        await result.current.handlePreampChange(20);
      });
      expect(result.current.preampDb).toBe(15);
      expect(mockInvoke).toHaveBeenCalledWith('set_preamp', { preampDb: 15 });
      await waitFor(() =>
        expect(mockInvoke).toHaveBeenCalledWith('set_app_setting', { key: 'preamp_db', value: '15' })
      );
    });

    it('Auto sends -max(band boost) as the EQ preamp while the EQ is on', async () => {
      withSettings({ preamp_auto: 'true' });
      mockStatus = { ...mockStatus, equalizer_enabled: true, equalizer_bands: [0, 6, -3, 2, 0, 0, 0, 0, 0, 0] };
      const { result } = setupHook();
      await waitFor(() => expect(result.current.preampAuto).toBe(true));
      expect(result.current.autoPreampValue).toBe(-6);
      await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_preamp', { preampDb: -6 }));
    });

    it('Auto does not touch the EQ preamp while Auto is off', async () => {
      mockStatus = { ...mockStatus, equalizer_enabled: true, equalizer_bands: [0, 6, 0, 0, 0, 0, 0, 0, 0, 0] };
      setupHook();
      await waitFor(() => expect(mockInvoke).toHaveBeenCalledWith('get_app_setting', { key: 'preamp_auto' }));
      expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_preamp', expect.anything());
    });

    const sentPreamps = () =>
      mockInvoke.mock.calls.filter(([c]) => c === 'set_equalizer_preamp').map(([, a]) => a.preampDb);
    const profileBands = [0, 6, 0, 0, 0, 0, 0, 0, 0, 0];

    async function setupWithAutoOn() {
      withSettings({ preamp_auto: 'true' });
      mockStatus = { ...mockStatus, equalizer_enabled: true };
      const hook = setupHook();
      await waitFor(() => expect(hook.result.current.preampAuto).toBe(true));
      const showBands = (bands: number[]) => {
        mockStatus = { ...mockStatus, equalizer_bands: bands };
        hook.rerender();
      };
      return { ...hook, showBands };
    }

    it('Auto keeps the preamp a device sound profile came with', async () => {
      const { result, showBands } = await setupWithAutoOn();

      act(() => result.current.adoptEqualizer(profileBands, -2.5, null));
      showBands(profileBands);
      expect(sentPreamps().at(-1)).toBe(-2.5);
      expect(sentPreamps()).not.toContain(-6);

      // The first band the user moves puts Auto in charge again.
      showBands([0, 4, 0, 0, 0, 0, 0, 0, 0, 0]);
      expect(sentPreamps().at(-1)).toBe(-4);
    });

    it('Auto gives the profile its preamp back when the new bands arrive first', async () => {
      const { result, showBands } = await setupWithAutoOn();

      showBands(profileBands);
      act(() => result.current.adoptEqualizer(profileBands, -2.5, null));

      expect(sentPreamps().at(-1)).toBe(-2.5);
    });

    it('turning Auto off resets the EQ preamp to 0 dB', async () => {
      withSettings({ preamp_auto: 'true' });
      const { result } = setupHook();
      await waitFor(() => expect(result.current.preampAuto).toBe(true));
      await act(async () => {
        await result.current.handleTogglePreampAuto();
      });
      expect(result.current.preampAuto).toBe(false);
      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_preamp', { preampDb: 0 });
      expect(mockInvoke).toHaveBeenCalledWith('set_app_setting', { key: 'preamp_auto', value: 'false' });
    });
  });

  it('says in the app language that a preset was saved', async () => {
    const { result } = setupHook();
    act(() => result.current.setNewPresetName(' Night '));

    await act(() => result.current.handleSavePreset());

    expect(showMessage).toHaveBeenCalledWith(fmt(loc.notifications.dspPresetSavedMsg, 'Night'));
  });

  it('resets the clip indicator and clears the local flag', async () => {
    mockStatus = { ...mockStatus, clip_detected: true };
    const { result } = setupHook();
    await act(async () => {
      await result.current.handleResetClipIndicator();
    });
    expect(mockInvoke).toHaveBeenCalledWith('reset_clip_indicator');
    expect(mockStatus.clip_detected).toBe(false);
  });

  it('applies an AutoEQ profile, adds preset, updates status and notifies user', async () => {
    const { result } = setupHook();
    const bands = [1, 2, -1, 0, 1, 2, 0, -2, 1, 0];

    let ok = false;
    await act(async () => {
      ok = await result.current.handleApplyAutoEqProfile(bands, -3.5, 'HD600');
    });

    expect(ok).toBe(true);
    expect(mockInvoke).toHaveBeenCalledWith('apply_auto_eq_profile', {
      profileName: 'HD600',
      bands,
      preampDb: -3.5,
    });
    expect(result.current.selectedEqPreset).toBe('autoeq:HD600');
    expect(result.current.eqPresets.some((p) => p.id === 'autoeq:HD600')).toBe(true);
    expect(mockStatus.equalizer_enabled).toBe(true);
    expect(mockStatus.equalizer_bands).toEqual(bands);
    expect(showMessage).toHaveBeenCalled();
  });

  describe('AutoEQ presets and the EQ preamp', () => {
    const bass = { id: 'bass-boost', name: 'Bass Boost', category: 'bass', bands: [6, 5, 4, 2, 0.5, 0, 0, 0, 0, 0] };
    const first = [1, 2, -1, 0, 1, 2, 0, -2, 1, 0];
    const second = [0, 1, -2, 1, 1, 0, 0, -1, 2, 0];

    async function setupWithBassPreset(preampAuto = false) {
      mockInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === 'get_equalizer_presets') return [bass];
        if (cmd === 'get_app_setting') return preampAuto ? 'true' : null;
        return null;
      });
      const hook = setupHook();
      await waitFor(() => expect(hook.result.current.eqPresets).toHaveLength(1));
      return hook;
    }

    it('updates the bands and preamp of a profile that is applied again', async () => {
      const { result } = await setupWithBassPreset();
      await act(async () => {
        await result.current.handleApplyAutoEqProfile(first, -3.5, 'HD600');
      });
      await act(async () => {
        await result.current.handleApplyAutoEqProfile(second, -1.5, 'HD600');
      });

      const entries = result.current.eqPresets.filter((p) => p.id === 'autoeq:HD600');
      expect(entries).toHaveLength(1);
      expect(entries[0].bands).toEqual(second);
      expect(entries[0].preampDb).toBe(-1.5);
    });

    it('resets the EQ preamp when a built-in preset is picked after an AutoEQ profile', async () => {
      const { result } = await setupWithBassPreset();
      await act(async () => {
        await result.current.handleApplyAutoEqProfile(first, -3.5, 'HD600');
      });
      mockInvoke.mockClear();

      await act(async () => {
        await result.current.handleApplyEqPreset('bass-boost');
      });

      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_preamp', { preampDb: 0 });
    });

    it('applies the stored preamp when the AutoEQ card is picked again', async () => {
      const { result } = await setupWithBassPreset();
      await act(async () => {
        await result.current.handleApplyAutoEqProfile(first, -3.5, 'HD600');
      });
      await act(async () => {
        await result.current.handleApplyEqPreset('bass-boost');
      });
      mockInvoke.mockClear();

      await act(async () => {
        await result.current.handleApplyEqPreset('autoeq:HD600');
      });

      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_preamp', { preampDb: -3.5 });
      expect(mockInvoke).toHaveBeenCalledWith('set_equalizer_params', { enabled: true, bands: first });
    });

    it('leaves the preamp to Auto preamp when it is on', async () => {
      const { result } = await setupWithBassPreset(true);
      await waitFor(() => expect(result.current.preampAuto).toBe(true));
      mockInvoke.mockClear();

      await act(async () => {
        await result.current.handleApplyEqPreset('bass-boost');
      });

      expect(mockInvoke).not.toHaveBeenCalledWith('set_equalizer_preamp', expect.anything());
    });
  });
});
