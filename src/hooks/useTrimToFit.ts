import { useLayoutEffect, type RefObject } from 'react';

/**
 * Drops detail from a bar, one step at a time, until its content fits on one line.
 *
 * `steps` are space-separated lists of what to leave out, from nothing to the most. The first step
 * at which `contentRef` no longer overflows goes on `barRef` as `data-trim`, and the children hide
 * themselves with `group-data-[trim~=…]` classes. It measures instead of using window breakpoints
 * because the room needed depends on the language, font size, UI scale and hidden tabs.
 *
 * The attribute is written directly, so a window resize never re-renders the bar. `steps` must be a
 * constant.
 */
export function useTrimToFit(
  barRef: RefObject<HTMLElement | null>,
  contentRef: RefObject<HTMLElement | null>,
  steps: readonly string[],
): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return;

    const fit = () => {
      const content = contentRef.current;
      if (!content) return;
      for (const step of steps) {
        bar.dataset.trim = step;
        // 1px tolerance prevents fractional CSS `zoom` / DPI rounding from tripping an extra trim step.
        if (content.scrollWidth <= content.clientWidth + 1) return;
      }
    };
    fit();
    if (typeof ResizeObserver === 'undefined') return;

    let frame: number | null = null;
    const schedule = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        fit();
      });
    };
    // Watch buttons and direct content children too: a new font, language, count, or readout text changes them, not the bar.
    const sizes = new ResizeObserver(schedule);
    const watch = () => {
      sizes.disconnect();
      sizes.observe(bar);
      for (const button of bar.querySelectorAll('button')) sizes.observe(button);
      const content = contentRef.current;
      if (content) {
        for (const child of content.children) sizes.observe(child);
      }
    };
    watch();
    const children = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList')) watch();
      schedule();
    });
    children.observe(bar, { childList: true, characterData: true, subtree: true });

    return () => {
      sizes.disconnect();
      children.disconnect();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [barRef, contentRef, steps]);
}
