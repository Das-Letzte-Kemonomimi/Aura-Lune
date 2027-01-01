import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { TrackBookmarksModal } from './TrackBookmarksModal';
import { invokeMock } from '../../test/ipcMock';
import { getTranslations } from '../../i18n';

afterEach(cleanup);

const loc = getTranslations('en');
const bookmarks = [
  { id: 1, track_id: 7, name: 'Intro', position_ms: 1000, created_at: 0 },
  { id: 2, track_id: 7, name: 'Drop', position_ms: 9000, created_at: 0 },
];

const modal = (trackId: number, onBookmarksUpdated = vi.fn()) => (
  <TrackBookmarksModal
      trackId={trackId}
      trackTitle="Song"
      currentPositionMs={0}
      durationMs={60000}
      onSeek={vi.fn()}
      onClose={vi.fn()}
      onBookmarksUpdated={onBookmarksUpdated}
      onExportRange={vi.fn()}
      onSetAsLoop={vi.fn()}
      currentLang="en"
    />
);

function renderModal(onBookmarksUpdated = vi.fn()) {
  render(modal(7, onBookmarksUpdated));
  return onBookmarksUpdated;
}

it('shows the points of the next track in the same dialog, also when those of the last one arrive late', async () => {
  const answers = new Map<number, (found: typeof bookmarks) => void>();
  invokeMock.mockImplementation((_cmd: string, args?: { trackId: number }) =>
    new Promise((resolve) => answers.set(args!.trackId, resolve)));
  const { rerender } = render(modal(7));
  const dialog = screen.getByRole('dialog');
  const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: loc.trackBookmarks.namePlaceholder });
  fireEvent.change(nameField(), { target: { value: 'Half typed' } });

  rerender(modal(8));
  await act(async () => answers.get(8)!([{ ...bookmarks[0], track_id: 8, name: 'Solo' }]));
  await act(async () => answers.get(7)!(bookmarks));

  expect(screen.getByText('Solo')).toBeTruthy();
  expect(screen.queryByText('Drop')).toBeNull();
  expect(screen.getByRole('dialog')).toBe(dialog);
  expect(nameField().value).toBe('Half typed');
});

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

    const question = within(screen.getByRole('dialog', { name: loc.trackBookmarks.deleteAll }));
    fireEvent.click(question.getByRole('button', { name: loc.trackBookmarks.deleteAll }));
    await waitFor(() => expect(invokeMock).toHaveBeenCalledWith('delete_all_track_bookmarks', { trackId: 7 }));
    await waitFor(() => expect(onUpdated).toHaveBeenCalled());
    expect(await screen.findByText(loc.trackBookmarks.noBookmarksFound)).toBeTruthy();
  });

  it('keeps the points when the confirmation is cancelled', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_track_bookmarks' ? bookmarks : undefined));
    renderModal();

    fireEvent.click(await screen.findByRole('button', { name: loc.trackBookmarks.deleteAll }));
    fireEvent.click(screen.getByRole('button', { name: loc.common.cancel }));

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

describe('TrackBookmarksModal rows', () => {
  it('jumps to a point, and renames it in place', async () => {
    invokeMock.mockImplementation(async (cmd: string) => (cmd === 'get_track_bookmarks' ? bookmarks : undefined));
    const onSeek = vi.fn();
    render(<TrackBookmarksModal {...modal(7).props} onSeek={onSeek} />);
    await screen.findByText('Drop');

    fireEvent.click(screen.getAllByRole('button', { name: loc.trackBookmarks.seekAndPlay })[1]);
    expect(onSeek).toHaveBeenCalledExactlyOnceWith(9000);

    fireEvent.click(screen.getAllByRole('button', { name: loc.trackBookmarks.rename })[1]);
    const field = screen.getByRole('textbox', { name: loc.trackBookmarks.rename });
    fireEvent.change(field, { target: { value: 'Chorus' } });
    fireEvent.click(screen.getByRole('button', { name: loc.trackBookmarks.saveName }));
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('update_track_bookmark', { bookmarkId: 2, name: 'Chorus' }),
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: loc.trackBookmarks.saveName })).toBeNull());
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
        onBookmarksUpdated={vi.fn()}
        onExportRange={vi.fn()}
        onSetAsLoop={vi.fn()}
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
