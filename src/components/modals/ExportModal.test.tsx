// @vitest-environment jsdom
import { afterEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ExportModal } from './ExportModal';
import type { ExportFormProps } from './export/ExportForm';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import { fmt } from '../../utils/fmt';
import type { Playlist } from '../../types/playlist';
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
    playlists: [{ id: 5, name: 'Favourites', description: '', track_count: 2, total_duration_ms: 1000 } as Playlist],
    albums: [],
    onAddToPlaylist: vi.fn(async () => true),
    onCreatePlaylist: vi.fn(async () => true),
    onOpenContainingFolder: vi.fn(),
    onShowMessage: vi.fn(),
    onClose,
  };
  const { rerender } = render(<ExportModal {...props} />);
  return {
    props,
    change: (next: Partial<ExportFormProps['transcode']>) =>
      rerender(<ExportModal {...props} transcode={{ ...transcode, ...next }} />),
  };
}

const exported = { id: 1, path: '/out/song.opus' } as NonNullable<ExportFormProps['transcode']['lastExportedTrack']>;

describe('ExportModal', () => {
  afterEach(cleanup);

  it('shows the export form in a dialog and closes from the header and with Cancel', () => {
    const onClose = vi.fn();
    renderModal({}, onClose);

    expect(screen.getByRole('dialog', { name: loc.settings.exportOpus })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: loc.common.close }));
    fireEvent.click(screen.getByRole('button', { name: loc.common.cancel }));
    expect(onClose).toHaveBeenCalledTimes(2);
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
    renderModal({ lastExportedTrack: exported, setLastExportedTrack });
    // The header, the panel, the footer.
    fireEvent.click(screen.getAllByRole('button', { name: loc.common.close })[1]);
    expect(setLastExportedTrack).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('adds the exported song to a playlist without leaving the dialog', async () => {
    const { props } = renderModal({ lastExportedTrack: exported });
    const trigger = screen.getByRole('button', { name: loc.playlists.addToTitle });
    fireEvent.click(trigger);

    const picker = within(screen.getByRole('dialog', { name: loc.playlists.addToTitle }));
    fireEvent.click(picker.getByRole('button', { name: /Favourites/ }));
    expect(props.onAddToPlaylist).toHaveBeenCalledExactlyOnceWith(5, 1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: loc.playlists.addToTitle })).toBeNull());
    expect(document.activeElement).toBe(trigger);
    expect(props.onClose).not.toHaveBeenCalled();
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
      const { props, change } = renderModal({ ...actions, exportConflict });
      const question = screen.getByRole('alert');
      expect(question.textContent).toContain(loc.settings.transcodeTargetExistsTitle);
      return { actions, props, change, dialog: within(question) };
    }

    it('names both files and lets the user replace, keep both or cancel', () => {
      const { actions, props, change, dialog } = renderConflict(true);
      expect(dialog.getByText(/song\.opus.*song \(2\)\.opus/)).toBeTruthy();

      fireEvent.click(dialog.getByRole('button', { name: loc.settings.transcodeReplaceFile }));
      expect(actions.handleReplaceExportTarget).toHaveBeenCalledTimes(1);
      fireEvent.click(dialog.getByRole('button', { name: loc.settings.transcodeKeepBoth }));
      expect(actions.handleKeepBothExports).toHaveBeenCalledTimes(1);

      // Escape takes back the question, not the dialog; the export button has the focus again.
      fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
      expect(actions.dismissExportConflict).toHaveBeenCalledTimes(1);
      expect(props.onClose).not.toHaveBeenCalled();
      change({ exportConflict: null });
      expect(document.activeElement).toBe(screen.getByRole('button', { name: loc.settings.exportOpus }));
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
