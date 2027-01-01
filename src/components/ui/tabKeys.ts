/** Index a tab list moves to with this key, wrapping at the ends; `null` for a key that does not move the selection. */
export function tabAfterKey(key: string, index: number, count: number): number | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return (index + 1) % count;
    case 'ArrowLeft':
    case 'ArrowUp':
      return (index - 1 + count) % count;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}

/** Id of the tab that shows a `SegmentedControl` panel, for the panel's `aria-labelledby`. */
export const tabIdOf = (panelId: string, value: string) => `${panelId}-tab-${value}`;
