import type { Translations } from '../../i18n';
import type { CatalogItemKind } from '../../types/integrations';

export type SearchCopy = Translations['searchView'];

export const resolveSearchCopy = (loc: Translations): SearchCopy => loc.searchView;

const KIND_KEYS = {
  track: 'kindTrack',
  album: 'kindAlbum',
  artist: 'kindArtist',
  playlist: 'kindPlaylist',
} as const satisfies Record<CatalogItemKind, keyof SearchCopy>;

/** Localised name of a catalog item kind. */
export const catalogKindLabel = (copy: SearchCopy, kind: CatalogItemKind): string => copy[KIND_KEYS[kind]];
