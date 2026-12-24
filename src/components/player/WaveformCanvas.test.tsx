import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import { WaveformCanvas } from './WaveformCanvas';
import { installCanvasMock, installFakeRaf } from '../../test/canvasMock';
import { livePlayback } from '../../state/livePlayback';
import React, { act } from "react";

describe('WaveformCanvas Component', () => {
  // A style picked in one test is saved, so every test starts from empty storage.
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const dummyPeaks = [10, 30, 60, 90, 40, 20, 80, 50];

  it('handles drag-to-seek with onSeekPreview and onSeekCommit', () => {
    const handleSeek = vi.fn();
    const handleSeekPreview = vi.fn();
    const handleSeekCommit = vi.fn();

    const { container } = render(
      <WaveformCanvas
        peaks={dummyPeaks}
        progress={10}
        durationMs={100000}
        positionMs={10000}
        currentLang="en"
        onSeek={handleSeek}
        onSeekPreview={handleSeekPreview}
        onSeekCommit={handleSeekCommit}
      />
    );

    const waveformContainer = container.querySelector('.waveform-container') as HTMLDivElement;
    expect(waveformContainer).toBeTruthy();

    // Mock getBoundingClientRect
    vi.spyOn(waveformContainer, 'getBoundingClientRect').mockReturnValue({
      left: 100,
      top: 50,
      width: 400,
      height: 64,
      right: 500,
      bottom: 114,
      x: 100,
      y: 50,
      toJSON: () => {},
    });

    // 1. Pointer Down at 200px (which is x=100 relative, 100/400 = 25%)
    fireEvent.pointerDown(waveformContainer, { clientX: 200, button: 0, pointerId: 1 });
    expect(handleSeekPreview).toHaveBeenCalledWith(0.25);
    expect(handleSeekCommit).not.toHaveBeenCalled();

    // 2. Dragging Pointer Move to 300px (x=200 relative, 200/400 = 50%)
    fireEvent.pointerMove(waveformContainer, { clientX: 300, pointerId: 1 });
    expect(handleSeekPreview).toHaveBeenCalledWith(0.5);
    expect(handleSeekCommit).not.toHaveBeenCalled();

    // 3. Pointer Up (Release mouse button) at 340px (x=240 relative, 240/400 = 60%)
    fireEvent.pointerUp(waveformContainer, { clientX: 340, pointerId: 1 });
    expect(handleSeekCommit).toHaveBeenCalledWith(0.6);
  });

  it('calls onSeek on mouse release when onSeekCommit is not provided', () => {
    const handleSeek = vi.fn();

    const { container } = render(
      <WaveformCanvas
        peaks={dummyPeaks}
        progress={10}
        durationMs={100000}
        positionMs={10000}
        currentLang="en"
        onSeek={handleSeek}
      />
    );

    const waveformContainer = container.querySelector('.waveform-container') as HTMLDivElement;
    expect(waveformContainer).toBeTruthy();

    vi.spyOn(waveformContainer, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      top: 0,
      width: 200,
      height: 64,
      right: 200,
      bottom: 64,
      x: 0,
      y: 0,
      toJSON: () => {},
    });

    // Pointer down at 50px (25%)
    fireEvent.pointerDown(waveformContainer, { clientX: 50, button: 0, pointerId: 1 });
    // Drag to 150px (75%)
    fireEvent.pointerMove(waveformContainer, { clientX: 150, pointerId: 1 });
    expect(handleSeek).not.toHaveBeenCalled();

    // Release mouse at 150px
    fireEvent.pointerUp(waveformContainer, { clientX: 150, pointerId: 1 });
    expect(handleSeek).toHaveBeenCalledWith(0.75);
  });
  describe('scrolling DJ wave', () => {
    // 16 s fill the 400 px => 100 px are 4 s, 2% of the 200 s track
    const manyPeaks = Array.from({ length: 480 }, (_, i) => 20 + (i % 60));

    function setup(overrides: Partial<React.ComponentProps<typeof WaveformCanvas>> = {}) {
      const onSeekPreview = vi.fn();
      const onSeekCommit = vi.fn();
      const element = (props: Partial<React.ComponentProps<typeof WaveformCanvas>>) => (
        <WaveformCanvas
          peaks={manyPeaks}
          progress={50}
          durationMs={200000}
          positionMs={100000}
          currentLang="en"
          initialStyle="scrolling"
          onSeekPreview={onSeekPreview}
          onSeekCommit={onSeekCommit}
          {...props}
        />
      );
      const view = render(element(overrides));
      const el = view.container.querySelector('.waveform-container') as HTMLDivElement;
      vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
        left: 100, top: 0, width: 400, height: 64, right: 500, bottom: 64, x: 100, y: 0, toJSON: () => {},
      });
      const rerender = (props: Partial<React.ComponentProps<typeof WaveformCanvas>>) =>
        view.rerender(element({ ...overrides, ...props }));
      return { el, onSeekPreview, onSeekCommit, rerender, unmount: view.unmount };
    }

    it('drags the track under a fixed playhead instead of jumping to the pointer position', () => {
      const { el, onSeekPreview, onSeekCommit } = setup();

      // Pressing does not seek (the old version jumped to 25%)
      fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
      expect(onSeekPreview).not.toHaveBeenCalled();

      // Dragging left by 100 px moves the track forward by 4 s
      fireEvent.pointerMove(el, { clientX: 300, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(expect.closeTo(0.52, 6));
      expect(onSeekCommit).not.toHaveBeenCalled();

      fireEvent.pointerUp(el, { clientX: 300, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(expect.closeTo(0.52, 6));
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
      expect(onSeekPreview).toHaveBeenLastCalledWith(expect.closeTo(0.52, 6));

      // Closer: 8 s fill the width, so the same drag covers half the time
      expect(fireEvent.wheel(el, { deltaY: -100, ctrlKey: true })).toBe(false);
      dragLeft100();
      expect(onSeekPreview).toHaveBeenLastCalledWith(expect.closeTo(0.51, 6));
    });

    it('shows the whole track at full zoom, where a press seeks like in the other styles', () => {
      localStorage.setItem('auralune_waveform_zoom', 'full');
      const { el, onSeekPreview, onSeekCommit } = setup();
      expect(el.parentElement!.querySelector('[data-wave-overview]')).toBeNull();
      fireEvent.pointerDown(el, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(0.25);
      fireEvent.pointerUp(el, { clientX: 400, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledWith(0.75);
    });

    it('stays on the whole track when compact and keeps the saved zoom', () => {
      localStorage.setItem('auralune_waveform_zoom', '8');
      const { el, onSeekPreview } = setup({ compact: true });
      fireEvent.wheel(el, { deltaY: -100, ctrlKey: true });
      fireEvent.pointerDown(el, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(0.25);
      expect(localStorage.getItem('auralune_waveform_zoom')).toBe('8');
    });

    it('scrubs the whole track on the overview', () => {
      const { el, onSeekPreview, onSeekCommit } = setup();
      const overview = el.parentElement!.querySelector('[data-wave-overview]') as HTMLElement;
      vi.spyOn(overview, 'getBoundingClientRect').mockReturnValue({
        left: 100, top: 0, width: 400, height: 14, right: 500, bottom: 14, x: 100, y: 0, toJSON: () => {},
      });
      fireEvent.pointerDown(overview, { clientX: 200, button: 0, pointerId: 1 });
      expect(onSeekPreview).toHaveBeenLastCalledWith(0.25);
      fireEvent.pointerUp(overview, { clientX: 400, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(0.75);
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
      expect(onSeekCommit).toHaveBeenCalledWith(expect.closeTo(0.48, 6));
    });

    it('a click goes to the clicked moment', () => {
      const { el, onSeekPreview, onSeekCommit } = setup();
      // 100 px right of the needle (x = 300) is 4 s later
      fireEvent.pointerDown(el, { clientX: 400, button: 0, pointerId: 1 });
      fireEvent.pointerMove(el, { clientX: 401, pointerId: 1 }); // below the drag threshold
      fireEvent.pointerUp(el, { clientX: 400, pointerId: 1 });
      expect(onSeekPreview).not.toHaveBeenCalled();
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit).toHaveBeenCalledWith(expect.closeTo(0.52, 6));
    });

    it('clamps to the start and end of the track', () => {
      const { el, onSeekCommit } = setup();
      fireEvent.pointerDown(el, { clientX: 500, button: 0, pointerId: 1 });
      fireEvent.pointerMove(el, { clientX: 100, pointerId: 1 }); // -400 px => +16 s
      fireEvent.pointerMove(el, { clientX: -4000, pointerId: 1 }); // far to the left => 100%
      fireEvent.pointerUp(el, { clientX: -4000, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenLastCalledWith(1);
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
    function setup(overrides: Partial<React.ComponentProps<typeof WaveformCanvas>> = {}) {
      const handlers = { onSeekPreview: vi.fn(), onSeekCommit: vi.fn(), onSeekCancel: vi.fn() };
      render(
        <WaveformCanvas peaks={dummyPeaks} progress={50} durationMs={100_000} positionMs={50_000} currentLang="en" {...handlers} {...overrides} />,
      );
      const slider = screen.getByRole('slider', { name: 'Track position' });
      vi.spyOn(slider, 'getBoundingClientRect').mockReturnValue({
        left: 0, top: 0, width: 400, height: 64, right: 400, bottom: 64, x: 0, y: 0, toJSON: () => {},
      });
      return { slider, ...handlers };
    }

    it('tells its position and length', () => {
      const { slider } = setup();
      expect(slider.getAttribute('aria-valuenow')).toBe('50');
      expect(slider.getAttribute('aria-valuemax')).toBe('100');
      expect(slider.getAttribute('aria-valuetext')).toBe('0:50');
    });

    it.each([
      ['ArrowLeft', 0.45],
      ['ArrowRight', 0.55],
      ['PageDown', 0.2],
      ['PageUp', 0.8],
      ['Home', 0],
      ['End', 1],
    ])('%s seeks once and keeps the key from the app shortcuts', (key, expected) => {
      const appShortcut = vi.fn();
      window.addEventListener('keydown', appShortcut);
      try {
        const { slider, onSeekCommit } = setup();
        fireEvent.keyDown(slider, { key });
        expect(onSeekCommit).toHaveBeenCalledTimes(1);
        expect(onSeekCommit).toHaveBeenCalledWith(expect.closeTo(expected, 9));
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

    it.each(['mirror', 'scrolling'] as const)('%s: Escape gives a drag up without seeking', (initialStyle) => {
      const appShortcut = vi.fn();
      window.addEventListener('keydown', appShortcut);
      try {
        const { slider, onSeekCommit, onSeekCancel } = setup({ initialStyle });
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
      const { slider, onSeekPreview, onSeekCommit } = setup({ durationMs: 0, positionMs: 0, progress: 0 });
      fireEvent.pointerDown(slider, { clientX: 100, button: 0, pointerId: 1 });
      fireEvent.pointerUp(slider, { clientX: 100, pointerId: 1 });
      fireEvent.keyDown(slider, { key: 'End' });
      expect(onSeekPreview).not.toHaveBeenCalled();
      expect(onSeekCommit).not.toHaveBeenCalled();
      expect(slider.getAttribute('aria-disabled')).toBe('true');
    });
  });

  describe('hover tooltip & canvas rendering', () => {
    it('renders the hover tooltip outside .waveform-container, clamps near edges, and hides on leave/cancel', () => {
      const { container } = render(
        <WaveformCanvas
          peaks={dummyPeaks}
          progress={25}
          durationMs={100000}
          positionMs={25000}
          currentLang="en"
          initialStyle="mirror"
          onSeek={vi.fn()}
        />
      );

      const waveformContainer = container.querySelector('.waveform-container') as HTMLDivElement;
      vi.spyOn(waveformContainer, 'getBoundingClientRect').mockReturnValue({
        left: 100, top: 0, width: 400, height: 66, right: 500, bottom: 66, x: 100, y: 0, toJSON: () => {},
      });

      // Near left edge (x = 5 px) -> clamped to >= 30 px and placed outside .waveform-container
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
        const { container } = render(
          <WaveformCanvas
            peaks={dummyPeaks}
            progress={50}
            durationMs={120000}
            positionMs={60000}
            currentLang="en"
            initialStyle="mirror"
            onSeek={vi.fn()}
          />
        );

        const waveformContainer = container.querySelector('.waveform-container') as HTMLDivElement;
        const canvas = container.querySelector('canvas') as HTMLCanvasElement;
        vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
          left: 0, top: 0, width: 400, height: 66, right: 400, bottom: 66, x: 0, y: 0, toJSON: () => {},
        });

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
        const base = { peaks: dummyPeaks, durationMs: 120000, currentLang: 'en' as const, initialStyle: 'smooth' as const };
        const { rerender } = render(<WaveformCanvas {...base} progress={10} positionMs={12000} />);
        raf.step();
        expect(canvasMock.calls).toContain('bezierCurveTo');
        const layerAllocations = canvasMock.widthAssignments();

        canvasMock.calls.length = 0;
        rerender(<WaveformCanvas {...base} progress={11} positionMs={13200} />);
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
        return (
          <WaveformCanvas followLivePlayback peaks={dummyPeaks} progress={0} positionMs={0} durationMs={120000} currentLang="en" />
        );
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
        render(
          <WaveformCanvas
            peaks={dummyPeaks}
            progress={10}
            durationMs={120000}
            currentLang="en"
            initialStyle="smooth"
            colorPlayedStart="var(--accent-pink)"
          />,
        );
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
      const loadingProps = { peaks: [] as number[], isLoading: true, progress: 30, durationMs: 120000, currentLang: 'en' as const };

      it('keeps animating while the track is being analysed and marks the wave busy', () => {
        const canvasMock = installCanvasMock({ width: 400, height: 66 });
        const raf = installFakeRaf();
        try {
          const { container } = render(<WaveformCanvas {...loadingProps} />);
          for (let i = 0; i < 5; i++) raf.step(50);
          expect(raf.pending()).toBeGreaterThan(0);
          expect(container.querySelector('.waveform-container')?.getAttribute('aria-busy')).toBe('true');
        } finally {
          raf.restore();
          canvasMock.restore();
        }
      });

      it('goes back to sleep once the waveform has loaded', () => {
        const canvasMock = installCanvasMock({ width: 400, height: 66 });
        const raf = installFakeRaf();
        try {
          const { rerender, container } = render(<WaveformCanvas {...loadingProps} />);
          raf.step(50);
          rerender(<WaveformCanvas {...loadingProps} peaks={dummyPeaks} isLoading={false} />);
          for (let i = 0; i < 5; i++) raf.step(50);
          expect(raf.pending()).toBe(0);
          expect(container.querySelector('.waveform-container')?.getAttribute('aria-busy')).toBe('false');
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

  const props = { peaks: [10, 30, 60, 90], progress: 25, durationMs: 180000, positionMs: 45000, currentLang: 'en' as const };

  it('keeps the player and BigScreen waveforms on the same style', () => {
    const player = render(<WaveformCanvas {...props} />);
    const bigScreen = render(<WaveformCanvas {...props} />);
    const pressed = (view: ReturnType<typeof render>, title: string) =>
      within(view.container).getByTitle(title).getAttribute('aria-pressed');
    expect(pressed(bigScreen, 'Mirror Spectrum')).toBe('true');

    fireEvent.click(within(player.container).getByTitle('Cyber Bars'));

    expect(pressed(bigScreen, 'Cyber Bars')).toBe('true');
    expect(pressed(bigScreen, 'Mirror Spectrum')).toBe('false');
    expect(localStorage.getItem('auralune_waveform_style')).toBe('bars');
  });

  it('defaults to Mirror Spectrum and lists it first in the style picker', () => {
    const view = render(<WaveformCanvas {...props} />);
    const group = within(view.container).getByRole('group', { name: 'Waveform style' });
    const titles = within(group).getAllByRole('button').map((b) => b.getAttribute('title'));
    expect(titles[0]).toBe('Mirror Spectrum');
    expect(within(group).getByTitle('Mirror Spectrum').getAttribute('aria-pressed')).toBe('true');
  });

  it('uses initialStyle only as the default when nothing is saved', () => {
    const empty = render(<WaveformCanvas {...props} initialStyle="mirror" />);
    expect(within(empty.container).getByTitle('Mirror Spectrum').getAttribute('aria-pressed')).toBe('true');
    cleanup();

    localStorage.setItem('auralune_waveform_style', 'bars');
    const saved = render(<WaveformCanvas {...props} initialStyle="mirror" />);
    expect(within(saved.container).getByTitle('Cyber Bars').getAttribute('aria-pressed')).toBe('true');
  });

  it('aligns seek and hover coordinates under 110% CSS zoom', () => {
    document.documentElement.style.zoom = '1.1';
    try {
      const onSeekCommit = vi.fn();
      const { container } = render(
        <WaveformCanvas
          {...props}
          onSeekCommit={onSeekCommit}
        />,
      );
      const canvas = container.querySelector('canvas')!;
      Object.defineProperty(canvas, 'clientWidth', { value: 800, configurable: true });
      Object.defineProperty(canvas, 'clientHeight', { value: 64, configurable: true });
      vi.spyOn(canvas, 'getBoundingClientRect').mockReturnValue({
        left: 220,
        top: 100,
        right: 1100,
        bottom: 170.4,
        width: 880,
        height: 70.4,
        x: 220,
        y: 100,
        toJSON: () => {},
      });

      const waveformContainer = container.querySelector('.waveform-container') as HTMLElement;
      // Midpoint in viewport coordinates: 220 + 880 * 0.5 = 660
      fireEvent.pointerMove(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      const tooltip = container.querySelector('[aria-hidden="true"]') as HTMLElement;
      expect(tooltip.style.left).toBe('400px');

      fireEvent.pointerDown(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      fireEvent.pointerUp(waveformContainer, { clientX: 660, button: 0, pointerId: 1 });
      expect(onSeekCommit).toHaveBeenCalledTimes(1);
      expect(onSeekCommit.mock.calls[0][0]).toBeCloseTo(0.5, 5);
    } finally {
      document.documentElement.style.zoom = '';
    }
  });
});
