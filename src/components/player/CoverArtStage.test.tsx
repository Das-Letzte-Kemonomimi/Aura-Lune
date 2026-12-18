import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { CoverArtStage } from './CoverArtStage';

afterEach(cleanup);

describe('CoverArtStage', () => {
  it('renders deck badge and loading indicator', () => {
    render(
      <CoverArtStage
        variant="deck"
        isPlaying={false}
        isLoading
        loadingLabel="Loading cover..."
        badgeLabel="HI-RES AUDIO"
      />,
    );

    expect(screen.getByText('HI-RES AUDIO')).toBeTruthy();
    expect(screen.getByRole('status', { name: 'Loading cover...' })).toBeTruthy();
  });

  it('supports click-to-toggle playback and cover actions in cinema variant without nesting buttons', () => {
    const onTogglePlayPause = vi.fn();
    const onMatchCover = vi.fn();
    const onUploadCover = vi.fn();

    render(
      <CoverArtStage
        variant="cinema"
        isPlaying
        playPauseLabel="Pause • Singer - Song"
        onTogglePlayPause={onTogglePlayPause}
        onMatchCover={onMatchCover}
        onUploadCover={onUploadCover}
        matchCoverLabel="Match Cover"
        uploadCoverLabel="Upload Custom Cover"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Pause • Singer - Song' }));
    expect(onTogglePlayPause).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Match Cover' }));
    expect(onMatchCover).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Upload Custom Cover' }));
    expect(onUploadCover).toHaveBeenCalledOnce();
  });

  it('hides cinema cover action buttons on radio streams', () => {
    render(
      <CoverArtStage
        variant="cinema"
        isPlaying
        disableCoverActions
        onMatchCover={vi.fn()}
        onUploadCover={vi.fn()}
        matchCoverLabel="Match Cover"
        uploadCoverLabel="Upload Custom Cover"
      />,
    );

    expect(screen.queryByRole('button', { name: 'Match Cover' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload Custom Cover' })).toBeNull();
  });
});
