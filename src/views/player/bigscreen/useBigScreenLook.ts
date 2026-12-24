import { parseBoolean, parseOneOf, usePersistedState } from '../../../hooks/usePersistedState';
import {
  BIG_SCREEN_AMBIENT_SPECTRUM,
  BIG_SCREEN_BACKDROPS,
  BIG_SCREEN_SIDE_PANELS,
  type BigScreenAmbientSpectrum,
  type BigScreenBackdropMode,
  type BigScreenSidePanel,
} from './bigScreenModel';

/** What Full Screen shows around the deck, shared with Settings. Persisted. */
export function useBigScreenLook() {
  const [backdropMode, setBackdropMode] = usePersistedState<BigScreenBackdropMode>('auralune_bigscreen_backdrop', 'cover-aura', {
    parse: parseOneOf(BIG_SCREEN_BACKDROPS),
  });
  const [ambienceEnabled, setAmbienceEnabled] = usePersistedState<boolean>('auralune_bigscreen_ambience', true, {
    parse: parseBoolean,
  });
  const [ambientSpectrum, setAmbientSpectrum] = usePersistedState<BigScreenAmbientSpectrum>(
    'auralune_bigscreen_ambient_spectrum',
    'ribbon',
    { parse: parseOneOf(BIG_SCREEN_AMBIENT_SPECTRUM) },
  );
  const [pinHud, setPinHud] = usePersistedState<boolean>('auralune_bigscreen_pin_hud', false, { parse: parseBoolean });
  const [sidePanel, setSidePanel] = usePersistedState<BigScreenSidePanel>('auralune_bigscreen_side_panel', 'lyrics', {
    parse: parseOneOf(BIG_SCREEN_SIDE_PANELS),
  });
  return {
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
  };
}
