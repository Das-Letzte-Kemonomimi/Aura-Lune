// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { SmartRules } from '../../../types/smartPlaylist';
import { SMART_FIELDS, draftFromPlaylist, draftToRule, draftToRules, newRuleDraft, newSmartDraft } from './smartPlaylistModel';

describe('smart playlist drafts', () => {
  it('turns every new rule into a valid rule once genre has a value', () => {
    for (const field of SMART_FIELDS) {
      const draft = newRuleDraft(field);
      if (field === 'genre') draft.value = 'Anime';
      expect(draftToRule(draft), field).not.toBeNull();
    }
  });

  it('builds the JSON the backend expects', () => {
    const draft = {
      ...newSmartDraft(),
      rules: [
        { ...newRuleDraft('bpm'), value: '120', value2: '130' },
        { ...newRuleDraft('last_played'), value: '90' },
        { ...newRuleDraft('favorite'), value: 'false' },
        { ...newRuleDraft('genre'), op: 'contains' as const, value: '  rock ' },
      ],
      sortField: 'play_count' as const,
      descending: true,
      limit: '25',
    };
    expect(draftToRules(draft)).toEqual({
      match_mode: 'all',
      rules: [
        { field: 'bpm', op: 'between', value: [120, 130] },
        { field: 'last_played', op: 'not_within_days', value: 90 },
        { field: 'favorite', value: false },
        { field: 'genre', op: 'contains', value: 'rock' },
      ],
      sort: { field: 'play_count', descending: true },
      limit: 25,
    });
  });

  it.each([
    ['an empty number', { ...newRuleDraft('rating'), value: '' }],
    ['a word as a number', { ...newRuleDraft('play_count'), value: 'many' }],
    ['a range with one end', { ...newRuleDraft('bpm'), value2: '' }],
    ['an empty genre', newRuleDraft('genre')],
    ['a key that does not exist', { ...newRuleDraft('key'), value: '13C' }],
  ])('rejects %s', (_name, rule) => {
    expect(draftToRule(rule)).toBeNull();
    expect(draftToRules({ ...newSmartDraft(), rules: [rule] })).toBeNull();
  });

  it.each(['0', '-3', '2.5', 'ten'])('rejects the limit %s', (limit) => {
    expect(draftToRules({ ...newSmartDraft(), limit })).toBeNull();
  });

  it('reads a saved playlist back into the same rules', () => {
    const rules: SmartRules = {
      match_mode: 'any',
      rules: [
        { field: 'bit_depth', op: 'at_least', value: 24 },
        { field: 'bpm', op: 'between', value: [90, 100] },
        { field: 'key', op: 'compatible_with', value: '8A' },
        { field: 'favorite', value: true },
      ],
      sort: { field: 'random', descending: false },
      limit: null,
    };
    expect(draftToRules(draftFromPlaylist({ id: 3, name: 'Mix', rules }))).toEqual(rules);
  });
});
