import { useState } from 'react';
import { PlaylistMosaicCover } from '../../../components/playlists/PlaylistMosaicCover';
import { Badge, Button, DetailHero, EqBars, IconButton, MenuDivider, MenuItem, Popover } from '../../../components/ui';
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

interface PlaylistDetailHeroProps {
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

/** Header of the open playlist: cover, name, notes, what is in it, and its actions. */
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
  const empty = stats.trackCount === 0;
  const created = shortDate(playlist.created_at);
  const updated = shortDate(playlist.updated_at || playlist.created_at);
  const dates = [fmt(loc.playlists.updatedLabel, updated), fmt(loc.playlists.createdLabel, created)].join('\n');

  return (
    <DetailHero
      size="sm"
      artwork={
        <PlaylistMosaicCover
          size="fill"
          highRes
          coverUrls={coverUrls}
          coverAlbumIds={coverAlbumIds}
          customCoverUrl={playlist.custom_cover_url}
          albumsById={albumsById}
        />
      }
      title={
        <>
          <span title={playlist.name}>{playlist.name}</span>
          {playlist.pinned && (
            <Pin role="img" aria-label={loc.playlists.pinnedBadge} className="ml-2 inline-block size-4 text-accent-amber" />
          )}
          {isPlaying && <span className="ml-2"><EqBars /></span>}
        </>
      }
      subtitle={playlist.description.trim()}
      meta={[
        <span key="tracks" title={dates}>{fmt(loc.library.artistTracksCount, String(stats.trackCount))}</span>,
        formatAlbumDuration(stats.totalDurationMs),
        stats.uniqueArtistCount > 0 && fmt(loc.playlists.artistsCount, String(stats.uniqueArtistCount)),
        stats.uniqueAlbumCount > 0 && fmt(loc.playlists.albumsCount, String(stats.uniqueAlbumCount)),
        stats.bpmRange && fmt(loc.playlists.bpmRange, String(stats.bpmRange[0]), String(stats.bpmRange[1])),
        stats.uniqueFormats.slice(0, 4).join(' / '),
        stats.hasHiRes && <Badge>{loc.library.hiResAudioBadge}</Badge>,
      ]}
      actions={
        <>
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
            closeOnSelect
            align="end"
            fixed
            maxHeightPx={440}
            label={loc.library.moreActions}
            trigger={
              <IconButton
                variant="secondary"
                label={loc.library.moreActions}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((prev) => !prev)}
              >
                <MoreHorizontal />
              </IconButton>
            }
          >
            <MenuItem icon={<Plus />} disabled={empty} onClick={on.onAddToQueue}>
              {loc.playlists.addToQueue}
            </MenuItem>
            <MenuDivider />
            <MenuItem icon={<Edit2 />} onClick={on.onOpenEdit}>{loc.playlists.editDetails}</MenuItem>
            <MenuItem icon={<Image />} onClick={on.onPickCover}>{loc.playlists.changeCover}</MenuItem>
            {playlist.custom_cover_url && (
              <MenuItem icon={<RotateCcw />} onClick={on.onClearCover}>
                {loc.playlists.resetMosaic}
              </MenuItem>
            )}
            <MenuItem icon={playlist.pinned ? <PinOff /> : <Pin />} onClick={on.onTogglePin}>
              {playlist.pinned ? loc.playlists.unpin : loc.playlists.pin}
            </MenuItem>
            <MenuItem icon={<Copy />} onClick={on.onOpenDuplicate}>{loc.playlists.duplicate}</MenuItem>
            <MenuItem icon={<Download />} onClick={on.onExportM3u8}>{loc.playlists.exportM3u8}</MenuItem>
            {stats.duplicateCount > 0 && (
              <MenuItem icon={<ListX />} onClick={on.onRemoveDuplicates}>
                {fmt(loc.playlists.removeDuplicates, String(stats.duplicateCount))}
              </MenuItem>
            )}
            <MenuDivider />
            <MenuItem danger icon={<Trash2 />} onClick={on.onRequestDelete}>
              {loc.playlists.delete}
            </MenuItem>
          </Popover>
        </>
      }
    />
  );
}
