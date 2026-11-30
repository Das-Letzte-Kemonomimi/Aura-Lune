import React from 'react';
import { fmt } from '../../../../utils/fmt';
import { Headline, SlideLayout } from './SlideLayout';
import type { SlideProps } from './slideProps';

const COLLAGE_SIZE = 4;
const MORE_ARTISTS = 4;

export const TopArtistSlide = React.memo(function TopArtistSlide({ recap, loc, format }: SlideProps) {
  const [top, ...others] = recap.tops.artists;
  if (!top) return null;
  const covers = [...recap.tops.artists, ...recap.tops.albums]
    .map((item) => item.cover_path)
    .filter((url): url is string => Boolean(url))
    .slice(0, COLLAGE_SIZE);

  return (
    <SlideLayout lead={loc.recapModal.topArtistLead} tone="cyan">
      {covers.length > 0 && (
        <div className="grid size-48 grid-cols-2 gap-1.5 overflow-hidden rounded-2xl shadow-panel" aria-hidden="true">
          {covers.map((url, i) => (
            <img key={`${url}-${i}`} src={url} alt="" className="size-full object-cover" />
          ))}
        </div>
      )}
      <Headline>{top.name}</Headline>
      <p className="text-md text-fg-secondary">{fmt(loc.recapModal.topArtistShare, format.percent(top.share))}</p>
      {others.length > 0 && (
        <div className="mt-2 flex flex-col gap-1">
          <p className="text-xs font-semibold text-fg-muted">{loc.recapModal.alsoOnYourList}</p>
          <ol className="m-0 flex list-none flex-col gap-0.5 p-0 text-ui text-fg-secondary">
            {others.slice(0, MORE_ARTISTS).map((artist, i) => (
              <li key={artist.name}>
                {i + 2}. {artist.name}
              </li>
            ))}
          </ol>
        </div>
      )}
    </SlideLayout>
  );
});
