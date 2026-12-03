// @vitest-environment node
import { describe, expect, it } from 'vitest';
import en from '../../../locales/en.json';
import { createStatsFormat } from '../../../views/stats/statsFormat';
import { listenedRecap, richRecap, topItem } from '../../../test/recapFixture';
import { buildShareCard, shareCardFileName } from './shareCard';

const format = createStatsFormat(en, 'en');

describe('buildShareCard', () => {
  it('collects the top five of each list, the minutes and the labels', () => {
    const recap = richRecap();
    recap.tops.artists = ['A', 'B', 'C', 'D', 'E', 'F'].map((name) => topItem(name));
    recap.tops.genres = [topItem('Synthwave')];
    recap.tops.tracks[0].cover_path = 'cover://neon';
    const card = buildShareCard(recap, en, format, 'Your 2024');
    expect(card.title).toBe('Your 2024');
    expect(card.artists).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(card.tracks).toEqual(['Neon Rain', 'Quiet Hours']);
    expect(card.minutes).toBe('600');
    expect(card.genre).toBe('Synthwave');
    expect(card.cover).toBe('cover://neon');
    expect(card.labels.brand).toBe('Auralune Recap');
  });

  it('leaves out what the range does not have', () => {
    const card = buildShareCard(listenedRecap(), en, format, 'Last 7 days');
    expect(card.artists).toEqual([]);
    expect(card.genre).toBeNull();
    expect(card.cover).toBeNull();
  });
});

describe('shareCardFileName', () => {
  it('turns the title into a safe file name', () => {
    expect(shareCardFileName('Your 2024')).toBe('auralune-recap-your-2024.png');
    expect(shareCardFileName('Twój listopad 2026')).toBe('auralune-recap-twoj-listopad-2026.png');
    expect(shareCardFileName('***')).toBe('auralune-recap.png');
  });
});
