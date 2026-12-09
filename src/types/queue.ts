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
