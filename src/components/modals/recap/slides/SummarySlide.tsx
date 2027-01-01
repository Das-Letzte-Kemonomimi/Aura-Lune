import React, { useEffect, useMemo, useRef } from 'react';
import { Button, Spinner } from '../../../ui';
import { Download } from '../../../ui/icons';
import { fmt } from '../../../../utils/fmt';
import {
  SHARE_CARD_HEIGHT,
  SHARE_CARD_WIDTH,
  buildShareCard,
  paintShareCard,
  shareCardText,
  summaryFacts,
  type ShareCard,
} from '../shareCard';
import type { RecapShare } from '../useRecapShareCard';
import { Poster } from './Poster';
import type { SlideProps } from './slideProps';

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
export const SummarySlide = React.memo(function SummarySlide({
  recap,
  loc,
  format,
  title,
  share: { state, save },
}: SlideProps & { title: string; share: RecapShare }) {
  const card = useMemo(() => buildShareCard(recap, loc, format, title), [recap, loc, format, title]);
  const isSaving = state.kind === 'saving';
  return (
    <Poster lead={title} art={<ShareCardPreview card={card} />}>
      <dl className="flex w-full max-w-xl flex-col">
        {summaryFacts(recap, loc, format).map(({ label, value }) => (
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
        onClick={() => void save(card)}
        disabled={isSaving}
      >
        {isSaving ? <Spinner size="sm" /> : <Download />} {loc.recapModal.saveImage}
      </Button>
      <p role="status" aria-live="polite" className="pointer-events-auto max-w-md text-ui break-all select-text">
        {state.kind === 'saved' && fmt(loc.recapModal.savedImage, state.path)}
        {state.kind === 'error' && fmt(loc.recapModal.saveImageFailed, state.message)}
      </p>
    </Poster>
  );
});
