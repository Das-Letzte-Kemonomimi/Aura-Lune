import { useState, useEffect, useCallback, useId, useRef } from 'react';
import { type CommandName, errorMessage, invoke } from '../../api/ipc';
import { Bookmark, Plus, Trash2, Edit2, Play, Check, X, Clock, Scissors } from '../ui/icons';
import { formatTimeMs, parseTimeToMs } from '../../utils/timeFormat';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { TrackBookmarkDto } from '../../types/player';
import { currentPositionMs } from '../../state/livePlayback';
import { fmt } from '../../utils/fmt';
import {
  Button,
  Callout,
  Card,
  CardOpenButton,
  ConfirmButton,
  EmptyState,
  IconButton,
  LeavingList,
  LoadingBlock,
  ModalBody,
  ModalHeader,
  ModalShell,
  SectionHeader,
  TextField,
} from '../ui';

interface TrackBookmarksModalProps {
  trackId: number;
  trackTitle: string;
  currentPositionMs: number;
  durationMs: number | null;
  onSeek: (positionMs: number) => void;
  onClose: () => void;
  onBookmarksUpdated: () => void;
  onExportRange: (startMs: number, endMs: number) => void;
  onSetAsLoop: (startMs: number | null, endMs: number | null) => void;
  currentLang?: Language;
}

interface BookmarkRowProps {
  bookmark: TrackBookmarkDto;
  loc: Translations;
  onSeek: () => void;
  onSetAsLoop: TrackBookmarksModalProps['onSetAsLoop'];
  /** False when it failed. */
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  /** Exports the music up to the next bookmark; the last one has none. */
  exportSection: { label: string; run: () => void } | null;
}

/** One saved point. A click anywhere on it jumps there, except while its name is being edited. */
function BookmarkRow({ bookmark, loc, onSeek, onSetAsLoop, onRename, onDelete, exportSection }: BookmarkRowProps) {
  /** The name as typed, or null while it is only shown. */
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<'rename' | 'delete' | null>(null);

  const rename = async () => {
    const name = draft?.trim();
    if (!name) return;
    setBusy('rename');
    if (await onRename(name)) setDraft(null);
    setBusy(null);
  };
  const remove = async () => {
    setBusy('delete');
    await onDelete();
    setBusy(null);
  };

  return (
    <Card padding="xs" interactive={draft === null} data-stationary className="relative flex items-center justify-between gap-2">
      {draft === null ? (
        <>
          <CardOpenButton label={loc.trackBookmarks.seekAndPlay} onClick={onSeek} />
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Play size={14} aria-hidden="true" className="shrink-0 text-fg-muted" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-fg">{bookmark.name}</div>
              <div className="font-mono text-xs text-accent-amber">{formatTimeMs(bookmark.position_ms)}</div>
            </div>
          </div>
        </>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <TextField
            size="sm"
            aria-label={loc.trackBookmarks.rename}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void rename()}
            autoFocus
            className="flex-1"
          />
          <IconButton size="sm" label={loc.trackBookmarks.saveName} busy={busy === 'rename'} onClick={() => void rename()}>
            <Check />
          </IconButton>
          <IconButton size="sm" label={loc.common.cancel} onClick={() => setDraft(null)}>
            <X />
          </IconButton>
        </div>
      )}

      <div className="relative z-2 flex shrink-0 items-center gap-1">
        <Button size="sm" onClick={() => onSetAsLoop(bookmark.position_ms, null)} title={loc.trackBookmarks.setLoopA}>
          A
        </Button>
        <Button size="sm" onClick={() => onSetAsLoop(null, bookmark.position_ms)} title={loc.trackBookmarks.setLoopB}>
          B
        </Button>
        {exportSection && (
          <IconButton size="sm" label={exportSection.label} onClick={exportSection.run}>
            <Scissors />
          </IconButton>
        )}
        {draft === null && (
          <IconButton size="sm" label={loc.trackBookmarks.rename} onClick={() => setDraft(bookmark.name)}>
            <Edit2 />
          </IconButton>
        )}
        <IconButton
          size="sm"
          label={loc.trackBookmarks.deleteBookmark}
          busy={busy === 'delete'}
          onClick={() => void remove()}
          className="hover:text-accent-red"
        >
          <Trash2 />
        </IconButton>
      </div>
    </Card>
  );
}

