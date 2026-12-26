// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import en from '../../../locales/en.json';
import { createStatsFormat } from '../../../views/stats/statsFormat';
import { listenedRecap, richRecap, topItem } from '../../../test/recapFixture';
import { buildShareCard, firstImage, shareCardFileName, shareCardText, summaryFacts } from './shareCard';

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
    expect(card.covers).toEqual(['cover://neon']);
    expect(card.labels.brand).toBe('Auralune Recap');
  });

  it('leaves out what the range does not have', () => {
    const card = buildShareCard(listenedRecap(), en, format, 'Last 7 days');
    expect(card.artists).toEqual([]);
    expect(card.genre).toBeNull();
    expect(card.covers).toEqual([]);
  });
});

describe('firstImage', () => {
  it('takes the first cover that exists', async () => {
    const image = {} as HTMLImageElement;
    const load = vi.fn(async (src: string) => (src === 'b' ? image : null));
    expect(await firstImage(['a', 'b', 'c'], load)).toBe(image);
    expect(load.mock.calls).toEqual([['a'], ['b']]);
    expect(await firstImage(['a'], load)).toBeNull();
  });
});

describe('shareCardText', () => {
  it('reads the card aloud without the parts it lacks', () => {
    const card = buildShareCard(listenedRecap((r) => (r.tops.artists = [topItem('A'), topItem('B')])), en, format, 'Your 2024');
    const text = shareCardText({ ...card, persona: null });
    expect(text).toContain('Your 2024. ');
    expect(text).toContain(`${card.labels.artists}: A, B`);
    expect(text).not.toContain(card.labels.genre);
  });
});

describe('summaryFacts', () => {
  const labels = (recap: Parameters<typeof summaryFacts>[0]) => summaryFacts(recap, en, format).map((fact) => fact.label);

  it('tells what no other slide does', () => {
    expect(labels(richRecap())).toEqual([en.stats.kpiStreak, en.stats.longestSession, en.stats.kpiDiscoveries, en.stats.hiresShare]);
  });

  it('counts discoveries only against an earlier history, and leaves out empty facts', () => {
    const recap = richRecap();
    recap.totals.has_baseline = false;
    recap.habits.longest_streak_days = 1;
    recap.audiophile.hires_share = 0;
    expect(labels(recap)).toEqual([en.stats.longestSession]);
  });
});

describe('shareCardFileName', () => {
  it('turns the title into a safe file name', () => {
    expect(shareCardFileName('Your 2024')).toBe('auralune-recap-your-2024.png');
    expect(shareCardFileName('Twój listopad 2026')).toBe('auralune-recap-twoj-listopad-2026.png');
    expect(shareCardFileName('***')).toBe('auralune-recap.png');
  });
});
