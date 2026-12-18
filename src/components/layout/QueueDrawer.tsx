import React, { useEffect, useMemo, useRef, useId } from 'react';
import {
  ListMusic,
  Infinity as InfinityIcon,
  Trash2,
  Music,
  Disc,
  ChevronUp,
  ChevronDown,
  Crosshair,
  Save,
} from '../ui/icons';
import { type Translations } from '../../i18n';
import { type PlaybackQueue, type QueueItem } from '../../types/queue';
import { type AlbumRecord, type PlaybackStatus, type TrackRecord } from '../../types/player';
import {
  buildQueueTrackLookup,
  resolveQueueTrackMetaFromLookup,
} from '../../views/player/queueTrackMeta';
import type { ProviderTrackMeta } from '../../types/integrations';
import { useQueueProviderMeta } from '../../hooks/useQueueProviderMeta';
import { cn } from '../../utils/cn';
import { useVirtualScroll } from '../../hooks/useVirtualScroll';
import { Badge, Button, CardOpenButton, Chip, EmptyState, IconButton, ToolGroup, Drawer, ModalHeader } from '../ui';
import { fmt } from '../../utils/fmt';
import { useFontDelta } from '../../hooks/useTypography';
import { growRowHeight } from '../../utils/typography';

export interface QueueDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  queue: PlaybackQueue;
  status: PlaybackStatus;
  tracks: TrackRecord[];
  albums: AlbumRecord[];
  infinityQueue: boolean;
  onToggleInfinityQueue: () => void;
  onClearQueue: () => void;
  onPlayQueueIndex: (index: number, item: QueueItem) => void;
  onMoveQueueItem: (fromIndex: number, toIndex: number, e: React.MouseEvent) => void;
  onRemoveFromQueue: (itemId: string, e: React.MouseEvent) => void;
  onSaveQueue?: () => void;
  formatTime: (ms: number) => string;
  loc: Translations;
}

/** Library lookup maps built once per tracks/albums change while the drawer is open. */
function useQueueLookup(tracks: TrackRecord[], albums: AlbumRecord[], enabled: boolean) {
  return useMemo(() => {
    if (!enabled) return null;
    return buildQueueTrackLookup(tracks, albums);
  }, [enabled, tracks, albums]);
}

/** Marks the control that toggles the drawer: pressing it must not count as an outside click, or its own click would reopen the drawer. */
export const QUEUE_TOGGLE_ATTR = 'data-queue-toggle';

/**
 * Closes the drawer when a press AND its release both land outside `panelRef`. Tracking the
 * pointerdown target means dragging a row inside the drawer and releasing outside does not close it.
 */
function useOutsideClose(panelRef: React.RefObject<HTMLElement | null>, enabled: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!enabled) return;
    let pressedOutside = false;
    const isOutside = (target: EventTarget | null) => {
      if (!(target instanceof Element)) return false;
      if (panelRef.current?.contains(target)) return false;
      return !target.closest(`[${QUEUE_TOGGLE_ATTR}]`);
    };
    const onDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e.target);
    };
    const onUp = (e: PointerEvent) => {
      const closes = pressedOutside && isOutside(e.target);
      pressedOutside = false;
      if (closes) onCloseRef.current();
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('pointerup', onUp, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('pointerup', onUp, true);
    };
  }, [enabled, panelRef]);
}

