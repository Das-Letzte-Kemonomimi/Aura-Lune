import type React from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { Badge, Button, IconButton, Select, TextField } from '../../../components/ui';
import type { PlaylistTrackSortField, SortDirection } from '../playlistModel';

export interface PlaylistDetailToolbarProps {
  loc: Translations;
  totalCount: number;
  visibleCount: number;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  sortField: PlaylistTrackSortField;
  onSortFieldChange: (field: PlaylistTrackSortField) => void;
  sortDir: SortDirection;
  onToggleSortDir: () => void;
  onSaveSortedOrder: () => void;
  onResetSort: () => void;
  selectedCount: number;
  allVisibleSelected: boolean;
  canMoveToTop: boolean;
  onToggleSelectAll: () => void;
  onClearSelection: () => void;
  onPlaySelected: () => void;
  onQueueSelected: () => void;
  onMoveSelectedToTop: () => void;
  onRemoveSelected: () => void;
}

/** In-playlist search, sort/save-order bar, and multi-select bulk actions strip. */
export const PlaylistDetailToolbar: React.FC<PlaylistDetailToolbarProps> = ({
  loc,
  totalCount,
  visibleCount,
  searchQuery,
  onSearchChange,
  sortField,
  onSortFieldChange,
  sortDir,
  onToggleSortDir,
  onSaveSortedOrder,
  onResetSort,
  selectedCount,
  allVisibleSelected,
  canMoveToTop,
  onToggleSelectAll,
  onClearSelection,
  onPlaySelected,
  onQueueSelected,
  onMoveSelectedToTop,
  onRemoveSelected,
}) => {
  const isCustomOrder = sortField === 'custom';

  return (
    <div className="mb-4 flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-52 flex-1 items-center gap-2.5 sm:max-w-md">
          <TextField
            size="sm"
            aria-label={loc.playlists.searchTracks}
            placeholder={loc.playlists.searchTracks}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            icon={<Search size={14} />}
            endAction={
              searchQuery ? (
                <IconButton size="sm" label={loc.common.clear} onClick={() => onSearchChange('')}>
                  <X />
                </IconButton>
              ) : undefined
            }
          />
          {searchQuery.trim() && (
            <span className="shrink-0 font-mono text-xs text-fg-muted tabular-nums">
              {fmt(loc.playlists.showingCount, String(visibleCount), String(totalCount))}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select<PlaylistTrackSortField>
            size="sm"
            aria-label={loc.playlists.customOrder}
            value={sortField}
            onChange={onSortFieldChange}
            align="end"
            className="w-40"
            options={[
              { value: 'custom', label: loc.playlists.customOrder },
              { value: 'title', label: loc.playlists.sortTrackTitle },
              { value: 'artist', label: loc.playlists.sortTrackArtist },
              { value: 'album', label: loc.playlists.sortTrackAlbum },
              { value: 'duration', label: loc.playlists.sortTrackDuration },
              { value: 'added', label: loc.playlists.sortTrackAdded },
              { value: 'bpm', label: loc.playlists.sortTrackBpm },
            ]}
          />

          {!isCustomOrder && (
            <>
              <IconButton
                size="sm"
                label={sortDir === 'asc' ? 'Ascending' : 'Descending'}
                onClick={onToggleSortDir}
              >
                {sortDir === 'asc' ? <ArrowUp /> : <ArrowDown />}
              </IconButton>
              <Button variant="tinted" tone="pink" size="sm" onClick={onSaveSortedOrder}>
                <Save /> {loc.playlists.saveOrder}
              </Button>
              <Button size="sm" onClick={onResetSort}>
                <RotateCcw /> {loc.playlists.resetOrder}
              </Button>
            </>
          )}
        </div>
      </div>

      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent-purple/35 bg-accent-purple/10 px-3 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="purple">{fmt(loc.playlists.selectedCount, String(selectedCount))}</Badge>
            <Button size="sm" onClick={onToggleSelectAll}>
              <Check /> {allVisibleSelected ? loc.queue.clearSelection : loc.queue.selectAll}
            </Button>
            <Button size="sm" onClick={onClearSelection}>
              <X /> {loc.common.clear}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="tinted" tone="pink" size="sm" onClick={onPlaySelected}>
              <Play fill="currentColor" /> {loc.playlists.playSelected}
            </Button>
            <Button variant="tinted" tone="cyan" size="sm" onClick={onQueueSelected}>
              <Plus /> {loc.playlists.addToQueue}
            </Button>
            {canMoveToTop && (
              <Button size="sm" onClick={onMoveSelectedToTop}>
                <ArrowUp /> {loc.playlists.moveToTop}
              </Button>
            )}
            <Button variant="danger" size="sm" onClick={onRemoveSelected}>
              <Trash2 /> {loc.playlists.removeSelected}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
};
