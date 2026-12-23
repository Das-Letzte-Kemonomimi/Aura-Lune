import React from 'react';
import { Button } from '../../../ui';
import { Play } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import { CoverArt, Headline, Poster } from './Poster';
import type { SlideProps } from './slideProps';

export interface TopTrackSlideProps extends SlideProps {
  onPlayTrackId?: (id: number) => void;
}

/** The #1 track with its cover, and a button to hear it. */
export const TopTrackSlide = React.memo(function TopTrackSlide({ recap, loc, format, onPlayTrackId }: TopTrackSlideProps) {
  const top = recap.tops.tracks[0];
  if (!top) return null;
  const { id, cover_path: cover } = top;
  const repeat = recap.habits.on_repeat;

  return (
    <Poster lead={loc.recapModal.topTrackLead} art={cover && <CoverArt covers={[cover]} />}>
      <Headline text={top.name} />
      {top.subtitle && <p className="text-2xl font-bold">{top.subtitle}</p>}
      <div className="text-xl font-bold">
        <p>{fmt(loc.recapModal.topTrackPlays, format.number(top.plays))}</p>
        {repeat !== null && id !== null && repeat.track_id === id && (
          <p>{fmt(loc.recapModal.onRepeatNote, format.dateLabel(repeat.date), format.number(repeat.plays))}</p>
        )}
      </div>
      {onPlayTrackId && id !== null && (
        <Button variant="primary" size="lg" className="pointer-events-auto mt-2" onClick={() => onPlayTrackId(id)}>
          <Play fill="currentColor" /> {loc.recapModal.playAgain}
        </Button>
      )}
    </Poster>
  );
});
