import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(() => Promise.resolve(() => {})),
}));
import { emptyRecap, richRecap } from '../../test/recapFixture';
import type { TrackRecord } from '../../types/library';
import { StatsDashboardView, type StatsDashboardViewProps } from './StatsDashboardView';
import { RANGE_STORAGE_KEY } from './rangeModel';

const track = (id: number, title: string): TrackRecord =>
  ({ id, title, artist: 'Kitsune', format: 'flac', duration_ms: 1000, sample_rate: 44100 }) as TrackRecord;

function setup(overrides: Partial<StatsDashboardViewProps> = {}) {
  const props: StatsDashboardViewProps = {
    tracks: [track(1, 'Neon Rain'), track(2, 'Quiet Hours')],
    albums: [],
    currentLang: 'en',
    onPlayTrack: vi.fn(),
    onOpenStatsModal: vi.fn(),
    onOpenRecapModal: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<StatsDashboardView {...props} />) };
}

beforeEach(() => {
  localStorage.clear();
  // Reduced motion: figures show their final value at once.
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce') }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('StatsDashboardView', () => {
  it('shows a loading state, then every section with the loaded recap', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    expect(screen.getByRole('status', { name: 'Loading statistics…' })).toBeTruthy();

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('get_recap', {
      range: { kind: 'last_30_days' },
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });
    expect(screen.getByText('10 h 0 min')).toBeTruthy();
    expect(screen.getByText('Neon Rain')).toBeTruthy();
    for (const heading of ['Top charts', 'Listening rhythm', 'Habits', 'Sound DNA', 'Audio quality', 'Your library']) {
      expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    }
    expect(screen.getByText('You listen most between 22:00 and 01:00. Your strongest day is Wednesday.')).toBeTruthy();
    expect(screen.getByText('Old Gem')).toBeTruthy();
    // A forgotten gem says how often and when it was last played, like every other chart shows its numbers.
    expect(screen.getByText('7 plays')).toBeTruthy();
    expect(screen.getByText('last played Mar 1, 2024')).toBeTruthy();
    expect(screen.getByText('Each square is one day. The brighter it is, the more you listened.')).toBeTruthy();
    expect(screen.getByText('Busiest day')).toBeTruthy();
    expect(screen.getByText('20 of 30 days with music')).toBeTruthy();
  });

  it('compares with the previous period and chips the climbers and newcomers', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');
    expect(screen.getAllByLabelText('100% more than the previous period')).toHaveLength(2);
    expect(screen.getByLabelText('Up 2')).toBeTruthy();
    expect(screen.getByText('NEW')).toBeTruthy();
  });

  it('plays and inspects a ranked track through the library record', async () => {
    invokeMock.mockResolvedValue(richRecap());
    const { props } = setup();
    const row = (await screen.findByText('Neon Rain')).closest('li') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Play this track' }));
    expect(props.onPlayTrack).toHaveBeenCalledWith(props.tracks[0]);
    fireEvent.click(within(row).getByRole('button', { name: 'View detailed track stats' }));
    expect(props.onOpenStatsModal).toHaveBeenCalledWith(props.tracks[0]);
  });

  it('switches the top list by tab and explains a missing genre scan', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');
    fireEvent.click(screen.getByRole('tab', { name: 'Albums' }));
    expect(screen.getByText('Afterglow')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'Genres' }));
    expect(screen.getAllByText('Genres appear after the next library scan.').length).toBeGreaterThan(0);
  });

  it('shows ranked genres with their listening time first', async () => {
    const recap = richRecap();
    recap.tops.genres = [{ ...recap.tops.artists[0], name: 'City Pop', plays: 3, listened_ms: 3_600_000 }];
    invokeMock.mockResolvedValue(recap);
    setup();
    await screen.findByText('Neon Rain');
    fireEvent.click(screen.getByRole('tab', { name: 'Genres' }));
    expect(screen.getByText('1 h 0 min · 3 plays')).toBeTruthy();
  });

  it('requests a new range and remembers it', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');
    fireEvent.click(screen.getByRole('tab', { name: '7 days' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith('get_recap', expect.objectContaining({ range: { kind: 'last_7_days' } })),
    );
    expect(JSON.parse(localStorage.getItem(RANGE_STORAGE_KEY) ?? '{}').preset).toBe('last_7_days');
  });

  it('offers month and year pickers only for the calendar presets', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');
    expect(screen.queryByLabelText('Choose month')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Month' }));
    fireEvent.click(await screen.findByRole('combobox', { name: 'Choose month' }));
    fireEvent.click(screen.getByRole('option', { name: 'February' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith(
        'get_recap',
        expect.objectContaining({ range: expect.objectContaining({ kind: 'month', month: 2 }) }),
      ),
    );
    fireEvent.click(screen.getByRole('tab', { name: 'Year' }));
    expect(await screen.findByLabelText('Choose year')).toBeTruthy();
    expect(screen.queryByLabelText('Choose month')).toBeNull();
  });

  it('shows an empty state with the library when the range has no listening', async () => {
    invokeMock.mockResolvedValue(emptyRecap());
    setup();
    const emptyTitle = await screen.findByText('No listening data in this range yet');
    const emptyCard = screen.getByTestId('stats-range-empty-card');
    expect(emptyCard.contains(emptyTitle)).toBe(true);
    expect(emptyCard.className).toContain('bg-surface');
    expect(screen.getByRole('heading', { name: 'Your library' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Habits' })).toBeNull();
  });

  it('reports a failure and retries', async () => {
    invokeMock.mockRejectedValueOnce(new Error('db locked')).mockResolvedValueOnce(richRecap());
    setup();
    expect(await screen.findByText('Could not load statistics')).toBeTruthy();
    expect(screen.getByText(/db locked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Neon Rain')).toBeTruthy();
    expect(screen.queryByText('Could not load statistics')).toBeNull();
  });

  it('opens the Recap from the banner', async () => {
    invokeMock.mockResolvedValue(richRecap());
    const { props } = setup();
    await screen.findByText('Neon Rain');
    fireEvent.click(screen.getByRole('button', { name: /Recap/ }));
    expect(props.onOpenRecapModal).toHaveBeenCalled();
  });

  it('names the listening style that fits', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');
    expect(screen.getByText(/Night Owl · 86%/)).toBeTruthy();
    expect(screen.getByText(/On Repeat · 8/)).toBeTruthy();
  });

  it('lays out Sound DNA as 2 cards per row and switches release era granularity', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');

    const grid = screen.getByTestId('sound-dna-grid');
    expect(grid.className).toContain('md:grid-cols-2');

    const titles = Array.from(grid.querySelectorAll('h4')).map((el) => el.textContent);
    expect(titles).toEqual([
      'Keys you play (Camelot wheel)',
      'Genres',
      'Tempo distribution',
      'Music by era',
    ]);

    expect(screen.getAllByText('1990s').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: '5y' }));
    expect((await screen.findAllByText('1995–99')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('tab', { name: '1y' }));
    expect((await screen.findAllByText('1995')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('1998')).length).toBeGreaterThan(0);
  });

  it('renders Habits skip, completion, and shuffle metrics as radial ring gauges', async () => {
    invokeMock.mockResolvedValue(richRecap());
    setup();
    await screen.findByText('Neon Rain');

    const gauges = screen.getAllByTestId('habit-gauge');
    expect(gauges).toHaveLength(3);
    expect(gauges[0].getAttribute('aria-label')).toContain('Skip rate: 20%');
    expect(gauges[1].getAttribute('aria-label')).toContain('Completion rate: 60%');
    expect(gauges[2].getAttribute('aria-label')).toContain('Shuffle: 40% (In order 60%)');
  });
});
