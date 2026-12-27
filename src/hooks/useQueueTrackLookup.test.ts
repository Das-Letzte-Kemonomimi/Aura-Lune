import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { broadcastTrackUpdate } from '../state/trackUpdates';
import { invokeMock } from '../test/ipcMock';
import type { AlbumRecord, TrackRecord } from '../types/library';
import type { QueueItem } from '../types/queue';
import { resolveQueueTrackMetaFromLookup } from '../views/player/queueTrackMeta';
import { useQueueTrackLookup } from './useQueueTrackLookup';

const item = (id: string, over: Partial<QueueItem>): QueueItem => ({
  id,
  track_id: null,
  uri: `/music/${id}.flac`,
  title: id,
  artist: 'Aimer',
  album: null,
  duration_ms: 1000,
  ...over,
});
const track = (id: number, path: string) =>
  ({ id, path, title: `Track ${id}`, album_id: 5, format: 'FLAC', bit_depth: 24, sample_rate: 96_000, is_favorite: false }) as TrackRecord;

const albums = [{ id: 5, title: 'Daydream', album_artist: 'Aimer', cover_path: '/covers/5.jpg' } as AlbumRecord];
const byId = item('byId', { track_id: 1 });
const byUri = item('byUri', { uri: 'file:///music/loose.flac' });
const stream = item('stream', { uri: 'https://radio.example/live' });
const provider = item('provider', { uri: 'auralune-provider://youtube/track/abc' });

const lookups = () => invokeMock.mock.calls.filter(([cmd]) => cmd === 'get_library_tracks_by_ids');

beforeEach(() => {
  invokeMock.mockImplementation(async (cmd: string) => {
    if (cmd === 'get_library_tracks_by_ids') return [track(1, '/music/byId.flac')];
    if (cmd === 'find_library_tracks') return [{ track: track(2, '/music/loose.flac'), album: 'Daydream' }];
    return undefined;
  });
});
afterEach(cleanup);

describe('useQueueTrackLookup', () => {
  it('fetches only the queued library tracks, by id or by path', async () => {
    const items = [byId, byUri, stream, provider];
    const { result } = renderHook(() => useQueueTrackLookup(items, albums));

    await waitFor(() => expect(result.current.trackById.size).toBe(2));
    expect(invokeMock).toHaveBeenCalledWith('get_library_tracks_by_ids', { trackIds: [1] });
    expect(invokeMock).toHaveBeenCalledWith('find_library_tracks', { paths: ['file:///music/loose.flac'] });
    expect(resolveQueueTrackMetaFromLookup(byId, result.current)).toMatchObject({
      track: { id: 1 },
      cover: '/covers/5.jpg',
      bitDepth: 24,
    });
    // Found although the queue holds a file:// URI and the library a path.
    expect(resolveQueueTrackMetaFromLookup(byUri, result.current).track?.id).toBe(2);
  });

  it('fetches again when the library reloads, but not when the queue is only reordered', async () => {
    const { result, rerender } = renderHook(({ items, list }) => useQueueTrackLookup(items, list), {
      initialProps: { items: [byId, stream], list: albums },
    });
    await waitFor(() => expect(result.current.trackById.size).toBe(1));

    rerender({ items: [stream, byId], list: albums });
    expect(lookups()).toHaveLength(1);
    rerender({ items: [stream, byId], list: [...albums] });
    await waitFor(() => expect(lookups()).toHaveLength(2));
  });

  it('shows the songs known by id while the look for files on a stalled drive hangs', async () => {
    invokeMock.mockImplementation((cmd: string) =>
      cmd === 'get_library_tracks_by_ids' ? Promise.resolve([track(1, '/music/byId.flac')]) : new Promise(() => {}),
    );
    const items = [byId, byUri];
    const { result } = renderHook(() => useQueueTrackLookup(items, albums));

    await waitFor(() => expect(result.current.trackById.get(1)).toBeTruthy());
  });

  it('follows single-track updates', async () => {
    const items = [byId];
    const { result } = renderHook(() => useQueueTrackLookup(items, albums));
    await waitFor(() => expect(result.current.trackById.size).toBe(1));

    act(() => broadcastTrackUpdate((prev) => prev.map((t) => (t.id === 1 ? { ...t, is_favorite: true } : t))));
    expect(result.current.trackById.get(1)?.is_favorite).toBe(true);
  });
});
