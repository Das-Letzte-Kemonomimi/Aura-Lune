import type React from 'react';
import { Disc, ListMusic, Music2, User } from '../../../components/ui/icons';
import type { CatalogItemKind } from '../../../types/integrations';

/** Icon that identifies each kind of streaming result in its section heading. */
export const CATALOG_KIND_STYLE: Record<CatalogItemKind, { icon: React.ReactNode }> = {
  track: { icon: <Music2 size={18} /> },
  playlist: { icon: <ListMusic size={18} /> },
  album: { icon: <Disc size={18} /> },
  artist: { icon: <User size={18} /> },
};
