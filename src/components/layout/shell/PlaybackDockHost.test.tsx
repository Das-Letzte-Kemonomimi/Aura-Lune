import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { TestAppContexts, type AppContextValues } from '../../../test/appContexts';
import type { TrackRecord } from '../../../types/library';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { PlaybackDockHost } from './PlaybackDockHost';

afterEach(cleanup);

const loc = getTranslations('en');
const track = { id: 7, path: '/music/a.flac', title: 'Song', artist: 'Singer', is_favorite: false } as TrackRecord;
const playing = { ...DEFAULT_PLAYBACK_STATUS, state: 'Playing' as const, duration_ms: 180_000 };
const queue = { items: [], current_index: null, loop_mode: 'None' as const, shuffle: false, shuffle_order: [], shuffle_cursor: 0 };

const dock = (values: AppContextValues) => (
  <TestAppContexts
    {...values}
    preferences={{ formatVolumeValue: String }}
    playback={{ effectiveDisplayTitle: 'Song', effectiveDisplayArtist: 'Singer', queue, ...values.playback }}
  >
    <PlaybackDockHost />
  </TestAppContexts>
);
const seekBar = () => screen.queryByRole('slider', { name: loc.bottomDock.seekLabel });

describe('PlaybackDockHost', () => {
  it('shows the bar once something is loaded, but not next to the transport of Now Playing', () => {
    const { rerender } = render(dock({ shell: { activeTab: 'library' } }));
    expect(seekBar()).toBeNull();

    rerender(dock({ shell: { activeTab: 'library' }, playback: { status: playing } }));
    expect(seekBar()).toBeTruthy();

    rerender(dock({ shell: { activeTab: 'player' }, playback: { status: playing } }));
    expect(seekBar()).toBeNull();

    rerender(dock({ shell: { activeTab: 'player', isPlayerScrolledDown: true }, playback: { status: playing } }));
    expect(seekBar()).toBeTruthy();
  });

  it('offers the heart for a library song, and not for a stream that plays after it', () => {
    const handleToggleFavorite = vi.fn();
    const view = (filePath: string) =>
      dock({
        shell: { activeTab: 'library' },
        library: { handleToggleFavorite },
        playback: { status: playing, currentPlayingTrack: track, filePath },
      });
    const { rerender } = render(view(track.path));
    fireEvent.click(screen.getByRole('button', { name: loc.bottomDock.addFavorite }));
    expect(handleToggleFavorite).toHaveBeenCalledWith(7);

    rerender(view('https://radio.test/stream'));
    expect(screen.queryByRole('button', { name: loc.bottomDock.addFavorite })).toBeNull();
    expect(screen.getByText(loc.bottomDock.live)).toBeTruthy();
  });
});
