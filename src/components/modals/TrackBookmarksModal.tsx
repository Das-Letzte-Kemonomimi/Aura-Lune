import React, { useState, useEffect, useCallback, useId, useRef } from 'react';
import { type CommandName, errorMessage, invoke } from '../../api/ipc';
import { Bookmark, Plus, Trash2, Edit2, Play, Check, X, Clock, Scissors } from '../ui/icons';
import { formatTimeMs, parseTimeToMs } from '../../utils/timeFormat';
import { type Language, getTranslations } from '../../i18n';
import type { TrackBookmarkDto } from '../../types/player';
import { currentPositionMs } from '../../state/livePlayback';
import { fmt } from '../../utils/fmt';
import { Button, Callout, Card, EmptyState, IconButton, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner, TextField, ConfirmDialog } from '../ui';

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

export const TrackBookmarksModal: React.FC<TrackBookmarksModalProps> = ({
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
}) => {
  const playingMs = () => currentPositionMs(givenPositionMs);
  const loc = getTranslations(currentLang);
  /** Null until they are loaded. */
  const [loaded, setLoaded] = useState<TrackBookmarkDto[] | null>(null);
  const bookmarks = loaded ?? [];
  const [newBookmarkName, setNewBookmarkName] = useState('');
  const [newBookmarkTime, setNewBookmarkTime] = useState(() => `${playingMs()}ms`);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editingName, setEditingName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmingDeleteAll, setConfirmingDeleteAll] = useState(false);
  const titleId = useId();

  // The next track may start while the dialog is open. A `key` would open the dialog anew, on top
  // of anything that was opened over it.
  const [shownTrackId, setShownTrackId] = useState(trackId);
  if (shownTrackId !== trackId) {
    setShownTrackId(trackId);
    setLoaded(null);
    setNewBookmarkTime(`${playingMs()}ms`);
    setEditingId(null);
    setError(null);
    setConfirmingDeleteAll(false);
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
      setError(loc.player.invalidTimeFormat);
      return;
    }

    const saved = await change('add_track_bookmark', {
      trackId,
      name,
      positionMs: Math.min(positionMs, durationMs || positionMs),
    });
    if (!saved) return;
    setNewBookmarkName('');
    setNewBookmarkTime(`${playingMs()}ms`);
  };

  const handleUpdateName = async (bookmarkId: number) => {
    const name = editingName.trim();
    if (name && (await change('update_track_bookmark', { bookmarkId, name }))) setEditingId(null);
  };

  const handleDeleteAll = async () => {
    await change('delete_all_track_bookmarks', { trackId });
    setConfirmingDeleteAll(false);
  };

  return (
    <>
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.trackBookmarks.title}
        subtitle={<span className="block truncate">{trackTitle}</span>}
        icon={<Bookmark size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {error && <Callout tone="danger" className="text-accent-red">{error}</Callout>}

        {/* Form for adding a new marker */}
        <Card variant="inset" padding="sm" className="flex flex-col gap-2.5">
          <span className="text-ui font-semibold text-fg">{loc.trackBookmarks.addNewBookmark}</span>
          <div className="grid grid-cols-[1fr_--spacing(35)] gap-2">
            <TextField
              aria-label={loc.trackBookmarks.namePlaceholder}
              placeholder={loc.trackBookmarks.namePlaceholder}
              value={newBookmarkName}
              onChange={(e) => setNewBookmarkName(e.target.value)}
            />
            <div className="flex gap-1">
              <TextField
                mono
                aria-label={loc.trackBookmarks.timePlaceholder}
                placeholder={loc.trackBookmarks.timePlaceholder}
                value={newBookmarkTime}
                onChange={(e) => setNewBookmarkTime(e.target.value)}
                className="px-2"
              />
              <IconButton
                variant="secondary"
                label={loc.trackBookmarks.insertCurrentPos}
                onClick={() => setNewBookmarkTime(`${playingMs()}ms`)}
              >
                <Clock />
              </IconButton>
            </div>
          </div>

          <div className="mt-1 flex justify-end">
            <Button variant="primary" onClick={handleAddBookmark}>
              <Plus />
              {loc.trackBookmarks.addBookmark}
            </Button>
          </div>
        </Card>

        {/* Bookmark list */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-ui font-semibold text-fg-secondary">
              {loc.trackBookmarks.savedBookmarks} ({bookmarks.length})
            </span>
            {bookmarks.length > 0 && (
              <Button variant="danger" size="sm" onClick={() => setConfirmingDeleteAll(true)}>
                <Trash2 />
                {loc.trackBookmarks.deleteAll}
              </Button>
            )}
          </div>

          {bookmarks.length >= 2 && (
            <Callout tone="cyan" className="mb-1 flex items-center justify-between gap-3">
              <div className="flex flex-col">
                <span className="text-ui font-bold text-fg">{loc.trackBookmarks.exportRangeWithBookmarks}</span>
                <span className="text-xs text-fg-muted">
                  {fmt(loc.trackBookmarks.rangeFirstToLast, bookmarks[0].name, bookmarks[bookmarks.length - 1].name)}
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    onSetAsLoop(bookmarks[0].position_ms, bookmarks[bookmarks.length - 1].position_ms);
                    onClose();
                  }}
                >
                  {loc.trackBookmarks.abLoop}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    onExportRange(bookmarks[0].position_ms, bookmarks[bookmarks.length - 1].position_ms);
                    onClose();
                  }}
                >
                  <Scissors /> {loc.trackBookmarks.export}
                </Button>
              </div>
            </Callout>
          )}

          {!loaded && !error && <Spinner label={loc.trackBookmarks.loading} className="mx-auto my-4" />}

          {loaded?.length === 0 && <EmptyState title={loc.trackBookmarks.noBookmarksFound} />}

          {bookmarks.map((bm, idx) => (
            <Card key={bm.id} padding="xs" className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <IconButton
                  size="sm"
                  label={loc.trackBookmarks.seekAndPlay}
                  onClick={() => onSeek(bm.position_ms)}
                >
                  <Play />
                </IconButton>

                {editingId === bm.id ? (
                  <div className="flex flex-1 items-center gap-1.5">
                    <TextField
                      size="sm"
                      aria-label={loc.trackBookmarks.rename}
                      value={editingName}
                      onChange={(e) => setEditingName(e.target.value)}
                      autoFocus
                      className="flex-1"
                    />
                    <IconButton
                      size="sm"
                      label={loc.common.save}
                      onClick={() => handleUpdateName(bm.id)}
                    >
                      <Check />
                    </IconButton>
                    <IconButton size="sm" label={loc.common.cancel} onClick={() => setEditingId(null)}>
                      <X />
                    </IconButton>
                  </div>
                ) : (
                  <div className="flex min-w-0 flex-col">
                    <span className="truncate text-sm font-semibold text-fg">{bm.name}</span>
                    <span className="font-mono text-xs text-accent-amber">{formatTimeMs(bm.position_ms)}</span>
                  </div>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <Button
                  size="sm"
                  onClick={() => onSetAsLoop(bm.position_ms, null)}
                  title={loc.trackBookmarks.setLoopA}
                >
                  A
                </Button>
                <Button
                  size="sm"
                  onClick={() => onSetAsLoop(null, bm.position_ms)}
                  title={loc.trackBookmarks.setLoopB}
                >
                  B
                </Button>
                {idx < bookmarks.length - 1 && (
                  <IconButton
                    size="sm"
                    label={fmt(loc.trackBookmarks.exportSection, bm.name, bookmarks[idx + 1].name)}
                    onClick={() => {
                      onExportRange(bm.position_ms, bookmarks[idx + 1].position_ms);
                      onClose();
                    }}
                  >
                    <Scissors />
                  </IconButton>
                )}
                {editingId !== bm.id && (
                  <IconButton
                    size="sm"
                    label={loc.trackBookmarks.rename}
                    onClick={() => {
                      setEditingId(bm.id);
                      setEditingName(bm.name);
                    }}
                  >
                    <Edit2 />
                  </IconButton>
                )}
                <IconButton
                  size="sm"
                  label={loc.trackBookmarks.deleteBookmark}
                  onClick={() => void change('delete_track_bookmark', { bookmarkId: bm.id })}
                  className="hover:text-accent-red"
                >
                  <Trash2 />
                </IconButton>
              </div>
            </Card>
          ))}
        </div>
      </ModalBody>

      <ModalFooter className="justify-between">
        <span className="text-xs text-fg-muted">{loc.trackBookmarks.quickAddTip}</span>
        <Button onClick={onClose}>{loc.common.close}</Button>
      </ModalFooter>
    </ModalShell>
    {/* A sibling of the dialog, so Escape closes only the confirmation. */}
    <ConfirmDialog
      open={confirmingDeleteAll}
      onClose={() => setConfirmingDeleteAll(false)}
      onConfirm={handleDeleteAll}
      icon={<Trash2 size={20} />}
      title={loc.trackBookmarks.deleteAll}
      message={fmt(loc.trackBookmarks.deleteAllConfirm, String(bookmarks.length))}
      confirmLabel={loc.trackBookmarks.deleteAllConfirmYes}
      cancelLabel={loc.common.cancel}
    />
    </>
  );
};
