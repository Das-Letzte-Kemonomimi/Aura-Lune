import React from 'react';
import { fmt } from '../../../utils/fmt';
import type { RangeSelection } from '../../../views/stats/rangeModel';
import type { SlideId } from './recapStoryModel';
import { GenreSlide } from './slides/GenreSlide';
import { IntroSlide } from './slides/IntroSlide';
import { MinutesSlide } from './slides/MinutesSlide';
import { RhythmSlide } from './slides/RhythmSlide';
import { RunnersUpSlide } from './slides/RunnersUpSlide';
import type { SlideProps } from './slides/slideProps';
import { SummarySlide } from './slides/SummarySlide';
import { TopArtistSlide } from './slides/TopArtistSlide';
import { TopTrackSlide } from './slides/TopTrackSlide';
import type { RecapShare } from './useRecapShareCard';

interface StorySlideProps extends SlideProps {
  id: SlideId;
  /** "Your March 2024", "Last 30 days", ... */
  title: string;
  selection: RangeSelection;
  onSelectionChange: (selection: RangeSelection) => void;
  onPlayTrackId: (id: number) => void;
  share: RecapShare;
}

/** One page of the story. */
export const StorySlide: React.FC<StorySlideProps> = ({ id, title, selection, onSelectionChange, onPlayTrackId, share, ...slide }) => {
  const { recap, loc, format } = slide;
  switch (id) {
    case 'intro':
      return <IntroSlide {...slide} title={title} selection={selection} onSelectionChange={onSelectionChange} />;
    case 'minutes':
      return <MinutesSlide {...slide} />;
    case 'top_artist':
      return <TopArtistSlide {...slide} />;
    case 'more_artists':
      return (
        <RunnersUpSlide
          lead={loc.recapModal.topArtistsLead}
          items={recap.tops.artists}
          detail={(artist) => fmt(loc.recapModal.topTrackPlays, format.number(artist.plays))}
        />
      );
    case 'top_track':
      return <TopTrackSlide {...slide} onPlayTrackId={onPlayTrackId} />;
    case 'more_tracks':
      return (
        <RunnersUpSlide
          lead={loc.recapModal.topTracksLead}
          items={recap.tops.tracks}
          detail={(track) => track.subtitle}
        />
      );
    case 'genre':
      return <GenreSlide {...slide} />;
    case 'rhythm':
      return <RhythmSlide {...slide} />;
    case 'summary':
      return <SummarySlide {...slide} title={title} share={share} />;
  }
};
