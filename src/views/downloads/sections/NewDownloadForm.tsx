import React, { useEffect, useId, useState } from 'react';
import type { SubmitEvent } from 'react';
import type { DownloadsManager } from '../../../hooks/useDownloadsManager';
import type { Translations } from '../../../i18n';
import type { YtDlpProbeResultDto } from '../../../types/downloads';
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
  downloads: DownloadsManager;
}

const WEB_LINK = /^https?:\/\//;

const TRACK_LIMITS = [
  [0, 'limitUnlimited'],
  [5, 'limit5'],
  [10, 'limit10'],
  [25, 'limit25'],
  [50, 'limit50'],
  [100, 'limit100'],
] as const satisfies readonly (readonly [number, keyof Translations['urlImport']])[];

const allIndices = (probe: YtDlpProbeResultDto) => new Set(probe.entries.map((entry) => entry.index));

interface ProbePreviewProps {
  loc: Translations;
  probe: YtDlpProbeResultDto;
  selected: ReadonlySet<number>;
  onSelect: (selected: ReadonlySet<number>) => void;
}

/** What a check found behind the link; the songs of a list can be chosen one by one. */
function ProbePreview({ loc, probe, selected, onSelect }: ProbePreviewProps) {
  const hasChoice = probe.is_playlist && probe.entries.length > 0;

  const toggle = (index: number) => {
    const next = new Set(selected);
    if (!next.delete(index)) next.add(index);
    onSelect(next);
  };

  return (
    <Card variant="inset" padding="sm" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-fg">{probe.title}</div>
          <div className="text-xs text-fg-muted">
            {probe.is_playlist
              ? fmt(loc.downloads.playlistEntriesSummary, selected.size, probe.entries.length)
              : (probe.uploader ?? loc.downloads.singleTrackDetected)}
          </div>
        </div>
        {hasChoice && (
          <div className="flex items-center gap-1.5">
            <Button size="sm" onClick={() => onSelect(allIndices(probe))}>
              {loc.downloads.selectAll}
            </Button>
            <Button size="sm" onClick={() => onSelect(new Set())}>
              {loc.downloads.deselectAll}
            </Button>
          </div>
        )}
      </div>

      {hasChoice && (
        <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
          {probe.entries.map((entry) => (
            <Checkbox
              key={entry.index}
              checked={selected.has(entry.index)}
              onChange={() => toggle(entry.index)}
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
  );
}

interface FormatPickerProps extends NewDownloadFormProps {
  id: string;
}

/** The format, its quality where there is a choice, and what the format does to the sound. */
function FormatPicker({ id, loc, downloads }: FormatPickerProps) {
  const { defaultFormat, defaultBitrate, isEnqueuing } = downloads;
  const bitrates = BITRATES[defaultFormat];
  const qualityNote = formatQualityNote(loc, defaultFormat);

  return (
    <>
      <div role="group" aria-labelledby={`${id}-format`}>
        <span id={`${id}-format`} className="label-caps mb-1.5 block">
          {loc.urlImport.targetFormat}
        </span>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {downloadFormats(loc).map((format) => (
            <OptionCard
              key={format.id}
              pressed={defaultFormat === format.id}
              onClick={() => {
                downloads.setDefaultFormat(format.id);
                downloads.setDefaultBitrate(defaultBitrateFor(format.id));
              }}
              disabled={isEnqueuing}
              className="items-center gap-0.5 px-1.5 py-2 text-center"
            >
              <span className="text-sm font-semibold">{format.name}</span>
              <span className="text-xxs text-fg-secondary">{format.desc}</span>
            </OptionCard>
          ))}
        </div>
      </div>

      {bitrates && (
        <Card variant="inset" padding="none" className="p-3" role="group" aria-labelledby={`${id}-quality`}>
          <div className="mb-2 flex items-center gap-2">
            <SlidersHorizontal size={15} />
            <span id={`${id}-quality`} className="text-ui font-medium text-fg">
              {loc.urlImport.encodingQuality}
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {bitrates.map((bitrate) => (
              <Chip
                key={bitrate.id}
                pressed={defaultBitrate === bitrate.id}
                onClick={() => downloads.setDefaultBitrate(bitrate.id)}
                disabled={isEnqueuing}
              >
                <span className="font-semibold">{bitrate.label}</span>
                <span className="text-xxs opacity-60">• {bitrate.desc}</span>
              </Chip>
            ))}
          </div>
        </Card>
      )}

      <Callout
        tone={qualityNote ? 'amber' : 'cyan'}
        icon={qualityNote ? <AlertCircle size={16} /> : <Sparkles size={16} />}
        className="py-2.5"
      >
        {qualityNote ?? loc.urlImport.originalNotice}
      </Callout>
    </>
  );
}

export const NewDownloadForm: React.FC<NewDownloadFormProps> = ({ loc, downloads }) => {
  const { probeResult, isProbing, isEnqueuing, ytdlpMissing } = downloads;
  const id = useId();
  const [url, setUrl] = useState('');
  const [playlistToggle, setPlaylistToggle] = useState(false);
  const [probedPlaylist, setProbedPlaylist] = useState(false);
  const [maxItems, setMaxItems] = useState(0);
  const [selectedIndices, setSelectedIndices] = useState<ReadonlySet<number>>(new Set());
  const [localError, setLocalError] = useState<string | null>(null);

  // A check counts only for the link it was made for, and so do the choices made in its preview.
  const probe = probeResult?.url === url.trim() ? probeResult : null;
  const downloadPlaylist = probe ? probedPlaylist : playlistToggle;
  const setDownloadPlaylist = probe ? setProbedPlaylist : setPlaylistToggle;

  useEffect(() => {
    if (!probe) return;
    setProbedPlaylist(probe.is_playlist);
    setSelectedIndices(allIndices(probe));
  }, [probe]);

  const changeUrl = (next: string) => {
    setUrl(next);
    setLocalError(null);
    if (next.trim() !== url.trim()) downloads.clearProbe();
  };

  /** The link when it can be used; otherwise the form says that it cannot. */
  const checkedUrl = (): string | null => {
    const isValid = WEB_LINK.test(url.trim());
    setLocalError(isValid ? null : loc.urlImport.errorInvalidUrl);
    return isValid ? url.trim() : null;
  };

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (WEB_LINK.test(text)) changeUrl(text.trim());
    } catch {
      // Ignore clipboard access errors
    }
  };

  const handleInspect = async () => {
    const link = checkedUrl();
    if (link) await downloads.probeUrl(link);
  };

  const handleSubmit = async (e: SubmitEvent<HTMLFormElement>) => {
    e.preventDefault();
    const link = checkedUrl();
    if (!link) return;
    const list = probe?.is_playlist && downloadPlaylist ? probe : null;
    if (list && selectedIndices.size === 0) {
      setLocalError(loc.downloads.selectAtLeastOne);
      return;
    }

    const job = await downloads.enqueue({
      url: link,
      title: probe?.title ?? null,
      target_dir: downloads.defaultDir.trim() || null,
      format: downloads.defaultFormat,
      bitrate: downloads.defaultBitrate,
      download_playlist: downloadPlaylist,
      max_items: maxItems || null,
      selected_indices:
        list && selectedIndices.size < list.entries.length ? [...selectedIndices].sort((a, b) => a - b) : null,
      folder_structure: downloads.defaultFolderStructure,
    });
    if (job) {
      setUrl('');
      downloads.clearProbe();
    }
  };

  const displayError = localError || downloads.probeError || downloads.enqueueError;

  return (
    <Card variant="panel" padding="md">
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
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
              disabled={isEnqueuing || isProbing || ytdlpMissing || !url.trim()}
            >
              {isProbing ? <Spinner size="sm" /> : <Search />}
              {isProbing ? loc.downloads.probing : loc.downloads.previewBtn}
            </Button>
          </div>
          <span id={`${id}-url-hint`} className="mt-1 block text-xs text-fg-secondary">
            {loc.urlImport.urlHint}
          </span>
        </div>

        {probe && (
          <ProbePreview loc={loc} probe={probe} selected={selectedIndices} onSelect={setSelectedIndices} />
        )}

        <FormatPicker id={id} loc={loc} downloads={downloads} />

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
                  value={downloads.defaultFolderStructure}
                  options={folderLayouts(loc)}
                  onChange={downloads.setDefaultFolderStructure}
                  disabled={isEnqueuing}
                />
              </div>
            </div>
          )}
        </ToggleCard>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <div>
            <FieldLabel htmlFor={`${id}-dir`}>{loc.urlImport.destFolder}</FieldLabel>
            <div className="flex items-center gap-2">
              <TextField
                id={`${id}-dir`}
                mono
                value={downloads.defaultDir}
                onChange={(e) => downloads.setDefaultDir(e.target.value)}
                disabled={isEnqueuing}
                className="flex-1"
              />
              <Button onClick={() => void downloads.pickFolder()} disabled={isEnqueuing}>
                <FolderOpen />
                {loc.urlImport.browse}
              </Button>
            </div>
          </div>

          <Card variant="inset" padding="xs" className="flex flex-col justify-center gap-1">
            <Checkbox
              checked={downloads.autoQueue}
              onChange={(e) => downloads.setAutoQueue(e.target.checked)}
              label={loc.downloads.autoQueueToggle}
            />
            <Checkbox
              checked={downloads.autoPlayFirst}
              onChange={(e) => downloads.setAutoPlayFirst(e.target.checked)}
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
