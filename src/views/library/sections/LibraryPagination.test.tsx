import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { LibraryPagination } from './LibraryPagination';
import { getTranslations } from '../../../i18n';
import { fmt } from '../../../utils/fmt';

const loc = getTranslations('en');

let barWidth = 0;

class FakeResizeObserver {
  observe() {}
  disconnect() {}
}

function renderBar(page: number, onPageChange = vi.fn()) {
  render(
    <LibraryPagination page={page} pageSize={100} total={1200} onPageChange={onPageChange} onPageSizeChange={vi.fn()} loc={loc} />,
  );
  const nav = screen.getByRole('navigation', { name: loc.library.pageNav });
  const labels = Array.from(nav.querySelectorAll('button[title], span[aria-hidden]')).map((el) => el.textContent?.trim() ?? '')
    .filter((label) => label === '…' || /^\d+$/.test(label));
  return { labels, onPageChange };
}

describe('LibraryPagination', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', FakeResizeObserver);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => barWidth);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('shows the wide 11-slot window when the bar is wide or not measured yet', () => {
    barWidth = 0;
    expect(renderBar(1).labels).toEqual(['1', '2', '3', '4', '5', '6', '7', '…', '10', '11', '12']);
    cleanup();
    barWidth = 1200;
    expect(renderBar(1).labels).toEqual(['1', '2', '3', '4', '5', '6', '7', '…', '10', '11', '12']);
  });

  it('falls back to one boundary page on a narrow bar', () => {
    barWidth = 500;
    const { labels } = renderBar(6);
    expect(labels[0]).toBe('1');
    expect(labels[labels.length - 1]).toBe('12');
    expect(labels).toContain('6');
    expect(labels.length).toBeLessThan(11);
  });

  it('marks the current page and changes page on click', () => {
    barWidth = 1200;
    const { onPageChange } = renderBar(2);
    const current = screen.getByRole('button', { current: 'page' });
    expect(current.textContent).toBe('2');
    fireEvent.click(screen.getByTitle(fmt(loc.library.pageGoTo, '3')));
    expect(onPageChange).toHaveBeenCalledWith(3);
  });
});
