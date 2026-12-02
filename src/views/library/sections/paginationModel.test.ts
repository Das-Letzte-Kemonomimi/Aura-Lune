import { describe, expect, it } from 'vitest';
import { clampPage, pageCount, pageOfIndex, pageRange, pageWindow, parsePageSize } from './paginationModel';

describe('pagination model', () => {
  it('counts at least one page, even for an empty list', () => {
    expect(pageCount(0, 100)).toBe(1);
    expect(pageCount(100, 100)).toBe(1);
    expect(pageCount(101, 100)).toBe(2);
  });

  it('clamps a stale page after the list shrinks', () => {
    expect(clampPage(9, 250, 100)).toBe(3);
    expect(clampPage(0, 250, 100)).toBe(1);
  });

  it('gives the item range of each page, with a short last page', () => {
    expect(pageRange(1, 250, 100)).toEqual({ start: 0, end: 100 });
    expect(pageRange(3, 250, 100)).toEqual({ start: 200, end: 250 });
    expect(pageRange(1, 0, 100)).toEqual({ start: 0, end: 0 });
  });

  it('finds the page of an item index', () => {
    expect(pageOfIndex(0, 100)).toBe(1);
    expect(pageOfIndex(99, 100)).toBe(1);
    expect(pageOfIndex(100, 100)).toBe(2);
  });

  it('accepts only listed page sizes', () => {
    expect(parsePageSize('100')).toBe(100);
    expect(parsePageSize('77')).toBeUndefined();
    expect(parsePageSize('abc')).toBeUndefined();
  });

  it('shows every page when they fit in the window', () => {
    expect(pageWindow(1, 1)).toEqual([1]);
    expect(pageWindow(1, 3)).toEqual([1, 2, 3]);
    expect(pageWindow(6, 11)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it('keeps the three first and last pages around a gap (12 pages)', () => {
    expect(pageWindow(1, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 'gap', 10, 11, 12]);
    expect(pageWindow(6, 12)).toEqual([1, 2, 3, 4, 5, 6, 7, 'gap', 10, 11, 12]);
    expect(pageWindow(7, 12)).toEqual([1, 2, 3, 'gap', 6, 7, 8, 9, 10, 11, 12]);
    expect(pageWindow(12, 12)).toEqual([1, 2, 3, 'gap', 6, 7, 8, 9, 10, 11, 12]);
  });

  it('puts the current page between two gaps in the middle of a long list', () => {
    expect(pageWindow(8, 30)).toEqual([1, 2, 3, 'gap', 7, 8, 9, 'gap', 28, 29, 30]);
    expect(pageWindow(30, 30)).toEqual([1, 2, 3, 'gap', 24, 25, 26, 27, 28, 29, 30]);
  });

  it('keeps a constant number of slots on every page, always including the current one', () => {
    for (let page = 1; page <= 50; page += 1) {
      const items = pageWindow(page, 50);
      expect(items).toHaveLength(11);
      expect(items).toContain(page);
    }
  });

  it('accepts a narrower window', () => {
    expect(pageWindow(5, 12, { boundary: 1, siblings: 0 })).toEqual([1, 'gap', 5, 'gap', 12]);
    expect(pageWindow(1, 12, { boundary: 1, siblings: 1 })).toEqual([1, 2, 3, 4, 5, 'gap', 12]);
  });
});
