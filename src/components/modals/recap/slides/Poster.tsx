import React from 'react';
import { cn } from '../../../../utils/cn';
import { headlineSize, type HeadlineSize } from '../recapStoryModel';

export interface PosterProps {
  /** The line above the headline ("Your top artist"). */
  lead: string;
  /** The main image, beside the text where there is room and under it where there is not. */
  art?: React.ReactNode;
  children: React.ReactNode;
}

/** The common frame of a slide: big left-aligned type and one piece of artwork. */
export function Poster({ lead, art, children }: PosterProps) {
  return (
    <div className="@container w-full">
      <div className={cn('grid grid-cols-1 items-center gap-x-8 gap-y-10 @3xl:gap-x-16', art && '@xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]')}>
        <div className="flex min-w-0 flex-col items-start gap-4">
          <p className="text-xl font-bold">{lead}</p>
          {children}
        </div>
        {art && <div className="flex min-w-0 @xl:justify-end">{art}</div>}
      </div>
    </div>
  );
}

const HEADLINE_SIZES: Record<HeadlineSize, string> = {
  huge: 'text-6xl @3xl:text-9xl @3xl:leading-none',
  large: 'text-4xl @3xl:text-7xl @3xl:leading-none',
  medium: 'text-3xl @3xl:text-5xl @3xl:leading-none',
};

/** The words a slide is about, as large as their length allows. */
export function Headline({ text }: { text: string }) {
  return (
    <h3 className={cn('max-w-full leading-none font-black tracking-tight wrap-break-word', HEADLINE_SIZES[headlineSize(text)])}>
      {text}
    </h3>
  );
}

/** Square artwork as tall as the window allows. */
const ART_SIZE = 'aspect-square w-[min(38vh,100%)] @xl:w-[min(62vh,100%)]';

/** One cover, or four as a square of quarters. */
export function CoverArt({ covers }: { covers: readonly string[] }) {
  const shown = covers.length >= 4 ? covers.slice(0, 4) : covers.slice(0, 1);
  if (shown.length === 0) return null;
  return (
    <div className={cn(ART_SIZE, shown.length === 4 && 'grid grid-cols-2')} aria-hidden="true">
      {shown.map((url) => (
        <img key={url} src={url} alt="" className="size-full object-cover" />
      ))}
    </div>
  );
}
