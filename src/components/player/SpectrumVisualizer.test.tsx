import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { render, cleanup, act, createEvent, fireEvent, within } from '@testing-library/react';
import { SPILL_TOP, SPILL_X, SpectrumVisualizer } from './SpectrumVisualizer';
import { livePlayback } from '../../state/livePlayback';
import { getTranslations } from '../../i18n';
import { VISUALIZER_MODES } from './spectrum';
import { installCanvasMock, installFakeRaf, type CanvasMock, type FakeRaf } from '../../test/canvasMock';

const names = getTranslations('en').dsp.visualizerModes;
const menuButton = (root: HTMLElement) => root.querySelector('button[aria-haspopup="menu"]') as HTMLElement;
const modeLabel = (root: HTMLElement) => menuButton(root).textContent;

let raf: FakeRaf;
let canvas: CanvasMock;

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  canvas?.restore();
  raf?.restore();
});

function mount(props: { isPlaying: boolean; spectrum?: number[] }, css = { width: 321, height: 89 }, dpr = 1.5) {
  raf = installFakeRaf();
  canvas = installCanvasMock(css);
  canvas.setDpr(dpr);
  return render(<SpectrumVisualizer isPlaying={props.isPlaying} spectrum={props.spectrum ?? []} />);
}

describe('SpectrumVisualizer', () => {
  it('restores a saved mode', () => {
    localStorage.setItem('auralune_visualizer_mode', 'wave');
    const { container } = mount({ isPlaying: false });
    expect(modeLabel(container)).toBe(names.wave);
  });

  it('migrates a legacy saved mode (lissajous → stereo_split)', () => {
    localStorage.setItem('auralune_visualizer_mode', 'lissajous');
    const { container } = mount({ isPlaying: false });
    expect(modeLabel(container)).toBe(names.stereo_split);
  });

  it('falls back to bars for an unknown saved mode', () => {
    localStorage.setItem('auralune_visualizer_mode', 'bogus');
    const { container } = mount({ isPlaying: false });
    expect(modeLabel(container)).toBe(names.bars);
  });

  it('cycles through every mode on click, persists the choice and wraps around', () => {
    const { container } = mount({ isPlaying: false });
    const wrapper = container.firstElementChild as HTMLElement;
    const order = [...VISUALIZER_MODES.slice(1), VISUALIZER_MODES[0]];
    for (const expected of order) {
      fireEvent.click(wrapper);
      expect(modeLabel(container)).toBe(names[expected]);
      expect(localStorage.getItem('auralune_visualizer_mode')).toBe(expected);
    }
  });

  it('lets clicks pass through the oversized canvas so sparks can fly out without stealing input', () => {
    const { container } = mount({ isPlaying: false });
    const el = container.querySelector('canvas') as HTMLCanvasElement;
    expect(el.className).toContain('pointer-events-none');
    expect(el.style.top).toBe(`-${SPILL_TOP}px`);
    expect(el.style.left).toBe(`-${SPILL_X}px`);
    // A canvas does not stretch between left/right like a div, so it needs an explicit size
    expect(el.style.width).toBe(`calc(100% + ${2 * SPILL_X}px)`);
    expect(el.style.height).toBe(`calc(100% + ${SPILL_TOP}px)`);
    fireEvent.click(container.firstElementChild as HTMLElement);
    expect(modeLabel(container)).toBe(names[VISUALIZER_MODES[1]]);
  });

  it('opens the mode menu from the corner button without cycling', () => {
    const { container, getByRole } = mount({ isPlaying: false });
    fireEvent.click(menuButton(container));
    expect(getByRole('menu')).toBeTruthy();
    expect(modeLabel(container)).toBe(names.bars);
    expect(localStorage.getItem('auralune_visualizer_mode')).toBeNull();
    const items = within(getByRole('menu')).getAllByRole('menuitemradio');
    expect(items.map((i) => i.textContent)).toEqual(VISUALIZER_MODES.map((m) => names[m]));
    expect(items[0].getAttribute('aria-checked')).toBe('true');
  });

  it('opens the mode menu on right-click', () => {
    const { container, getByRole } = mount({ isPlaying: false });
    const event = createEvent.contextMenu(container.firstElementChild as HTMLElement);
    fireEvent(container.firstElementChild as HTMLElement, event);
    expect(event.defaultPrevented).toBe(true);
    expect(getByRole('menu')).toBeTruthy();
    expect(modeLabel(container)).toBe(names.bars);
  });

  it('sets, persists and closes when a mode is picked from the menu', () => {
    const { container, getByRole, queryByRole } = mount({ isPlaying: false });
    fireEvent.click(menuButton(container));
    const last = VISUALIZER_MODES[VISUALIZER_MODES.length - 1];
    fireEvent.click(within(getByRole('menu')).getByText(names[last]));
    expect(modeLabel(container)).toBe(names[last]);
    expect(localStorage.getItem('auralune_visualizer_mode')).toBe(last);
    expect(queryByRole('menu')).toBeNull();
  });

  it('sleeps when paused and settled, and wakes when playback starts', () => {
    const view = mount({ isPlaying: false });
    for (let i = 0; i < 5 && raf.pending() > 0; i++) raf.step();
    expect(raf.pending()).toBe(0);

    view.rerender(<SpectrumVisualizer isPlaying spectrum={Array(64).fill(0.5)} />);
    expect(raf.pending()).toBe(1);
  });

  it('keeps one loop and does not reallocate the buffer across live spectrum updates at fractional DPR', () => {
    const view = mount({ isPlaying: true, spectrum: Array(64).fill(0.4) });
    for (let i = 0; i < 5; i++) raf.step();
    const widthSets = canvas.widthAssignments();
    const heightSets = canvas.heightAssignments();

    for (let i = 0; i < 20; i++) {
      act(() => livePlayback.publish({ positionMs: i * 100, spectrum: Array(64).fill(0.2 + (i % 5) * 0.1) }));
      view.rerender(<SpectrumVisualizer isPlaying spectrum={Array(64).fill(0.3)} />);
      raf.step();
      expect(raf.pending()).toBe(1);
    }
    expect(canvas.widthAssignments()).toBe(widthSets);
    expect(canvas.heightAssignments()).toBe(heightSets);
  });

  it('renders at the device pixel ratio (sharp on HiDPI) while drawing in CSS pixels', () => {
    mount({ isPlaying: true, spectrum: Array(64).fill(0.4) }, { width: 321, height: 89 }, 2);
    raf.step();
    const el = document.querySelector('canvas') as HTMLCanvasElement;
    expect(el.width).toBe(642);
    expect(el.height).toBe(178);
  });

  it('draws nothing while hidden without size (display:none) and does not spin', () => {
    mount({ isPlaying: true, spectrum: Array(64).fill(0.4) }, { width: 0, height: 0 });
    raf.step();
    expect(raf.pending()).toBe(0);
  });
});

describe('SpectrumVisualizer shared mode', () => {
  it('keeps every mounted visualizer on the same mode (player, BigScreen, DSP studio)', () => {
    raf = installFakeRaf();
    canvas = installCanvasMock({ width: 321, height: 89 });
    const player = render(<SpectrumVisualizer isPlaying={false} spectrum={[]} />);
    const bigScreen = render(<SpectrumVisualizer isPlaying={false} spectrum={[]} />);

    fireEvent.click(player.container.firstElementChild as HTMLElement);

    expect(modeLabel(player.container)).toBe(names[VISUALIZER_MODES[1]]);
    expect(modeLabel(bigScreen.container)).toBe(names[VISUALIZER_MODES[1]]);

    // ...and the other way round
    fireEvent.click(bigScreen.container.firstElementChild as HTMLElement);
    expect(modeLabel(player.container)).toBe(names[VISUALIZER_MODES[2]]);
  });
});
