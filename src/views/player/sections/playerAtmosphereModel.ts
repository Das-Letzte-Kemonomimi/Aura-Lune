import type { Translations } from '../../../i18n';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { formatTime } from '../../../utils/timeFormat';

/** Button label for each ambience effect; `off` shows the group name. */
export function ambienceName(loc: Translations, mode: AmbienceMode): string {
  const names: Record<AmbienceMode, string> = {
    off: loc.nav.effects,
    sakura: loc.player.ambienceSakura,
    neon_rain: loc.player.ambienceNeonRain,
    fireflies: loc.player.ambienceFireflies,
    snow: loc.player.ambienceSnow,
    meteor_shower: loc.player.ambienceMeteors,
    matrix_rain: loc.player.ambienceMatrix,
    momiji: loc.player.ambienceMomiji,
    embers: loc.player.ambienceEmbers,
    rain: loc.player.ambienceRain,
    lanterns: loc.player.ambienceLanterns,
    butterflies: loc.player.ambienceButterflies,
    bubbles: loc.player.ambienceBubbles,
    feathers: loc.player.ambienceFeathers,
    fireworks: loc.player.ambienceFireworks,
    aurora: loc.player.ambienceAurora,
    bokeh: loc.player.ambienceBokeh,
  };
  return names[mode];
}

/** True while a sleep timer is counting down or set to stop at the end of the track. */
export function isSleepTimerActive(remainingSec: number | null, targetMode: 'time' | 'end_of_track' | null): boolean {
  return remainingSec !== null || targetMode === 'end_of_track';
}

/** Sleep timer button text: the countdown, "end of track", or the idle label. */
export function sleepTimerLabel(
  loc: Translations,
  remainingSec: number | null,
  targetMode: 'time' | 'end_of_track' | null,
): string {
  if (remainingSec !== null) return formatTime(remainingSec * 1000);
  if (targetMode === 'end_of_track') return loc.player.timerEnd;
  return loc.sleepTimerModal.timerPill;
}
