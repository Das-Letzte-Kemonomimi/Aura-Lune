import React, { useState, useMemo, useRef, useCallback, useLayoutEffect, useEffect, useDeferredValue } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type {
  TrackRecord,
  AlbumRecord,
  AlbumWithStatsRecord,
  LibrarySummary,
  LibraryTrackPage,
  LibraryTrackQuery,
  ScanSummaryDto,
  TrackGroupBy,
  SampleTrackDto,
  AlbumCoverUpdatedPayload,
  CoverSyncDispatchResult,
  CoverSyncProgress,
} from '../types/library';
import {
  matchesTrackFilters,
  NO_TRACK_FILTERS,
  trackFilterQuery,
  type TrackFilters,
} from '../views/library/sections/libraryFilterModel';
import { DEFAULT_PAGE_SIZE, parsePageSize } from '../views/library/sections/paginationModel';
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
const parseGroupBy = parseOneOf(['none', 'album', 'artist', 'year'] as const);
const parseAlbumGridSize = (raw: string): AlbumGridSize | undefined =>
  raw === 'compact' || raw === 'medium' || raw === 'large' ? raw : undefined;

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

const COVER_BATCH_INTERVAL_MS = 500;

/** Page size for reading a whole filtered list; the backend allows no larger page. */
const FULL_LIST_PAGE_SIZE = 5000;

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

const albumMetaCache = new WeakMap<AlbumRecord, AlbumTextMeta>();
const searchEntryCache = new WeakMap<TrackRecord, { albumTitleNorm: string; entry: TrackSearchEntry }>();

function getAlbumMeta(album: AlbumRecord): AlbumTextMeta {
  const cached = albumMetaCache.get(album);
  if (cached) return cached;
  const meta: AlbumTextMeta = {
    title: album.title,
    titleNorm: normalizeStr(album.title),
    albumArtist: album.album_artist,
    albumArtistNorm: normalizeStr(album.album_artist),
    year: album.year ?? 0,
  };
  albumMetaCache.set(album, meta);
  return meta;
}

const EMPTY_SUMMARY: LibrarySummary = {
  total_tracks: 0,
  total_albums: 0,
  total_duration_ms: 0,
};

export interface UseLibraryManagerOptions {
  mainContentRef: React.RefObject<HTMLElement | null>;
  status?: PlaybackStatus;
  setStatus: React.Dispatch<React.SetStateAction<PlaybackStatus>>;
  setFilePath: (path: string) => void;
  setActiveTrackId: (id: number | null) => void;
  showMessage: (msg: string, isError?: boolean) => void;
  loc: Translations;
  /** True when the Library tab is active (skips heavy filtering/querying when off-tab). */
  isLibraryActive?: boolean;
}

