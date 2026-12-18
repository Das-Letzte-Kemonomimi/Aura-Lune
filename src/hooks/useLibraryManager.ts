import React, { useState, useMemo, useRef, useCallback, useLayoutEffect, useEffect, useDeferredValue } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  TrackRecord,
  AlbumRecord,
  ScanSummaryDto,
  SampleTrackDto,
  AlbumCoverUpdatedPayload,
  CoverSyncDispatchResult,
  CoverSyncProgress,
} from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import { normalizeStr } from '../utils/textNormalize';
import { fmt } from '../utils/fmt';
import {
  LIBRARY_SORT_FIELDS,
  defaultSortOrder,
  forgottenGemScore,
  isForgottenGem,
  trackComparator,
  type LibrarySortField,
} from '../views/library/sections/trackModel';
import {
  albumYearSortValue,
  buildAlbumMinYearMap,
  compareOptionalNumber,
} from '../views/library/sections/albumModel';
import { parseBoolean, parseOneOf, usePersistedState } from './usePersistedState';
import { useTauriEvent } from './useTauriEvent';
import { useLibraryRefresh } from './useLibraryRefresh';
import { useLibraryFolders } from './useLibraryFolders';
import { savedSmartFilter, useSmartPlaylists, type SavedSmartFilter } from './useSmartPlaylists';
import { splitTagValues } from '../utils/tagValues';

export type { LibrarySortField };
export type AlbumSortField = 'title' | 'artist' | 'year' | 'tracks' | 'duration';
export type AlbumViewMode = 'grid' | 'list';
export type AlbumGridSize = 'compact' | 'medium' | 'large';
/** A built-in smart collection, or a smart playlist the user saved. */
export type SmartPlaylistFilter =
  | 'all' | 'favorites' | 'history' | 'top_played' | 'hires' | 'forgotten' | 'high_bpm' | 'top_rated' | 'downloaded'
  | SavedSmartFilter;

const parseAlbumViewMode = (raw: string): AlbumViewMode | undefined =>
  raw === 'grid' || raw === 'list' ? raw : undefined;
const parseLibrarySortField = parseOneOf(LIBRARY_SORT_FIELDS);
const parseSortOrder = parseOneOf(['asc', 'desc'] as const);
const parseAlbumGridSize = (raw: string): AlbumGridSize | undefined =>
  raw === 'compact' || raw === 'medium' || raw === 'large' ? raw : undefined;

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const COVER_BATCH_INTERVAL_MS = 500;

interface AlbumTextMeta {
  title: string;
  titleNorm: string;
  albumArtist: string;
  albumArtistNorm: string;
  year: number;
}

interface TrackSearchEntry {
  title: string;
  artist: string;
  albumArtist: string;
  albumTitle: string;
  composer: string;
  path: string;
  formatLower: string;
  combined: string;
}

function parseAlbumTextMap(signature: string): Map<number, AlbumTextMeta> {
  const rows = JSON.parse(signature) as Array<[number, string, string, number]>;
  const map = new Map<number, AlbumTextMeta>();
  for (const [id, title, albumArtist, year] of rows) {
    map.set(id, {
      title,
      titleNorm: normalizeStr(title),
      albumArtist,
      albumArtistNorm: normalizeStr(albumArtist),
      year,
    });
  }
  return map;
}

export interface UseLibraryManagerOptions {
  mainContentRef: React.RefObject<HTMLElement | null>;
  status?: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: (id: number | null) => void;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
}

