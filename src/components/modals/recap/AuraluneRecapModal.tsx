import React, { useId, useMemo, useRef, useState } from 'react';
import { Button, Callout, EmptyState, IconButton, ModalShell, Spinner } from '../../ui';
import { AlertTriangle, Pause, Play, Sparkles, Volume2, VolumeX, X } from '../../ui/icons';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { useRecap } from '../../../hooks/useRecap';
import { type Language, type Translations, getTranslations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { defaultSelection, toRecapRange, type RangeSelection } from '../../../views/stats/rangeModel';
import { createStatsFormat } from '../../../views/stats/statsFormat';
import { RangePicker } from '../../../views/stats/sections/RangePicker';
import { buildSlides, rangeTitle, slideDurationMs, soundtrackFor } from './recapStoryModel';
import { SLIDE_SLEEVES } from './sleeves';
import { StoryProgress } from './StoryProgress';
import { StorySlide } from './StorySlide';
import { useRecapShareCard } from './useRecapShareCard';
import { useRecapSoundtrack } from './useRecapSoundtrack';
import { useStoryNavigation } from './useStoryNavigation';

interface AuraluneRecapModalProps {
  onClose: () => void;
  onPlayTrackId: (id: number) => void;
  currentLang: Language;
}

/** The recap of a range. The previous one stays while a new range loads, so the picker on the first slide is not torn down. */
function useSteadyRecap(selection: RangeSelection) {
  const { data, ...request } = useRecap(toRecapRange(selection));
  const [last, setLast] = useState<Recap | null>(null);
  if (data && data !== last) setLast(data);
  return { recap: data ?? last, ...request };
}

const LoadError: React.FC<{ message: string; onRetry: () => void; loc: Translations }> = ({ message, onRetry, loc }) => (
  <Callout tone="danger" icon={<AlertTriangle size={16} />} className="pointer-events-auto max-w-md">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <span>
        <strong>{loc.stats.loadError}</strong> {message}
      </span>
      <Button size="sm" onClick={onRetry}>
        {loc.stats.retry}
      </Button>
    </div>
  </Callout>
);

const SoundtrackButton: React.FC<{ on: boolean; onChange: (on: boolean) => void; loc: Translations }> = (props) => (
  <IconButton
    size="sm"
    label={props.on ? props.loc.recapModal.soundtrackOff : props.loc.recapModal.soundtrackOn}
    aria-pressed={props.on}
    onClick={() => props.onChange(!props.on)}
  >
    {props.on ? <Volume2 /> : <VolumeX />}
  </IconButton>
);

/**
 * The recap as a full-screen story: one flat poster per fact, each like a record sleeve, with
 * progress bars that fill as it plays, tap to skip, hold to pause, an optional soundtrack of the
 * listener's own top tracks, and a share card to save as an image. The range is chosen on the first slide.
 */
export const AuraluneRecapModal: React.FC<AuraluneRecapModalProps> = ({ onClose, onPlayTrackId, currentLang }) => {
  const titleId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const loc = getTranslations(currentLang);
  const format = useMemo(() => createStatsFormat(loc, currentLang), [loc, currentLang]);
  const [selection, setSelection] = useState<RangeSelection>(() => ({ ...defaultSelection(), preset: 'last_30_days' }));
  const { recap, loading, error, reload } = useSteadyRecap(selection);

  const slides = useMemo(() => (recap ? buildSlides(recap) : []), [recap]);
  const resetKey = JSON.stringify(selection);
  const { index, next, prev, goTo, paused, held, userPaused, togglePause, surfaceHandlers, timed } = useStoryNavigation({
    count: slides.length,
    resetKey,
  });
  /** Undefined while there is no story: loading, failed or nothing listened to. */
  const current = slides.at(index);
  const { paper, ink } = SLIDE_SLEEVES[current ?? 'intro'];
  const runMs = timed && current ? slideDurationMs(current) : null;

  const [soundtrackOn, setSoundtrackOn] = useState(false);
  useRecapSoundtrack({
    enabled: soundtrackOn && current !== undefined,
    trackId: recap && current ? soundtrackFor(current, recap) : null,
    paused,
  });

  // Here, not in the slide, so the result of a save outlives a page turn.
  const share = useRecapShareCard();

  /** The player takes over from the soundtrack, which would otherwise sound at the same time. */
  const playTrack = (trackId: number) => {
    setSoundtrackOn(false);
    onPlayTrackId(trackId);
  };

  const title = rangeTitle(selection, loc, currentLang);

  const picker = { loc, format, selection, onSelectionChange: setSelection };
  const renderBody = () => {
    if (error !== null) return <LoadError message={error} onRetry={reload} loc={loc} />;
    if (!recap) {
      return (
        <div role="status" aria-live="polite" className="flex items-center gap-3">
          <Spinner />
          <span>{loc.recapModal.generating}</span>
        </div>
      );
    }
    if (!current) {
      return (
        <div className="pointer-events-auto flex flex-col items-center gap-4">
          <EmptyState
            icon={<Sparkles size={22} />}
            title={loc.recapModal.noHistory}
            description={`${loc.recapModal.noHistoryDesc} ${loc.recapModal.emptyTip}`}
          />
          <RangePicker {...picker} availableYears={recap.available_years} className="justify-center" />
        </div>
      );
    }
    return (
      // The one entrance: the whole sleeve slides out of the shelf.
      <div key={`${resetKey}-${current}`} className="w-full max-w-400 motion-safe:animate-recap-enter">
        <StorySlide id={current} recap={recap} title={title} onPlayTrackId={playTrack} share={share} {...picker} />
      </div>
    );
  };

  return (
    <ModalShell onClose={onClose} layer="top" size="full" labelledBy={titleId}>
      <h2 id={titleId} className="sr-only">
        {loc.recapModal.title}
      </h2>
      <div
        className="relative flex min-h-0 flex-1 flex-col overflow-hidden transition-colors duration-500 select-none"
        // The sleeve's ink replaces the theme's text colours, so the shared controls follow it too.
        style={{
          backgroundColor: paper,
          color: ink,
          ...cssVars({ '--text-primary': ink, '--text-secondary': ink, '--text-muted': ink, '--fg-secondary': ink }),
        }}
        aria-label={loc.recapModal.storyLabel}
        onWheel={(e) => {
          // The slide body lets presses through to the story surface, so the wheel lands on the
          // surface instead of the body: scroll a tall slide by hand.
          const body = bodyRef.current;
          if (!body || (e.target instanceof Node && body.contains(e.target))) return;
          body.scrollTop += e.deltaY;
        }}
      >
        {current && (
          // Tap the left third to go back, anywhere else to go forward; press and hold to pause.
          // Keyboard and screen-reader users have the arrow keys, Space and the buttons below.
          <div aria-hidden="true" className="absolute inset-0 z-0 cursor-pointer touch-none" {...surfaceHandlers} />
        )}

        <div className={cn('relative z-10 flex items-center gap-3 p-4 transition-opacity duration-300', held && 'opacity-0')}>
          {current ? (
            <StoryProgress
              key={resetKey}
              slides={slides}
              index={index}
              runMs={runMs}
              paused={paused}
              onSelect={goTo}
              onFilled={next}
              loc={loc}
            />
          ) : (
            <span className="flex-1" />
          )}
          {loading && recap && <Spinner size="sm" label={loc.recapModal.generating} />}
          {current && (
            <>
              {timed && (
                <IconButton
                  size="sm"
                  label={userPaused ? loc.recapModal.resumeStory : loc.recapModal.pauseStory}
                  onClick={togglePause}
                >
                  {userPaused ? <Play /> : <Pause />}
                </IconButton>
              )}
              <SoundtrackButton on={soundtrackOn} onChange={setSoundtrackOn} loc={loc} />
            </>
          )}
          <IconButton size="sm" label={loc.common.close} onClick={onClose}>
            <X />
          </IconButton>
        </div>

        {current && (
          <div className="sr-only">
            <button type="button" onClick={prev} disabled={index === 0}>
              {loc.recapModal.prevSlide}
            </button>
            <button type="button" onClick={next} disabled={index >= slides.length - 1}>
              {loc.recapModal.nextSlide}
            </button>
          </div>
        )}

        <div ref={bodyRef} className="pointer-events-none relative z-10 flex min-h-0 flex-1 overflow-y-auto px-8 py-6 md:px-16">
          {/* `my-auto` centres a short slide but, unlike `items-center`, never pushes the top of a
              tall one out of the scrollable area. */}
          <div className="my-auto flex w-full justify-center">{renderBody()}</div>
        </div>

        {/* The summary has the range as its heading. */}
        {current && current !== 'summary' && (
          <p className="pointer-events-none relative z-10 mx-auto w-full max-w-432 px-8 pb-5 text-sm font-bold md:px-16">
            {index === 0 ? loc.recapModal.holdHint : title}
          </p>
        )}
      </div>
    </ModalShell>
  );
};
