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
});
