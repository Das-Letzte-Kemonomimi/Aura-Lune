// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import type { SongCredits } from '../../types/credits';
import type { TrackRecord } from '../../types/library';
import { TestAppContexts } from '../../test/appContexts';
import { invokeMock } from '../../test/ipcMock';
import { requestSongCredits } from '../../state/songActions';
import { SongActionsHost } from './SongActionsHost';

const loc = getTranslations('en');

const track = (id: number, title: string, artist: string) => ({ id, title, artist }) as TrackRecord;
const tracks = [
  track(1, 'Stronger', 'Kanye West'),
  track(2, 'Harder, Better, Faster, Stronger', 'Daft Punk'),
  track(3, 'One More Time', 'Daft Punk'),
];

const credits: SongCredits = {
  track_id: 1,
  fetched_at: 100,
  found: true,
  is_cover: false,
  people: [{ name: 'Thomas Bangalter', role: 'writer', details: [], track_ids: [3] }],
  connections: [
    { kind: 'samples', title: 'Harder, Better, Faster, Stronger', artist: 'Daft Punk', track_ids: [2] },
    { kind: 'sampled_by', title: 'Stronger Squared', artist: 'Unkle Adams', track_ids: [] },
  ],
};

/** Answers the lookups of library tracks, and the credits with `answer`. */
function mockCredits(answer: () => Promise<SongCredits>) {
  invokeMock.mockImplementation(async (command: string, args?: unknown) => {
    if (command === 'get_library_track') return tracks.find((t) => t.id === (args as { trackId: number }).trackId) ?? null;
    if (command === 'get_library_tracks_by_ids') {
      return tracks.filter((t) => (args as { trackIds: number[] }).trackIds.includes(t.id));
    }
    return command === 'get_song_credits' ? answer() : undefined;
  });
}

async function open(onPlay = vi.fn()) {
  render(
    <TestAppContexts preferences={{ loc, showMessage: vi.fn() }} library={{ handlePlayLibraryTrack: onPlay }}>
      <SongActionsHost />
    </TestAppContexts>,
  );
  act(() => requestSongCredits(1));
  await screen.findByRole('dialog');
  return onPlay;
}

describe('song credits', () => {
  afterEach(cleanup);

  it('lists who made the song and what it is connected to', async () => {
    mockCredits(async () => credits);
    await open();

    expect(await screen.findByText('Thomas Bangalter')).toBeTruthy();
    expect(screen.getByText(loc.credits.roleWriter)).toBeTruthy();
    expect(screen.getByText(loc.credits.kindSamples)).toBeTruthy();
    expect(screen.getByText('Stronger Squared')).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith('get_song_credits', { trackId: 1, refresh: false });
  });

  it('plays a connected song that is in the library, and only offers that one', async () => {
    mockCredits(async () => credits);
    const onPlay = await open();

    const play = await screen.findAllByRole('button', { name: /^Play / });
    expect(play).toHaveLength(1);
    fireEvent.click(play[0]);
    expect(onPlay).toHaveBeenCalledWith(tracks[1]);
  });

  it('unfolds the other library tracks of a person', async () => {
    mockCredits(async () => credits);
    const onPlay = await open();

    fireEvent.click(await screen.findByRole('button', { name: '1 in your library' }));
    fireEvent.click(screen.getByRole('button', { name: 'Play One More Time' }));
    expect(onPlay).toHaveBeenCalledWith(tracks[2]);
  });

  it('says when MusicBrainz does not know the song, and can ask again', async () => {
    mockCredits(async () => ({ ...credits, found: false, people: [], connections: [] }));
    await open();

    expect(await screen.findByText(loc.credits.notFound)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.credits.lookUpAgain }));
    expect(invokeMock).toHaveBeenLastCalledWith('get_song_credits', { trackId: 1, refresh: true });
  });

  it('shows why the lookup failed', async () => {
    mockCredits(() => Promise.reject({ code: 'network', message: 'MusicBrainz is busy' }));
    await open();

    expect(await screen.findByText(loc.credits.loadError)).toBeTruthy();
    expect(screen.getByText('MusicBrainz is busy')).toBeTruthy();
  });
});
