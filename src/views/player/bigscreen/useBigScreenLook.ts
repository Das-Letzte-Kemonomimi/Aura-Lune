import { useMemo } from 'react';
import { parseBoolean, parseOneOf, usePersistedState } from '../../../hooks/usePersistedState';
import { BIG_SCREEN_AMBIENT_SPECTRUM, BIG_SCREEN_BACKDROPS, BIG_SCREEN_SIDE_PANELS, type BigScreenSidePanel } from './bigScreenModel';

export type BigScreenLook = ReturnType<typeof useBigScreenLook>;

/** What Full Screen shows around the deck, shared with Settings. Persisted. */
export function useBigScreenLook() {
  const [backdropMode, setBackdropMode] = usePersistedState('auralune_bigscreen_backdrop', 'cover-aura', {
    parse: parseOneOf(BIG_SCREEN_BACKDROPS),
  });
  const [ambienceEnabled, setAmbienceEnabled] = usePersistedState('auralune_bigscreen_ambience', true, { parse: parseBoolean });
  const [ambientSpectrum, setAmbientSpectrum] = usePersistedState('auralune_bigscreen_ambient_spectrum', 'ribbon', {
    parse: parseOneOf(BIG_SCREEN_AMBIENT_SPECTRUM),
  });
  const [pinHud, setPinHud] = usePersistedState('auralune_bigscreen_pin_hud', false, { parse: parseBoolean });
  const [sidePanel, setSidePanel] = usePersistedState('auralune_bigscreen_side_panel', 'lyrics', {
    parse: parseOneOf(BIG_SCREEN_SIDE_PANELS),
  });
  return useMemo(() => ({
    backdropMode,
    setBackdropMode,
    ambienceEnabled,
    setAmbienceEnabled,
    ambientSpectrum,
    setAmbientSpectrum,
    pinHud,
    setPinHud,
    sidePanel,
    setSidePanel,
    /** Opens the panel, or closes it when it is the open one. */
    togglePanel: (panel: BigScreenSidePanel) => setSidePanel((open) => (open === panel ? 'none' : panel)),
  }), [backdropMode, setBackdropMode, ambienceEnabled, setAmbienceEnabled, ambientSpectrum, setAmbientSpectrum, pinHud, setPinHud, sidePanel, setSidePanel]);
}
