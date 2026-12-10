// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { PlayerToolbar, type PlayerToolbarProps } from './PlayerToolbar';
import { getTranslations } from '../../../i18n';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../../../types/player';

const sampleTrack: TrackRecord = {
  id: 7,
  title: 'Miniature garden',
  artist: 'TENMON & Eiichiro Yanagi',
  album_artist: 'TENMON',
  album_id: 1,
  disc_no: 1,
  track_no: 1,
  bit_depth: 24,
  file_size: 4096,
  modified_time: 1,
  path: '/music/miniature-garden.flac',
  duration_ms: 124000,
  format: 'FLAC',
  sample_rate: 96000,
  channels: 2,
  play_count: 3,
  last_played_at: null,
  is_favorite: false,
};

function makeProps(overrides: Partial<PlayerToolbarProps> = {}): PlayerToolbarProps {
  return {
    loc: getTranslations('en'),
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Playing',
      engine: 'RubberBand',
      current_track: {
        id: 'q1',
        track_id: 7,
        title: 'Miniature garden',
        artist: 'TENMON',
        album: 'ef',
        uri: '/music/miniature-garden.flac',
        duration_ms: 124000,
      },
    },
    currentPlayingTrack: sampleTrack,
    filePath: '/music/miniature-garden.flac',
    isQuickLoadOpen: false,
    setFilePath: vi.fn(),
    setIsAudioPathModalOpen: vi.fn(),
    setIsQuickLoadOpen: vi.fn(),
    setStatsModalTrack: vi.fn(),
    handleLoadFile: vi.fn(),
    handleToggleFavorite: vi.fn(),
    handleOpenContainingFolder: vi.fn(),
    ...overrides,
  };
}

describe('PlayerToolbar', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders the playback state pill alongside the PipeWire audio path button', () => {
    const loc = getTranslations('en');
    const { rerender } = render(<PlayerToolbar {...makeProps()} />);
    expect(screen.getByText(/PipeWire Hi-Fi • RubberBand/)).toBeTruthy();
    expect(screen.getByText(loc.player.statePlaying)).toBeTruthy();

    rerender(
      <PlayerToolbar
        {...makeProps({ status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Paused', engine: 'Bypass', processing_stages: [] } })}
      />,
    );
    expect(screen.getByText(/PipeWire Bit-Perfect • Bypass/)).toBeTruthy();
    expect(screen.getByText(loc.player.statePaused)).toBeTruthy();

    rerender(<PlayerToolbar {...makeProps({ status: { ...DEFAULT_PLAYBACK_STATUS, state: 'Stopped' } })} />);
    expect(screen.getByText(loc.player.stateStopped)).toBeTruthy();
  });

  it('drops the bit-perfect label and names the stages that change the audio', () => {
    const loc = getTranslations('en');
    render(
      <PlayerToolbar
        {...makeProps({
          status: { ...DEFAULT_PLAYBACK_STATUS, engine: 'Bypass', processing_stages: ['replay_gain', 'limiter'] },
        })}
      />,
    );

    const button = screen.getByRole('button', { name: /PipeWire Hi-Fi • Bypass/ });
    expect(button.title).toContain(`${loc.audioPath.stages.replay_gain}, ${loc.audioPath.stages.limiter}`);
  });

  it('combines Open File with favorite, stats and containing folder actions in one group', () => {
    const loc = getTranslations('en');
    const handleToggleFavorite = vi.fn();
    const setStatsModalTrack = vi.fn();
    const handleOpenContainingFolder = vi.fn();
    const setIsQuickLoadOpen = vi.fn();

    render(
      <PlayerToolbar
        {...makeProps({
          handleToggleFavorite,
          setStatsModalTrack,
          handleOpenContainingFolder,
          setIsQuickLoadOpen,
        })}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: loc.player.openFile }));
    expect(setIsQuickLoadOpen).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: loc.player.favoriteAdd }));
    expect(handleToggleFavorite).toHaveBeenCalledWith(7, expect.anything());

    fireEvent.click(screen.getByTitle(loc.player.trackStats));
    expect(setStatsModalTrack).toHaveBeenCalledWith(sampleTrack);

    fireEvent.click(screen.getByRole('button', { name: loc.queue.openContainingFolder }));
    expect(handleOpenContainingFolder).toHaveBeenCalledWith('/music/miniature-garden.flac', expect.anything());
  });

  it('keeps the quick-load test sample buttons wrapping inside the popover', () => {
    const loc = getTranslations('en');
    render(<PlayerToolbar {...makeProps({ isQuickLoadOpen: true })} />);

    const dialog = screen.getByRole('dialog', { name: loc.player.quickLoadTitle });
    expect(dialog.className).toContain('max-w-[calc(100vw-2rem)]');

    const opusBtn = screen.getByRole('button', { name: 'Opus 48 kHz' });
    expect(opusBtn.parentElement?.className).toContain('flex-wrap');
  });
});