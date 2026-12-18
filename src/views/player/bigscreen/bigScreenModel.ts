import type { ChordSegment } from '../../../types/analysis';
import type { NowPlayingVisualMode } from '../../../types/navigation';
import type { PlaybackQueue, QueueItem } from '../../../types/queue';

export const BIG_SCREEN_BACKDROPS = ['cover-aura', 'wallpaper', 'void'] as const;
export type BigScreenBackdropMode = (typeof BIG_SCREEN_BACKDROPS)[number];

export const BIG_SCREEN_SIDE_PANELS = ['none', 'lyrics', 'karaoke', 'queue'] as const;
export type BigScreenSidePanel = (typeof BIG_SCREEN_SIDE_PANELS)[number];

export const BIG_SCREEN_AMBIENT_SPECTRUM = ['ribbon', 'off'] as const;
export type BigScreenAmbientSpectrum = (typeof BIG_SCREEN_AMBIENT_SPECTRUM)[number];

export type BigScreenShortcutAction =
  | 'close'
  | 'cycleVisual'
  | 'toggleLyrics'
  | 'toggleKaraoke'
  | 'toggleQueue'
  | 'cycleBackdrop'
  | 'togglePinHud';

const VISUAL_MODE_ORDER: readonly NowPlayingVisualMode[] = ['cover', 'turntable', 'tape', 'vumeter'];

export interface QueueEntry {
  index: number;
  item: QueueItem;
}

/** Cycles Now Playing / Full Screen visual showcase modes in showcase selector order. */
export function cycleVisualMode(current: NowPlayingVisualMode): NowPlayingVisualMode {
  const idx = VISUAL_MODE_ORDER.indexOf(current);
  return VISUAL_MODE_ORDER[(idx + 1) % VISUAL_MODE_ORDER.length];
}

/** Cycles Full-Screen backdrop styles (`cover-aura` -> `wallpaper` -> `void`). */
export function cycleBackdropMode(current: BigScreenBackdropMode): BigScreenBackdropMode {
  const idx = BIG_SCREEN_BACKDROPS.indexOf(current);
  return BIG_SCREEN_BACKDROPS[(idx + 1) % BIG_SCREEN_BACKDROPS.length];
}

/** Resolves ordered upcoming queue entries after the current track, respecting shuffle order and queue loop. */
export function resolveUpcomingQueueEntries(queue: PlaybackQueue | undefined, limit = 80): QueueEntry[] {
  if (!queue || queue.items.length === 0 || limit <= 0) return [];
  const { items, current_index: currentIndex, shuffle, shuffle_order: shuffleOrder, shuffle_cursor: shuffleCursor, loop_mode: loopMode } = queue;
  const entries: QueueEntry[] = [];

  if (shuffle && shuffleOrder.length === items.length) {
    const startCursor = Math.max(0, shuffleCursor);
    for (let pos = startCursor + 1; pos < shuffleOrder.length && entries.length < limit; pos += 1) {
      const idx = shuffleOrder[pos];
      if (idx >= 0 && idx < items.length) {
        entries.push({ index: idx, item: items[idx] });
      }
    }
    if (loopMode === 'Queue') {
      for (let pos = 0; pos < startCursor && entries.length < limit; pos += 1) {
        const idx = shuffleOrder[pos];
        if (idx >= 0 && idx < items.length) {
          entries.push({ index: idx, item: items[idx] });
        }
      }
    }
    return entries;
  }

  const startIdx = currentIndex !== null && currentIndex >= 0 ? currentIndex + 1 : 0;
  for (let idx = startIdx; idx < items.length && entries.length < limit; idx += 1) {
    entries.push({ index: idx, item: items[idx] });
  }
  if (loopMode === 'Queue' && currentIndex !== null && currentIndex > 0) {
    for (let idx = 0; idx < currentIndex && entries.length < limit; idx += 1) {
      entries.push({ index: idx, item: items[idx] });
    }
  }
  return entries;
}

/** Resolves the single track that will actually play next (returns `null` on single-track repeat or queue end). */
export function resolveNextTrackEntry(queue: PlaybackQueue | undefined): QueueEntry | null {
  if (!queue || queue.items.length === 0 || queue.loop_mode === 'Track') return null;
  const [first] = resolveUpcomingQueueEntries(queue, 1);
  if (first) return first;
  if (queue.loop_mode === 'Queue' && queue.items.length === 1) {
    return { index: 0, item: queue.items[0] };
  }
  return null;
}

/** True during the final 10 seconds of a non-live track (> 20 s long) when the Up Next preview pill may appear. */
export function isUpNextWindow(
  positionMs: number,
  durationMs: number | null | undefined,
  isRadioStream = false,
): boolean {
  if (isRadioStream || durationMs == null || durationMs <= 20_000 || positionMs <= 0) {
    return false;
  }
  const remaining = durationMs - positionMs;
  return remaining > 0 && remaining <= 10_000;
}

/** Maps a keyboard event to a Full-Screen action, ignoring modified chords so global hotkeys keep working. */
export function resolveBigScreenShortcut(
  event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey'>,
): BigScreenShortcutAction | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  if (event.key === 'Escape' || event.key === 'F11') return 'close';
  switch (event.key.toLowerCase()) {
    case 'v':
      return 'cycleVisual';
    case 'l':
      return 'toggleLyrics';
    case 'k':
      return 'toggleKaraoke';
    case 'q':
      return 'toggleQueue';
    case 'b':
      return 'cycleBackdrop';
    case 'h':
      return 'togglePinHud';
    default:
      return null;
  }
}

/** Whether the event target is a text-entry control that must own typing keys. */
export function isTextInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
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
