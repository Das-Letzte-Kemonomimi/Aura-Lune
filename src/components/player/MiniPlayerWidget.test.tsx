// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import { MiniPlayerWidget, type MiniPlayerWidgetProps } from './MiniPlayerWidget';

const loc = getTranslations('en');

function renderMini(overrides: Partial<MiniPlayerWidgetProps> = {}) {
  const props: MiniPlayerWidgetProps = {
    loc,
    language: 'en',
    title: 'Rain and Cappuccino',
    artist: 'Yorushika',
    album: 'Elma',
    status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing', position_ms: 60_000, duration_ms: 240_000, volume: 0.5 },
    dspChange: '',
    waveformPeaks: [10, 60, 90, 40],
    onPlayPause: vi.fn(),
    onPrev: vi.fn(),
    onNext: vi.fn(),
    onSeek: vi.fn(),
    onSeekPreview: vi.fn(),
    onSeekCommit: vi.fn(),
    onSeekCancel: vi.fn(),
    onVolumeChange: vi.fn(),
    onToggleMute: vi.fn(),
    formatVolumeValue: (gain, unit) => (unit === 'db' ? '-6 dB' : `${gain * 100}%`),
    onRestore: vi.fn(),
    ...overrides,
  };
  render(<MiniPlayerWidget {...props} />);
  return props;
}

const button = (name: string) => screen.getByRole('button', { name });
const seekBar = () => screen.getByRole('slider', { name: loc.bottomDock.seekLabel });

describe('MiniPlayerWidget', () => {
  beforeEach(() => localStorage.clear());
  afterEach(cleanup);

  it('names the song, artist and album', () => {
    renderMini();
    expect(screen.getByRole('heading', { name: 'Rain and Cappuccino' })).toBeTruthy();
    expect(screen.getByText('Yorushika')).toBeTruthy();
    expect(screen.getByText('Elma')).toBeTruthy();
  });

  it('controls playback, mutes and goes back to the full window', () => {
    const props = renderMini();
    fireEvent.click(button(loc.player.previous));
    fireEvent.click(button(loc.player.pause));
    fireEvent.click(button(loc.player.next));
    fireEvent.click(button(loc.player.mute));
    fireEvent.click(button(`${loc.nav.miniPlayer} (${loc.common.close})`));
    for (const handler of [props.onPrev, props.onPlayPause, props.onNext, props.onToggleMute, props.onRestore]) {
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('seeks from the keyboard', () => {
    const { onSeekCommit } = renderMini();
    fireEvent.keyDown(seekBar(), { key: 'ArrowRight' });
    expect(onSeekCommit).toHaveBeenCalledWith(65_000);
  });

  it('tells the volume in both units on the slider', () => {
    renderMini();
    expect(screen.getByRole('slider', { name: loc.player.volume }).title).toBe(`${loc.player.volume}: -6 dB (50%)`);
  });

  it('shows a speed or pitch change', () => {
    renderMini({ dspChange: '1.25x +3.9 st' });
    expect(screen.getByText('1.25x +3.9 st')).toBeTruthy();
  });

  it('shows the time played but no seeking for a stream without an end', () => {
    renderMini({ status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing', position_ms: 60_000, duration_ms: null }, waveformPeaks: null });
    expect(screen.getByRole('img', { name: '01:00' })).toBeTruthy();
    expect(seekBar().getAttribute('aria-disabled')).toBe('true');
  });
});
