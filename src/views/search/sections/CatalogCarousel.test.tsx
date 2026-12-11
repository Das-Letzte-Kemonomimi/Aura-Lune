import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import type { CatalogItem } from '../../../types/integrations';
import { CatalogCarousel } from './CatalogCarousel';

const ITEMS: CatalogItem[] = Array.from({ length: 8 }, (_, idx) => ({
  id: `pl-${idx}`,
  provider_id: 'youtube',
  kind: 'playlist',
  title: `Playlist ${idx + 1}`,
  subtitle: `Curator ${idx + 1}`,
  album: null,
  duration_ms: null,
  cover_url: null,
  explicit: false,
  browse_params: null,
}));

function setScrollerGeometry(
  scroller: HTMLElement,
  { clientWidth, scrollWidth, scrollLeft }: { clientWidth: number; scrollWidth: number; scrollLeft: number },
) {
  Object.defineProperty(scroller, 'clientWidth', { configurable: true, value: clientWidth });
  Object.defineProperty(scroller, 'scrollWidth', { configurable: true, value: scrollWidth });
  let current = scrollLeft;
  Object.defineProperty(scroller, 'scrollLeft', {
    configurable: true,
    get: () => current,
    set: (v: number) => {
      current = Math.max(0, Math.min(scrollWidth - clientWidth, v));
    },
  });
}

describe('CatalogCarousel', () => {
  const loc = getTranslations('en');

  afterEach(() => {
    cleanup();
  });

  it('hides both scroll arrows when items fit without overflow', () => {
    const { container } = render(
      <CatalogCarousel
        loc={loc}
        title="Playlists"
        items={ITEMS.slice(0, 2)}
        onPlayItem={vi.fn()}
        onOpenCollection={vi.fn()}
      />,
    );
    const scroller = container.querySelector('[class*="overflow-x-auto"]') as HTMLElement;
    setScrollerGeometry(scroller, { clientWidth: 800, scrollWidth: 400, scrollLeft: 0 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });

    expect(screen.queryByRole('button', { name: 'Scroll left' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Scroll right' })).toBeNull();
  });

  it('shows only relevant scroll arrows based on scroll bounds', () => {
    const { container } = render(
      <CatalogCarousel
        loc={loc}
        title="Playlists"
        items={ITEMS}
        onPlayItem={vi.fn()}
        onOpenCollection={vi.fn()}
      />,
    );
    const scroller = container.querySelector('[class*="overflow-x-auto"]') as HTMLElement;

    // At start: right arrow only
    setScrollerGeometry(scroller, { clientWidth: 400, scrollWidth: 1200, scrollLeft: 0 });
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.queryByRole('button', { name: 'Scroll left' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Scroll right' })).toBeTruthy();

    // Middle: both arrows
    scroller.scrollLeft = 300;
    fireEvent.scroll(scroller);
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByRole('button', { name: 'Scroll left' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Scroll right' })).toBeTruthy();

    // End: left arrow only
    scroller.scrollLeft = 800;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(screen.getByRole('button', { name: 'Scroll left' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Scroll right' })).toBeNull();
  });

  it('scrolls horizontally on drag without triggering card open click', () => {
    const onOpenCollection = vi.fn();
    const { container } = render(
      <CatalogCarousel
        loc={loc}
        title="Playlists"
        items={ITEMS}
        onPlayItem={vi.fn()}
        onOpenCollection={onOpenCollection}
      />,
    );
    const scroller = container.querySelector('[class*="overflow-x-auto"]') as HTMLElement;
    setScrollerGeometry(scroller, { clientWidth: 400, scrollWidth: 1200, scrollLeft: 100 });

    fireEvent.pointerDown(scroller, { button: 0, clientX: 300 });
    fireEvent.pointerMove(window, { clientX: 180 });
    fireEvent.pointerUp(window);

    expect(scroller.scrollLeft).toBe(220);
    fireEvent.click(screen.getByRole('button', { name: 'Playlist 1' }));
    expect(onOpenCollection).not.toHaveBeenCalled();
  });
});
