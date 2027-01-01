import type { Translations } from '../../i18n';
import type { LibraryFolder } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { Badge, ConfirmButton } from '../ui';
import { Folder, Trash2 } from '../ui/icons';

interface LibraryFolderListProps {
  loc: Translations;
  folders: LibraryFolder[];
  disabled: boolean;
  onRemove: (path: string) => void;
}

/** Music folders with their song counts. Removing one asks first, because ratings and play counts go with it. */
export function LibraryFolderList({ loc, folders, disabled, onRemove }: LibraryFolderListProps) {
  const text = loc.settings.libraryFolders;

  return (
    <ul className="divide-y divide-line">
      {folders.map((folder) => (
        <li key={folder.path} className="flex items-center gap-3 px-4 py-3">
          <Folder size={16} className="shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-mono text-ui text-fg" title={folder.path}>
              {folder.path}
            </p>
            <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-fg-muted tabular-nums">
              {fmt(text.songs, String(folder.track_count))}
              {!folder.available && (
                <Badge tone="amber" size="xs">
                  {text.unavailable}
                </Badge>
              )}
            </p>
          </div>
          <ConfirmButton
            iconLabel={fmt(text.removeLabel, folder.path)}
            disabled={disabled}
            question={fmt(text.removeConfirm, String(folder.track_count))}
            confirmLabel={text.remove}
            cancelLabel={loc.common.cancel}
            onConfirm={() => onRemove(folder.path)}
          >
            <Trash2 />
          </ConfirmButton>
        </li>
      ))}
    </ul>
  );
}
