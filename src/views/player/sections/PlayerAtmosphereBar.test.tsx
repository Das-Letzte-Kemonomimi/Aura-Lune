// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerAtmosphereBar, type PlayerAtmosphereBarProps } from './PlayerAtmosphereBar';
import { getTranslations } from '../../../i18n';

const soundscapeActive = vi.hoisted(() => ({ value: false }));

vi.mock('../../../utils/soundscapeAudio', () => ({
  soundscapeEngine: { isSoundscapeActive: () => soundscapeActive.value },
}));

afterEach(cleanup);
beforeEach(() => {
  soundscapeActive.value = false;
});

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerAtmosphereBarProps> = {}): PlayerAtmosphereBarProps {
  return {
    loc,
    ambienceMode: 'off',
    onCycleAmbience: vi.fn(),
    isSoundscapeOpen: false,
    setIsSoundscapeOpen: vi.fn(),
    setIsSleepTimerOpen: vi.fn(),
    sleepTimerRemainingSec: null,
    sleepTimerTargetMode: null,
    ...overrides,
  };
}

describe('PlayerAtmosphereBar', () => {
  it('cycles ambience and shows the active effect as pressed', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerAtmosphereBar {...props} />);
    const idle = screen.getByRole('button', { name: loc.nav.effects });
    expect(idle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(idle);
    expect(props.onCycleAmbience).toHaveBeenCalledTimes(1);

    rerender(<PlayerAtmosphereBar {...props} ambienceMode="sakura" />);
    const active = screen.getByRole('button', { name: loc.player.ambienceSakura });
    expect(active.getAttribute('aria-pressed')).toBe('true');
    expect(active.getAttribute('title')).toBe(`${loc.nav.effects}: ${loc.player.ambienceSakura}`);
  });

  it('opens the soundscape mixer and reads the engine state when rendered', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerAtmosphereBar {...props} />);
    const idle = screen.getByRole('button', { name: loc.nav.soundscape });
    expect(idle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(idle);
    expect(props.setIsSoundscapeOpen).toHaveBeenCalledWith(true);

    // The mixer started a channel; closing it flips `isSoundscapeOpen` and the bar re-reads the engine.
    soundscapeActive.value = true;
    rerender(<PlayerAtmosphereBar {...props} isSoundscapeOpen />);
    const active = screen.getByRole('button', { name: loc.nav.soundscape });
    expect(active.getAttribute('aria-pressed')).toBe('true');
    expect(active.getAttribute('aria-expanded')).toBe('true');
  });

  it('opens the sleep timer and shows the countdown, end-of-track and idle labels', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerAtmosphereBar {...props} />);
    const idle = screen.getByRole('button', { name: loc.sleepTimerModal.timerPill });
    expect(idle.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(idle);
    expect(props.setIsSleepTimerOpen).toHaveBeenCalledWith(true);

    rerender(<PlayerAtmosphereBar {...props} sleepTimerRemainingSec={125} sleepTimerTargetMode="time" />);
    const counting = screen.getByRole('button', { name: '2:05' });
    expect(counting.getAttribute('aria-pressed')).toBe('true');
    expect(counting.getAttribute('title')).toBe(loc.player.sleepTimer);

    rerender(<PlayerAtmosphereBar {...props} sleepTimerTargetMode="end_of_track" />);
    expect(screen.getByRole('button', { name: loc.player.timerEnd }).getAttribute('aria-pressed')).toBe('true');
  });
});
