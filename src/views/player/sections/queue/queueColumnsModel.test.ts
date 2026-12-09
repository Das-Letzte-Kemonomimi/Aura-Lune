import { describe, expect, it } from 'vitest';
import {
  DEFAULT_QUEUE_TABLE,
  QUEUE_COLUMN_IDS,
  QUEUE_GUTTER_PX,
  migrateLegacyQueueColumns,
  parseQueueTableConfig,
  queueGridTemplate,
} from './queueColumnsModel';

describe('QUEUE_COLUMN_IDS', () => {
  it('offers the read-only library columns but not the interactive Plays and Rating', () => {
    expect(QUEUE_COLUMN_IDS).toContain('genre');
    expect(QUEUE_COLUMN_IDS).toContain('bpm');
    expect(QUEUE_COLUMN_IDS).not.toContain('plays');
    expect(QUEUE_COLUMN_IDS).not.toContain('rating');
  });
});

describe('migrateLegacyQueueColumns', () => {
  it('maps the default flags to the default table', () => {
    expect(migrateLegacyQueueColumns({})).toEqual(DEFAULT_QUEUE_TABLE);
  });

  it('maps each column flag to its column', () => {
    const cfg = migrateLegacyQueueColumns({
      showIndex: false,
      showArtist: false,
      showAlbum: false,
      showFormatBadge: false,
      showDuration: false,
      showPath: true,
    });
    expect(cfg.visible).toEqual(['title', 'path', 'actions']);
  });

  it('maps the cover and compact flags to the density options', () => {
    expect(migrateLegacyQueueColumns({ showCover: false, compactMode: true })).toMatchObject({
      showCovers: false,
      compact: true,
    });
  });
});

describe('parseQueueTableConfig', () => {
  it('reads the legacy boolean flags', () => {
    const cfg = parseQueueTableConfig(JSON.stringify({ showPath: true, showAlbum: false }));
    expect(cfg?.visible).toEqual(['index', 'title', 'artist', 'quality', 'duration', 'path', 'actions']);
  });

  it('reads the current format and keeps widths', () => {
    const cfg = parseQueueTableConfig(
      JSON.stringify({ visible: ['title', 'genre', 'actions'], widths: { genre: 150 }, compact: true, showCovers: false }),
    );
    expect(cfg).toEqual({ visible: ['title', 'genre', 'actions'], widths: { genre: 150 }, compact: true, showCovers: false });
  });

  it('drops columns the queue cannot show', () => {
    const cfg = parseQueueTableConfig(
      JSON.stringify({ visible: ['title', 'plays', 'rating', 'year', 'actions'], widths: { rating: 120, year: 70 } }),
    );
    expect(cfg?.visible).toEqual(['title', 'year', 'actions']);
    expect(cfg?.widths).toEqual({ year: 70 });
  });

  it('adds the required columns when they are missing', () => {
    expect(parseQueueTableConfig(JSON.stringify({ visible: ['artist'] }))?.visible).toEqual(['title', 'artist', 'actions']);
  });

  it('rejects values it does not understand', () => {
    expect(parseQueueTableConfig('[]')).toBeUndefined();
    expect(parseQueueTableConfig('"text"')).toBeUndefined();
    expect(parseQueueTableConfig('{}')).toBeUndefined();
    expect(() => parseQueueTableConfig('{not json')).toThrow();
  });
});

describe('queueGridTemplate', () => {
  it('puts the fixed gutter in front of the columns', () => {
    expect(queueGridTemplate(['title', 'duration', 'actions'], {})).toBe(
      `${QUEUE_GUTTER_PX}px minmax(200px,1fr) 72px 144px`,
    );
  });
});
