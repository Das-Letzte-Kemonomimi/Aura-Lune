// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { ExportModal } from './ExportModal';
import type { ExportFormProps } from './export/ExportForm';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import { fmt } from '../../utils/fmt';
import type { ExportConflict } from '../../utils/transcodeRequest';

const loc = getTranslations('en');

function renderModal(manager: Partial<ExportFormProps['transcode']> = {}, onClose = vi.fn()) {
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
    exportConflict: null,
    ...manager,
  } as unknown as ExportFormProps['transcode'];
  const props: ExportFormProps = {
    loc,
    transcode,
    currentPlayingTrack: null,
    status: DEFAULT_PLAYBACK_STATUS,
    filePath: '/music/song.flac',
    onFilePathChange: vi.fn(),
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
    onClose,
  };
  render(<ExportModal {...props} />);
}

describe('ExportModal', () => {
  afterEach(cleanup);

  it('shows the export form in a dialog and closes from the header', () => {
    const onClose = vi.fn();
    renderModal({}, onClose);

    expect(screen.getByRole('dialog', { name: loc.settings.exportOpus })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.common.close }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('starts the render from the primary button', () => {
    const onTranscode = vi.fn();
    renderModal({ handleTranscode: onTranscode });

    fireEvent.click(screen.getByRole('button', { name: loc.settings.exportOpus }));
    expect(onTranscode).toHaveBeenCalledTimes(1);
  });

  it('closes the dialog when a render goes on in the background', () => {
    const onClose = vi.fn();
    renderModal({ isTranscoding: true }, onClose);
    fireEvent.click(screen.getByRole('button', { name: loc.settings.transcodeRunInBackground }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('forgets the last exported track when its panel is closed', () => {
    const setLastExportedTrack = vi.fn();
    const lastExportedTrack = { id: 1, path: '/out/song.opus' } as ExportFormProps['transcode']['lastExportedTrack'];
    renderModal({ lastExportedTrack, setLastExportedTrack });
    fireEvent.click(screen.getAllByRole('button', { name: loc.common.close }).at(-1)!);
    expect(setLastExportedTrack).toHaveBeenCalledExactlyOnceWith(null);
  });

  describe('when a file is already at the output path', () => {
    function renderConflict(replaceable: boolean, freePath: string | null = '/out/song (2).opus') {
      const actions = {
        dismissExportConflict: vi.fn(),
        handleReplaceExportTarget: vi.fn(),
        handleKeepBothExports: vi.fn(),
      };
      const exportConflict = {
        path: '/out/song.opus',
        freePath,
        replaceable,
      } as ExportConflict;
      renderModal({ ...actions, exportConflict });
      return { actions, dialog: within(screen.getByRole('dialog', { name: loc.settings.transcodeTargetExistsTitle })) };
    }

    it('names both files and lets the user replace, keep both or cancel', () => {
      const { actions, dialog } = renderConflict(true);
      expect(dialog.getByText(/song\.opus.*song \(2\)\.opus/)).toBeTruthy();

      fireEvent.click(dialog.getByRole('button', { name: loc.settings.transcodeReplaceFile }));
      expect(actions.handleReplaceExportTarget).toHaveBeenCalledTimes(1);
      fireEvent.click(dialog.getByRole('button', { name: loc.settings.transcodeKeepBoth }));
      expect(actions.handleKeepBothExports).toHaveBeenCalledTimes(1);
      fireEvent.keyDown(document, { key: 'Escape' });
      expect(actions.dismissExportConflict).toHaveBeenCalledTimes(1);
    });

    it('offers only the free name for a song of the library', () => {
      const { dialog } = renderConflict(false);
      expect(dialog.getByRole('button', { name: loc.settings.transcodeKeepBoth })).toBeTruthy();
      expect(dialog.queryByRole('button', { name: loc.settings.transcodeReplaceFile })).toBeNull();
    });

    it('does not offer to keep both where no second name can be used', () => {
      const { dialog } = renderConflict(true, null);
      expect(dialog.getByText(fmt(loc.settings.transcodeTargetExistsOnly, 'song.opus'))).toBeTruthy();
      expect(dialog.getByRole('button', { name: loc.settings.transcodeReplaceFile })).toBeTruthy();
      expect(dialog.queryByRole('button', { name: loc.settings.transcodeKeepBoth })).toBeNull();
    });

    it('asks for another place when a song of the library is the only name that can be used', () => {
      const { actions, dialog } = renderConflict(false, null);
      expect(dialog.getByText(fmt(loc.settings.transcodeTargetProtectedOnly, 'song.opus'))).toBeTruthy();
      expect(dialog.queryByRole('button', { name: loc.settings.transcodeReplaceFile })).toBeNull();
      expect(dialog.queryByRole('button', { name: loc.settings.transcodeKeepBoth })).toBeNull();
      fireEvent.click(dialog.getByText(loc.common.cancel));
      expect(actions.dismissExportConflict).toHaveBeenCalledTimes(1);
    });
  });
});
