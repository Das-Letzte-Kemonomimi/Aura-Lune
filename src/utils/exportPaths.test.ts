import { describe, expect, it } from 'vitest';
import { defaultExportPath, dirnameOf, stripFileScheme } from './exportPaths';

describe('defaultExportPath', () => {
  it('puts the export next to the source with the new extension', () => {
    expect(defaultExportPath('/music/Album/song.flac', 'Opus', '/last')).toBe('/music/Album/song.opus');
  });

  it('reads a file:// source', () => {
    expect(defaultExportPath('file:///music/My%20Song.flac', 'Wav', '')).toBe('/music/My Song.wav');
  });

  it('never targets the source itself', () => {
    expect(defaultExportPath('/music/song.flac', 'Flac', '')).toBe('/music/song_converted.flac');
  });

  it('keeps a dot in a folder name out of the extension', () => {
    expect(defaultExportPath('/music/v1.2/track', 'Opus', '')).toBe('/music/v1.2/track.opus');
  });

  it('falls back to the folder used last', () => {
    expect(defaultExportPath(null, 'Opus', '/exports/')).toBe('/exports/converted.opus');
  });

  it('is empty when there is neither a source nor a last folder', () => {
    expect(defaultExportPath('', 'Opus', '')).toBe('');
  });
});

describe('dirnameOf / stripFileScheme', () => {
  it('returns the folder of a path', () => {
    expect(dirnameOf('/a/b/c.opus')).toBe('/a/b');
    expect(dirnameOf('/c.opus')).toBe('/');
    expect(dirnameOf('c.opus')).toBe('');
  });

  it('keeps an undecodable file:// path as it is', () => {
    expect(stripFileScheme('file:///a/%E0%A4%A.flac')).toBe('/a/%E0%A4%A.flac');
  });
});
