import type React from 'react';
import type { Translations } from '../../i18n';
import type { LibraryRefreshProgress } from '../../types/library';
import { Button, EmptyState } from '../ui';
import { FilePlus, FolderPlus } from '../ui/icons';
import { ScanProgress } from './ScanProgress';

export interface AddMusicStateProps {
  loc: Translations;
  scan: LibraryRefreshProgress;
  onAddFolder: () => void;
  onAddFiles: () => void;
  title?: string;
  description?: string;
  /** Another way to begin, after the two buttons. */
  extraAction?: React.ReactNode;
  className?: string;
}

/** What an empty library shows: ways to add music or, while the first scan runs, its progress. */
export function AddMusicState({
  loc,
  scan,
  onAddFolder,
  onAddFiles,
  title = loc.library.empty,
  description = loc.library.emptyHint,
  extraAction,
  className,
}: AddMusicStateProps) {
  if (scan.running) {
    return (
      <EmptyState
        icon={<FolderPlus size={28} />}
        title={loc.notifications.scanBackground}
        action={<ScanProgress loc={loc} scan={scan} className="max-w-sm text-left" />}
        className={className}
      />
    );
  }
  return (
    <EmptyState
      icon={<FolderPlus size={28} />}
      title={title}
      description={description}
      action={
        <div className="flex flex-wrap justify-center gap-2.5">
          <Button variant="primary" onClick={onAddFolder}>
            <FolderPlus /> {loc.library.addFolder}
          </Button>
          <Button onClick={onAddFiles}>
            <FilePlus /> {loc.library.addFiles}
          </Button>
          {extraAction}
        </div>
      }
      className={className}
    />
  );
}
