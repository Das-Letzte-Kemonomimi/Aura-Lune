import { useEffect, useRef, useState } from 'react';
import { invoke, logFailure } from '../api/ipc';
import type { TrackRecord } from '../types/library';
import type { PlaybackStatus } from '../types/playback';
import type { TrackBookmarkDto } from '../types/player';
import { findBookmarkRange } from '../utils/bookmarkRange';
import { basenameOf, defaultExportPath, dirnameOf, stripFileScheme } from '../utils/exportPaths';
import { fmt } from '../utils/fmt';
import { formatTimeMs } from '../utils/timeFormat';
import {
  exportFormatOf,
  placeholderTrack,
  rangeExportPath,
  resolveExportRange,
  type ExportConflict,
  type ExportRange,
  type ExportRequest,
  type ExportTarget,
  type TranscodeFormat,
} from '../utils/transcodeRequest';
import { useAttempt, type Messenger } from './useAttempt';
import { parseBoolean, usePersistedState } from './usePersistedState';
import { useStableCallback } from './useStableCallback';
import { useTauriEvent } from './useTauriEvent';

export const TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY = 'auralune_transcode_auto_enqueue';
/** Folder of the last export destination: where the next export goes when there is no source file. */
export const TRANSCODE_LAST_DIR_STORAGE_KEY = 'auralune_transcode_last_dir';

interface TranscodeProgress {
  percent: number;
  position_ms?: number;
  duration_ms?: number;
}

export interface UseTranscodeManagerOptions extends Messenger {
  filePath: string;
  setFilePath: (path: string) => void;
  currentPlayingTrack: TrackRecord | null;
  status: PlaybackStatus;
  loopPointA: number | null;
  loopPointB: number | null;
  currentTrackBookmarks: TrackBookmarkDto[];
  activeTrackId: number | null;
  reverbEnabled: boolean;
  reverbLevel: number;
  isExportOpen: boolean;
  setIsExportOpen: (open: boolean) => void;
  refreshTrackBookmarks: () => Promise<void>;
  handleAddTrackToQueue: (track: TrackRecord) => Promise<void>;
  loadLibrary: () => Promise<void>;
}

/** The export range between two points, of which either may be missing; `null` without both. */
const rangeBetween = (a: number | null, b: number | null): ExportRange | null =>
  a === null && b === null ? null : { startMs: a ?? 0, endMs: b };

/** The name of a loop export says its range, so it follows a range that was typed since. */
const withCurrentRange = (path: string, { startMs, endMs }: ExportRange) =>
  path.replace(/_loop_\d+-(?:\d+|end)((?:_converted)?\.[a-z0-9]+)$/i, `_loop_${startMs}-${endMs ?? 'end'}$1`);

