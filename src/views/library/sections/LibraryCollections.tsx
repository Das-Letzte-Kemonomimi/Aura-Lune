import type { SmartPlaylistFilter } from '../../../hooks/useLibraryManager';
import { savedSmartFilter } from '../../../hooks/useSmartPlaylists';
import { requestDescribePlaylist } from '../../../state/describePlaylist';
import { Button, Chip, IconButton, ScrollRow } from '../../../components/ui';
import { Clock, Download, Edit3, Flame, Heart, ListFilter, Moon, Music, Plus, Sparkles, Star, Zap } from '../../../components/ui/icons';
import type { LibraryViewProps } from '../LibraryView';

const builtInCollections = (loc: LibraryViewProps['loc']): { id: SmartPlaylistFilter; label: string; icon: typeof Music }[] => [
  { id: 'all', label: loc.library.smartAll, icon: Music },
  { id: 'favorites', label: loc.library.smartFavorites, icon: Heart },
  { id: 'top_rated', label: loc.library.quickVibeTopRated, icon: Star },
  { id: 'history', label: loc.library.smartHistory, icon: Clock },
  { id: 'top_played', label: loc.library.smartTopPlayed, icon: Flame },
  { id: 'hires', label: loc.library.smartHiRes, icon: Sparkles },
  { id: 'high_bpm', label: loc.library.quickVibeFastBpm, icon: Zap },
  { id: 'forgotten', label: loc.library.quickVibeForgotten, icon: Moon },
  { id: 'downloaded', label: loc.library.smartDownloaded, icon: Download },
];

export type LibraryCollectionsProps = Pick<
  LibraryViewProps,
  'loc' | 'smartPlaylistFilter' | 'setSmartPlaylistFilter' | 'smartPlaylists' | 'selectSmartPlaylist'
>;

/** One row with the built-in collections, the saved smart playlists and the ways to make a new one. */
export function LibraryCollections({ loc, smartPlaylistFilter, setSmartPlaylistFilter, smartPlaylists, selectSmartPlaylist }: LibraryCollectionsProps) {
  return (
    <ScrollRow role="group" aria-label={loc.library.collection} currentKey={smartPlaylistFilter} className="gap-1.5">
      {builtInCollections(loc).map(({ id, label, icon: Icon }) => {
        const selected = smartPlaylistFilter === id;
        return (
          <Chip key={id} pressed={selected} onClick={() => setSmartPlaylistFilter(id)} className="shrink-0">
            <Icon fill={id === 'favorites' && selected ? 'currentColor' : 'none'} />
            {label}
          </Chip>
        );
      })}
      {smartPlaylists.playlists.map(({ id, name }) => (
        <Chip key={id} pressed={smartPlaylistFilter === savedSmartFilter(id)} onClick={() => selectSmartPlaylist(id)} className="shrink-0">
          <ListFilter />
          {name}
        </Chip>
      ))}
      {smartPlaylists.active && (
        <IconButton size="sm" label={loc.smartPlaylists.edit} onClick={smartPlaylists.openActive}>
          <Edit3 />
        </IconButton>
      )}
      <Button variant="ghost" size="sm" onClick={smartPlaylists.openNew} className="shrink-0">
        <Plus /> {loc.smartPlaylists.new}
      </Button>
      <Button variant="ghost" size="sm" onClick={requestDescribePlaylist} className="shrink-0">
        <Sparkles /> {loc.describe.open}
      </Button>
    </ScrollRow>
  );
}
