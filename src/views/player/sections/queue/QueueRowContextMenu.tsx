import React, { useEffect, useRef } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Disc,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  ListPlus,
  Play,
  Trash2,
} from '../../../../components/ui/icons';
import type { Translations } from '../../../../i18n';
import type { QueueItem } from '../../../../types/queue';
import type { QueueTrackMeta } from '../../queueTrackMeta';
import { isProviderUri } from '../../../../utils/providerUri';
import { isStreamUri } from '../../../../utils/radioStation';
import { MenuDivider, MenuItem } from '../../../../components/ui';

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
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!target) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current?.contains(e.target as Node)) return;
      // The open row's own ⋮ button toggles on click; closing here would let that click reopen it.
      const trigger = e.target instanceof Element ? e.target.closest('[data-queue-menu-trigger]') : null;
      if (trigger?.getAttribute('data-queue-menu-trigger') === target.item.id) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [target, onClose]);

  if (!target) return null;

  const { item, originalIdx, meta, anchorRect } = target;
  const menuWidth = 224;
  const menuHeightEst = 360;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;

  const left = Math.max(8, Math.min(vw - menuWidth - 8, anchorRect.right - menuWidth));
  const openUpward = anchorRect.bottom + menuHeightEst > vh && anchorRect.top > menuHeightEst * 0.6;
  const top = openUpward
    ? Math.max(8, anchorRect.top - menuHeightEst)
    : Math.min(vh - 80, anchorRect.bottom + 4);

  const isCurrent = originalIdx === currentIndex;
  const isAlreadyNext = currentIndex !== null && originalIdx === currentIndex + 1;
  const isRemoteItem = isProviderUri(item.uri) || isStreamUri(item.uri);
  const hasDetailActions = Boolean(meta.album || meta.track || !isRemoteItem);

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={item.title}
      style={{ top, left, width: menuWidth }}
      className="fixed z-50 flex flex-col gap-0.5 rounded-xl border border-line-accent bg-modal p-1.5 shadow-modal motion-safe:animate-fade-in-scale"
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
        </>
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
    </div>
  );
};
