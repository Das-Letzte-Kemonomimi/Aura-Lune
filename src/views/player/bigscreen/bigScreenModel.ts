import type { ChordSegment } from '../../../types/analysis';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';
import { VISUAL_MODES } from '../sections/playerDisplayModel';
import { playOrderFrom } from '../sections/queue/queueModel';

export const BIG_SCREEN_BACKDROPS = ['cover-aura', 'wallpaper', 'void'] as const;
export type BigScreenBackdropMode = (typeof BIG_SCREEN_BACKDROPS)[number];

export const BIG_SCREEN_SIDE_PANELS = ['none', 'lyrics', 'karaoke', 'queue'] as const;
export type BigScreenSidePanel = (typeof BIG_SCREEN_SIDE_PANELS)[number];

export const BIG_SCREEN_AMBIENT_SPECTRUM = ['ribbon', 'off'] as const;

export type BigScreenShortcutAction =
  | 'close'
  | 'cycleVisual'
  | 'toggleLyrics'
  | 'toggleKaraoke'
  | 'toggleQueue'
  | 'cycleBackdrop'
  | 'togglePinHud';

interface QueueEntry {
  index: number;
  item: QueueItem;
}

const after = <T>(values: readonly T[], current: T): T => values[(values.indexOf(current) + 1) % values.length];

export const cycleVisualMode = (current: NowPlayingVisualMode) => after(VISUAL_MODES, current);
export const cycleBackdropMode = (current: BigScreenBackdropMode) => after(BIG_SCREEN_BACKDROPS, current);

/** The songs after the current one, in shuffle order when that is on, and around the end when the queue repeats. */
export function resolveUpcomingQueueEntries(queue: PlaybackQueue, limit: number): QueueEntry[] {
  const { items, current_index: currentIndex, shuffle, shuffle_order: shuffleOrder, shuffle_cursor: shuffleCursor } = queue;
  const shuffled = shuffle && shuffleOrder.length === items.length;
  const current = shuffled ? Math.max(0, shuffleCursor) : (currentIndex ?? -1);
  const order = playOrderFrom(items.length, shuffled ? shuffleOrder : null, 0);
  const repeated = queue.loop_mode === 'Queue' ? order.slice(0, Math.max(0, current)) : [];
  return [...order.slice(current + 1), ...repeated].slice(0, limit).map((index) => ({ index, item: items[index] }));
}

/** The song that plays next, or `null` when the current one repeats or is the last. */
export function resolveNextTrackEntry(queue: PlaybackQueue): QueueEntry | null {
  if (queue.loop_mode === 'Track' || queue.items.length === 0) return null;
  const next = resolveUpcomingQueueEntries(queue, 1).at(0);
  if (next) return next;
  return queue.loop_mode === 'Queue' && queue.items.length === 1 ? { index: 0, item: queue.items[0] } : null;
}

/** True during the last 10 seconds of a song longer than 20 seconds. */
export function isUpNextWindow(positionMs: number, durationMs: number | null): boolean {
  if (durationMs === null || durationMs <= 20_000 || positionMs <= 0) return false;
  const remaining = durationMs - positionMs;
  return remaining > 0 && remaining <= 10_000;
}

const SHORTCUTS: Partial<Record<string, BigScreenShortcutAction>> = {
  escape: 'close',
  f11: 'close',
  v: 'cycleVisual',
  l: 'toggleLyrics',
  k: 'toggleKaraoke',
  q: 'toggleQueue',
  b: 'cycleBackdrop',
  h: 'togglePinHud',
};

/** Maps a keyboard event to a Full-Screen action, ignoring modified chords so global hotkeys keep working. */
export function resolveBigScreenShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
): BigScreenShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  return SHORTCUTS[event.key.toLowerCase()] ?? null;
}

/** Whether a dialog is open above the full player. */
export const hasOpenDialog = () => document.querySelector('[role="dialog"]') !== null;

/** Whether the event target is a text-entry control that must own typing keys. */
export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])') !== null;
}

/** Binary-searches sorted chord segments for the active chord at `positionMs`. */
export function findActiveChord(chords: readonly ChordSegment[], positionMs: number): string | null {
  let lo = 0;
  let hi = chords.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = chords[mid];
    if (positionMs < seg.start_ms) {
      hi = mid - 1;
    } else if (positionMs >= seg.end_ms) {
      lo = mid + 1;
    } else {
      const label = seg.chord.trim();
      return label && label !== 'N' && label !== 'N/C' ? label : null;
    }
  }
  return null;
}
