import { describe, it, expect, vi } from 'vitest';
import { buildExportFormProps, type ExportModalSource } from './exportModalProps';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';

function makeSource(overrides: Partial<ExportModalSource> = {}): ExportModalSource {
  const transcode = {
    handleUseCurrentTrackAsSource: vi.fn(),
    isPickingSource: false,
    handlePickTranscodeSource: vi.fn(),
    transcodeOutput: '/out/song.opus',
    setTranscodeOutput: vi.fn(),
    isPickingDestination: false,
    handlePickTranscodeDestination: vi.fn(),
    transcodeFormat: 'Opus',
    setTranscodeFormat: vi.fn(),
    transcodeBitrate: 192,
    setTranscodeBitrate: vi.fn(),
    transcodeApplyDsp: false,
    setTranscodeApplyDsp: vi.fn(),
    transcodeApplyRange: false,
    setTranscodeApplyRange: vi.fn(),
    transcodeRangeA: '',
    setTranscodeRangeA: vi.fn(),
    transcodeRangeB: '',
    setTranscodeRangeB: vi.fn(),
    transcodeAutoEnqueue: true,
    setTranscodeAutoEnqueue: vi.fn(),
    isTranscoding: false,
    transcodeProgress: null,
    transcodeElapsedSeconds: 0,
    handleTranscode: vi.fn(),
    lastExportedTrack: null,
    setLastExportedTrack: vi.fn(),
  } as unknown as ExportModalSource['transcode'];
  return {
    language: 'en',
    loc: getTranslations('en'),
    transcode,
    currentPlayingTrack: null,
    status: DEFAULT_PLAYBACK_STATUS,
    filePath: '/music/song.flac',
    setFilePath: vi.fn(),
    reverbEnabled: false,
    reverbLevel: 0,
    loopPointA: null,
    loopPointB: null,
    currentTrackBookmarks: [],
    onPlayLibraryTrack: vi.fn(),
    onAddTrackToQueue: vi.fn(),
    onAddToPlaylist: vi.fn(),
    onOpenContainingFolder: vi.fn(),
    onShowMessage: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
}

describe('buildExportFormProps', () => {
  it('maps the transcode manager state and setters onto the form props', () => {
    const source = makeSource();
    const form = buildExportFormProps(source);

    expect(form.transcodeOutput).toBe('/out/song.opus');
    expect(form.filePath).toBe('/music/song.flac');
    expect(form.onFilePathChange).toBe(source.setFilePath);
    expect(form.onTranscodeFormatChange).toBe(source.transcode.setTranscodeFormat);
    expect(form.onTranscode).toBe(source.transcode.handleTranscode);
    expect(form.onAddToPlaylist).toBe(source.onAddToPlaylist);
  });

  it('closes the dialog when a render is sent to the background', () => {
    const onClose = vi.fn();
    buildExportFormProps(makeSource({ onClose })).onMinimizeToBackground();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('clears the last exported track when the result panel is dismissed', () => {
    const source = makeSource();
    buildExportFormProps(source).onDismissLastExported();
    expect(source.transcode.setLastExportedTrack).toHaveBeenCalledWith(null);
  });
});
