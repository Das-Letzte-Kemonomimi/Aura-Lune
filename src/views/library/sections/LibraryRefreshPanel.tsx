import React from 'react';
import { Check, Copy, RefreshCw, X } from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';
import type { LibraryRefreshSummary } from '../../../types/library';
import { fmt } from '../../../utils/fmt';
import { Button, Card, IconButton, ProgressBar } from '../../../components/ui';

export type LibraryRefreshPanelProps = Pick<
  LibraryViewProps,
  'loc' | 'libraryRefresh' | 'libraryRefreshSummary' | 'dismissLibraryRefreshSummary'
> & {
  /** Without it (the settings window) the duplicate finder button is left out. */
  setIsDuplicateFinderOpen?: LibraryViewProps['setIsDuplicateFinderOpen'];
  cancelLibraryJob?: () => Promise<void>;
};

type SummaryCount = Exclude<keyof LibraryRefreshSummary, 'backup_path' | 'tracks_checked' | 'tags_reread' | 'possible_duplicates' | 'quick' | 'cancelled'>;

/** Summary lines in display order; only non-zero counts are listed. */
const SUMMARY_LINES: SummaryCount[] = [
  'relinked',
  'duplicates_merged',
  'missing_removed',
  'albums_regrouped',
  'artists_merged',
  'unavailable_kept',
  'errors',
];

/** Live progress of a library refresh, then a dismissible summary of what it changed. */
export const LibraryRefreshPanel: React.FC<LibraryRefreshPanelProps> = ({
  cancelLibraryJob,
  dismissLibraryRefreshSummary,
  libraryRefresh,
  libraryRefreshSummary,
  loc,
  setIsDuplicateFinderOpen,
}) => {
  if (libraryRefresh.running) {
    const { phase, processed, total } = libraryRefresh;
    const phaseLabel = phase ? loc.library.refreshPhases[phase] : loc.library.refreshPhases.preparing;
    return (
      <Card highlight="cyan" role="status" aria-live="polite">
        <div className="mb-2 flex items-center justify-between gap-3 text-ui">
          <span className="flex items-center gap-2 font-semibold">
            <RefreshCw size={14} className="text-accent-cyan motion-safe:animate-spin" />
            {phaseLabel}
          </span>
          <div className="flex items-center gap-2">
            {(total > 0 || processed > 0) && (
              <span className="font-mono tabular-nums text-fg-muted">
                {total > 0 ? `${processed} / ${total}` : processed}
              </span>
            )}
            {cancelLibraryJob && (
              <Button size="sm" onClick={() => void cancelLibraryJob()}>
                {loc.library.cancelScan}
              </Button>
            )}
          </div>
        </div>
        <ProgressBar value={total > 0 ? (processed / total) * 100 : 0} tone="cyan" label={phaseLabel} />
      </Card>
    );
  }

  if (!libraryRefreshSummary) return null;
  const summary = libraryRefreshSummary;
  const lines = SUMMARY_LINES.filter((key) => summary[key] > 0);
  const added = summary.quick ? summary.tags_reread : 0;
  const title = summary.quick ? loc.library.checkSummaryTitle : loc.library.refreshSummaryTitle;
  return (
    <Card highlight="cyan">
      <div className="mb-2 flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-ui font-semibold text-accent-green">
          <Check size={14} />
          {fmt(title, String(summary.tracks_checked))}
        </p>
        <IconButton size="sm" label={loc.common.close} onClick={dismissLibraryRefreshSummary}>
          <X />
        </IconButton>
      </div>
      {lines.length === 0 && added === 0 && summary.possible_duplicates === 0 ? (
        <p className="text-ui text-fg-muted">{loc.library.refreshSummaryNothing}</p>
      ) : (
        <ul className="flex flex-col gap-1 text-ui">
          {added > 0 && <li>{fmt(loc.library.checkSummaryAdded, String(added))}</li>}
          {lines.map((key) => (
            <li key={key}>{fmt(loc.library.refreshSummary[key], String(summary[key]))}</li>
          ))}
          {summary.possible_duplicates > 0 && (
            <li className="flex flex-wrap items-center gap-2">
              {fmt(loc.library.refreshSummary.possible_duplicates, String(summary.possible_duplicates))}
              {setIsDuplicateFinderOpen && (
                <Button size="sm" onClick={() => setIsDuplicateFinderOpen(true)}>
                  <Copy className="text-accent-cyan" />
                  {loc.library.duplicateFinder}
                </Button>
              )}
            </li>
          )}
        </ul>
      )}
      {summary.backup_path && <p className="mt-2 text-xs text-fg-muted">{loc.library.refreshSummaryBackup}</p>}
    </Card>
  );
};
