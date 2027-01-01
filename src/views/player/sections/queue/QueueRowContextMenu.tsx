import { useCallback } from 'react';
import { downloadYouTubeTrack } from '../../../../api/downloads';
import { MenuDivider, MenuItem, Popover } from '../../../../components/ui';
import type { PopoverAnchor } from '../../../../components/ui/Popover';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Disc,
  Download,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  ListPlus,
  Play,
  Radio,
  Trash2,
  Users,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import { requestSongCredits, requestSongRadio } from '../../../../state/songActions';
import type { AlbumRecord, TrackRecord } from '../../../../types/library';
import type { QueueItem } from '../../../../types/queue';
import { isRemoteUri, parseProviderUri } from '../../../../utils/providerUri';
import type { QueueTrackMeta } from '../../queueTrackMeta';

/** Width of the menu (`w-56`) plus a margin. */
const MENU_WIDTH_PX = 240;

export interface QueueRowMenuTarget {
  item: QueueItem;
  originalIdx: number;
  meta: QueueTrackMeta;
  anchorRect: PopoverAnchor;
}

interface QueueRowContextMenuProps {
  loc: Translations;
  target: QueueRowMenuTarget;
  totalCount: number;
  /** Place of the row in the play order: the shuffled one while shuffle is on. */
  position: number;
  /** The row plays now or comes next already. */
  isNextOrCurrent: boolean;
  onClose: () => void;
  onPlay: () => void;
  onPlayNext: () => void;
  /** Moves the row to this place of the play order. */
  onMoveTo: (position: number) => void;
  onOpenAlbum: (album: AlbumRecord) => void;
  onOpenStats: (track: TrackRecord) => void;
  onAddToPlaylist: (track: TrackRecord) => void;
  onMatchCover: (album: AlbumRecord | null | undefined) => void;
  onOpenFolder: () => void;
  onRemove: () => void;
}

export function QueueRowContextMenu({ loc, target, totalCount, position, isNextOrCurrent, onClose, ...on }: QueueRowContextMenuProps) {
  const { item, anchorRect } = target;
  const { track, album } = target.meta;
  // The open row's own ⋮ button toggles on click; closing on its press would let that click reopen it.
  const isRowTrigger = useCallback(
    (el: Element) => el.closest('[data-queue-menu-trigger]')?.getAttribute('data-queue-menu-trigger') === item.id,
    [item.id],
  );
  const provider = parseProviderUri(item.uri);
  const isLocalFile = !isRemoteUri(item.uri);
  const youTubeId = provider?.providerId === 'youtube' ? provider.externalId : null;
  const isFirst = position <= 0;
  const isLast = position >= totalCount - 1;

  return (
    <Popover
      key={item.id}
      open
      onClose={onClose}
      closeOnSelect
      trigger={null}
      fixed
      anchor={anchorRect}
      // Opens leftwards from the pointer, except near the left edge of the window.
      align={anchorRect.right < MENU_WIDTH_PX ? 'start' : 'end'}
      isOwnTrigger={isRowTrigger}
      label={item.title}
      rootClassName="absolute"
      className="w-56"
    >
      <MenuItem icon={<Play />} onClick={on.onPlay}>
        {loc.queue.playThis}
      </MenuItem>
      <MenuItem icon={<ListPlus />} disabled={isNextOrCurrent} onClick={on.onPlayNext}>
        {loc.queue.playNext}
      </MenuItem>
      <MenuDivider />
      <MenuItem icon={<ChevronUp />} disabled={isFirst} onClick={() => on.onMoveTo(position - 1)}>
        {loc.queue.moveUp}
      </MenuItem>
      <MenuItem icon={<ChevronDown />} disabled={isLast} onClick={() => on.onMoveTo(position + 1)}>
        {loc.queue.moveDown}
      </MenuItem>
      <MenuItem icon={<ArrowUp />} disabled={isFirst} onClick={() => on.onMoveTo(0)}>
        {loc.queue.moveToTop}
      </MenuItem>
      <MenuItem icon={<ArrowDown />} disabled={isLast} onClick={() => on.onMoveTo(totalCount - 1)}>
        {loc.queue.moveToBottom}
      </MenuItem>

      {(album || track || isLocalFile || youTubeId !== null) && <MenuDivider />}
      {album && (
        <MenuItem icon={<Disc />} onClick={() => on.onOpenAlbum(album)}>
          {loc.queue.goToAlbum}
        </MenuItem>
      )}
      {track && (
        <>
          <MenuItem icon={<FolderPlus />} onClick={() => on.onAddToPlaylist(track)}>
            {loc.library.addToPlaylist}
          </MenuItem>
          <MenuItem icon={<BarChart3 />} onClick={() => on.onOpenStats(track)}>
            {loc.player.trackStats}
          </MenuItem>
          <MenuItem icon={<Radio />} onClick={() => requestSongRadio(track.id)}>
            {loc.discovery.startRadio}
          </MenuItem>
          <MenuItem icon={<Users />} onClick={() => requestSongCredits(track.id)}>
            {loc.credits.menuItem}
          </MenuItem>
        </>
      )}
      {youTubeId !== null && (
        <MenuItem icon={<Download />} onClick={() => downloadYouTubeTrack(youTubeId, item.title)}>
          {loc.downloads.downloadCurrentTrack}
        </MenuItem>
      )}
      {isLocalFile && !album?.is_placeholder && (
        <MenuItem icon={<ImageIcon />} onClick={() => on.onMatchCover(album)}>
          {loc.covers.matchCoverTitle}
        </MenuItem>
      )}
      {isLocalFile && (
        <MenuItem icon={<FolderOpen />} onClick={on.onOpenFolder}>
          {loc.queue.openContainingFolder}
        </MenuItem>
      )}

      <MenuDivider />
      <MenuItem danger icon={<Trash2 />} onClick={on.onRemove}>
        {loc.queue.remove}
      </MenuItem>
    </Popover>
  );
}
