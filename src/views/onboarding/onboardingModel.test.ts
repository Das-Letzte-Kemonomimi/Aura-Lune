// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { LibraryRefreshProgress } from '../../types/library';
import { counterValue, litLamps, matchSystemLanguage, stepAt } from './onboardingModel';

const progress = (over: Partial<LibraryRefreshProgress>): LibraryRefreshProgress => ({
  running: true,
  phase: 'reading-tags',
  processed: 0,
  total: 0,
  ...over,
});

describe('onboardingModel', () => {
  it('moves between steps without leaving the list', () => {
    expect(stepAt('welcome', 1)).toBe('music');
    expect(stepAt('look', -1)).toBe('music');
    expect(stepAt('welcome', -1)).toBe('welcome');
    expect(stepAt('sound', 1)).toBe('sound');
  });

  it('lights the music lamp only once there are songs', () => {
    expect(litLamps('welcome', 0)).toEqual({ welcome: true, music: false, look: false, sound: false });
    expect(litLamps('sound', 0)).toEqual({ welcome: true, music: false, look: true, sound: true });
    expect(litLamps('music', 12).music).toBe(true);
  });

  it('counts songs up during a scan and never below what the library holds', () => {
    expect(counterValue(progress({ processed: 80, total: 100 }), 0)).toBe(80);
    expect(counterValue(progress({ processed: 5, total: 100 }), 60)).toBe(60);
    expect(counterValue(progress({ phase: 'grouping-albums', processed: 900 }), 60)).toBe(60);
    expect(counterValue(progress({ running: false, processed: 900 }), 60)).toBe(60);
  });

  it('picks the first system language the app speaks', () => {
    expect(matchSystemLanguage(['pl-PL', 'en-US'])).toBe('pl');
    expect(matchSystemLanguage(['pt-PT'])).toBe('pt-BR');
    expect(matchSystemLanguage(['zh-Hant-TW'])).toBe('zh-CN');
    expect(matchSystemLanguage(['sv-SE', 'de-AT'])).toBe('de');
    expect(matchSystemLanguage(['sv-SE'])).toBeNull();
  });
});
