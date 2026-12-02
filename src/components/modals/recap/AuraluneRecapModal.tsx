import React, { useId, useMemo, useRef, useState } from 'react';
import { Button, Callout, EmptyState, IconButton, ModalShell, Spinner } from '../../ui';
import { AlertTriangle, Pause, Play, Sparkles, X } from '../../ui/icons';
import { cn } from '../../../utils/cn';
import { fmt } from '../../../utils/fmt';
import { useRecap } from '../../../hooks/useRecap';
import type { Language } from '../../../i18n';
import { getTranslations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { defaultSelection, toRecapRange, type RangeSelection } from '../../../views/stats/rangeModel';
import { createStatsFormat } from '../../../views/stats/statsFormat';
import { RangePicker } from '../../../views/stats/sections/RangePicker';
import { buildSlides, rangeTitle, slideCover, type SlideId } from './recapStoryModel';
import { useStoryNavigation } from './useStoryNavigation';
import { AudioSlide } from './slides/AudioSlide';
import { HabitsSlide } from './slides/HabitsSlide';
import { IntroSlide } from './slides/IntroSlide';
import { MinutesSlide } from './slides/MinutesSlide';
import { RhythmSlide } from './slides/RhythmSlide';
import { SoundSlide } from './slides/SoundSlide';
import { SummarySlide } from './slides/SummarySlide';
import { TopArtistSlide } from './slides/TopArtistSlide';
import { TopTrackSlide } from './slides/TopTrackSlide';

interface AuraluneRecapModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlayTrackId?: (id: number) => void;
  currentLang: Language;
}

