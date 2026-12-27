import { useState, useCallback, useEffect, useRef } from 'react';
import { errorMessage, invoke } from '../api/ipc';
import type { PlaybackStatus, TrackRecord, TrackBookmarkDto } from '../types/player';
import { formatTimeMs } from '../utils/timeFormat';
import type { Language, Translations, getTranslations } from '../i18n';
import { useTauriEvent } from './useTauriEvent';
import { parseBoolean, usePersistedState } from './usePersistedState';
import { findBookmarkRange } from '../utils/bookmarkRange';
import { fmt } from '../utils/fmt';
import { basenameOf, defaultExportPath, dirnameOf, stripFileScheme } from '../utils/exportPaths';
import {
  exportFormatOf,
  placeholderTrack,
  rangeExportPath,
  resolveExportRange,
  type ExportConflict,
  type ExportRequest,
  type ExportTarget,
  type TranscodeFormat,
} from '../utils/transcodeRequest';

export const TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY = 'auralune_transcode_auto_enqueue';
/** Folder of the last export destination: where the next export goes when there is no source file. */
export const TRANSCODE_LAST_DIR_STORAGE_KEY = 'auralune_transcode_last_dir';

export interface UseTranscodeManagerProps {
  filePath: string;
  setFilePath: (p: string) => void;
  currentPlayingTrack: TrackRecord | null;
  status: PlaybackStatus;
  loopPointA: number | null;
  loopPointB: number | null;
  currentTrackBookmarks: TrackBookmarkDto[];
  activeTrackId: number | null;
  reverbEnabled: boolean;
  reverbLevel: number;
  language: Language;
  loc: Translations;
  t: ReturnType<typeof getTranslations>;
  showMessage: (msg: string, isError?: boolean) => void;
  isExportOpen?: boolean;
  setIsExportOpen: (open: boolean) => void;
  refreshTrackBookmarks: () => void;
  handleAddTrackToQueue: (track: TrackRecord) => Promise<void>;
  loadLibrary: () => Promise<void>;
}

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
  t,
  showMessage,
  isExportOpen,
  setIsExportOpen,
  refreshTrackBookmarks,
  handleAddTrackToQueue,
  loadLibrary,
}: UseTranscodeManagerProps) {
  const [transcodeOutput, setTranscodeOutput] = useState('');
  const [lastExportDir, setLastExportDir] = usePersistedState<string>(TRANSCODE_LAST_DIR_STORAGE_KEY, '', {
    parse: (raw) => raw,
  });
  const [transcodeFormat, setTranscodeFormat] = useState<TranscodeFormat>('Opus');
  const [transcodeBitrate, setTranscodeBitrate] = useState(192);
  const [transcodeApplyDsp, setTranscodeApplyDsp] = useState(false);
  const [transcodeApplyRange, setTranscodeApplyRange] = useState(false);
  const [transcodeRangeA, setTranscodeRangeA] = useState<string>('');
  const [transcodeRangeB, setTranscodeRangeB] = useState<string>('');
  const [transcodeAutoEnqueue, setTranscodeAutoEnqueue] = usePersistedState(
    TRANSCODE_AUTO_ENQUEUE_STORAGE_KEY,
    true,
    { parse: parseBoolean },
  );
  const transcodeAutoEnqueueRef = useRef(transcodeAutoEnqueue);
  useEffect(() => {
    transcodeAutoEnqueueRef.current = transcodeAutoEnqueue;
  }, [transcodeAutoEnqueue]);
  const [isTranscoding, setIsTranscoding] = useState(false);
  const [transcodeProgress, setTranscodeProgress] = useState<{
    percent: number;
    position_ms?: number;
    duration_ms?: number;
  } | null>(null);
  const [transcodeElapsedSeconds, setTranscodeElapsedSeconds] = useState<number>(0);
  const [lastExportedTrack, setLastExportedTrack] = useState<TrackRecord | null>(null);
  const [isPickingSource, setIsPickingSource] = useState(false);
  const [isPickingDestination, setIsPickingDestination] = useState(false);
  /** An export that waits for the user, because a file is already at its output path. */
  const [exportConflict, setExportConflict] = useState<ExportConflict | null>(null);
  const isCheckingTargetRef = useRef(false);
  /** The existing file that the system save dialog has already asked about, good for one export. */
  const confirmedTargetRef = useRef<string | null>(null);

  // Listen for transcoding progress from the backend
  useTauriEvent<{ percent: number; position_ms?: number; duration_ms?: number }>(
    'transcode_progress',
    setTranscodeProgress,
  );

  // Timer measuring the transcoding duration
  useEffect(() => {
    if (!isTranscoding) return;
    const interval = setInterval(() => {
      setTranscodeElapsedSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [isTranscoding]);

  // Fills in the dialog once, when it opens: the playing track as the source, the active A-B loop,
  // and a default output. Nothing runs while it stays open, so what the user typed is never replaced.
  const wasExportOpenRef = useRef(false);
  /** Set when the loop editor filled the fields in right before opening the dialog. */
  const preparedByLoopEditorRef = useRef(false);
  useEffect(() => {
    const justOpened = Boolean(isExportOpen) && !wasExportOpenRef.current;
    wasExportOpenRef.current = Boolean(isExportOpen);
    if (!justOpened) return;
    setExportConflict(null);
    if (preparedByLoopEditorRef.current) {
      preparedByLoopEditorRef.current = false;
      return;
    }

    const curPath = currentPlayingTrack?.path || status.current_track?.uri;
    let source = filePath;
    if (curPath && (!filePath || filePath === 'tests/fixtures/test_sine_440hz.wav')) {
      source = stripFileScheme(curPath);
      setFilePath(source);
    }

    if (loopPointA !== null || loopPointB !== null) {
      setTranscodeRangeA(loopPointA !== null ? formatTimeMs(loopPointA) : '0:00.000');
      setTranscodeRangeB(loopPointB !== null ? formatTimeMs(loopPointB) : '');
      setTranscodeApplyRange(true);

      const targetSource = curPath || filePath;
      if (targetSource) {
        setTranscodeOutput(
          rangeExportPath(targetSource, transcodeFormat, { startMs: loopPointA ?? 0, endMs: loopPointB }),
        );
      }
      return;
    }

    // Opening starts a fresh export: a path typed for an earlier one is not carried over, so the
    // new file is not named after it.
    setTranscodeOutput(defaultExportPath(source, transcodeFormat, lastExportDir));
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- runs only when the dialog opens
  }, [isExportOpen]);

  /** The switch in the form. Fields that are both still empty take the active loop, so it can be seen. */
  const handleApplyRangeChange = useCallback((apply: boolean) => {
    setTranscodeApplyRange(apply);
    if (!apply || transcodeRangeA.trim() || transcodeRangeB.trim()) return;
    if (loopPointA === null && loopPointB === null) return;
    setTranscodeRangeA(loopPointA !== null ? formatTimeMs(loopPointA) : '0:00.000');
    setTranscodeRangeB(loopPointB !== null ? formatTimeMs(loopPointB) : '');
  }, [transcodeRangeA, transcodeRangeB, loopPointA, loopPointB]);

  const updateTranscodeOutputFilename = useCallback(
    (
      sourcePath?: string,
      format?: string,
      rangeAVal?: string,
      rangeBVal?: string,
      applyRange?: boolean
    ) => {
      const curSource = sourcePath || filePath;
      if (!curSource) return;
      const range = (applyRange ?? transcodeApplyRange)
        ? resolveExportRange(rangeAVal ?? transcodeRangeA, rangeBVal ?? transcodeRangeB)
        : null;
      setTranscodeOutput(rangeExportPath(curSource, format || transcodeFormat, range));
    },
    [filePath, transcodeFormat, transcodeApplyRange, transcodeRangeA, transcodeRangeB]
  );

  const handlePickTranscodeSource = useCallback(async () => {
    try {
      setIsPickingSource(true);
      const selected = await invoke<string | null>('pick_single_audio_file');
      if (selected) {
        setFilePath(selected);
        updateTranscodeOutputFilename(selected, transcodeFormat, transcodeRangeA, transcodeRangeB, transcodeApplyRange);
      }
    } catch (e: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsPickingSource(false);
    }
  }, [setFilePath, updateTranscodeOutputFilename, transcodeFormat, transcodeRangeA, transcodeRangeB, transcodeApplyRange, showMessage, t.common.errorPrefix]);

  const handlePickTranscodeDestination = useCallback(async () => {
    try {
      setIsPickingDestination(true);
      const ext = transcodeFormat.toLowerCase();
      let defaultName = `converted_sample.${ext}`;
      if (filePath) {
        const fileName = basenameOf(filePath);
        const lastDot = fileName.lastIndexOf('.');
        const base = lastDot > 0 ? fileName.substring(0, lastDot) : fileName;
        defaultName = `${base}.${ext}`;
      }
      const selected = await invoke<string | null>('pick_save_destination', {
        defaultName,
        extension: ext,
      });
      if (selected) {
        // The save dialogs ask before they return an existing file. One that appears only later was
        // not asked about.
        const target = await invoke<ExportTarget>('check_export_target', {
          inputPath: stripFileScheme(filePath),
          outputPath: selected,
        }).catch(() => null);
        confirmedTargetRef.current = target?.status === 'exists' ? selected : null;
        setTranscodeOutput(selected);
        setLastExportDir(dirnameOf(selected));
      }
    } catch (e: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsPickingDestination(false);
    }
  }, [transcodeFormat, filePath, showMessage, t.common.errorPrefix, setLastExportDir]);

  const handleUseCurrentTrackAsSource = useCallback(() => {
    let curPath = currentPlayingTrack?.path || status.current_track?.uri;
    if (curPath) {
      curPath = stripFileScheme(curPath);
      setFilePath(curPath);

      // Check whether there are active loop points in RAM or saved markers in the library for this track
      let effectiveA = loopPointA;
      let effectiveB = loopPointB;
      const markers = effectiveA === null && effectiveB === null ? findBookmarkRange(currentTrackBookmarks) : null;
      if (markers && markers[1].position_ms > markers[0].position_ms) {
        effectiveA = markers[0].position_ms;
        effectiveB = markers[1].position_ms;
      }

      const range = effectiveA !== null || effectiveB !== null ? { startMs: effectiveA ?? 0, endMs: effectiveB } : null;
      setTranscodeOutput(rangeExportPath(curPath, transcodeFormat, range));
      if (range) {
        setTranscodeRangeA(effectiveA !== null ? formatTimeMs(effectiveA) : '0:00.000');
        setTranscodeRangeB(effectiveB !== null ? formatTimeMs(effectiveB) : '');
        setTranscodeApplyRange(true);
      }
      showMessage(loc.settings.useCurrentTrack);
    } else {
      showMessage(loc.queue.emptyQueueNotice, true);
    }
  }, [currentPlayingTrack?.path, status.current_track?.uri, setFilePath, loopPointA, loopPointB, currentTrackBookmarks, transcodeFormat, showMessage, loc.settings.useCurrentTrack, loc.queue.emptyQueueNotice]);

  const handleExportLoopFromModal = useCallback((a: number | null, b: number | null) => {
    let curPath = currentPlayingTrack?.path || status.current_track?.uri || filePath;
    if (curPath) {
      curPath = stripFileScheme(curPath);
      setFilePath(curPath);
      setTranscodeOutput(rangeExportPath(curPath, transcodeFormat, { startMs: a ?? 0, endMs: b }));
    }
    setTranscodeRangeA(a !== null ? formatTimeMs(a) : '0:00.000');
    setTranscodeRangeB(b !== null ? formatTimeMs(b) : '');
    setTranscodeApplyRange(true);
    preparedByLoopEditorRef.current = true;
    setIsExportOpen(true);
    showMessage(
      fmt((t.notifications.loopRangeImported || 'Imported A-B loop range for export: {0} → {1}'), formatTimeMs(a ?? 0), formatTimeMs(b))
    );
  }, [currentPlayingTrack?.path, status.current_track?.uri, filePath, setFilePath, transcodeFormat, setIsExportOpen, showMessage, t.notifications.loopRangeImported]);

  const handleSaveLoopAsBookmarks = useCallback(async (a: number | null, b: number | null) => {
    if (!activeTrackId) {
      showMessage(t.notifications.noActiveTrackForMarkers, true);
      return;
    }
    try {
      if (a !== null) {
        await invoke('add_track_bookmark', {
          trackId: activeTrackId,
          name: 'Punkt A',
          positionMs: a,
        });
      }
      if (b !== null) {
        await invoke('add_track_bookmark', {
          trackId: activeTrackId,
          name: 'Punkt B',
          positionMs: b,
        });
      }
      refreshTrackBookmarks();
      showMessage(t.notifications.savedMarkersAsBookmarks);
    } catch (e: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
    }
  }, [activeTrackId, showMessage, t.notifications.noActiveTrackForMarkers, t.notifications.savedMarkersAsBookmarks, refreshTrackBookmarks, t.common.errorPrefix]);

  const runExport = useCallback(async (request: ExportRequest, outputPath: string, allowOverwrite: boolean) => {
    const { inputPath, format, bitrate, dspSettings, range, source } = request;
    setIsTranscoding(true);
    setTranscodeProgress({ percent: 0 });
    setTranscodeElapsedSeconds(0);
    showMessage(t.notifications.exportStartedBackground);
    try {
      // A file that took this name during the export is kept, so the result can have another one.
      const savedPath = await invoke<string>('transcode_file', {
        inputPath,
        outputPath,
        format: exportFormatOf(format, bitrate),
        dspSettings,
        timeRange: range && { start_ms: range.startMs, end_ms: range.endMs },
        allowOverwrite,
      });

      let renderedTrack: TrackRecord | null = null;
      try {
        await invoke('scan_paths', { paths: [savedPath] });
        renderedTrack = await invoke<TrackRecord | null>('get_library_track', { trackId: null, path: savedPath });
      } catch (scanErr) {
        console.warn('Automatic indexing of the rendered file failed:', scanErr);
      }

      renderedTrack ??= placeholderTrack({
        path: savedPath,
        format,
        source,
        range,
        speed: dspSettings ? dspSettings.tempo_ratio * dspSettings.rate_ratio : 1,
      });

      setLastExportedTrack(renderedTrack);

      if (transcodeAutoEnqueueRef.current && renderedTrack) {
        await handleAddTrackToQueue(renderedTrack);
      }

      setLastExportDir(dirnameOf(savedPath));
      showMessage(fmt(t.notifications.transcodeSuccessMsg, savedPath));
      await loadLibrary();
    } catch (e: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
    } finally {
      setIsTranscoding(false);
      setTranscodeProgress(null);
    }
  }, [
    showMessage,
    handleAddTrackToQueue,
    setLastExportDir,
    loadLibrary,
    t.notifications.exportStartedBackground,
    t.notifications.transcodeSuccessMsg,
    t.common.errorPrefix,
  ]);

  const handleTranscode = useCallback(async () => {
    if (isTranscoding || isCheckingTargetRef.current) return;
    const range = transcodeApplyRange
      ? resolveExportRange(transcodeRangeA, transcodeRangeB)
      : null;
    if (range && range.endMs !== null && range.endMs <= range.startMs) {
      showMessage(loc.settings.transcodeEndMustBeGreater, true);
      return;
    }

    let outputPath = stripFileScheme(transcodeOutput);
    if (range && outputPath.includes('_loop_')) {
      outputPath = outputPath.replace(/_loop_\d+-(?:\d+|end)((?:_converted)?\.[a-z0-9]+)$/i, `_loop_${range.startMs}-${range.endMs ?? 'end'}$1`);
    }

    const request: ExportRequest = {
      inputPath: stripFileScheme(filePath),
      format: transcodeFormat,
      bitrate: transcodeBitrate,
      dspSettings: transcodeApplyDsp
        ? {
          pitch_semitones: status.pitch_semitones ?? 0.0,
          tempo_ratio: status.tempo_ratio ?? 1.0,
          rate_ratio: status.rate_ratio ?? 1.0,
          engine: status.engine || 'RubberBand',
          reverb_level: reverbEnabled ? reverbLevel : 0.0,
          eq_bands: status.equalizer_enabled !== false ? (status.equalizer_bands || null) : null,
        }
        : null,
      range,
      source: currentPlayingTrack,
    };

    let target: ExportTarget;
    isCheckingTargetRef.current = true;
    try {
      target = await invoke<ExportTarget>('check_export_target', { inputPath: request.inputPath, outputPath });
    } catch (e: unknown) {
      showMessage(`${t.common.errorPrefix} ${errorMessage(e)}`, true);
      return;
    } finally {
      isCheckingTargetRef.current = false;
    }

    const isConfirmed = target.status === 'exists' && confirmedTargetRef.current === outputPath;
    if (target.status !== 'free' && !isConfirmed) {
      setExportConflict({
        request,
        path: outputPath,
        freePath: target.free_path,
        replaceable: target.status === 'exists',
      });
      return;
    }
    if (isConfirmed) confirmedTargetRef.current = null;
    await runExport(request, outputPath, isConfirmed);
  }, [
    isTranscoding,
    showMessage,
    transcodeFormat,
    transcodeBitrate,
    transcodeApplyDsp,
    status.pitch_semitones,
    status.tempo_ratio,
    status.rate_ratio,
    status.engine,
    status.equalizer_enabled,
    status.equalizer_bands,
    reverbEnabled,
    reverbLevel,
    transcodeApplyRange,
    transcodeRangeA,
    transcodeRangeB,
    loc.settings.transcodeEndMustBeGreater,
    filePath,
    transcodeOutput,
    currentPlayingTrack,
    t.common.errorPrefix,
    runExport,
  ]);

  const dismissExportConflict = useCallback(() => setExportConflict(null), []);

  const handleReplaceExportTarget = useCallback(async () => {
    if (!exportConflict?.replaceable) return;
    setExportConflict(null);
    await runExport(exportConflict.request, exportConflict.path, true);
  }, [exportConflict, runExport]);

  const handleKeepBothExports = useCallback(async () => {
    if (!exportConflict?.freePath) return;
    setExportConflict(null);
    await runExport(exportConflict.request, exportConflict.freePath, false);
  }, [exportConflict, runExport]);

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
    setTranscodeProgress,
    transcodeElapsedSeconds,
    setTranscodeElapsedSeconds,
    lastExportedTrack,
    setLastExportedTrack,
    isPickingSource,
    isPickingDestination,
    updateTranscodeOutputFilename,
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
