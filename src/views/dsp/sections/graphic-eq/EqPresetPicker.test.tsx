import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { EqPresetPicker } from './EqPresetPicker';
import { getTranslations } from '../../../../i18n';
import type { EqualizerPreset } from '../../../../types/equalizer';

afterEach(cleanup);

const loc = getTranslations('en');
const BANDS = Array(10).fill(0);

const PRESETS: EqualizerPreset[] = [
  { id: 'flat', name: 'Flat', category: 'basic', bands: BANDS },
  { id: 'bass-boost', name: 'Bass Boost', category: 'basic', bands: [6, 5, 4, 2, 0.5, 0, 0, 0, 0, 0] },
  { id: 'rock', name: 'Rock', category: 'genre', bands: [4.5, 3.5, 2, 0.5, -0.5, 1, 2.5, 3.5, 4, 3.5] },
  { id: 'autoeq:HD 600', name: '🎧 HD 600 (AutoEQ)', category: 'autoeq', bands: [6.9, 3.3, -1.1, -1.6, 0.6, -0.8, 0.1, -1, 3.9, -6.5] },
];

function setup(selectedId: string, onSelect = vi.fn()) {
  render(<EqPresetPicker loc={loc} presets={PRESETS} selectedId={selectedId} currentBands={BANDS} onSelect={onSelect} />);
  return { onSelect, trigger: screen.getByRole('button', { name: new RegExp(`^${loc.dsp.eqPresets}:`) }) };
}

describe('EqPresetPicker', () => {
  it('shows the active preset on the trigger and keeps the gallery closed', () => {
    const { trigger } = setup('flat');
    expect(trigger.textContent).toContain('Flat');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByTestId('eq-preset-gallery')).toBeNull();
  });

  it('opens a gallery with one section per category, each preset with a curve thumbnail', () => {
    const { trigger } = setup('flat');
    fireEvent.click(trigger);

    const gallery = screen.getByTestId('eq-preset-gallery');
    expect(within(gallery).getByRole('region', { name: loc.dsp.eqPresetCategory.basic })).toBeTruthy();
    expect(within(gallery).getByRole('region', { name: loc.dsp.eqPresetCategory.genre })).toBeTruthy();
    expect(within(gallery).getByRole('region', { name: loc.dsp.eqPresetCategory.autoeq })).toBeTruthy();
    expect(within(gallery).getAllByTestId('eq-mini-curve')).toHaveLength(PRESETS.length);
  });

  it('marks the active preset as pressed', () => {
    const { trigger } = setup('rock');
    fireEvent.click(trigger);
    const rock = screen.getByRole('button', { name: 'Rock' });
    expect(rock.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Bass Boost' }).getAttribute('aria-pressed')).toBe('false');
  });

  it('selects a preset on click and closes the gallery', () => {
    const { trigger, onSelect } = setup('flat');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Bass Boost' }));
    expect(onSelect).toHaveBeenCalledWith('bass-boost');
    expect(screen.queryByTestId('eq-preset-gallery')).toBeNull();
  });

  it('shows a pressed "Custom" card for hand-adjusted bands', () => {
    const { trigger, onSelect } = setup('custom');
    expect(trigger.textContent).toContain(loc.dsp.eqPreset.custom);
    fireEvent.click(trigger);
    const custom = screen.getByRole('button', { name: loc.dsp.eqPreset.custom });
    expect(custom.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(custom);
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByTestId('eq-preset-gallery')).toBeNull();
  });

  it('lists an applied AutoEQ profile under its own section', () => {
    const { trigger, onSelect } = setup('autoeq:HD 600');
    expect(trigger.textContent).toContain('HD 600');
    fireEvent.click(trigger);
    const section = screen.getByRole('region', { name: loc.dsp.eqPresetCategory.autoeq });
    fireEvent.click(within(section).getByRole('button', { name: /HD 600/ }));
    expect(onSelect).toHaveBeenCalledWith('autoeq:HD 600');
  });
});
