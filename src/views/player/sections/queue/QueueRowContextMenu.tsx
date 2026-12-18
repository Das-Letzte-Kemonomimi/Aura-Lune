import React, { useCallback } from 'react';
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
  Trash2,
  Users, Radio,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import type { QueueItem } from '../../../../types/queue';
import type { QueueTrackMeta } from '../../queueTrackMeta';
import { isProviderUri, parseProviderUri } from '../../../../utils/providerUri';
import { invoke } from '../../../../api/ipc';
import { isStreamUri } from '../../../../utils/radioStation';
import { MenuDivider, MenuItem, Popover } from '../../../../components/ui';
import { requestSongCredits, requestSongRadio } from '../../../../state/songActions';

/** Width of the menu (`w-56`) plus a margin. */
const MENU_WIDTH_PX = 240;

export interface QueueRowMenuTarget {
  item: QueueItem;
  originalIdx: number;
  meta: QueueTrackMeta;
  anchorRect: { top: number; bottom: number; left: number; right: number };
}

export interface QueueRowContextMenuProps {
  loc: Translations;
  target: QueueRowMenuTarget | null;
  totalCount: number;
  currentIndex: number | null;
  onClose: () => void;
  onPlayIndex: (idx: number, item: QueueItem) => void;
  onPlayNext: (idx: number) => void;
  onMoveItem: (fromIdx: number, toIdx: number) => void;
  onOpenAlbum: (meta: QueueTrackMeta) => void;
  onOpenStats: (meta: QueueTrackMeta) => void;
  onAddToPlaylist: (meta: QueueTrackMeta) => void;
  onMatchCover: (meta: QueueTrackMeta) => void;
  onOpenFolder: (uri: string) => void;
  onRemove: (id: string) => void;
}

export const QueueRowContextMenu: React.FC<QueueRowContextMenuProps> = ({
  loc,
  target,
  totalCount,
  currentIndex,
  onClose,
  onPlayIndex,
  onPlayNext,
  onMoveItem,
  onOpenAlbum,
  onOpenStats,
  onAddToPlaylist,
  onMatchCover,
  onOpenFolder,
  onRemove,
}) => {
  const targetId = target?.item.id;
  // The open row's own ⋮ button toggles on click; closing on its press would let that click reopen it.
  const isRowTrigger = useCallback(
    (el: Element) => el.closest('[data-queue-menu-trigger]')?.getAttribute('data-queue-menu-trigger') === targetId,
    [targetId],
  );

  if (!target) return null;

  const { item, originalIdx, meta, anchorRect } = target;
  const isCurrent = originalIdx === currentIndex;
  const isAlreadyNext = currentIndex !== null && originalIdx === currentIndex + 1;
  const isRemoteItem = isProviderUri(item.uri) || isStreamUri(item.uri);
  const parsedProvider = parseProviderUri(item.uri);
  const isYouTubeTrack = parsedProvider?.providerId === 'youtube';
  const hasDetailActions = Boolean(meta.album || meta.track || !isRemoteItem || isYouTubeTrack);

  return (
    <Popover
      key={item.id}
      open
      onClose={onClose}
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
      <MenuItem
        icon={<Play size={14} className="text-accent-pink" />}
        onClick={() => {
          onClose();
          onPlayIndex(originalIdx, item);
        }}
      >
        {loc.queue.playThis}
      </MenuItem>
      <MenuItem
        icon={<ListPlus size={14} className="text-accent-cyan" />}
        disabled={isCurrent || isAlreadyNext}
        onClick={() => {
          onClose();
          onPlayNext(originalIdx);
        }}
      >
        {loc.queue.playNext}
      </MenuItem>

      <MenuDivider />

      <MenuItem
        icon={<ChevronUp size={14} />}
        disabled={originalIdx <= 0}
        onClick={() => {
          onClose();
          onMoveItem(originalIdx, originalIdx - 1);
        }}
      >
        {loc.queue.moveUp}
      </MenuItem>
      <MenuItem
        icon={<ChevronDown size={14} />}
        disabled={originalIdx >= totalCount - 1}
        onClick={() => {
          onClose();
          onMoveItem(originalIdx, originalIdx + 1);
        }}
      >
        {loc.queue.moveDown}
      </MenuItem>
      <MenuItem
        icon={<ArrowUp size={14} />}
        disabled={originalIdx <= 0}
        onClick={() => {
          onClose();
          onMoveItem(originalIdx, 0);
        }}
      >
        {loc.queue.moveToTop}
      </MenuItem>
      <MenuItem
        icon={<ArrowDown size={14} />}
        disabled={originalIdx >= totalCount - 1}
        onClick={() => {
          onClose();
          onMoveItem(originalIdx, totalCount - 1);
        }}
      >
        {loc.queue.moveToBottom}
      </MenuItem>

      {hasDetailActions && <MenuDivider />}

      {meta.album && (
        <MenuItem
          icon={<Disc size={14} className="text-accent-purple" />}
          onClick={() => {
            onClose();
            onOpenAlbum(meta);
          }}
        >
          {loc.queue.goToAlbum}
        </MenuItem>
      )}
      {meta.track && (
        <>
          <MenuItem
            icon={<FolderPlus size={14} className="text-accent-amber" />}
            onClick={() => {
              onClose();
              onAddToPlaylist(meta);
            }}
          >
            {loc.library.addToPlaylist}
          </MenuItem>
          <MenuItem
            icon={<BarChart3 size={14} className="text-accent-amber" />}
            onClick={() => {
              onClose();
              onOpenStats(meta);
            }}
          >
            {loc.player.trackStats}
          </MenuItem>
          <MenuItem
            icon={<Radio size={14} className="text-accent-cyan" />}
            onClick={() => {
              onClose();
              if (meta.track) requestSongRadio(meta.track.id);
            }}
          >
            {loc.discovery.startRadio}
          </MenuItem>
          <MenuItem
            icon={<Users size={14} className="text-accent-purple" />}
            onClick={() => {
              onClose();
              if (meta.track) requestSongCredits(meta.track.id);
            }}
          >
            {loc.credits.menuItem}
          </MenuItem>
        </>
      )}
      {isYouTubeTrack && parsedProvider && (
        <MenuItem
          icon={<Download size={14} className="text-accent-purple" />}
          onClick={() => {
            onClose();
            void invoke('ytdlp_enqueue_provider_items', {
              request: {
                provider_id: 'youtube',
                kind: 'track',
                external_id: parsedProvider.externalId,
                title: item.title,
              },
            }).catch(() => undefined);
          }}
        >
          {loc.downloads.downloadCurrentTrack}
        </MenuItem>
      )}
      {!isRemoteItem && (
        <>
          <MenuItem
            icon={<ImageIcon size={14} className="text-accent-pink" />}
            onClick={() => {
              onClose();
              onMatchCover(meta);
            }}
          >
            {loc.covers.matchCoverTitle}
          </MenuItem>
          <MenuItem
            icon={<FolderOpen size={14} className="text-accent-cyan" />}
            onClick={() => {
              onClose();
              onOpenFolder(item.uri);
            }}
          >
            {loc.queue.openContainingFolder}
          </MenuItem>
        </>
      )}

      <MenuDivider />

      <MenuItem
        icon={<Trash2 size={14} className="text-accent-red" />}
        onClick={() => {
          onClose();
          onRemove(item.id);
        }}
        danger
      >
        {loc.queue.remove}
      </MenuItem>
    </Popover>
  );
};
