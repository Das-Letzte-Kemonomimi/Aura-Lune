// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerDspMiniBar, type PlayerDspMiniBarProps } from './PlayerDspMiniBar';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';

function makeProps(overrides: Partial<PlayerDspMiniBarProps> = {}): PlayerDspMiniBarProps {
  return {
    loc: getTranslations('en'),
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      engine: 'RubberBand',
      pitch_semitones: 0,
      tempo_ratio: 1.0,
      capabilities: {
        engine: 'RubberBand',
        name: 'Rubber Band R3',
        min_pitch_semitones: -12,
        max_pitch_semitones: 12,
        min_tempo_ratio: 0.25,
        max_tempo_ratio: 3.0,
        supports_formants: true,
        description: 'Hi-Fi',
      },
    },
    handleEngineChange: vi.fn(),
    handlePitchChange: vi.fn(),
    handleTempoChange: vi.fn(),
    handleToggleStopAfterCurrent: vi.fn(),
    handleRestoreOriginalTrack: vi.fn(),
    setActiveTab: vi.fn(),
    setIsExportOpen: vi.fn(),
    ...overrides,
  };
}

describe('PlayerDspMiniBar', () => {
  afterEach(() => {
    cleanup();
  });

  it('switches engines directly via the 3-way segmented control', () => {
    const handleEngineChange = vi.fn();
    render(<PlayerDspMiniBar {...makeProps({ handleEngineChange })} />);

    fireEvent.click(screen.getByRole('tab', { name: 'Bypass' }));
    expect(handleEngineChange).toHaveBeenCalledWith('Bypass');

    fireEvent.click(screen.getByRole('tab', { name: 'SoundTouch' }));
    expect(handleEngineChange).toHaveBeenCalledWith('SoundTouch');
  });

  it('opens the DSP studio and the export dialog from two separate buttons', () => {
    const loc = getTranslations('en');
    const setActiveTab = vi.fn();
    const setIsExportOpen = vi.fn();
    render(<PlayerDspMiniBar {...makeProps({ setActiveTab, setIsExportOpen })} />);

    const dspButton = screen.getByRole('button', { name: loc.nav.dsp });
    expect(dspButton.textContent).toBe(loc.nav.dsp);
    fireEvent.click(dspButton);
    expect(setActiveTab).toHaveBeenCalledWith('dsp');
    expect(setIsExportOpen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: loc.nav.export }));
    expect(setIsExportOpen).toHaveBeenCalledWith(true);
  });

  it('toggles stop after current track', () => {
    const handleToggleStopAfterCurrent = vi.fn();
    render(<PlayerDspMiniBar {...makeProps({ handleToggleStopAfterCurrent })} />);

    fireEvent.click(screen.getByRole('button', { name: getTranslations('en').queue.stopAfterTrack, pressed: false }));
    expect(handleToggleStopAfterCurrent).toHaveBeenCalledTimes(1);
  });

  it('nudges and resets pitch and tempo with clamped steppers', () => {
    const loc = getTranslations('en');
    const handlePitchChange = vi.fn();
    const handleTempoChange = vi.fn();

    const { rerender } = render(
      <PlayerDspMiniBar {...makeProps({ handlePitchChange, handleTempoChange })} />
    );

    fireEvent.click(screen.getByRole('button', { name: `${loc.dsp.pitch} +0.5 st` }));
    expect(handlePitchChange).toHaveBeenCalledWith(0.5);

    fireEvent.click(screen.getByRole('button', { name: `${loc.dsp.tempo} -0.05x` }));
    expect(handleTempoChange).toHaveBeenCalledWith(0.95);

    rerender(
      <PlayerDspMiniBar
        {...makeProps({
          handlePitchChange,
          handleTempoChange,
          status: {
            ...DEFAULT_PLAYBACK_STATUS,
            engine: 'RubberBand',
            pitch_semitones: 2.0,
            tempo_ratio: 1.25,
          },
        })}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: loc.dsp.reset }));
    expect(handlePitchChange).toHaveBeenCalledWith(0);
    expect(handleTempoChange).toHaveBeenCalledWith(1.0);
  });

  it('displays active DSP stage badges and opens the DSP studio when clicked', () => {
    const setActiveTab = vi.fn();
    render(
      <PlayerDspMiniBar
        {...makeProps({
          setActiveTab,
          status: {
            ...DEFAULT_PLAYBACK_STATUS,
            engine: 'RubberBand',
            equalizer_enabled: true,
          },
        })}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'EQ' }));
    expect(setActiveTab).toHaveBeenCalledWith('dsp');
  });

  it('keeps Pitch & Tempo inside a separate centered group when Reset DSP is shown', () => {
    const loc = getTranslations('en');
    render(
      <PlayerDspMiniBar
        {...makeProps({
          status: {
            ...DEFAULT_PLAYBACK_STATUS,
            engine: 'RubberBand',
            pitch_semitones: -1.5,
            tempo_ratio: 1.2,
          },
        })}
      />
    );

    const pitchGroup = screen.getByRole('group', { name: loc.dsp.pitch });
    const tempoGroup = screen.getByRole('group', { name: loc.dsp.tempo });
    const resetButton = screen.getByRole('button', { name: loc.dsp.reset });

    expect(pitchGroup.parentElement).toBe(tempoGroup.parentElement);
    expect(pitchGroup.parentElement?.className).toContain('@4xl:justify-self-center');
    expect(resetButton.parentElement).not.toBe(pitchGroup.parentElement);
  });
});