import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { WaveformCanvas, type WaveformCanvasProps } from './WaveformCanvas';
import type { WaveformStyle } from './waveformStyle';
import { WaveformStyleSwitch } from './WaveformStyleSwitch';
import { installCanvasMock, installFakeRaf } from '../../test/canvasMock';
import { livePlayback } from '../../state/livePlayback';
import { act } from 'react';

const loc = getTranslations('en');

const baseProps: WaveformCanvasProps = {
  loc,
  peaks: [10, 30, 60, 90, 40, 20, 80, 50],
  spectralBands: null,
  isPlaying: false,
  durationMs: 100_000,
  positionMs: 0,
  height: 64,
  onSeekCommit: () => {},
};

const saveStyle = (style: WaveformStyle) => localStorage.setItem('auralune_waveform_style', style);

/** Gives the canvas inside `wave` a place on the page. */
function placeCanvas(wave: Element, left: number, width: number, height = 64): void {
  vi.spyOn(wave.querySelector('canvas')!, 'getBoundingClientRect').mockReturnValue(new DOMRect(left, 0, width, height));
}

describe('WaveformCanvas Component', () => {
  // A style picked in one test is saved, so every test starts from empty storage.
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('previews a drag and seeks once on release', () => {
    const onSeekPreview = vi.fn();
    const onSeekCommit = vi.fn();
    render(<WaveformCanvas {...baseProps} onSeekPreview={onSeekPreview} onSeekCommit={onSeekCommit} />);
    const wave = screen.getByRole('slider');
    placeCanvas(wave, 100, 400);

    fireEvent.pointerDown(wave, { clientX: 200, button: 0, pointerId: 1 });
    expect(onSeekPreview).toHaveBeenLastCalledWith(25_000);

    fireEvent.pointerMove(wave, { clientX: 300, pointerId: 1 });
    expect(onSeekPreview).toHaveBeenLastCalledWith(50_000);
    expect(onSeekCommit).not.toHaveBeenCalled();

    fireEvent.pointerUp(wave, { clientX: 340, pointerId: 1 });
    expect(onSeekCommit).toHaveBeenCalledTimes(1);
    expect(onSeekCommit).toHaveBeenCalledWith(60_000);
  });

  it('follows a drag that leaves the wave', () => {
    const onSeekCommit = vi.fn();
    render(<WaveformCanvas {...baseProps} onSeekCommit={onSeekCommit} />);
    const wave = screen.getByRole('slider');
    placeCanvas(wave, 0, 200);
    fireEvent.pointerDown(wave, { clientX: 50, button: 0, pointerId: 1 });
    fireEvent.pointerMove(document.body, { clientX: 150, pointerId: 1 });
    fireEvent.pointerUp(document.body, { clientX: 150, pointerId: 1 });
    expect(onSeekCommit).toHaveBeenCalledWith(75_000);
  });

  describe('scrolling DJ wave', () => {
    // 16 s fill the 400 px => 100 px are 4 s, 2% of the 200 s track
    const manyPeaks = Array.from({ length: 480 }, (_, i) => 20 + (i % 60));

    function setup(overrides: Partial<WaveformCanvasProps> = {}) {
      saveStyle('scrolling');
      const onSeekPreview = vi.fn();
      const onSeekCommit = vi.fn();
      const props = { ...baseProps, peaks: manyPeaks, durationMs: 200_000, positionMs: 100_000, onSeekPreview, onSeekCommit, ...overrides };
      const view = render(<WaveformCanvas {...props} />);
      const el = screen.getByRole('slider');
      placeCanvas(el, 100, 400);
      const rerender = (next: Partial<WaveformCanvasProps>) => view.rerender(<WaveformCanvas {...props} {...next} />);
      return { el, container: view.container, onSeekPreview, onSeekCommit, rerender, unmount: view.unmount };
    }

    it('drags the track under a fixed playhead instead of jumping to the pointer position', () => {
      const { el, onSeekPreview, onSeekCommit } = setup();

      // Pressing does not seek (the old version jumped to 25%)
      fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
      expect(onSeekPreview).not.toHaveBeenCalled();

      // Dragging left by 100 px moves the track forward by 4 s
      fireEvent.pointerMove(el, { clientX: 300, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(104_000);
      expect(onSeekCommit).not.toHaveBeenCalled();

      fireEvent.pointerUp(el, { clientX: 300, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(104_000);
    });

    it('Ctrl+wheel zooms, the plain wheel does not', () => {
      const { el, onSeekPreview } = setup();
      const dragLeft100 = () => {
        fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
        fireEvent.pointerMove(el, { clientX: 300, pointerId: 1 });
        fireEvent.keyDown(document.body, { key: 'Escape' });
      };
      expect(fireEvent.wheel(el, { deltaY: -100 })).toBe(true);
      dragLeft100();
      expect(onSeekPreview).toHaveBeenLastCalledWith(104_000);

      // Closer: 8 s fill the width, so the same drag covers half the time
      expect(fireEvent.wheel(el, { deltaY: -100, ctrlKey: true })).toBe(false);
      dragLeft100();
      expect(onSeekPreview).toHaveBeenLastCalledWith(102_000);
    });

    it('shows the whole track at full zoom, where a press seeks like in the other styles', () => {
      localStorage.setItem('auralune_waveform_zoom', 'full');
      const { el, container, onSeekPreview, onSeekCommit } = setup();
      expect(container.querySelector('[data-wave-overview]')).toBeNull();
      fireEvent.pointerDown(el, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(50_000);
      fireEvent.pointerUp(el, { clientX: 400, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledWith(150_000);
    });

    it('stays on the whole track when compact and keeps the saved zoom', () => {
      localStorage.setItem('auralune_waveform_zoom', '8');
      const { el, onSeekPreview } = setup({ compact: true });
      fireEvent.wheel(el, { deltaY: -100, ctrlKey: true });
      fireEvent.pointerDown(el, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(50_000);
      expect(localStorage.getItem('auralune_waveform_zoom')).toBe('8');
    });

    it('scrubs the whole track on the overview', () => {
      const { container, onSeekPreview, onSeekCommit } = setup();
      const overview = container.querySelector('[data-wave-overview]')!;
      placeCanvas(overview, 100, 400, 14);
      fireEvent.pointerDown(overview, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(50_000);
      fireEvent.pointerUp(overview, { clientX: 400, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(150_000);
    });

    it('keeps the time over the overview while the track plays on', () => {
      const { container } = setup({ isPlaying: true });
      const overview = container.querySelector('[data-wave-overview]')!;
      placeCanvas(overview, 100, 400, 14);
      fireEvent.pointerMove(overview, { clientX: 200, pointerId: 1 });
      expect(screen.getByText('0:50')).toBeTruthy();
      try {
        act(() => livePlayback.publish({ positionMs: 100_050 }));
        act(() => livePlayback.publish({ positionMs: 100_100 }));
        expect(screen.getByText('0:50')).toBeTruthy();
        fireEvent.pointerLeave(overview);
        expect(screen.queryByText('0:50')).toBeNull();
      } finally {
        act(() => livePlayback.reset());
      }
    });

    it('gives the seek up when the wave disappears during a drag', () => {
      const onSeekCancel = vi.fn();
      const { el, unmount } = setup({ onSeekCancel });
      fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
      unmount();
      expect(onSeekCancel).toHaveBeenCalledTimes(1);
    });

    it('glides between the position updates while playing, and rests when paused', () => {
      const canvasMock = installCanvasMock({ width: 400, height: 47 });
      const raf = installFakeRaf();
      try {
        const { rerender } = setup({ isPlaying: true });
        for (let i = 0; i < 5; i++) raf.step();
        expect(raf.pending()).toBeGreaterThan(0);

        rerender({ isPlaying: false });
        raf.step();
        raf.step();
        expect(raf.pending()).toBe(0);
      } finally {
        raf.restore();
        canvasMock.restore();
      }
    });

    it('dragging right rewinds the track', () => {
      const { el, onSeekCommit } = setup();
      fireEvent.pointerDown(el, { clientX: 300, button: 0, pointerId: 1 });
      fireEvent.pointerMove(el, { clientX: 400, pointerId: 1 });
      fireEvent.pointerUp(el, { clientX: 400, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledWith(96_000);
    });

    it('a click goes to the clicked moment', () => {
      const { el, onSeekPreview, onSeekCommit } = setup();
      // 100 px right of the needle (x = 300) is 4 s later
      fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
      fireEvent.pointerMove(el, { clientX: 401, pointerId: 1 }); // below the drag threshold
      fireEvent.pointerUp(el, { clientX: 400, pointerId: 1 });
      expect(onSeekPreview).not.toHaveBeenCalled();
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(104_000);
    });

    it('clamps to the start and end of the track', () => {
      const { el, onSeekCommit } = setup();
      fireEvent.pointerDown(el, { clientX: 500, button: 0, pointerId: 1 });
      fireEvent.pointerMove(el, { clientX: 100, pointerId: 1 }); // -400 px => +16 s
      fireEvent.pointerMove(el, { clientX: -4000, pointerId: 1 }); // far to the left => 100%
      fireEvent.pointerUp(el, { clientX: -4000, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenLastCalledWith(200_000);
    });

    it('hover shows the time under the cursor relative to the centred playhead', () => {
      const { el } = setup();
      // The container centre (x = 200) is the current position: 50% of 200 s = 1:40
      fireEvent.pointerMove(el, { clientX: 300, pointerId: 1 });
      expect(screen.getByText('1:40')).toBeTruthy();
    });

    it('hides the hover tooltip while dragging the scrolling wave', () => {
      const { el } = setup();
      fireEvent.pointerMove(el, { clientX: 300, pointerId: 1 });
      expect(screen.getByText('1:40')).toBeTruthy();

      fireEvent.pointerDown(el, { clientX: 300, button: 0, pointerId: 1 });
      expect(screen.queryByText('1:40')).toBeNull();
    });
  });

  describe('seek bar', () => {
    function setup(overrides: Partial<WaveformCanvasProps> = {}) {
      const handlers = { onSeekPreview: vi.fn(), onSeekCommit: vi.fn(), onSeekCancel: vi.fn() };
      render(<WaveformCanvas {...baseProps} positionMs={50_000} {...handlers} {...overrides} />);
      const slider = screen.getByRole('slider', { name: 'Track position' });
      placeCanvas(slider, 0, 400);
      return { slider, ...handlers };
    }

    it('tells its position and length', () => {
      const { slider } = setup();
      expect(slider.getAttribute('aria-valuenow')).toBe('50');
      expect(slider.getAttribute('aria-valuemax')).toBe('100');
      expect(slider.getAttribute('aria-valuetext')).toBe('0:50');
    });

    it.each([
      ['ArrowLeft', 45_000],
      ['ArrowRight', 55_000],
      ['PageDown', 20_000],
      ['PageUp', 80_000],
      ['Home', 0],
      ['End', 100_000],
    ])('%s seeks once and keeps the key from the app shortcuts', (key, expected) => {
      const appShortcut = vi.fn();
      window.addEventListener('keydown', appShortcut);
      try {
        const { slider, onSeekCommit } = setup();
        fireEvent.keyDown(slider, { key });
        expect(onSeekCommit).toHaveBeenCalledTimes(1);
        expect(onSeekCommit).toHaveBeenCalledWith(expected);
        expect(appShortcut).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', appShortcut);
      }
    });

    it('leaves other keys and shortcuts to the app', () => {
      const appShortcut = vi.fn();
      window.addEventListener('keydown', appShortcut);
      try {
        const { slider, onSeekCommit } = setup();
        fireEvent.keyDown(slider, { key: 'ArrowRight', ctrlKey: true });
        fireEvent.keyDown(slider, { key: ' ' });
        expect(onSeekCommit).not.toHaveBeenCalled();
        expect(appShortcut).toHaveBeenCalledTimes(2);
      } finally {
        window.removeEventListener('keydown', appShortcut);
      }
    });

    it.each(['mirror', 'scrolling'] as const)('%s: Escape gives a drag up without seeking', (style) => {
      saveStyle(style);
      const appShortcut = vi.fn();
      window.addEventListener('keydown', appShortcut);
      try {
        const { slider, onSeekCommit, onSeekCancel } = setup();
        fireEvent.pointerDown(slider, { clientX: 100, button: 0, pointerId: 1 });
        fireEvent.pointerMove(slider, { clientX: 150, pointerId: 1 });
        fireEvent.keyDown(document.body, { key: 'Escape' });
        fireEvent.pointerUp(slider, { clientX: 150, pointerId: 1 });
        expect(onSeekCancel).toHaveBeenCalledTimes(1);
        expect(onSeekCommit).not.toHaveBeenCalled();
        // Escape would otherwise also close Full Screen
        expect(appShortcut).not.toHaveBeenCalled();
      } finally {
        window.removeEventListener('keydown', appShortcut);
      }
    });

    it('does not seek while the length is unknown', () => {
      const { slider, onSeekPreview, onSeekCommit } = setup({ durationMs: 0, positionMs: 0 });
      fireEvent.pointerDown(slider, { clientX: 100, button: 0, pointerId: 1 });
      fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
      fireEvent.keyDown(slider, { key: 'End' });
      expect(onSeekPreview).not.toHaveBeenCalled();
      expect(onSeekCommit).not.toHaveBeenCalled();
      expect(slider.getAttribute('aria-disabled')).toBe('true');
    });
  });

  describe('hover tooltip & canvas rendering', () => {
    it('renders the hover tooltip outside the clipped wave, clamps near edges, and hides on leave/cancel', () => {
      render(<WaveformCanvas {...baseProps} positionMs={25_000} />);
      const waveformContainer = screen.getByRole('slider');
      placeCanvas(waveformContainer, 100, 400);

      // Near left edge (x = 5 px) -> clamped to >= 30 px and placed outside the clipped wave
      fireEvent.pointerMove(waveformContainer, { clientX: 105, pointerId: 1 });
      const tip = screen.getByText('0:01');
      expect(waveformContainer.contains(tip)).toBe(false);
      expect(tip.style.display).toBe('block');
      expect(tip.style.left).toBe('30px');

      // Near right edge (x = 395 px) -> clamped to <= 370 px
      fireEvent.pointerMove(waveformContainer, { clientX: 495, pointerId: 1 });
      expect(tip.textContent).toBe('1:38');
      expect(tip.style.left).toBe('370px');

      // Pointer leave clears and hides the tooltip
      fireEvent.pointerLeave(waveformContainer);
      expect(tip.style.display).toBe('none');
      expect(screen.queryByText('1:38')).toBeNull();

      // Pointer cancel also clears and hides the tooltip
      fireEvent.pointerMove(waveformContainer, { clientX: 300, pointerId: 1 });
      expect(screen.getByText('0:50')).toBeTruthy();
      fireEvent.pointerCancel(waveformContainer, { pointerId: 1 });
      expect(tip.style.display).toBe('none');
    });

    it('redraws mirror waveform and hover line on fractional DPR without reallocating the canvas buffer', () => {
      const canvasMock = installCanvasMock({ width: 400, height: 66 });
      const raf = installFakeRaf();
      canvasMock.setDpr(1.5);

      try {
        const { container } = render(<WaveformCanvas {...baseProps} durationMs={120_000} positionMs={60_000} />);
        const waveformContainer = screen.getByRole('slider');
        const canvas = container.querySelector('canvas')!;
        placeCanvas(waveformContainer, 0, 400, 66);

        raf.step();
        const initialWidthSets = canvasMock.widthAssignments();
        const initialHeightSets = canvasMock.heightAssignments();
        // Rounded backing size (400×66 at 1.5×), not a per-frame truncated reallocation.
        expect(canvas.width).toBe(600);
        expect(canvas.height).toBe(99);

        canvasMock.calls.length = 0;
        fireEvent.pointerMove(waveformContainer, { clientX: 200, pointerId: 1 });
        expect(screen.getByText('1:00')).toBeTruthy();
        raf.step();

        expect(canvasMock.calls).toContain('setLineDash');
        expect(canvasMock.widthAssignments()).toBe(initialWidthSets);
        expect(canvasMock.heightAssignments()).toBe(initialHeightSets);
      } finally {
        raf.restore();
        canvasMock.restore();
      }
    });

    it('renders the wave body once and only blits the cached layers on progress ticks', () => {
      const canvasMock = installCanvasMock({ width: 400, height: 66 });
      const raf = installFakeRaf();
      try {
        saveStyle('smooth');
        const { rerender } = render(<WaveformCanvas {...baseProps} durationMs={120_000} positionMs={12_000} />);
        raf.step();
        expect(canvasMock.calls).toContain('bezierCurveTo');
        const layerAllocations = canvasMock.widthAssignments();

        canvasMock.calls.length = 0;
        rerender(<WaveformCanvas {...baseProps} durationMs={120_000} positionMs={13_200} />);
        raf.step();

        expect(canvasMock.calls).toContain('drawImage');
        expect(canvasMock.calls).not.toContain('bezierCurveTo');
        expect(canvasMock.widthAssignments()).toBe(layerAllocations);
      } finally {
        raf.restore();
        canvasMock.restore();
      }
    });

    it('follows playback without its parent rendering', () => {
      const canvasMock = installCanvasMock({ width: 400, height: 66 });
      const raf = installFakeRaf();
      const parentRendered = vi.fn();
      const Parent = () => {
        parentRendered();
        return <WaveformCanvas {...baseProps} durationMs={120_000} />;
      };
      try {
        render(<Parent />);
        raf.step();
        canvasMock.calls.length = 0;

        act(() => livePlayback.publish({ positionMs: 60000 }));
        raf.step();

        expect(canvasMock.calls).toContain('drawImage');
        expect(screen.getByRole('slider').getAttribute('aria-valuenow')).toBe('60');
        expect(parentRendered).toHaveBeenCalledTimes(1);
      } finally {
        act(() => livePlayback.reset());
        raf.restore();
        canvasMock.restore();
      }
    });

    it('re-renders the cached layers when the theme rewrites the root colour variables', async () => {
      const canvasMock = installCanvasMock({ width: 400, height: 66 });
      const raf = installFakeRaf();
      try {
        saveStyle('smooth');
        render(<WaveformCanvas {...baseProps} positionMs={10_000} />);
        raf.step();
        canvasMock.calls.length = 0;

        document.documentElement.style.setProperty('--accent-pink', '#00ff00');
        await Promise.resolve();
        raf.step();

        expect(canvasMock.calls).toContain('bezierCurveTo');
      } finally {
        document.documentElement.style.removeProperty('--accent-pink');
        raf.restore();
        canvasMock.restore();
      }
    });

    describe('loading blink', () => {
      const loadingProps = { ...baseProps, peaks: [], isLoading: true, positionMs: 30_000 };

      it('keeps animating while the track is being analysed and marks the wave busy', () => {
        const canvasMock = installCanvasMock({ width: 400, height: 66 });
        const raf = installFakeRaf();
        try {
          render(<WaveformCanvas {...loadingProps} />);
          for (let i = 0; i < 5; i++) raf.step(50);
          expect(raf.pending()).toBeGreaterThan(0);
          expect(screen.getByRole('slider').getAttribute('aria-busy')).toBe('true');
        } finally {
          raf.restore();
          canvasMock.restore();
        }
      });

      it('goes back to sleep once the waveform has loaded', () => {
        const canvasMock = installCanvasMock({ width: 400, height: 66 });
        const raf = installFakeRaf();
        try {
          const { rerender } = render(<WaveformCanvas {...loadingProps} />);
          raf.step(50);
          rerender(<WaveformCanvas {...loadingProps} peaks={baseProps.peaks} isLoading={false} />);
          for (let i = 0; i < 5; i++) raf.step(50);
          expect(raf.pending()).toBe(0);
          expect(screen.getByRole('slider').getAttribute('aria-busy')).toBe('false');
        } finally {
          raf.restore();
          canvasMock.restore();
        }
      });

      it('does not animate with reduced motion, but still draws the baseline once', () => {
        const canvasMock = installCanvasMock({ width: 400, height: 66 });
        const raf = installFakeRaf();
        vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
        try {
          render(<WaveformCanvas {...loadingProps} />);
          for (let i = 0; i < 5; i++) raf.step(50);
          expect(canvasMock.calls).toContain('fill');
          expect(raf.pending()).toBe(0);
        } finally {
          raf.restore();
          canvasMock.restore();
        }
      });
    });
  });
});

describe('WaveformCanvas shared style', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => cleanup());

  it('keeps the style switches of the player and Full Screen in step', () => {
    const player = render(<WaveformStyleSwitch loc={loc} />);
    const fullScreen = render(<WaveformStyleSwitch loc={loc} />);
    const selected = (title: string) => within(fullScreen.container).getByTitle(title).getAttribute('aria-selected');
    // Mirror Spectrum is the default.
    expect(selected('Mirror Spectrum')).toBe('true');

    fireEvent.click(within(player.container).getByTitle('Cyber Bars'));

    expect(selected('Cyber Bars')).toBe('true');
    expect(selected('Mirror Spectrum')).toBe('false');
    expect(localStorage.getItem('auralune_waveform_style')).toBe('bars');
  });

  it('aligns seek and hover coordinates under 110% CSS zoom', () => {
    document.documentElement.style.zoom = '1.1';
    try {
      const onSeekCommit = vi.fn();
      const { container } = render(<WaveformCanvas {...baseProps} durationMs={180_000} onSeekCommit={onSeekCommit} />);
      const canvas = container.querySelector('canvas')!;
      Object.defineProperty(canvas, 'clientWidth', { value: 800, configurable: true });
      Object.defineProperty(canvas, 'clientHeight', { value: 64, configurable: true });
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue(new DOMRect(220, 100, 880, 70.4));

      const waveformContainer = screen.getByRole('slider');
      // Midpoint in viewport coordinates: 220 + 880 * 0.5 = 660
      fireEvent.pointerMove(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      const tooltip = container.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(tooltip.style.left).toBe('400px');

      fireEvent.pointerDown(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      fireEvent.pointerUp(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(90_000);
    } finally {
      document.documentElement.style.zoom = '';
    }
  });
});
