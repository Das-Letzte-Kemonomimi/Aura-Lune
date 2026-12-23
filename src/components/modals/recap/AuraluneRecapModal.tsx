import React, { useId, useMemo, useRef, useState } from 'react';
import { Button, Callout, EmptyState, IconButton, ModalShell, Spinner } from '../../ui';
import { AlertTriangle, Pause, Play, Sparkles, Volume2, VolumeX, X } from '../../ui/icons';
import { cn } from '../../../utils/cn';
import { cssVars } from '../../../utils/cssVars';
import { fmt } from '../../../utils/fmt';
import { useRecap } from '../../../hooks/useRecap';
import type { Language } from '../../../i18n';
import { getTranslations } from '../../../i18n';
import type { Recap } from '../../../types/recap';
import { defaultSelection, toRecapRange, type RangeSelection } from '../../../views/stats/rangeModel';
import { createStatsFormat } from '../../../views/stats/statsFormat';
import { RangePicker } from '../../../views/stats/sections/RangePicker';
import { buildSlides, rangeTitle, slideDurationMs, soundtrackFor, type SlideId } from './recapStoryModel';
import { buildShareCard, summaryFacts } from './shareCard';
import { SLIDE_SLEEVES } from './sleeves';
import { useRecapShareCard } from './useRecapShareCard';
import { useRecapSoundtrack } from './useRecapSoundtrack';
import { useStoryNavigation } from './useStoryNavigation';
import { GenreSlide } from './slides/GenreSlide';
import { IntroSlide } from './slides/IntroSlide';
import { MinutesSlide } from './slides/MinutesSlide';
import { RhythmSlide } from './slides/RhythmSlide';
import { RunnersUpSlide } from './slides/RunnersUpSlide';
import { SummarySlide } from './slides/SummarySlide';
import { TopArtistSlide } from './slides/TopArtistSlide';
import { TopTrackSlide } from './slides/TopTrackSlide';

interface AuraluneRecapModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPlayTrackId?: (id: number) => void;
  currentLang: Language;
}

