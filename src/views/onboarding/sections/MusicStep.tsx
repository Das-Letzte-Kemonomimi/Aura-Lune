import { useEffect } from 'react';
import { LibraryFolderList } from '../../../components/library/LibraryFolderList';
import { Button, Callout, Card } from '../../../components/ui';
import { FolderPlus } from '../../../components/ui/icons';
import { ScanProgress } from '../../../components/library/ScanProgress';
import type { Translations } from '../../../i18n';
import type { LibraryFolder, LibraryRefreshProgress } from '../../../types/library';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';

export interface MusicStepProps {
  loc: Translations;
  folders: LibraryFolder[];
  foldersBusy: boolean;
  foldersError: string | null;
  /** The stored folder that already contains the one just picked. */
  folderCoveredBy: string | null;
  scan: LibraryRefreshProgress;
  onAddFolder: () => void;
  onRemoveFolder: (path: string) => void;
  onReloadFolders: () => void;
  onCancelScan: () => void;
}

/** Step 2: the folders that hold the music, and the scan that starts as soon as one is added. */
export function MusicStep({
  loc,
  folders,
  foldersBusy,
  foldersError,
  folderCoveredBy,
  scan,
  onAddFolder,
  onRemoveFolder,
  onReloadFolders,
  onCancelScan,
}: MusicStepProps) {
  const text = loc.onboarding;
  const disabled = foldersBusy || scan.running;
  const isEmpty = folders.length === 0 && !scan.running;

  // A dropped folder is stored by its scan, so the list is read again whenever a scan ends.
  useEffect(() => {
    if (!scan.running) onReloadFolders();
  }, [onReloadFolders, scan.running]);

  return (
    <>
      {/* A drop target to look at while empty; it folds into a row once there is a list to show. */}
      <div
        className={cn(
          'flex gap-x-4 gap-y-3',
          isEmpty
            ? 'min-h-56 flex-col items-center justify-center rounded-xl border-2 border-dashed border-line-accent bg-black/15 px-6 py-8 text-center'
            : 'flex-wrap items-center',
        )}
      >
        <Button size="lg" disabled={disabled} onClick={onAddFolder}>
          <FolderPlus /> {loc.settings.libraryFolders.add}
        </Button>
        <p className={cn('text-ui text-fg-secondary', !isEmpty && 'min-w-0 flex-1 basis-56')}>{text.dropHint}</p>
      </div>
      {foldersError && <Callout tone="danger">{`${loc.common.errorPrefix} ${foldersError}`}</Callout>}
      {folderCoveredBy && (
        <Callout tone="cyan">{fmt(loc.settings.libraryFolders.alreadyIncluded, folderCoveredBy)}</Callout>
      )}
      {folders.length > 0 && (
        <Card variant="inset" padding="none">
          <LibraryFolderList loc={loc} folders={folders} disabled={disabled} onRemove={onRemoveFolder} />
        </Card>
      )}
      {scan.running && (
        <div className="flex flex-col gap-2">
          <ScanProgress loc={loc} scan={scan} onCancel={onCancelScan} />
          <p className="text-xs text-fg-secondary">{text.scanContinues}</p>
        </div>
      )}
    </>
  );
}
