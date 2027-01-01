import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { AlbumWithStatsRecord, MixCandidate } from '../../types/library';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../../types/player';
import { TestAppContexts } from '../../test/appContexts';
import { HarmonicSuggesterHost } from './HarmonicSuggesterHost';

const loc = getTranslations('en');
const playing = { id: 1, path: '/m/1.flac', title: 'Base', artist: 'A', album_id: null, bpm: 120, initial_key: '8A' } as TrackRecord;
const match: MixCandidate = { id: 2, title: 'Good Mix', artist: 'B', album_id: 5, bpm: 121, initial_key: '8A' };
const fullMatch = { ...match, path: '/m/2.flac', duration_ms: 1000 } as TrackRecord;

function setup(currentPlayingTrack: TrackRecord | null = playing) {
  const handlePlayLibraryTrack = vi.fn();
  render(
    <TestAppContexts
      playback={{ currentPlayingTrack }}
      dsp={{ crossfadeDuration: 0 }}
      modals={{ setIsHarmonicSuggesterOpen: vi.fn() }}
      library={{
        albums: [{ id: 5, title: 'Mixes' } as AlbumWithStatsRecord],
        handlePlayLibraryTrack,
        handleTrackKeyBpmUpdated: vi.fn(),
      }}
    >
      <HarmonicSuggesterHost />
    </TestAppContexts>,
  );
  return handlePlayLibraryTrack;
}

beforeEach(() => {
  localStorage.clear();
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'list_mix_candidates') return [{ ...match, id: 1, title: 'Base' }, match];
    return cmd === 'get_library_track' ? fullMatch : undefined;
  });
});
afterEach(cleanup);

describe('HarmonicSuggesterHost', () => {
  it('suggests library tracks and plays one with its full record', async () => {
    const handlePlayLibraryTrack = setup();
    expect(await screen.findByText('Good Mix')).toBeTruthy();
    expect(screen.getByText('B • Mixes')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.harmonicSuggester.mixNow }));
    await waitFor(() => expect(handlePlayLibraryTrack).toHaveBeenCalledWith(fullMatch));
    expect(invokeMock).toHaveBeenCalledWith('get_library_track', { trackId: 2, path: null });
  });

  it('looks up the file of a base track picked from the library before analysing it', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_mix_candidates') return [{ ...match, initial_key: null }];
      return cmd === 'get_library_track' ? fullMatch : undefined;
    });
    setup(null);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('detect_track_key_bpm', {
        path: '/m/2.flac',
        trackId: 2,
        forceRecompute: true,
      }),
    );
  });

  it('matches the tempo to the library BPM of a song that plays from the queue', async () => {
    const handleTempoChange = vi.fn();
    const showMessage = vi.fn();
    const item = { id: 'q-1', track_id: 1, uri: '/m/1.flac', title: 'Base', artist: 'A', album: null, duration_ms: 1000 };
    invokeMock.mockResolvedValue([{ ...match, id: 1, title: 'Base', bpm: 110 }, match]);
    render(
      <TestAppContexts
        preferences={{ showMessage }}
        playback={{ currentPlayingTrack: null, status: { ...DEFAULT_PLAYBACK_STATUS, current_track: item } }}
        dsp={{ crossfadeDuration: 0, handleTempoChange }}
        modals={{ setIsHarmonicSuggesterOpen: vi.fn() }}
      >
        <HarmonicSuggesterHost />
      </TestAppContexts>,
    );
    fireEvent.click(await screen.findByRole('button', { name: loc.harmonicSuggester.syncBpm }));
    expect(handleTempoChange).toHaveBeenCalledWith(1.1);
  });
});
