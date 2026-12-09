import { describe, it, expect } from 'vitest';
import {
  coverUrlWithSize,
  isBackgroundMediaPath,
  isVideoBackgroundRef,
  normalizeLocalFilePathInput,
} from './mediaUrl';

describe('coverUrlWithSize', () => {
  it('rewrites size query param on auralune-media cover URLs', () => {
    expect(
      coverUrlWithSize('auralune-media://localhost/cover/album/42?s=256&v=abc123', 768),
    ).toBe('auralune-media://localhost/cover/album/42?s=768&v=abc123');

    expect(
      coverUrlWithSize('auralune-media://localhost/cover/track/9?s=768&v=xyz', 256),
    ).toBe('auralune-media://localhost/cover/track/9?s=256&v=xyz');
  });

  it('passes external, data, and nullish values through unchanged', () => {
    expect(coverUrlWithSize(null, 768)).toBeNull();
    expect(coverUrlWithSize(undefined, 768)).toBeNull();
    expect(coverUrlWithSize('https://coverartarchive.org/release/1/front-500', 768)).toBe(
      'https://coverartarchive.org/release/1/front-500',
    );
    expect(coverUrlWithSize('data:image/png;base64,AAA', 768)).toBe(
      'data:image/png;base64,AAA',
    );
  });
});

describe('background media helpers', () => {
  it('detects video background refs including query strings and data URIs', () => {
    expect(isVideoBackgroundRef('auralune-media://localhost/bg/abc.mp4')).toBe(true);
    expect(isVideoBackgroundRef('auralune-media://localhost/bg/abc.WEBM?v=1')).toBe(true);
    expect(isVideoBackgroundRef('data:video/mp4;base64,AAAA')).toBe(true);
    expect(isVideoBackgroundRef('auralune-media://localhost/bg/abc.png')).toBe(false);
    expect(isVideoBackgroundRef(null)).toBe(false);
  });

  it('matches supported background file extensions', () => {
    expect(isBackgroundMediaPath('/home/user/Pictures/bg.PNG')).toBe(true);
    expect(isBackgroundMediaPath('/home/user/Videos/loop.webm')).toBe(true);
    expect(isBackgroundMediaPath('/home/user/Music/song.flac')).toBe(false);
  });

  it('normalizes quoted paths and file:// URIs', () => {
    expect(normalizeLocalFilePathInput('  "/home/user/my wall.png"  ')).toBe('/home/user/my wall.png');
    expect(normalizeLocalFilePathInput("'/home/user/wall.jpg'")).toBe('/home/user/wall.jpg');
    expect(normalizeLocalFilePathInput('file:///home/user/Anime%20Wall.webp')).toBe('/home/user/Anime Wall.webp');
  });

  it('returns a file:// path with a broken percent escape as it is instead of throwing', () => {
    expect(normalizeLocalFilePathInput('file:///home/user/100%.png')).toBe('/home/user/100%.png');
    expect(normalizeLocalFilePathInput('file:///home/user/bad%E0%A4%A.png')).toBe('/home/user/bad%E0%A4%A.png');
  });
});
