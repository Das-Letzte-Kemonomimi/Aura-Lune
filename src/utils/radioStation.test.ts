// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  isStreamUri,
  resolveActiveRadioStation,
  resolveRestoredRadioStation,
  serializeRadioStationForSession,
} from './radioStation';

const station = { name: 'Anime FM', url: 'http://stream.radio.fm/live', genre: 'J-Pop' };

describe('resolveActiveRadioStation', () => {
  it('returns null when no station is stored', () => {
    expect(resolveActiveRadioStation(null, 'http://x')).toBeNull();
  });

  it('keeps the station while a stream is playing', () => {
    expect(resolveActiveRadioStation(station, 'http://stream.radio.fm/live')).toBe(station);
    expect(resolveActiveRadioStation(station, 'https://other.example/stream')).toBe(station);
  });

  it('keeps the station before the engine reports a track (just started)', () => {
    expect(resolveActiveRadioStation(station, undefined)).toBe(station);
    expect(resolveActiveRadioStation(station, null)).toBe(station);
  });

  it('drops the stale station once a local file or stem project plays', () => {
    expect(resolveActiveRadioStation(station, '/music/song.flac')).toBeNull();
    expect(resolveActiveRadioStation(station, 'file:///music/song.flac')).toBeNull();
  });
});

describe('resolveRestoredRadioStation', () => {
  it('detects HTTP(S) stream URIs', () => {
    expect(isStreamUri('https://listen.moe/stream')).toBe(true);
    expect(isStreamUri('http://stream.radio.fm/live')).toBe(true);
    expect(isStreamUri('/music/song.flac')).toBe(false);
    expect(isStreamUri(null)).toBe(false);
  });

  it('restores a saved featured station and enriches catalog defaults', () => {
    const restored = resolveRestoredRadioStation({
      savedStation: { id: 'nightwave-plaza', name: 'Nightwave Plaza', url: 'https://radio.plaza.one/mp3' },
      streamUri: 'https://radio.plaza.one/mp3',
    });
    expect(restored).toEqual(
      expect.objectContaining({
        id: 'nightwave-plaza',
        name: 'Nightwave Plaza',
        url: 'https://radio.plaza.one/mp3',
        coverUrl: '/radio-covers/nightwave-plaza.jpg',
        genre: 'Vaporwave / Future Funk / CityPop',
      }),
    );
  });

  it('matches custom station covers when savedStation metadata is absent', () => {
    const custom = {
      id: 'custom_99',
      name: 'My Anime Stream',
      url: 'https://example.org/radio.mp3',
      genre: 'Anison',
      coverUrl: 'auralune-media://localhost/radio-cover/abc.png',
    };
    const restored = resolveRestoredRadioStation({
      streamUri: 'https://example.org/radio.mp3',
      fallbackTitle: 'Some Song - Live',
      customStations: [custom],
    });
    expect(restored).toEqual(custom);
  });

  it('serializes only session-safe station fields', () => {
    const serialized = serializeRadioStationForSession({
      id: 'custom_1',
      name: 'Stream',
      url: 'https://example.org/live',
      genre: 'J-Pop',
      description: 'Omit transient description',
      coverUrl: 'auralune-media://localhost/radio-cover/def.png',
    });
    expect(serialized).toEqual({
      id: 'custom_1',
      name: 'Stream',
      url: 'https://example.org/live',
      genre: 'J-Pop',
      coverUrl: 'auralune-media://localhost/radio-cover/def.png',
    });
  });
});
