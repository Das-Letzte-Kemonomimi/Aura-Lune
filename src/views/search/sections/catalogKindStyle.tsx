import type React from 'react';
import { Disc, ListMusic, Music, User } from '../../../components/ui/icons';
import type { CatalogItemKind } from '../../../types/integrations';

/** Icon that identifies each kind of streaming result in its section heading. */
export const CATALOG_KIND_STYLE: Record<CatalogItemKind, { icon: React.ReactNode }> = {
  track: { icon: <Music /> },
  playlist: { icon: <ListMusic /> },
  album: { icon: <Disc /> },
  artist: { icon: <User /> },
};