export function useLibraryManager({
  mainContentRef,
  setStatus,
  setFilePath,
  setActiveTrackId,
  showMessage,
  loc,
}: UseLibraryManagerOptions) {
  // 1. Tracks & Albums state
  const [tracks, setTracks] = useState<TrackRecord[]>([]);
  const [albums, setAlbums] = useState<AlbumRecord[]>([]);
  const [librarySubView, setLibrarySubView] = useState<'tracks' | 'albums' | 'artists'>('tracks');
  const [selectedArtistName, setSelectedArtistName] = useState<string | null>(null);

  // 2. Search & Filters state
  const [librarySearch, setLibrarySearch] = useState('');
  const [libraryFormatFilter, setLibraryFormatFilter] = useState<'all' | 'flac' | 'mp3' | 'opus' | 'wav' | 'lossless'>('all');
  const [isFacetsFilterEnabled, setIsFacetsFilterEnabled] = useState<boolean>(false);
  const [facetSelectedArtist, setFacetSelectedArtist] = useState<string | null>(null);
  const [facetSelectedComposer, setFacetSelectedComposer] = useState<string | null>(null);
  const [facetSelectedAlbumId, setFacetSelectedAlbumId] = useState<number | null>(null);
  const [facetSelectedFormat, setFacetSelectedFormat] = useState<string | null>(null);
  const [smartPlaylistFilter, setSmartPlaylistFilterState] = useState<SmartPlaylistFilter>('all');
  const [forgottenNowSeconds, setForgottenNowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const setSmartPlaylistFilter = useCallback((next: SmartPlaylistFilter) => {
    if (next === 'forgotten') {
      setForgottenNowSeconds(Math.floor(Date.now() / 1000));
    }
    setSmartPlaylistFilterState(next);
  }, []);
  const [hideDuplicates, setHideDuplicates] = usePersistedState('auralune_hide_duplicates', false, { parse: parseBoolean });

  // 3. Sorting state
  const [sortField, setSortField] = usePersistedState<LibrarySortField>('auralune_library_sort_field', 'default', { parse: parseLibrarySortField });
  const [sortOrder, setSortOrder] = usePersistedState<'asc' | 'desc'>('auralune_library_sort_order', 'asc', { parse: parseSortOrder });
  const [albumSortField, setAlbumSortField] = useState<AlbumSortField>('title');
  const [albumSortOrder, setAlbumSortOrder] = useState<'asc' | 'desc'>('asc');
  const [albumViewMode, setAlbumViewMode] = usePersistedState<AlbumViewMode>('auralune_album_view_mode', 'grid', { parse: parseAlbumViewMode });
  const [albumGridSize, setAlbumGridSize] = usePersistedState<AlbumGridSize>('auralune_album_grid_size', 'medium', { parse: parseAlbumGridSize });
  const [albumCoverFilter, setAlbumCoverFilter] = useState<'all' | 'with-cover' | 'missing-cover'>('all');

  const handleSort = useCallback((field: LibrarySortField) => {
    if (sortField === field) {
      setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortOrder(defaultSortOrder(field));
    }
  }, [setSortField, setSortOrder, sortField]);

  // A saved smart playlist opens in its own order, so any table sort is cleared.
  const selectSmartPlaylist = useCallback((id: number | null) => {
    if (id === null) {
      setSmartPlaylistFilter('all');
      return;
    }
    setSmartPlaylistFilter(savedSmartFilter(id));
    setSortField('default');
    setSortOrder('asc');
  }, [setSmartPlaylistFilter, setSortField, setSortOrder]);
  const smartPlaylists = useSmartPlaylists({
    tracks,
    filter: smartPlaylistFilter,
    onSelect: selectSmartPlaylist,
    showMessage,
    loc,
  });
  const smartRank = smartPlaylists.rank;

  // 4. Scanning state
  const [isScanFolderOpen, setIsScanFolderOpen] = useState(false);
  const [scanFolder, setScanFolder] = useState<string>('');
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanResult, setScanResult] = useState<ScanSummaryDto | null>(null);

  // 5. Album detail drilldown & batched background cover updates
  const [selectedAlbumDetail, setSelectedAlbumDetail] = useState<AlbumRecord | null>(null);
  const pendingCoverUpdatesRef = useRef<Map<number, AlbumCoverUpdatedPayload>>(new Map());
  const coverBatchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushCoverUpdates = useCallback(() => {
    coverBatchTimerRef.current = null;
    const pending = pendingCoverUpdatesRef.current;
    if (pending.size === 0) return;
    const updates = new Map(pending);
    pending.clear();

    setAlbums((prev) =>
      prev.map((a) => {
        const patch = updates.get(a.id);
        return patch
          ? { ...a, cover_path: patch.cover_path, release_mbid: patch.release_mbid ?? a.release_mbid }
          : a;
      }),
    );
    setSelectedAlbumDetail((prev) => {
      if (!prev) return prev;
      const patch = updates.get(prev.id);
      return patch
        ? { ...prev, cover_path: patch.cover_path, release_mbid: patch.release_mbid ?? prev.release_mbid }
        : prev;
    });
  }, []);

  useEffect(() => {
    const pendingRef = pendingCoverUpdatesRef;
    const timerRef = coverBatchTimerRef;
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      pendingRef.current.clear();
    };
  }, []);

  useTauriEvent<AlbumCoverUpdatedPayload>('auralune://album-cover-updated', (payload) => {
    pendingCoverUpdatesRef.current.set(payload.album_id, payload);
    if (coverBatchTimerRef.current === null) {
      coverBatchTimerRef.current = setTimeout(flushCoverUpdates, COVER_BATCH_INTERVAL_MS);
    }
  });

  const [coverSyncProgress, setCoverSyncProgress] = useState<CoverSyncProgress>({
    running: false,
    processed: 0,
    total: 0,
  });
  const isTriggeringCoverSyncRef = useRef(false);

  useTauriEvent<CoverSyncProgress>('auralune://cover-sync-progress', (progress) => {
    if (progress) setCoverSyncProgress(progress);
  });

  useEffect(() => {
    let active = true;
    invoke<CoverSyncProgress>('get_cover_sync_progress')
      .then((progress) => {
        if (active && progress) setCoverSyncProgress(progress);
      })
      .catch((e: unknown) => console.warn('Failed to read cover sync progress:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, []);
  const albumListScrollPosRef = useRef<number>(0);
  const isRestoringAlbumScrollRef = useRef<boolean>(false);

  /** `listScrollTop` is where "Back" returns to; leave it out when opening from the album list. */
  const handleOpenAlbumDetail = useCallback((album: AlbumRecord, listScrollTop?: number) => {
    if (mainContentRef.current) {
      albumListScrollPosRef.current = listScrollTop ?? mainContentRef.current.scrollTop;
    }
    setSelectedAlbumDetail(album);
    if (mainContentRef.current) {
      mainContentRef.current.scrollTop = 0;
    }
  }, [mainContentRef]);

  const handleBackFromAlbumDetail = useCallback(() => {
    isRestoringAlbumScrollRef.current = true;
    setSelectedAlbumDetail(null);
  }, []);

  useLayoutEffect(() => {
    if (!selectedAlbumDetail && isRestoringAlbumScrollRef.current) {
      isRestoringAlbumScrollRef.current = false;
      const targetScroll = albumListScrollPosRef.current;
      if (mainContentRef.current) {
        mainContentRef.current.scrollTop = targetScroll;
      }
      const frameId = requestAnimationFrame(() => {
        if (mainContentRef.current && Math.abs(mainContentRef.current.scrollTop - targetScroll) > 1) {
          mainContentRef.current.scrollTop = targetScroll;
        }
      });
      return () => cancelAnimationFrame(frameId);
    }
  }, [mainContentRef, selectedAlbumDetail]);

  // 6. Indexed search, cover-stable album metadata, & sorted memos
  const deferredSearch = useDeferredValue(librarySearch);

  // Changes only when album id/title/artist/year changes, so `album-cover-updated` skips re-filtering/re-sorting tracks.
  const albumTextSignature = useMemo(
    () => JSON.stringify(albums.map((a) => [a.id, a.title, a.album_artist, a.year ?? 0])),
    [albums],
  );
  const albumTextById = useMemo(() => parseAlbumTextMap(albumTextSignature), [albumTextSignature]);

  const searchIndex = useMemo<TrackSearchEntry[]>(() => {
    return tracks.map((t) => {
      const albumMeta = t.album_id != null ? albumTextById.get(t.album_id) : undefined;
      const title = normalizeStr(t.title);
      const artist = normalizeStr(t.artist);
      const albumArtist = normalizeStr(t.album_artist || albumMeta?.albumArtist);
      const albumTitle = albumMeta?.titleNorm ?? '';
      const composer = normalizeStr(t.composer);
      const path = normalizeStr(t.path);
      const formatLower = (t.format || '').toLowerCase();
      return {
        title,
        artist,
        albumArtist,
        albumTitle,
        composer,
        path,
        formatLower,
        combined: `${title}\0${artist}\0${albumArtist}\0${albumTitle}\0${composer}\0${path}\0${formatLower}`,
      };
    });
  }, [tracks, albumTextById]);

  const filteredTracks = useMemo(() => {
    const rawQ = deferredSearch.trim();
    const q = normalizeStr(rawQ);
    const seenTrackKeys = hideDuplicates ? new Set<string>() : null;
    const isFieldQuery = Boolean(q && rawQ.includes(':'));
    const tokens = isFieldQuery ? rawQ.split(/\s+/).filter(Boolean) : null;
    const result: TrackRecord[] = [];

    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      if (seenTrackKeys) {
        const normTitle = (t.title || '').trim().toLowerCase();
        const normArtist = (t.artist || '').trim().toLowerCase();
        const durSec = Math.round((t.duration_ms || 0) / 1000);
        const dupKey = t.path ? `path:${t.path}` : `meta:${normTitle}:${normArtist}:${durSec}`;
        if (seenTrackKeys.has(dupKey)) continue;
        seenTrackKeys.add(dupKey);
      }

      const indexed = searchIndex[i];
      const formatLower = indexed.formatLower;

      if (libraryFormatFilter !== 'all') {
        if (libraryFormatFilter === 'lossless') {
          const isLossless =
            formatLower.includes('flac') ||
            formatLower.includes('wav') ||
            formatLower.includes('alac') ||
            (t.bit_depth != null && t.bit_depth >= 16);
          if (!isLossless) continue;
        } else if (!formatLower.includes(libraryFormatFilter)) {
          continue;
        }
      }

      if (smartRank) {
        if (!smartRank.has(t.id)) continue;
      } else if (smartPlaylistFilter === 'favorites') {
        if (!t.is_favorite) continue;
      } else if (smartPlaylistFilter === 'history') {
        if (!t.last_played_at) continue;
      } else if (smartPlaylistFilter === 'top_played') {
        if (!t.play_count || t.play_count <= 0) continue;
      } else if (smartPlaylistFilter === 'hires') {
        const isHires = (t.bit_depth != null && t.bit_depth >= 24) || (t.sample_rate != null && t.sample_rate > 48000);
        if (!isHires) continue;
      } else if (smartPlaylistFilter === 'forgotten') {
        if (!isForgottenGem(t, forgottenNowSeconds)) continue;
      } else if (smartPlaylistFilter === 'high_bpm') {
        if (!t.bpm || t.bpm < 130) continue;
      } else if (smartPlaylistFilter === 'top_rated') {
        if (!t.rating || t.rating < 4) continue;
      } else if (smartPlaylistFilter === 'downloaded') {
        if (t.source !== 'ytdlp') continue;
      }

      if (tokens) {
        let matchedAll = true;
        for (const token of tokens) {
          if (token.startsWith('artist:')) {
            const val = normalizeStr(token.slice(7));
            if (!indexed.artist.includes(val) && !indexed.albumArtist.includes(val)) {
              matchedAll = false;
              break;
            }
          } else if (token.startsWith('album:')) {
            const val = normalizeStr(token.slice(6));
            if (!indexed.albumTitle.includes(val)) {
              matchedAll = false;
              break;
            }
          } else if (token.startsWith('title:')) {
            const val = normalizeStr(token.slice(6));
            if (!indexed.title.includes(val)) {
              matchedAll = false;
              break;
            }
          } else if (token.startsWith('composer:')) {
            const val = normalizeStr(token.slice(9));
            if (!indexed.composer.includes(val)) {
              matchedAll = false;
              break;
            }
          } else if (token.startsWith('format:')) {
            const val = normalizeStr(token.slice(7));
            if (!indexed.formatLower.includes(val)) {
              matchedAll = false;
              break;
            }
          } else if (token.startsWith('path:')) {
            const val = normalizeStr(token.slice(5));
            if (!indexed.path.includes(val)) {
              matchedAll = false;
              break;
            }
          } else {
            const val = normalizeStr(token);
            if (!indexed.combined.includes(val)) {
              matchedAll = false;
              break;
            }
          }
        }
        if (!matchedAll) continue;
        result.push(t);
        continue;
      }

      if (isFacetsFilterEnabled) {
        if (facetSelectedFormat && t.format.toUpperCase() !== facetSelectedFormat) {
          continue;
        }
        if (facetSelectedArtist && t.artist.trim() !== facetSelectedArtist) {
          continue;
        }
        if (facetSelectedComposer && !splitTagValues(t.composer).includes(facetSelectedComposer)) {
          continue;
        }
        if (facetSelectedAlbumId !== null && t.album_id !== facetSelectedAlbumId) {
          continue;
        }
      }

      if (q && !indexed.combined.includes(q)) continue;
      result.push(t);
    }

    return result;
  }, [
    deferredSearch,
    facetSelectedAlbumId,
    facetSelectedArtist,
    facetSelectedComposer,
    facetSelectedFormat,
    forgottenNowSeconds,
    hideDuplicates,
    isFacetsFilterEnabled,
    libraryFormatFilter,
    searchIndex,
    smartPlaylistFilter,
    smartRank,
    tracks,
  ]);

  const sortedTracks = useMemo(() => {
    if (sortField === 'default') {
      let baseList = filteredTracks;
      if (smartRank) {
        baseList = [...filteredTracks].sort((a, b) => (smartRank.get(a.id) ?? 0) - (smartRank.get(b.id) ?? 0));
      } else if (smartPlaylistFilter === 'history') {
        baseList = [...filteredTracks].sort((a, b) => (b.last_played_at || 0) - (a.last_played_at || 0));
      } else if (smartPlaylistFilter === 'top_played') {
        baseList = [...filteredTracks].sort((a, b) => (b.play_count || 0) - (a.play_count || 0));
      } else if (smartPlaylistFilter === 'top_rated') {
        baseList = [...filteredTracks].sort((a, b) => (b.rating || 0) - (a.rating || 0));
      } else if (smartPlaylistFilter === 'high_bpm') {
        baseList = [...filteredTracks].sort((a, b) => (b.bpm || 0) - (a.bpm || 0));
      } else if (smartPlaylistFilter === 'forgotten') {
        baseList = [...filteredTracks].sort(
          (a, b) => forgottenGemScore(b, forgottenNowSeconds) - forgottenGemScore(a, forgottenNowSeconds),
        );
      }
      return sortOrder === 'asc' ? baseList : [...baseList].reverse();
    }
    return [...filteredTracks].sort(trackComparator(sortField, sortOrder, (id) => albumTextById.get(id)));
  }, [albumTextById, filteredTracks, forgottenNowSeconds, smartPlaylistFilter, smartRank, sortField, sortOrder]);

  const filteredAlbums = useMemo(() => {
    const q = normalizeStr(deferredSearch.trim());
    if (!q) return albums;
    return albums.filter((a) => {
      const meta = albumTextById.get(a.id);
      const title = meta?.titleNorm ?? normalizeStr(a.title);
      const artist = meta?.albumArtistNorm ?? normalizeStr(a.album_artist);
      return title.includes(q) || artist.includes(q);
    });
  }, [albumTextById, albums, deferredSearch]);

  const albumsWithCoverCount = useMemo(() => albums.filter((a) => !!a.cover_path).length, [albums]);
  const albumsWithoutCoverCount = useMemo(() => albums.length - albumsWithCoverCount, [albums, albumsWithCoverCount]);

  const sortedAlbums = useMemo(() => {
    const q = normalizeStr(deferredSearch.trim());
    const list = albums.filter((a) => {
      if (albumCoverFilter === 'with-cover' && !a.cover_path) return false;
      if (albumCoverFilter === 'missing-cover' && a.cover_path) return false;
      if (!q) return true;
      const meta = albumTextById.get(a.id);
      const title = meta?.titleNorm ?? normalizeStr(a.title);
      const artist = meta?.albumArtistNorm ?? normalizeStr(a.album_artist);
      return title.includes(q) || artist.includes(q);
    });

    const albumMetaMap = new Map<number, { count: number; duration: number }>();
    if (albumSortField === 'tracks' || albumSortField === 'duration') {
      for (const t of tracks) {
        if (t.album_id != null) {
          const cur = albumMetaMap.get(t.album_id) || { count: 0, duration: 0 };
          cur.count += 1;
          cur.duration += t.duration_ms || 0;
          albumMetaMap.set(t.album_id, cur);
        }
      }
    }
    const albumMinYearMap = albumSortField === 'year' ? buildAlbumMinYearMap(tracks) : null;

    list.sort((a, b) => {
      if (albumSortField === 'year' && albumMinYearMap) {
        return compareOptionalNumber(
          albumYearSortValue(a, albumMinYearMap),
          albumYearSortValue(b, albumMinYearMap),
          albumSortOrder,
        );
      }
      let cmp = 0;
      if (albumSortField === 'title') {
        cmp = collator.compare(a.title || '', b.title || '');
      } else if (albumSortField === 'artist') {
        cmp = collator.compare(a.album_artist || '', b.album_artist || '');
      } else if (albumSortField === 'tracks') {
        const aCount = albumMetaMap.get(a.id)?.count || 0;
        const bCount = albumMetaMap.get(b.id)?.count || 0;
        cmp = aCount - bCount;
      } else if (albumSortField === 'duration') {
        const aDur = albumMetaMap.get(a.id)?.duration || 0;
        const bDur = albumMetaMap.get(b.id)?.duration || 0;
        cmp = aDur - bDur;
      }
      return albumSortOrder === 'asc' ? cmp : -cmp;
    });
    return list;
  }, [albumCoverFilter, albumSortField, albumSortOrder, albumTextById, albums, deferredSearch, tracks]);

  // 7. Search input ref
  const librarySearchInputRef = useRef<HTMLInputElement>(null);

  // 8. Library Loader & Scanner Handlers
  const loadLibrary = useCallback(async () => {
    try {
      const [t, a] = await Promise.all([
        invoke<TrackRecord[]>('get_library_tracks'),
        invoke<AlbumRecord[]>('get_library_albums'),
      ]);
      setTracks(t);
      setAlbums(a);

      if (t.length === 0) {
        try {
          const sample = await invoke<SampleTrackDto | null>('get_sample_track');
          if (sample) {
            setStatus((prev) => {
              if (prev.current_track?.title && prev.current_track.title !== 'Skrzydła Białe') {
                return prev;
              }
              if (prev.state === 'Playing') return prev;
              return {
                ...prev,
                duration_ms: sample.duration_ms,
                current_track: {
                  id: 'default-sample-track-skrzydla-biale',
                  uri: sample.path,
                  track_id: null,
                  title: sample.title,
                  artist: sample.artist,
                  album: sample.album,
                  duration_ms: sample.duration_ms,
                },
              };
            });
            setFilePath(sample.path);
          }
        } catch (sampleErr) {
          console.warn('Failed to fetch the default test track:', sampleErr);
        }
      } else {
        setStatus((prev) => {
          const isSampleTrack = !prev.current_track?.track_id && (
            prev.current_track?.id === 'default-sample-track-skrzydla-biale' ||
            prev.current_track?.title === 'Skrzydła Białe'
          );
          if (isSampleTrack && prev.state !== 'Playing') {
            const first = t[0];
            setActiveTrackId(first.id);
            setFilePath(first.path);
            invoke('set_active_track', { trackId: first.id }).catch((e: unknown) =>
              console.warn('Failed to set active track:', errorMessage(e))
            );
            return {
              ...prev,
              position_ms: 0,
              duration_ms: first.duration_ms,
              current_track: {
                id: `track-${first.id}`,
                uri: first.path,
                track_id: first.id,
                title: first.title,
                artist: first.artist,
                album: null,
                duration_ms: first.duration_ms,
              },
            };
          }
          return prev;
        });
      }
    } catch (e: unknown) {
      console.warn('Failed to load the library:', errorMessage(e));
    }
  }, [setActiveTrackId, setFilePath, setStatus]);

  const isScanningRef = useRef(isScanning);
  useEffect(() => {
    isScanningRef.current = isScanning;
  }, [isScanning]);
  useTauriEvent<number>('auralune://library-tags-refreshed', (updated) => {
    if (updated > 0 && !isScanningRef.current) {
      void loadLibrary();
    }
  });

  const handleScanPaths = useCallback(async (
    paths: string[],
    options?: { skipAutoActivate?: boolean },
  ): Promise<{ tracks: TrackRecord[]; albums: AlbumRecord[] } | null> => {
    if (!paths || paths.length === 0) return null;
    setIsScanning(true);
    try {
      const summary = await invoke<ScanSummaryDto>('scan_paths', { paths });
      setScanResult(summary);
      const updatedTracks = await invoke<TrackRecord[]>('get_library_tracks');
      const updatedAlbums = await invoke<AlbumRecord[]>('get_library_albums');
      setTracks(updatedTracks);
      setAlbums(updatedAlbums);

      if (updatedTracks.length > 0 && !options?.skipAutoActivate) {
        setStatus((prev) => {
          const isSampleTrack = !prev.current_track?.track_id && (
            prev.current_track?.id === 'default-sample-track-skrzydla-biale' ||
            prev.current_track?.title === 'Skrzydła Białe'
          );
          if (isSampleTrack && prev.state !== 'Playing') {
            const first = updatedTracks[0];
            setActiveTrackId(first.id);
            setFilePath(first.path);
            invoke('set_active_track', { trackId: first.id }).catch((e: unknown) =>
              console.warn('Failed to set active track:', errorMessage(e))
            );
            return {
              ...prev,
              position_ms: 0,
              duration_ms: first.duration_ms,
              current_track: {
                id: `track-${first.id}`,
                uri: first.path,
                track_id: first.id,
                title: first.title,
                artist: first.artist,
                album: null,
                duration_ms: first.duration_ms,
              },
            };
          }
          return prev;
        });
      }

      if (summary.errors > 0) {
        showMessage(
          `Added to the library: ${summary.new_or_updated_tracks} indexed (found: ${summary.total_files_found}, failed: ${summary.errors}).`,
          summary.new_or_updated_tracks === 0,
        );
      } else {
        showMessage(
          `Added to the library: ${summary.new_or_updated_tracks} indexed (found: ${summary.total_files_found}).`,
        );
      }
      return { tracks: updatedTracks, albums: updatedAlbums };
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
      return null;
    } finally {
      setIsScanning(false);
    }
  }, [loc.common.errorPrefix, setActiveTrackId, setFilePath, setStatus, showMessage]);

  const handleScanLibrary = useCallback(async () => {
    setIsScanning(true);
    try {
      const summary = await invoke<ScanSummaryDto>('scan_library', { folderPath: scanFolder });
      setScanResult(summary);
      await loadLibrary();
      showMessage(
        fmt(loc.notifications.scanFinished, String(summary.new_or_updated_tracks), String(summary.skipped_unchanged))
      );
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsScanning(false);
    }
  }, [loadLibrary, loc.common.errorPrefix, loc.notifications.scanFinished, scanFolder, showMessage]);

  const handlePickFolder = useCallback(async () => {
    try {
      const selected = await invoke<string | null>('pick_folder');
      if (selected) {
        setScanFolder(selected);
        await handleScanPaths([selected]);
      }
    } catch (e: unknown) {
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [handleScanPaths, loc.common.errorPrefix, showMessage]);

  const libraryRefreshState = useLibraryRefresh({ loadLibrary, showMessage, loc });
  const libraryFoldersState = useLibraryFolders({
    startLibraryCheck: libraryRefreshState.startLibraryCheck,
    loadLibrary,
  });

  const handleTriggerBackgroundCoverFetch = useCallback(async () => {
    if (isTriggeringCoverSyncRef.current || coverSyncProgress.running) return;
    isTriggeringCoverSyncRef.current = true;
    setCoverSyncProgress((prev) => (prev.running ? prev : { running: true, processed: 0, total: 0 }));
    try {
      const res = await invoke<CoverSyncDispatchResult>('trigger_background_cover_fetch');
      setCoverSyncProgress(res.progress);
      if (res.started) {
        showMessage(loc.settings.autoFetchCoversStarted);
      } else if (!res.already_running) {
        showMessage(loc.library.syncMissingCoversUpToDate);
      }
    } catch (e: unknown) {
      setCoverSyncProgress({ running: false, processed: 0, total: 0 });
      showMessage(`${loc.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      isTriggeringCoverSyncRef.current = false;
    }
  }, [coverSyncProgress.running, loc.common.errorPrefix, loc.library.syncMissingCoversUpToDate, loc.settings.autoFetchCoversStarted, showMessage]);

  return {
    ...libraryRefreshState,
    ...libraryFoldersState,
    tracks,
    setTracks,
    albums,
    setAlbums,
    librarySubView,
    setLibrarySubView,
    selectedArtistName,
    setSelectedArtistName,
    librarySearch,
    setLibrarySearch,
    librarySearchInputRef,
    libraryFormatFilter,
    setLibraryFormatFilter,
    isFacetsFilterEnabled,
    setIsFacetsFilterEnabled,
    facetSelectedArtist,
    setFacetSelectedArtist,
    facetSelectedComposer,
    setFacetSelectedComposer,
    facetSelectedAlbumId,
    setFacetSelectedAlbumId,
    facetSelectedFormat,
    setFacetSelectedFormat,
    smartPlaylistFilter,
    setSmartPlaylistFilter,
    smartPlaylists,
    selectSmartPlaylist,
    hideDuplicates,
    setHideDuplicates,
    sortField,
    setSortField,
    sortOrder,
    setSortOrder,
    handleSort,
    albumSortField,
    setAlbumSortField,
    albumSortOrder,
    setAlbumSortOrder,
    albumViewMode,
    setAlbumViewMode,
    albumGridSize,
    setAlbumGridSize,
    albumCoverFilter,
    setAlbumCoverFilter,
    albumsWithCoverCount,
    albumsWithoutCoverCount,
    selectedAlbumDetail,
    setSelectedAlbumDetail,
    handleOpenAlbumDetail,
    handleBackFromAlbumDetail,
    filteredTracks,
    sortedTracks,
    filteredAlbums,
    sortedAlbums,
    isScanFolderOpen,
    setIsScanFolderOpen,
    scanFolder,
    setScanFolder,
    isScanning,
    scanResult,
    coverSyncProgress,
    handleTriggerBackgroundCoverFetch,
    loadLibrary,
    handleScanLibrary,
    handleScanPaths,
    handlePickFolder,
  };
}
