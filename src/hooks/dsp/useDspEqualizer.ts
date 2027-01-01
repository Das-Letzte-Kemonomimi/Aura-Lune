import { useEffect, useState } from 'react';
import { invoke, logFailure } from '../../api/ipc';
import { FLAT_EQ_BANDS, type EqualizerPreset } from '../../types/equalizer';
import { fmt } from '../../utils/fmt';
import { CUSTOM_EQ_PRESET_ID, FLAT_EQ_PRESET_ID, presetLabel } from '../../utils/dspPresetLabels';
import { useAttempt } from '../useAttempt';
import type { UseDspManagerOptions } from '../useDspManager';
import { useStableCallback } from '../useStableCallback';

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
  const attempt = useAttempt({ showMessage, loc });
  const [eqPresets, setEqPresets] = useState<EqualizerPreset[]>([]);
  const [selectedEqPreset, setSelectedEqPreset] = useState<string>(FLAT_EQ_PRESET_ID);

  useEffect(() => {
    invoke<EqualizerPreset[]>('get_equalizer_presets')
      // AutoEQ cards may already be there (a restored sound profile): keep them.
      .then((presets) => setEqPresets((prev) => [...presets, ...prev.filter((p) => p.category === 'autoeq')]))
      .catch(logFailure('Failed to fetch EQ presets'));
  }, []);

  /** Shows an AutoEQ profile as the selected card; applying it again refreshes its bands and cut. */
  const selectAutoEq = (profileName: string, bands: number[], preampDb: number) => {
    const entry = autoEqPreset(profileName, bands, preampDb);
    setEqPresets((prev) => [...prev.filter((p) => p.id !== entry.id), entry]);
    setSelectedEqPreset(entry.id);
  };

  const handleEqBandChange = useStableCallback(async (bandIndex: number, gainDb: number) => {
    // Move the fader first: waiting for the backend would make it snap back while dragging.
    // A band edit never flips the EQ switch: only the user's toggle enables it.
    setStatus((prev) => ({
      ...prev,
      equalizer_bands: (prev.equalizer_bands ?? FLAT_EQ_BANDS).map((gain, i) => (i === bandIndex ? gainDb : gain)),
    }));
    setSelectedEqPreset(CUSTOM_EQ_PRESET_ID);
    await invoke('set_equalizer_band', { band: bandIndex, gainDb }).catch(logFailure('Failed to change the EQ band'));
  });

  const handleEqToggle = useStableCallback(async () => {
    const enabled = !status.equalizer_enabled;
    await attempt(async () => {
      await invoke('set_equalizer_enabled', { enabled });
      setStatus((prev) => ({ ...prev, equalizer_enabled: enabled }));
      showMessage(enabled ? loc.notifications.eqEnabledMsg : loc.notifications.eqDisabledMsg);
    });
  });

  /** Loads bands that come with their own preamp (an AutoEQ profile's cut, otherwise none). */
  const applyBands = async (presetId: string, bands: number[], preampDb: number, message: string) => {
    const previous = selectedEqPreset;
    setSelectedEqPreset(presetId);
    const isApplied = await attempt(async () => {
      await invoke('set_equalizer_params', { enabled: status.equalizer_enabled ?? false, bands });
      // With Auto preamp on, `useDspPreamp` sets it from the bands instead.
      if (!preampAuto) {
        await invoke('set_equalizer_preamp', { preampDb }).catch(logFailure('Failed to set the EQ preamp'));
      }
      setStatus((prev) => ({ ...prev, equalizer_bands: [...bands] }));
      showMessage(message);
    });
    if (!isApplied) setSelectedEqPreset((current) => (current === presetId ? previous : current));
  };

  const handleApplyEqPreset = useStableCallback(async (presetId: string) => {
    const preset = eqPresets.find((p) => p.id === presetId);
    // The presets may not be loaded yet; Flat is always available.
    const bands = preset?.bands ?? (presetId === FLAT_EQ_PRESET_ID ? FLAT_EQ_BANDS : null);
    if (!bands) return;
    const name = presetLabel(loc, 'eq', presetId, preset?.name ?? presetId);
    await applyBands(presetId, bands, preset?.preampDb ?? 0, fmt(loc.notifications.eqAppliedPreset, name));
  });

  const handleResetEq = useStableCallback(() =>
    applyBands(FLAT_EQ_PRESET_ID, FLAT_EQ_BANDS, 0, loc.notifications.dspPresetFlat),
  );

  const handleApplyAutoEqProfile = useStableCallback((bands: number[], preampDb: number, profileName: string) =>
    attempt(async () => {
      await invoke('apply_auto_eq_profile', { profileName, bands, preampDb });
      selectAutoEq(profileName, bands, preampDb);
      setStatus((prev) => ({ ...prev, equalizer_bands: bands, equalizer_enabled: true }));
      showMessage(
        preampDb !== 0
          ? fmt(loc.notifications.autoEqAppliedWithPreamp, profileName, preampDb.toFixed(1))
          : fmt(loc.notifications.autoEqApplied, profileName),
      );
    }),
  );

  /** Labels a graphic EQ the backend loaded itself (a device's sound profile). */
  const adoptEqualizer = useStableCallback((bands: number[], preampDb: number, autoEqName: string | null) => {
    setProfilePreamp({ bands: bands.join(), db: preampDb });
    if (autoEqName) {
      selectAutoEq(autoEqName, bands, preampDb);
      return;
    }
    const match = eqPresets.find((p) => p.bands.every((gain, i) => gain === bands[i]));
    const flat = bands.every((gain) => gain === 0);
    setSelectedEqPreset(match?.id ?? (flat ? FLAT_EQ_PRESET_ID : CUSTOM_EQ_PRESET_ID));
  });

  return {
    eqPresets,
    selectedEqPreset,
    handleEqBandChange,
    handleEqToggle,
    handleApplyEqPreset,
    handleApplyAutoEqProfile,
    handleResetEq,
    adoptEqualizer,
  };
}
