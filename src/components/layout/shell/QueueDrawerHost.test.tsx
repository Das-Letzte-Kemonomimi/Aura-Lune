import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { getTranslations } from '../../../i18n';
import { TestAppContexts } from '../../../test/appContexts';
import { QueueDrawerHost } from './QueueDrawerHost';

afterEach(cleanup);

const loc = getTranslations('en');

describe('QueueDrawerHost', () => {
  it('shows and switches the Autoplay setting with the Auto-DJ button', () => {
    const handleToggleAutoplay = vi.fn();
    render(
      <TestAppContexts
        dsp={{ autoplayEnabled: true, handleToggleAutoplay }}
        modals={{ isQueueOpen: true }}
        playback={{ queue: { items: [], current_index: null } as never }}
      >
        <QueueDrawerHost />
      </TestAppContexts>,
    );
    const autoDj = screen.getByRole('button', { name: loc.queue.autoDj });
    expect(autoDj.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(autoDj);

    expect(handleToggleAutoplay).toHaveBeenCalledTimes(1);
  });

  it('closes for the save dialog, which would otherwise open over it', () => {
    const setIsQueueOpen = vi.fn();
    const setIsSaveQueueModalOpen = vi.fn();
    const item = { id: 'q1', track_id: 1, title: 'Song', artist: 'Artist', album: 'Album', uri: '/music/song.flac', duration_ms: 1000 };
    render(
      <TestAppContexts
        modals={{ isQueueOpen: true, setIsQueueOpen, setIsSaveQueueModalOpen }}
        playback={{ queue: { items: [item], current_index: null } as never }}
      >
        <QueueDrawerHost />
      </TestAppContexts>,
    );

    fireEvent.click(screen.getByRole('button', { name: loc.queue.saveAsPlaylist }));

    expect(setIsQueueOpen).toHaveBeenCalledWith(false);
    expect(setIsSaveQueueModalOpen).toHaveBeenCalledWith(true);
  });
});