/** The recap as a full-screen story: one slide per fact, range chosen on the first slide. */
export const AuraluneRecapModal: React.FC<AuraluneRecapModalProps> = ({ isOpen, onClose, onPlayTrackId, currentLang }) => {
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const loc = getTranslations(currentLang);
  const format = useMemo(() => createStatsFormat(loc, currentLang), [loc, currentLang]);
  const [initialSelection] = useState(() => ({ ...defaultSelection(), preset: 'last_30_days' as const }));
  const [selection, setSelection] = useState<RangeSelection>(initialSelection);
  const { data, loading, error, reload } = useRecap(toRecapRange(selection));

  // Keep the previous recap on screen while a new range loads, so the range picker on the first
  // slide is not torn down under the user's hands.
  const [lastRecap, setLastRecap] = useState<Recap | null>(null);
  if (data && data !== lastRecap) setLastRecap(data);
  const recap = data ?? lastRecap;

  const slides = useMemo(() => (recap ? buildSlides(recap) : []), [recap]);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [paused, setPaused] = useState(false);
  const { index, next, prev, goTo, autoAdvanceAvailable } = useStoryNavigation({
    count: slides.length,
    resetKey: JSON.stringify(selection),
    autoAdvance,
    paused,
  });

  if (!isOpen) return null;

  const current: SlideId | undefined = slides[index];
  const title = rangeTitle(selection, loc, currentLang);
  const cover = recap && current ? slideCover(current, recap) : null;
  const slideProps = recap ? { recap, loc, format, language: currentLang } : null;

  const renderSlide = (id: SlideId) => {
    if (!slideProps) return null;
    switch (id) {
      case 'intro':
        return <IntroSlide {...slideProps} title={title} selection={selection} onSelectionChange={setSelection} />;
      case 'minutes':
        return <MinutesSlide {...slideProps} />;
      case 'top_artist':
        return <TopArtistSlide {...slideProps} />;
      case 'top_track':
        return <TopTrackSlide {...slideProps} onPlayTrackId={onPlayTrackId} />;
      case 'rhythm':
        return <RhythmSlide {...slideProps} />;
      case 'sound':
        return <SoundSlide {...slideProps} />;
      case 'audio':
        return <AudioSlide {...slideProps} />;
      case 'habits':
        return <HabitsSlide {...slideProps} />;
      case 'summary':
        return <SummarySlide {...slideProps} title={title} />;
    }
  };

  let body: React.ReactNode;
  if (error !== null) {
    body = (
      <Callout tone="danger" icon={<AlertTriangle size={16} />} className="pointer-events-auto max-w-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            <strong>{loc.stats.loadError}</strong> {error}
          </span>
          <Button size="sm" onClick={reload}>
            {loc.stats.retry}
          </Button>
        </div>
      </Callout>
    );
  } else if (!recap) {
    body = (
      <div role="status" aria-live="polite" className="flex items-center gap-3 text-fg-secondary">
        <Spinner />
        <span>{loc.recapModal.generating}</span>
      </div>
    );
  } else if (slides.length === 0) {
    body = (
      <div className="pointer-events-auto flex flex-col items-center gap-4">
        <EmptyState icon={<Sparkles size={22} />} title={loc.recapModal.noHistory} description={`${loc.recapModal.noHistoryDesc} ${loc.recapModal.emptyTip}`} />
        <RangePicker
          loc={loc}
          format={format}
          selection={selection}
          onSelectionChange={setSelection}
          availableYears={recap.available_years}
          className="justify-center"
        />
      </div>
    );
  } else if (current) {
    body = <div key={current}>{renderSlide(current)}</div>;
  }

  const showNavigation = slides.length > 0;
  return (
    <ModalShell onClose={onClose} layer="top" size="full" labelledBy={titleId} className="bg-black">
      <h2 id={titleId} className="sr-only">
        {loc.recapModal.title}
      </h2>
      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden"
        aria-label={loc.recapModal.storyLabel}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
        onWheel={(e) => {
          // The slide body lets clicks through to the prev/next zones, so the wheel lands on those
          // zones instead of the body: scroll a tall slide by hand.
          const body = bodyRef.current;
          if (!body || body.contains(e.target as Node)) return;
          body.scrollTop += e.deltaY;
        }}
      >
        {cover && (
          <img
            key={cover}
            src={cover}
            alt=""
            aria-hidden="true"
            className="absolute inset-0 size-full scale-125 object-cover opacity-40 blur-3xl motion-safe:animate-fade-in"
          />
        )}
        <div className="absolute inset-0 bg-linear-135 from-accent-purple/30 via-black/60 to-accent-pink/25" aria-hidden="true" />
        <div className="absolute inset-0 bg-black/15" aria-hidden="true" />

        {showNavigation && (
          <>
            <button
              type="button"
              aria-label={loc.recapModal.prevSlide}
              disabled={index === 0}
              onClick={prev}
              className="absolute inset-y-0 left-0 z-0 w-1/3 cursor-w-resize opacity-0"
            />
            <button
              type="button"
              aria-label={loc.recapModal.nextSlide}
              disabled={index >= slides.length - 1}
              onClick={next}
              className="absolute inset-y-0 right-0 z-0 w-1/3 cursor-e-resize opacity-0"
            />
          </>
        )}

        <div className="relative z-10 flex items-center gap-3 p-4">
          {showNavigation && (
            <ol className="m-0 flex flex-1 list-none gap-1.5 p-0">
              {slides.map((id, i) => (
                <li key={id} className="flex-1">
                  <button
                    type="button"
                    aria-label={fmt(loc.recapModal.slideN, i + 1, slides.length)}
                    aria-current={i === index ? 'step' : undefined}
                    onClick={() => goTo(i)}
                    className={cn('block h-1.5 w-full rounded-full', i <= index ? 'bg-accent-pink' : 'bg-white/25')}
                  />
                </li>
              ))}
            </ol>
          )}
          {!showNavigation && <span className="flex-1" />}
          {loading && recap && <Spinner size="sm" label={loc.recapModal.generating} />}
          {showNavigation && autoAdvanceAvailable && (
            <IconButton
              size="sm"
              label={autoAdvance ? loc.recapModal.autoplayPause : loc.recapModal.autoplayStart}
              onClick={() => setAutoAdvance((on) => !on)}
            >
              {autoAdvance ? <Pause size={14} /> : <Play size={14} />}
            </IconButton>
          )}
          <IconButton size="sm" label={loc.common.close} onClick={onClose}>
            <X size={16} />
          </IconButton>
        </div>

        <div ref={bodyRef} className="pointer-events-none relative z-10 flex min-h-0 flex-1 overflow-y-auto p-8">
          {/* `my-auto` centres a short slide but, unlike `items-center`, never pushes the top of a
              tall one out of the scrollable area. */}
          <div className="my-auto flex w-full justify-center">{body}</div>
        </div>
      </div>
    </ModalShell>
  );
};
