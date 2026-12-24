import React from 'react';
import type { PlaybackStatus } from '../types/playback';
import type { Translations } from '../i18n';
import type { LibrarySortField } from '../views/library/sections/trackModel';
import { useAlbumDetail } from './useAlbumDetail';
import { useLibraryCoverSync } from './useLibraryCoverSync';
import { useLibraryData } from './useLibraryData';
import { useLibraryQueryState } from './useLibraryQueryState';
import { useLibraryScanner } from './useLibraryScanner';

export type { LibrarySortField };
export type { AlbumGridSize, AlbumSortField, AlbumViewMode, SmartPlaylistFilter } from './libraryListTypes';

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

/** The music library: its contents, what the Library tab lists, covers and scanning. */
export function useLibraryManager({
  mainContentRef,
  setStatus,
  setFilePath,
  setActiveTrackId,
  showMessage,
  loc,
  isLibraryActive = true,
}: UseLibraryManagerOptions) {
  const { setTrackPage, setLibrarySummary, libraryVersion, lastSelfReloadAtRef, ...data } = useLibraryData({
    setStatus,
    setFilePath,
    setActiveTrackId,
  });
  const query = useLibraryQueryState({
    tracks: data.tracks,
    albums: data.albums,
    trackPage: data.trackPage,
    setTrackPage,
    setLibrarySummary,
    libraryVersion,
    isLibraryActive,
    showMessage,
    loc,
  });
  const albumDetail = useAlbumDetail(mainContentRef);
  const coverSync = useLibraryCoverSync({
    setAlbums: data.setAlbums,
    setSelectedAlbumDetail: albumDetail.setSelectedAlbumDetail,
    showMessage,
    loc,
  });
  const scanner = useLibraryScanner({ loadLibrary: data.loadLibrary, lastSelfReloadAtRef, showMessage, loc });

  return { ...data, libraryVersion, ...query, ...albumDetail, ...coverSync, ...scanner };
}
