import React, { useEffect, useId, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { Translations } from '../../../i18n';
import type { YtDlpEnqueueRequest, YtDlpProbeResultDto } from '../../../types/downloads';
import { fmt } from '../../../utils/fmt';
import { formatDuration } from '../../../utils/timeFormat';
import {
  AlertCircle,
  Clipboard,
  Download,
  FolderOpen,
  ListMusic,
  Search,
  SlidersHorizontal,
  Sparkles,
} from '../../../components/ui/icons';
import {
  Badge,
  Button,
  Callout,
  Card,
  Checkbox,
  Chip,
  FieldLabel,
  OptionCard,
  Select,
  Spinner,
  TextField,
  ToggleCard,
} from '../../../components/ui';
import {
  BITRATES,
  defaultBitrateFor,
  downloadFormats,
  folderLayouts,
  formatQualityNote,
} from '../downloadFormatModel';

export interface NewDownloadFormProps {
  loc: Translations;
  defaultDir: string;
  onChangeDefaultDir: (dir: string) => void;
  defaultFormat: string;
  onChangeDefaultFormat: (fmt: string) => void;
  defaultBitrate: string;
  onChangeDefaultBitrate: (br: string) => void;
  defaultFolderStructure: string;
  onChangeDefaultFolderStructure: (layout: string) => void;
  autoQueue: boolean;
  onChangeAutoQueue: (v: boolean) => void;
  autoPlayFirst: boolean;
  onChangeAutoPlayFirst: (v: boolean) => void;
  probeResult: YtDlpProbeResultDto | null;
  isProbing: boolean;
  probeError: string | null;
  isEnqueuing: boolean;
  enqueueError: string | null;
  onProbe: (url: string) => Promise<YtDlpProbeResultDto | null>;
  onClearProbe: () => void;
  onEnqueue: (req: YtDlpEnqueueRequest) => Promise<unknown>;
  onPickFolder: () => Promise<string | null>;
  ytdlpMissing: boolean;
}

const TRACK_LIMITS = [
  [0, 'limitUnlimited'],
  [5, 'limit5'],
  [10, 'limit10'],
  [25, 'limit25'],
  [50, 'limit50'],
  [100, 'limit100'],
] as const satisfies readonly (readonly [number, keyof Translations['urlImport']])[];

export const NewDownloadForm: React.FC<NewDownloadFormProps> = ({
  loc,
  defaultDir,
  onChangeDefaultDir,
  defaultFormat,
  onChangeDefaultFormat,
  defaultBitrate,
  onChangeDefaultBitrate,
  defaultFolderStructure,
  onChangeDefaultFolderStructure,
  autoQueue,
  onChangeAutoQueue,
  autoPlayFirst,
  onChangeAutoPlayFirst,
  probeResult,
  isProbing,
  probeError,
  isEnqueuing,
  enqueueError,
  onProbe,
  onClearProbe,
  onEnqueue,
  onPickFolder,
  ytdlpMissing,
}) => {
  const id = useId();
  const [url, setUrl] = useState('');
  const [playlistToggle, setPlaylistToggle] = useState(false);
  const [probedPlaylist, setProbedPlaylist] = useState(false);
  const [maxItems, setMaxItems] = useState(0);
  const [selectedIndices, setSelectedIndices] = useState<Set<number>>(new Set());
  const [localError, setLocalError] = useState<string | null>(null);

  // A check counts only for the link it was made for, and so do the choices made in its preview.
  const probe = probeResult?.url === url.trim() ? probeResult : null;
  const downloadPlaylist = probe ? probedPlaylist : playlistToggle;
  const setDownloadPlaylist = probe ? setProbedPlaylist : setPlaylistToggle;

  useEffect(() => {
    if (!probe) return;
    setProbedPlaylist(probe.is_playlist);
    setSelectedIndices(new Set(probe.entries.map((entry) => entry.index)));
  }, [probe]);

  const changeUrl = (next: string) => {
    setUrl(next);
    setLocalError(null);
    if (next.trim() !== url.trim()) onClearProbe();
  };

  const formats = downloadFormats(loc);

  const bitrates = BITRATES[defaultFormat] ?? [];
  const qualityNote = formatQualityNote(loc, defaultFormat);

  const handleFormatChange = (newFmt: string) => {
    onChangeDefaultFormat(newFmt);
    onChangeDefaultBitrate(defaultBitrateFor(newFmt));
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text && (text.startsWith('http://') || text.startsWith('https://'))) {
        changeUrl(text.trim());
      }
    } catch {
      // Ignore clipboard access errors
    }
  };

  const handleInspect = async () => {
    const clean = url.trim();
    if (!clean.startsWith('https://') && !clean.startsWith('http://')) {
      setLocalError(loc.urlImport.errorInvalidUrl);
      return;
    }
    setLocalError(null);
    await onProbe(clean);
  };

  const toggleIndex = (idx: number) => {
    setSelectedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const clean = url.trim();
    if (!clean.startsWith('https://') && !clean.startsWith('http://')) {
      setLocalError(loc.urlImport.errorInvalidUrl);
      return;
    }
    if (probe?.is_playlist && downloadPlaylist && selectedIndices.size === 0) {
      setLocalError(loc.downloads.selectAtLeastOne);
      return;
    }
    setLocalError(null);

    const chosenIndices =
      probe?.is_playlist &&
      downloadPlaylist &&
      selectedIndices.size < probe.entries.length
        ? [...selectedIndices].sort((a, b) => a - b)
        : null;

    const job = await onEnqueue({
      url: clean,
      title: probe?.title ?? null,
      target_dir: defaultDir.trim() || null,
      format: defaultFormat,
      bitrate: defaultBitrate,
      download_playlist: downloadPlaylist,
      max_items: maxItems > 0 ? maxItems : null,
      selected_indices: chosenIndices,
      folder_structure: defaultFolderStructure,
    });
    if (job) {
      setUrl('');
      onClearProbe();
    }
  };

  const displayError = localError || probeError || enqueueError;
  const busy = isEnqueuing || isProbing;

  return (
    <Card variant="panel" padding="md">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Source URL + Inspect */}
        <div>
          <FieldLabel htmlFor={`${id}-url`}>{loc.urlImport.urlLabel}</FieldLabel>
          <div className="flex flex-wrap gap-2">
            <TextField
              id={`${id}-url`}
              value={url}
              onChange={(e) => changeUrl(e.target.value)}
              placeholder={loc.urlImport.urlPlaceholder}
              disabled={isEnqueuing}
              aria-describedby={`${id}-url-hint`}
              className="min-w-60 flex-1"
            />
            <Button onClick={handlePaste} disabled={isEnqueuing} title={loc.urlImport.pasteTooltip}>
              <Clipboard />
              {loc.urlImport.paste}
            </Button>
            <Button
              variant="secondary"
              onClick={handleInspect}
              disabled={busy || ytdlpMissing || !url.trim()}
            >
              {isProbing ? <Spinner size="sm" /> : <Search />}
              {isProbing ? loc.downloads.probing : loc.downloads.previewBtn}
            </Button>
          </div>
          <span id={`${id}-url-hint`} className="mt-1 block text-xs text-fg-secondary">
            {loc.urlImport.urlHint}
          </span>
        </div>

        {/* Probe preview */}
        {probe && (
          <Card variant="inset" padding="sm" className="flex flex-col gap-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-fg">{probe.title}</div>
                <div className="text-xs text-fg-muted">
                  {probe.is_playlist
                    ? fmt(loc.downloads.playlistEntriesSummary, String(selectedIndices.size), String(probe.entries.length))
                    : probe.uploader ?? loc.downloads.singleTrackDetected}
                </div>
              </div>
              {probe.is_playlist && probe.entries.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    onClick={() => setSelectedIndices(new Set(probe.entries.map((entry) => entry.index)))}
                  >
                    {loc.downloads.selectAll}
                  </Button>
                  <Button size="sm" onClick={() => setSelectedIndices(new Set())}>
                    {loc.downloads.deselectAll}
                  </Button>
                </div>
              )}
            </div>

            {probe.is_playlist && probe.entries.length > 0 && (
              <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                {probe.entries.map((entry) => (
                  <Checkbox
                    key={entry.index}
                    checked={selectedIndices.has(entry.index)}
                    onChange={() => toggleIndex(entry.index)}
                    label={
                      <span className="flex items-center gap-2 text-xs">
                        <span className="w-6 shrink-0 font-mono text-fg-muted">{entry.index}.</span>
                        <span className="min-w-0 flex-1 truncate text-fg">{entry.title}</span>
                        {entry.duration_sec !== null && (
                          <span className="shrink-0 font-mono text-fg-muted">
                            {formatDuration(entry.duration_sec * 1000)}
                          </span>
                        )}
                      </span>
                    }
                  />
                ))}
              </div>
            )}
          </Card>
        )}

        {/* Codec selector */}
        <div role="group" aria-labelledby={`${id}-format`}>
          <span id={`${id}-format`} className="label-caps mb-1.5 block">
            {loc.urlImport.targetFormat}
          </span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {formats.map((f) => (
              <OptionCard
                key={f.id}
                pressed={defaultFormat === f.id}
                onClick={() => handleFormatChange(f.id)}
                disabled={isEnqueuing}
                className="items-center gap-0.5 px-1.5 py-2 text-center"
              >
                <span className="text-sm font-semibold">{f.name}</span>
                <span className="text-xxs text-fg-secondary">{f.desc}</span>
              </OptionCard>
            ))}
          </div>
        </div>

        {bitrates.length > 0 && (
          <Card variant="inset" padding="none" className="p-3" role="group" aria-labelledby={`${id}-quality`}>
            <div className="mb-2 flex items-center gap-2">
              <SlidersHorizontal size={15} />
              <span id={`${id}-quality`} className="text-ui font-medium text-fg">
                {loc.urlImport.encodingQuality}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {bitrates.map((b) => (
                <Chip
                  key={b.id}
                  pressed={defaultBitrate === b.id}
                  onClick={() => onChangeDefaultBitrate(b.id)}
                  disabled={isEnqueuing}
                >
                  <span className="font-semibold">{b.label}</span>
                  <span className="text-xxs opacity-60">• {b.desc}</span>
                </Chip>
              ))}
            </div>
          </Card>
        )}

        {/* What the chosen format does to the sound */}
        {qualityNote ? (
          <Callout tone="amber" icon={<AlertCircle size={16} />} className="py-2.5">
            {qualityNote}
          </Callout>
        ) : (
          <Callout tone="cyan" icon={<Sparkles size={16} />} className="py-2.5">
            {loc.urlImport.originalNotice}
          </Callout>
        )}

        {/* Playlist options */}
        <ToggleCard
          icon={<ListMusic size={18} />}
          title={loc.urlImport.downloadPlaylistLabel}
          description={loc.urlImport.downloadPlaylistDesc}
          badges={downloadPlaylist && <Badge tone="purple">{loc.urlImport.batchMode}</Badge>}
          checked={downloadPlaylist}
          onChange={setDownloadPlaylist}
          disabled={isEnqueuing}
        >
          {downloadPlaylist && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <FieldLabel htmlFor={`${id}-limit`}>{loc.urlImport.trackLimit}</FieldLabel>
                <Select
                  id={`${id}-limit`}
                  size="sm"
                  value={maxItems}
                  options={TRACK_LIMITS.map(([value, key]) => ({ value, label: loc.urlImport[key] }))}
                  onChange={setMaxItems}
                  disabled={isEnqueuing}
                />
              </div>
              <div>
                <FieldLabel htmlFor={`${id}-folders`}>{loc.urlImport.folderHierarchy}</FieldLabel>
                <Select
                  id={`${id}-folders`}
                  size="sm"
                  value={defaultFolderStructure}
                  options={folderLayouts(loc)}
                  onChange={onChangeDefaultFolderStructure}
                  disabled={isEnqueuing}
                />
              </div>
            </div>
          )}
        </ToggleCard>

        {/* Destination folder + Post-download toggles */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div>
            <FieldLabel htmlFor={`${id}-dir`}>{loc.urlImport.destFolder}</FieldLabel>
            <div className="flex items-center gap-2">
              <TextField
                id={`${id}-dir`}
                mono
                value={defaultDir}
                onChange={(e) => onChangeDefaultDir(e.target.value)}
                disabled={isEnqueuing}
                className="flex-1"
              />
              <Button onClick={onPickFolder} disabled={isEnqueuing}>
                <FolderOpen />
                {loc.urlImport.browse}
              </Button>
            </div>
          </div>

          <Card variant="inset" padding="xs" className="flex flex-col justify-center gap-1">
            <Checkbox
              checked={autoQueue}
              onChange={(e) => onChangeAutoQueue(e.target.checked)}
              label={loc.downloads.autoQueueToggle}
            />
            <Checkbox
              checked={autoPlayFirst}
              onChange={(e) => onChangeAutoPlayFirst(e.target.checked)}
              label={loc.downloads.autoPlayFirstToggle}
            />
          </Card>
        </div>

        {displayError && (
          <Callout tone="danger" icon={<AlertCircle size={18} />} role="alert" className="whitespace-pre-line">
            {displayError}
          </Callout>
        )}

        <div className="flex items-center justify-end gap-2">
          <Button
            type="submit"
            variant="primary"
            disabled={isEnqueuing || ytdlpMissing || !url.trim()}
          >
            {isEnqueuing ? <Spinner size="sm" /> : <Download />}
            {downloadPlaylist ? loc.urlImport.btnDownloadPlaylist : loc.urlImport.btnDownloadTrack}
          </Button>
        </div>
      </form>
    </Card>
  );
};
