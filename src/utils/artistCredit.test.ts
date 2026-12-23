// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { pickPrimaryArtist } from './artistCredit';

const entry = (name: string, primary: number[], other: number[] = []) => ({
  id: name.length,
  name,
  primary_track_ids: primary,
  other_track_ids: other,
});

describe('pickPrimaryArtist', () => {
  it('picks the primary artist named first in the tag', () => {
    const index = [entry('Beta', [7]), entry('Alpha', [7])];
    expect(pickPrimaryArtist(index, 7, 'Alpha & Beta')).toBe('Alpha');
  });

  it('ignores artists credited only as a guest', () => {
    const index = [entry('Guest', [], [7]), entry('Host', [7])];
    expect(pickPrimaryArtist(index, 7, 'Host feat. Guest')).toBe('Host');
  });

  it('falls back to the tag when the index does not know the track', () => {
    expect(pickPrimaryArtist([], 7, 'Solo')).toBe('Solo');
  });
});
