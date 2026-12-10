export type SongRole =
  | 'writer'
  | 'composer'
  | 'lyricist'
  | 'producer'
  | 'arranger'
  | 'remixer'
  | 'performer'
  | 'mixer'
  | 'engineer';

export type ConnectionKind = 'samples' | 'sampled_by' | 'remix_of' | 'remixed_by' | 'other_version';

export interface CreditedPerson {
  name: string;
  role: SongRole;
  /** What a performer played or sang. */
  details: string[];
  /** Other library tracks this person performed or composed. */
  track_ids: number[];
}

export interface SongConnection {
  kind: ConnectionKind;
  title: string;
  artist: string;
  /** The connected song in the library, if there is one. */
  track_ids: number[];
}

export interface SongCredits {
  track_id: number;
  /** Unix seconds of the MusicBrainz lookup. */
  fetched_at: number;
  found: boolean;
  is_cover: boolean;
  people: CreditedPerson[];
  connections: SongConnection[];
}
