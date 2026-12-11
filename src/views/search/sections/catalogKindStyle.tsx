import type React from 'react';
import { Disc, ListMusic, Music2, User } from '../../../components/ui/icons';
import type { Tone } from '../../../components/ui';
import type { CatalogItemKind } from '../../../types/integrations';

/** Icon and colour that identify each kind of streaming result in its section heading. */
export const CATALOG_KIND_STYLE: Record<CatalogItemKind, { icon: React.ReactNode; tone: Tone }> = {
  track: { icon: <Music2 size={18} />, tone: 'pink' },
  playlist: { icon: <ListMusic size={18} />, tone: 'cyan' },
  album: { icon: <Disc size={18} />, tone: 'purple' },
  artist: { icon: <User size={18} />, tone: 'amber' },
};
