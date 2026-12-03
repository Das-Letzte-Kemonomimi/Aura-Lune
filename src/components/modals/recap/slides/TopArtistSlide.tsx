import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { Reveal } from '../stage/Kinetic';
import { Headline, Pill, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

const COLLAGE_SIZE = 4;

/** The #1 artist, revealed big: a cover collage that pops in and the name rising word by word. */
export const TopArtistSlide = React.memo(function TopArtistSlide({ recap, loc, format }: SlideProps) {
  const top = recap.tops.artists[0];
  if (!top) return null;
  const covers = [...recap.tops.artists, ...recap.tops.albums.filter((album) => album.subtitle === top.name)]
    .map((item) => item.cover_path)
    .filter((url): url is string => Boolean(url))
    .slice(0, COLLAGE_SIZE);

  return (
    <SlideLayout lead={loc.recapModal.topArtistLead}>
      {covers.length > 0 && (
        <Reveal effect="pop" step={1}>
          <div
            className={covers.length >= COLLAGE_SIZE ? 'grid size-56 grid-cols-2 gap-1.5 overflow-hidden rounded-3xl shadow-panel' : 'size-56 overflow-hidden rounded-full shadow-panel'}
            aria-hidden="true"
          >
            {(covers.length >= COLLAGE_SIZE ? covers : covers.slice(0, 1)).map((url, i) => (
              <img key={`${url}-${i}`} src={url} alt="" className="size-full object-cover" />
            ))}
          </div>
        </Reveal>
      )}
      <Headline text={top.name} offset={4} className="text-7xl" />
      <Pill step={9}>{fmt(loc.recapModal.topArtistShare, format.percent(top.share))}</Pill>
      <Reveal step={11}>
        <p className="text-lg font-bold text-white/85">{fmt(loc.recapModal.topArtistTime, format.time(top.listened_ms))}</p>
      </Reveal>
    </SlideLayout>
  );
});