export const QueueDrawer: React.FC<QueueDrawerProps> = React.memo(({
  isOpen,
  onClose,
  queue,
  tracks,
  albums,
  infinityQueue,
  onToggleInfinityQueue,
  onClearQueue,
  onPlayQueueIndex,
  onMoveQueueItem,
  onRemoveFromQueue,
  onSaveQueue,
  formatTime,
  loc,
}) => {
  const queueLookup = useQueueLookup(tracks, albums, isOpen);
  const providerMetaByUri = useQueueProviderMeta(queue.items, isOpen);
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const titleId = useId();
  const rowHeight = growRowHeight(QUEUE_ROW_HEIGHT_PX, useFontDelta(), 2);
  useOutsideClose(panelRef, isOpen, onClose);
  if (!isOpen) return null;

  const totalMs = queue.items.reduce((sum, item) => sum + (item.duration_ms || 0), 0);
  const hasCurrentIndex =
    queue.current_index !== null && queue.current_index >= 0 && queue.current_index < queue.items.length;
  const handleJumpToPlaying = () => {
    if (!hasCurrentIndex || queue.current_index === null) return;
    const top = queue.current_index * (rowHeight + QUEUE_ROW_GAP_PX);
    scrollRef.current?.scrollTo?.({ top, behavior: 'smooth' });
  };

  return (
    <Drawer ref={panelRef} onClose={onClose} labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.queue.title}
        icon={<ListMusic size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        subtitle={
          <span className="flex flex-wrap items-center gap-1.5">
            <Badge tone="pink">
              {queue.items.length} {loc.library.tracks}
            </Badge>
            {queue.items.length > 0 && <span className="font-mono">{formatTime(totalMs)}</span>}
            <span>• {queue.loop_mode !== 'None' ? `${loc.shortcuts.loop}: ${queue.loop_mode}` : loc.player.loopOff}</span>
          </span>
        }
      />
      <div className="border-b border-line px-4 py-3">
        <ToolGroup className="flex items-center gap-1.5 p-1.5">
          <Chip pressed={infinityQueue} onClick={onToggleInfinityQueue} title={loc.queue.autoDjHint}>
            <InfinityIcon />
            {loc.queue.autoDj}
          </Chip>
          {hasCurrentIndex && queue.current_index !== null && (
            <IconButton
              size="sm"
              label={fmt(loc.queue.jumpToPlaying, String(queue.current_index + 1))}
              onClick={handleJumpToPlaying}
              className="text-accent-cyan"
            >
              <Crosshair />
            </IconButton>
          )}
          {onSaveQueue && queue.items.length > 0 && (
            <IconButton
              size="sm"
              label={loc.queue.saveAsPlaylist}
              onClick={onSaveQueue}
              className="text-accent-purple"
            >
              <Save />
            </IconButton>
          )}
          {queue.items.length > 0 && (
            <Button variant="danger" size="sm" onClick={onClearQueue} className="ml-auto">
              <Trash2 /> {loc.queue.clear}
            </Button>
          )}
        </ToolGroup>
      </div>

      {/* Queue item list (virtualised on its own scroller) */}
      {queue.items.length === 0 ? (
        <div className="flex flex-1 flex-col overflow-y-auto p-3">
          <EmptyState icon={<Music size={24} />} title={loc.queue.empty} description={loc.queue.emptyHint} className="py-15" />
        </div>
      ) : (
        <QueueDrawerList
          scrollRef={scrollRef}
          rowHeight={rowHeight}
          queue={queue}
          queueLookup={queueLookup}
          providerMetaByUri={providerMetaByUri}
          onPlayQueueIndex={onPlayQueueIndex}
          onMoveQueueItem={onMoveQueueItem}
          onRemoveFromQueue={onRemoveFromQueue}
          formatTime={formatTime}
          loc={loc}
        />
      )}
    </Drawer>
  );
});

/**
 * Row box height (px, at the default font size) and the gap below it: a fixed stride keeps the
 * virtual spacers exact.
 */
const QUEUE_ROW_HEIGHT_PX = 62;
const QUEUE_ROW_GAP_PX = 6;

interface QueueDrawerListProps
  extends Pick<QueueDrawerProps, 'queue' | 'onPlayQueueIndex' | 'onMoveQueueItem' | 'onRemoveFromQueue' | 'formatTime' | 'loc'> {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  rowHeight: number;
  queueLookup: ReturnType<typeof useQueueLookup>;
  providerMetaByUri: Record<string, ProviderTrackMeta>;
}

