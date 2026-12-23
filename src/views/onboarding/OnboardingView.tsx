import { useId, useState } from 'react';
import { Button, ModalShell } from '../../components/ui';
import { ArrowLeft, ArrowRight, Check } from '../../components/ui/icons';
import { fmt } from '../../utils/fmt';
import { ONBOARDING_STEPS, counterValue, litLamps, stepAt, type OnboardingStep } from './onboardingModel';
import { LookStep, type LookStepProps } from './sections/LookStep';
import { MusicStep, type MusicStepProps } from './sections/MusicStep';
import { SetupLamps, SetupUnit, type SetupUnitProps } from './sections/SetupUnit';
import { SoundStep, type SoundStepProps } from './sections/SoundStep';
import { StepHeading } from './sections/StepHeading';
import { WelcomeStep, type WelcomeStepProps } from './sections/WelcomeStep';

export type OnboardingViewProps = WelcomeStepProps &
  MusicStepProps &
  LookStepProps &
  SoundStepProps &
  Pick<SetupUnitProps, 'coverUrl' | 'isPlaying' | 'songCount' | 'outputLabel'> & {
    /** Leaves the setup without opening another page. */
    onSkip: () => void;
    /** Ends the setup and opens the library. */
    onFinish: () => void;
  };

/**
 * The first-run setup: four steps on the left, a hi-fi unit that comes on with them on the right.
 * Every choice applies at once, so no step has to be confirmed and leaving early loses nothing.
 */
export function OnboardingView(props: OnboardingViewProps) {
  const { loc, onSkip, onFinish } = props;
  const text = loc.onboarding;
  const titleId = useId();
  const [step, setStep] = useState<OnboardingStep>('welcome');
  const [furthest, setFurthest] = useState<OnboardingStep>('welcome');

  const index = ONBOARDING_STEPS.indexOf(step);
  const isLast = index === ONBOARDING_STEPS.length - 1;
  const goBack = () => setStep(stepAt(step, -1));
  const goNext = () => {
    const next = stepAt(step, 1);
    setStep(next);
    if (ONBOARDING_STEPS.indexOf(next) > ONBOARDING_STEPS.indexOf(furthest)) setFurthest(next);
  };

  const headings: Record<OnboardingStep, { title: string; description: string }> = {
    welcome: { title: text.welcomeTitle, description: text.welcomeDesc },
    music: { title: text.musicTitle, description: text.musicDesc },
    look: { title: text.lookTitle, description: text.lookDesc },
    sound: { title: text.soundTitle, description: text.soundDesc },
  };
  const lit = litLamps(furthest, props.songCount);

  return (
    // Escape goes back a step: leaving for good takes a deliberate click.
    <ModalShell onClose={goBack} layer="system" placement="window" size="window" closeOnBackdrop={false} labelledBy={titleId}>
      <div className="@container flex min-h-0 flex-1 items-center justify-center p-3 sm:p-6">
        <div className="flex h-full max-h-190 w-full max-w-300 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-panel">
          <div className="flex shrink-0 items-center justify-between gap-4 px-6 pt-5 @4xl:px-8">
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-extrabold tracking-tight text-fg">Auralune</span>
              <span lang="ja" className="text-lg font-semibold text-accent-pink">狐</span>
            </div>
            <Button variant="ghost" onClick={onSkip}>
              {text.skip}
            </Button>
          </div>

          <div className="flex min-h-0 flex-1 gap-8 px-6 pt-5 @4xl:px-8">
            <main key={step} className="flex min-w-0 flex-1 flex-col gap-5 -mx-1 overflow-y-auto px-1 pb-6 motion-safe:animate-fade-in">
              <StepHeading
                id={titleId}
                {...headings[step]}
                position={fmt(text.step, String(index + 1), String(ONBOARDING_STEPS.length))}
              />
              {step === 'welcome' && <WelcomeStep {...props} />}
              {step === 'music' && <MusicStep {...props} />}
              {step === 'look' && <LookStep {...props} />}
              {step === 'sound' && <SoundStep {...props} />}
            </main>
            <aside className="hidden w-[42%] max-w-110 shrink-0 pb-6 @4xl:block">
              <SetupUnit
                loc={loc}
                lit={lit}
                language={props.language}
                deck={props.deck}
                coverUrl={props.coverUrl}
                isPlaying={props.isPlaying}
                songCount={counterValue(props.scan, props.songCount)}
                outputLabel={lit.sound ? props.outputLabel : null}
                poweredOn={furthest !== 'welcome'}
              />
            </aside>
          </div>

          <div className="flex shrink-0 items-center justify-between gap-4 border-t border-line px-6 py-4 @4xl:px-8">
            <Button size="lg" onClick={goBack} className={index === 0 ? 'invisible' : undefined}>
              <ArrowLeft /> {text.back}
            </Button>
            <div className="hidden @lg:block @4xl:hidden">
              <SetupLamps loc={loc} lit={lit} />
            </div>
            {isLast ? (
              <Button size="lg" variant="primary" onClick={onFinish}>
                <Check /> {text.finish}
              </Button>
            ) : (
              <Button size="lg" variant="primary" onClick={goNext}>
                {text.next} <ArrowRight />
              </Button>
            )}
          </div>
        </div>
      </div>
    </ModalShell>
  );
}
