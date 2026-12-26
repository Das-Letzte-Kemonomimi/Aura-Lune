// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { DEFAULT_PLAYBACK_STATUS, type TrackRecord } from '../types/player';
import { useBigScreenProps, type UseBigScreenPropsOptions } from './useBigScreenProps';
import { NO_PLAYLIST_ORIGINS } from '../utils/playlistOrigins';
import type { DspCombinationInfo } from '../views/dsp/DspStudioView';

const MOCK_DSP_COMBINATION: DspCombinationInfo = {
  pitchSt: 0,
  tempoRatio: 1,
  rateRatio: 1,
  rateSemitones: 0,
  totalPitchSemitones: 0,
  totalSpeedRatio: 1,
  totalKey: null,
  totalBpm: null,
  hasPitch: false,
  hasTempo: false,
  hasRate: false,
  isCombined: false,
  engine: 'Bypass',
};

function makeTrack(overrides: Partial<TrackRecord> = {}): TrackRecord {
  return {
    id: 42,
    title: 'Night Dancer',
    artist: 'imase',
    album_artist: 'imase',
    album_id: 9,
    disc_no: 1,
    track_no: 1,
    bit_depth: 24,
    sample_rate: 96_000,
    channels: 2,
    file_size: 40_000_000,
    modified_time: 0,
    path: '/music/night.flac',
    duration_ms: 210_000,
    format: 'FLAC',
    play_count: 5,
    last_played_at: null,
    is_favorite: true,
    bpm: 117,
    ...overrides,
  };
}

function makeOptions(overrides: Partial<UseBigScreenPropsOptions> = {}): UseBigScreenPropsOptions {
  return {
    status: {
      ...DEFAULT_PLAYBACK_STATUS,
      state: 'Playing',
      engine: 'RubberBand',
      current_track: {
        id: 'q-1',
        track_id: 42,
        uri: '/music/night.flac',
        title: 'Night Dancer',
        artist: 'imase',
        album: 'Bonsai',
        duration_ms: 210_000,
      },
    },
    filePath: '/music/night.flac',
    currentPlayingTrack: makeTrack(),
    currentAlbum: null,
    albums: [],
    currentCover: '/covers/bonsai.jpg',
    isCoverLoading: false,
    effectiveDisplayTitle: 'Night Dancer',
    effectiveDisplayArtist: 'imase',
    cleanLiveTitle: null,
    trackWaveformPeaks: [0.2, 0.8],
    trackWaveformBands: null,
    isWaveformLoading: false,
    activeTrackKeyBpm: { bpm: 117, key: '8A' },
    handleToggleStopAfterCurrent: vi.fn(),
    handleCancelSleepTimer: vi.fn(),
    handleOpenAlbumInLibrary: vi.fn(),
    showMessage: vi.fn(),
    dspCombination: MOCK_DSP_COMBINATION,
    dspBadgeTitle: 'RubberBand',
    dspManager: {
      activeDspVibe: null,
      handleApplyDspVibe: vi.fn(),
    } as unknown as UseBigScreenPropsOptions['dspManager'],
    playbackController: {
      loopPointA: null,
      loopPointB: null,
      currentBookmark: null,
      currentTrackBookmarks: [],
      handlePlayPause: vi.fn(),
      handlePrevious: vi.fn(),
      handleNext: vi.fn(),
      handleSeek: vi.fn(),
      handleSeekPreview: vi.fn(),
      handleSeekCommit: vi.fn(),
      handleSeekCancel: vi.fn(),
      handleVolumeChange: vi.fn(),
      handleToggleMute: vi.fn(),
      handleToggleShuffle: vi.fn(),
      handleCycleLoopMode: vi.fn(),
    } as unknown as UseBigScreenPropsOptions['playbackController'],
    playbackQueue: {
      queue: {
        items: [],
        current_index: null,
        loop_mode: 'None',
        shuffle: false,
        shuffle_order: [],
        shuffle_cursor: 0,
      },
      playQueueIndex: vi.fn(),
    } as unknown as UseBigScreenPropsOptions['playbackQueue'],
    libraryActions: {
      handleSaveBookmark: vi.fn(),
      handleToggleFavorite: vi.fn(),
    } as unknown as UseBigScreenPropsOptions['libraryActions'],
    modalManager: {
      setIsAudioPathModalOpen: vi.fn(),
      setIsLoFiModalOpen: vi.fn(),
      setIsLoopEditorOpen: vi.fn(),
    } as unknown as UseBigScreenPropsOptions['modalManager'],
    queueOrigins: NO_PLAYLIST_ORIGINS,
    infinityQueue: false,
    language: 'en',
    volumeUnit: 'db',
    formatVolumeValue: (g) => `${Math.round(g * 100)}%`,
    onToggleVolumeUnit: vi.fn(),
    visualMode: 'turntable',
    onVisualModeChange: vi.fn(),
    vinylRpm: 45,
    onVinylRpmChange: vi.fn(),
    tapeType: 'SAKURA_PINK',
    onTapeTypeChange: vi.fn(),
    tapeSpeed: '3.75',
    onTapeSpeedChange: vi.fn(),
    ambienceMode: 'sakura',
    ambienceOpacity: 0.6,
    onOpenCoverPicker: vi.fn(),
    onUploadCustomCoverDirect: vi.fn(),
    onCreateStemProject: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('useBigScreenProps', () => {
  it('syncs showcase hardware preferences, library favorite action, and fallback cover picker album', () => {
    const onOpenCoverPicker = vi.fn();
    const handleToggleFavorite = vi.fn();

    const opts = makeOptions({
      onOpenCoverPicker,
      libraryActions: {
        handleSaveBookmark: vi.fn(),
        handleToggleFavorite,
      } as unknown as UseBigScreenPropsOptions['libraryActions'],
    });

    const { result } = renderHook(() => useBigScreenProps(opts));

    expect(result.current.visualMode).toBe('turntable');
    expect(result.current.vinylRpm).toBe(45);
    expect(result.current.tapeType).toBe('SAKURA_PINK');
    expect(result.current.tapeSpeed).toBe('3.75');
    expect(result.current.isRadioStream).toBe(false);

    result.current.onToggleFavorite?.();
    expect(handleToggleFavorite).toHaveBeenCalledWith(42);

    result.current.onMatchCover?.();
    expect(onOpenCoverPicker).toHaveBeenCalledWith(
      expect.objectContaining({ id: 0, title: 'Bonsai', album_artist: 'imase' }),
    );
  });

  it('disables favorite toggling on radio streams', () => {
    const opts = makeOptions({
      status: {
        ...DEFAULT_PLAYBACK_STATUS,
        state: 'Playing',
        current_track: {
          id: 'radio-1',
          track_id: null,
          uri: 'https://radio.example/stream.mp3',
          title: 'Radio Stream',
          artist: 'Station',
          album: null,
          duration_ms: 0,
        },
      },
      filePath: 'https://radio.example/stream.mp3',
    });

    const { result } = renderHook(() => useBigScreenProps(opts));
    expect(result.current.isRadioStream).toBe(true);
    expect(result.current.onToggleFavorite).toBeUndefined();
  });

  it('offers no album cover for a song without an album', () => {
    const currentAlbum = { id: 4, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true };
    const { result } = renderHook(() => useBigScreenProps(makeOptions({ currentAlbum })));
    expect(result.current.onMatchCover).toBeUndefined();
    expect(result.current.onUploadCover).toBeUndefined();
  });
});
