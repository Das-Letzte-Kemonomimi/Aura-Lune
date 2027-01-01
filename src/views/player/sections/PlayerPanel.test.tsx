// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { PlayerPanel } from './PlayerPanel';
import { DEFAULT_PLAYBACK_STATUS } from '../../../types/player';
import { getTranslations } from '../../../i18n';

vi.mock('../../../components/player/LyricsView', () => ({ LyricsView: () => <p>words</p> }));
vi.mock('./PlayerQueuePanel', () => ({ PlayerQueuePanel: () => <p>songs</p> }));

afterEach(cleanup);

type PlayerPanelProps = ComponentProps<typeof PlayerPanel>;

const loc = getTranslations('en');

const makeProps = (overrides: Partial<PlayerPanelProps> = {}) =>
  ({
    loc,
    language: 'en',
    status: DEFAULT_PLAYBACK_STATUS,
    playerTab: 'queue',
    setPlayerTab: vi.fn(),
    effectiveDisplayTitle: 'Title',
    effectiveDisplayArtist: 'Artist',
    filePath: null,
    handleSeek: vi.fn(),
    handleToggleStopAfterCurrent: vi.fn(),
    showDesktopLyrics: false,
    onToggleDesktopLyrics: vi.fn(),
    ...overrides,
  }) as unknown as PlayerPanelProps;

describe('PlayerPanel', () => {
  it('switches tabs by click and with the arrow keys', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerPanel {...props} />);
    expect(screen.getByRole('tabpanel', { name: loc.nav.queue }).textContent).toBe('songs');

    fireEvent.click(screen.getByRole('tab', { name: loc.nav.lyrics }));
    fireEvent.keyDown(screen.getByRole('tab', { name: loc.nav.queue }), { key: 'ArrowRight' });
    expect(props.setPlayerTab).toHaveBeenNthCalledWith(1, 'lyrics');
    expect(props.setPlayerTab).toHaveBeenNthCalledWith(2, 'lyrics');

    rerender(<PlayerPanel {...props} playerTab="lyrics" />);
    expect(screen.getByRole('tabpanel', { name: loc.nav.lyrics }).textContent).toBe('words');
  });

  it('keeps stop-after with the queue and the desktop lyrics with the lyrics', () => {
    const props = makeProps();
    const { rerender } = render(<PlayerPanel {...props} />);
    fireEvent.click(screen.getByRole('button', { name: loc.queue.stopAfterTrack, pressed: false }));
    expect(props.handleToggleStopAfterCurrent).toHaveBeenCalledTimes(1);

    rerender(<PlayerPanel {...props} playerTab="lyrics" showDesktopLyrics />);
    fireEvent.click(screen.getByRole('button', { name: loc.nav.desktopLrc, pressed: true }));
    expect(props.onToggleDesktopLyrics).toHaveBeenCalledTimes(1);
  });
});