/**
 * The recap as a full-screen story: one flat poster per fact, each like a record sleeve, with
 * progress bars that fill as it plays, tap to skip, hold to pause, an optional soundtrack of the
 * listener's own top tracks, and a share card to save as an image. The range is chosen on the first slide.
 */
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
  const resetKey = JSON.stringify(selection);
  const { index, next, prev, goTo, paused, held, userPaused, togglePause, surfaceHandlers, timed } = useStoryNavigation({
    count: slides.length,
    resetKey,
  });
  const current: SlideId | undefined = slides[index];
  const { paper, ink } = SLIDE_SLEEVES[current ?? 'intro'];

  const [soundtrackOn, setSoundtrackOn] = useState(false);
  useRecapSoundtrack({
    enabled: isOpen && soundtrackOn && slides.length > 0,
    trackId: recap && current ? soundtrackFor(current, recap) : null,
    paused,
  });
  const share = useRecapShareCard();

  const title = rangeTitle(selection, loc, currentLang);
  const card = useMemo(() => (recap ? buildShareCard(recap, loc, format, title) : null), [recap, loc, format, title]);

  if (!isOpen) return null;

  const slideProps = recap ? { recap, loc, format } : null;

  const renderSlide = (id: SlideId) => {
    if (!slideProps) return null;
    switch (id) {
      case 'intro':
        return <IntroSlide {...slideProps} title={title} selection={selection} onSelectionChange={setSelection} />;
      case 'minutes':
        return <MinutesSlide {...slideProps} />;
      case 'top_artist':
        return <TopArtistSlide {...slideProps} />;
      case 'more_artists':
        return (
          <RunnersUpSlide
            lead={loc.recapModal.topArtistsLead}
            items={slideProps.recap.tops.artists}
            detail={(artist) => fmt(loc.recapModal.topTrackPlays, format.number(artist.plays))}
          />
        );
      case 'top_track':
        return <TopTrackSlide {...slideProps} onPlayTrackId={onPlayTrackId} />;
      case 'more_tracks':
        return (
          <RunnersUpSlide
            lead={loc.recapModal.topTracksLead}
            items={slideProps.recap.tops.tracks}
            detail={(track) => track.subtitle}
          />
        );
      case 'genre':
        return <GenreSlide {...slideProps} />;
      case 'rhythm':
        return <RhythmSlide {...slideProps} />;
      case 'summary':
        return (
          card && (
            <SummarySlide
              lead={title}
              card={card}
              facts={summaryFacts(slideProps.recap, loc, format)}
              saveState={share.state}
              onSave={() => void share.save(card)}
              saveLabels={{
                save: loc.recapModal.saveImage,
                saved: loc.recapModal.savedImage,
                failed: loc.recapModal.saveImageFailed,
              }}
            />
          )
        );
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
      <div role="status" aria-live="polite" className="flex items-center gap-3">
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
    body = (
      // The one entrance: the whole sleeve slides out of the shelf.
      <div key={`${resetKey}-${current}`} className="w-full max-w-400 motion-safe:animate-recap-enter">
        {renderSlide(current)}
      </div>
    );
  }

  const showNavigation = slides.length > 0;
  const duration = current ? slideDurationMs(current) : null;
  const runsOnItsOwn = timed && duration !== null && index < slides.length - 1;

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
          if (!body || body.contains(e.target as Node)) return;
          body.scrollTop += e.deltaY;
        }}
      >
        {showNavigation && (
          // Tap the left third to go back, anywhere else to go forward; press and hold to pause.
          // Keyboard and screen-reader users have the arrow keys, Space and the buttons below.
          <div aria-hidden="true" className="absolute inset-0 z-0 cursor-pointer touch-none" {...surfaceHandlers} />
        )}

        <div className={cn('relative z-10 flex items-center gap-3 p-4 transition-opacity duration-300', held && 'opacity-0')}>
          {showNavigation && (
            <ol className="flex flex-1 gap-1.5">
              {slides.map((id, i) => (
                <li key={id} className="flex-1">
                  <button
                    type="button"
                    aria-label={fmt(loc.recapModal.slideN, i + 1, slides.length)}
                    aria-current={i === index ? 'step' : undefined}
                    onClick={() => goTo(i)}
                    className="relative block h-1.5 w-full overflow-hidden rounded-full bg-current/25"
                  >
                    {i === index && runsOnItsOwn ? (
                      <span
                        key={`${resetKey}-${index}`}
                        data-progress="running"
                        className="absolute inset-0 origin-left rounded-full bg-current animate-recap-bar"
                        style={{ animationDuration: `${duration}ms`, animationPlayState: paused ? 'paused' : 'running' }}
                        onAnimationEnd={(e) => {
                          if (e.target === e.currentTarget) next();
                        }}
                      />
                    ) : (
                      <span
                        className={cn(
                          'absolute inset-0 origin-left rounded-full bg-current transition-[scale] duration-300',
                          i <= index ? 'scale-x-100' : 'scale-x-0',
                        )}
                      />
                    )}
                  </button>
                </li>
              ))}
            </ol>
          )}
          {!showNavigation && <span className="flex-1" />}
          {loading && recap && <Spinner size="sm" label={loc.recapModal.generating} />}
          {showNavigation && timed && (
            <IconButton size="sm" label={userPaused ? loc.recapModal.resumeStory : loc.recapModal.pauseStory} onClick={togglePause}>
              {userPaused ? <Play /> : <Pause />}
            </IconButton>
          )}
          {showNavigation && (
            <IconButton
              size="sm"
              label={soundtrackOn ? loc.recapModal.soundtrackOff : loc.recapModal.soundtrackOn}
              aria-pressed={soundtrackOn}
              onClick={() => setSoundtrackOn((on) => !on)}
            >
              {soundtrackOn ? <Volume2 /> : <VolumeX />}
            </IconButton>
          )}
          <IconButton size="sm" label={loc.common.close} onClick={onClose}>
            <X />
          </IconButton>
        </div>

        {showNavigation && (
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
          <div className="my-auto flex w-full justify-center">{body}</div>
        </div>

        {/* The summary has the range as its heading. */}
        {showNavigation && current !== 'summary' && (
          <p className="pointer-events-none relative z-10 mx-auto w-full max-w-432 px-8 pb-5 text-sm font-bold md:px-16">
            {index === 0 ? loc.recapModal.holdHint : title}
          </p>
        )}
      </div>
    </ModalShell>
  );
};
