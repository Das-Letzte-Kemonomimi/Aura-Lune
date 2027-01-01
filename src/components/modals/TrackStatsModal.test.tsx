import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { loadLocale } from '../../i18n';
import type { TrackStatsData } from '../../types/library';
import { TrackStatsModal } from './TrackStatsModal';
import type { TrackListeningStats } from '../../types/recap';

const track: TrackStatsData = {
  id: 42,
  title: 'Neon Rain',
  artist: 'Kitsune',
  path: '/music/neon.flac',
  duration_ms: 240_000,
  format: 'FLAC',
  sample_rate: 96_000,
  channels: 6,
  bit_depth: 24,
  play_count: 3,
  last_played_at: 1_700_000_000,
};

const stats: TrackListeningStats = {
  first_played_at: 1_600_000_000,
  last_played_at: 1_700_000_000,
  counted_plays: 3,
  skips: 1,
  skip_rate: 0.25,
  completion_rate: 0.75,
  listened_ms: 3_900_000,
  plays_per_month: [
    { month: '2024-02', count: 1 },
    { month: '2024-03', count: 2 },
  ],
  best_day: { date: '2024-03-05', ms: 600_000 },
};

afterEach(cleanup);

describe('TrackStatsModal', () => {
  it('shows the recorded listening history of the track', async () => {
    invokeMock.mockResolvedValue(stats);
    render(<TrackStatsModal track={track} currentLang="en" onClose={vi.fn()} onResetPlays={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('25%')).toBeTruthy());
    expect(invokeMock).toHaveBeenCalledWith('get_track_listening_stats', {
      trackId: 42,
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });
    expect(screen.getByText('75%')).toBeTruthy();
    expect(screen.getByText('Track length: 4:00')).toBeTruthy();
    expect(screen.getByText('1 h 5 min')).toBeTruthy();
    expect(screen.getByText('Best day: 2024-03-05')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Plays in the last 12 months' })).toBeTruthy();
  });

  it('asks before it resets the play count', async () => {
    invokeMock.mockResolvedValue(stats);
    const onResetPlays = vi.fn();
    render(<TrackStatsModal track={track} currentLang="en" onClose={vi.fn()} onResetPlays={onResetPlays} />);
    fireEvent.click(screen.getByRole('button', { name: 'Reset Stats' }));
    expect(onResetPlays).not.toHaveBeenCalled();

    const question = within(screen.getByRole('dialog', { name: 'Reset Stats' }));
    fireEvent.click(question.getByRole('button', { name: 'Reset Stats' }));
    await waitFor(() => expect(onResetPlays).toHaveBeenCalledExactlyOnceWith(42));
  });

  it('localises the technical details instead of using fixed units', async () => {
    invokeMock.mockResolvedValue(stats);
    await loadLocale('de');
    render(<TrackStatsModal track={track} currentLang="de" onClose={vi.fn()} onResetPlays={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('75%')).toBeTruthy());
    expect(screen.getByText(/24-Bit/)).toBeTruthy();
    expect(screen.getByText(/96 kHz/)).toBeTruthy();
    expect(screen.getByText('6 Kan.')).toBeTruthy();
  });

  it('still shows the track when the history cannot be loaded', async () => {
    invokeMock.mockRejectedValue(new Error('boom'));
    render(<TrackStatsModal track={track} currentLang="en" onClose={vi.fn()} onResetPlays={vi.fn()} />);
    expect(await screen.findByText('Could not load statistics')).toBeTruthy();
    expect(screen.getByText('Neon Rain')).toBeTruthy();
    // Without the recorded time the total falls back to plays x length: 3 x 4 min.
    expect(screen.getByText('12 min')).toBeTruthy();
  });
});
