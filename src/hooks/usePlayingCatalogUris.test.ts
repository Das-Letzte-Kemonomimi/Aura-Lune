import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { invoke } from '../api/ipc';
import { usePlayingCatalogUris } from './usePlayingCatalogUris';

vi.mock('../api/ipc', () => ({ invoke: vi.fn() }));
const invokeMock = vi.mocked(invoke);

describe('usePlayingCatalogUris', () => {
  beforeEach(() => invokeMock.mockReset());

  it('is the address of a stream, without asking the library', () => {
    const { result } = renderHook(() => usePlayingCatalogUris({ uri: 'auralune-provider://youtube/track/x', track_id: null }));
    expect(result.current).toEqual(['auralune-provider://youtube/track/x']);
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('names every video a playing download came from, and forgets them with the song', async () => {
    const uris = ['auralune-provider://youtube/track/asked', 'auralune-provider://youtube/track/got'];
    invokeMock.mockResolvedValueOnce(uris);
    const { result, rerender } = renderHook((item) => usePlayingCatalogUris(item), {
      initialProps: { uri: '/music/song.opus', track_id: 7 },
    });
    await waitFor(() => expect(result.current).toEqual(uris));
    expect(invokeMock).toHaveBeenCalledWith('get_track_catalog_uris', { trackId: 7 });

    invokeMock.mockRejectedValueOnce(new Error('no library'));
    rerender({ uri: '/music/other.opus', track_id: 8 });
    expect(result.current).toEqual([]);
  });
});
