export interface QueueItem {
  id: string;
  track_id: number | null;
  uri: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number;
}

export interface PlaybackQueue {
  items: QueueItem[];
  current_index: number | null;
  loop_mode: 'None' | 'Track' | 'Queue';
  shuffle: boolean;
  shuffle_order: number[];
  shuffle_cursor: number;
  items_revision?: number;
}

export type QueueCleanupAction = 'RemovePlayed' | 'ClearUpcoming' | 'Deduplicate' | 'ShuffleUpcoming';

export interface QueueMutationAck {
  items_revision: number;
  current_index: number | null;
  shuffle_cursor: number;
  item_count: number;
}

export interface QueueShuffleOrderDto {
  shuffle_order: number[];
  shuffle_cursor: number;
  items_revision: number;
}

export interface QueueColumnConfig {
  showIndex: boolean;
  showCover: boolean;
  showArtist: boolean;
  showAlbum: boolean;
  showFormatBadge: boolean;
  showDuration: boolean;
  showPath: boolean;
  compactMode: boolean;
}

export const DEFAULT_QUEUE_COLUMNS: QueueColumnConfig = {
  showIndex: true,
  showCover: true,
  showArtist: true,
  showAlbum: true,
  showFormatBadge: true,
  showDuration: true,
  showPath: false,
  compactMode: false,
};

export function getQueueGridTemplate(cfg: QueueColumnConfig): string {
  const parts: string[] = [];
  // Fixed left gutter: selection checkbox + drag handle + optional index
  parts.push(cfg.showIndex ? '64px' : '40px');
  if (cfg.showCover) parts.push(cfg.compactMode ? '36px' : '44px');
  parts.push('minmax(150px, 1.45fr)');
  if (cfg.showAlbum) parts.push('minmax(120px, 1.35fr)');
  if (cfg.showFormatBadge) parts.push('minmax(104px, 128px)');
  if (cfg.showPath) parts.push('minmax(110px, 1.25fr)');
  if (cfg.showDuration) parts.push('56px');
  parts.push('92px');
  return parts.join(' ');
}

