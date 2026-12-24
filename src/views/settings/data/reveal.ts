/** A `ref` that brings an element into view when it appears: results show up below the button used. */
export const reveal = (element: HTMLElement | null) => element?.scrollIntoView?.({ block: 'nearest' });
