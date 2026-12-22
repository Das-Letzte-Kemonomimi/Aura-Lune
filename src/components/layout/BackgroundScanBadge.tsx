import React from 'react';
import { cn } from '../../utils/cn';
import { Button, Spinner } from '../ui';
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
  const phaseLabel = phase ? loc.library.refreshPhases[phase] : loc.library.refreshPhases.preparing;
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-modal pointer-events-auto flex w-full min-w-70 items-center gap-3 rounded-2xl border border-accent-cyan px-4.5 py-3 shadow-halo-xl shadow-accent-cyan/30 motion-safe:animate-fade-in"
    >
      <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-accent-cyan/20 text-accent-cyan">
        <Spinner tone="current" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center justify-between gap-2">
          <span className="truncate text-ui font-bold text-fg">{loc.notifications.scanBackground}</span>
          <span className="shrink-0 font-mono text-xs font-bold tabular-nums text-accent-cyan">
            {percent !== null ? `${percent}%` : processed > 0 ? String(processed) : ''}
          </span>
        </div>
        <div className="my-0.5 h-1 w-full overflow-hidden rounded-xs bg-white/10">
          <div
            className={cn(
              'h-full rounded-xs bg-linear-to-r from-accent-cyan to-accent-purple transition-[width] duration-200',
              percent === null && 'motion-safe:animate-pulse',
            )}
            style={{ width: percent !== null ? `${Math.max(3, percent)}%` : '100%' }}
          />
        </div>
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
