import type { QueueItem } from '../types/queue';

export const CURATED_RADIO_COVERS_COMMIT = '482b5b6';
const JSDELIVR_RADIO_COVERS_BASE =
  `https://cdn.jsdelivr.net/gh/Das-Letzte-Kemonomimi/Aura-Lune@${CURATED_RADIO_COVERS_COMMIT}/public/radio-covers`;

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  genre: string;
  description?: string;
  homepage?: string;
  coverUrl?: string;
  discordCoverUrl?: string;
}

export const FEATURED_RADIO_STATIONS: RadioStation[] = [
  {
    id: 'listen-moe-jpop',
    name: 'LISTEN.moe J-Pop',
    url: 'https://listen.moe/stream',
    genre: 'J-Pop / Anime',
    description: 'Popular community radio streaming anime, gaming, and Japanese pop in lossless Opus/AAC.',
    homepage: 'https://listen.moe',
    coverUrl: '/radio-covers/radio-moe-jpop.png',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/radio-moe-jpop.png`,
  },
  {
    id: 'gensokyo-radio',
    name: 'Gensokyo Radio',
    url: 'https://stream.gensokyoradio.net/1/',
    genre: 'Touhou Project / Doujin',
    description: '24/7 licensed Touhou Project doujin music and game arrangement broadcasts.',
    homepage: 'https://gensokyoradio.net',
    coverUrl: '/radio-covers/gensokyo-radio.jpg',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/gensokyo-radio.jpg`,
  },
  {
    id: 'listen-moe-kpop',
    name: 'LISTEN.moe K-Pop',
    url: 'https://listen.moe/kpop/stream',
    genre: 'K-Pop / OST',
    description: 'Korean pop, K-drama soundtracks, and fresh music straight from Seoul.',
    homepage: 'https://listen.moe',
    coverUrl: '/radio-covers/radio-moe-kpop.png',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/radio-moe-kpop.png`,
  },
  {
    id: 'nightwave-plaza',
    name: 'Nightwave Plaza',
    url: 'https://radio.plaza.one/mp3',
    genre: 'Vaporwave / Future Funk / CityPop',
    description: 'Nostalgic 80s/90s vibes, anime aesthetics, future funk, and vaporwave.',
    homepage: 'https://plaza.one',
    coverUrl: '/radio-covers/nightwave-plaza.jpg',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/nightwave-plaza.jpg`,
  },
  {
    id: 'animenfo-radio',
    name: 'AnimeNfo Radio',
    url: 'https://stream.zeno.fm/xwa8ckz7mzzuv',
    genre: 'Anime OST / Classics',
    description: 'Classic and modern anime openings, endings, and Japanese animation soundtracks.',
    homepage: 'https://animenfo.com',
    coverUrl: '/radio-covers/animenfo-radio.png',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/animenfo-radio.png`,
  },
  {
    id: 'lofi-girl',
    name: 'Lofi Beats Radio',
    url: 'https://stream.zeno.fm/f3wvbbqmdg8uv',
    genre: 'Lofi / Chill / Study',
    description: 'Soothing lofi beats and chill hip-hop for studying, coding, and relaxing.',
    homepage: 'https://lofigirl.com',
    coverUrl: '/radio-covers/lofiebeats-radio.jpg',
    discordCoverUrl: `${JSDELIVR_RADIO_COVERS_BASE}/lofiebeats-radio.jpg`,
  },
];

/** Returns true when `uri` looks like an HTTP(S) live radio stream URL. */
export const isStreamUri = (uri: string | null | undefined): boolean =>
  Boolean(uri && /^https?:\/\//i.test(uri.trim()));

/** Whether a queue item is an internet radio station. Song radio queues saved by older versions hold library tracks under `radio-` ids too. */
export const isRadioStationItem = (item: Pick<QueueItem, 'id' | 'track_id'> | null | undefined): boolean =>
  Boolean(item && item.track_id == null && item.id.startsWith('radio-'));

/**
 * `currentRadioStation` is UI state that is set when a station is started but is
 * never cleared when something else starts playing (library track, stem project, ...).
 * It only counts as "active" while the engine is not playing a local file: if the
 * engine reports a non-stream URI, the stored station is stale and must be ignored.
 * While the engine has not reported any track yet (station just started), it is kept.
 */
export function resolveActiveRadioStation<T>(
  station: T | null | undefined,
  engineUri: string | null | undefined,
): T | null {
  if (!station) return null;
  if (engineUri && !isStreamUri(engineUri)) return null;
  return station;
}
