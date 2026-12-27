import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { TestAppContexts } from '../../../test/appContexts';
import { invokeMock } from '../../../test/ipcMock';
import { fmt } from '../../../utils/fmt';
import type { CueSheetDto, CueTrackDto } from '../CueSheetModal';
import { CueSheetModalHost } from './libraryModalHosts';

const loc = getTranslations('en');

function cueTrack(number: number, audio_file: string, start_offset_ms = 0): CueTrackDto {
  return { number, title: `Song ${number}`, performer: 'Band', audio_file, start_offset_ms, end_offset_ms: null, duration_ms: null };
}

const addItemsToQueue = vi.fn();
const handleLoadAndPlay = vi.fn();

/** Opens the dialog and reads a sheet with these tracks. `library` holds the known files by name. */
async function openSheet(tracks: CueTrackDto[], sheet: Partial<CueSheetDto> = {}, library: Record<string, object> = {}) {
  invokeMock.mockImplementation(async (cmd, args) => {
    if (cmd === 'find_library_track_by_file_name') return library[args.fileName] ?? null;
    if (cmd !== 'parse_cue_sheet_content') return undefined;
    return {
      file_path: tracks[tracks.length - 1].audio_file,
      album_title: 'The Album',
      album_artist: 'Album Band',
      genre: null,
      date: null,
      tracks,
      ...sheet,
    };
  });
  render(
    <TestAppContexts
      preferences={{ showMessage: vi.fn() }}
      modals={{ setIsCueModalOpen: vi.fn() }}
      library={{ handleLoadAndPlay }}
      playback={{ addItemsToQueue }}
    >
      <CueSheetModalHost />
    </TestAppContexts>,
  );
  fireEvent.change(await screen.findByRole('textbox'), { target: { value: 'FILE' } });
  fireEvent.click(screen.getByRole('button', { name: loc.cueSheet.parseBtn }));
  await screen.findByText('Song 1');
}

async function addAll(label: string) {
  fireEvent.click(screen.getByRole('button', { name: label }));
  await waitFor(() => expect(addItemsToQueue).toHaveBeenCalledTimes(1));
  return addItemsToQueue.mock.calls[0];
}

beforeEach(() => {
  cleanup();
  addItemsToQueue.mockReset();
  handleLoadAndPlay.mockReset();
});

describe('CueSheetModalHost', () => {
  it('queues the file of a single-file album once, as the album', async () => {
    await openSheet([cueTrack(1, 'album.flac'), cueTrack(2, 'album.flac', 60000)], {}, {
      'album.flac': { id: 7, path: '/music/album.flac', artist: 'Tag Artist', album_id: null, duration_ms: 2400000 },
    });

    const [items, message] = await addAll(loc.library.addAlbumToQueue);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      track_id: 7,
      uri: '/music/album.flac',
      title: 'The Album',
      artist: 'Album Band',
      duration_ms: 2400000,
    });
    expect(message).toBe(fmt(loc.notifications.addedToQueueEndMsg, 'The Album'));
  });

  it('names a single-file album without a title after its file', async () => {
    await openSheet([cueTrack(1, 'rips/album.flac'), cueTrack(2, 'rips/album.flac')], { album_title: null });

    const [items] = await addAll(loc.library.addAlbumToQueue);

    expect(items[0].title).toBe('album.flac');
  });

  it('queues every song of a sheet with one file per track', async () => {
    await openSheet([cueTrack(1, '01.flac'), cueTrack(2, '02.flac')]);

    const [items, message] = await addAll(loc.cueSheet.addAllToQueue);

    expect(items.map((i: { uri: string; title: string }) => [i.uri, i.title])).toEqual([
      ['01.flac', 'Song 1'],
      ['02.flac', 'Song 2'],
    ]);
    expect(message).toBe(fmt(loc.notifications.cueTracksAdded, '2'));
  });

  it('tells apart the files that hold several tracks each', async () => {
    await openSheet([cueTrack(1, 'a.flac'), cueTrack(2, 'a.flac'), cueTrack(3, 'b.flac'), cueTrack(4, 'b.flac')]);

    const [items, message] = await addAll(loc.library.addAlbumToQueue);

    expect(items.map((i: { title: string }) => i.title)).toEqual(['The Album (a.flac)', 'The Album (b.flac)']);
    expect(message).toBe(fmt(loc.notifications.cueFilesAdded, '2'));
  });

  it('plays a track from its own file', async () => {
    await openSheet([cueTrack(1, '01.flac', 500), cueTrack(2, '02.flac')]);

    fireEvent.click(screen.getAllByRole('button', { name: loc.cueSheet.playFromIndexTooltip })[0]);

    await waitFor(() => expect(handleLoadAndPlay).toHaveBeenCalledWith('01.flac', 500));
  });

  it('plays the file typed in for a single-file sheet', async () => {
    await openSheet([cueTrack(1, 'album.wav'), cueTrack(2, 'album.wav', 60000)]);

    fireEvent.change(screen.getByDisplayValue('album.wav'), { target: { value: 'album.flac' } });
    fireEvent.click(screen.getAllByRole('button', { name: loc.cueSheet.playFromIndexTooltip })[1]);

    await waitFor(() => expect(handleLoadAndPlay).toHaveBeenCalledWith('album.flac', 60000));
  });
});
