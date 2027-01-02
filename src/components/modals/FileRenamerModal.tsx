import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { errorMessage, invoke } from '../../api/ipc';
import { FileEdit, CheckCircle2, AlertTriangle, ArrowRight, RefreshCw } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { RenamePreviewItem, TrackRecord } from '../../types/library';
import { basenameOf } from '../../utils/exportPaths';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import {
  Button,
  Callout,
  Card,
  Chip,
  ConfirmButton,
  EmptyState,
  FieldLabel,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SectionHeader,
  TextField,
} from '../ui';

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
      <ArrowRight size={16} className="text-fg-muted" />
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

  const renameLabel = fmt(loc.fileRenamer.renameBtn, renames.length);
  const canRename = isPreviewCurrent && renames.length > 0;

  return (
    <ModalShell onClose={onClose} layer="studio" size="xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.fileRenamer.title}
        subtitle={loc.fileRenamer.subtitle}
        icon={<FileEdit size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody>
        {error && (
          <Callout tone="danger" icon={<AlertTriangle />}>
            {error}
          </Callout>
        )}

        {result && result.renamed < result.sent && (
          <Callout tone="amber" role="alert" icon={<AlertTriangle />}>
            {fmt(loc.fileRenamer.renamePartial, result.renamed, result.sent)}
          </Callout>
        )}

        {result && result.renamed >= result.sent && (
          <Callout tone="green" role="status" icon={<CheckCircle2 />}>
            {fmt(loc.fileRenamer.renameSuccess, result.renamed)}
          </Callout>
        )}

        {/* Pattern configuration */}
        <Card padding="sm" className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <FieldLabel htmlFor={`${titleId}-pattern`} className="mb-0">
              {loc.fileRenamer.pattern}
            </FieldLabel>
            <span className="text-xs text-fg-muted">
              {loc.fileRenamer.availableTags} <code>%artist%</code>, <code>%title%</code>, <code>%album%</code>, <code>%track%</code>, <code>%disc%</code>, <code>%ext%</code>
            </span>
          </div>

          <div className="flex gap-2">
            <TextField
              id={`${titleId}-pattern`}
              mono
              value={pattern}
              onChange={(e) => setPattern(e.target.value)}
              placeholder="%track% - %artist% - %title%"
            />
            <IconButton
              variant="secondary"
              label={loc.fileRenamer.refreshPreview}
              busy={isLoading}
              onClick={() => void updatePreview(pattern)}
            >
              <RefreshCw />
            </IconButton>
          </div>

          {/* Presets */}
          <div className="mt-0.5 flex flex-wrap gap-1.5">
            <span className="self-center text-xs text-fg-muted">
              {loc.fileRenamer.presets}
            </span>
            {presetPatterns.map((p) => (
              <Chip key={p.pattern} pressed={pattern === p.pattern} onClick={() => setPattern(p.pattern)}>
                {p.label}
              </Chip>
            ))}
          </div>
        </Card>

        <SectionHeader title={loc.fileRenamer.preview} count={previews.length || undefined} />
        {tracks.length === 0 ? (
          <EmptyState icon={<FileEdit />} title={loc.fileRenamer.noFilesToRename} />
        ) : (
          <Card variant="inset" padding="none" className="shrink-0 overflow-hidden">
            <div className={cn(ROW_GRID, 'border-b border-line bg-white/5 font-semibold text-fg-muted')}>
              <span>{loc.fileRenamer.currentName}</span>
              <span />
              <span>{loc.fileRenamer.proposedName}</span>
              <span>{loc.fileRenamer.statusHeader}</span>
            </div>
            <div className="max-h-70 overflow-y-auto">
              {previews.map((item) => (
                <PreviewRow key={item.track_id} item={item} loc={loc} />
              ))}
            </div>
          </Card>
        )}
      </ModalBody>

      <ModalFooter>
        <Button onClick={onClose}>{loc.common.cancel}</Button>
        {previews.some((item) => item.will_overwrite) ? (
          <ConfirmButton
            variant="primary"
            disabled={!canRename}
            question={loc.fileRenamer.confirmOverwrite}
            confirmLabel={loc.fileRenamer.overwriteFiles}
            cancelLabel={loc.common.cancel}
            onConfirm={() => executeRename(true)}
          >
            {renameLabel}
          </ConfirmButton>
        ) : (
          <Button variant="primary" disabled={!canRename} busy={isExecuting} onClick={() => void executeRename(false)}>
            {renameLabel}
          </Button>
        )}
      </ModalFooter>
    </ModalShell>
  );
}
