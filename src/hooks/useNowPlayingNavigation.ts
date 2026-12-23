import type React from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { AlbumRecord, ArtistIndexEntry, TrackRecord } from '../types/library';
import type { AppTab } from '../types/navigation';
import { pickPrimaryArtist } from '../utils/artistCredit';
import type { useLibraryManager } from './useLibraryManager';
import { useStableCallback } from './useStableCallback';

type Library = ReturnType<typeof useLibraryManager>;

export interface OpenAlbumDeps extends Pick<Library, 'librarySubView' | 'setLibrarySubView' | 'selectedAlbumDetail' | 'handleOpenAlbumDetail'> {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
}

/** Shows the album's detail page in the library, from any tab. */
export function openAlbumInLibrary(deps: OpenAlbumDeps, album: AlbumRecord): void {
  // The scroll position is only worth restoring on "Back" when it belongs to the album grid.
  const fromGrid = deps.activeTab === 'library' && deps.librarySubView === 'albums' && !deps.selectedAlbumDetail;
  deps.setLibrarySubView('albums');
  deps.handleOpenAlbumDetail(album, fromGrid ? undefined : 0);
  deps.setActiveTab('library');
}

export interface UseNowPlayingNavigationOptions extends OpenAlbumDeps {
  setLibrarySearch: (search: string) => void;
  setSelectedArtistName: (name: string | null) => void;
  mainContentRef: React.RefObject<HTMLElement | null>;
}

/** The player bar's title and artist links. */
export function useNowPlayingNavigation(options: UseNowPlayingNavigationOptions) {
  const openAlbum = useStableCallback((album: AlbumRecord) => openAlbumInLibrary(options, album));

  const openArtistByName = useStableCallback((name: string) => {
    // A leftover search would filter the artist out of the list.
    options.setLibrarySearch('');
    options.setLibrarySubView('artists');
    options.setSelectedArtistName(name);
    options.setActiveTab('library');
    if (options.mainContentRef.current) options.mainContentRef.current.scrollTop = 0;
  });

  const openArtist = useStableCallback(async (track: TrackRecord) => {
    let name = track.artist;
    try {
      const index = await invoke<ArtistIndexEntry[]>('get_artist_index');
      if (Array.isArray(index)) name = pickPrimaryArtist(index, track.id, track.artist);
    } catch (e: unknown) {
      console.warn('Failed to load the artist index:', errorMessage(e));
    }
    openArtistByName(name);
  });

  return { openAlbum, openArtist, openArtistByName };
}
