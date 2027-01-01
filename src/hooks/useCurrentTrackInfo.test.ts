import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useCurrentTrackInfo } from './useCurrentTrackInfo';
import { clearPreloadedCoverCache } from './usePreloadedCover';
import type { TrackRecord, AlbumRecord, PlaybackStatus } from '../types/player';
import { getTranslations } from '../i18n';
import { broadcastTrackUpdate } from '../state/trackUpdates';
import { invokeMock } from '../test/ipcMock';

/** What the backend answers for a file without sound. */
const NO_WAVE = { track_id: null, sample_count: 0, peaks: [], bands: [], analyzer_version: 'fft-v1' };

beforeEach(() => {
  invokeMock.mockImplementation(async (command) => (command === 'get_track_waveform' ? NO_WAVE : null));
  clearPreloadedCoverCache();
});


type Options = Parameters<typeof useCurrentTrackInfo>[0];
const useInfo = (options: Omit<Options, 'currentRadioStation' | 'libraryVersion'> & Partial<Options>) =>
  useCurrentTrackInfo({ currentRadioStation: null, libraryVersion: 0, ...options });

describe('useCurrentTrackInfo', () => {
  const loc = getTranslations('en');

  const mockTrack1: TrackRecord = {
    id: 1,
    title: 'Test Song One',
    artist: 'Test Artist',
    album_artist: 'Test Artist',
    album_id: 10,
    path: '/music/test1.flac',
    duration_ms: 200000,
    format: 'flac',
    sample_rate: 44100,
    channels: 2,
    disc_no: 1,
    track_no: 1,
    bit_depth: 16,
    file_size: 10240,
    modified_time: 1234567,
    initial_key: '8B',
    bpm: 120,
  };

  const mockTrack2: TrackRecord = {
    id: 2,
    title: 'Test Song Two',
    artist: 'Second Artist',
    album_artist: 'Second Artist',
    album_id: 20,
    path: '/music/test2.flac',
    duration_ms: 180000,
    format: 'flac',
    sample_rate: 48000,
    channels: 2,
    disc_no: 1,
    track_no: 2,
    bit_depth: 24,
    file_size: 20480,
    modified_time: 1234568,
    initial_key: null,
    bpm: null,
  };

  const mockAlbum1: AlbumRecord = {
    id: 10,
    title: 'Test Album One',
    album_artist: 'Test Artist',
    year: 2024,
    cover_path: null,
  };

  const baseStatus: PlaybackStatus = {
    state: 'Playing',
    position_ms: 50000,
    duration_ms: 200000,
    volume: 1.0,
    engine: 'SoundTouch',
    capabilities: {
      engine: 'SoundTouch',
      name: 'SoundTouch',
      min_pitch_semitones: -12,
      max_pitch_semitones: 12,
      min_tempo_ratio: 0.5,
      max_tempo_ratio: 2.0,
      supports_formants: false,
      description: 'SoundTouch DSP',
    },
    pitch_semitones: 0,
    tempo_ratio: 1.0,
    rate_ratio: 1.0,
    current_track: {
      id: 'item-1',
      track_id: 1,
      uri: '/music/test1.flac',
      title: 'Test Song One',
      artist: 'Test Artist',
      album: 'Test Album One',
      duration_ms: 200000,
    },
  };

  /** Answers like the backend: the track with the id, or else the one at the path. */
  const libraryAnswer = (cmd: string, args: unknown): TrackRecord | typeof NO_WAVE | null => {
    if (cmd === 'get_track_waveform') return NO_WAVE;
    if (cmd !== 'get_library_track') return null;
    const { trackId, path } = args as { trackId: number | null; path: string | null };
    return [mockTrack1, mockTrack2].find((t) => (trackId ? t.id === trackId : t.path === path)) ?? null;
  };
  beforeEach(() => {
    invokeMock.mockImplementation(async (cmd, args) => libraryAnswer(cmd, args));
  });

  it('matches track and album from status', async () => {
    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: baseStatus,
        filePath: '',
        activeTrackId: null,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    await waitFor(() => expect(result.current.currentPlayingTrack?.id).toBe(1));
    expect(result.current.currentAlbum?.id).toBe(10);
    expect(result.current.effectiveDisplayTitle).toBe('Test Song One');
    expect(result.current.effectiveDisplayArtist).toBe('Test Artist');
  });

  it('matches track by activeTrackId or filePath fallback when status track is empty', async () => {
    const emptyStatus: PlaybackStatus = {
      ...baseStatus,
      current_track: undefined,
    };

    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: emptyStatus,
        filePath: '/music/test2.flac',
        activeTrackId: 2,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    await waitFor(() => expect(result.current.currentPlayingTrack?.id).toBe(2));
    expect(result.current.effectiveDisplayTitle).toBe('Test Song Two');
    expect(result.current.effectiveDisplayArtist).toBe('Second Artist');
  });

  it('names a file outside the library by its own tags, not after the song played before', async () => {
    const outside: PlaybackStatus = {
      ...baseStatus,
      current_track: {
        id: 'file-1',
        track_id: null,
        uri: '/downloads/outside.flac',
        title: 'Tagged title',
        artist: 'Tagged artist',
        album: null,
        duration_ms: 0,
      },
    };
    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: outside,
        filePath: '/downloads/outside.flac',
        activeTrackId: 1,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      }),
    );

    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith('update_mpris_metadata', expect.objectContaining({ title: 'Tagged title', artist: 'Tagged artist' })),
    );
    await act(async () => {});
    expect(result.current.effectiveDisplayTitle).toBe('Tagged title');
    expect(result.current.effectiveDisplayArtist).toBe('Tagged artist');
    expect(invokeMock).not.toHaveBeenCalledWith('update_mpris_metadata', expect.objectContaining({ title: 'Test Song One' }));
  });

  it('computes DSP combination and badge text for Bypass and active modes', async () => {
    const bypassStatus: PlaybackStatus = {
      ...baseStatus,
      engine: 'Bypass',
    };

    const { result: bypassResult } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: bypassStatus,
        filePath: '',
        activeTrackId: 1,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    expect(bypassResult.current.dspBadgeTitle).toBe('DSP Bypass');

    const activeDspStatus: PlaybackStatus = {
      ...baseStatus,
      engine: 'SoundTouch',
      tempo_ratio: 1.25,
      pitch_semitones: 2.0,
    };

    const { result: activeResult } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: activeDspStatus,
        filePath: '',
        activeTrackId: 1,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    expect(activeResult.current.dspCombination.totalSpeedRatio).toBe(1.25);
    expect(activeResult.current.dspBadgeTitle).toContain('SoundTouch');
    expect(activeResult.current.dspBadgeTitle).toContain('1.25x');
    expect(activeResult.current.dspBadgeTitle).toContain('+2.00st');
  });

  it('handles radio station title, artist and cover, and skips frontend MPRIS overwrite', () => {
    invokeMock.mockClear();
    const radioStatus: PlaybackStatus = {
      ...baseStatus,
      current_track: {
        id: 'radio-1',
        track_id: null,
        uri: 'http://stream.radio.fm/live',
        title: 'Anime FM',
        artist: 'Anime FM',
        album: 'Internet Radio',
        duration_ms: 0,
      },
      live_stream_title: 'DJ Anime - Epic Remix',
      live_stream_cover_url: null,
    };

    const { result, rerender } = renderHook(
      ({ status }: { status: PlaybackStatus }) =>
        useInfo({
          isLibraryEmpty: false,
          albums: [],
          status,
          filePath: 'http://stream.radio.fm/live',
          activeTrackId: null,
          trackDirectCover: null,
          setTrackDirectCover: vi.fn(),
          currentRadioStation: {
            name: 'Anime FM',
            url: 'http://stream.radio.fm/live',
            genre: 'J-Pop',
            coverUrl: '/radio-covers/radio-moe-jpop.png',
          },
          loc,
        }),
      { initialProps: { status: radioStatus } },
    );

    expect(result.current.effectiveDisplayTitle).toBe('DJ Anime - Epic Remix');
    expect(result.current.effectiveDisplayArtist).toBe('Anime FM');
    expect(result.current.currentCover).toBe('/radio-covers/radio-moe-jpop.png');
    expect(result.current.isCoverLoading).toBe(false);
    expect(invokeMock).not.toHaveBeenCalledWith('update_mpris_metadata', expect.anything());

    // Live song art goes through usePreloadedCover, so the station cover stays until it has loaded.
    rerender({ status: { ...radioStatus, live_stream_cover_url: 'https://cdn.example.com/song-cover.jpg' } });
    expect(result.current.currentCover).toBe('/radio-covers/radio-moe-jpop.png');
    expect(result.current.isCoverLoading).toBe(true);
  });

  it('loads real FFT waveform peaks and spectral bands via get_track_waveform and skips radio streams', async () => {
    invokeMock.mockImplementation(async (cmd, args) => {
      if (cmd === 'get_track_waveform') {
        return {
          track_id: 1,
          sample_count: 4,
          peaks: [0.1, 0.55, 0.9, 0.25],
          bands: [
            [0.8, 0.2, 0.1],
            [0.3, 0.9, 0.4],
            [0.95, 0.5, 0.2],
            [0.1, 0.3, 0.85],
          ],
          analyzer_version: 'fft-v1',
        };
      }
      return libraryAnswer(cmd, args);
    });

    const { result, rerender } = renderHook(
      ({ radio }) =>
        useInfo({
          isLibraryEmpty: false,
          albums: [mockAlbum1],
          status: baseStatus,
          filePath: radio ? 'http://stream.radio.fm/live' : '',
          activeTrackId: 1,
          trackDirectCover: null,
          setTrackDirectCover: vi.fn(),
          currentRadioStation: radio ? { name: 'Radio', url: 'http://stream.radio.fm/live', genre: 'J-Pop' } : null,
          loc,
        }),
      { initialProps: { radio: false } }
    );

    await waitFor(() => {
      expect(result.current.trackWaveformPeaks).toEqual([10, 55, 90, 25]);
    });
    expect(result.current.trackWaveformBands).toEqual([
      [0.8, 0.2, 0.1],
      [0.3, 0.9, 0.4],
      [0.95, 0.5, 0.2],
      [0.1, 0.3, 0.85],
    ]);
    expect(result.current.isWaveformLoading).toBe(false);
    expect(invokeMock).toHaveBeenCalledWith('get_track_waveform', {
      path: mockTrack1.path,
      trackId: 1,
      sampleCount: 960,
    });

    invokeMock.mockClear();
    rerender({ radio: true });
    await waitFor(() => {
      expect(result.current.trackWaveformPeaks).toEqual([]);
    });
    expect(result.current.trackWaveformBands).toEqual([]);
    expect(invokeMock).not.toHaveBeenCalledWith('get_track_waveform', expect.anything());
  });

  it('ignores stale get_track_waveform responses when switching tracks rapidly', async () => {
    const deferred: { resolve: ((val: unknown) => void) | null } = { resolve: null };
    invokeMock.mockImplementation((cmd, args) => {
      if (cmd !== 'get_track_waveform') return Promise.resolve(libraryAnswer(cmd, args));
      const { path } = args as { path: string };
      if (path === mockTrack1.path) {
        return new Promise((res) => {
          deferred.resolve = res;
        });
      }
      return Promise.resolve({
        track_id: 2,
        sample_count: 2,
        peaks: [0.4, 0.8],
        bands: [
          [0.2, 0.6, 0.1],
          [0.1, 0.2, 0.9],
        ],
        analyzer_version: 'fft-v1',
      });
    });

    const { result, rerender } = renderHook(
      ({ track }) =>
        useInfo({
          isLibraryEmpty: false,
          albums: [mockAlbum1],
          status: {
            ...baseStatus,
            current_track: {
              id: `item-${track.id}`,
              track_id: track.id,
              uri: track.path,
              title: track.title,
              artist: track.artist,
              album: null,
              duration_ms: track.duration_ms,
            },
          },
          filePath: track.path,
          activeTrackId: track.id,
          trackDirectCover: null,
          setTrackDirectCover: vi.fn(),
          loc,
        }),
      { initialProps: { track: mockTrack1 } }
    );

    rerender({ track: mockTrack2 });
    await waitFor(() => {
      expect(result.current.trackWaveformPeaks).toEqual([40, 80]);
    });

    // Now resolve the slow response for track 1 — it must NOT overwrite track 2's spectrum
    deferred.resolve?.({
      track_id: 1,
      sample_count: 2,
      peaks: [0.9, 0.9],
      bands: [
        [1, 0, 0],
        [1, 0, 0],
      ],
      analyzer_version: 'fft-v1',
    });

    await waitFor(() => {
      expect(result.current.trackWaveformPeaks).toEqual([40, 80]);
    });
  });

  it('clears stale trackDirectCover when switching to a track with no embedded cover', async () => {
    const setTrackDirectCover = vi.fn();
    renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [],
        status: {
          ...baseStatus,
          current_track: {
            id: 'item-2',
            track_id: 2,
            uri: mockTrack2.path,
            title: mockTrack2.title,
            artist: mockTrack2.artist,
            album: null,
            duration_ms: mockTrack2.duration_ms,
          },
        },
        filePath: mockTrack2.path,
        activeTrackId: 2,
        trackDirectCover: 'auralune-media://localhost/cover/track/1?s=256&v=old',
        setTrackDirectCover,
        loc,
      })
    );

    await waitFor(() => {
      expect(setTrackDirectCover).toHaveBeenCalledWith(null);
    });
  });

  it('does not fall back to a different artist album sharing the same album title', () => {
    const albumA: AlbumRecord = {
      id: 101,
      title: 'Adagio',
      album_artist: 'Artist A',
      year: 2007,
      cover_path: 'auralune-media://localhost/cover/album/101?s=256&v=artista',
    };
    const otherStatus: PlaybackStatus = {
      ...baseStatus,
      current_track: {
        id: 'dropped-adagio',
        track_id: null,
        uri: '/tmp/other_adagio.flac',
        title: 'Track',
        artist: 'Artist B',
        album: 'Adagio',
        duration_ms: 180000,
      },
    };
    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [albumA],
        status: otherStatus,
        filePath: '/tmp/other_adagio.flac',
        activeTrackId: null,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    expect(result.current.currentAlbum).toBeNull();
    expect(result.current.currentCover).toBeNull();
  });

  it('does not fall back to stale activeTrackId or local album when playing an auralune-provider stream', () => {
    const localAlbum: AlbumRecord = {
      id: 10,
      title: 'Local Album',
      album_artist: 'Local Artist',
      year: 2024,
      cover_path: 'auralune-media://localhost/cover/album/10',
    };
    const providerStatus: PlaybackStatus = {
      ...baseStatus,
      current_track: {
        id: 'provider-1',
        track_id: null,
        uri: 'auralune-provider://youtube/track/xyz',
        title: 'Remote Song',
        artist: 'Remote Artist',
        album: 'Remote Release',
        duration_ms: 0,
      },
      provider_cover_url: null,
    };

    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [localAlbum],
        status: providerStatus,
        filePath: 'auralune-provider://youtube/track/xyz',
        activeTrackId: 1,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      })
    );

    expect(result.current.currentPlayingTrack).toBeNull();
    expect(result.current.currentAlbum).toBeNull();
    expect(result.current.effectiveDisplayTitle).toBe('Remote Song');
    expect(result.current.effectiveDisplayArtist).toBe('Remote Artist');
  });

  it('updates fetched track favourite state immediately when broadcastTrackUpdate fires', async () => {
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'get_library_track') {
        return { ...mockTrack1, is_favorite: false };
      }
      return cmd === 'get_track_waveform' ? NO_WAVE : null;
    });

    const { result } = renderHook(() =>
      useInfo({
        isLibraryEmpty: false,
        albums: [mockAlbum1],
        status: baseStatus,
        filePath: '',
        activeTrackId: 1,
        trackDirectCover: null,
        setTrackDirectCover: vi.fn(),
        loc,
      }),
    );

    await waitFor(() => {
      expect(result.current.currentPlayingTrack?.id).toBe(1);
    });
    expect(result.current.currentPlayingTrack?.is_favorite).toBe(false);

    act(() => {
      broadcastTrackUpdate((prev) => prev.map((t) => (t.id === 1 ? { ...t, is_favorite: true } : t)));
    });

    expect(result.current.currentPlayingTrack?.is_favorite).toBe(true);
  });

  it('re-fetches the active track when libraryVersion increments', async () => {
    let calls = 0;
    invokeMock.mockImplementation(async (cmd) => {
      if (cmd === 'get_library_track') {
        calls += 1;
        return { ...mockTrack1, title: calls === 1 ? 'Before Edit' : 'After Edit' };
      }
      return cmd === 'get_track_waveform' ? NO_WAVE : null;
    });

    const { result, rerender } = renderHook(
      ({ version }) =>
        useInfo({
          isLibraryEmpty: false,
          albums: [mockAlbum1],
          status: baseStatus,
          filePath: '',
          activeTrackId: 1,
          trackDirectCover: null,
          setTrackDirectCover: vi.fn(),
          libraryVersion: version,
          loc,
        }),
      { initialProps: { version: 1 } },
    );

    await waitFor(() => {
      expect(result.current.currentPlayingTrack?.title).toBe('Before Edit');
    });

    rerender({ version: 2 });

    await waitFor(() => {
      expect(result.current.currentPlayingTrack?.title).toBe('After Edit');
    });
    expect(calls).toBe(2);
  });

  it('shows the own picture of a song at once when those of its album differ, and a new one after a change', async () => {
    let track = { ...mockTrack1, cover_hash: 'a' };
    const albums: AlbumRecord[] = [{ ...mockAlbum1, cover_path: '/shared.jpg', mixed_covers: true }];
    invokeMock.mockImplementation(async (command) => {
      if (command === 'get_track_waveform') return NO_WAVE;
      return command === 'get_library_track' ? track : null;
    });
    const status = {
      ...baseStatus,
      current_track: { id: 'q', track_id: 1, uri: mockTrack1.path, title: mockTrack1.title, artist: mockTrack1.artist, album: null, duration_ms: 1 },
    };
    const { result, rerender } = renderHook(
      (libraryVersion: number) =>
        useInfo({
          isLibraryEmpty: false, albums, status, filePath: mockTrack1.path, activeTrackId: 1,
          // Still that of the previous song.
          trackDirectCover: 'auralune-media://localhost/cover/track/2?s=256&v=1',
          setTrackDirectCover: vi.fn(), loc, libraryVersion,
        }),
      { initialProps: 1 },
    );
    await waitFor(() => expect(result.current.currentPlayingTrack?.id).toBe(1));
    const first = result.current.currentCover;
    expect(first).toContain('/cover/track/1?');

    track = { ...track, cover_hash: 'b', modified_time: track.modified_time + 1 };
    rerender(2);
    await waitFor(() => expect(result.current.currentPlayingTrack?.cover_hash).toBe('b'));
    expect(result.current.currentCover).toContain('/cover/track/1?');
    expect(result.current.currentCover).not.toBe(first);
  });

  it('shows only the own cover of a song without an album', async () => {
    const cover = (id: number) => `auralune-media://localhost/cover/track/${id}?s=256&v=1`;
    const none: AlbumRecord = { ...mockAlbum1, title: 'Unknown Album', cover_path: '/shared.jpg', is_placeholder: true };
    const shown = (trackDirectCover: string | null) =>
      renderHook(() =>
        useInfo({
          isLibraryEmpty: false,
          albums: [none],
          status: {
            ...baseStatus,
            current_track: {
              id: 'q', track_id: 1, uri: mockTrack1.path, title: mockTrack1.title, artist: mockTrack1.artist, album: null, duration_ms: 1,
            },
          },
          filePath: mockTrack1.path,
          activeTrackId: 1,
          trackDirectCover,
          setTrackDirectCover: vi.fn(),
          loc,
        }),
      );
    const own = shown(cover(1)).result;
    await waitFor(() => expect(own.current.currentPlayingTrack?.id).toBe(1));
    expect(own.current.currentCover).toBe(cover(1));

    const previousSong = shown(cover(2)).result;
    await waitFor(() => expect(previousSong.current.currentPlayingTrack?.id).toBe(1));
    expect(previousSong.current.currentCover).toBeNull();
  });
});