/** The saved points of a track, and a form that adds one. */
export function TrackBookmarksModal({
  trackId,
  trackTitle,
  currentPositionMs: givenPositionMs,
  durationMs,
  onSeek,
  onClose,
  onBookmarksUpdated,
  onExportRange,
  onSetAsLoop,
  currentLang = 'pl',
}: TrackBookmarksModalProps) {
  const playingMs = () => currentPositionMs(givenPositionMs);
  const loc = getTranslations(currentLang);
  /** Null until they are loaded. */
  const [loaded, setLoaded] = useState<TrackBookmarkDto[] | null>(null);
  const bookmarks = loaded ?? [];
  const [first, last] = [bookmarks[0], bookmarks[bookmarks.length - 1]];
  const [newBookmarkName, setNewBookmarkName] = useState('');
  const [newBookmarkTime, setNewBookmarkTime] = useState(() => `${playingMs()}ms`);
  const [timeError, setTimeError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();

  const changeTime = (time: string) => {
    setNewBookmarkTime(time);
    setTimeError(null);
  };

  // The next track may start while the dialog is open. A `key` would open the dialog anew, on top
  // of anything that was opened over it.
  const [shownTrackId, setShownTrackId] = useState(trackId);
  if (shownTrackId !== trackId) {
    setShownTrackId(trackId);
    setLoaded(null);
    changeTime(`${playingMs()}ms`);
    setError(null);
  }

  const trackIdRef = useRef(trackId);
  const loadBookmarks = useCallback(async () => {
    try {
      const found = await invoke<TrackBookmarkDto[]>('get_track_bookmarks', { trackId });
      if (trackIdRef.current !== trackId) return;
      setLoaded(found);
      setError(null);
    } catch (err: unknown) {
      if (trackIdRef.current === trackId) setError(errorMessage(err));
    }
  }, [trackId]);

  useEffect(() => {
    trackIdRef.current = trackId;
    void loadBookmarks();
  }, [trackId, loadBookmarks]);

  /** Runs a command that changes the bookmarks and shows them anew. False when it failed. */
  const change = async (command: CommandName, args: Record<string, unknown>): Promise<boolean> => {
    try {
      await invoke(command, args);
    } catch (err: unknown) {
      setError(errorMessage(err));
      return false;
    }
    await loadBookmarks();
    onBookmarksUpdated();
    return true;
  };

  const handleAddBookmark = async () => {
    const name =
      newBookmarkName.trim() || fmt(loc.trackBookmarks.defaultMarkerName, String(bookmarks.length + 1));
    const typedTime = newBookmarkTime.trim();
    const positionMs = typedTime ? parseTimeToMs(typedTime) : playingMs();
    if (positionMs === null) {
      setTimeError(loc.player.invalidTimeFormat);
      return;
    }

    setAdding(true);
    const saved = await change('add_track_bookmark', {
      trackId,
      name,
      positionMs: Math.min(positionMs, durationMs || positionMs),
    });
    setAdding(false);
    if (!saved) return;
    setNewBookmarkName('');
    changeTime(`${playingMs()}ms`);
  };

  const exportRange = (from: TrackBookmarkDto, to: TrackBookmarkDto) => {
    onExportRange(from.position_ms, to.position_ms);
    onClose();
  };

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.trackBookmarks.title}
        subtitle={<span className="block truncate">{trackTitle}</span>}
        icon={<Bookmark size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        {error && <Callout tone="danger">{error}</Callout>}

        {/* Form for adding a new marker */}
        <Card variant="inset" padding="sm" className="flex flex-col gap-3">
          <SectionHeader title={loc.trackBookmarks.addNewBookmark} description={loc.trackBookmarks.quickAddTip} />
          <div className="grid grid-cols-[1fr_--spacing(35)] gap-2">
            <TextField
              aria-label={loc.trackBookmarks.namePlaceholder}
              placeholder={loc.trackBookmarks.namePlaceholder}
              value={newBookmarkName}
              onChange={(e) => setNewBookmarkName(e.target.value)}
            />
            <div className="flex gap-1">
              <div className="min-w-0 flex-1">
                <TextField
                  mono
                  aria-label={loc.trackBookmarks.timePlaceholder}
                  placeholder={loc.trackBookmarks.timePlaceholder}
                  value={newBookmarkTime}
                  onChange={(e) => changeTime(e.target.value)}
                  error={timeError}
                  className="px-2"
                />
              </div>
              <IconButton
                variant="secondary"
                label={loc.trackBookmarks.insertCurrentPos}
                onClick={() => changeTime(`${playingMs()}ms`)}
              >
                <Clock />
              </IconButton>
            </div>
          </div>
          <Button variant="primary" busy={adding} onClick={() => void handleAddBookmark()} className="self-end">
            <Plus />
            {loc.trackBookmarks.addBookmark}
          </Button>
        </Card>

        <SectionHeader
          title={loc.trackBookmarks.savedBookmarks}
          count={bookmarks.length || undefined}
          actions={
            bookmarks.length > 0 && (
              // Another track may start while the question is open; it asked about the last one.
              <ConfirmButton
                key={trackId}
                size="sm"
                question={fmt(loc.trackBookmarks.deleteAllConfirm, String(bookmarks.length))}
                confirmLabel={loc.trackBookmarks.deleteAll}
                cancelLabel={loc.common.cancel}
                onConfirm={() => change('delete_all_track_bookmarks', { trackId })}
              >
                <Trash2 />
                {loc.trackBookmarks.deleteAll}
              </ConfirmButton>
            )
          }
        />

        {bookmarks.length >= 2 && (
          <Card variant="inset" padding="row" className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h4 className="text-ui font-semibold text-fg">{loc.trackBookmarks.exportRangeWithBookmarks}</h4>
              <p className="text-xs text-fg-muted">{fmt(loc.trackBookmarks.rangeFirstToLast, first.name, last.name)}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                size="sm"
                onClick={() => {
                  onSetAsLoop(first.position_ms, last.position_ms);
                  onClose();
                }}
              >
                {loc.trackBookmarks.abLoop}
              </Button>
              <Button size="sm" onClick={() => exportRange(first, last)}>
                <Scissors /> {loc.trackBookmarks.export}
              </Button>
            </div>
          </Card>
        )}

        {!loaded && !error && <LoadingBlock label={loc.trackBookmarks.loading} />}

        <div>
          {/* Another track has other bookmarks: those of the last one do not fade out. */}
          <LeavingList key={trackId} items={bookmarks} keyOf={(bm) => bm.id}>
            {(bm) => {
              // A row that is fading out is no longer in the list, and finds the first one here.
              const next = bookmarks.at(bookmarks.indexOf(bm) + 1);
              return (
                <BookmarkRow
                  bookmark={bm}
                  loc={loc}
                  onSeek={() => onSeek(bm.position_ms)}
                  onSetAsLoop={onSetAsLoop}
                  onRename={(name) => change('update_track_bookmark', { bookmarkId: bm.id, name })}
                  onDelete={() => change('delete_track_bookmark', { bookmarkId: bm.id })}
                  exportSection={
                    next && next !== bookmarks[0]
                      ? { label: fmt(loc.trackBookmarks.exportSection, bm.name, next.name), run: () => exportRange(bm, next) }
                      : null
                  }
                />
              );
            }}
          </LeavingList>
          {loaded?.length === 0 && <EmptyState icon={<Bookmark />} title={loc.trackBookmarks.noBookmarksFound} />}
        </div>
      </ModalBody>
    </ModalShell>
  );
}