/** The export form, and the export that runs. */
export function useTranscodeManager({
  filePath,
  setFilePath,
  currentPlayingTrack,
  status,
  loopPointA,
  loopPointB,
  currentTrackBookmarks,
  activeTrackId,
  reverbEnabled,
  reverbLevel,
  loc,
  showMessage,
  isExportOpen,
  setIsExportOpen,
  refreshTrackBookmarks,
  handleAddTrackToQueue,
  loadLibrary,
}: UseTranscodeManagerOptions) {
  const attempt = useAttempt({ showMessage, loc });
  const [transcodeOutput, setTranscodeOutput] = useState('');
  const [lastExportDir, setLastExportDir] = usePersistedState<string>(TRANSCODE_LAST_DIR_STORAGE_KEY, '', {
    parse: (raw) => raw,
  });
  const [transcodeFormat, setTranscodeFormat] = useState<TranscodeFormat>('Opus');
  const [transcodeBitrate, setTranscodeBitrate] = useState(192);
  const [transcodeApplyDsp, setTranscodeApplyDsp] = useState(false);
  const [transcodeApplyRange, setTranscodeApplyRange] = useState(false);
  const [transcodeRangeA, setTranscodeRangeA] = useState('');
  const [transcodeRangeB, setTranscodeRangeB] = useState('');
  const [transcodeAutoEnqueue, setTranscodeAutoEnqueue] = usePersistedState(
    TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY,
    true,
    { parse: parseBoolean },
  );
  /** The switch as it is now, which a running export asks for when it is done. */
  const isAutoEnqueueOn = useStableCallback(() => transcodeAutoEnqueue);
  const [isTranscoding, setIsTranscoding] = useState(false);
  const [transcodeProgress, setTranscodeProgress] = useState<TranscodeProgress | null>(null);
  const [transcodeElapsedSeconds, setTranscodeElapsedSeconds] = useState(0);
  const [lastExportedTrack, setLastExportedTrack] = useState<TrackRecord | null>(null);
  const [isPickingSource, setIsPickingSource] = useState(false);
  const [isPickingDestination, setIsPickingDestination] = useState(false);
  /** An export that waits for the user, because a file is already at its output path. */
  const [exportConflict, setExportConflict] = useState<ExportConflict | null>(null);
  const isCheckingTargetRef = useRef(false);
  /** The existing file that the system save dialog has already asked about, good for one export. */
  const confirmedTargetRef = useRef<string | null>(null);

  useTauriEvent<TranscodeProgress>('transcode_progress', setTranscodeProgress);
  useEffect(() => {
    if (!isTranscoding) return;
    const interval = setInterval(() => setTranscodeElapsedSeconds((prev) => prev + 1), 1000);
    return () => clearInterval(interval);
  }, [isTranscoding]);

  const playingPath = stripFileScheme(currentPlayingTrack?.path || status.current_track?.uri || '');
  const activeLoop = rangeBetween(loopPointA, loopPointB);

  const fillRange = ({ startMs, endMs }: ExportRange) => {
    setTranscodeRangeA(formatTimeMs(startMs));
    setTranscodeRangeB(endMs === null ? '' : formatTimeMs(endMs));
    setTranscodeApplyRange(true);
  };

  // Fills in the dialog once, when it opens: the playing track as the source, the active A-B loop,
  // and a default output. Nothing runs while it stays open, so what the user typed is never replaced.
  /** Set when the loop editor filled the fields in right before opening the dialog. */
  const preparedByLoopEditorRef = useRef(false);
  const fillDialog = useStableCallback(() => {
    setExportConflict(null);
    if (preparedByLoopEditorRef.current) {
      preparedByLoopEditorRef.current = false;
      return;
    }

    const source = filePath || playingPath;
    if (source !== filePath) setFilePath(source);
    if (activeLoop) {
      fillRange(activeLoop);
      if (source) setTranscodeOutput(rangeExportPath(playingPath || source, transcodeFormat, activeLoop));
      return;
    }
    // Opening starts a fresh export: a path typed for an earlier one is not carried over, so the
    // new file is not named after it.
    setTranscodeOutput(defaultExportPath(source, transcodeFormat, lastExportDir));
  });
  useEffect(() => {
    if (isExportOpen) fillDialog();
  }, [isExportOpen, fillDialog]);

  /** The switch in the form. Fields that are both still empty take the active loop, so it can be seen. */
  const handleApplyRangeChange = useStableCallback((apply: boolean) => {
    setTranscodeApplyRange(apply);
    if (apply && activeLoop && !transcodeRangeA.trim() && !transcodeRangeB.trim()) fillRange(activeLoop);
  });

  const typedRange = transcodeApplyRange ? resolveExportRange(transcodeRangeA, transcodeRangeB) : null;

  const handlePickTranscodeSource = useStableCallback(async () => {
    setIsPickingSource(true);
    await attempt(async () => {
      const selected = await invoke<string | null>('pick_single_audio_file');
      if (!selected) return;
      setFilePath(selected);
      setTranscodeOutput(rangeExportPath(selected, transcodeFormat, typedRange));
    });
    setIsPickingSource(false);
  });

  const handlePickTranscodeDestination = useStableCallback(async () => {
    setIsPickingDestination(true);
    await attempt(async () => {
      const extension = transcodeFormat.toLowerCase();
      const name = basenameOf(filePath).replace(/(.)\.[^.]*$/, '$1') || 'converted_sample';
      const selected = await invoke<string | null>('pick_save_destination', {
        defaultName: `${name}.${extension}`,
        extension,
      });
      if (!selected) return;
      // The save dialogs ask before they return an existing file. One that appears only later was
      // not asked about.
      const target = await invoke<ExportTarget>('check_export_target', {
        inputPath: stripFileScheme(filePath),
        outputPath: selected,
      }).catch(() => null);
      confirmedTargetRef.current = target?.status === 'exists' ? selected : null;
      setTranscodeOutput(selected);
      setLastExportDir(dirnameOf(selected));
    });
    setIsPickingDestination(false);
  });

  const handleUseCurrentTrackAsSource = useStableCallback(() => {
    if (!playingPath) {
      showMessage(loc.queue.emptyQueueNotice, true);
      return;
    }
    // The active loop, or else markers that the library has for this track.
    const markers = findBookmarkRange(currentTrackBookmarks);
    const marked =
      markers && markers[1].position_ms > markers[0].position_ms
        ? rangeBetween(markers[0].position_ms, markers[1].position_ms)
        : null;
    const range = activeLoop ?? marked;
    setFilePath(playingPath);
    setTranscodeOutput(rangeExportPath(playingPath, transcodeFormat, range));
    if (range) fillRange(range);
    showMessage(loc.settings.useCurrentTrack);
  });

  const handleExportLoopFromModal = useStableCallback((a: number | null, b: number | null) => {
    const source = playingPath || stripFileScheme(filePath);
    const range = { startMs: a ?? 0, endMs: b };
    if (source) {
      setFilePath(source);
      setTranscodeOutput(rangeExportPath(source, transcodeFormat, range));
    }
    fillRange(range);
    preparedByLoopEditorRef.current = !isExportOpen;
    setIsExportOpen(true);
    showMessage(fmt(loc.notifications.loopRangeImported, formatTimeMs(a), formatTimeMs(b)));
  });

  const handleSaveLoopAsBookmarks = useStableCallback(async (a: number | null, b: number | null) => {
    if (!activeTrackId) {
      showMessage(loc.notifications.noActiveTrackForMarkers, true);
      return;
    }
    await attempt(async () => {
      for (const [name, positionMs] of [['Punkt A', a], ['Punkt B', b]] as const) {
        if (positionMs !== null) await invoke('add_track_bookmark', { trackId: activeTrackId, name, positionMs });
      }
      void refreshTrackBookmarks();
      showMessage(loc.notifications.savedMarkersAsBookmarks);
    });
  });

  /** Adds a finished export to the library, or makes up its record when that fails. */
  const indexExport = async (path: string, { format, source, range, dspSettings }: ExportRequest) => {
    const scan = async () => {
      await invoke('scan_paths', { paths: [path] });
      return invoke<TrackRecord | null>('get_library_track', { trackId: null, path });
    };
    const track = await scan().catch(logFailure('Automatic indexing of the rendered file failed'));
    const speed = dspSettings ? dspSettings.tempo_ratio * dspSettings.rate_ratio : 1;
    return track ?? placeholderTrack({ path, format, source, range, speed });
  };

  const runExport = async (request: ExportRequest, outputPath: string, allowOverwrite: boolean) => {
    const { inputPath, format, bitrate, dspSettings, range } = request;
    setIsTranscoding(true);
    setTranscodeProgress({ percent: 0 });
    setTranscodeElapsedSeconds(0);
    showMessage(loc.notifications.exportStartedBackground);
    await attempt(async () => {
      // A file that took this name during the export is kept, so the result can have another one.
      const savedPath = await invoke<string>('transcode_file', {
        inputPath,
        outputPath,
        format: exportFormatOf(format, bitrate),
        dspSettings,
        timeRange: range && { start_ms: range.startMs, end_ms: range.endMs },
        allowOverwrite,
      });
      const exported = await indexExport(savedPath, request);
      setLastExportedTrack(exported);
      if (isAutoEnqueueOn()) await handleAddTrackToQueue(exported);
      setLastExportDir(dirnameOf(savedPath));
      showMessage(fmt(loc.notifications.transcodeSuccessMsg, savedPath));
      await loadLibrary();
    });
    setIsTranscoding(false);
    setTranscodeProgress(null);
  };

  /** The sound of the player as an export renders it. */
  const currentDsp = (): ExportRequest['dspSettings'] => ({
    pitch_semitones: status.pitch_semitones,
    tempo_ratio: status.tempo_ratio,
    rate_ratio: status.rate_ratio,
    engine: status.engine,
    reverb_level: reverbEnabled ? reverbLevel : 0,
    eq_bands: (status.equalizer_enabled !== false && status.equalizer_bands) || null,
  });

  const handleTranscode = useStableCallback(async () => {
    if (isTranscoding || isCheckingTargetRef.current) return;
    if (typedRange && typedRange.endMs !== null && typedRange.endMs <= typedRange.startMs) {
      showMessage(loc.settings.transcodeEndMustBeGreater, true);
      return;
    }

    const typedPath = stripFileScheme(transcodeOutput);
    const path = typedRange ? withCurrentRange(typedPath, typedRange) : typedPath;
    const request: ExportRequest = {
      inputPath: stripFileScheme(filePath),
      format: transcodeFormat,
      bitrate: transcodeBitrate,
      dspSettings: transcodeApplyDsp ? currentDsp() : null,
      range: typedRange,
      source: currentPlayingTrack,
    };

    await attempt(async () => {
      isCheckingTargetRef.current = true;
      const target = await invoke<ExportTarget>('check_export_target', {
        inputPath: request.inputPath,
        outputPath: path,
      }).finally(() => {
        isCheckingTargetRef.current = false;
      });
      await exportTo(target, request, path);
    });
  });

  /** Exports to a path that is free or may be replaced; asks the user about any other one. */
  const exportTo = async (target: ExportTarget, request: ExportRequest, path: string) => {
    const isConfirmed = target.status === 'exists' && confirmedTargetRef.current === path;
    if (target.status !== 'free' && !isConfirmed) {
      setExportConflict({ request, path, freePath: target.free_path, replaceable: target.status === 'exists' });
      return;
    }
    if (isConfirmed) confirmedTargetRef.current = null;
    await runExport(request, path, isConfirmed);
  };

  const dismissExportConflict = useStableCallback(() => setExportConflict(null));

  const handleReplaceExportTarget = useStableCallback(async () => {
    if (!exportConflict?.replaceable) return;
    setExportConflict(null);
    await runExport(exportConflict.request, exportConflict.path, true);
  });

  const handleKeepBothExports = useStableCallback(async () => {
    if (!exportConflict?.freePath) return;
    setExportConflict(null);
    await runExport(exportConflict.request, exportConflict.freePath, false);
  });

  return {
    transcodeOutput,
    setTranscodeOutput,
    transcodeFormat,
    setTranscodeFormat,
    transcodeBitrate,
    setTranscodeBitrate,
    transcodeApplyDsp,
    setTranscodeApplyDsp,
    transcodeApplyRange,
    setTranscodeApplyRange: handleApplyRangeChange,
    transcodeRangeA,
    setTranscodeRangeA,
    transcodeRangeB,
    setTranscodeRangeB,
    transcodeAutoEnqueue,
    setTranscodeAutoEnqueue,
    isTranscoding,
    transcodeProgress,
    transcodeElapsedSeconds,
    lastExportedTrack,
    setLastExportedTrack,
    isPickingSource,
    isPickingDestination,
    handlePickTranscodeSource,
    handlePickTranscodeDestination,
    handleUseCurrentTrackAsSource,
    handleExportLoopFromModal,
    handleSaveLoopAsBookmarks,
    handleTranscode,
    exportConflict,
    dismissExportConflict,
    handleReplaceExportTarget,
    handleKeepBothExports,
  };
}
