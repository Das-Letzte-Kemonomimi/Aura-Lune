import { memo, useCallback, useEffect, useId, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { Copy, FolderOpen, Play, RefreshCw, AlertTriangle, CheckCircle2 } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import { useProgressiveCount } from '../../hooks/useProgressiveCount';
import { useStableCallback } from '../../hooks/useStableCallback';
import { useTimedMessage } from '../../hooks/useTimedMessage';
import type { DuplicateGroup, DuplicateTrack } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { formatBytes } from '../../utils/fileSizeFormat';
import { formatTime } from '../../utils/timeFormat';
import { Badge, Button, Callout, Card, ConfirmButton, EmptyState, IconButton, LoadingBlock, ModalBody, ModalHeader, ModalShell } from '../ui';

interface DuplicateFinderModalProps {
  onClose: () => void;
  onPlayTrack: (path: string) => void;
  onLibraryChanged: () => void;
  currentLang: Language;
}

interface DuplicateGroupCardProps {
  group: DuplicateGroup;
  loc: Translations;
  onPlay: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onRemove: (track: DuplicateTrack) => Promise<void>;
}

/** The groups without a file. One that has a single file left holds no duplicate any more. */
const withoutTrack = (groups: DuplicateGroup[], trackId: number) =>
  groups
    .map((group) => ({ ...group, tracks: group.tracks.filter((track) => track.id !== trackId) }))
    .filter((group) => group.tracks.length > 1);

/** One song with all its files. */
const DuplicateGroupCard = memo(function DuplicateGroupCard({ group, loc, onPlay, onOpenFolder, onRemove }: DuplicateGroupCardProps) {
  return (
    <Card padding="sm" className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="min-w-0 text-md font-bold wrap-break-word text-fg">{group.key}</h3>
        <span className="shrink-0 text-xs text-fg-muted tabular-nums">
          {group.tracks.length} {loc.duplicateFinder.copies}
        </span>
      </div>

      {/* File rows in the group */}
      <div className="flex flex-col gap-1.5">
        {group.tracks.map((track) => {
          const isLossless = ['flac', 'wav', 'alac', 'aiff'].includes(track.format.toLowerCase());
          return (
            <div
              key={track.id}
              className="flex items-center justify-between gap-3 rounded-lg bg-black/25 px-3 py-2"
            >
              <div className="flex min-w-30 items-center gap-2">
                <Badge tone={isLossless ? 'cyan' : 'neutral'}>{track.format.toUpperCase()}</Badge>
                <span className="font-mono text-xs text-fg-muted">
                  {track.bit_depth ? `${track.bit_depth}-bit ` : ''}
                  {Math.round(track.sample_rate / 1000)}kHz
                </span>
              </div>

              <div className="flex flex-1 flex-col overflow-hidden">
                <span
                  className="truncate text-xs text-fg-secondary"
                  title={track.path}
                >
                  {track.path}
                </span>
                <span className="text-xs text-fg-muted tabular-nums">
                  {loc.duplicateFinder.size} {formatBytes(track.file_size)} · {loc.duplicateFinder.duration} {formatTime(track.duration_ms)} · {loc.duplicateFinder.plays} {track.play_count || 0}
                </span>
              </div>

              {/* File actions */}
              <div className="flex items-center gap-1">
                <IconButton
                  size="sm"
                  label={loc.duplicateFinder.playFile}
                  onClick={() => onPlay(track.path)}
                  variant="secondary"
                >
                  <Play />
                </IconButton>
                <IconButton
                  size="sm"
                  variant="secondary"
                  label={loc.duplicateFinder.showInFolder}
                  onClick={() => onOpenFolder(track.path)}
                >
                  <FolderOpen />
                </IconButton>
                <ConfirmButton
                  variant="secondary"
                  size="sm"
                  title={loc.duplicateFinder.removeFromDb}
                  question={loc.duplicateFinder.confirmRemoveDb}
                  confirmLabel={loc.duplicateFinder.removeEntry}
                  cancelLabel={loc.common.cancel}
                  onConfirm={() => onRemove(track)}
                >
                  {loc.duplicateFinder.removeEntry}
                </ConfirmButton>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
});

export function DuplicateFinderModal({
  onClose,
  onPlayTrack,
  onLibraryChanged,
  currentLang,
}: DuplicateFinderModalProps) {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  /** Null until the first scan is done. */
  const [groups, setGroups] = useState<DuplicateGroup[] | null>(null);
  const [searchCount, setSearchCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, showSuccessMsg] = useTimedMessage();

  const loadDuplicates = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await invoke<DuplicateGroup[]>('find_duplicate_tracks');
      setSearchCount((count) => count + 1);
      setGroups(res);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDuplicates();
  }, [loadDuplicates]);

  const handleRemove = useStableCallback(async ({ id: trackId, title }: DuplicateTrack) => {
    setError(null);
    try {
      await invoke('delete_track_record', { trackId });
      // Only this file leaves the list: another scan would take the whole list away for a while.
      setGroups((prev) => prev && withoutTrack(prev, trackId));
      showSuccessMsg(fmt(loc.duplicateFinder.removeSuccess, title), 3000);
      onLibraryChanged();
    } catch (err: unknown) {
      setError(fmt(loc.duplicateFinder.removeError, errorMessage(err)));
    }
  });

  const onPlay = useStableCallback(onPlayTrack);
  const handleOpenFolder = useStableCallback(async (path: string) => {
    try {
      await invoke('open_containing_folder', { filePath: path });
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  });
  // A big library can hold thousands of groups; mounting them in steps keeps the dialog responsive.
  const shownGroups = useProgressiveCount(groups?.length ?? 0, String(searchCount));

  return (
    <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.duplicateFinder.title}
        subtitle={loc.duplicateFinder.subtitle}
        icon={<Copy size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button size="sm" onClick={() => void loadDuplicates()} busy={isLoading} title={loc.duplicateFinder.refreshSearch}>
            <RefreshCw />
            {loc.duplicateFinder.refresh}
          </Button>
        }
      />

      <ModalBody>
        {error && (
          <Callout tone="danger" icon={<AlertTriangle />}>
            {error}
          </Callout>
        )}
        {successMsg && (
          <Callout tone="green" role="status" icon={<CheckCircle2 />}>
            {successMsg}
          </Callout>
        )}

        {isLoading && !groups && <LoadingBlock label={loc.duplicateFinder.scanning} />}

        {groups?.length === 0 && (
          <EmptyState
            icon={<CheckCircle2 />}
            title={loc.duplicateFinder.noDuplicates}
            description={loc.duplicateFinder.noDuplicatesDesc}
          />
        )}

        {groups && groups.length > 0 && (
          <>
            <p className="text-ui text-fg-secondary tabular-nums">
              {fmt(
                loc.duplicateFinder.detectedGroups,
                groups.length,
                groups.reduce((total, group) => total + group.tracks.length, 0),
              )}
            </p>

            {groups.slice(0, shownGroups).map((group) => (
              <DuplicateGroupCard
                key={group.key}
                group={group}
                loc={loc}
                onPlay={onPlay}
                onOpenFolder={handleOpenFolder}
                onRemove={handleRemove}
              />
            ))}
          </>
        )}
      </ModalBody>
    </ModalShell>
  );
}
