import type React from 'react';
import { LayoutGrid, List, Search, X } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { IconButton, SegmentedControl, Select, TextField } from '../../../components/ui';
import type { PlaylistLayoutMode, PlaylistSortField } from '../playlistModel';

export interface PlaylistsToolbarProps {
  loc: Translations;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  sortField: PlaylistSortField;
  onSortChange: (value: PlaylistSortField) => void;
  layoutMode: PlaylistLayoutMode;
  onLayoutChange: (value: PlaylistLayoutMode) => void;
}

/** Discovery & layout bar for filtering, sorting, and switching playlist overview density. */
export const PlaylistsToolbar: React.FC<PlaylistsToolbarProps> = ({
  loc,
  searchQuery,
  onSearchChange,
  sortField,
  onSortChange,
  layoutMode,
  onLayoutChange,
}) => {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-56 flex-1 sm:max-w-sm">
        <TextField
          aria-label={loc.playlists.searchPlaylists}
          placeholder={loc.playlists.searchPlaylists}
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          icon={<Search size={15} />}
          endAction={
            searchQuery ? (
              <IconButton size="sm" label={loc.common.clear} onClick={() => onSearchChange('')}>
                <X />
              </IconButton>
            ) : undefined
          }
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Select<PlaylistSortField>
          aria-label={loc.playlists.sortUpdated}
          value={sortField}
          onChange={onSortChange}
          align="end"
          className="w-44"
          options={[
            { value: 'updated', label: loc.playlists.sortUpdated },
            { value: 'name', label: loc.playlists.sortName },
            { value: 'tracks', label: loc.playlists.sortTracks },
            { value: 'duration', label: loc.playlists.sortDuration },
            { value: 'created', label: loc.playlists.sortCreated },
          ]}
        />

        <SegmentedControl<PlaylistLayoutMode>
          label={loc.playlists.viewShowcase}
          value={layoutMode}
          onChange={onLayoutChange}
          size="sm"
          items={[
            {
              value: 'showcase',
              label: loc.playlists.viewShowcase,
              icon: <LayoutGrid size={14} />,
            },
            {
              value: 'compact',
              label: loc.playlists.viewCompact,
              icon: <LayoutGrid size={12} />,
            },
            {
              value: 'list',
              label: loc.playlists.viewList,
              icon: <List size={14} />,
            },
          ]}
        />
      </div>
    </div>
  );
};
