// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerVisualizer } from './PlayerVisualizer';
import { VISUALIZER_MODES } from '../../../components/player/spectrum/modeRegistry';
import { getTranslations } from '../../../i18n';
import { installCanvasMock, type CanvasMock } from '../../../test/canvasMock';

const loc = getTranslations('en');
const names = loc.dsp.visualizerModes;
let canvas: CanvasMock;

beforeEach(() => {
  localStorage.clear();
  canvas = installCanvasMock();
});
afterEach(() => {
  cleanup();
  canvas.restore();
});

const mount = () => render(<PlayerVisualizer loc={loc} language="en" isPlaying={false} isLarge={false} onToggleLarge={vi.fn()} />);
const saved = () => localStorage.getItem('auralune_visualizer_mode');

describe('PlayerVisualizer', () => {
  it('shows the next visualizer on click', () => {
    mount();
    fireEvent.click(screen.getByRole('button', { name: `${names[VISUALIZER_MODES[0]]}. ${loc.shortcuts.nextVisualizer}` }));
    expect(saved()).toBe(VISUALIZER_MODES[1]);
  });

  it('lists every visualizer in the gallery, starting at the current one', () => {
    localStorage.setItem('auralune_visualizer_mode', 'great_wave');
    mount();
    fireEvent.click(screen.getByRole('button', { name: names.great_wave }));

    const radios = screen.getAllByRole('radio');
    expect(radios.map((el) => el.textContent)).toEqual(VISUALIZER_MODES.map((m) => names[m]));
    expect(document.activeElement).toBe(screen.getByRole('radio', { checked: true }));

    // Arrow keys compare without choosing; a click chooses and closes.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' });
    expect(document.activeElement?.textContent).toBe(names.ferrofluid);
    expect(saved()).toBe('great_wave');
    fireEvent.click(screen.getByRole('radio', { name: names.ferrofluid }));
    expect(saved()).toBe('ferrofluid');
    expect(screen.queryByRole('radiogroup')).toBeNull();
  });
});
