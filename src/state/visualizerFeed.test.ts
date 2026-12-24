import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { invokeMock } from '../test/ipcMock';
import { visualizerFrameBytes } from '../test/visualizerFrame';
import { BAND_COUNT } from '../utils/spectrumBands';
import { setFreezesInBackground, setHostActivity } from './windowActivity';
import { currentVisualizerFrame, receiveVisualizerFrame, stopStaleVisualizer, useVisualizerFeed } from './visualizerFeed';

const commands = () => invokeMock.mock.calls.map(([command]) => command);
/** Delivers a frame through the channel of the `index`-th start. */
const deliver = (index: number, bytes: ArrayBuffer) =>
  invokeMock.mock.calls.filter(([command]) => command === 'start_visualizer')[index][1].frames.onmessage(bytes);

const setHidden = (hidden: boolean) => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(hidden);
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};

afterEach(() => vi.restoreAllMocks());

describe('visualizer feed', () => {
  it('runs from the first consumer to the last', () => {
    const first = renderHook(() => useVisualizerFeed());
    const second = renderHook(() => useVisualizerFeed());
    expect(commands()).toEqual(['start_visualizer']);
    first.unmount();
    expect(commands()).toEqual(['start_visualizer']);
    second.unmount();
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer']);
  });

  it('pauses while the page is hidden', () => {
    const view = renderHook(() => useVisualizerFeed());
    setHidden(true);
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer']);
    setHidden(false);
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer', 'start_visualizer']);
    view.unmount();
  });

  it('pauses in a hidden window, but not in the background', () => {
    const view = renderHook(() => useVisualizerFeed());
    act(() => setHostActivity('background'));
    expect(commands()).toEqual(['start_visualizer']);
    act(() => setHostActivity('hidden'));
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer']);
    act(() => setHostActivity('active'));
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer', 'start_visualizer']);
    view.unmount();
  });

  it('stops for a frozen picture, which keeps its levels', () => {
    const view = renderHook(() => useVisualizerFeed());
    deliver(0, visualizerFrameBytes({ bands: 1 }));
    act(() => {
      setFreezesInBackground(true);
      setHostActivity('background');
    });
    expect(commands()).toEqual(['start_visualizer', 'stop_visualizer']);
    expect(currentVisualizerFrame().left[0]).toBe(1);
    view.unmount();
  });

  it('is silent after a stop, also when a late frame arrives', () => {
    const view = renderHook(() => useVisualizerFeed());
    deliver(0, visualizerFrameBytes({ bands: 1, peak: [1, 1], rms: [0.5, 0.5], loudness: [-9, -10], scope: [0.5, 0.5] }));
    expect(currentVisualizerFrame().left[0]).toBe(1);
    view.unmount();
    deliver(0, visualizerFrameBytes({ bands: 1 }));
    const { left, right, peak, rms, loudness, scope } = currentVisualizerFrame();
    expect([...left, ...right, ...peak, ...rms, ...scope.left, ...scope.right].every((v) => v === 0)).toBe(true);
    expect([...loudness]).toEqual([-Infinity, -Infinity]);
  });

  it('ends a stream left over from before a reload, but not a running one', () => {
    stopStaleVisualizer();
    expect(commands()).toEqual(['stop_visualizer']);
    const view = renderHook(() => useVisualizerFeed());
    stopStaleVisualizer();
    expect(commands()).toEqual(['stop_visualizer', 'start_visualizer']);
    view.unmount();
  });

  it('decodes levels and both channels', () => {
    const bytes = visualizerFrameBytes({ peak: [1, 2], rms: [0.25, 0.707], loudness: [-9.5, -Infinity], scope: [0.5, -0.25] });
    const bands = new Uint8Array(bytes, 18);
    bands[1] = 255;
    bands[BAND_COUNT] = 51;
    receiveVisualizerFrame(bytes);
    const { left, right, peak, rms, loudness, scope } = currentVisualizerFrame();
    expect([...loudness]).toEqual([-9.5, -Infinity]);
    expect(scope.left.every((v) => Math.abs(v - 0.5) < 1e-3)).toBe(true);
    expect(scope.right.every((v) => Math.abs(v + 0.25) < 3e-3)).toBe(true);
    expect(peak[0]).toBeCloseTo(1, 4);
    expect(peak[1]).toBe(2);
    expect(rms[0]).toBeCloseTo(0.25, 4);
    expect(rms[1]).toBeCloseTo(0.707, 4);
    expect([left[0], left[1], right[1]]).toEqual([0, 1, 0]);
    expect(right[0]).toBeCloseTo(0.2, 6);
    receiveVisualizerFrame(new ArrayBuffer(3));
    expect(left[1]).toBe(1);
  });

  it('keeps a peak for one more frame', () => {
    receiveVisualizerFrame(visualizerFrameBytes({ peak: [1, 0] }));
    receiveVisualizerFrame(visualizerFrameBytes());
    expect(currentVisualizerFrame().peak[0]).toBeCloseTo(1, 4);
    receiveVisualizerFrame(visualizerFrameBytes());
    expect(currentVisualizerFrame().peak[0]).toBe(0);
  });
});
