// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import en from '../../../../locales/en.json';
import type { Translations } from '../../../../i18n';
import { QueueRowContextMenu, type QueueRowMenuTarget } from './QueueRowContextMenu';

const loc = en as unknown as Translations;

function makeTarget(uri: string): QueueRowMenuTarget {
  return {
    item: {
      id: 'q1',
      track_id: null,
      uri,
      title: 'Test Song',
      artist: 'Test Artist',
      album: null,
      duration_ms: 180000,
    },
    originalIdx: 0,
    meta: {
      track: undefined,
      album: null,
      albumTitle: null,
      cover: null,
      format: 'YT - OPUS',
      sampleRate: undefined,
      bitDepth: undefined,
    },
    anchorRect: { top: 20, bottom: 50, left: 20, right: 200 },
  };
}

describe('QueueRowContextMenu', () => {
  afterEach(() => {
    cleanup();
  });

  it('hides local folder and cover matching actions for remote provider URIs', () => {
    render(
      <QueueRowContextMenu
        loc={loc}
        target={makeTarget('auralune-provider://youtube/track/abc123')}
        totalCount={1}
        position={0}
        isCurrent
        isAlreadyNext={false}
        onClose={vi.fn()}
        onPlayIndex={vi.fn()}
        onPlayNext={vi.fn()}
        onMoveItem={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenStats={vi.fn()}
        onAddToPlaylist={vi.fn()}
        onMatchCover={vi.fn()}
        onOpenFolder={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.queryByText(loc.covers.matchCoverTitle)).toBeNull();
    expect(screen.queryByText(loc.queue.openContainingFolder)).toBeNull();
    expect(screen.getByText(loc.queue.remove)).toBeTruthy();
  });

  it('shows local folder and cover matching actions for local file URIs', () => {
    render(
      <QueueRowContextMenu
        loc={loc}
        target={makeTarget('file:///music/test.flac')}
        totalCount={1}
        position={0}
        isCurrent
        isAlreadyNext={false}
        onClose={vi.fn()}
        onPlayIndex={vi.fn()}
        onPlayNext={vi.fn()}
        onMoveItem={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenStats={vi.fn()}
        onAddToPlaylist={vi.fn()}
        onMatchCover={vi.fn()}
        onOpenFolder={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.getByText(loc.covers.matchCoverTitle)).toBeTruthy();
    expect(screen.getByText(loc.queue.openContainingFolder)).toBeTruthy();
  });

  it('hides cover matching for a song without an album, but not its folder', () => {
    const target = makeTarget('file:///music/test.m4a');
    target.meta.album = { id: 4, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true };
    render(
      <QueueRowContextMenu
        loc={loc}
        target={target}
        totalCount={1}
        position={0}
        isCurrent
        isAlreadyNext={false}
        onClose={vi.fn()}
        onPlayIndex={vi.fn()}
        onPlayNext={vi.fn()}
        onMoveItem={vi.fn()}
        onOpenAlbum={vi.fn()}
        onOpenStats={vi.fn()}
        onAddToPlaylist={vi.fn()}
        onMatchCover={vi.fn()}
        onOpenFolder={vi.fn()}
        onRemove={vi.fn()}
      />,
    );

    expect(screen.queryByText(loc.covers.matchCoverTitle)).toBeNull();
    expect(screen.getByText(loc.queue.openContainingFolder)).toBeTruthy();
  });
});
