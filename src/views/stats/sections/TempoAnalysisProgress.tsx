import { Button, Callout, ProgressBar } from '../../../components/ui';
import { useTempoAnalysis } from '../../../hooks/useTempoAnalysis';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';

export interface TempoAnalysisProgressProps {
  loc: Translations;
  /** New results are in: the charts should be read again. */
  onFinished: () => void;
}

/** How many songs have a known tempo and key, with a pause switch, until all have been listened to. */
export function TempoAnalysisProgress({ loc, onFinished }: TempoAnalysisProgressProps) {
  const { status, error, setEnabled } = useTempoAnalysis(onFinished);
  const done = status !== null && status.analysed + status.unclear >= status.total;
  if (!error && (!status || done)) return null;

  return (
    <div className="mb-6 flex flex-col gap-2">
      {status && !done && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-ui text-fg-secondary">
              {!status.enabled
                ? loc.discovery.analysisPaused
                : status.running
                  ? loc.discovery.analysisRunning
                  : loc.discovery.analysisWaiting}
            </p>
            <Button size="sm" onClick={() => void setEnabled(!status.enabled)}>
              {status.enabled ? loc.discovery.pause : loc.discovery.resume}
            </Button>
          </div>
          <ProgressBar
            value={((status.analysed + status.unclear) / status.total) * 100}
            label={loc.stats.tempoKeysTitle}
          />
          <p className="text-xs text-fg-muted">
            {fmt(loc.discovery.analysisProgress, status.analysed, status.total)}
            {status.unclear > 0 && ` · ${fmt(loc.stats.tempoUnclear, status.unclear)}`}
          </p>
        </>
      )}
      {error && (
        <Callout tone="danger" role="alert">
          {error}
        </Callout>
      )}
    </div>
  );
}
