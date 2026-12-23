import React from 'react';
import type { Translations } from '../../i18n';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { Button } from '../ui';
import { X } from '../ui/icons';

export interface TrackTableFooterProps {
  loc: Translations;
  selectedCount: number;
  /** Length and size of the selected songs. */
  selectedSummary: string;
  /** Buttons that act on the selection. */
  bulkActions: React.ReactNode;
  onClearSelection: () => void;
  /** Keeps the normal content under the bulk bar (page buttons, so a selection can span pages). */
  keepContent?: boolean;
  className?: string;
  children: React.ReactNode;
}

/** Bottom band of a track table: the list's totals, or the actions for the selected songs. */
export function TrackTableFooter({
  loc,
  selectedCount,
  selectedSummary,
  bulkActions,
  onClearSelection,
  keepContent = false,
  className,
  children,
}: TrackTableFooterProps) {
  const selecting = selectedCount > 0;
  return (
    <div className={cn('track-band track-foot mt-1.5 rounded-b-2xl border-t border-line text-xs text-fg-secondary', className)}>
      {selecting && (
        <div
          role="toolbar"
          aria-label={fmt(loc.queue.selectedCount, String(selectedCount))}
          className="flex min-h-11 flex-wrap items-center gap-1.5 py-1.5"
        >
          <b className="text-ui text-fg">{fmt(loc.queue.selectedCount, String(selectedCount))}</b>
          {selectedSummary && <span className="mr-1.5">{selectedSummary}</span>}
          {bulkActions}
          <Button variant="ghost" size="sm" onClick={onClearSelection} className="ml-auto">
            <X /> {loc.queue.clearSelection}
          </Button>
        </div>
      )}
      {(!selecting || keepContent) && <div className="flex min-h-11 flex-wrap items-center gap-x-4 gap-y-1 py-1.5">{children}</div>}
    </div>
  );
}
