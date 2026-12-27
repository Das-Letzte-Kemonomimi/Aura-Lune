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
import { downloadYouTubeTrack } from '../../../../api/downloads';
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
  /** Place of the row in the play order: the shuffled one while shuffle is on. */
  position: number;
  isCurrent: boolean;
  isAlreadyNext: boolean;
  onClose: () => void;
  onPlayIndex: (idx: number, item: QueueItem) => void;
  onPlayNext: (idx: number) => void;
  /** Moves the row between two places of the play order. */
  onMoveItem: (fromPos: number, toPos: number) => void;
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
  position,
  isCurrent,
  isAlreadyNext,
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
        icon={<Play size={14} />}
        onClick={() => {
          onClose();
          onPlayIndex(originalIdx, item);
        }}
      >
        {loc.queue.playThis}
      </MenuItem>
      <MenuItem
        icon={<ListPlus size={14} />}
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
        disabled={position <= 0}
        onClick={() => {
          onClose();
          onMoveItem(position, position - 1);
        }}
      >
        {loc.queue.moveUp}
      </MenuItem>
      <MenuItem
        icon={<ChevronDown size={14} />}
        disabled={position >= totalCount - 1}
        onClick={() => {
          onClose();
          onMoveItem(position, position + 1);
        }}
      >
        {loc.queue.moveDown}
      </MenuItem>
      <MenuItem
        icon={<ArrowUp size={14} />}
        disabled={position <= 0}
        onClick={() => {
          onClose();
          onMoveItem(position, 0);
        }}
      >
        {loc.queue.moveToTop}
      </MenuItem>
      <MenuItem
        icon={<ArrowDown size={14} />}
        disabled={position >= totalCount - 1}
        onClick={() => {
          onClose();
          onMoveItem(position, totalCount - 1);
        }}
      >
        {loc.queue.moveToBottom}
      </MenuItem>

      {hasDetailActions && <MenuDivider />}

      {meta.album && (
        <MenuItem
          icon={<Disc size={14} />}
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
            icon={<FolderPlus size={14} />}
            onClick={() => {
              onClose();
              onAddToPlaylist(meta);
            }}
          >
            {loc.library.addToPlaylist}
          </MenuItem>
          <MenuItem
            icon={<BarChart3 size={14} />}
            onClick={() => {
              onClose();
              onOpenStats(meta);
            }}
          >
            {loc.player.trackStats}
          </MenuItem>
          <MenuItem
            icon={<Radio size={14} />}
            onClick={() => {
              onClose();
              if (meta.track) requestSongRadio(meta.track.id);
            }}
          >
            {loc.discovery.startRadio}
          </MenuItem>
          <MenuItem
            icon={<Users size={14} />}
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
          icon={<Download size={14} />}
          onClick={() => {
            onClose();
            downloadYouTubeTrack(parsedProvider.externalId, item.title);
          }}
        >
          {loc.downloads.downloadCurrentTrack}
        </MenuItem>
      )}
      {!isRemoteItem && (
        <>
          {!meta.album?.is_placeholder && (
            <MenuItem
              icon={<ImageIcon size={14} />}
              onClick={() => {
                onClose();
                onMatchCover(meta);
              }}
            >
              {loc.covers.matchCoverTitle}
            </MenuItem>
          )}
          <MenuItem
            icon={<FolderOpen size={14} />}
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
