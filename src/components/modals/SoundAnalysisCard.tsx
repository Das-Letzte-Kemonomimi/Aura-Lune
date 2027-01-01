import React, { useState } from 'react';
import type { Translations } from '../../i18n';
import { useBackgroundAnalysis } from '../../hooks/useBackgroundAnalysis';
import type { SoundAnalysisStatus } from '../../types/discovery';
import { fmt } from '../../utils/fmt';
import { Button, Callout, Card, ProgressBar, SectionHeader } from '../ui';
import { Activity } from '../ui/icons';

function stateText(status: SoundAnalysisStatus, loc: Translations): string {
  if (!status.enabled) return loc.discovery.analysisPaused;
  if (status.running) return loc.discovery.analysisRunning;
  if (status.analysed + status.failed >= status.total) return loc.discovery.analysisDone;
  return loc.discovery.analysisWaiting;
}

/** How much of the library the sound model has heard, with a pause switch. */
export const SoundAnalysisCard: React.FC<{ loc: Translations }> = ({ loc }) => {
  const { status, error, setEnabled } = useBackgroundAnalysis<SoundAnalysisStatus>(
    'get_sound_analysis_status',
    'set_sound_analysis_enabled',
  );
  const [switching, setSwitching] = useState(false);
  const turn = async (on: boolean) => {
    setSwitching(true);
    await setEnabled(on);
    setSwitching(false);
  };
  if (!status) return error ? <Callout tone="danger">{error}</Callout> : null;

  const progress = status.total > 0 ? (status.analysed / status.total) * 100 : 0;

  return (
    <Card padding="sm" className="flex flex-col gap-2.5">
      <SectionHeader
        icon={<Activity />}
        title={loc.discovery.analysisTitle}
        description={stateText(status, loc)}
      />
      <ProgressBar value={progress} label={loc.discovery.analysisTitle} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-fg-muted tabular-nums">
          {fmt(loc.discovery.analysisProgress, status.analysed, status.total)}
          {status.failed > 0 && ` · ${fmt(loc.discovery.analysisFailed, status.failed)}`}
        </span>
        <div className="flex gap-2">
          {status.error && status.enabled && (
            // Turning it on again makes the backend retry the model.
            <Button size="sm" busy={switching} onClick={() => void turn(true)}>
              {loc.discovery.retry}
            </Button>
          )}
          <Button size="sm" busy={switching} onClick={() => void turn(!status.enabled)}>
            {status.enabled ? loc.discovery.pause : loc.discovery.resume}
          </Button>
        </div>
      </div>
      {status.error && <Callout tone="danger">{fmt(loc.discovery.analysisError, status.error)}</Callout>}
      {error && <Callout tone="danger">{error}</Callout>}
    </Card>
  );
};
