import type { YtDlpJobDto, YtDlpJobItemDto } from '../types/downloads';

/** A download job item for tests. */
export function downloadItem(overrides: Partial<YtDlpJobItemDto> = {}): YtDlpJobItemDto {
  return {
    id: 'item-1',
    external_id: null,
    title: 'Track',
    state: 'Pending',
    percent: 0,
    downloaded_bytes: null,
    total_bytes: null,
    speed_bytes_per_sec: null,
    eta_seconds: null,
    file_path: null,
    format: null,
    track: null,
    error: null,
    ...overrides,
  };
}

/** A download job of one YouTube track for tests; pass `url` and `is_playlist` for a list. */
export function downloadJob(overrides: Partial<YtDlpJobDto> = {}): YtDlpJobDto {
  return {
    id: 'job-1',
    url: 'https://music.youtube.com/watch?v=vid1',
    title: 'Track',
    dest_dir: '/music',
    format: 'original',
    bitrate: '0',
    folder_structure: 'playlist',
    is_playlist: false,
    max_items: null,
    selected_indices: [],
    state: 'Pending',
    percent: 0,
    speed_bytes_per_sec: null,
    eta_seconds: null,
    completed_items: 0,
    total_items: 1,
    items: [],
    error: null,
    created_at_ms: 1000,
    completed_at_ms: null,
    ...overrides,
  };
}
