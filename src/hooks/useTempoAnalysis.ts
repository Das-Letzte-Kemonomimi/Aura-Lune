import { useEffect, useRef } from 'react';
import { clearRecapCache } from '../state/recapCache';
import type { TempoAnalysisStatus } from '../types/analysis';
import { useBackgroundAnalysis } from './useBackgroundAnalysis';

/**
 * Progress of the tempo and key analysis. `onFinished` is called when a run ends while it is on
 * screen; results found meanwhile show up the next time the statistics are opened.
 */
export function useTempoAnalysis(onFinished: () => void) {
  const analysis = useBackgroundAnalysis<TempoAnalysisStatus>('get_tempo_analysis_status', 'set_tempo_analysis_enabled');
  const { status } = analysis;
  const seen = useRef<TempoAnalysisStatus | null>(null);

  useEffect(() => {
    const before = seen.current;
    seen.current = status;
    if (!before || !status) return;
    if (before.analysed !== status.analysed) clearRecapCache();
    if (before.running && !status.running) onFinished();
  }, [onFinished, status]);

  return analysis;
}
