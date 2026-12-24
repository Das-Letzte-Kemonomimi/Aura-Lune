import { memo, useCallback, useEffect, useId, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { Copy, FolderOpen, Play, RefreshCw, AlertTriangle, CheckCircle2 } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import { useProgressiveCount } from '../../hooks/useProgressiveCount';
import { useStableCallback } from '../../hooks/useStableCallback';
import { useTimedMessage } from '../../hooks/useTimedMessage';
import type { TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import { formatBytes } from '../../utils/fileSizeFormat';
import { formatTime } from '../../utils/timeFormat';
import { cn } from '../../utils/cn';
import { Badge, Button, Callout, ConfirmDialog, IconButton, ModalBody, ModalFooter, ModalHeader, ModalShell } from '../ui';

type DuplicateTrack = Pick<
  TrackRecord,
  'id' | 'path' | 'title' | 'format' | 'sample_rate' | 'bit_depth' | 'file_size' | 'duration_ms' | 'play_count'
>;

export interface DuplicateGroupDto {
  key: string;
  count: number;
  tracks: DuplicateTrack[];
}

interface DuplicateFinderModalProps {
  onClose: () => void;
  onPlayTrack: (path: string) => void;
  onLibraryChanged?: () => void;
  currentLang?: Language;
}

interface DuplicateGroupCardProps {
  group: DuplicateGroupDto;
  loc: Translations;
  onPlay: (path: string) => void;
  onOpenFolder: (path: string) => void;
  onRemove: (track: DuplicateTrack) => void;
}

/** One song with all its files. */
const DuplicateGroupCard = memo(function DuplicateGroupCard({ group, loc, onPlay, onOpenFolder, onRemove }: DuplicateGroupCardProps) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl bg-white/5 p-3.5">
      <div className="flex items-center justify-between">
        <span className="text-md font-bold text-fg">
          🎵 {group.key}
        </span>
        <Badge size="md">
          {group.count} {loc.duplicateFinder.copies}
        </Badge>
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
                <span className="text-xs text-fg-muted">
                  {loc.duplicateFinder.size} {formatBytes(track.file_size)} • {loc.duplicateFinder.duration} {formatTime(track.duration_ms)} • {loc.duplicateFinder.plays} {track.play_count || 0}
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
                <Button
                  size="sm"
                  onClick={() => onRemove(track)}
                  title={loc.duplicateFinder.removeFromDb}
                >
                  {loc.duplicateFinder.removeEntry}
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
});

export function DuplicateFinderModal({
  onClose,
  onPlayTrack,
  onLibraryChanged,
  currentLang = 'pl',
}: DuplicateFinderModalProps) {
  const loc = getTranslations(currentLang);
  const titleId = useId();
  const [groups, setGroups] = useState<DuplicateGroupDto[]>([]);
  const [searchCount, setSearchCount] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, showSuccessMsg] = useTimedMessage();
  const [pendingDeleteTrack, setPendingDeleteTrack] = useState<DuplicateTrack | null>(null);

  const loadDuplicates = useCallback(async () => {
    try {
      setIsLoading(true);
      setError(null);
      const res = await invoke<DuplicateGroupDto[]>('find_duplicate_tracks');
      setSearchCount((count) => count + 1);
      setGroups(res);
    } catch (err: unknown) {
      console.error('Duplicate search failed:', errorMessage(err));
      setError(errorMessage(err));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDuplicates();
  }, [loadDuplicates]);

  const handleConfirmRemoveFromDb = async () => {
    if (!pendingDeleteTrack) return;
    const { id: trackId, title } = pendingDeleteTrack;
    setPendingDeleteTrack(null);

    try {
      await invoke('delete_track_record', { trackId, deleteFile: false });
      showSuccessMsg(fmt(loc.duplicateFinder.removeSuccess, title), 3000);
      await loadDuplicates();
      onLibraryChanged?.();
    } catch (err: unknown) {
      setError(fmt(loc.duplicateFinder.removeError, errorMessage(err)));
    }
  };

  const onPlay = useStableCallback(onPlayTrack);
  const handleOpenFolder = useStableCallback(async (path: string) => {
    try {
      await invoke('open_containing_folder', { filePath: path });
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  });
  // A big library can hold thousands of groups; mounting them in steps keeps the dialog responsive.
  const shownGroups = useProgressiveCount(groups.length, String(searchCount));

  return (
    <>
      <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.duplicateFinder.title}
        subtitle={loc.duplicateFinder.subtitle}
        icon={<Copy size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
        actions={
          <Button size="sm" onClick={loadDuplicates} disabled={isLoading} title={loc.duplicateFinder.refreshSearch}>
            <RefreshCw className={cn(isLoading && 'motion-safe:animate-spin')} />
            {loc.duplicateFinder.refresh}
          </Button>
        }
      />

      <ModalBody className="flex flex-col gap-4">
        {error && (
          <Callout tone="danger" icon={<AlertTriangle size={16} />} className="text-accent-red">
            {error}
          </Callout>
        )}
        {successMsg && (
          <Callout tone="green" icon={<CheckCircle2 size={16} />} className="text-accent-green">
            {successMsg}
          </Callout>
        )}

        {isLoading && (
          <div className="p-10 text-center text-fg-muted">
            {loc.duplicateFinder.scanning}
          </div>
        )}

        {!isLoading && groups.length === 0 && (
          <div
            className="flex flex-col items-center gap-2.5 rounded-xl bg-white/2 px-5 py-10 text-center text-fg-muted"
          >
            <div className="flex size-12 items-center justify-center rounded-xl bg-accent-green/15 text-accent-green">
              <CheckCircle2 size={24} />
            </div>
            <span className="text-md font-semibold text-fg">
              {loc.duplicateFinder.noDuplicates}
            </span>
            <span className="max-w-100 text-ui">
              {loc.duplicateFinder.noDuplicatesDesc}
            </span>
          </div>
        )}

        {!isLoading && groups.length > 0 && (
          <div className="flex flex-col gap-3.5">
            <div className="text-ui text-fg-secondary">
              {fmt(loc.duplicateFinder.detectedGroups, String(groups.length), String(groups.reduce((acc, g) => acc + g.tracks.length, 0)))}
            </div>

            {groups.slice(0, shownGroups).map((group) => (
              <DuplicateGroupCard
                key={group.key}
                group={group}
                loc={loc}
                onPlay={onPlay}
                onOpenFolder={handleOpenFolder}
                onRemove={setPendingDeleteTrack}
              />
            ))}
          </div>
        )}
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose}>{loc.common.close}</Button>
      </ModalFooter>
    </ModalShell>

    <ConfirmDialog
      open={pendingDeleteTrack !== null}
      onClose={() => setPendingDeleteTrack(null)}
      onConfirm={handleConfirmRemoveFromDb}
      title={loc.duplicateFinder.removeFromDb}
      message={loc.duplicateFinder.confirmRemoveDb}
      confirmLabel={loc.common.remove}
      cancelLabel={loc.common.cancel}
      icon={<AlertTriangle size={18} />}
      layer="toolDialog"
    />
  </>
  );
}
