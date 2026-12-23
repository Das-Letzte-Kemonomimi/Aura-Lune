import { useCallback, useEffect, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import type { EqualizerPreset } from '../../types/equalizer';
import { fmt } from '../../utils/fmt';
import { CUSTOM_EQ_PRESET_ID, FLAT_EQ_PRESET_ID, presetLabel } from '../../utils/dspPresetLabels';
import type { UseDspManagerOptions } from '../useDspManager';

/** The gallery card of an applied AutoEQ profile. No locale key matches its id, so the name shows as given. */
function autoEqPreset(profileName: string, bands: number[], preampDb: number): EqualizerPreset {
  return {
    id: `autoeq:${profileName}`,
    name: `🎧 ${profileName} (AutoEQ)`,
    category: 'autoeq',
    bands,
    preampDb,
  };
}

interface DspEqualizerOptions extends UseDspManagerOptions {
  preampAuto: boolean;
  setProfilePreamp: (preamp: { bands: string; db: number } | null) => void;
}

/** The graphic equalizer: bands, the on/off switch, presets and AutoEQ profiles. */
export function useDspEqualizer({ status, setStatus, showMessage, loc, preampAuto, setProfilePreamp }: DspEqualizerOptions) {
  const [eqPresets, setEqPresets] = useState<EqualizerPreset[]>([]);
  const [selectedEqPreset, setSelectedEqPreset] = useState<string>(FLAT_EQ_PRESET_ID);
  const [isEqPresetMenuOpen, setIsEqPresetMenuOpen] = useState<boolean>(false);

  useEffect(() => {
    invoke<EqualizerPreset[]>('get_equalizer_presets')
      // AutoEQ cards may already be there (a restored sound profile): keep them.
      .then((presets) => setEqPresets((prev) => [...(presets ?? []), ...prev.filter((p) => p.category === 'autoeq')]))
      .catch((err: unknown) => console.warn('Failed to fetch EQ presets:', errorMessage(err)));
  }, []);

  // Equalizer Handlers
  const handleEqBandChange = useCallback(
    async (bandIndex: number, gainDb: number) => {
      // Move the fader first: waiting for the backend would make it snap back while dragging.
      setStatus((prev) => {
        const newBands = [...(prev.equalizer_bands || [0, 0, 0, 0, 0, 0, 0, 0, 0, 0])];
        newBands[bandIndex] = gainDb;
        // A band edit never flips the EQ switch: only the user's toggle enables it.
        return { ...prev, equalizer_bands: newBands };
      });
      setSelectedEqPreset(CUSTOM_EQ_PRESET_ID);
      try {
        await invoke('set_equalizer_band', { band: bandIndex, gainDb });
      } catch (e: unknown) {
        console.error('Failed to change the EQ band:', errorMessage(e));
      }
    },
    [setStatus]
  );

  const handleEqToggle = useCallback(async () => {
    const newEnabled = !status.equalizer_enabled;
    try {
      await invoke('set_equalizer_enabled', { enabled: newEnabled });
      setStatus((prev) => ({ ...prev, equalizer_enabled: newEnabled }));
      showMessage(newEnabled ? loc.notifications.eqEnabledMsg : loc.notifications.eqDisabledMsg);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [status.equalizer_enabled, setStatus, showMessage, loc]);

  const handleApplyEqPreset = useCallback(
    async (presetId: string) => {
      const preset = eqPresets.find((p) => p.id === presetId);
      // The presets may not be loaded yet; Flat is always available.
      const targetBands =
        preset?.bands ?? (presetId === FLAT_EQ_PRESET_ID ? [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] : null);
      if (!targetBands) return;

      setSelectedEqPreset(presetId);
      setIsEqPresetMenuOpen(false);

      try {
        await invoke('set_equalizer_params', { enabled: Boolean(status.equalizer_enabled), bands: targetBands });
        await invoke('set_equalizer_bands', { bands: targetBands }).catch((e: unknown) =>
          console.warn('Failed to mirror EQ bands:', errorMessage(e))
        );
        // The bands come with their own preamp (an AutoEQ profile's cut, otherwise none); with Auto
        // preamp on, the effect below sets it from the bands instead.
        if (!preampAuto) {
          await invoke('set_equalizer_preamp', { preampDb: preset?.preampDb ?? 0 }).catch((e: unknown) =>
            console.warn('Failed to set the EQ preamp for the preset:', errorMessage(e))
          );
        }
        setStatus((prev) => ({ ...prev, equalizer_bands: [...targetBands] }));
        showMessage(fmt(loc.notifications.eqAppliedPreset, presetLabel(loc, 'eq', presetId, preset?.name ?? presetId)));
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      }
    },
    [eqPresets, preampAuto, status.equalizer_enabled, setStatus, showMessage, loc]
  );

  const handleResetEq = useCallback(async () => {
    const flatBands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    try {
      await invoke('set_equalizer_params', { enabled: Boolean(status.equalizer_enabled), bands: flatBands });
      await invoke('set_equalizer_bands', { bands: flatBands }).catch((e: unknown) =>
        console.warn('Failed to reset EQ bands:', errorMessage(e))
      );
      await invoke('set_equalizer_preamp', { preampDb: 0.0 }).catch((e: unknown) =>
        console.warn('Failed to reset EQ preamp:', errorMessage(e))
      );
      setSelectedEqPreset(FLAT_EQ_PRESET_ID);
      setIsEqPresetMenuOpen(false);
      setStatus((prev) => ({ ...prev, equalizer_bands: flatBands }));
      showMessage(loc.notifications.dspPresetFlat);
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [status.equalizer_enabled, setStatus, showMessage, loc]);

  const handleApplyAutoEqProfile = useCallback(
    async (bands: number[], preampDb: number, profileName: string): Promise<boolean> => {
      try {
        await invoke('apply_auto_eq_profile', {
          profileName,
          bands,
          preampDb: preampDb || 0,
        });
        const entry = autoEqPreset(profileName, bands, preampDb || 0);
        // Applying a profile again refreshes its card: the bands and cut of the newest apply win.
        setEqPresets((prev) =>
          prev.some((p) => p.id === entry.id) ? prev.map((p) => (p.id === entry.id ? entry : p)) : [...prev, entry],
        );
        setSelectedEqPreset(entry.id);
        setStatus((prev) => ({ ...prev, equalizer_bands: bands, equalizer_enabled: true }));
        showMessage(
          preampDb !== 0
            ? fmt(loc.notifications.autoEqAppliedWithPreamp, profileName, preampDb.toFixed(1))
            : fmt(loc.notifications.autoEqApplied, profileName)
        );
        return true;
      } catch (e: unknown) {
        showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
        return false;
      }
    },
    [loc.common.errorPrefix, loc.notifications.autoEqApplied, loc.notifications.autoEqAppliedWithPreamp, setStatus, showMessage],
  );

  /** Labels a graphic EQ the backend loaded itself (a device's sound profile). */
  const adoptEqualizer = useCallback(
    (bands: number[], preampDb: number, autoEqName: string | null) => {
      setProfilePreamp({ bands: bands.join(), db: preampDb });
      if (autoEqName) {
        const entry = autoEqPreset(autoEqName, bands, preampDb);
        setEqPresets((prev) => [...prev.filter((p) => p.id !== entry.id), entry]);
        setSelectedEqPreset(entry.id);
        return;
      }
      const match = eqPresets.find((p) => p.bands.every((gain, i) => gain === bands[i]));
      const flat = bands.every((gain) => gain === 0);
      setSelectedEqPreset(match?.id ?? (flat ? FLAT_EQ_PRESET_ID : CUSTOM_EQ_PRESET_ID));
    },
    [eqPresets, setProfilePreamp],
  );

  return {
    eqPresets,
    setEqPresets,
    selectedEqPreset,
    setSelectedEqPreset,
    isEqPresetMenuOpen,
    setIsEqPresetMenuOpen,
    handleEqBandChange,
    handleEqToggle,
    handleApplyEqPreset,
    handleApplyAutoEqProfile,
    handleResetEq,
    adoptEqualizer,
  };
}
