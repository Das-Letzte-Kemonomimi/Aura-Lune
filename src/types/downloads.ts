import type { TrackRecord } from './library';

export type DownloadJobState =
  | 'Pending'
  | 'Downloading'
  | 'Paused'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export interface YtDlpProbeEntryDto {
  index: number;
  id: string | null;
  title: string;
  uploader: string | null;
  duration_sec: number | null;
  url: string | null;
  thumbnail: string | null;
}

export interface YtDlpProbeResultDto {
  url: string;
  title: string;
  uploader: string | null;
  is_playlist: boolean;
  entries: YtDlpProbeEntryDto[];
}

export interface YtDlpEnqueueRequest {
  url: string;
  title?: string | null;
  target_dir?: string | null;
  format?: string | null;
  bitrate?: string | null;
  download_playlist?: boolean | null;
  max_items?: number | null;
  selected_indices?: number[] | null;
  folder_structure?: string | null;
}

export interface YtDlpJobItemDto {
  id: string;
  /** The source's own id of the track (a YouTube video id), once yt-dlp has reported it. */
  external_id: string | null;
  title: string;
  state: DownloadJobState;
  percent: number;
  downloaded_bytes: number | null;
  total_bytes: number | null;
  speed_bytes_per_sec: number | null;
  eta_seconds: number | null;
  file_path: string | null;
  format: string | null;
  track: TrackRecord | null;
  error: string | null;
}

export interface YtDlpJobDto {
  id: string;
  url: string;
  title: string;
  dest_dir: string;
  format: string;
  bitrate: string;
  folder_structure: string;
  is_playlist: boolean;
  /** The limit and the chosen songs of a list job, so that a retry asks for the same ones. */
  max_items: number | null;
  selected_indices: number[];
  state: DownloadJobState;
  percent: number;
  speed_bytes_per_sec: number | null;
  eta_seconds: number | null;
  completed_items: number;
  total_items: number;
  items: YtDlpJobItemDto[];
  error: string | null;
  created_at_ms: number;
  completed_at_ms: number | null;
}

export interface YtDlpProgressEvent {
  job: YtDlpJobDto;
}

export interface YtDlpItemDoneEvent {
  job_id: string;
  item: YtDlpJobItemDto;
}

/** A direct download from the download hub (`list_download_jobs`). */
export interface DownloadJob {
  id: string;
  destination_path: string;
  state: DownloadJobState;
  downloaded_bytes: number;
  total_bytes: number | null;
  expected_sha256: string | null;
  actual_sha256: string | null;
  error: string | null;
}
