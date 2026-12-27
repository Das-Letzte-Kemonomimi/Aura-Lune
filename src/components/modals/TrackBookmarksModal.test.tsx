import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { TrackBookmarksModal } from './TrackBookmarksModal';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');
const bookmarks = [
  { id: 1, track_id: 7, name: 'Intro', position_ms: 1000, created_at: 0 },
  { id: 2, track_id: 7, name: 'Drop', position_ms: 9000, created_at: 0 },
];

function renderModal(onBookmarksUpdated = vi.fn()) {
  render(
    <TrackBookmarksModal
      trackId={7}
      trackTitle="Song"
      currentPositionMs={0}
      durationMs={60000}
      onSeek={vi.fn()}
      onClose={vi.fn()}
      onBookmarksUpdated={onBookmarksUpdated}
      currentLang="en"
    />,
  );
  return onBookmarksUpdated;
}

describe('TrackBookmarksModal delete all', () => {
  it('asks for confirmation before deleting every point of the track', async () => {
    let current = [...bookmarks];
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_track_bookmarks') return current;
      if (cmd === 'delete_all_track_bookmarks') {
        current = [];
        return 2;
      }
      return undefined;
    });
    const onUpdated = renderModal();

    fireEvent.click(await screen.findByRole('button', { name: loc.trackBookmarks.deleteAll }));
    expect(invokeMock).not.toHaveBeenCalledWith('delete_all_track_bookmarks', expect.anything());

    fireEvent.click(screen.getByRole('button', { name: loc.trackBookmarks.deleteAllConfirmYes }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('delete_all_track_bookmarks', { trackId: 7 }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(await screen.findByText(loc.trackBookmarks.noBookmarksFound)).toBeTruthy();
  });

  it('keeps the points when the confirmation is cancelled', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_track_bookmarks' ? bookmarks : undefined));
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: loc.trackBookmarks.deleteAll }));
    // The footer button; the dialog's X carries the same label.
    fireEvent.click(screen.getAllByRole('button', { name: loc.common.cancel }).at(-1)!);

    expect(invokeMock).not.toHaveBeenCalledWith('delete_all_track_bookmarks', expect.anything());
    expect(screen.getByRole('button', { name: loc.trackBookmarks.deleteAll })).toBeTruthy();
  });

  it('uses localized default marker name when input is left blank', async () => {
    invokeMock.mockImplementation(async (cmd: string) => {
      if (cmd === 'get_track_bookmarks') return bookmarks;
      if (cmd === 'add_track_bookmark') return 3;
      return undefined;
    });
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: loc.trackBookmarks.addBookmark }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('add_track_bookmark', {
        trackId: 7,
        name: 'Point 3',
        positionMs: 0,
      })
    );
  });
});

describe('TrackBookmarksModal time field', () => {
  const add = async (time: string) => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_track_bookmarks' ? bookmarks : undefined));
    render(
      <TrackBookmarksModal
        trackId={7}
        trackTitle="Song"
        currentPositionMs={5000}
        durationMs={7_200_000}
        onSeek={vi.fn()}
        onClose={vi.fn()}
        currentLang="en"
      />,
    );
    await screen.findByText('Intro');
    fireEvent.change(screen.getByLabelText(loc.trackBookmarks.timePlaceholder), { target: { value: time } });
    fireEvent.click(screen.getByRole('button', { name: loc.trackBookmarks.addBookmark }));
  };

  it.each([
    ['1:02:03', 3_723_000],
    ['1:24', 84_000],
    ['90', 90],
    ['', 5000],
  ])('saves "%s" at %i ms', async (time, positionMs) => {
    await add(time);
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('add_track_bookmark', { trackId: 7, name: 'Point 3', positionMs }),
    );
  });

  it('reports a time it cannot read and saves nothing', async () => {
    await add('soon');
    expect(await screen.findByText(loc.player.invalidTimeFormat)).toBeTruthy();
    expect(invokeMock).not.toHaveBeenCalledWith('add_track_bookmark', expect.anything());
  });
});
