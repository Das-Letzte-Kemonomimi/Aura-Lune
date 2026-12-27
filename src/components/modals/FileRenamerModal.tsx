import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { FileEdit, CheckCircle2, AlertTriangle, ArrowRight, RefreshCw } from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { basenameOf } from '../../utils/exportPaths';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import { Button, Callout, Chip, ConfirmDialog, IconButton, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../ui';

export interface RenamePreviewItemDto {
  track_id: number;
  old_path: string;
  new_path: string;
  will_overwrite: boolean;
  is_valid: boolean;
  error: string | null;
}

export interface TrackMinimalDto {
  id: number;
  title: string;
  artist: string;
  path: string;
}

/** The new names, and what they were worked out from. */
interface RenamePreview {
  pattern: string;
  tracks: TrackMinimalDto[];
  items: RenamePreviewItemDto[];
}

const NO_ITEMS: RenamePreviewItemDto[] = [];

interface FileRenamerModalProps {
  tracks: TrackMinimalDto[];
  onClose: () => void;
  onRenamedSuccess?: () => void;
  currentLang?: Language;
}

export function FileRenamerModal({
  tracks,
  onClose,
  onRenamedSuccess,
  currentLang = 'pl',
}: FileRenamerModalProps) {
  const loc = getTranslations(currentLang);
  const presetPatterns = [
    { label: loc.fileRenamer.presetTrackArtistTitle, pattern: '%track% - %artist% - %title%' },
    { label: loc.fileRenamer.presetArtistTitle, pattern: '%artist% - %title%' },
    { label: loc.fileRenamer.presetArtistAlbumTrackTitle, pattern: '%artist% - %album% - %track% - %title%' },
    { label: loc.fileRenamer.presetFolderHierarchy, pattern: '%artist%/%album%/%track% - %title%' },
  ];
  const titleId = useId();
  const [pattern, setPattern] = useState('%track% - %artist% - %title%');
  const [preview, setPreview] = useState<RenamePreview | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ renamed: number; sent: number } | null>(null);
  const [confirmOverwriteOpen, setConfirmOverwriteOpen] = useState(false);
  const previews = preview?.items ?? NO_ITEMS;
  // While the user types, the table still shows the names of the previous pattern.
  const isPreviewCurrent = preview !== null && preview.pattern === pattern && preview.tracks === tracks;
  const previewSeqRef = useRef(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const updatePreview = useCallback(async (currentPattern: string) => {
    const seq = ++previewSeqRef.current;
    if (!currentPattern.trim() || tracks.length === 0) {
      setPreview(null);
      setIsLoading(false);
      return;
    }
    try {
      setIsLoading(true);
      setError(null);
      const trackIds = tracks.map((t) => t.id);
      const res = await invoke<RenamePreviewItemDto[]>('preview_rename_tracks', {
        pattern: currentPattern,
        trackIds,
      });
      if (!isMountedRef.current || previewSeqRef.current !== seq) return;
      setPreview({ pattern: currentPattern, tracks, items: res });
    } catch (err: unknown) {
      if (!isMountedRef.current || previewSeqRef.current !== seq) return;
      console.error('Rename preview failed:', errorMessage(err));
      setPreview(null);
      setError(errorMessage(err));
    } finally {
      if (isMountedRef.current && previewSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, [tracks]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void updatePreview(pattern);
    }, 250);
    return () => clearTimeout(timer);
  }, [pattern, updatePreview]);

  const executeRename = async (validItems: [number, string][], allowOverwrite: boolean) => {
    try {
      setIsExecuting(true);
      setError(null);
      setResult(null);
      const count = await invoke<number>('execute_rename_tracks', {
        items: validItems,
        allowOverwrite,
      });
      if (!isMountedRef.current) return;
      setResult({ renamed: count, sent: validItems.length });
      if (count > 0) onRenamedSuccess?.();
    } catch (err: unknown) {
      if (!isMountedRef.current) return;
      setError(errorMessage(err));
    } finally {
      if (isMountedRef.current) {
        setIsExecuting(false);
      }
    }
  };

  const handleExecuteRename = async () => {
    const validItems: [number, string][] = previews
      .filter((p) => p.is_valid && p.old_path !== p.new_path)
      .map((p) => [p.track_id, p.new_path]);

    if (validItems.length === 0) {
      setError(loc.fileRenamer.noFilesToRename);
      return;
    }

    if (previews.some((p) => p.will_overwrite)) {
      setConfirmOverwriteOpen(true);
      return;
    }

    await executeRename(validItems, false);
  };

  const renamedCount = useMemo(
    () => previews.filter((p) => basenameOf(p.old_path) !== basenameOf(p.new_path)).length,
    [previews],
  );

  return (
    <>
      <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.fileRenamer.title}
        subtitle={loc.fileRenamer.subtitle}
        icon={<FileEdit size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
        {error && (
          <Callout tone="danger" icon={<AlertTriangle size={16} />} className="text-accent-red">
            {error}
          </Callout>
        )}

        {result && result.renamed < result.sent && (
          <Callout tone="amber" role="alert" icon={<AlertTriangle size={18} />} className="text-accent-amber">
            {fmt(loc.fileRenamer.renamePartial, result.renamed, result.sent)}
          </Callout>
        )}

        {result && result.renamed >= result.sent && (
          <Callout tone="green" icon={<CheckCircle2 size={18} />} className="text-accent-green">
            {fmt(loc.fileRenamer.renameSuccess, result.renamed)}
          </Callout>
        )}

        {/* Pattern configuration */}
        <div className="flex flex-col gap-2.5 rounded-xl border border-line bg-white/3 p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-ui font-semibold text-fg">
              {loc.fileRenamer.pattern}
            </span>
            <span className="text-xs text-fg-muted">
              {loc.fileRenamer.availableTags} <code>%artist%</code>, <code>%title%</code>, <code>%album%</code>, <code>%track%</code>, <code>%disc%</code>, <code>%ext%</code>
            </span>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="%track% - %artist% - %title%"
              className="flex-1 rounded-lg border border-line-accent bg-black/40 px-3 py-2 font-mono text-sm text-fg"
            />
            <IconButton
              variant="secondary"
              label={loc.fileRenamer.refreshPreview}
              onClick={() => updatePreview(pattern)}
              className="self-center"
            >
              {isLoading ? <Spinner size="sm" /> : <RefreshCw />}
            </IconButton>
          </div>

          {/* Presets */}
          <div className="mt-0.5 flex flex-wrap gap-1.5">
            <span className="self-center text-xs text-fg-muted">
              {loc.fileRenamer.presets}
            </span>
            {presetPatterns.map((p, idx) => (
              <Chip key={idx} pressed={pattern === p.pattern} onClick={() => setPattern(p.pattern)}>
                {p.label}
              </Chip>
            ))}
          </div>
        </div>

        {/* Change preview table */}
        <div className="flex flex-col gap-2">
          <span className="text-ui font-semibold text-fg-secondary">
            {fmt(loc.fileRenamer.previewCount, String(previews.length))}
          </span>

          <div className="overflow-hidden rounded-xl border border-line bg-black/30">
            <div
              className="grid grid-cols-[minmax(0,1fr)_--spacing(5)_minmax(0,1fr)_--spacing(20)] gap-2 border-b border-line bg-white/5 px-3.5 py-2 text-xs font-bold text-fg-muted sm:gap-3"
            >
              <span>{loc.fileRenamer.currentName}</span>
              <span></span>
              <span>{loc.fileRenamer.proposedName}</span>
              <span>{loc.fileRenamer.statusHeader}</span>
            </div>

            <div className="max-h-70 overflow-y-auto">
              {previews.map((item) => {
                const oldName = basenameOf(item.old_path);
                const newName = basenameOf(item.new_path);
                const isUnchanged = oldName === newName;

                return (
                  <div
                    key={item.track_id}
                    className={cn(
                      'grid grid-cols-[minmax(0,1fr)_--spacing(5)_minmax(0,1fr)_--spacing(20)] items-center gap-2 border-b border-white/5 px-3.5 py-2 text-xs sm:gap-3',
                      item.will_overwrite ? 'bg-accent-red/8' : 'bg-transparent',
                    )}
                  >
                    <span
                      className="truncate font-mono text-fg-muted"
                      title={item.old_path}
                    >
                      {oldName}
                    </span>
                    <ArrowRight size={13} className="text-fg-muted" />
                    <span
                      className={cn(
                        'truncate font-mono',
                        isUnchanged ? 'text-fg-muted' : 'text-accent-cyan',
                        isUnchanged ? 'font-normal' : 'font-semibold',
                      )}
                      title={item.new_path}
                    >
                      {newName}
                    </span>
                    <div>
                      {item.will_overwrite ? (
                        <span className="text-xxs font-semibold text-accent-red">
                          {loc.fileRenamer.statusOverwrite}
                        </span>
                      ) : isUnchanged ? (
                        <span className="text-xxs text-fg-muted">
                          {loc.fileRenamer.statusUnchanged}
                        </span>
                      ) : (
                        <span className="text-xxs font-semibold text-accent-green">
                          {loc.fileRenamer.statusRename}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button variant="primary" onClick={handleExecuteRename} disabled={isExecuting || !isPreviewCurrent || previews.length === 0}>
          <CheckCircle2 />
          {isExecuting
            ? loc.fileRenamer.renamingProgress
            : fmt(loc.fileRenamer.renameBtn, renamedCount)}
        </Button>
      </ModalFooter>
    </ModalShell>

    <ConfirmDialog
      open={confirmOverwriteOpen}
      onClose={() => setConfirmOverwriteOpen(false)}
      onConfirm={async () => {
        setConfirmOverwriteOpen(false);
        const validItems: [number, string][] = previews
          .filter((p) => p.is_valid && p.old_path !== p.new_path)
          .map((p) => [p.track_id, p.new_path]);
        if (validItems.length > 0) {
          await executeRename(validItems, true);
        }
      }}
      title={loc.fileRenamer.title}
      message={loc.fileRenamer.confirmOverwrite}
      confirmLabel={loc.common.confirm}
      cancelLabel={loc.common.cancel}
      icon={<AlertTriangle size={18} />}
      layer="toolDialog"
      busy={isExecuting}
    />
  </>
  );
}
