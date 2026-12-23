// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerAtmosphereMenu, type PlayerAtmosphereMenuProps } from './PlayerAtmosphereMenu';
import { getTranslations } from '../../../i18n';

const soundscapeActive = vi.hoisted(() => ({ value: false }));

vi.mock('../../../utils/soundscapeAudio', () => ({
  soundscapeEngine: { isSoundscapeActive: () => soundscapeActive.value },
}));

afterEach(cleanup);
beforeEach(() => {
  localStorage.clear();
  soundscapeActive.value = false;
});

const loc = getTranslations('en');

function makeProps(overrides: Partial<PlayerAtmosphereMenuProps> = {}): PlayerAtmosphereMenuProps {
  return {
    loc,
    themeBgImage: null,
    themeOverlay: 0.4,
    themeBlur: 8,
    handleThemeOverlayChange: vi.fn(),
    handleThemeBlurChange: vi.fn(),
    handlePickWallpaperFromDisk: vi.fn(),
    handleRemoveBgImage: vi.fn(),
    ambienceMode: 'off',
    onSelectAmbience: vi.fn(),
    isSoundscapeOpen: false,
    setIsSoundscapeOpen: vi.fn(),
    setIsSleepTimerOpen: vi.fn(),
    handleSetSleepTimer: vi.fn(),
    handleCancelSleepTimer: vi.fn(),
    sleepTimerFadeOut: true,
    sleepTimerRemainingSec: null,
    sleepTimerTargetMode: null,
    ...overrides,
  };
}

function open(overrides: Partial<PlayerAtmosphereMenuProps> = {}) {
  const props = makeProps(overrides);
  render(<PlayerAtmosphereMenu {...props} />);
  fireEvent.click(screen.getByRole('button', { name: loc.player.atmosphere }));
  return props;
}

const button = (name: string) => screen.getByRole('button', { name });

describe('PlayerAtmosphereMenu', () => {
  it('chooses an ambience effect and marks the active one', () => {
    const props = open({ ambienceMode: 'sakura' });
    expect(button(loc.player.ambienceSakura).getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(button(loc.player.ambienceSnow));
    expect(props.onSelectAmbience).toHaveBeenCalledWith('snow');

    fireEvent.click(button(loc.player.ambienceNone));
    expect(props.onSelectAmbience).toHaveBeenLastCalledWith('off');
  });

  it('starts the sleep timer with the saved fade setting', () => {
    const props = open({ sleepTimerFadeOut: false });
    fireEvent.click(button(loc.sleepTimerModal.minutesShort.replace('{0}', '30')));
    expect(props.handleSetSleepTimer).toHaveBeenCalledWith(30, false);

    fireEvent.click(button(loc.sleepTimerModal.endOfTrack));
    expect(props.handleSetSleepTimer).toHaveBeenLastCalledWith('end_of_track', false);
  });

  it('shows a running countdown, which turns the timer off', () => {
    const props = open({ sleepTimerRemainingSec: 125, sleepTimerTargetMode: 'time' });
    fireEvent.click(button('2:05'));
    expect(props.handleCancelSleepTimer).toHaveBeenCalledTimes(1);
  });

  it('opens the soundscape mixer and shows whether it is playing', () => {
    soundscapeActive.value = true;
    const props = open();
    const mixer = button(loc.player.soundscapeTooltip);
    expect(mixer.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(mixer);
    expect(props.setIsSoundscapeOpen).toHaveBeenCalledWith(true);
  });

  it('offers dimming, blur and removal only while there is a wallpaper', () => {
    const props = open({ themeBgImage: 'http://localhost/night.png' });
    fireEvent.change(screen.getByRole('slider', { name: loc.player.dim }), { target: { value: '0.7' } });
    expect(props.handleThemeOverlayChange).toHaveBeenCalledWith(0.7);

    fireEvent.click(button(loc.common.remove));
    expect(props.handleRemoveBgImage).toHaveBeenCalledTimes(1);

    cleanup();
    open();
    expect(screen.getByRole<HTMLInputElement>('slider', { name: loc.player.dim }).disabled).toBe(true);
  });
});
