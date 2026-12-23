// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  basenameOf,
  defaultExportPath,
  dirnameOf,
  isPathUnder,
  joinPath,
  stripFileScheme,
} from './exportPaths';

describe('defaultExportPath', () => {
  it('puts the export next to the source with the new extension', () => {
    expect(defaultExportPath('/music/Album/song.flac', 'Opus', '/last')).toBe('/music/Album/song.opus');
  });

  it('handles Windows backslash and file:///C:/ paths', () => {
    expect(defaultExportPath('C:\\Music\\Album\\song.flac', 'Opus', '')).toBe('C:\\Music\\Album\\song.opus');
    expect(defaultExportPath('file:///C:/Music/My%20Song.flac', 'Wav', '')).toBe('C:/Music/My Song.wav');
    expect(defaultExportPath(null, 'Opus', 'C:\\Exports\\')).toBe('C:\\Exports\\converted.opus');
    expect(defaultExportPath('C:\\Music\\v1.2\\track', 'Opus', '')).toBe('C:\\Music\\v1.2\\track.opus');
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

describe('dirnameOf / basenameOf / joinPath / isPathUnder / stripFileScheme', () => {
  it('returns the folder of Unix and Windows paths', () => {
    expect(dirnameOf('/a/b/c.opus')).toBe('/a/b');
    expect(dirnameOf('/c.opus')).toBe('/');
    expect(dirnameOf('c.opus')).toBe('');
    expect(dirnameOf('C:\\Users\\Alice\\song.flac')).toBe('C:\\Users\\Alice');
    expect(dirnameOf('C:\\song.flac')).toBe('C:\\');
  });

  it('returns the basename of Unix and Windows paths', () => {
    expect(basenameOf('/a/b/c.opus')).toBe('c.opus');
    expect(basenameOf('C:\\Users\\Alice\\song.flac')).toBe('song.flac');
    expect(basenameOf('C:\\Users\\Alice\\')).toBe('Alice');
    expect(basenameOf('song.flac')).toBe('song.flac');
  });

  it('joins paths preserving the directory separator', () => {
    expect(joinPath('/home/alice/Downloads/', 'song.mp3')).toBe('/home/alice/Downloads/song.mp3');
    expect(joinPath('C:\\Users\\Alice\\Downloads', 'song.mp3')).toBe('C:\\Users\\Alice\\Downloads\\song.mp3');
    expect(joinPath('C:\\Users\\Alice\\Downloads\\', 'song.mp3')).toBe('C:\\Users\\Alice\\Downloads\\song.mp3');
  });

  it('checks folder containment across separators and Windows casing', () => {
    expect(isPathUnder('/home/me/Music/Anime', '/home/me/Music')).toBe(true);
    expect(isPathUnder('/home/me/Music2', '/home/me/Music')).toBe(false);
    expect(isPathUnder('c:\\users\\me\\music\\anime', 'C:\\Users\\me\\Music')).toBe(true);
    expect(isPathUnder('C:\\Users\\me\\Music\\', 'C:\\Users\\me\\Music')).toBe(true);
    expect(isPathUnder('C:\\Users\\me\\Music2', 'C:\\Users\\me\\Music')).toBe(false);
  });

  it('keeps an undecodable file:// path as it is and strips leading slash before Windows drive', () => {
    expect(stripFileScheme('file:///a/%E0%A4%A.flac')).toBe('/a/%E0%A4%A.flac');
    expect(stripFileScheme('file:///C:/Users/Alice/My%20Song.flac')).toBe('C:/Users/Alice/My Song.flac');
    expect(stripFileScheme('FILE://localhost/C:/Users/Alice/song.flac')).toBe('C:/Users/Alice/song.flac');
  });
});
