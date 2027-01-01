import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { AnimeAmbienceFX } from './AnimeAmbienceFX';
import { setHostActivity } from '../../state/windowActivity';
import { invokeMock } from '../../test/ipcMock';
import { installCanvasMock, installFakeRaf, type CanvasMock, type FakeRaf } from '../../test/canvasMock';

let raf: FakeRaf;
let canvas: CanvasMock;

beforeEach(() => {
  raf = installFakeRaf();
  canvas = installCanvasMock();
});

afterEach(() => {
  cleanup();
  raf.restore();
  canvas.restore();
});

const count = (name: string) => canvas.calls.filter((c) => c === name).length;

describe('AnimeAmbienceFX', () => {
  it('draws at most 30 frames per second on a fast display', () => {
    render(<AnimeAmbienceFX mode="snow" />);
    raf.step(16);
    const before = count('clearRect');
    // One second on a ~120 Hz display
    for (let i = 0; i < 120; i++) raf.step(8);
    const drawn = count('clearRect') - before;
    expect(drawn).toBeGreaterThan(20);
    expect(drawn).toBeLessThanOrEqual(31);
  });

  it('draws ember glows from cached sprites instead of a per-particle blur', () => {
    render(<AnimeAmbienceFX mode="embers" />);
    raf.step(34);
    const [drawImages, gradients] = [count('drawImage'), count('createRadialGradient')];
    for (let i = 0; i < 4; i++) raf.step(34);
    expect(count('drawImage')).toBeGreaterThan(drawImages);
    expect(count('createRadialGradient')).toBe(gradients);
  });

  it('renders nothing and keeps no loop running when off', () => {
    const { container } = render(<AnimeAmbienceFX mode="off" />);
    expect(container.querySelector('canvas')).toBeNull();
    raf.step(16);
    expect(raf.pending()).toBe(0);
  });

  it('stops the loop when switched off', () => {
    const { rerender } = render(<AnimeAmbienceFX mode="sakura" />);
    raf.step(34);
    expect(raf.pending()).toBe(1);
    rerender(<AnimeAmbienceFX mode="off" />);
    raf.step(34);
    expect(raf.pending()).toBe(0);
  });
});

describe('moving with the music', () => {
  const sent = () => invokeMock.mock.calls.map(([command]) => command).filter((command) => command.endsWith('_visualizer'));

  afterEach(() => {
    act(() => setHostActivity('active'));
    localStorage.clear();
  });

  it('does not analyse audio unless it is switched on and an effect is showing', () => {
    const { rerender } = render(<AnimeAmbienceFX mode="embers" />);
    raf.step(34);
    localStorage.setItem('auralune_ambience_reactive', 'true');
    rerender(<AnimeAmbienceFX mode="off" />);
    expect(sent()).toEqual([]);

    rerender(<AnimeAmbienceFX mode="embers" />);
    expect(sent()).toEqual(['start_visualizer']);
    rerender(<AnimeAmbienceFX mode="off" />);
    expect(sent()).toEqual(['start_visualizer', 'stop_visualizer']);
  });

  it('stops analysing while the picture stands still in the background', () => {
    localStorage.setItem('auralune_ambience_reactive', 'true');
    render(<AnimeAmbienceFX mode="embers" />);
    act(() => setHostActivity('background'));
    expect(sent()).toEqual(['start_visualizer', 'stop_visualizer']);
  });

  it('does not analyse audio with reduced motion', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    localStorage.setItem('auralune_ambience_reactive', 'true');
    render(<AnimeAmbienceFX mode="embers" />);
    expect(sent()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

it('draws fewer particles with light detail', () => {
  const drawnWith = (detail: string) => {
    localStorage.setItem('auralune_ambience_detail', detail);
    const view = render(<AnimeAmbienceFX mode="snow" />);
    raf.step(34);
    const before = count('drawImage');
    for (let i = 0; i < 10; i += 1) raf.step(34);
    view.unmount();
    return count('drawImage') - before;
  };
  const light = drawnWith('light');
  expect(light).toBeGreaterThan(0);
  expect(light).toBeLessThan(drawnWith('balanced') * 0.7);
  localStorage.clear();
});

describe('with reduced motion', () => {
  beforeEach(() => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows a still picture and draws it again after a resize', () => {
    render(<AnimeAmbienceFX mode="snow" />);
    const drawn = count('clearRect');
    expect(drawn).toBeGreaterThan(0);
    for (let i = 0; i < 5; i++) raf.step(34);
    expect(count('clearRect')).toBe(drawn);

    window.dispatchEvent(new Event('resize'));
    expect(count('clearRect')).toBe(drawn + 1);
  });
});
