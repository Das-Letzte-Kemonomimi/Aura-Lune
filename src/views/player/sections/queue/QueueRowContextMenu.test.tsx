// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import en from '../../../../locales/en.json';
import { QueueRowContextMenu, type QueueRowMenuTarget } from './QueueRowContextMenu';

const loc = en;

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

function renderMenu(target: QueueRowMenuTarget) {
  render(
    <QueueRowContextMenu
      loc={loc}
      target={target}
      totalCount={1}
      position={0}
      isNextOrCurrent
      onClose={vi.fn()}
      onPlay={vi.fn()}
      onPlayNext={vi.fn()}
      onMoveTo={vi.fn()}
      onOpenAlbum={vi.fn()}
      onOpenStats={vi.fn()}
      onAddToPlaylist={vi.fn()}
      onMatchCover={vi.fn()}
      onOpenFolder={vi.fn()}
      onRemove={vi.fn()}
    />,
  );
}

describe('QueueRowContextMenu', () => {
  afterEach(cleanup);

  it('hides local folder and cover matching actions for remote provider URIs', () => {
    renderMenu(makeTarget('auralune-provider://youtube/track/abc123'));
    expect(screen.queryByText(loc.covers.matchCoverTitle)).toBeNull();
    expect(screen.queryByText(loc.queue.openContainingFolder)).toBeNull();
    expect(screen.getByText(loc.queue.remove)).toBeTruthy();
  });

  it('shows local folder and cover matching actions for local file URIs', () => {
    renderMenu(makeTarget('file:///music/test.flac'));
    expect(screen.getByText(loc.covers.matchCoverTitle)).toBeTruthy();
    expect(screen.getByText(loc.queue.openContainingFolder)).toBeTruthy();
  });

  it('hides cover matching for a song without an album, but not its folder', () => {
    const target = makeTarget('file:///music/test.m4a');
    target.meta.album = { id: 4, title: 'Unknown Album', album_artist: 'X', year: null, cover_path: null, is_placeholder: true };
    renderMenu(target);
    expect(screen.queryByText(loc.covers.matchCoverTitle)).toBeNull();
    expect(screen.getByText(loc.queue.openContainingFolder)).toBeTruthy();
  });
});
