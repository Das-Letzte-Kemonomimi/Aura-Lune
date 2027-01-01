import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent } from 'react';
import { usePersistedState } from '../../hooks/usePersistedState';
import { getDocumentZoom } from '../../utils/canvasDraw';
import {
  defaultOverlayPosition,
  OVERLAY_POSITION_STORAGE_KEY,
  parseOverlayPosition,
  type OverlayPosition,
} from './lyricsModel';

// The UI scale zooms the whole page, so positions are in units of that zoom and the window is not.
const layoutWidth = () => window.innerWidth / getDocumentZoom();
const layoutHeight = () => window.innerHeight / getDocumentZoom();

function subscribeToLayoutSize(onChange: () => void) {
  const scaleObserver = new MutationObserver(onChange);
  scaleObserver.observe(document.documentElement, { attributeFilter: ['style'] });
  window.addEventListener('resize', onChange);
  return () => {
    scaleObserver.disconnect();
    window.removeEventListener('resize', onChange);
  };
}

/** Keeps the left part of the header, the drag handle, inside the window. */
function clampToWindow({ x, y }: OverlayPosition): OverlayPosition {
  return {
    x: Math.max(10, Math.min(layoutWidth() - 300, x)),
    y: Math.max(10, Math.min(layoutHeight() - 80, y)),
  };
}

/** Where the floating lyrics are, moved by dragging and saved when they are dropped. */
export function useOverlayPosition() {
  const [saved, setSaved] = usePersistedState<OverlayPosition>(
    OVERLAY_POSITION_STORAGE_KEY,
    defaultOverlayPosition(layoutWidth(), layoutHeight()),
    { parse: parseOverlayPosition, serialize: JSON.stringify },
  );
  const [dragged, setDragged] = useState<OverlayPosition | null>(null);
  useSyncExternalStore(subscribeToLayoutSize, layoutWidth);
  useSyncExternalStore(subscribeToLayoutSize, layoutHeight);
  // The saved position stays as it is, so the widget returns there when the window is large again.
  const position = clampToWindow(dragged ?? saved);

  const dragRef = useRef<AbortController | null>(null);
  useEffect(() => () => dragRef.current?.abort(), []);

  const startDrag = (start: ReactMouseEvent) => {
    if (start.target instanceof Element && start.target.closest('button, input, a')) return;
    dragRef.current?.abort();
    const drag = new AbortController();
    dragRef.current = drag;
    let dropAt: OverlayPosition | null = null;

    const onMove = (e: MouseEvent) => {
      const zoom = getDocumentZoom();
      const dx = (e.clientX - start.clientX) / zoom;
      const dy = (e.clientY - start.clientY) / zoom;
      // A click can report a move of zero, which must not save the clamped position.
      if (dx === 0 && dy === 0 && !dropAt) return;
      dropAt = clampToWindow({ x: position.x + dx, y: position.y + dy });
      setDragged(dropAt);
    };
    const onUp = () => {
      drag.abort();
      if (dropAt) setSaved(dropAt);
      setDragged(null);
    };
    window.addEventListener('mousemove', onMove, { signal: drag.signal });
    window.addEventListener('mouseup', onUp, { signal: drag.signal });
  };

  return { position, startDrag };
}
