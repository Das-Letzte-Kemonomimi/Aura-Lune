// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ExportModal } from './ExportModal';
import { buildExportFormProps, type ExportModalSource } from './exportModalProps';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';

const loc = getTranslations('en');

function makeForm(onTranscode = vi.fn()) {
  const transcode = {
    transcodeOutput: '/out/song.opus',
    transcodeFormat: 'Opus',
    transcodeBitrate: 192,
    transcodeRangeA: '',
    transcodeRangeB: '',
    transcodeAutoEnqueue: true,
    isTranscoding: false,
    transcodeProgress: null,
    transcodeElapsedSeconds: 0,
    transcodeApplyDsp: false,
    transcodeApplyRange: false,
    lastExportedTrack: null,
    handleTranscode: onTranscode,
  } as unknown as ExportModalSource['transcode'];
  return buildExportFormProps({
    language: 'en',
    loc,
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
  });
}

describe('ExportModal', () => {
  afterEach(cleanup);

  it('shows the export form in a dialog and closes from the header', () => {
    const onClose = vi.fn();
    render(<ExportModal onClose={onClose} form={makeForm()} />);

    expect(screen.getByRole('dialog', { name: loc.settings.exportOpus })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.common.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts the render from the primary button', () => {
    const onTranscode = vi.fn();
    render(<ExportModal onClose={vi.fn()} form={makeForm(onTranscode)} />);

    fireEvent.click(screen.getByRole('button', { name: loc.settings.exportOpus }));
    expect(onTranscode).toHaveBeenCalledTimes(1);
  });
});
