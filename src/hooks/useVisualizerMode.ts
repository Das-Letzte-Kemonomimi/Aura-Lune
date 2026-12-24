import { useCallback } from 'react';
import {
  DEFAULT_VISUALIZER_MODE,
  nextVisualizerMode,
  parseVisualizerMode,
  type VisualizerMode,
} from '../components/player/spectrum/modeRegistry';
import { usePersistedState } from './usePersistedState';

/** The visualizer, shared by every one on screen: a change in one shows in all. Persisted. */
export function useVisualizerMode() {
  const [mode, setMode] = usePersistedState<VisualizerMode>('auralune_visualizer_mode', DEFAULT_VISUALIZER_MODE, {
    parse: parseVisualizerMode,
  });
  const showNext = useCallback(() => setMode(nextVisualizerMode), [setMode]);
  return { mode, setMode, showNext };
}
