import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import { invokeMock } from '../../test/ipcMock';
import type { MixCandidate } from '../../types/library';
import { DEFAULT_PLAYBACK_STATUS, type AlbumRecord, type TrackRecord } from '../../types/player';
import { HarmonicSuggesterHost, type HarmonicSuggesterHostProps } from './HarmonicSuggesterHost';

const loc = getTranslations('en');
const playing = { id: 1, path: '/m/1.flac', title: 'Base', artist: 'A', album_id: null, bpm: 120, initial_key: '8A' } as TrackRecord;
const match: MixCandidate = { id: 2, title: 'Good Mix', artist: 'B', album_id: 5, bpm: 121, initial_key: '8A' };
const fullMatch = { ...match, path: '/m/2.flac', duration_ms: 1000 } as TrackRecord;

function setup(overrides: Partial<HarmonicSuggesterHostProps> = {}) {
  const props: HarmonicSuggesterHostProps = {
    onClose: vi.fn(),
    currentPlayingTrack: playing,
    status: DEFAULT_PLAYBACK_STATUS,
    albums: [{ id: 5, title: 'Mixes' } as AlbumRecord],
    crossfadeDuration: 0,
    onSetCrossfadeDuration: vi.fn(),
    onTrackKeyBpmUpdated: vi.fn(),
    enqueueMixNextTrack: vi.fn(async () => {}),
    onNext: vi.fn(async () => {}),
    onPlayLibraryTrack: vi.fn(),
    onAddTrackNextToQueue: vi.fn(),
    onAddTrackToQueue: vi.fn(),
    onTempoChange: vi.fn(),
    showMessage: vi.fn(),
    language: 'en',
    loc,
    ...overrides,
  };
  render(<HarmonicSuggesterHost {...props} />);
  return props;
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
    const props = setup();
    expect(await screen.findByText('Good Mix')).toBeTruthy();
    expect(screen.getByText('B • Mixes')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.harmonicSuggester.mixNow }));
    await waitFor(() => expect(props.onPlayLibraryTrack).toHaveBeenCalledWith(fullMatch));
    expect(invokeMock).toHaveBeenCalledWith('get_library_track', { trackId: 2, path: null });
  });

  it('looks up the file of a base track picked from the library before analysing it', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'list_mix_candidates') return [{ ...match, initial_key: null }];
      return cmd === 'get_library_track' ? fullMatch : undefined;
    });
    setup({ currentPlayingTrack: null });
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('detect_track_key_bpm', {
        path: '/m/2.flac',
        trackId: 2,
        forceRecompute: true,
      }),
    );
  });
});
