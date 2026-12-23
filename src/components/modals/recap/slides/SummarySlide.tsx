import React, { useEffect, useRef } from 'react';
import { Button, Spinner } from '../../../ui';
import { Download } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import { paintShareCard, shareCardText, SHARE_CARD_HEIGHT, SHARE_CARD_WIDTH, type ShareCard } from '../shareCard';
import type { ShareCardSaveState } from '../useRecapShareCard';
import { Poster } from './Poster';

export interface SummarySlideProps {
  card: ShareCard;
  /** What the other slides left out: streak, longest session, discoveries, hi-res share. */
  facts: readonly { label: string; value: string }[];
  lead: string;
  saveState: ShareCardSaveState;
  onSave: () => void;
  saveLabels: { save: string; saved: string; failed: string };
}

/** The card exactly as it is saved: the same drawing on a canvas of the size it has on screen. */
function ShareCardPreview({ card }: { card: ShareCard }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let active = true;
    const width = Math.min(SHARE_CARD_WIDTH, Math.round(canvas.clientWidth * window.devicePixelRatio) || SHARE_CARD_WIDTH);
    void paintShareCard(canvas, card, width, () => active);
    return () => {
      active = false;
    };
  }, [card]);
  return (
    <canvas
      ref={canvasRef}
      role="img"
      aria-label={shareCardText(card)}
      className="h-auto w-[min(41vh,100%)]"
      style={{ aspectRatio: `${SHARE_CARD_WIDTH} / ${SHARE_CARD_HEIGHT}` }}
    />
  );
}

/** Everything at a glance: the share card, the button that saves it, and a few facts more. */
export const SummarySlide = React.memo(function SummarySlide({ card, facts, lead, saveState, onSave, saveLabels }: SummarySlideProps) {
  return (
    <Poster lead={lead} art={<ShareCardPreview card={card} />}>
      <dl className="flex w-full max-w-xl flex-col">
        {facts.map(({ label, value }) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-6 border-t-2 border-current py-3.5">
            <dt className="text-lg font-medium">{label}</dt>
            <dd className="text-3xl font-black tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <Button
        variant="primary"
        size="lg"
        className="pointer-events-auto mt-2"
        onClick={onSave}
        disabled={saveState.kind === 'saving'}
      >
        {saveState.kind === 'saving' ? <Spinner size="sm" /> : <Download />} {saveLabels.save}
      </Button>
      <p role="status" aria-live="polite" className="pointer-events-auto max-w-md text-ui break-all select-text">
        {saveState.kind === 'saved' && fmt(saveLabels.saved, saveState.path)}
        {saveState.kind === 'error' && fmt(saveLabels.failed, saveState.message)}
      </p>
    </Poster>
  );
});
