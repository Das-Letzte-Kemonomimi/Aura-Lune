import { useState } from 'react';
import type React from 'react';
import { Button, MenuItem, Popover } from '../../../components/ui';
import { FolderPlus, Play, Plus, Star, Tag as TagIcon } from '../../../components/ui/icons';
import type { Translations } from '../../../i18n';
import type { TrackRecord } from '../../../types/library';
import { fmt } from '../../../utils/fmt';

const STARS = [5, 4, 3, 2, 1] as const;

export interface LibraryBulkActionsProps {
  loc: Translations;
  tracks: readonly TrackRecord[];
  onPlay: (tracks: TrackRecord[]) => void;
  onAddToQueue: (tracks: TrackRecord[]) => void;
  onAddToPlaylist: (tracks: TrackRecord[]) => void;
  onRate: (tracks: TrackRecord[], stars: number) => void;
  onEditTags: (track: TrackRecord) => void;
  /** Actions only this list has, after the common ones. */
  children?: React.ReactNode;
}

/** What can be done with the songs selected in a library or playlist table. */
export function LibraryBulkActions({ loc, tracks, onPlay, onAddToQueue, onAddToPlaylist, onRate, onEditTags, children }: LibraryBulkActionsProps) {
  const [rating, setRating] = useState(false);
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => onPlay([...tracks])}>
        <Play fill="currentColor" /> {loc.player.play}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => onAddToQueue([...tracks])}>
        <Plus /> {loc.library.addToQueue}
      </Button>
      <Button variant="secondary" size="sm" onClick={() => onAddToPlaylist([...tracks])}>
        <FolderPlus /> {loc.library.addToPlaylist}
      </Button>
      <Popover
        open={rating}
        onClose={() => setRating(false)}
        fixed
        label={loc.library.rating}
        trigger={
          <Button variant="secondary" size="sm" aria-haspopup="menu" aria-expanded={rating} onClick={() => setRating((prev) => !prev)}>
            <Star /> {loc.library.rating}
          </Button>
        }
      >
        {[...STARS, 0].map((stars) => (
          <MenuItem
            key={stars}
            icon={<Star size={15} className={stars > 0 ? 'text-accent-amber' : undefined} fill={stars > 0 ? 'currentColor' : 'none'} />}
            onClick={() => {
              setRating(false);
              onRate([...tracks], stars);
            }}
          >
            {fmt(loc.library.ratingTooltip, String(stars))}
          </MenuItem>
        ))}
      </Popover>
      {tracks.length === 1 && (
        <Button variant="secondary" size="sm" onClick={() => onEditTags(tracks[0])}>
          <TagIcon /> {loc.library.tagEditorTooltip}
        </Button>
      )}
      {children}
    </>
  );
}
