import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { PlaylistMosaicCover } from './PlaylistMosaicCover';
import type { AlbumRecord } from '../../types/library';

describe('PlaylistMosaicCover', () => {
  it('renders a gradient empty placeholder when 0 covers exist', () => {
    const { container } = render(<PlaylistMosaicCover coverUrls={[]} />);
    const frame = screen.getByTestId('playlist-mosaic-frame');
    expect(frame.getAttribute('data-cover-count')).toBe('0');
    expect(container.querySelectorAll('img')).toHaveLength(0);
  });

  it('renders a full-bleed single cover and upgrades to 768px when highRes is set', () => {
    const { container } = render(
      <PlaylistMosaicCover
        coverUrls={['auralune-media://localhost/cover/album/1?s=256&v=abc']}
        highRes
      />,
    );
    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute('src')).toBe('auralune-media://localhost/cover/album/1?s=768&v=abc');
  });

  it('renders 2, 3 (bento span), and 4 covers accurately inside one square frame', () => {
    const { container, rerender } = render(
      <PlaylistMosaicCover coverUrls={['/c1.jpg', '/c2.jpg']} />,
    );
    expect(container.querySelectorAll('img')).toHaveLength(2);

    rerender(<PlaylistMosaicCover coverUrls={['/c1.jpg', '/c2.jpg', '/c3.jpg']} />);
    const threeImgs = container.querySelectorAll('img');
    expect(threeImgs).toHaveLength(3);
    expect(threeImgs[0].className).toContain('row-span-2');

    rerender(<PlaylistMosaicCover coverUrls={['/c1.jpg', '/c2.jpg', '/c3.jpg', '/c4.jpg', '/c5.jpg']} />);
    expect(container.querySelectorAll('img')).toHaveLength(4);
  });

  it('prefers customCoverUrl over track covers and upgrades it when highRes is true', () => {
    const { container } = render(
      <PlaylistMosaicCover
        coverUrls={['/c1.jpg', '/c2.jpg']}
        customCoverUrl="auralune-media://localhost/playlist-cover/deadbeef.png"
        highRes
      />,
    );
    const imgs = container.querySelectorAll('img');
    expect(imgs).toHaveLength(1);
    expect(imgs[0].getAttribute('src')).toBe('auralune-media://localhost/playlist-cover/deadbeef.png');
  });

  it('prefers live albumsById artwork and deduplicates identical resolved URLs', () => {
    const albumsById = new Map<number, AlbumRecord>([
      [10, { id: 10, title: 'A', album_artist: 'X', year: null, cover_path: '/live-shared.jpg' }],
      [11, { id: 11, title: 'B', album_artist: 'Y', year: null, cover_path: '/live-shared.jpg' }],
      [12, { id: 12, title: 'C', album_artist: 'Z', year: null, cover_path: '/live-c.jpg' }],
    ]);
    const { container } = render(
      <PlaylistMosaicCover
        coverAlbumIds={[10, 11, 12]}
        coverUrls={['/stale-a.jpg', '/stale-b.jpg', '/stale-c.jpg']}
        albumsById={albumsById}
      />,
    );
    const imgs = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src'));
    expect(imgs).toEqual(['/live-shared.jpg', '/live-c.jpg']);
  });

  it('leaves out covers that cannot load', () => {
    const { container } = render(<PlaylistMosaicCover coverUrls={['/c1.jpg', '/c2.jpg']} />);
    const frame = container.querySelector('[data-testid="playlist-mosaic-frame"]')!;
    fireEvent.error(container.querySelector('img[src="/c1.jpg"]')!);
    expect(frame.getAttribute('data-cover-count')).toBe('1');
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/c2.jpg');
    fireEvent.error(container.querySelector('img')!);
    expect(frame.getAttribute('data-cover-count')).toBe('0');
  });

  it('fills the place of a cover that cannot load with the next one', () => {
    const { container } = render(<PlaylistMosaicCover coverUrls={['/c1.jpg', '/c2.jpg', '/c3.jpg', '/c4.jpg', '/c5.jpg']} />);
    fireEvent.error(container.querySelector('img[src="/c2.jpg"]')!);
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['/c1.jpg', '/c3.jpg', '/c4.jpg', '/c5.jpg']);
  });

  it('shows the last cover left in high resolution, and the icon when that fails too', () => {
    const url = (id: number, size: number) => `auralune-media://localhost/cover/track/${id}?s=${size}&v=1`;
    const { container } = render(<PlaylistMosaicCover coverUrls={[url(1, 256), url(2, 256)]} highRes />);
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')?.getAttribute('src')).toBe(url(2, 768));
    fireEvent.error(container.querySelector('img')!);
    expect(container.querySelector('img')).toBeNull();
  });

  it('keeps the own covers of songs from an album with different pictures', () => {
    const own = 'auralune-media://localhost/cover/track/1?s=256&v=1';
    const mixed: AlbumRecord = { id: 1, title: 'Mixed', album_artist: 'X', year: null, cover_path: '/new.jpg', mixed_covers: true };
    const { container } = render(
      <PlaylistMosaicCover coverUrls={[own, '/old.jpg']} coverAlbumIds={[1, 1]} albumsById={new Map([[1, mixed]])} />,
    );
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual([own, '/new.jpg']);
  });

  it('never shows one shared cover for the songs without an album', () => {
    const none: AlbumRecord = { id: 1, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: '/shared.jpg', is_placeholder: true };
    const { container } = render(
      <PlaylistMosaicCover coverUrls={['/own1.jpg', '/own2.jpg']} coverAlbumIds={[1, 1]} albumsById={new Map([[1, none]])} />,
    );
    expect([...container.querySelectorAll('img')].map((img) => img.getAttribute('src'))).toEqual(['/own1.jpg', '/own2.jpg']);
  });
});
