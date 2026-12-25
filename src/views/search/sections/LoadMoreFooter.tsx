import { useEffect, useRef } from 'react';
import { Button, Spinner } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { resolveSearchCopy } from '../searchCopy';

interface LoadMoreFooterProps {
  loc: Translations;
  /** The page that would be asked for next; watching starts anew when it changes. */
  cursor: string;
  isLoading: boolean;
  failed: boolean;
  onLoadMore: () => void;
}

/** End of a list of search results with more to come: loads by itself, or on its button. */
export function LoadMoreFooter({ loc, cursor, isLoading, failed, onLoadMore }: LoadMoreFooterProps) {
  const copy = resolveSearchCopy(loc);
  const rootRef = useRef<HTMLDivElement>(null);

  // Loads as the end of the list comes near. Each page gets its own observer, because one that
  // still sees the footer does not report it again. None after a failure, which would repeat
  // without end.
  useEffect(() => {
    const node = rootRef.current;
    if (!node || isLoading || failed || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onLoadMore();
      },
      // The tab scrolls inside <main>: a margin around the window would not reach past it.
      { root: node.closest('main'), rootMargin: '600px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [cursor, isLoading, failed, onLoadMore]);

  return (
    <div ref={rootRef} className="flex flex-col items-center">
      <p role="status" className="mb-2 text-xs text-fg-muted empty:mb-0">
        {failed && copy.loadMoreFailed}
      </p>
      {/* One button through every state, never `disabled`, so the focus stays on it. */}
      <Button aria-disabled={isLoading || undefined} onClick={isLoading ? undefined : onLoadMore}>
        {isLoading && <Spinner size="sm" tone="current" />}
        {isLoading ? copy.loadingMore : failed ? copy.retryBtn : copy.loadMoreBtn}
      </Button>
    </div>
  );
}
