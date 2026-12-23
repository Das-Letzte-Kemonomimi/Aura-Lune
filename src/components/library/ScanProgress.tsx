import type { Translations } from '../../i18n';
import type { LibraryRefreshProgress } from '../../types/library';
import { cn } from '../../utils/cn';
import { Button, ProgressBar } from '../ui';

export interface ScanProgressProps {
  loc: Translations;
  scan: LibraryRefreshProgress;
  onCancel?: () => void;
  className?: string;
}

/** The running library scan: what it does now, how far it is and, optionally, a way to stop it. */
export function ScanProgress({ loc, scan, onCancel, className }: ScanProgressProps) {
  const { phase, processed, total } = scan;
  const label = loc.library.refreshPhases[phase || 'preparing'];
  const count = total > 0 ? `${processed} / ${total}` : processed > 0 ? String(processed) : '';

  return (
    <div className={cn('flex w-full items-center gap-4', className)}>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex items-baseline justify-between gap-3 text-ui">
          <span role="status" className="truncate font-semibold text-fg">
            {label}
          </span>
          <span className="shrink-0 font-mono text-xs text-fg-secondary tabular-nums">{count}</span>
        </div>
        <ProgressBar value={total > 0 ? (processed / total) * 100 : 0} label={label} />
      </div>
      {onCancel && (
        <Button size="sm" onClick={onCancel}>
          {loc.common.cancel}
        </Button>
      )}
    </div>
  );
}
