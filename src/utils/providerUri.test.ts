// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  buildProviderTrackUri,
  decodeProviderSegment,
  encodeProviderSegment,
  isProviderUri,
  parseProviderUri,
} from './providerUri';

describe('providerUri', () => {
  it('recognizes only auralune-provider:// URIs', () => {
    expect(isProviderUri('auralune-provider://youtube/track/abc123')).toBe(true);
    expect(isProviderUri('https://example.com/stream')).toBe(false);
    expect(isProviderUri('file:///music/song.flac')).toBe(false);
    expect(isProviderUri(null)).toBe(false);
    expect(isProviderUri(undefined)).toBe(false);
  });

  it('builds and parses provider track URIs including encoded special characters', () => {
    const uri = buildProviderTrackUri('navidrome', 'al/123?v=1#frag%20');
    expect(uri).toBe('auralune-provider://navidrome/track/al%2F123%3Fv%3D1%23frag%2520');
    expect(parseProviderUri(uri)).toEqual({
      providerId: 'navidrome',
      kind: 'track',
      externalId: 'al/123?v=1#frag%20',
    });
  });

  it('handles malformed percent encodings gracefully during decode', () => {
    expect(decodeProviderSegment('%E0%A4%A')).toBe('%E0%A4%A');
    expect(encodeProviderSegment('plain-id_1')).toBe('plain-id_1');
    expect(parseProviderUri('auralune-provider://youtube/broken')).toBeNull();
  });
});
