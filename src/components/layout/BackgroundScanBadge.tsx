import React from 'react';
import { Button, IconTile, ProgressBar, Spinner } from '../ui';
import type { LibraryRefreshProgress } from '../../types/library';
import type { Translations } from '../../i18n';

interface BackgroundScanBadgeProps {
  libraryRefresh: LibraryRefreshProgress;
  onCancel: () => void;
  loc: Translations;
}

/**
 * Floating background status badge (stacked inside `Toaster`) shown whenever a library scan or
 * refresh is running, with live progress and a Cancel button.
 */
export const BackgroundScanBadge: React.FC<BackgroundScanBadgeProps> = ({
  libraryRefresh,
  onCancel,
  loc,
}) => {
  if (!libraryRefresh.running) return null;

  const { phase, processed, total } = libraryRefresh;
  const phaseLabel = loc.library.refreshPhases[phase || 'preparing'];
  const title = phase === 'release-covers' ? loc.library.releaseCovers.menu : loc.notifications.scanBackground;
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-modal pointer-events-auto flex w-full min-w-70 items-center gap-3 rounded-xl border border-line-accent px-4 py-3 shadow-panel motion-safe:animate-fade-in"
    >
      <IconTile size="sm">
        <Spinner tone="current" />
      </IconTile>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-ui font-bold text-fg">{title}</span>
          <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-fg">
            {percent !== null ? `${percent}%` : processed > 0 ? String(processed) : ''}
          </span>
        </div>
        <ProgressBar value={percent} size="sm" label={title} className="my-1" />
        <div className="flex items-center justify-between gap-2 text-xxs text-fg-secondary">
          <span className="truncate">{phaseLabel}</span>
          {total > 0 && (
            <span className="shrink-0 font-mono tabular-nums">
              {processed} / {total}
            </span>
          )}
        </div>
      </div>
      <Button size="sm" onClick={onCancel} className="shrink-0">
        {loc.library.cancelScan}
      </Button>
    </div>
  );
};
