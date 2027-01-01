import React, { useEffect, useRef } from 'react';
import type { Translations } from '../../../i18n';
import { VISUALIZER_MODES, type VisualizerMode } from '../../../components/player/spectrum/modeRegistry';
import { SpectrumSignal } from '../../../components/player/spectrum/visualizer';
import { createVisualizer, type Visualizer } from '../../../components/player/spectrum/visualizers';
import { useFrameLoop } from '../../../hooks/useFrameLoop';
import { useVisualizerFeed } from '../../../state/visualizerFeed';

/** Each thumbnail is drawn at this size (CSS px) and shown at half of it, so modes with fixed gaps still read as themselves. */
const DRAW_WIDTH = 264;
const DRAW_HEIGHT = 116;
const MAX_FPS = 25;

interface Thumbnail {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  create: () => Visualizer;
  visualizer?: Visualizer;
}

interface GalleryState {
  thumbnails: Thumbnail[];
  /** Thumbnails scrolled into view; only these are drawn. */
  visible: Set<Element>;
  scale: number;
  signal: SpectrumSignal;
}

interface VisualizerGalleryProps {
  loc: Translations;
  mode: VisualizerMode;
  isPlaying: boolean;
  onSelect: (mode: VisualizerMode) => void;
}

/** Every visualizer running live on the current song, so it is chosen by look instead of by name. */
export const VisualizerGallery: React.FC<VisualizerGalleryProps> = ({ loc, mode, isPlaying, onSelect }) => {
  useVisualizerFeed();
  const rootRef = useRef<HTMLDivElement>(null);
  const stateRef = useRef<GalleryState | null>(null);

  const { wake } = useFrameLoop(
    ({ dt }) => {
      const state = stateRef.current;
      if (!state) return false;
      const { signal, scale } = state;
      const frame = signal.next(isPlaying, dt);
      let isBusy = false;
      for (const thumbnail of state.thumbnails) {
        const { canvas, ctx } = thumbnail;
        if (!state.visible.has(canvas)) continue;
        // Its layers cost memory and time, so one that is never scrolled into view gets none.
        const visualizer = (thumbnail.visualizer ??= thumbnail.create());
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        ctx.clearRect(0, 0, DRAW_WIDTH, DRAW_HEIGHT);
        if (visualizer.draw(frame)) isBusy = true;
        visualizer.spill?.();
      }
      return isPlaying || signal.moving || isBusy;
    },
    { maxFps: MAX_FPS },
  );

  useEffect(() => {
    const canvases = [...(rootRef.current?.querySelectorAll('canvas') ?? [])];
    const scale = Math.min(1.5, window.devicePixelRatio || 1) / 1.5;
    const thumbnails = canvases.flatMap((canvas, index): Thumbnail[] => {
      canvas.width = Math.round(DRAW_WIDTH * scale);
      canvas.height = Math.round(DRAW_HEIGHT * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) return [];
      const stage = { ctx, width: DRAW_WIDTH, height: DRAW_HEIGHT, dpr: scale, spillTop: 0, spillX: 0 };
      return [{ canvas, ctx, create: () => createVisualizer(VISUALIZER_MODES[index], stage) }];
    });
    const canObserve = typeof IntersectionObserver !== 'undefined';
    const visible = new Set<Element>(canObserve ? [] : canvases);
    stateRef.current = { thumbnails, visible, scale, signal: new SpectrumSignal() };
    wake();
    if (!canObserve) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      wake();
    });
    canvases.forEach((canvas) => observer.observe(canvas));
    return () => observer.disconnect();
  }, [wake]);

  useEffect(() => wake(), [isPlaying, wake]);

  useEffect(() => {
    rootRef.current?.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
  }, []);

  /** Arrow keys walk the grid without choosing, so the gallery stays open while comparing. */
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')];
    const current = radios.findIndex((radio) => radio === document.activeElement);
    radios[(current + step + radios.length) % radios.length].focus();
  };

  return (
    <div
      ref={rootRef}
      role="radiogroup"
      aria-label={loc.player.allVisualizers}
      onKeyDown={onKeyDown}
      className="grid grid-cols-4 gap-1.5"
    >
      {VISUALIZER_MODES.map((id) => (
        <button
          key={id}
          type="button"
          role="radio"
          data-stationary
          aria-checked={id === mode}
          tabIndex={id === mode ? 0 : -1}
          onClick={() => onSelect(id)}
          className="flex min-w-0 flex-col gap-1 rounded-lg border border-transparent p-1 text-left text-xs font-medium text-fg-secondary hover:bg-tint hover:text-fg aria-checked:border-accent-purple aria-checked:bg-tint-strong aria-checked:text-fg"
        >
          <canvas aria-hidden="true" className="block aspect-264/116 w-full rounded-md bg-black/50" />
          <span className="w-full truncate px-0.5">{loc.dsp.visualizerModes[id]}</span>
        </button>
      ))}
    </div>
  );
};
