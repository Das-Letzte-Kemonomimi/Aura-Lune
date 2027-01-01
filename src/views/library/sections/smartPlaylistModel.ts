import { parseCamelotKey } from '../../../utils/harmonicMixing';
import type { SmartField, SmartMatchMode, SmartRule, SmartRules, SmartSortField } from '../../../types/smartPlaylist';

export const SMART_FIELDS: readonly SmartField[] = [
  'format',
  'genre',
  'rating',
  'favorite',
  'play_count',
  'last_played',
  'date_added',
  'bpm',
  'key',
  'bit_depth',
];

export const SMART_SORT_FIELDS: readonly SmartSortField[] = [
  'title',
  'artist',
  'play_count',
  'last_played',
  'rating',
  'bpm',
  'date_added',
  'random',
];

const NUMBER_OPS = ['at_least', 'at_most', 'is', 'between'] as const;
const DATE_OPS = ['within_days', 'not_within_days'] as const;
const TEXT_OPS = ['is', 'is_not', 'contains', 'not_contains'] as const;
const KEY_OPS = ['compatible_with', 'is', 'is_not'] as const;

export type SmartOp = (typeof NUMBER_OPS | typeof DATE_OPS | typeof TEXT_OPS | typeof KEY_OPS)[number];

/** The comparisons each field offers; the first one is the default. */
export const SMART_OPS: Record<SmartField, readonly SmartOp[]> = {
  play_count: NUMBER_OPS,
  rating: NUMBER_OPS,
  bpm: ['between', 'at_least', 'at_most', 'is'],
  bit_depth: NUMBER_OPS,
  last_played: ['not_within_days', 'within_days'],
  date_added: DATE_OPS,
  genre: TEXT_OPS,
  format: TEXT_OPS,
  key: KEY_OPS,
  favorite: ['is'],
};

const isOneOf = <T extends SmartOp>(ops: readonly T[], op: SmartOp): op is T => ops.some((known) => known === op);

/** One rule while it is being edited: the inputs hold text, valid or not. */
export interface SmartRuleDraft {
  /** Stable list key; not saved. */
  uid: number;
  field: SmartField;
  op: SmartOp;
  value: string;
  value2: string;
}

export interface SmartDraft {
  /** `null` for a playlist that has not been saved yet. */
  id: number | null;
  name: string;
  matchMode: SmartMatchMode;
  rules: SmartRuleDraft[];
  sortField: SmartSortField | 'none';
  descending: boolean;
  limit: string;
}

const DEFAULT_VALUES: Record<SmartField, [string, string]> = {
  play_count: ['5', '20'],
  rating: ['4', '5'],
  bpm: ['120', '130'],
  bit_depth: ['24', '32'],
  last_played: ['90', ''],
  date_added: ['30', ''],
  genre: ['', ''],
  format: ['FLAC', ''],
  key: ['8A', ''],
  favorite: ['true', ''],
};

let nextUid = 0;

/** A new rule on `field` with its default comparison and an example value. */
export function newRuleDraft(field: SmartField): SmartRuleDraft {
  const [value, value2] = DEFAULT_VALUES[field];
  return { uid: ++nextUid, field, op: SMART_OPS[field][0], value, value2 };
}

export function newSmartDraft(): SmartDraft {
  return {
    id: null,
    name: '',
    matchMode: 'all',
    rules: [newRuleDraft('rating')],
    sortField: 'none',
    descending: false,
    limit: '',
  };
}

function ruleToDraft(rule: SmartRule): SmartRuleDraft {
  const base = { uid: ++nextUid, field: rule.field, value2: '' };
  if (rule.field === 'favorite') return { ...base, op: 'is', value: String(rule.value) };
  if (rule.op === 'between') {
    return { ...base, op: rule.op, value: String(rule.value[0]), value2: String(rule.value[1]) };
  }
  return { ...base, op: rule.op, value: String(rule.value) };
}

export function draftFromPlaylist(playlist: { id: number; name: string; rules: SmartRules }): SmartDraft {
  const { rules } = playlist;
  return {
    id: playlist.id,
    name: playlist.name,
    matchMode: rules.match_mode,
    rules: rules.rules.map(ruleToDraft),
    sortField: rules.sort?.field ?? 'none',
    descending: rules.sort?.descending ?? false,
    limit: rules.limit ? String(rules.limit) : '',
  };
}

function parseNumber(text: string): number | null {
  if (!text.trim()) return null;
  const value = Number(text.replace(',', '.'));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

/** The rule a draft describes, or `null` while its value is missing or unreadable. */
export function draftToRule({ field, op, value, value2 }: SmartRuleDraft): SmartRule | null {
  switch (field) {
    case 'favorite':
      return { field, value: value === 'true' };
    case 'genre':
    case 'format': {
      const text = value.trim();
      return text && isOneOf(TEXT_OPS, op) ? { field, op, value: text } : null;
    }
    case 'key': {
      const text = value.trim();
      return parseCamelotKey(text) && isOneOf(KEY_OPS, op) ? { field, op, value: text } : null;
    }
    case 'last_played':
    case 'date_added': {
      const days = parseNumber(value);
      return days !== null && isOneOf(DATE_OPS, op) ? { field, op, value: Math.round(days) } : null;
    }
    default: {
      const first = parseNumber(value);
      if (first === null || !isOneOf(NUMBER_OPS, op)) return null;
      if (op !== 'between') return { field, op, value: first };
      const second = parseNumber(value2);
      return second === null ? null : { field, op, value: [first, second] };
    }
  }
}

/** The rules a draft describes, or `null` while any rule or the limit is incomplete. */
export function draftToRules(draft: SmartDraft): SmartRules | null {
  const rules: SmartRule[] = [];
  for (const rule of draft.rules) {
    const parsed = draftToRule(rule);
    if (!parsed) return null;
    rules.push(parsed);
  }
  let limit: number | null = null;
  if (draft.limit.trim()) {
    limit = parseNumber(draft.limit);
    if (limit === null || !Number.isInteger(limit) || limit < 1 || limit > 100_000) return null;
  }
  return {
    match_mode: draft.matchMode,
    rules,
    sort: draft.sortField === 'none' ? null : { field: draft.sortField, descending: draft.descending },
    limit,
  };
}
