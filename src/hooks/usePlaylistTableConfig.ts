import { DEFAULT_LIBRARY_TABLE, parseLibraryTableConfig, type LibraryTableConfig } from '../views/library/sections/libraryColumnsModel';
import { useColumnTableConfig } from './useColumnTableConfig';

const DEFAULT_PLAYLIST_TABLE: LibraryTableConfig = {
  ...DEFAULT_LIBRARY_TABLE,
  visible: ['index', 'title', 'artist', 'album', 'quality', 'bpm', 'duration', 'actions'],
};

/** Columns, widths and density of the playlist track table, one choice for all playlists. */
export function usePlaylistTableConfig() {
  return useColumnTableConfig({
    storageKey: 'auralune_playlist_table',
    defaults: DEFAULT_PLAYLIST_TABLE,
    parse: parseLibraryTableConfig,
  });
}