/** The scrolling item list: renders only the visible rows (plus overscan) of a long queue. */
function QueueDrawerList({
  scrollRef,
  rowHeight,
  queue,
  queueLookup,
  providerMetaByUri,
  onPlayQueueIndex,
  onMoveQueueItem,
  onRemoveFromQueue,
  formatTime,
  loc,
}: QueueDrawerListProps) {
  const { startIndex, endIndex, topSpacerHeight, bottomSpacerHeight } = useVirtualScroll({
    itemCount: queue.items.length,
    itemHeight: rowHeight + QUEUE_ROW_GAP_PX,
    containerRef: scrollRef,
    overscan: 8,
  });

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto p-3 will-change-scroll">
      {topSpacerHeight > 0 && <div aria-hidden="true" style={{ height: topSpacerHeight }} />}
      {queue.items.slice(startIndex, endIndex).map((item, offset) => {
        const idx = startIndex + offset;
        const isCurrent = idx === queue.current_index;
        const meta = queueLookup ? resolveQueueTrackMetaFromLookup(item, queueLookup, providerMetaByUri) : undefined;
        return (
          <div
            key={item.id}
            aria-current={isCurrent ? 'true' : undefined}
            style={{ height: rowHeight, marginBottom: QUEUE_ROW_GAP_PX }}
            className="group relative flex items-center gap-2.5 overflow-hidden rounded-xl border border-line bg-white/5 px-2.5 py-1.5 not-aria-[current=true]:hover:border-line-accent aria-[current=true]:border-accent-pink aria-[current=true]:bg-linear-to-r aria-[current=true]:from-accent-pink/25 aria-[current=true]:via-accent-purple/10 aria-[current=true]:to-transparent aria-[current=true]:shadow-halo-lg aria-[current=true]:shadow-accent-pink/25"
          >
            <CardOpenButton
              label={`${loc.queue.playThis}: ${item.title}`}
              onClick={() => onPlayQueueIndex(idx, item)}
            />
            {/* Cover with position; keep the artwork unobstructed */}
            <div
              className={cn(
                'relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border bg-linear-135 from-accent-pink/30 to-accent-purple/30',
                isCurrent ? 'border-accent-pink/60' : 'border-line',
              )}
              style={meta?.cover ? { background: `url("${meta.cover}") center/cover no-repeat` } : undefined}
            >
              {!meta?.cover && <Disc size={18} className="text-fg-muted" />}
              <span
                className={cn(
                  'absolute top-0.5 left-0.5 rounded-sm px-1 py-px font-mono text-2xs leading-none font-bold shadow-lift ring-1 ring-white/15',
                  isCurrent ? 'bg-accent-pink text-on-accent' : 'bg-black/85 text-fg',
                )}
              >
                {idx + 1}
              </span>
            </div>

            <div className="min-w-0 flex-1">
              <p className={cn('truncate text-ui text-fg', isCurrent ? 'font-bold' : 'font-semibold')}>{item.title}</p>
              <div className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs">
                <span className="min-w-0 truncate text-fg-muted group-aria-[current=true]:text-accent-cyan">
                  {item.artist || loc.player.unknownArtist}
                </span>
                {meta && (
                  <Badge
                    mono
                    size="xs"
                    tone={/FLAC|WAV|ALAC|96kHz|192kHz|88\.2kHz/i.test(meta.format) ? 'cyan' : 'purple'}
                    className="shrink-0"
                  >
                    {meta.format}
                    {meta.bitDepth ? ` ${meta.bitDepth}b` : ''}
                  </Badge>
                )}
                <span className="shrink-0 font-mono text-fg-muted group-aria-[current=true]:text-accent-pink">{formatTime(item.duration_ms || 0)}</span>
              </div>
            </div>

            {/* Actions: stacked reorder arrows and remove; dimmed until hover or focus */}
            <div className="relative z-2 flex shrink-0 items-center gap-0.5 opacity-55 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              <div className="flex flex-col">
                <IconButton
                  size="sm"
                  label={loc.queue.moveUp}
                  disabled={idx === 0}
                  onClick={(e) => onMoveQueueItem(idx, idx - 1, e)}
                  className="hover:translate-none hover:shadow-none"
                >
                  <ChevronUp />
                </IconButton>
                <IconButton
                  size="sm"
                  label={loc.queue.moveDown}
                  disabled={idx === queue.items.length - 1}
                  onClick={(e) => onMoveQueueItem(idx, idx + 1, e)}
                  className="hover:translate-none hover:shadow-none"
                >
                  <ChevronDown />
                </IconButton>
              </div>
              <IconButton
                size="sm"
                label={loc.queue.remove}
                onClick={(e) => onRemoveFromQueue(item.id, e)}
                className="hover:translate-none hover:shadow-none hover:text-accent-red"
              >
                <Trash2 />
              </IconButton>
            </div>
          </div>
        );
      })}
      {bottomSpacerHeight > 0 && <div aria-hidden="true" style={{ height: bottomSpacerHeight }} />}
    </div>
  );
}
