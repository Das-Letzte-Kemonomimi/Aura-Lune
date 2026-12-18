export interface Playlist {
  id: number;
  name: string;
  created_at: number;
  track_count: number;
  description?: string;
  updated_at?: number;
  pinned?: boolean;
  total_duration_ms?: number;
  cover_urls?: string[];
  cover_album_ids?: number[];
  custom_cover_url?: string | null;
  preview_artists?: string[];
  has_hi_res?: boolean;
}
