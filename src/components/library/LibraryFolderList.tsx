import { useState } from 'react';
import type { Translations } from '../../i18n';
import type { LibraryFolder } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { Badge, Button, IconButton } from '../ui';
import { Folder, Trash2 } from '../ui/icons';

export interface LibraryFolderListProps {
  loc: Translations;
  folders: LibraryFolder[];
  disabled: boolean;
  onRemove: (path: string) => void;
}

/** Music folders with their song counts. Removing one asks first, because ratings and play counts go with it. */
export function LibraryFolderList({ loc, folders, disabled, onRemove }: LibraryFolderListProps) {
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null);
  const text = loc.settings.libraryFolders;

  const handleConfirmRemove = (path: string) => {
    setConfirmingPath(null);
    onRemove(path);
  };

  return (
    <ul className="divide-y divide-line">
      {folders.map((folder) => (
        <li key={folder.path} className="px-4 py-3">
          <div className="flex items-center gap-3">
            <Folder size={16} className="shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-mono text-ui text-fg" title={folder.path}>
                {folder.path}
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-fg-muted">
                {fmt(text.songs, String(folder.track_count))}
                {!folder.available && (
                  <Badge tone="amber" size="xs">
                    {text.unavailable}
                  </Badge>
                )}
              </p>
            </div>
            <IconButton
              size="sm"
              label={fmt(text.removeLabel, folder.path)}
              disabled={disabled}
              onClick={() => setConfirmingPath(folder.path)}
            >
              <Trash2 />
            </IconButton>
          </div>
          {confirmingPath === folder.path && (
            <div className="mt-2 flex flex-wrap items-center justify-end gap-2">
              <p className="mr-auto text-xs text-fg-muted">{fmt(text.removeConfirm, String(folder.track_count))}</p>
              <Button variant="danger" size="sm" disabled={disabled} onClick={() => handleConfirmRemove(folder.path)}>
                {text.remove}
              </Button>
              <Button size="sm" onClick={() => setConfirmingPath(null)}>
                {loc.common.cancel}
              </Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