export function useLibraryManager({
  mainContentRef,
  setStatus,
  setFilePath,
  setActiveTrackId,
  showMessage,
  loc,
  isLibraryActive = true,
}: UseLibraryManagerOptions) {
  // 1. Tracks, Albums & SQLite-backed pagination state
  const [tracks, setTracksState] = useState<TrackRecord[]>([]);
  const [albums, setAlbums] = useState<Array<AlbumRecord | AlbumWithStatsRecord>>([]);
  const [librarySummary, setLibrarySummary] = useState<LibrarySummary>(EMPTY_SUMMARY);
  const [trackPage, setTrackPage] = useState<LibraryTrackPage | null>(null);
  /** An update of single tracks (rating, favourite, play count) also reaches the page on screen. */
  const setTracks = useCallback((next: React.SetStateAction<TrackRecord[]>) => {
    setTracksState(next);
    if (typeof next === 'function') setTrackPage((page) => page && { ...page, tracks: next(page.tracks) });
  }, []);
  const [trackPageSize, setTrackPageSize] = usePersistedState('auralune_library_page_size', DEFAULT_PAGE_SIZE, { parse: parsePageSize });
  const [libraryVersion, setLibraryVersion] = useState<number>(0);
  const fullTracksLoadedRef = useRef<boolean>(false);
  const loadingFullTracksRef = useRef<Promise<TrackRecord[]> | null>(null);
  const querySeqRef = useRef<number>(0);
  const lastSelfReloadAtRef = useRef<number>(0);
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
  const [trackFilters, setTrackFilters] = useState<TrackFilters>(NO_TRACK_FILTERS);
  const updateTrackFilters = useCallback(
    (patch: Partial<TrackFilters>) => setTrackFilters((prev) => ({ ...prev, ...patch })),
    [],
  );
  const [groupBy, setGroupBy] = usePersistedState<TrackGroupBy | 'none'>('auralune_library_group_by', 'none', { parse: parseGroupBy });
  const [smartPlaylistFilter, setSmartPlaylistFilterState] = useState<SmartPlaylistFilter>('all');
  const [forgottenNowSeconds, setForgottenNowSeconds] = useState(() => Math.floor(Date.now() / 1000));
  const setSmartPlaylistFilter = useCallback((next: SmartPlaylistFilter) => {
    if (next === 'forgotten') {
      setForgottenNowSeconds(Math.floor(Date.now() / 1000));
    }
    setSmartPlaylistFilterState(next);
  }, []);
  const [hideDuplicates, setHideDuplicates] = usePersistedState('auralune_hide_duplicates', false, { parse: parseBoolean });
  const clearTrackFilters = useCallback(() => {
    setLibraryFormatFilter('all');
    setFacetSelectedArtist(null);
    setFacetSelectedComposer(null);
    setFacetSelectedAlbumId(null);
    setFacetSelectedFormat(null);
    setTrackFilters(NO_TRACK_FILTERS);
    setHideDuplicates(false);
  }, [setHideDuplicates]);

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

  // 6. Ref-cached album metadata, O(1) lookup maps & incremental search index
  const deferredSearch = useDeferredValue(librarySearch);

  const albumById = useMemo(() => {
    const map = new Map<number, AlbumRecord | AlbumWithStatsRecord>();
    for (const a of albums) {
      map.set(a.id, a);
    }
    return map;
  }, [albums]);

  const trackById = useMemo(() => {
    const map = new Map<number, TrackRecord>();
    for (const t of tracks) {
      map.set(t.id, t);
    }
    if (trackPage) {
      for (const t of trackPage.tracks) {
        if (!map.has(t.id)) map.set(t.id, t);
      }
    }
    return map;
  }, [tracks, trackPage]);

  const trackByPath = useMemo(() => {
    const map = new Map<string, TrackRecord>();
    for (const t of tracks) {
      map.set(t.path, t);
    }
    if (trackPage) {
      for (const t of trackPage.tracks) {
        if (!map.has(t.path)) map.set(t.path, t);
      }
    }
    return map;
  }, [tracks, trackPage]);

  // WeakMap-cached album metadata preserves per-album normalized strings across cover updates
  // without reading refs during render or doing JSON.stringify/parse.
  const albumTextById = useMemo(() => {
    const map = new Map<number, AlbumTextMeta>();
    for (const a of albums) {
      map.set(a.id, getAlbumMeta(a));
    }
    return map;
  }, [albums]);

  // Incremental search index: skips when off Library tab or backed by SQLite `trackPage`,
  // and caches normalized strings per TrackRecord object identity.
  const searchIndex = useMemo<TrackSearchEntry[]>(() => {
    if (!isLibraryActive || tracks.length === 0 || trackPage !== null) return [];
    const out: TrackSearchEntry[] = new Array(tracks.length);
    for (let i = 0; i < tracks.length; i++) {
      const t = tracks[i];
      const albumMeta = t.album_id != null ? albumTextById.get(t.album_id) : undefined;
      const albumTitleNorm = albumMeta?.titleNorm ?? '';
      const cached = searchEntryCache.get(t);
      if (cached && cached.albumTitleNorm === albumTitleNorm) {
        out[i] = cached.entry;
        continue;
      }
      const title = normalizeStr(t.title);
      const artist = normalizeStr(t.artist);
      const albumArtist = normalizeStr(t.album_artist || albumMeta?.albumArtist);
      const composer = normalizeStr(t.composer);
      const path = normalizeStr(t.path);
      const formatLower = (t.format || '').toLowerCase();
      const entry: TrackSearchEntry = {
        title,
        artist,
        albumArtist,
        albumTitle: albumTitleNorm,
        composer,
        path,
        formatLower,
        combined: `${title}\0${artist}\0${albumArtist}\0${albumTitleNorm}\0${composer}\0${path}\0${formatLower}`,
      };
      searchEntryCache.set(t, { albumTitleNorm, entry });
      out[i] = entry;
    }
    return out;
  }, [isLibraryActive, tracks, trackPage, albumTextById]);

  const filteredTracks = useMemo(() => {
    if (trackPage !== null) return trackPage.tracks;
    if (!isLibraryActive || tracks.length === 0) return tracks;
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
      if (!matchesTrackFilters(t, trackFilters, t.album_id != null ? albumTextById.get(t.album_id)?.year : null)) continue;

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

      if (q && !indexed.combined.includes(q)) continue;
      result.push(t);
    }

    return result;
  }, [
    albumTextById,
    deferredSearch,
    facetSelectedAlbumId,
    facetSelectedArtist,
    facetSelectedComposer,
    facetSelectedFormat,
    forgottenNowSeconds,
    hideDuplicates,
    isLibraryActive,
    libraryFormatFilter,
    searchIndex,
    smartPlaylistFilter,
    smartRank,
    trackFilters,
    trackPage,
    tracks,
  ]);

  const sortedTracks = useMemo(() => {
    if (trackPage !== null) return trackPage.tracks;
    if (!isLibraryActive || filteredTracks.length === 0) return filteredTracks;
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
  }, [albumTextById, filteredTracks, forgottenNowSeconds, isLibraryActive, smartPlaylistFilter, smartRank, sortField, sortOrder, trackPage]);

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
      const hasPrecomputedStats = albums.length > 0 && 'track_count' in albums[0];
      if (hasPrecomputedStats) {
        for (const a of albums as AlbumWithStatsRecord[]) {
          albumMetaMap.set(a.id, { count: a.track_count, duration: a.duration_ms });
        }
      } else {
        for (const t of tracks) {
          if (t.album_id != null) {
            const cur = albumMetaMap.get(t.album_id) || { count: 0, duration: 0 };
            cur.count += 1;
            cur.duration += t.duration_ms || 0;
            albumMetaMap.set(t.album_id, cur);
          }
        }
      }
    }
    const albumMinYearMap =
      albumSortField === 'year'
        ? (() => {
            if (albums.length > 0 && 'min_year' in albums[0]) {
              const m = new Map<number, number>();
              for (const a of albums as AlbumWithStatsRecord[]) {
                if (a.min_year != null && a.min_year > 0) m.set(a.id, a.min_year);
              }
              return m;
            }
            return buildAlbumMinYearMap(tracks);
          })()
        : null;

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

  // 8. SQLite-backed library loader, query builder, lazy full-tracks loader & scanner handlers
  /** Changes whenever the set of listed tracks does; the order and the page do not count. */
  const libraryFilterKey = JSON.stringify([
    smartPlaylistFilter,
    libraryFormatFilter,
    deferredSearch,
    hideDuplicates,
    facetSelectedFormat,
    facetSelectedArtist,
    facetSelectedComposer,
    facetSelectedAlbumId,
    trackFilters,
  ]);
  const queryFilterKey = `${sortField}|${sortOrder}|${groupBy}|${trackPageSize}|${libraryFilterKey}`;
  // Page resets to 1 synchronously in render whenever filters/sort/groupBy/pageSize change,
  // avoiding a wasted SQLite query for the stale page number.
  const [pageState, setPageState] = useState<{ key: string; page: number }>({ key: queryFilterKey, page: 1 });
  const trackPageNumber = pageState.key === queryFilterKey ? pageState.page : 1;
  const setTrackPageNumber = useCallback(
    (page: number) => setPageState({ key: queryFilterKey, page }),
    [queryFilterKey],
  );

  const buildCurrentTrackQuery = useCallback(
    (overrides?: Partial<LibraryTrackQuery>): LibraryTrackQuery => {
      const savedId = smartPlaylistFilter.startsWith('saved:')
        ? Number(smartPlaylistFilter.slice('saved:'.length))
        : null;
      return {
        search: deferredSearch.trim() || null,
        format_filter: libraryFormatFilter === 'all' ? null : libraryFormatFilter,
        smart_filter: savedId !== null || smartPlaylistFilter === 'all' ? null : smartPlaylistFilter,
        smart_playlist_id: savedId !== null && Number.isFinite(savedId) ? savedId : null,
        facet_format: facetSelectedFormat,
        facet_artist: facetSelectedArtist,
        facet_composer: facetSelectedComposer,
        facet_album_id: facetSelectedAlbumId,
        ...trackFilterQuery(trackFilters),
        group_by: groupBy === 'none' ? null : groupBy,
        hide_duplicates: hideDuplicates,
        sort_field: sortField,
        sort_order: sortOrder,
        page: trackPageNumber,
        page_size: trackPageSize,
        include_letter_offsets: true,
        ...overrides,
      };
    },
    [
      deferredSearch,
      facetSelectedAlbumId,
      facetSelectedArtist,
      facetSelectedComposer,
      facetSelectedFormat,
      groupBy,
      hideDuplicates,
      libraryFormatFilter,
      smartPlaylistFilter,
      sortField,
      sortOrder,
      trackFilters,
      trackPageNumber,
      trackPageSize,
    ],
  );

  // Execute SQLite-backed page query whenever the Library tab is active.
  useEffect(() => {
    if (!isLibraryActive) return;
    const seq = ++querySeqRef.current;
    const query = buildCurrentTrackQuery();
    invoke<LibraryTrackPage | undefined>('query_library_tracks', { query })
      .then((res) => {
        if (seq !== querySeqRef.current) return;
        if (res && Array.isArray(res.tracks)) {
          setTrackPage(res);
          setLibrarySummary((prev) => ({
            ...prev,
            total_tracks: res.library_total,
            total_duration_ms: res.library_duration_ms,
          }));
        }
      })
      .catch((e: unknown) => {
        if (seq !== querySeqRef.current) return;
        console.warn('Failed to query library tracks:', errorMessage(e));
      });
  }, [isLibraryActive, buildCurrentTrackQuery, libraryVersion]);

  /** The tracks of the current list in its order, not only the page on screen; at most `limit` when given. */
  const fetchListedTracks = useCallback(
    async (overrides?: Partial<LibraryTrackQuery>, limit = Infinity): Promise<TrackRecord[]> => {
      if (trackPage === null && !overrides) {
        return Number.isFinite(limit) ? sortedTracks.slice(0, limit) : sortedTracks;
      }
      const listed: TrackRecord[] = [];
      for (let page = 1; ; page += 1) {
        const remaining = limit - listed.length;
        if (remaining <= 0) return listed;
        const pageSize = Math.min(remaining, FULL_LIST_PAGE_SIZE);
        const query = buildCurrentTrackQuery({
          ...overrides,
          page,
          page_size: pageSize,
          include_letter_offsets: false,
          skip_groups: true,
          skip_summary: true,
        });
        const res = await invoke<LibraryTrackPage | undefined>('query_library_tracks', { query });
        if (!res || !Array.isArray(res.tracks)) {
          return listed.length > 0 ? listed : Number.isFinite(limit) ? sortedTracks.slice(0, limit) : sortedTracks;
        }
        listed.push(...res.tracks);
        if (res.tracks.length === 0 || listed.length >= Math.min(res.total, limit)) {
          return Number.isFinite(limit) && listed.length > limit ? listed.slice(0, limit) : listed;
        }
      }
    },
    [buildCurrentTrackQuery, sortedTracks, trackPage],
  );

  const ensureFullTracksLoaded = useCallback(async (force = false): Promise<TrackRecord[]> => {
    if (!force && fullTracksLoadedRef.current) return tracks;
    if (loadingFullTracksRef.current) return loadingFullTracksRef.current;
    const promise = invoke<TrackRecord[]>('get_library_tracks')
      .then((all) => {
        const list = all ?? [];
        fullTracksLoadedRef.current = true;
        setTracks(list);
        return list;
      })
      .finally(() => {
        loadingFullTracksRef.current = null;
      });
    loadingFullTracksRef.current = promise;
    return promise;
  }, [setTracks, tracks]);

  const activateFirstTrack = useCallback((first: TrackRecord) => {
    setStatus((prev) => {
      const isSampleTrack = !prev.current_track?.track_id && (
        prev.current_track?.id === 'default-sample-track-skrzydla-biale' ||
        prev.current_track?.title === 'Skrzydła Białe'
      );
      if (isSampleTrack && prev.state !== 'Playing') {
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
  }, [setActiveTrackId, setFilePath, setStatus]);

  const loadSampleIfEmpty = useCallback(async () => {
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
  }, [setFilePath, setStatus]);

  const loadLibrary = useCallback(async () => {
    try {
      lastSelfReloadAtRef.current = Date.now();
      const [summary, statsAlbums] = await Promise.all([
        invoke<LibrarySummary | undefined>('get_library_summary'),
        invoke<AlbumWithStatsRecord[] | undefined>('get_library_albums_with_stats'),
      ]);

      if (summary && typeof summary.total_tracks === 'number') {
        setLibrarySummary(summary);
        setAlbums(statsAlbums ?? []);
        setLibraryVersion((v) => v + 1);
        if (fullTracksLoadedRef.current) {
          void ensureFullTracksLoaded(true).catch((e: unknown) =>
            console.warn('Failed to refresh full tracks cache:', errorMessage(e))
          );
        }
        if (summary.total_tracks === 0) {
          await loadSampleIfEmpty();
        } else {
          invoke<LibraryTrackPage | undefined>('query_library_tracks', {
            query: { sort_field: 'default', sort_order: 'asc', page: 1, page_size: 1 },
          })
            .then((firstPage) => {
              if (firstPage?.tracks?.[0]) activateFirstTrack(firstPage.tracks[0]);
            })
            .catch(() => {});
        }
        return;
      }

      // Fallback for unit tests that only mock `get_library_tracks` / `get_library_albums`.
      const [t, a] = await Promise.all([
        invoke<TrackRecord[]>('get_library_tracks'),
        invoke<AlbumRecord[]>('get_library_albums'),
      ]);
      const safeTracks = t ?? [];
      const safeAlbums = a ?? [];
      fullTracksLoadedRef.current = true;
      setTracks(safeTracks);
      setAlbums(safeAlbums);
      setLibrarySummary({
        total_tracks: safeTracks.length,
        total_albums: safeAlbums.length,
        total_duration_ms: safeTracks.reduce((acc, tr) => acc + (tr.duration_ms || 0), 0),
      });
      setLibraryVersion((v) => v + 1);

      if (safeTracks.length === 0) {
        await loadSampleIfEmpty();
      } else {
        activateFirstTrack(safeTracks[0]);
      }
    } catch (e: unknown) {
      console.warn('Failed to load the library:', errorMessage(e));
    }
  }, [activateFirstTrack, ensureFullTracksLoaded, loadSampleIfEmpty, setTracks]);

  const isScanningRef = useRef(isScanning);
  useEffect(() => {
    isScanningRef.current = isScanning;
  }, [isScanning]);
  useTauriEvent<number>('auralune://library-tags-refreshed', (updated) => {
    if (updated > 0 && !isScanningRef.current && Date.now() - lastSelfReloadAtRef.current > 1500) {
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
      lastSelfReloadAtRef.current = Date.now();
      const updatedTracks = await invoke<TrackRecord[]>('get_library_tracks');
      const updatedAlbums = await invoke<AlbumRecord[]>('get_library_albums');
      fullTracksLoadedRef.current = true;
      setTracks(updatedTracks ?? []);
      setAlbums(updatedAlbums ?? []);
      setLibrarySummary({
        total_tracks: (updatedTracks ?? []).length,
        total_albums: (updatedAlbums ?? []).length,
        total_duration_ms: (updatedTracks ?? []).reduce((acc, tr) => acc + (tr.duration_ms || 0), 0),
      });
      setLibraryVersion((v) => v + 1);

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
  }, [loc.common.errorPrefix, setActiveTrackId, setFilePath, setStatus, showMessage, setTracks]);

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
    trackFilters,
    updateTrackFilters,
    clearTrackFilters,
    groupBy,
    setGroupBy,
    libraryFilterKey,
    fetchListedTracks,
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
    ensureFullTracksLoaded,
    buildCurrentTrackQuery,
    librarySummary,
    trackPage,
    trackPageNumber,
    setTrackPageNumber,
    trackPageSize,
    setTrackPageSize,
    albumById,
    trackById,
    trackByPath,
    handleScanLibrary,
    handleScanPaths,
    handlePickFolder,
  };
}
