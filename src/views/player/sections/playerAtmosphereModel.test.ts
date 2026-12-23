// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { getTranslations } from '../../../i18n';
import type { AmbienceMode } from '../../../components/player/ambienceModes';
import { ambienceName, isSleepTimerActive, sleepTimerLabel } from './playerAtmosphereModel';

const loc = getTranslations('en');

describe('ambienceName', () => {
  it('shows the group name when ambience is off', () => {
    expect(ambienceName(loc, 'off')).toBe(loc.nav.effects);
  });

  it('gives every other mode its own label', () => {
    const modes: AmbienceMode[] = ['sakura', 'neon_rain', 'fireflies', 'snow', 'meteor_shower', 'matrix_rain', 'momiji', 'embers'];
    const labels = modes.map((mode) => ambienceName(loc, mode));
    expect(new Set(labels).size).toBe(modes.length);
    expect(labels).not.toContain(loc.nav.effects);
  });
});

describe('sleepTimerLabel', () => {
  it('shows the countdown as m:ss', () => {
    expect(sleepTimerLabel(loc, 754, 'time')).toBe('12:34');
    expect(sleepTimerLabel(loc, 65, 'time')).toBe('1:05');
    expect(sleepTimerLabel(loc, 0, 'time')).toBe('0:00');
  });

  it('shows the end-of-track label without a countdown', () => {
    expect(sleepTimerLabel(loc, null, 'end_of_track')).toBe(loc.player.timerEnd);
  });

  it('shows the idle label when no timer is set', () => {
    expect(sleepTimerLabel(loc, null, null)).toBe(loc.sleepTimerModal.timerPill);
  });
});

describe('isSleepTimerActive', () => {
  it('is active for a countdown or end-of-track mode only', () => {
    expect(isSleepTimerActive(300, 'time')).toBe(true);
    expect(isSleepTimerActive(0, 'time')).toBe(true);
    expect(isSleepTimerActive(null, 'end_of_track')).toBe(true);
    expect(isSleepTimerActive(null, null)).toBe(false);
  });
});
