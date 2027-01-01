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

const neonRain = track(1, 'Neon Rain');

/** Answers each `get_recap` with the next recap; the last one repeats. */
function mockRecaps(...recaps: ReturnType<typeof richRecap>[]) {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_library_tracks_by_ids') return [];
    if (cmd !== 'get_recap') return undefined;
    return recaps.length > 1 ? recaps.shift() : recaps[0];
  });
}

function setup(overrides: Partial<StatsDashboardViewProps> = {}) {
  const props: StatsDashboardViewProps = {
    currentLang: 'en',
    onPlayTrack: vi.fn(),
    onOpenStatsModal: vi.fn(),
    onOpenArtist: vi.fn(),
    onOpenAlbum: vi.fn(),
    onOpenRecapModal: vi.fn(),
    ...overrides,
  };
  return { props, ...render(<StatsDashboardView {...props} />) };
}

const answerWithRecap = () =>
  invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_library_tracks_by_ids' ? [] : richRecap()));

const openTab = async (name: string) => {
  await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
  fireEvent.click(within(screen.getByRole('tablist', { name: 'Listening stats' })).getByRole('tab', { name }));
};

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
  it('shows a loading state, then the overview: how much, what and when', async () => {
    answerWithRecap();
    setup();
    expect(screen.getByRole('status', { name: 'Loading statistics…' })).toBeTruthy();

    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(invokeMock).toHaveBeenCalledWith('get_recap', {
      range: { kind: 'last_30_days' },
      utcOffsetMin: -new Date().getTimezoneOffset(),
    });
    expect(screen.getByText('10 h 0 min')).toBeTruthy();
    expect(screen.getByText('20 / 30')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Listening per day' })).toBeTruthy();
    expect(screen.getByText('Neon Rain', { selector: 'li *' })).toBeTruthy();
    expect(screen.getByText('You listen most between 22:00 and 01:00. Your strongest day is Wednesday.')).toBeTruthy();
    expect(screen.getByText('Night Owl · 86%')).toBeTruthy();
    expect(screen.getByText('On Repeat · 8')).toBeTruthy();
  });

  it('compares with the previous period and chips the climbers and newcomers', async () => {
    answerWithRecap();
    setup();
    expect(await screen.findByLabelText('100% more than the previous period')).toBeTruthy();
    expect(screen.getByText(/^vs .*Feb/)).toBeTruthy();
    expect(screen.getByLabelText('Up 2')).toBeTruthy();
    expect(screen.getByText('NEW')).toBeTruthy();
  });

  it('counts discoveries only when there is an earlier history to compare with', async () => {
    const recap = richRecap();
    recap.totals.has_baseline = false;
    recap.totals.prev = null;
    mockRecaps(richRecap(), recap);
    setup();
    expect(await screen.findByText('New tracks discovered')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '7 days' }));
    await waitFor(() => expect(screen.queryByText('New tracks discovered')).toBeNull());
    expect(await screen.findByText('10 h 0 min')).toBeTruthy();
    expect(screen.queryByText(/^vs /)).toBeNull();
  });

  it('plays and inspects a ranked track through the library record', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_library_tracks_by_ids' ? [neonRain] : richRecap()));
    const { props } = setup();
    const row = (await screen.findByText('Neon Rain', { selector: 'li *' })).closest('li') as HTMLElement;
    fireEvent.click(await within(row).findByRole('button', { name: 'Play this track' }));
    expect(props.onPlayTrack).toHaveBeenCalledWith(neonRain);
    fireEvent.click(within(row).getByRole('button', { name: 'View detailed track stats' }));
    expect(props.onOpenStatsModal).toHaveBeenCalledWith(neonRain);
  });

  it('opens the top artist and ranked artists and albums in the library', async () => {
    answerWithRecap();
    const { props } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /Your top artist/ }));
    expect(props.onOpenArtist).toHaveBeenCalledWith('Kitsune');

    fireEvent.click(screen.getByRole('tab', { name: 'Artists' }));
    fireEvent.click(within(screen.getByRole('list', { name: 'Top charts' })).getByRole('button', { name: /Kitsune/ }));
    expect(props.onOpenArtist).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('tab', { name: 'Albums' }));
    fireEvent.click(screen.getByRole('button', { name: /Afterglow/ }));
    expect(props.onOpenAlbum).toHaveBeenCalledWith(5);
  });

  it('ranks genres by listening time and explains a missing genre scan', async () => {
    const recap = richRecap();
    recap.tops.genres = [{ ...recap.tops.artists[0], name: 'City Pop', plays: 3, listened_ms: 3_600_000 }];
    mockRecaps(recap, richRecap());
    setup();
    fireEvent.click(await screen.findByRole('tab', { name: 'Genres' }));
    expect(screen.getByText('1 h 0 min · 3 plays')).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: '7 days' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Genres' }));
    expect(screen.getByText('Genres appear after the next library scan.')).toBeTruthy();
  });

  it('requests a new range and remembers it', async () => {
    answerWithRecap();
    setup();
    await screen.findByText('10 h 0 min');
    fireEvent.click(screen.getByRole('tab', { name: '7 days' }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenLastCalledWith('get_recap', expect.objectContaining({ range: { kind: 'last_7_days' } })),
    );
    expect(JSON.parse(localStorage.getItem(RANGE_STORAGE_KEY) ?? '{}').preset).toBe('last_7_days');
  });

  it('offers month and year pickers only for the calendar presets', async () => {
    answerWithRecap();
    setup();
    await screen.findByText('10 h 0 min');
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

  it('remembers the last tab', async () => {
    answerWithRecap();
    const { unmount } = setup();
    await openTab('Rhythm');
    unmount();
    setup();
    expect(await screen.findByRole('tabpanel', { name: 'Rhythm' })).toBeTruthy();
  });

  it('tells on the Rhythm tab when and how the listening happens', async () => {
    answerWithRecap();
    setup();
    await openTab('Rhythm');
    expect(screen.getByRole('table', { name: 'Listening by weekday and hour' })).toBeTruthy();
    expect(screen.getByText('20 of 30 days with music')).toBeTruthy();
    expect(screen.getByText('Busiest day')).toBeTruthy();
    for (const [name, value] of [
      ['Completion rate', '60'],
      ['Skip rate', '20'],
      ['Shuffle', '40'],
      ['Albums played in a row', '30'],
    ]) {
      expect(screen.getByRole('progressbar', { name }).getAttribute('aria-valuenow')).toBe(value);
    }
  });

  it('says on the Sound tab how much of the listening tempo and keys cover, and regroups the eras', async () => {
    answerWithRecap();
    setup();
    await openTab('Sound');
    expect(screen.getByText('Based on 40% of your plays')).toBeTruthy();
    expect(screen.getByText('Based on 12% of your plays')).toBeTruthy();

    const eras = () => within(screen.getByRole('table', { name: 'Music by era' }));
    expect(eras().getByText('1990s')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '5y' }));
    expect(eras().getByText('1995–99')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '1y' }));
    expect(eras().getByText('1998')).toBeTruthy();
  });

  it('shows how far the tempo and key analysis is and pauses it', async () => {
    const recap = richRecap();
    recap.sound = { ...recap.sound, bpm_histogram: [], keys: [], median_bpm: null };
    const status = { enabled: true, running: true, analysed: 33, unclear: 2, total: 841 };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_recap') return recap;
      if (cmd === 'get_library_tracks_by_ids') return [];
      return cmd === 'get_tempo_analysis_status' ? status : undefined;
    });
    setup();
    await openTab('Sound');
    expect(screen.getByText('Tempo and keys appear here once your songs have been analysed.')).toBeTruthy();
    expect(await screen.findByText('33 of 841 songs analysed · 2 without a clear tempo or key')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('set_tempo_analysis_enabled', { enabled: false }));
  });

  it('shows the library without a range, and plays a forgotten gem', async () => {
    const composition = { total_tracks: 4, formats: [{ format: 'FLAC', count: 3 }, { format: 'MP3', count: 1 }] };
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_recap') return richRecap();
      if (cmd === 'get_library_tracks_by_ids') return [];
      return cmd === 'get_library_composition' ? composition : undefined;
    });
    const { props } = setup();
    await openTab('Library');
    expect(screen.queryByRole('tablist', { name: 'Time range' })).toBeNull();
    expect(screen.getByText('25% of your library is still unexplored')).toBeTruthy();
    expect(await screen.findByText('3 (75%)')).toBeTruthy();
    expect(screen.getByText('last played Mar 1, 2024')).toBeTruthy();
    const gem = screen.getByText('Old Gem').closest('li') as HTMLElement;
    expect(within(gem).getByText('7 plays')).toBeTruthy();
    fireEvent.click(within(gem).getByRole('button', { name: 'Play this track' }));
    expect(props.onPlayTrack).toHaveBeenCalledWith(expect.objectContaining({ id: 9 }));
  });

  it('explains an empty range and keeps the library usable', async () => {
    invokeMock.mockResolvedValue(emptyRecap());
    setup();
    expect(await screen.findByText('No listening data in this range yet')).toBeTruthy();
    await openTab('Library');
    expect(screen.getByRole('heading', { name: 'Your library' })).toBeTruthy();
  });

  it('reports a failure and retries', async () => {
    let isLocked = true;
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_library_tracks_by_ids') return [];
      if (!isLocked) return richRecap();
      isLocked = false;
      throw new Error('db locked');
    });
    setup();
    expect(await screen.findByText('Could not load statistics')).toBeTruthy();
    expect(screen.getByText(/db locked/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('10 h 0 min')).toBeTruthy();
    expect(screen.queryByText('Could not load statistics')).toBeNull();
  });

  it('opens the Recap story', async () => {
    answerWithRecap();
    const { props } = setup();
    await screen.findByText('10 h 0 min');
    fireEvent.click(screen.getByRole('button', { name: /Recap/ }));
    expect(props.onOpenRecapModal).toHaveBeenCalled();
  });
});
