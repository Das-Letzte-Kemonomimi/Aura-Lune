import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Disc, ListMusic, Play, User } from '../../../components/ui/icons';
import { Card, SectionHeader } from '../../../components/ui';
import type { CatalogItem } from '../../../types/integrations';
import type { Translations } from '../../../i18n';
import { cn } from '../../../utils/cn';
import { resolveSearchCopy } from '../searchCopy';

interface CatalogCarouselProps {
  loc: Translations;
  title: string;
  items: CatalogItem[];
  onPlayItem: (item: CatalogItem) => void;
  onOpenCollection: (item: CatalogItem) => void;
}

const DRAG_THRESHOLD_PX = 6;
const SCROLL_EDGE_EPSILON_PX = 2;

export const CatalogCarousel: React.FC<CatalogCarouselProps> = React.memo(({
  loc,
  title,
  items,
  onPlayItem,
  onOpenCollection,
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

  return (
    <Card variant="panel" padding="md" className="flex flex-col gap-3.5">
      <SectionHeader
        icon={<ListMusic size={16} />}
        tone="pink"
        title={title}
      />

      <div className="group/slider relative">
        {scrollBounds.left && (
          <button
            type="button"
            aria-label={copy.scrollLeft}
            onClick={() => scrollByStep(-1)}
            className="absolute top-1/2 left-2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border-2 border-accent-purple/80 bg-deep/90 text-fg shadow-halo-md transition-transform hover:scale-105 hover:border-accent-pink hover:bg-accent-pink hover:text-on-accent"
          >
            <ChevronLeft size={20} />
          </button>
        )}

        {scrollBounds.right && (
          <button
            type="button"
            aria-label={copy.scrollRight}
            onClick={() => scrollByStep(1)}
            className="absolute top-1/2 right-2 z-20 flex size-10 -translate-y-1/2 items-center justify-center rounded-full border-2 border-accent-purple/80 bg-deep/90 text-fg shadow-halo-md transition-transform hover:scale-105 hover:border-accent-pink hover:bg-accent-pink hover:text-on-accent"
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
              <div
                key={`${item.kind}-${item.id}`}
                className={cn(
                  'group flex w-40 shrink-0 flex-col gap-2 rounded-2xl border border-line bg-card p-2.5 transition-colors hover:border-accent-purple/55 hover:bg-surface-hover contain-[layout_style]',
                  isDragging && 'pointer-events-none',
                )}
              >
                <div className="relative aspect-square w-full overflow-hidden rounded-xl border border-line bg-black/40">
                  <button
                    type="button"
                    onClick={() => (isTrack ? onPlayItem(item) : onOpenCollection(item))}
                    className="flex size-full items-center justify-center"
                    aria-label={item.title}
                  >
                    {item.cover_url ? (
                      <img
                        src={item.cover_url}
                        alt={item.title}
                        draggable={false}
                        className="size-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : item.kind === 'artist' ? (
                      <User size={28} className="text-fg-muted" />
                    ) : (
                      <Disc size={28} className="text-fg-muted" />
                    )}
                  </button>
                  {item.kind !== 'artist' && (
                    <button
                      type="button"
                      onClick={() => onPlayItem(item)}
                      aria-label={`${copy.playNow}: ${item.title}`}
                      className="absolute right-2 bottom-2 flex size-8 items-center justify-center rounded-full bg-accent-pink text-on-accent opacity-0 shadow-halo-sm shadow-accent-pink/40 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                    >
                      <Play size={14} fill="currentColor" />
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => (isTrack ? onPlayItem(item) : onOpenCollection(item))}
                  className="flex min-w-0 flex-col text-left"
                >
                  <span className="truncate text-ui font-semibold text-fg">{item.title}</span>
                  <span className="truncate text-xs text-fg-muted">
                    {item.subtitle || item.album || ''}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </Card>
  );
});
