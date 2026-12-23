import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CoverArtStage } from './CoverArtStage';

afterEach(cleanup);

describe('CoverArtStage', () => {
  it('renders deck badge and loading indicator', () => {
    render(
      <CoverArtStage
        isPlaying={false}
        isLoading
        loadingLabel="Loading cover..."
        badgeLabel="HI-RES AUDIO"
      />,
    );

    expect(screen.getByText('HI-RES AUDIO')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading cover...' })).toBeTruthy();
  });

  it('plays or pauses on a click', () => {
    const onTogglePlayPause = vi.fn();
    render(<CoverArtStage isPlaying playPauseLabel="Pause • Singer - Song" onTogglePlayPause={onTogglePlayPause} />);

    fireEvent.click(screen.getByRole('button', { name: 'Pause • Singer - Song' }));
    expect(onTogglePlayPause).toHaveBeenCalledOnce();
  });
});
