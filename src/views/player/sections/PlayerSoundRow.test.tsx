// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerSoundRow, type PlayerSoundRowProps } from './PlayerSoundRow';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS, type PlaybackStatus } from '../../../types/player';

const loc = getTranslations('en');

const status = (overrides: Partial<PlaybackStatus> = {}): PlaybackStatus => ({
  ...DEFAULT_PLAYBACK_STATUS,
  engine: 'RubberBand',
  pitch_semitones: 0,
  tempo_ratio: 1,
  capabilities: {
    engine: 'RubberBand',
    name: 'Rubber Band R2',
    min_pitch_semitones: -12,
    max_pitch_semitones: 12,
    min_tempo_ratio: 0.25,
    max_tempo_ratio: 3,
    supports_formants: true,
    description: 'Hi-Fi',
  },
  ...overrides,
});

function makeProps(overrides: Partial<PlayerSoundRowProps> = {}): PlayerSoundRowProps {
  return {
    loc,
    status: status(),
    activeDspVibe: null,
    handleApplyDspVibe: vi.fn(),
    handlePitchChange: vi.fn(),
    handleTempoChange: vi.fn(),
    handleEqToggle: vi.fn(),
    handleEqBandChange: vi.fn(),
    preampDb: 0,
    preampAuto: false,
    autoPreampValue: 0,
    handlePreampChange: vi.fn(),
    handleTogglePreampAuto: vi.fn(),
    seekFadeEnabled: false,
    handleToggleSeekFade: vi.fn(),
    setActiveTab: vi.fn(),
    ...overrides,
  };
}

const button = (name: string | RegExp) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('PlayerSoundRow', () => {
  afterEach(cleanup);

  it('nudges pitch and tempo, and stops at the limits of the engine', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerSoundRow {...props} />);

    fireEvent.click(button(`${loc.dsp.pitch} +0.5 st`));
    expect(props.handlePitchChange).toHaveBeenCalledWith(0.5);
    fireEvent.click(button(`${loc.dsp.tempo} -0.05x`));
    expect(props.handleTempoChange).toHaveBeenCalledWith(0.95);

    rerender(<PlayerSoundRow {...props} status={status({ pitch_semitones: 11.8, tempo_ratio: 0.25 })} />);
    fireEvent.click(button(`${loc.dsp.pitch} +0.5 st`));
    expect(props.handlePitchChange).toHaveBeenLastCalledWith(12);
    expect(button(`${loc.dsp.tempo} -0.05x`).disabled).toBe(true);
  });

  it('resets a changed value on click', () => {
    const props = makeProps({ status: status({ pitch_semitones: 2, tempo_ratio: 1.25 }) });
    render(<PlayerSoundRow {...props} />);
    fireEvent.click(screen.getByTitle(loc.dsp.resetPitchTooltip));
    expect(props.handlePitchChange).toHaveBeenCalledWith(0);
    fireEvent.click(screen.getByTitle(loc.dsp.resetTempoTooltip));
    expect(props.handleTempoChange).toHaveBeenCalledWith(1);
  });

  it('applies a vibe and marks the active one', () => {
    const props = makeProps({ activeDspVibe: 'slowed' });
    render(<PlayerSoundRow {...props} />);
    const group = screen.getByRole('group', { name: loc.player.vibes });
    const active = [...group.querySelectorAll('[aria-pressed="true"]')];
    expect(active.map((el) => el.textContent)).toEqual([loc.quickVibes.slowed]);

    fireEvent.click(button(loc.quickVibes.bass));
    expect(props.handleApplyDspVibe).toHaveBeenCalledWith('bass');
  });

  it('shows on the EQ button what is shaping the sound', () => {
    const { rerender } = render(<PlayerSoundRow {...makeProps()} />);
    expect(button('EQ').getAttribute('aria-pressed')).toBe('false');

    rerender(<PlayerSoundRow {...makeProps({ status: status({ equalizer_enabled: true, compressor_enabled: true }) })} />);
    expect(button('EQ + Comp').getAttribute('aria-pressed')).toBe('true');
  });

  it('holds the equalizer, preamp and seek fade in the EQ menu', () => {
    const props = makeProps();
    render(<PlayerSoundRow {...props} />);
    fireEvent.click(button('EQ'));

    fireEvent.click(screen.getByRole('switch', { name: loc.dsp.equalizer }));
    expect(props.handleEqToggle).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('switch', { name: loc.player.seekFadeTitle }));
    expect(props.handleToggleSeekFade).toHaveBeenCalledTimes(1);
    fireEvent.click(button(loc.dsp.preampAuto));
    expect(props.handleTogglePreampAuto).toHaveBeenCalledTimes(1);
    fireEvent.click(button(loc.nav.dsp));
    expect(props.setActiveTab).toHaveBeenCalledWith('dsp');
  });
});
