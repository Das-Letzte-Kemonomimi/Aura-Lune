import { CoverArtStage } from '../../../components/player/CoverArtStage';
import { Lamp } from '../../../components/player/Lamp';
import { SevenSegment } from '../../../components/player/SevenSegment';
import { TapeDeckWidget } from '../../../components/player/TapeDeckWidget';
import { VinylTurntable } from '../../../components/player/VinylTurntable';
import { VuMeterWidget } from '../../../components/player/VuMeterWidget';
import type { Language, Translations } from '../../../i18n';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import { cn } from '../../../utils/cn';
import { ONBOARDING_STEPS, type OnboardingStep } from '../onboardingModel';

const COUNTER_DIGITS = 5;

export interface SetupLampsProps {
  loc: Translations;
  lit: Record<OnboardingStep, boolean>;
}

/** One lamp per part of the setup. */
export function SetupLamps({ loc, lit }: SetupLampsProps) {
  const labels: Record<OnboardingStep, string> = {
    welcome: loc.onboarding.language,
    music: loc.onboarding.lampMusic,
    look: loc.onboarding.lampLook,
    sound: loc.onboarding.lampSound,
  };
  return (
    <div aria-hidden="true" className="flex flex-wrap items-center gap-x-4 gap-y-1">
      {ONBOARDING_STEPS.map((step) => (
        <Lamp key={step} tone="green" lit={lit[step]}>
          {labels[step]}
        </Lamp>
      ))}
    </div>
  );
}

export interface SetupUnitProps extends SetupLampsProps {
  language: Language;
  deck: NowPlayingVisualMode;
  coverUrl: string;
  /** The real playback state: the decks also drive the vinyl noise, so it must never be faked. */
  isPlaying: boolean;
  songCount: number;
  /** Name of the output on the glass, once that step is reached. */
  outputLabel: string | null;
  /** The unit stands dimmed on the welcome step and comes on with the next one. */
  poweredOn: boolean;
}

/** The hi-fi unit beside the steps. For display only: the steps say everything it shows. */
export function SetupUnit({
  loc,
  lit,
  language,
  deck,
  coverUrl,
  isPlaying,
  songCount,
  outputLabel,
  poweredOn,
}: SetupUnitProps) {
  return (
    <div aria-hidden="true" inert className="flex h-full min-h-0 flex-col gap-3">
      <div
        className={cn(
          'player-deck-body my-auto max-h-110 motion-safe:transition-opacity motion-safe:duration-700',
          !poweredOn && 'opacity-60',
        )}
      >
        <div key={deck} className="size-full motion-safe:animate-fade-in">
          {deck === 'turntable' ? (
            <VinylTurntable variant="stage" currentLang={language} coverUrl={coverUrl} isPlaying={isPlaying} trackTitle="Auralune" />
          ) : deck === 'tape' ? (
            <TapeDeckWidget currentLang={language} isPlaying={isPlaying} trackTitle="Auralune" fill />
          ) : deck === 'vumeter' ? (
            <VuMeterWidget isPlaying={isPlaying} className="size-full" />
          ) : (
            <div className="flex size-full items-center justify-center">
              <CoverArtStage variant="deck" coverUrl={coverUrl} isPlaying={isPlaying} className="size-[min(100cqw,100cqh)]" />
            </div>
          )}
        </div>
      </div>
      <div className="flex shrink-0 items-stretch justify-between gap-5 rounded-xl bg-glass px-4 py-3.5 inset-shadow-well">
        <div className="flex min-w-0 flex-col justify-between gap-2">
          <SetupLamps loc={loc} lit={lit} />
          <p className="min-h-5 truncate text-ui font-semibold text-lit-cyan">{outputLabel}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <p className="text-xs font-semibold text-fg-secondary">{loc.onboarding.songs}</p>
          <SevenSegment text={String(songCount).padStart(COUNTER_DIGITS, '0')} />
        </div>
      </div>
    </div>
  );
}
