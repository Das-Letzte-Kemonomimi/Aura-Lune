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

export const CatalogCarousel: React.FC<CatalogCarouselProps> = React.memo(({
  loc,
  title,
  items,
  onPlayItem,
  onOpenCollection,
  actions,
  framed = true,
}) => {
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    active: boolean;
    startX: number;
    startScrollLeft: number;
    targetScrollLeft: number;
    didDrag: boolean;
  }>({ active: false, startX: 0, startScrollLeft: 0, targetScrollLeft: 0, didDrag: false });
  const suppressClickRef = useRef(false);
  const dragRafRef = useRef<number | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const cleanupDragListenersRef = useRef<(() => void) | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [scrollBounds, setScrollBounds] = useState<{ left: boolean; right: boolean }>({
    left: false,
    right: false,
  });

  const copy = resolveSearchCopy(loc);

  const updateScrollBounds = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const nextLeft = el.scrollLeft > SCROLL_EDGE_EPSILON_PX;
    const nextRight = maxScrollLeft > SCROLL_EDGE_EPSILON_PX && el.scrollLeft < maxScrollLeft - SCROLL_EDGE_EPSILON_PX;
    setScrollBounds((prev) =>
      prev.left === nextLeft && prev.right === nextRight
        ? prev
        : { left: nextLeft, right: nextRight },
    );
  }, []);

  const scheduleScrollBoundsUpdate = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      updateScrollBounds();
    });
  }, [updateScrollBounds]);

  useEffect(() => {
    updateScrollBounds();
    const el = scrollerRef.current;
    if (!el) return;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => {
        updateScrollBounds();
      });
      ro.observe(el);
    }
    const onResize = () => updateScrollBounds();
    window.addEventListener('resize', onResize);

    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [items, updateScrollBounds]);

  useEffect(() => {
    return () => {
      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = null;
      if (dragRafRef.current !== null) {
        cancelAnimationFrame(dragRafRef.current);
        dragRafRef.current = null;
      }
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
        scrollRafRef.current = null;
      }
    };
  }, []);

  const scrollByStep = (dir: -1 | 1) => {
    const el = scrollerRef.current;
    if (!el) return;
    const step = Math.max(260, el.clientWidth * 0.75);
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: dir * step, behavior: 'smooth' });
    } else {
      el.scrollLeft += dir * step;
      updateScrollBounds();
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const el = scrollerRef.current;
    if (!el) return;

    cleanupDragListenersRef.current?.();
    suppressClickRef.current = false;
    dragStateRef.current = {
      active: true,
      startX: e.clientX,
      startScrollLeft: el.scrollLeft,
      targetScrollLeft: el.scrollLeft,
      didDrag: false,
    };

    const flushDragScroll = () => {
      dragRafRef.current = null;
      const scroller = scrollerRef.current;
      if (!scroller) return;
      scroller.scrollLeft = dragStateRef.current.targetScrollLeft;
      scheduleScrollBoundsUpdate();
    };

    const onWindowMove = (ev: PointerEvent) => {
      const state = dragStateRef.current;
      if (!state.active) return;
      const dx = ev.clientX - state.startX;
      if (!state.didDrag && Math.abs(dx) >= DRAG_THRESHOLD_PX) {
        state.didDrag = true;
        setIsDragging(true);
      }
      if (!state.didDrag) return;
      state.targetScrollLeft = state.startScrollLeft - dx;
      if (dragRafRef.current === null) {
        dragRafRef.current = requestAnimationFrame(flushDragScroll);
      }
    };

    const endDrag = () => {
      cleanupDragListenersRef.current?.();
      cleanupDragListenersRef.current = null;
      const wasDragged = dragStateRef.current.didDrag;
      dragStateRef.current.active = false;
      dragStateRef.current.didDrag = false;
      if (wasDragged) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 0);
        if (dragRafRef.current !== null) {
          cancelAnimationFrame(dragRafRef.current);
          dragRafRef.current = null;
        }
        const scroller = scrollerRef.current;
        if (scroller) {
          scroller.scrollLeft = dragStateRef.current.targetScrollLeft;
        }
        updateScrollBounds();
      }
      setIsDragging(false);
    };

    window.addEventListener('pointermove', onWindowMove);
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    cleanupDragListenersRef.current = () => {
      window.removeEventListener('pointermove', onWindowMove);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (suppressClickRef.current || dragStateRef.current.didDrag) {
      suppressClickRef.current = false;
      dragStateRef.current.didDrag = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  if (items.length === 0) return null;

  const row = (
    <>
      {/* A row usually holds one kind, so its first item picks the heading's icon. */}
      <CatalogSectionHeader {...CATALOG_KIND_STYLE[items[0].kind]} title={title} actions={actions} />

      <div className="group/slider relative">
        {scrollBounds.left && (
          <button
            type="button"
            aria-label={copy.scrollLeft}
            onClick={() => scrollByStep(-1)}
            className="absolute top-1/2 left-2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line-accent bg-deep/90 text-fg shadow-panel motion-safe:transition-transform motion-safe:hover:scale-105 hover:border-accent-pink hover:bg-accent-pink hover:text-on-accent"
          >
            <ChevronLeft size={20} />
          </button>
        )}

        {scrollBounds.right && (
          <button
            type="button"
            aria-label={copy.scrollRight}
            onClick={() => scrollByStep(1)}
            className="absolute top-1/2 right-2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line-accent bg-deep/90 text-fg shadow-panel motion-safe:transition-transform motion-safe:hover:scale-105 hover:border-accent-pink hover:bg-accent-pink hover:text-on-accent"
          >
            <ChevronRight size={20} />
          </button>
        )}

        <div
          ref={scrollerRef}
          onScroll={scheduleScrollBoundsUpdate}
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
