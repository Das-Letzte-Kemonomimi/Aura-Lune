import { supportedLanguages, type Language } from '../../i18n';
import type { LibraryRefreshProgress } from '../../types/library';

export const ONBOARDING_STEPS = ['welcome', 'music', 'look', 'sound'] as const;
export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

/** The step `offset` places away, kept inside the list. */
export function stepAt(current: OnboardingStep, offset: number): OnboardingStep {
  const index = ONBOARDING_STEPS.indexOf(current) + offset;
  return ONBOARDING_STEPS[Math.min(ONBOARDING_STEPS.length - 1, Math.max(0, index))];
}

/**
 * Which lamps of the unit are on. Language, look and sound always have a value, so reaching their
 * step is enough; the music lamp waits for real songs.
 */
export function litLamps(furthest: OnboardingStep, songCount: number): Record<OnboardingStep, boolean> {
  const reached = ONBOARDING_STEPS.indexOf(furthest);
  return {
    welcome: true,
    music: songCount > 0,
    look: reached >= ONBOARDING_STEPS.indexOf('look'),
    sound: reached >= ONBOARDING_STEPS.indexOf('sound'),
  };
}

/** Phases whose `processed` counts songs rather than albums or artists. */
const SONG_PHASES: ReadonlySet<string> = new Set(['walking', 'checking-files', 'reading-tags']);

/** What the song counter shows: it climbs during a scan and then settles on the library's total. */
export function counterValue(progress: LibraryRefreshProgress, songCount: number): number {
  if (!progress.running || !SONG_PHASES.has(progress.phase)) return songCount;
  return Math.max(songCount, progress.processed);
}

/** The first system language the app speaks, by exact tag and then by its base language. */
export function matchSystemLanguage(preferred: readonly string[]): Language | null {
  for (const tag of preferred) {
    const wanted = tag.toLowerCase();
    const base = wanted.split('-')[0];
    const match =
      supportedLanguages.find(({ code }) => code.toLowerCase() === wanted) ??
      supportedLanguages.find(({ code }) => code.toLowerCase().split('-')[0] === base);
    if (match) return match.code;
  }
  return null;
}
