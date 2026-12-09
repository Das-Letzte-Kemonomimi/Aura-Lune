// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AutoEqForm, AutoEqProfile } from '../../../utils/autoEqDatabase';
import { ALL, NO_FILTERS, brandOf, filterAutoEqProfiles, sourceOptions, topBrands } from './autoEqModel';

function profile(name: string, source: string, form: AutoEqForm = 'over-ear'): AutoEqProfile {
  return {
    id: `${form}|${name}`,
    name,
    source,
    rig: '',
    form,
    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    preampDb: 0,
    origin: 'bundled',
  };
}

const LIST = [
  profile('Beyerdynamic DT 770', 'oratory1990'),
  profile('Sennheiser HD 600', 'oratory1990'),
  profile('Sennheiser HD 650', 'crinacle'),
  profile('Moondrop Aria', 'crinacle', 'in-ear'),
  profile('Moondrop Chu', 'crinacle', 'in-ear'),
  profile('Koss Porta Pro', 'Rtings', 'earbud'),
  profile('Sony MDR-7506', 'Rtings'),
];

describe('brandOf', () => {
  it('is the first word of the model name', () => {
    expect(brandOf('Sennheiser HD 600')).toBe('Sennheiser');
    expect(brandOf('  Audio-Technica ATH-M50x')).toBe('Audio-Technica');
    expect(brandOf('')).toBe('');
  });
});

describe('filterAutoEqProfiles', () => {
  it('returns everything without filters', () => {
    expect(filterAutoEqProfiles(LIST, NO_FILTERS)).toHaveLength(LIST.length);
  });

  it('filters by form, source and brand together', () => {
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, form: 'in-ear' }).map((p) => p.name)).toEqual([
      'Moondrop Aria',
      'Moondrop Chu',
    ]);
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, source: 'Rtings' })).toHaveLength(2);
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, brand: 'sennheiser', source: 'crinacle' }).map((p) => p.name)).toEqual([
      'Sennheiser HD 650',
    ]);
  });

  it('requires every search word to match the name or the source, ignoring case', () => {
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, query: 'hd 6' }).map((p) => p.name)).toEqual([
      'Sennheiser HD 600',
      'Sennheiser HD 650',
    ]);
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, query: 'moondrop crinacle' })).toHaveLength(2);
    expect(filterAutoEqProfiles(LIST, { ...NO_FILTERS, query: 'moondrop oratory' })).toHaveLength(0);
  });

  it('lists names that start with the search text before the others', () => {
    const list = [profile('Pro Sennheiser Clone', 'x'), profile('Sennheiser HD 600', 'x'), profile('Koss Sennheiser Thing', 'x')];
    expect(filterAutoEqProfiles(list, { ...NO_FILTERS, query: 'sennheiser' }).map((p) => p.name)).toEqual([
      'Sennheiser HD 600',
      'Pro Sennheiser Clone',
      'Koss Sennheiser Thing',
    ]);
  });

  it('does not change the input list', () => {
    const copy = [...LIST];
    filterAutoEqProfiles(LIST, { ...NO_FILTERS, query: 'sony' });
    expect(LIST).toEqual(copy);
  });
});

describe('topBrands / sourceOptions', () => {
  it('keeps brands with enough models, most models first', () => {
    const many = [
      ...Array.from({ length: 3 }, (_, i) => profile(`Sennheiser M${i}`, 'a')),
      ...Array.from({ length: 2 }, (_, i) => profile(`Moondrop N${i}`, 'a')),
      profile('Solo Thing', 'a'),
      ...Array.from({ length: 4 }, (_, i) => profile(`1MORE X${i}`, 'a')),
    ];
    expect(topBrands(many, 10, 2)).toEqual(['1MORE', 'Sennheiser', 'Moondrop']);
    expect(topBrands(many, 1, 2)).toEqual(['1MORE']);
  });

  it('ignores first words that are not a brand name (numbers, symbols)', () => {
    const odd = Array.from({ length: 3 }, (_, i) => profile(`7 Series ${i}`, 'a'));
    expect(topBrands(odd, 10, 2)).toEqual([]);
  });

  it('lists sources by profile count', () => {
    expect(sourceOptions(LIST)).toEqual(['crinacle', 'oratory1990', 'Rtings']);
  });

  it('uses a stable "all" sentinel', () => {
    expect(ALL).toBe('all');
  });
});
