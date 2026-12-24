import React from 'react';
import { Callout, SettingsGroup } from '../../components/ui';
import { useBackgroundAnalysis } from '../../hooks/useBackgroundAnalysis';
import type { Translations } from '../../i18n';
import type { TempoAnalysisStatus } from '../../types/analysis';
import { fmt } from '../../utils/fmt';
import { ToggleRow } from './ToggleRow';

/** Switch and progress of the tempo and key analysis. It reads the progress while it is mounted. */
export const TempoAnalysisGroup: React.FC<{ loc: Translations }> = ({ loc }) => {
  const { status, error, setEnabled } = useBackgroundAnalysis<TempoAnalysisStatus>(
    'get_tempo_analysis_status',
    'set_tempo_analysis_enabled',
  );
  const text = loc.settings.libraryDownloads;

  return (
    <SettingsGroup label={text.analysisGroup}>
      <ToggleRow
        title={text.tempoAnalysis}
        description={status ? fmt(loc.discovery.analysisProgress, status.analysed, status.total) : undefined}
        checked={status?.enabled ?? false}
        disabled={!status}
        onChange={(enabled) => void setEnabled(enabled)}
      >
        {error && (
          <Callout tone="danger" role="alert">
            {error}
          </Callout>
        )}
      </ToggleRow>
    </SettingsGroup>
  );
};
