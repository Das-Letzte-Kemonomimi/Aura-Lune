import React from 'react';
import { Button, Spinner } from '../../../ui';
import { Download } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import type { ShareCard } from '../shareCard';
import { Reveal } from '../stage/Kinetic';
import type { ShareCardSaveState } from '../useRecapShareCard';
import { Headline } from './SlideLayout';

export interface SummarySlideProps {
  card: ShareCard;
  saveState: ShareCardSaveState;
  onSave: () => void;
  saveLabels: { save: string; saved: string; failed: string };
}

function RankColumn({ label, items, step }: { label: string; items: string[]; step: number }) {
  if (items.length === 0) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <p className="text-xs font-bold tracking-wider text-white/75 uppercase">{label}</p>
      <ol className="flex flex-col gap-1 p-0">
        {items.map((item, i) => (
          <li key={`${item}-${i}`}>
            <Reveal step={step + i} effect="slide" className="flex min-w-0 items-baseline gap-2">
              <span className="text-lg font-black tabular-nums">{i + 1}</span>
              <span className="truncate text-md font-bold">{item}</span>
            </Reveal>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The share card: everything at a glance, as a 9:16 poster, with a button that saves it as an image. */
export const SummarySlide = React.memo(function SummarySlide({ card, saveState, onSave, saveLabels }: SummarySlideProps) {
  return (
    <div className="flex w-full flex-col items-center gap-4 text-white">
      <Reveal effect="pop" className="w-full max-w-sm">
        <article className="flex aspect-9/16 max-h-[70vh] w-full flex-col gap-4 overflow-hidden rounded-3xl bg-black/35 p-6 text-left shadow-panel backdrop-blur-md">
          <p className="text-center text-xs font-bold tracking-[0.3em] text-white/80 uppercase">{card.labels.brand}</p>
          <Headline text={card.title} className="text-center text-3xl" />
          {card.cover && <img src={card.cover} alt="" className="mx-auto aspect-square w-2/5 rounded-2xl object-cover shadow-panel" />}
          <div className="grid grid-cols-2 gap-3">
            <RankColumn label={card.labels.artists} items={card.artists} step={3} />
            <RankColumn label={card.labels.tracks} items={card.tracks} step={5} />
          </div>
          <div className="mt-auto grid grid-cols-2 gap-3">
            <div>
              <p className="text-xs font-bold tracking-wider text-white/75 uppercase">{card.labels.minutes}</p>
              <p className="text-3xl font-black tabular-nums">{card.minutes}</p>
            </div>
            {card.genre && (
              <div className="min-w-0">
                <p className="text-xs font-bold tracking-wider text-white/75 uppercase">{card.labels.genre}</p>
                <p className="truncate text-3xl font-black">{card.genre}</p>
              </div>
            )}
          </div>
          {card.persona && (
            <div className="text-center">
              <p className="text-xs font-bold tracking-wider text-white/75 uppercase">{card.labels.persona}</p>
              <p className="text-2xl font-black">{card.persona}</p>
            </div>
          )}
        </article>
      </Reveal>
      <Reveal step={10} className="pointer-events-auto flex flex-col items-center gap-2">
        <Button variant="primary" onClick={onSave} disabled={saveState.kind === 'saving'}>
          {saveState.kind === 'saving' ? <Spinner size="sm" /> : <Download size={14} />} {saveLabels.save}
        </Button>
        <p role="status" aria-live="polite" className="max-w-md text-ui break-all text-white/85">
          {saveState.kind === 'saved' && fmt(saveLabels.saved, saveState.path)}
          {saveState.kind === 'error' && fmt(saveLabels.failed, saveState.message)}
        </p>
      </Reveal>
    </div>
  );
});
