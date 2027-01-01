// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../i18n';
import type { DescribedPlaylist } from '../../types/discovery';
import { TestAppContexts } from '../../test/appContexts';
import { invokeMock } from '../../test/ipcMock';
import { PLAYLISTS_CHANGED_EVENT, requestDescribePlaylist } from '../../state/describePlaylist';
import { modelFocusStore } from '../../state/settingsData';
import { fmt } from '../../utils/fmt';
import { DescribePlaylistHost } from './DescribePlaylistHost';

const loc = getTranslations('en');

const item = (id: number, title: string) => ({
  id: `describe-${id}`,
  track_id: id,
  uri: `/m/${id}.flac`,
  title,
  artist: 'Aiko',
  album: null,
  duration_ms: 1000,
});

const found: DescribedPlaylist = {
  tracks: [item(1, 'Drizzle'), item(2, 'Window Seat')],
  filters: ['favourites'],
  sound: 'used',
};

async function ask(text: string, result: DescribedPlaylist) {
  invokeMock.mockImplementation(async (command) => (command === 'describe_playlist' ? result : 1));
  const showMessage = vi.fn();
  render(
    <TestAppContexts preferences={{ showMessage }}>
      <DescribePlaylistHost />
    </TestAppContexts>,
  );
  act(() => requestDescribePlaylist());
  const input = await screen.findByLabelText(loc.describe.label);
  fireEvent.change(input, { target: { value: text } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: loc.describe.find }));
  });
  return showMessage;
}

describe('describe a playlist', () => {
  afterEach(cleanup);

  it('lists the songs found and the filters it understood', async () => {
    await ask('favourites, rainy night', found);

    expect(invokeMock).toHaveBeenCalledWith('describe_playlist', { description: 'favourites, rainy night' });
    expect(screen.getByText('Drizzle')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain(fmt(loc.describe.filters, 'favourites'));
  });

  it('saves the songs as a playlist named after the description', async () => {
    const showMessage = await ask('rainy night', found);
    const changed = vi.fn();
    window.addEventListener(PLAYLISTS_CHANGED_EVENT, changed);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: loc.describe.save }));
    });
    window.removeEventListener(PLAYLISTS_CHANGED_EVENT, changed);

    expect(invokeMock).toHaveBeenCalledWith('create_playlist_from_tracks', { name: 'rainy night', trackIds: [1, 2] });
    expect(changed).toHaveBeenCalled();
    expect(showMessage).toHaveBeenCalledWith(fmt(loc.describe.saved, 'rainy night'));
  });

  it('plays the songs and closes', async () => {
    await ask('rainy night', found);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: loc.describe.play }));
    });

    expect(invokeMock).toHaveBeenCalledWith('set_queue', { items: found.tracks, startIndex: 0 });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('explains that a mood needs the model and goes to it', async () => {
    await ask('rainy night', { tracks: [], filters: [], sound: 'no_model' });

    expect(screen.getByText(loc.describe.noModel)).toBeTruthy();
    expect(screen.getByText(loc.describe.nothing)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: loc.tools.openSettings }));
    expect(modelFocusStore.get()).toBe('clap_text');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
