import React from 'react';
import type { TopItem } from '../../../../types/recap';
import { CoverImage } from '../../../ui/CoverImage';
import { Poster } from './Poster';

export interface RunnersUpSlideProps {
  lead: string;
  /** The whole list; its #1 had the slide before this one. */
  items: readonly TopItem[];
  /** The line under each name (plays, artist). */
  detail: (item: TopItem) => string | null;
}

/** Ranks 2 to 5 as a row of sleeves. */
export const RunnersUpSlide = React.memo(function RunnersUpSlide({ lead, items, detail }: RunnersUpSlideProps) {
  return (
    <Poster lead={lead}>
      <ol start={2} className="mt-2 grid w-full grid-cols-2 gap-x-6 gap-y-8 p-0 @lg:grid-cols-4">
        {items.slice(1, 5).map((item, i) => (
          <li key={`${item.name}-${i}`} className="min-w-0">
            <CoverImage
              src={item.cover_path}
              className="aspect-square w-full object-cover"
              fallback={<span className="block aspect-square w-full bg-current/15" aria-hidden="true" />}
            />
            <span className="mt-4 block text-6xl leading-none font-black tabular-nums">{i + 2}</span>
            <span className="mt-2 line-clamp-2 text-2xl leading-tight font-extrabold wrap-break-word">{item.name}</span>
            <span className="mt-1 block truncate text-md font-medium">{detail(item)}</span>
          </li>
        ))}
      </ol>
    </Poster>
  );
});
