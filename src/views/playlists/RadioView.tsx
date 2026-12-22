import { useState } from 'react';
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
import { errorMessage, openExternalUrl } from '../../api/ipc';
import type { Language } from '../../i18n';
import { getTranslations } from '../../i18n';
import { cn } from '../../utils/cn';
import { usePlatformCapabilities } from '../../utils/platform';
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, PageHeader, SectionHeader, ViewPage } from '../../components/ui';
import { CoverLoadingOverlay } from '../../components/player/CoverLoadingOverlay';
import { usePreloadedCover } from '../../hooks/usePreloadedCover';
import {
  CURATED_RADIO_COVERS_COMMIT,
  FEATURED_RADIO_STATIONS,
  type RadioStation,
} from '../../utils/radioStation';

export { CURATED_RADIO_COVERS_COMMIT, FEATURED_RADIO_STATIONS, type RadioStation };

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
    <Button variant="danger" size={size} onClick={onStop} className="shadow-halo-sm shadow-accent-red/25">
      <Square />
      {loc.player.stop}
      <span className="size-1.5 rounded-full bg-current motion-safe:animate-pulse" aria-hidden="true" />
    </Button>
  ) : (
    <Button variant="primary" size={size} onClick={onPlay}>
      <Play /> {loc.player.play}
    </Button>
  );
}

interface StationCardProps {
  station: RadioStation;
  playing: boolean;
  /** Accent of the card's border/badge/cover tile. */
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
    <Card
      padding="none"
      className={cn(
        'flex flex-col justify-between gap-3 rounded-2xl px-5 py-4.5 transition-colors',
        playing && (tone === 'pink' ? 'border-accent-pink/60' : 'border-accent-cyan/60'),
      )}
    >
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

export function RadioView({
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
}: RadioViewProps) {
  const loc = getTranslations(currentLang);
  const caps = usePlatformCapabilities();
  const [pendingDeleteStation, setPendingDeleteStation] = useState<RadioStation | null>(null);
  const isStationPlaying = (station: RadioStation) => currentStation?.url === station.url && isPlaying;
  const rawHeroCoverUrl = currentStation ? (liveStreamCoverUrl || currentStation.coverUrl || null) : null;
  const { coverUrl: heroCoverUrl, isLoading: isHeroCoverLoading } = usePreloadedCover({
    targetUrl: rawHeroCoverUrl,
    fallbackUrl: currentStation?.coverUrl ?? null,
    contextKey: currentStation?.url ?? null,
  });
  const addButton = (
    <Button variant="primary" onClick={onOpenAddModal}>
      <Plus /> {loc.radio.addCustomStation}
    </Button>
  );

  return (
    <ViewPage>
      {/* Radio tab header */}
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Radio />}
          title={
            <span className="flex flex-wrap items-center gap-2.5">
              {loc.radio.title}
              <Badge tone="pink">
                <Wifi size={12} /> {loc.radio.live} ICY / {caps.audio_backend_label}
              </Badge>
            </span>
          }
          description={loc.radio.subtitle}
          actions={addButton}
        />
      </Card>

      {/* Currently playing stream (live status hero card) */}
      {currentStation && (
        <Card
          variant="panel"
          padding="none"
          className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border-accent-pink/55 px-6 py-5"
        >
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
                    <div className="absolute right-1 bottom-1 rounded-md bg-black/75 px-1.5 py-0.5">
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
            <Badge tone="cyan" size="sm" title={`${caps.audio_backend_label} • ${loc.radio.dspRealtime}`}>
              <Sliders size={14} /> {loc.radio.dspRealtime}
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
        <Card variant="panel" padding="sm" className="mb-3.5">
          <SectionHeader
            icon={<Sparkles size={16} />}
            tone="pink"
            title={`${loc.radio.featuredStations} (${FEATURED_RADIO_STATIONS.length})`}
          />
        </Card>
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
                        openExternalUrl(station.homepage!).catch((e: unknown) =>
                          console.warn('Failed to open radio station homepage:', errorMessage(e))
                        );
                      }}
                      className="flex items-center gap-1 text-xs text-fg-muted hover:text-accent-cyan"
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
                  <Plus /> {loc.radio.addCustomStation}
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
                    onClick={() => setPendingDeleteStation(station)}
                    className="hover:text-accent-red"
                  >
                    <Trash2 />
                  </IconButton>
                }
              />
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pendingDeleteStation !== null}
        onClose={() => setPendingDeleteStation(null)}
        onConfirm={() => {
          if (pendingDeleteStation) {
            onDeleteCustomStation(pendingDeleteStation.id);
          }
          setPendingDeleteStation(null);
        }}
        title={loc.radio.deleteStation}
        message={loc.radio.deleteStationConfirm}
        confirmLabel={loc.common.remove}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 />}
        layer="modal"
      />
    </ViewPage>
  );
}
