import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTranslations } from '../../../i18n';
import { LoadMoreFooter } from './LoadMoreFooter';

const loc = getTranslations('en');
const copy = loc.searchView;

/** The observers the footer made, newest last. */
let observers: FakeObserver[] = [];

class FakeObserver {
  disconnected = false;
  target: Element | null = null;
  readonly options?: IntersectionObserverInit;
  private readonly callback: IntersectionObserverCallback;

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    this.callback = callback;
    this.options = options;
    observers.push(this);
  }

  observe(target: Element) {
    this.target = target;
  }

  disconnect() {
    this.disconnected = true;
  }

  /** What the browser does when the footer comes near, or leaves. */
  see(isIntersecting: boolean) {
    this.callback([{ isIntersecting } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
}

const watching = () => observers.filter((observer) => !observer.disconnected);

function renderFooter(props: Partial<React.ComponentProps<typeof LoadMoreFooter>> = {}) {
  const onLoadMore = vi.fn();
  const all = { loc, cursor: 't1', isLoading: false, failed: false, onLoadMore, ...props };
  const view = render(
    <main>
      <LoadMoreFooter {...all} />
    </main>,
  );
  const update = (next: Partial<React.ComponentProps<typeof LoadMoreFooter>>) =>
    view.rerender(
      <main>
        <LoadMoreFooter {...all} {...next} />
      </main>,
    );
  return { ...view, onLoadMore, update };
}

describe('LoadMoreFooter', () => {
  beforeEach(() => {
    observers = [];
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('loads on the button, for the keyboard and where nothing watches', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const { onLoadMore } = renderFooter();

    fireEvent.click(screen.getByRole('button', { name: copy.loadMoreBtn }));

    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it('loads by itself shortly before the end of the list comes into view', () => {
    const { onLoadMore, container } = renderFooter();

    const [observer] = watching();
    expect(observer.options?.root).toBe(container.querySelector('main'));
    expect(observer.options?.rootMargin).toBe('600px 0px');
    observer.see(false);
    expect(onLoadMore).not.toHaveBeenCalled();
    observer.see(true);
    expect(onLoadMore).toHaveBeenCalledOnce();
  });

  it('watches anew for each page, since a footer still in view is not reported again', () => {
    const { update } = renderFooter();
    const [first] = watching();

    update({ cursor: 't2' });

    expect(first.disconnected).toBe(true);
    expect(watching()).toHaveLength(1);
  });

  it('keeps the button and the focus while loading, and does not watch or load twice', () => {
    const { onLoadMore, update } = renderFooter();
    const button = screen.getByRole('button', { name: copy.loadMoreBtn });
    button.focus();

    update({ isLoading: true });

    expect(document.activeElement).toBe(button);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.textContent).toBe(copy.loadingMore);
    fireEvent.click(button);
    expect(onLoadMore).not.toHaveBeenCalled();
    expect(watching()).toHaveLength(0);
  });

  it('says that a page failed and offers it again, without trying on its own', () => {
    const { onLoadMore, update } = renderFooter();
    const button = screen.getByRole('button', { name: copy.loadMoreBtn });
    button.focus();

    update({ failed: true });

    expect(screen.getByRole('status').textContent).toBe(copy.loadMoreFailed);
    expect(watching()).toHaveLength(0);
    expect(document.activeElement).toBe(button);
    fireEvent.click(screen.getByRole('button', { name: copy.retryBtn }));
    expect(onLoadMore).toHaveBeenCalledOnce();
  });
});
