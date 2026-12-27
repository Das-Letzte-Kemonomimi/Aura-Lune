import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SAMPLE_TRACK_ID } from '../../../hooks/useLibraryData';
import { TestAppContexts } from '../../../test/appContexts';
import type { TrackRecord } from '../../../types/library';
import type { QueueItem } from '../../../types/queue';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { buildPlaylistOrigins } from '../../../utils/playlistOrigins';
import type { PlayerViewProps } from '../../../views/player/PlayerView';
import { PlayerViewHost } from './PlayerViewHost';

vi.mock('../../../views/player/PlayerView', () => ({
  PlayerView: (props: PlayerViewProps) => (
    <div>
      {props.welcomePanel}
      <button onClick={props.handleAddNowPlayingToPlaylist}>{props.canAddNowPlayingToPlaylist ? 'Add' : 'Cannot add'}</button>
      <button onClick={props.handleRemoveNowPlayingFromPlaylist}>
        {props.nowPlayingPlaylist ? `Remove from ${props.nowPlayingPlaylist.playlistName}` : 'No playlist'}
      </button>
    </div>
  ),
}));

const playing = (item: Partial<QueueItem>) => ({ ...DEFAULT_PLAYBACK_STATUS, current_track: item as QueueItem });

describe('PlayerViewHost', () => {
  afterEach(cleanup);

  it('adds the playing library song to a playlist, but not a stream', () => {
    const openAddToPlaylist = vi.fn();
    const track = { id: 7, path: '/music/a.flac' } as TrackRecord;
    const view = (item: Partial<QueueItem>) => (
      <TestAppContexts modals={{ openAddToPlaylist }} playback={{ currentPlayingTrack: track, status: playing(item) }}>
        <PlayerViewHost />
      </TestAppContexts>
    );

    const { rerender } = render(view({ id: 'q-a', track_id: 7 }));
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(openAddToPlaylist).toHaveBeenCalledWith(track);

    openAddToPlaylist.mockClear();
    rerender(view({ id: 'radio-1', track_id: null }));
    fireEvent.click(screen.getByRole('button', { name: 'Cannot add' }));
    expect(openAddToPlaylist).not.toHaveBeenCalled();
  });

  it('offers to add music while the library is empty, unless something else is loaded', () => {
    const setIsOnboardingOpen = vi.fn();
    const handlePickFolder = vi.fn();
    const view = (totalTracks: number, item: Partial<QueueItem>) => (
      <TestAppContexts
        shell={{ bootState: { isReady: true, isExiting: true, progress: 100, stage: 'ready' } }}
        modals={{ setIsOnboardingOpen }}
        playback={{ status: playing(item) }}
        library={{
          librarySummary: { total_tracks: totalTracks, total_albums: 0, total_duration_ms: 0, youtube_songs_without_album: 0 },
          libraryRefresh: { running: false, phase: '', processed: 0, total: 0 },
          handlePickFolder,
        }}
      >
        <PlayerViewHost />
      </TestAppContexts>
    );

    const { rerender } = render(view(0, { id: SAMPLE_TRACK_ID }));
    fireEvent.click(screen.getByRole('button', { name: 'Add Folder...' }));
    expect(handlePickFolder).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Run setup' }));
    expect(setIsOnboardingOpen).toHaveBeenCalledWith(true);

    rerender(view(0, { id: 'radio-1' }));
    expect(screen.queryByText('Add your music')).toBeNull();
    rerender(view(12, { id: SAMPLE_TRACK_ID }));
    expect(screen.queryByText('Add your music')).toBeNull();
  });

  it('tells which playlist the playing song came from and removes it from there', () => {
    const handleRemoveTrackFromPlaylist = vi.fn();
    const queueOrigins = buildPlaylistOrigins({ id: 3, name: 'Road trip' }, [{ id: 'q-a', track_id: 10 }]);
    const view = (item: Partial<QueueItem>) => (
      <TestAppContexts library={{ queueOrigins, handleRemoveTrackFromPlaylist }} playback={{ status: playing(item) }}>
        <PlayerViewHost />
      </TestAppContexts>
    );

    const { rerender } = render(view({ id: 'q-a' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Road trip' }));
    expect(handleRemoveTrackFromPlaylist).toHaveBeenCalledWith(3, 0, 10);

    handleRemoveTrackFromPlaylist.mockClear();
    rerender(view({ id: 'other' }));
    fireEvent.click(screen.getByRole('button', { name: 'No playlist' }));
    expect(handleRemoveTrackFromPlaylist).not.toHaveBeenCalled();
  });
});
