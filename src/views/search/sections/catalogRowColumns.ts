import { cn } from '../../../utils/cn';

/**
 * Grid of a streaming track row: number, title, optional album, duration, actions. The column
 * headings use it too. Every row is its own grid, so no track may be `auto` or columns drift apart.
 */
export function catalogRowColumns(withAlbum: boolean) {
  return cn(
    'grid grid-cols-[--spacing(8)_minmax(0,1fr)_--spacing(20)_--spacing(22)] items-center gap-3 px-2',
    // The album column needs a wide list (a container query, not the window width).
    withAlbum && '@2xl:grid-cols-[--spacing(8)_minmax(0,3fr)_minmax(0,2fr)_--spacing(20)_--spacing(22)]',
  );
}
