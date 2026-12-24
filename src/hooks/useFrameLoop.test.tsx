import { describe, it, expect, afterEach, vi } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';
import { useFrameLoop, type FrameLoopOptions } from './useFrameLoop';
import { setFreezesInBackground, setHostActivity } from '../state/windowActivity';
import { installFakeRaf, type FakeRaf } from '../test/canvasMock';

let raf: FakeRaf;

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  raf?.restore();
  setHidden(false);
});

describe('useFrameLoop', () => {
  it('calls onFrame every animation frame with a clamped dt (0 on the first frame)', () => {
    raf = installFakeRaf();
    const onFrame = vi.fn();
    renderHook(() => useFrameLoop(onFrame));

    raf.step(16);
    raf.step(16);
    raf.step(500);
    const dts = onFrame.mock.calls.map(([f]) => f.dt);
    expect(dts[0]).toBe(0);
    expect(dts[1]).toBeCloseTo(0.016, 3);
    expect(dts[2]).toBe(0.1); // capped at 100 ms after a long pause
  });

  it('sleeps when onFrame returns false and resumes on wake()', () => {
    raf = installFakeRaf();
    const onFrame = vi.fn(() => false as const);
    const { result } = renderHook(() => useFrameLoop(onFrame));

    raf.step();
    expect(onFrame).toHaveBeenCalledTimes(1);
    expect(raf.pending()).toBe(0);

    act(() => result.current.wake());
    expect(raf.pending()).toBe(1);
    raf.step();
    expect(onFrame).toHaveBeenCalledTimes(2);
  });

  it('does not restart the loop when the callback identity changes, and uses the latest callback', () => {
    raf = installFakeRaf();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ cb }) => useFrameLoop(cb), { initialProps: { cb: first } });
    raf.step();
    expect(raf.pending()).toBe(1);

    rerender({ cb: second });
    expect(raf.pending()).toBe(1); // still one scheduled frame: no restart
    raf.step();
    expect(second).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledTimes(1);
  });

  it('pauses while the tab is hidden and resumes when visible again', () => {
    raf = installFakeRaf();
    const onFrame = vi.fn();
    renderHook(() => useFrameLoop(onFrame));
    raf.step();

    act(() => setHidden(true));
    expect(raf.pending()).toBe(0);
    act(() => setHidden(false));
    expect(raf.pending()).toBe(1);
  });

  it('stops while inactive and restarts when active again', () => {
    raf = installFakeRaf();
    const onFrame = vi.fn();
    const { rerender } = renderHook(({ active }) => useFrameLoop(onFrame, { active }), {
      initialProps: { active: true },
    });
    raf.step();
    rerender({ active: false });
    expect(raf.pending()).toBe(0);
    rerender({ active: true });
    expect(raf.pending()).toBe(1);
  });

  it('caps the frame rate with maxFps', () => {
    raf = installFakeRaf();
    const onFrame = vi.fn();
    renderHook(() => useFrameLoop(onFrame, { maxFps: 30 }));
    for (let i = 0; i < 10; i++) raf.step(16.7); // ~60 Hz
    // with a 30 fps cap, about half as many calls
    expect(onFrame.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(onFrame.mock.calls.length).toBeLessThanOrEqual(6);
  });

  it.each([60, 75, 90, 144, 165])('reaches a 60 fps cap on a %i Hz screen', (hz) => {
    raf = installFakeRaf();
    const onFrame = vi.fn();
    renderHook(() => useFrameLoop(onFrame, { maxFps: 60 }));
    for (let i = 0; i < hz * 2; i++) raf.step(1000 / hz);
    expect(onFrame.mock.calls.length).toBeGreaterThanOrEqual(118);
    expect(onFrame.mock.calls.length).toBeLessThanOrEqual(122);
    const total = onFrame.mock.calls.reduce((sum, [f]) => sum + f.dt, 0);
    expect(total).toBeCloseTo(2, 1); // dt is still the real time between frames
  });

  describe('in the background', () => {
    /** Lets `ms` pass on a 100 Hz screen. */
    const pass = (ms: number) => {
      for (let i = 0; i < ms / 10; i++) {
        vi.advanceTimersByTime(10);
        raf.step(10);
      }
    };
    const setUp = (options: FrameLoopOptions) => {
      vi.useFakeTimers();
      raf = installFakeRaf();
      const onFrame = vi.fn();
      const { result } = renderHook(() => useFrameLoop(onFrame, options));
      act(() => setHostActivity('background'));
      return { onFrame, result };
    };

    it('draws about 15 frames per second and leaves the screen refresh alone in between', () => {
      const { onFrame } = setUp({ maxFps: 60 });
      raf.step(10);
      expect(raf.pending()).toBe(0);
      pass(2000);
      expect(onFrame.mock.calls.length).toBeGreaterThanOrEqual(28);
      expect(onFrame.mock.calls.length).toBeLessThanOrEqual(32);
      expect(onFrame.mock.lastCall?.[0].dt).toBeGreaterThan(0.05);
    });

    it('is back at full speed with the next screen refresh', () => {
      const { onFrame } = setUp({});
      raf.step(10);
      act(() => setHostActivity('active'));
      onFrame.mockClear();
      pass(100);
      expect(onFrame).toHaveBeenCalledTimes(10);
    });

    it('holds the last frame when it should freeze', () => {
      const { onFrame, result } = setUp({ inBackground: 'freeze' });
      act(() => result.current.wake());
      pass(200);
      expect(onFrame).not.toHaveBeenCalled();
      act(() => setHostActivity('active'));
      pass(100);
      expect(onFrame).toHaveBeenCalledTimes(10);
    });

    it('keeps its speed when live, but rests in a hidden window', () => {
      const { onFrame } = setUp({ inBackground: 'live' });
      pass(100);
      expect(onFrame).toHaveBeenCalledTimes(10);
      act(() => setHostActivity('hidden'));
      pass(100);
      expect(onFrame).toHaveBeenCalledTimes(10);
    });

    it('freezes the slow loops when the user chose that, but not the live ones', () => {
      setFreezesInBackground(true);
      const { onFrame, result } = setUp({});
      const live = vi.fn();
      renderHook(() => useFrameLoop(live, { inBackground: 'live' }));
      pass(100);
      expect(onFrame).not.toHaveBeenCalled();
      expect(live).toHaveBeenCalledTimes(10);
      // A resized canvas is empty: one frame fills it again.
      act(() => result.current.redraw());
      pass(100);
      expect(onFrame).toHaveBeenCalledTimes(1);
      act(() => setHostActivity('hidden'));
      act(() => result.current.redraw());
      expect(raf.pending()).toBe(0);
    });

    it('draws a lost picture again without the wait', () => {
      const { onFrame, result } = setUp({});
      raf.step(10);
      act(() => result.current.redraw());
      raf.step(10);
      expect(onFrame).toHaveBeenCalledTimes(2);
      expect(onFrame.mock.lastCall?.[0].dt).toBeCloseTo(0.01, 3); // the motion goes on
    });
  });

  it('pauses when the target element is reported invisible by IntersectionObserver', () => {
    raf = installFakeRaf();
    let trigger: (visible: boolean) => void = () => {};
    class FakeIO {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        trigger = (visible) => cb([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIO);
    const el = document.createElement('div');
    const target = { current: el };
    renderHook(() => useFrameLoop(() => {}, { target }));

    expect(raf.pending()).toBe(1);
    act(() => trigger(false));
    expect(raf.pending()).toBe(0);
    act(() => trigger(true));
    expect(raf.pending()).toBe(1);
  });
});
