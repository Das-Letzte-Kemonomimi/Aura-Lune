import { useEffect, useState } from 'react';
import { invoke, logFailure } from '../../../api/ipc';
import type { Translations } from '../../../i18n';
import type { LibraryFolder } from '../../../types/library';
import { Checkbox, IconButton, Select, TextField } from '../../ui';
import { Search, X } from '../../ui/icons';

const BEST = 'best';
const CHOOSE = 'choose';

interface DuplicateToolbarProps {
  loc: Translations;
  query: string;
  onQuery: (query: string) => void;
  /** The folder whose files are kept; `null` keeps the best ones. */
  folder: string | null;
  onFolder: (folder: string | null) => void;
  onError: (error: unknown) => void;
  allTicked: boolean;
  onTickAll: (on: boolean) => void;
  /** Whether there is a song to tick. */
  hasSongs: boolean;
  /** A merge is running. */
  disabled: boolean;
}

/** Search, the rule for the file to keep, and "select all". */
export function DuplicateToolbar({
  loc,
  query,
  onQuery,
  folder,
  onFolder,
  onError,
  allTicked,
  onTickAll,
  hasSongs,
  disabled,
}: DuplicateToolbarProps) {
  const t = loc.duplicateFinder;
  const [libraryFolders, setLibraryFolders] = useState<string[]>([]);
  useEffect(() => {
    invoke<LibraryFolder[]>('list_library_folders').then(
      (folders) => setLibraryFolders(folders.map(({ path }) => path)),
      logFailure('Failed to list the library folders'),
    );
  }, []);

  // With a single library folder every file is in it, so it says nothing.
  const offered = new Set(libraryFolders.length > 1 ? libraryFolders : []);
  if (folder !== null) offered.add(folder);

  const choose = async (value: string) => {
    if (value !== CHOOSE) {
      onFolder(value === BEST ? null : value);
      return;
    }
    try {
      const picked = await invoke<string | null>('pick_folder');
      if (picked) onFolder(picked);
    } catch (e: unknown) {
      onError(e);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <TextField
        size="sm"
        icon={<Search size={16} />}
        value={query}
        placeholder={t.search}
        aria-label={t.search}
        onChange={(e) => onQuery(e.target.value)}
        endAction={
          query && (
            <IconButton size="xs" label={loc.common.clear} onClick={() => onQuery('')}>
              <X />
            </IconButton>
          )
        }
        className="w-auto min-w-50 flex-1"
      />
      <div className="flex items-center gap-2 text-ui text-fg-muted">
        {t.keepLabel}
        <Select
          size="sm"
          aria-label={t.keepLabel}
          className="w-52"
          disabled={disabled}
          value={folder ?? BEST}
          onChange={(value) => void choose(value)}
          options={[
            { value: BEST, label: t.keepBest },
            ...[...offered].map((path) => ({ value: path, label: path, title: path })),
            { value: CHOOSE, label: t.keepChoose },
          ]}
        />
      </div>
      <label className="flex cursor-pointer items-center gap-2 text-ui text-fg-secondary">
        <Checkbox
          aria-label={t.selectAll}
          checked={allTicked}
          disabled={disabled || !hasSongs}
          onChange={(e) => onTickAll(e.target.checked)}
        />
        {t.selectAll}
      </label>
    </div>
  );
}
