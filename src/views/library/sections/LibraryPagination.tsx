import React, { useRef } from 'react';
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from '../../../components/ui/icons';
import { Button, IconButton, Select } from '../../../components/ui';
import type { Translations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';
import { useElementWidth } from '../../../hooks/useElementWidth';
import { PAGE_SIZE_OPTIONS, pageCount, pageRange, pageWindow, type PageWindowOptions } from './paginationModel';

/** Below this bar width (px) the page window drops to one page at each end, so the buttons never wrap. */
const NARROW_BAR_PX = 640;
const NARROW_WINDOW: PageWindowOptions = { boundary: 1, siblings: 1 };

export interface LibraryPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  summary?: string;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
  loc: Translations;
}

/**
 * Range summary, page buttons and the rows-per-page choice under (and above) the track table. Long
 * lists show a constant 11 page slots (`1 2 3 4 5 6 7 … 10 11 12`), so the bar keeps its width while paging.
 */
export const LibraryPagination = React.memo(function LibraryPagination({
  page,
  pageSize,
  total,
  summary,
  onPageChange,
  onPageSizeChange,
  loc,
}: LibraryPaginationProps) {
  const count = pageCount(total, pageSize);
  const { start, end } = pageRange(page, total, pageSize);
  const rootRef = useRef<HTMLDivElement>(null);
  const width = useElementWidth(rootRef);
  const items = pageWindow(page, count, width > 0 && width < NARROW_BAR_PX ? NARROW_WINDOW : undefined);

  return (
    <div ref={rootRef} className="flex flex-wrap items-center justify-between gap-3 text-xs text-fg-muted">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-live="polite">
          {total === 0 ? '0' : fmt(loc.library.pageRange, String(start + 1), String(end), String(total))}
        </span>
        {summary && (
          <>
            <span aria-hidden="true">•</span>
            <span>{summary}</span>
          </>
        )}
      </div>

      {count > 1 && (
        <nav aria-label={loc.library.pageNav} className="flex items-center gap-1">
          <IconButton size="sm" label={loc.library.pageFirst} disabled={page <= 1} onClick={() => onPageChange(1)}>
            <ChevronsLeft size={14} />
          </IconButton>
          <IconButton size="sm" label={loc.library.pagePrev} disabled={page <= 1} onClick={() => onPageChange(page - 1)}>
            <ChevronLeft size={14} />
          </IconButton>
          {items.map((item, i) =>
            item === 'gap' ? (
              <span key={`gap-${i}`} aria-hidden="true" className="min-w-5 text-center">
                …
              </span>
            ) : (
              <Button
                key={item}
                variant={item === page ? 'tinted' : 'ghost'}
                tone="purple"
                size="sm"
                aria-current={item === page ? 'page' : undefined}
                title={fmt(loc.library.pageGoTo, String(item))}
                onClick={() => onPageChange(item)}
                className="min-w-8 px-1.5 font-mono tabular-nums"
              >
                {item}
              </Button>
            ),
          )}
          <IconButton size="sm" label={loc.library.pageNext} disabled={page >= count} onClick={() => onPageChange(page + 1)}>
            <ChevronRight size={14} />
          </IconButton>
          <IconButton size="sm" label={loc.library.pageLast} disabled={page >= count} onClick={() => onPageChange(count)}>
            <ChevronsRight size={14} />
          </IconButton>
        </nav>
      )}

      <div className="flex items-center gap-2">
        <span>{loc.library.pageRows}</span>
        <Select
          size="sm"
          align="end"
          aria-label={loc.library.pageRows}
          value={pageSize}
          options={PAGE_SIZE_OPTIONS.map((size) => ({ value: size, label: String(size) }))}
          onChange={onPageSizeChange}
          className="w-auto"
        />
      </div>
    </div>
  );
});
