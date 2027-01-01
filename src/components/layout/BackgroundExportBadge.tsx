import React from 'react';
import { basenameOf } from '../../utils/exportPaths';
import { Button, IconTile, ProgressBar, Spinner } from '../ui';
import type { Translations } from '../../i18n';

interface BackgroundExportBadgeProps {
  isTranscoding: boolean;
  transcodeProgress: { percent: number } | null;
  transcodeElapsedSeconds: number;
  transcodeOutput: string;
  onOpenExport: () => void;
  loc: Translations;
}

export const BackgroundExportBadge: React.FC<BackgroundExportBadgeProps> = ({
  isTranscoding,
  transcodeProgress,
  transcodeElapsedSeconds,
  transcodeOutput,
  onOpenExport,
  loc,
}) => {
  if (!isTranscoding) return null;

  const percent = transcodeProgress && transcodeProgress.percent > 0 ? Math.round(transcodeProgress.percent) : null;
  const outputFileName = transcodeOutput ? basenameOf(transcodeOutput) : loc.notifications.exportProcessing;

  return (
    // Positioned and layered by the `Toaster` it is stacked in.
    <div className="bg-modal pointer-events-auto flex w-full min-w-70 items-center gap-3 rounded-xl border border-line-accent px-4 py-3 shadow-panel motion-safe:animate-fade-in">
      <IconTile size="sm">
        <Spinner tone="current" />
      </IconTile>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center justify-between gap-2">
          <span className="text-ui font-bold text-fg">{loc.notifications.exportBackground}</span>
          <span className="font-mono text-xs font-bold text-fg tabular-nums">
            {percent !== null ? `${percent}%` : `${transcodeElapsedSeconds}s`}
          </span>
        </div>
        <ProgressBar value={percent} size="sm" label={loc.notifications.exportBackground} className="my-1" />
        <div className="truncate text-xxs text-fg-secondary">{outputFileName}</div>
      </div>
      <Button size="sm" onClick={onOpenExport} title={loc.notifications.exportDetailsTooltip} className="shrink-0">
        {loc.notifications.exportDetails}
      </Button>
    </div>
  );
};
