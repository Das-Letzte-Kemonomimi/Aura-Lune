import type { Translations } from '../../../i18n';
import type { LibraryRefreshProgress } from '../../../types/library';
import { formatBytes } from '../../../utils/fileSizeFormat';
import { fmt } from '../../../utils/fmt';
import { Button, ConfirmButton, ModalFooter, ProgressBar } from '../../ui';
import { CopyListButton } from './CopyListButton';
import type { DuplicateSelection } from './duplicatesModel';

interface DuplicateFooterProps {
  loc: Translations;
  selection: DuplicateSelection;
  formatCount: (count: number) => string;
  /** `null` while nothing is being merged. */
  progress: LibraryRefreshProgress | null;
  isStopping: boolean;
  /** The list is being searched again. */
  disabled: boolean;
  onMerge: () => void;
  onStop: () => void;
  onError: (error: unknown) => void;
}

/** What is selected and the button that merges it, or how far the merge is. */
export function DuplicateFooter({
  loc,
  selection,
  formatCount,
  progress,
  isStopping,
  disabled,
  onMerge,
  onStop,
  onError,
}: DuplicateFooterProps) {
  const t = loc.duplicateFinder;
  if (progress) {
    const phase = progress.phase ? loc.library.refreshPhases[progress.phase] : '';
    return (
      <ModalFooter className="flex-nowrap gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex justify-between gap-3 text-ui text-fg-secondary tabular-nums">
            <span role="status">{phase}</span>
            {progress.total > 0 && (
              <span>
                {formatCount(progress.processed)} / {formatCount(progress.total)}
              </span>
            )}
          </div>
          <ProgressBar label={phase} value={progress.total > 0 ? (progress.processed / progress.total) * 100 : null} />
        </div>
        <Button busy={isStopping} onClick={onStop}>
          {t.stop}
        </Button>
      </ModalFooter>
    );
  }

  const isEmpty = selection.songs.length === 0;
  const songs = formatCount(selection.songs.length);
  const extras = formatCount(selection.extras.length);
  return (
    <ModalFooter>
      <p className="min-w-60 flex-1 text-ui text-fg-secondary tabular-nums">
        {isEmpty ? t.nothingSelected : fmt(t.selection, songs, extras, formatBytes(selection.extraBytes))}
      </p>
      <CopyListButton loc={loc} disabled={isEmpty} paths={() => selection.extras.map(({ path }) => path)} onError={onError}>
        {t.copyExtras}
      </CopyListButton>
      <ConfirmButton
        variant="primary"
        disabled={isEmpty || disabled}
        question={fmt(t.confirmMerge, songs, extras)}
        confirmLabel={t.merge}
        cancelLabel={loc.common.cancel}
        onConfirm={onMerge}
      >
        {t.merge}
      </ConfirmButton>
    </ModalFooter>
  );
}
