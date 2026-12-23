import { useState } from 'react';
import { PlaylistMosaicCover } from '../../../components/playlists/PlaylistMosaicCover';
import { Badge, Button, EqBars, MenuDivider, MenuItem, Popover } from '../../../components/ui';
import {
  Copy,
  Download,
  Edit2,
  Image,
  ListPlus,
  ListX,
  MoreHorizontal,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Shuffle,
  Trash2,
} from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { AlbumRecord } from '../../../types/library';
import type { Playlist } from '../../../types/playlist';
import { fmt } from '../../../utils/fmt';
import { formatAlbumDuration } from '../../../utils/timeFormat';
import type { PlaylistDetailStats } from '../playlistModel';

export interface PlaylistDetailHeroProps {
  playlist: Playlist;
  stats: PlaylistDetailStats;
  coverUrls: readonly string[];
  coverAlbumIds: readonly number[];
  albumsById: ReadonlyMap<number, AlbumRecord>;
  isPlaying: boolean;
  loc: Translations;
  onPlay: () => void;
  onShuffle: () => void;
  onAddToQueue: () => void;
  onOpenAddTracks: () => void;
  onTogglePin: () => void;
  onOpenEdit: () => void;
  onOpenDuplicate: () => void;
  onPickCover: () => void;
  onClearCover: () => void;
  onExportM3u8: () => void;
  onRemoveDuplicates: () => void;
  onRequestDelete: () => void;
}

const shortDate = (unixSeconds: number) => (unixSeconds > 0 ? new Date(unixSeconds * 1000).toLocaleDateString() : '');

/** Header of the open playlist: cover, name, notes, what is in it, and its actions. One line in a low window. */
export function PlaylistDetailHero({
  playlist,
  stats,
  coverUrls,
  coverAlbumIds,
  albumsById,
  isPlaying,
  loc,
  ...on
}: PlaylistDetailHeroProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const choose = (action: () => void) => () => {
    setMenuOpen(false);
    action();
  };
  const empty = stats.trackCount === 0;
  const note = playlist.description?.trim();
  const created = shortDate(playlist.created_at);
  const updated = shortDate(playlist.updated_at || playlist.created_at);
  const meta = [
    fmt(loc.library.artistTracksCount, String(stats.trackCount)),
    formatAlbumDuration(stats.totalDurationMs),
    stats.uniqueArtistCount > 0 && fmt(loc.playlists.artistsCount, String(stats.uniqueArtistCount)),
    stats.uniqueAlbumCount > 0 && fmt(loc.playlists.albumsCount, String(stats.uniqueAlbumCount)),
    stats.bpmRange && fmt(loc.playlists.bpmRange, String(stats.bpmRange[0]), String(stats.bpmRange[1])),
    stats.uniqueFormats.slice(0, 4).join(' / '),
  ].filter(Boolean);

  return (
    <header className="flex items-center gap-4">
      <PlaylistMosaicCover
        size="fill"
        highRes
        coverUrls={coverUrls}
        coverAlbumIds={coverAlbumIds}
        customCoverUrl={playlist.custom_cover_url}
        albumsById={albumsById}
        className="w-28 short:w-14"
      />
      <div className="flex min-w-0 flex-1 flex-col gap-1 short:flex-row short:flex-wrap short:items-center short:gap-x-3">
        <h2 className="flex min-w-0 items-center gap-2 text-2xl font-bold text-fg short:text-lg">
          <span className="truncate" title={playlist.name}>{playlist.name}</span>
          {playlist.pinned && <Pin size={15} role="img" aria-label={loc.playlists.pinnedBadge} className="shrink-0 text-accent-amber" />}
          {isPlaying && <EqBars />}
          {stats.hasHiRes && <Badge tone="cyan">{loc.library.hiResAudioBadge}</Badge>}
        </h2>
        {note && <p className="truncate text-ui text-fg-secondary short:hidden" title={note}>{note}</p>}
        <p
          className="text-xs text-fg-muted short:order-1 short:w-full"
          title={[fmt(loc.playlists.updatedLabel, updated), fmt(loc.playlists.createdLabel, created)].join('\n')}
        >
          {meta.join(', ')}
        </p>
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 short:mt-0 short:ml-auto">
          <Button variant="primary" disabled={empty} onClick={on.onPlay}>
            <Play fill="currentColor" /> {loc.player.play}
          </Button>
          <Button disabled={empty} onClick={on.onShuffle}>
            <Shuffle /> {loc.queue.shuffleOn}
          </Button>
          <Button onClick={on.onOpenAddTracks}>
            <ListPlus /> {loc.playlists.addTracks}
          </Button>
          <Popover
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            align="end"
            label={loc.library.moreActions}
            trigger={
              <Button
                aria-label={loc.library.moreActions}
                title={loc.library.moreActions}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                <MoreHorizontal />
              </Button>
            }
          >
            <MenuItem icon={<Plus size={15} />} disabled={empty} onClick={choose(on.onAddToQueue)}>{loc.playlists.addToQueue}</MenuItem>
            <MenuDivider />
            <MenuItem icon={<Edit2 size={15} />} onClick={choose(on.onOpenEdit)}>{loc.playlists.editDetails}</MenuItem>
            <MenuItem icon={<Image size={15} />} onClick={choose(on.onPickCover)}>{loc.playlists.changeCover}</MenuItem>
            {playlist.custom_cover_url && (
              <MenuItem icon={<RotateCcw size={15} />} onClick={choose(on.onClearCover)}>{loc.playlists.resetMosaic}</MenuItem>
            )}
            <MenuItem icon={playlist.pinned ? <PinOff size={15} /> : <Pin size={15} />} onClick={choose(on.onTogglePin)}>
              {playlist.pinned ? loc.playlists.unpin : loc.playlists.pin}
            </MenuItem>
            <MenuItem icon={<Copy size={15} />} onClick={choose(on.onOpenDuplicate)}>{loc.playlists.duplicate}</MenuItem>
            <MenuItem icon={<Download size={15} />} onClick={choose(on.onExportM3u8)}>{loc.playlists.exportM3u8}</MenuItem>
            {stats.duplicateCount > 0 && (
              <MenuItem icon={<ListX size={15} />} onClick={choose(on.onRemoveDuplicates)}>
                {fmt(loc.playlists.removeDuplicates, String(stats.duplicateCount))}
              </MenuItem>
            )}
            <MenuDivider />
            <MenuItem danger icon={<Trash2 size={15} />} onClick={choose(on.onRequestDelete)}>{loc.playlists.delete}</MenuItem>
          </Popover>
        </div>
      </div>
    </header>
  );
}
