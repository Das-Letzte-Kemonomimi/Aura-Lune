import { fmt } from './fmt';

/** Playback time `M:SS` (e.g. 3:45); `0:00` when unknown. */
export function formatTime(ms: number | null | undefined): string {
  const totalSec = ms && ms > 0 ? Math.floor(ms / 1000) : 0;
  return `${Math.floor(totalSec / 60)}:${String(totalSec % 60).padStart(2, '0')}`;
}

/** Playback time down to the millisecond: `M:SS.mmm` (e.g. 1:23.450). */
export function formatTimeMs(ms: number | null | undefined): string {
  const millis = ms && ms > 0 ? Math.floor(ms % 1000) : 0;
  return `${formatTime(ms)}.${String(millis).padStart(3, '0')}`;
}

/** Length of a song: `M:SS` or `H:MM:SS`; `--:--` when unknown. */
export function formatDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '--:--';
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}` : `${minutes}:${seconds}`;
}

/**
 * Parses typed time into whole milliseconds; `null` when it is not a time.
 * Accepts "860ms", "1.5s", "MM:SS.mmm", "HH:MM:SS.mmm", decimal seconds ("12.5") and plain
 * milliseconds ("860"), with a decimal comma and a leading "A:" / "punkt A:" too.
 */
export function parseTimeToMs(input: string): number | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/^(?:punkt\s*)?[ab]\s*:\s*/, '')
    .replace(',', '.');
  const isMs = text.endsWith('ms') || /^[^s:.]*$/.test(text);
  const parts = text.replace(/m?s$/, '').split(':').map(Number.parseFloat);
  if (parts.length > 3 || parts.some(Number.isNaN)) return null;
  const value = parts.reduce((total, part) => total * 60 + part, 0);
  return Math.max(0, Math.round(isMs ? value : value * 1000));
}

export interface RelativeTimeLabels {
  never: string;
  justNow: string;
  /** Templates with a `{0}` placeholder for the count. */
  minutesAgo: string;
  hoursAgo: string;
  daysAgo: string;
  oneDayAgo: string;
}

/**
 * Formats a unix timestamp (seconds) as "5 min ago" / "3 h ago" / "2 days ago".
 * `nowSec` is injectable for deterministic tests.
 */
export function formatRelativeTime(
  timestampSec: number | null | undefined,
  labels: RelativeTimeLabels,
  nowSec: number = Math.floor(Date.now() / 1000),
): string {
  if (!timestampSec) return labels.never;
  const diff = Math.max(0, nowSec - timestampSec);
  if (diff < 60) return labels.justNow;
  if (diff < 3600) return fmt(labels.minutesAgo, Math.floor(diff / 60));
  if (diff < 86400) return fmt(labels.hoursAgo, Math.floor(diff / 3600));
  const days = Math.floor(diff / 86400);
  return days === 1 ? labels.oneDayAgo : fmt(labels.daysAgo, days);
}

export interface ListenTimeUnits {
  hours: string;
  mins: string;
  secs: string;
}

/**
 * Formats a listening total as "3 h 5 min", "42 min" or "30 s". The unit labels come from
 * the locale (`loc.stats.hoursUnit` / `minsUnit` / `secsUnit`).
 */
export function formatListenTime(ms: number | null | undefined, units: ListenTimeUnits): string {
  const totalSecs = ms && ms > 0 ? Math.floor(ms / 1000) : 0;
  const totalMins = Math.floor(totalSecs / 60);
  if (totalMins >= 60) return `${Math.floor(totalMins / 60)} ${units.hours} ${totalMins % 60} ${units.mins}`;
  if (totalMins > 0) return `${totalMins} ${units.mins}`;
  return `${totalSecs} ${units.secs}`;
}

/** Length of an album or list: `1h 23m` or `12m 34s`; empty when unknown. */
export function formatAlbumDuration(ms: number | null | undefined): string {
  if (!ms || ms <= 0) return '';
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m ${totalSec % 60}s`;
}
