import React from 'react';
import {
  Radio,
  Wifi,
  Play,
  Square,
  Plus,
  Trash2,
  ExternalLink,
  Sparkles,
  Music2,
  Headphones,
  Sliders,
} from '../../components/ui/icons';
import { openExternalUrl } from '../../api/ipc';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { Badge, Button, Card, EmptyState, IconButton, PageHeader, SectionHeader } from '../../components/ui';
import { CoverLoadingOverlay } from '../../components/player/CoverLoadingOverlay';
import { usePreloadedCover } from '../../hooks/usePreloadedCover';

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

const FEATURED_RADIO_STATIONS: RadioStation[] = [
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

interface RadioViewProps {
  currentLang: Language;
  currentStation: RadioStation | null;
  isPlaying: boolean;
  liveStreamTitle?: string | null;
  liveStreamCoverUrl?: string | null;
  customStations: RadioStation[];
  onPlayStation: (station: RadioStation) => void;
  onStop: () => void;
  onOpenAddModal: () => void;
  onDeleteCustomStation: (id: string) => void;
}

type Loc = ReturnType<typeof getTranslations>;

const STATION_DESC_KEYS: Record<string, keyof Loc['radio']> = {
  'listen-moe-jpop': 'stationDescListenMoeJpop',
  'gensokyo-radio': 'stationDescGensokyo',
  'listen-moe-kpop': 'stationDescListenMoeKpop',
  'nightwave-plaza': 'stationDescNightwavePlaza',
  'animenfo-radio': 'stationDescAnimenfo',
  'lofi-girl': 'stationDescLofiGirl',
};

/** Translated description of a featured station, or its built-in English text. */
function stationDescription(loc: Loc, station: RadioStation): string {
  const key = STATION_DESC_KEYS[station.id];
  return (key && loc.radio[key]) || station.description || '';
}

/** Four bouncing bars shown while a stream plays. */
function LiveBars() {
  return (
    <div className="flex h-4.5 items-end gap-1" aria-hidden="true">
      <span className="h-full w-1 origin-bottom rounded-xs bg-accent-pink motion-safe:animate-eq-bar [animation-duration:0.8s]" />
      <span className="h-3/5 w-1 origin-bottom rounded-xs bg-accent-pink motion-safe:animate-eq-bar [animation-duration:0.6s] [animation-delay:0.2s]" />
      <span className="h-4/5 w-1 origin-bottom rounded-xs bg-accent-pink motion-safe:animate-eq-bar [animation-duration:0.7s] [animation-delay:0.4s]" />
      <span className="h-2/5 w-1 origin-bottom rounded-xs bg-accent-pink motion-safe:animate-eq-bar [animation-duration:0.9s] [animation-delay:0.1s]" />
    </div>
  );
}

/** Play button of a stopped station, Stop button of the playing one. */
function PlayStopButton({ playing, onPlay, onStop, loc, size }: {
  playing: boolean;
  onPlay: () => void;
  onStop: () => void;
  loc: Loc;
  size?: 'md' | 'lg';
}) {
  return playing ? (
    <Button variant="danger" size={size} onClick={onStop}>
      <Square size={14} /> {loc.player.stop}
    </Button>
  ) : (
    <Button variant="primary" size={size} onClick={onPlay}>
      <Play size={14} /> {loc.player.play}
    </Button>
  );
}

interface StationCardProps {
  station: RadioStation;
  playing: boolean;
  /** Accent of the card while its station plays, and of its genre badge. */
  tone: 'pink' | 'cyan';
  title: React.ReactNode;
  body: React.ReactNode;
  /** Left side of the card's footer (website link, delete button). */
  footerStart: React.ReactNode;
  onPlay: () => void;
  onStop: () => void;
  loc: Loc;
}

/** One featured or custom station. */
function StationCard({ station, playing, tone, title, body, footerStart, onPlay, onStop, loc }: StationCardProps) {
  return (
    <Card highlight={playing && tone} padding="none" className="flex flex-col justify-between gap-3 rounded-2xl px-5 py-4.5">
      <div>
        <div className="flex items-start gap-3.5">
          <div
            className={cn(
              'flex size-15 shrink-0 items-center justify-center overflow-hidden rounded-xl border bg-black/35',
              playing
                ? (tone === 'pink' ? 'border-accent-pink/75' : 'border-accent-cyan/75')
                : 'border-line',
            )}
          >
            {station.coverUrl ? (
              <img
                src={station.coverUrl}
                alt={station.name}
                className="size-full object-cover"
                loading="lazy"
              />
            ) : (
              <Radio size={22} className={playing ? 'text-accent-cyan' : 'text-fg-muted'} />
            )}
          </div>
          <div className="min-w-0 flex-1">
            {title}
            {/* Own line under the title: a long genre ("Vaporwave / Future Funk / CityPop") must never push past the card. */}
            <Badge tone={tone === 'pink' ? 'purple' : 'cyan'} className="mt-1.5 max-w-full whitespace-normal wrap-break-word">
              {station.genre}
            </Badge>
          </div>
        </div>
        {body}
      </div>
      <div className="flex items-center justify-between border-t border-line pt-2.5">
        {footerStart}
        <PlayStopButton playing={playing} onPlay={onPlay} onStop={onStop} loc={loc} />
      </div>
    </Card>
  );
}

export const RadioView: React.FC<RadioViewProps> = ({
  currentLang,
  currentStation,
  isPlaying,
  liveStreamTitle,
  liveStreamCoverUrl,
  customStations,
  onPlayStation,
  onStop,
  onOpenAddModal,
  onDeleteCustomStation,
}) => {
  const loc = getTranslations(currentLang);
  const isStationPlaying = (station: RadioStation) => currentStation?.url === station.url && isPlaying;
  const rawHeroCoverUrl = currentStation ? (liveStreamCoverUrl || currentStation.coverUrl || null) : null;
  const { coverUrl: heroCoverUrl, isLoading: isHeroCoverLoading } = usePreloadedCover({
    targetUrl: rawHeroCoverUrl,
    fallbackUrl: currentStation?.coverUrl ?? null,
    contextKey: currentStation?.url ?? null,
  });
  const addButton = (
    <Button variant="primary" onClick={onOpenAddModal}>
      <Plus size={16} /> {loc.radio.addCustomStation}
    </Button>
  );

  return (
    <div className="flex flex-col gap-5 pb-6 motion-safe:animate-fade-in">
      {/* Radio tab header */}
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Radio size={20} />}
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              {loc.radio.title}
              <Badge tone="pink">
                <Wifi size={12} /> Live ICY / PipeWire
              </Badge>
            </span>
          }
          description={loc.radio.subtitle}
          actions={addButton}
        />
      </Card>

      {/* Currently playing stream (live status hero card) */}
      {currentStation && (
        <Card highlight="pink" padding="none" className="flex flex-wrap items-center justify-between gap-4 rounded-2xl px-6 py-5">
          <div className="flex items-center gap-4">
            <div
              className={cn(
                'relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-accent-pink',
                isPlaying ? 'bg-accent-pink/25' : 'bg-white/8',
              )}
            >
              {heroCoverUrl ? (
                <>
                  <img
                    src={heroCoverUrl}
                    alt={currentStation.name}
                    className="size-full object-cover"
                  />
                  {isPlaying && (
                    <div className="absolute right-1 bottom-1 rounded-md bg-black/75 px-1.5 py-0.5 backdrop-blur-xs">
                      <LiveBars />
                    </div>
                  )}
                </>
              ) : isPlaying ? (
                <LiveBars />
              ) : (
                <Radio size={22} className="text-fg-muted" />
              )}
              <CoverLoadingOverlay
                isLoading={isHeroCoverLoading}
                size="md"
                label={loc.radio.loadingCover}
              />
            </div>

            <div>
              <div className="flex items-center gap-2.5">
                <span className="label-caps text-accent-pink">
                  {isPlaying ? loc.radio.liveBroadcast : loc.radio.stopped}
                </span>
                <Badge>{currentStation.genre}</Badge>
              </div>
              <h3 className="mt-1 text-xl font-bold text-fg">{currentStation.name}</h3>
              <p
                className={cn(
                  'mt-1 flex items-center gap-1.5 text-sm',
                  liveStreamTitle ? 'font-semibold text-accent-cyan' : 'text-fg-muted',
                )}
              >
                <Music2 size={14} />
                {liveStreamTitle || loc.radio.nowPlayingLive}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Badge tone="cyan" size="sm" title="PipeWire DSP Real-Time">
              <Sliders size={14} /> DSP Real-Time
            </Badge>
            <PlayStopButton
              size="lg"
              playing={isPlaying}
              onPlay={() => onPlayStation(currentStation)}
              onStop={onStop}
              loc={loc}
            />
          </div>
        </Card>
      )}

      {/* Section: recommended stations */}
      <section>
        <SectionHeader
          className="mb-3.5"
          icon={<Sparkles size={16} />}
          title={`${loc.radio.featuredStations} (${FEATURED_RADIO_STATIONS.length})`}
        />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FEATURED_RADIO_STATIONS.map((station) => {
            const playing = isStationPlaying(station);
            return (
              <StationCard
                key={station.id}
                station={station}
                playing={playing}
                tone="pink"
                loc={loc}
                onPlay={() => onPlayStation(station)}
                onStop={onStop}
                title={
                  <div className="flex items-center gap-2">
                    <Headphones size={18} className={playing ? 'text-accent-pink' : 'text-accent-purple'} />
                    <h4 className="truncate text-base font-bold text-fg">{station.name}</h4>
                  </div>
                }
                body={<p className="mt-2.5 text-ui leading-snug text-fg-secondary">{stationDescription(loc, station)}</p>}
                footerStart={
                  station.homepage ? (
                    <button
                      type="button"
                      onClick={() => {
                        openExternalUrl(station.homepage!).catch(() => {});
                      }}
                      className="flex cursor-pointer items-center gap-1 text-xs text-fg-muted transition-colors hover:text-accent-cyan focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-cyan"
                    >
                      <ExternalLink size={12} />
                      {loc.radio.website}
                    </button>
                  ) : <div />
                }
              />
            );
          })}
        </div>
      </section>

      {/* Section: custom stations */}
      <section className="mt-2.5">
        <Card variant="panel" padding="sm" className="mb-3.5">
          <SectionHeader
            icon={<Radio size={16} />}
            tone="cyan"
            title={`${loc.radio.customStations} (${customStations.length})`}
          />
        </Card>

        {customStations.length === 0 ? (
          <Card className="border-dashed">
            <EmptyState
              icon={<Radio size={22} />}
              title={loc.radio.noCustomStations}
              description={loc.radio.supportedStreamsHint}
              action={
                <Button variant="tinted" tone="cyan" onClick={onOpenAddModal}>
                  <Plus size={16} /> {loc.radio.addCustomStation}
                </Button>
              }
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {customStations.map((station) => (
              <StationCard
                key={station.id}
                station={station}
                playing={isStationPlaying(station)}
                tone="cyan"
                loc={loc}
                onPlay={() => onPlayStation(station)}
                onStop={onStop}
                title={<h4 className="truncate text-base font-bold text-fg">{station.name}</h4>}
                body={
                  <p className="mt-2.5 truncate font-mono text-xs text-fg-muted" title={station.url}>
                    {station.url}
                  </p>
                }
                footerStart={
                  <IconButton
                    size="sm"
                    label={loc.radio.deleteStation}
                    onClick={() => onDeleteCustomStation(station.id)}
                    className="hover:text-accent-red"
                  >
                    <Trash2 size={16} />
                  </IconButton>
                }
              />
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
