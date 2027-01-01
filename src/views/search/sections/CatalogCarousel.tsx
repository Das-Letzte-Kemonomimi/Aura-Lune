import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc, User } from '../../../components/ui/icons';
import { Card } from '../../../components/ui';
import type { CatalogItem } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { AlbumCard } from '../../../components/library/AlbumCard';
import { resolveSearchCopy } from '../searchCopy';
import { CatalogSectionHeader } from './CatalogSectionHeader';
import { CATALOG_KIND_STYLE } from './catalogKindStyle';

interface CatalogCarouselProps {
  loc: Translations;
  title: string;
  items: CatalogItem[];
  onPlayItem: (item: CatalogItem) => void;
  onOpenCollection: (item: CatalogItem) => void;
  /** Controls at the end of the heading ("Show all"). */
  actions?: React.ReactNode;
  /** `false` inside a panel that already frames the row. */
  framed?: boolean;
}

const DRAG_THRESHOLD_PX = 6;
const SCROLL_EDGE_EPSILON_PX = 2;
const ARROW_BUTTON =
  'absolute top-1/2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line-accent bg-deep/90 text-fg shadow-panel motion-safe:transition-transform motion-safe:hover:scale-105 hover:border-accent-pink hover:bg-accent-pink hover:text-on-accent';

export const CatalogCarousel: React.FC<CatalogCarouselProps> = React.memo(({
  loc,
  title,
  items,
  onPlayItem,
  onOpenCollection,
  actions,
  framed = true,
}) => {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const suppressClickRef = useRef(false);
  const stopDragRef = useRef<(() => void) | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [canScroll, setCanScroll] = useState({ left: false, right: false });
  const copy = resolveSearchCopy(loc);

  const updateCanScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const left = el.scrollLeft > SCROLL_EDGE_EPSILON_PX;
    const right = el.scrollWidth - el.clientWidth - el.scrollLeft > SCROLL_EDGE_EPSILON_PX;
    setCanScroll((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);

  useEffect(() => {
    updateCanScroll();
    window.addEventListener('resize', updateCanScroll);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateCanScroll);
    if (scrollerRef.current) observer?.observe(scrollerRef.current);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateCanScroll);
    };
  }, [items, updateCanScroll]);

  useEffect(() => () => stopDragRef.current?.(), []);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    el?.scrollBy({ left: dir * Math.max(260, el.clientWidth * 0.75), behavior: 'smooth' });
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = e.currentTarget;
    const startX = e.clientX;
    const startScrollLeft = el.scrollLeft;
    let didDrag = false;
    stopDragRef.current?.();
    suppressClickRef.current = false;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!didDrag && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
      didDrag = true;
      setIsDragging(true);
      el.scrollLeft = startScrollLeft - dx;
    };
    const stop = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      stopDragRef.current = null;
    };
    const onEnd = () => {
      stop();
      if (!didDrag) return;
      // The browser sends the click of this release before the timer runs.
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      updateCanScroll();
      setIsDragging(false);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    stopDragRef.current = stop;
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    e.preventDefault();
    e.stopPropagation();
  };

  if (items.length === 0) return null;

  const row = (
    <>
      {/* A row usually holds one kind, so its first item picks the heading's icon. */}
      <CatalogSectionHeader {...CATALOG_KIND_STYLE[items[0].kind]} title={title} actions={actions} />

      <div className="group/slider relative">
        {canScroll.left && (
          <button type="button" aria-label={copy.scrollLeft} onClick={() => scrollByStep(-1)} className={cn(ARROW_BUTTON, 'left-2')}>
            <ChevronLeft size={20} />
          </button>
        )}
        {canScroll.right && (
          <button type="button" aria-label={copy.scrollRight} onClick={() => scrollByStep(1)} className={cn(ARROW_BUTTON, 'right-2')}>
            <ChevronRight size={20} />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={updateCanScroll}
          onPointerDown={handlePointerDown}
          onClickCapture={handleClickCapture}
          className={cn(
            'flex gap-3 overflow-x-auto px-2 pb-1 select-none scrollbar-none touch-pan-y',
            isDragging ? 'cursor-grabbing' : 'cursor-grab',
          )}
        >
          {items.map((item) => {
            const isTrack = item.kind === 'track';
            return (
              <AlbumCard
                key={`${item.kind}-${item.id}`}
                variant={item.kind === 'track' ? 'album' : item.kind}
                title={item.title}
                subtitle={<span className="truncate">{item.subtitle || item.album || ''}</span>}
                coverUrl={item.cover_url}
                fallbackIcon={item.kind === 'artist' ? <User /> : <Disc />}
                onOpen={() => (isTrack ? onPlayItem(item) : onOpenCollection(item))}
                onPlay={item.kind !== 'artist' ? () => onPlayItem(item) : undefined}
                playLabel={`${copy.playNow}: ${item.title}`}
                className={cn(
                  'shrink-0 contain-[layout_style]',
                  item.kind === 'playlist' ? 'w-44' : 'w-40',
                  isDragging && 'pointer-events-none',
                )}
              />
            );
          })}
        </div>
      </div>
    </>
  );

  return framed ? (
    <Card variant="panel" padding="md" className="flex flex-col gap-3.5">
      {row}
    </Card>
  ) : (
    <section className="flex min-w-0 flex-col gap-3.5">{row}</section>
  );
});
