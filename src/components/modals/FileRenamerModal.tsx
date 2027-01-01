import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { FileEdit, CheckCircle2, AlertTriangle, ArrowRight, RefreshCw } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { RenamePreviewItem, TrackRecord } from '../../types/library';
import { basenameOf } from '../../utils/exportPaths';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import { Button, Callout, Chip, ConfirmDialog, IconButton, ModalBody, ModalFooter, ModalHeader, ModalShell, Spinner } from '../ui';

/** The new names, and what they were worked out from. */
interface RenamePreview {
  pattern: string;
  tracks: Pick<TrackRecord, 'id'>[];
  items: RenamePreviewItem[];
}

const NO_ITEMS: RenamePreviewItem[] = [];

interface FileRenamerModalProps {
  tracks: Pick<TrackRecord, 'id'>[];
  onClose: () => void;
  onRenamedSuccess: () => void;
  currentLang: Language;
}

const ROW_GRID = 'grid grid-cols-[minmax(0,1fr)_--spacing(5)_minmax(0,1fr)_--spacing(20)] gap-2 px-3.5 py-2 text-xs sm:gap-3';

/** One file of the preview: its name now, the new one, and what will happen. */
function PreviewRow({ item, loc }: { item: RenamePreviewItem; loc: Translations }) {
  const moves = item.old_path !== item.new_path;
  return (
    <div className={cn(ROW_GRID, 'items-center border-b border-white/5', item.will_overwrite && 'bg-accent-red/8')}>
      <span className="truncate font-mono text-fg-muted" title={item.old_path}>
        {basenameOf(item.old_path)}
      </span>
      <ArrowRight size={13} className="text-fg-muted" />
      {item.is_valid ? (
        <>
          <span
            className={cn('truncate font-mono', moves ? 'font-semibold text-accent-cyan' : 'font-normal text-fg-muted')}
            title={item.new_path}
          >
            {basenameOf(item.new_path)}
          </span>
          {item.will_overwrite ? (
            <span className="text-xxs font-semibold text-accent-red">{loc.fileRenamer.statusOverwrite}</span>
          ) : moves ? (
            <span className="text-xxs font-semibold text-accent-green">{loc.fileRenamer.statusRename}</span>
          ) : (
            <span className="text-xxs text-fg-muted">{loc.fileRenamer.statusUnchanged}</span>
          )}
        </>
      ) : (
        <span className="col-span-2 text-accent-red">{fmt(loc.fileRenamer.renameError, item.error ?? '')}</span>
      )}
    </div>
  );
}

export function FileRenamerModal({ tracks, onClose, onRenamedSuccess, currentLang }: FileRenamerModalProps) {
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
  const isPreviewCurrent = preview?.pattern === pattern && preview.tracks === tracks;
  const previewSeqRef = useRef(0);

  const updatePreview = useCallback(async (currentPattern: string) => {
    const seq = ++previewSeqRef.current;
    if (!currentPattern.trim() || tracks.length === 0) {
      setPreview(null);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const items = await invoke<RenamePreviewItem[]>('preview_rename_tracks', {
        pattern: currentPattern,
        trackIds: tracks.map((t) => t.id),
      });
      if (previewSeqRef.current !== seq) return;
      setPreview({ pattern: currentPattern, tracks, items });
    } catch (err: unknown) {
      if (previewSeqRef.current !== seq) return;
      console.error('Rename preview failed:', errorMessage(err));
      setPreview(null);
      setError(errorMessage(err));
    } finally {
      if (previewSeqRef.current === seq) setIsLoading(false);
    }
  }, [tracks]);

  useEffect(() => {
    const timer = setTimeout(() => void updatePreview(pattern), 250);
    return () => clearTimeout(timer);
  }, [pattern, updatePreview]);

  const renames = previews
    .filter((item) => item.is_valid && item.old_path !== item.new_path)
    .map((item): [number, string] => [item.track_id, item.new_path]);

  const executeRename = async (allowOverwrite: boolean) => {
    setIsExecuting(true);
    setError(null);
    setResult(null);
    try {
      const renamed = await invoke<number>('execute_rename_tracks', { items: renames, allowOverwrite });
      setResult({ renamed, sent: renames.length });
      // Also when the dialog was closed meanwhile: the library still holds the old paths.
      if (renamed > 0) onRenamedSuccess();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setIsExecuting(false);
    }
  };

  const handleRename = () => {
    if (renames.length === 0) setError(loc.fileRenamer.noFilesToRename);
    else if (previews.some((item) => item.will_overwrite)) setConfirmOverwriteOpen(true);
    else void executeRename(false);
  };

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
            {fmt(loc.fileRenamer.previewCount, previews.length)}
          </span>

          <div className="overflow-hidden rounded-xl border border-line bg-black/30">
            <div
              className={cn(ROW_GRID, 'border-b border-line bg-white/5 font-bold text-fg-muted')}
            >
              <span>{loc.fileRenamer.currentName}</span>
              <span></span>
              <span>{loc.fileRenamer.proposedName}</span>
              <span>{loc.fileRenamer.statusHeader}</span>
            </div>

            <div className="max-h-70 overflow-y-auto">
              {previews.map((item) => (
                <PreviewRow key={item.track_id} item={item} loc={loc} />
              ))}
            </div>
          </div>
        </div>
      </ModalBody>

      <ModalFooter className="justify-between">
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        <Button variant="primary" onClick={handleRename} disabled={isExecuting || !isPreviewCurrent || previews.length === 0}>
          <CheckCircle2 />
          {isExecuting
            ? loc.fileRenamer.renamingProgress
            : fmt(loc.fileRenamer.renameBtn, renames.length)}
        </Button>
      </ModalFooter>
    </ModalShell>

    <ConfirmDialog
      open={confirmOverwriteOpen}
      onClose={() => setConfirmOverwriteOpen(false)}
      onConfirm={() => {
        setConfirmOverwriteOpen(false);
        void executeRename(true);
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
