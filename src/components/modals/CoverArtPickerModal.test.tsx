import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invokeMock } from '../../test/ipcMock';
import { CoverArtPickerModal } from './CoverArtPickerModal';

describe('CoverArtPickerModal', () => {
  afterEach(() => {
    cleanup();
  });

  it('orders candidates by match_score, marks the top confident hit as best match, and dims weak ones', async () => {
    invokeMock.mockResolvedValueOnce([
      {
        source: 'Deezer (1000px)',
        title: 'Unrelated Compilation',
        artist: 'Someone Else',
        thumbnail_url: 'https://cdn.example/weak-thumb.jpg',
        full_url: 'https://cdn.example/weak.jpg',
        width: 1000,
        height: 1000,
        match_score: 25,
      },
      {
        source: 'Cover Art Archive',
        title: 'ef - a tale of memories. Original Soundtrack',
        artist: 'TENMON',
        thumbnail_url: 'https://cdn.example/best-thumb.jpg',
        full_url: 'https://cdn.example/best.jpg',
        match_score: 95,
      },
    ]);

    render(
      <CoverArtPickerModal
        onClose={vi.fn()}
        albumId={1}
        initialAlbum="ef - a tale of memories. ORIGINAL SOUNDTRACK"
        initialArtist="TENMON & Eiichiro Yanagi"
        trackId={null}
        onCoverApplied={vi.fn()}
        currentLang="en"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Best match')).toBeTruthy();
    });

    const titles = screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent);
    expect(titles).toEqual([
      'ef - a tale of memories. Original Soundtrack',
      'Unrelated Compilation',
    ]);

    const weakCard = screen.getByText('Unrelated Compilation').closest('div[class*="opacity-65"]');
    expect(weakCard).toBeTruthy();
  });

  const candidate = (title: string) => ({
    source: 'Deezer (1000px)',
    title,
    artist: 'Someone',
    thumbnail_url: 'https://cdn.example/thumb.jpg',
    full_url: `https://cdn.example/${encodeURIComponent(title)}.jpg`,
    match_score: 95,
  });

  const picker = (albumId: number, album: string) => (
    <CoverArtPickerModal
      onClose={vi.fn()}
      albumId={albumId}
      initialAlbum={album}
      initialArtist="Someone"
      trackId={null}
      onCoverApplied={vi.fn()}
      currentLang="en"
    />
  );

  it('shows the results of the latest search when an older one answers last', async () => {
    let answerFirst: (results: unknown) => void = () => {};
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerFirst = resolve;
        }),
    );
    invokeMock.mockResolvedValueOnce([candidate('Cover of the second album')]);

    const { rerender } = render(picker(10, 'First'));
    rerender(picker(11, 'Second'));
    await screen.findByText('Cover of the second album');
    await act(async () => answerFirst([candidate('Cover of the first album')]));

    expect(screen.getByText('Cover of the second album')).toBeTruthy();
    expect(screen.queryByText('Cover of the first album')).toBeNull();
  });

  it('forgets the oldest of more than fifty remembered searches', async () => {
    invokeMock.mockImplementation(async (_command: string, args?: unknown) => [
      candidate((args as { album: string }).album),
    ]);
    const { rerender } = render(picker(100, 'Kept 0'));
    await screen.findByRole('heading', { name: 'Kept 0' });
    for (let i = 1; i <= 50; i += 1) {
      rerender(picker(100 + i, `Kept ${i}`));
      await screen.findByRole('heading', { name: `Kept ${i}` });
    }
    invokeMock.mockClear();

    rerender(picker(102, 'Kept 2'));
    await screen.findByRole('heading', { name: 'Kept 2' });
    expect(invokeMock).not.toHaveBeenCalled();

    rerender(picker(100, 'Kept 0'));
    await screen.findByRole('heading', { name: 'Kept 0' });
    expect(invokeMock).toHaveBeenCalledTimes(1);
  });

  it('says that a cover could not be applied or uploaded while results are listed', async () => {
    let failing = true;
    invokeMock.mockImplementation(async (command: string) => {
      if (command === 'search_cover_candidates') return [candidate('Found cover')];
      if (command === 'pick_image_file') return '/pictures/cover.png';
      if (failing) throw new Error('disk full');
      return new Promise(() => {});
    });
    render(picker(200, 'Errors'));
    await screen.findByText('Found cover');

    fireEvent.click(screen.getByRole('button', { name: 'Choose from disk' }));
    expect((await screen.findByRole('alert')).textContent).toContain('disk full');

    fireEvent.click(screen.getByRole('button', { name: 'Apply Cover' }));
    expect(screen.queryByRole('alert')).toBeNull();
    expect((await screen.findByRole('alert')).textContent).toContain('disk full');
    expect(screen.getAllByText(/disk full/)).toHaveLength(1);
    expect(screen.getByText('Found cover')).toBeTruthy();

    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('shows the relaxed-search hint when no candidates are returned', async () => {
    invokeMock.mockResolvedValueOnce([]);

    render(
      <CoverArtPickerModal
        onClose={vi.fn()}
        albumId={2}
        initialAlbum="Unknown Release XYZ"
        initialArtist="Unknown"
        trackId={null}
        onCoverApplied={vi.fn()}
        currentLang="en"
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('No high-resolution covers found.')).toBeTruthy();
      expect(screen.getByText(/relaxes the artist and title/i)).toBeTruthy();
    });
  });
});
