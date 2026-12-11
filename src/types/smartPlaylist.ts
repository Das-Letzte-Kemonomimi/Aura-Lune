/** Mirrors `domain::smart_playlist` (the JSON stored in the database). */

export type SmartMatchMode = 'all' | 'any';

export type SmartNumberField = 'play_count' | 'rating' | 'bpm' | 'bit_depth';
export type SmartDateField = 'last_played' | 'date_added';
export type SmartTextField = 'genre' | 'format';

export type SmartRule =
  | { field: SmartNumberField; op: 'is' | 'at_least' | 'at_most'; value: number }
  | { field: SmartNumberField; op: 'between'; value: [number, number] }
  | { field: SmartDateField; op: 'within_days' | 'not_within_days'; value: number }
  | { field: SmartTextField; op: 'is' | 'is_not' | 'contains' | 'not_contains'; value: string }
  | { field: 'key'; op: 'is' | 'is_not' | 'compatible_with'; value: string }
  | { field: 'favorite'; value: boolean };

export type SmartField = SmartRule['field'];

export type SmartSortField =
  | 'title'
  | 'artist'
  | 'play_count'
  | 'last_played'
  | 'rating'
  | 'bpm'
  | 'date_added'
  | 'random';

export interface SmartSort {
  field: SmartSortField;
  descending: boolean;
}

export interface SmartRules {
  match_mode: SmartMatchMode;
  rules: SmartRule[];
  sort: SmartSort | null;
  limit: number | null;
}

export interface SmartPlaylist {
  id: number;
  name: string;
  rules: SmartRules;
}
