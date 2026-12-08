import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { AlbumCard } from './AlbumCard';

describe('AlbumCard', () => {
  afterEach(cleanup);

  it('opens from the title button and plays from its own button without opening', () => {
    const onOpen = vi.fn();
    const onPlay = vi.fn();
    render(
      <AlbumCard title="Tidal" fallbackIcon={<span />} onOpen={onOpen} onPlay={onPlay} playLabel="Play: Tidal" />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Play: Tidal' }));
    expect(onPlay).toHaveBeenCalledOnce();
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Tidal' }));
    expect(onOpen).toHaveBeenCalledOnce();
  });
});
