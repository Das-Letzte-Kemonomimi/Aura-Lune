import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../../api/ipc';
import { SOUND_PROFILE_EVENT } from '../../../hooks/useSoundProfiles';
import { useTauriEvent } from '../../../hooks/useTauriEvent';
import type {
  ParametricBandDto,
  ParametricEqPresetDto,
  ParametricEqStateDto,
} from '../../../utils/parametricEqMath';
import { createPeqSaver } from '../../../utils/peqPersistence';

/** Smooth while a node is dragged, without flooding GStreamer. */
const SEND_THROTTLE_MS = 35;

const EMPTY_STATE: ParametricEqStateDto = { enabled: false, preamp_db: 0, bands: [] };

const DEFAULT_STATE: ParametricEqStateDto = {
  ...EMPTY_STATE,
  bands: [
    { id: 'b1', filter_type: 'low-shelf', freq: 80, gain_db: 0, q: 0.707, enabled: true },
    { id: 'b2', filter_type: 'peak', freq: 250, gain_db: 0, q: 1.414, enabled: true },
    { id: 'b3', filter_type: 'peak', freq: 1000, gain_db: 0, q: 1.414, enabled: true },
    { id: 'b4', filter_type: 'peak', freq: 4000, gain_db: 0, q: 1.414, enabled: true },
    { id: 'b5', filter_type: 'high-shelf', freq: 10000, gain_db: 0, q: 0.707, enabled: true },
  ],
};

/** The parametric EQ of the engine: shown here, changed here and saved shortly after each change. */
export function usePeqState() {
  const [state, setState] = useState(EMPTY_STATE);
  const [presets, setPresets] = useState<ParametricEqPresetDto[]>([]);
  /** The preset the state is, empty from the first change by hand. */
  const [presetId, setPresetId] = useState('');
  /** Edits build on this one: while a node is dragged they come faster than React draws. */
  const latestRef = useRef(state);
  const throttleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [saver] = useState(() => createPeqSaver());

  const show = useCallback((next: ParametricEqStateDto, nextPresetId = '') => {
    latestRef.current = next;
    setState(next);
    setPresetId(nextPresetId);
  }, []);

  const send = useCallback(() => {
    if (throttleRef.current) clearTimeout(throttleRef.current);
    throttleRef.current = null;
    saver.schedule(latestRef.current);
    invoke('set_parametric_eq_state', { eqState: latestRef.current }).catch((e: unknown) =>
      console.error('Failed to save the PEQ state:', errorMessage(e)),
    );
  }, [saver]);

  /** Sends an edit that still waits for its turn. */
  const flush = useCallback(() => {
    if (throttleRef.current) send();
  }, [send]);

  useEffect(
    () => () => {
      flush();
      saver.flush();
    },
    [flush, saver],
  );

  // Another output device's sound may be loaded while the dialog is open.
  const [reloadCount, setReloadCount] = useState(0);
  useTauriEvent(SOUND_PROFILE_EVENT, () => setReloadCount((n) => n + 1));

  useEffect(() => {
    let cancelled = false;
    invoke<ParametricEqStateDto>('get_parametric_eq_state')
      .then((loaded) => {
        if (cancelled) return;
        if (loaded.bands.length > 0) {
          show(loaded);
        } else {
          show(DEFAULT_STATE);
          send();
        }
      })
      .catch((e: unknown) => console.error('Failed to fetch the PEQ state:', errorMessage(e)));
    return () => {
      cancelled = true;
    };
  }, [reloadCount, show, send]);

  useEffect(() => {
    invoke<ParametricEqPresetDto[]>('get_parametric_eq_presets')
      .then(setPresets)
      .catch((e: unknown) => console.error('Failed to fetch the PEQ presets:', errorMessage(e)));
  }, []);

  /** Changes the state and sends it at once. */
  const change = (patch: Partial<ParametricEqStateDto>, nextPresetId?: string) => {
    show({ ...latestRef.current, ...patch }, nextPresetId);
    send();
  };

  /** Changes the state from a slider or a dragged node. It turns the EQ on, so the listener hears it. */
  const adjust = (patch: Partial<ParametricEqStateDto>) => {
    show({ ...latestRef.current, ...patch, enabled: true });
    throttleRef.current ??= setTimeout(send, SEND_THROTTLE_MS);
  };

  const mapBands = (update: (band: ParametricBandDto) => ParametricBandDto) => latestRef.current.bands.map(update);

  return {
    state,
    presets,
    presetId,
    change,
    flush,
    toggle: () => change({ enabled: !state.enabled }, presetId),
    setPreamp: (preamp_db: number) => adjust({ preamp_db }),
    resetFlat: () => change({ preamp_db: 0, bands: mapBands((band) => ({ ...band, gain_db: 0 })) }),
    updateBand: (id: string, patch: Partial<ParametricBandDto>) =>
      adjust({ bands: mapBands((band) => (band.id === id ? { ...band, ...patch } : band)) }),
    addBand: (band: ParametricBandDto) => change({ enabled: true, bands: [...latestRef.current.bands, band] }),
    deleteBand: (id: string) => change({ bands: latestRef.current.bands.filter((band) => band.id !== id) }),
  };
}
