import { useState } from 'react';
import { ExternalLink, Play, Plus, Radio, Sparkles, Square, Trash2 } from '../../components/ui/icons';
import { errorMessage, openExternalUrl } from '../../api/ipc';
import { getTranslations, type Language, type Translations } from '../../i18n';
import {
  Button,
  Card,
  CardOpenButton,
  ConfirmDialog,
  CoverImage,
  EmptyState,
  EqBars,
  IconButton,
  PageHeader,
  SectionHeader,
  ViewPage,
} from '../../components/ui';
import { CoverLoadingOverlay } from '../../components/player/CoverLoadingOverlay';
import { usePreloadedCover } from '../../hooks/usePreloadedCover';
import { FEATURED_RADIO_STATIONS, type RadioStation } from '../../utils/radioStation';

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

const STATION_DESC_KEYS: Partial<Record<string, keyof Translations['radio']>> = {
  'listen-moe-jpop': 'stationDescListenMoeJpop',
  'gensokyo-radio': 'stationDescGensokyo',
  'listen-moe-kpop': 'stationDescListenMoeKpop',
  'nightwave-plaza': 'stationDescNightwavePlaza',
  'animenfo-radio': 'stationDescAnimenfo',
  'lofi-girl': 'stationDescLofiGirl',
};

/** Translated description of a featured station, or its built-in English text. */
function stationDescription(loc: Translations, station: RadioStation): string {
  const key = STATION_DESC_KEYS[station.id];
  return (key && loc.radio[key]) || station.description || '';
}

interface PlayStopButtonProps {
  playing: boolean;
  onPlay: () => void;
  onStop: () => void;
  loc: Translations;
  /** The button of the current station at the top of the page, the one main action here. */
  main?: boolean;
}

/** Play button of a stopped station, Stop button of the playing one. */
function PlayStopButton({ playing, onPlay, onStop, loc, main = false }: PlayStopButtonProps) {
  return playing ? (
    <Button onClick={onStop}>
      <Square fill="currentColor" /> {loc.player.stop}
    </Button>
  ) : (
    <Button variant={main ? 'primary' : 'secondary'} onClick={onPlay}>
      <Play fill="currentColor" /> {loc.player.play}
    </Button>
  );
}

function WebsiteLink({ url, label }: { url: string; label: string }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => {
        openExternalUrl(url).catch((e: unknown) => console.warn('Failed to open radio station homepage:', errorMessage(e)));
      }}
    >
      <ExternalLink /> {label}
    </Button>
  );
}

interface StationCardProps {
  station: RadioStation;
  playing: boolean;
  body: React.ReactNode;
  /** Left side of the card's footer (website link, delete button). */
  footerStart: React.ReactNode;
  onPlay: () => void;
  onStop: () => void;
  loc: Translations;
}

/** One featured or custom station. A click anywhere plays it; only the button stops it, so a double click does not. */
function StationCard({ station, playing, body, footerStart, onPlay, onStop, loc }: StationCardProps) {
  return (
    <Card padding="sm" interactive highlight={playing && 'pink'} className="relative flex flex-col justify-between gap-3">
      {/* Only a larger target for the mouse, without the focus: the button below is there for the keyboard. */}
      {!playing && (
        <CardOpenButton
          aria-hidden
          tabIndex={-1}
          label={`${loc.player.play}: ${station.name}`}
          onMouseDown={(e) => e.preventDefault()}
          onClick={onPlay}
        />
      )}
      <div>
        <div className="flex items-start gap-3.5">
          <div className="flex size-15 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-line bg-cover-placeholder text-fg-muted">
            <CoverImage
              src={station.coverUrl}
              alt={station.name}
              className="size-full object-cover"
              loading="lazy"
              fallback={<Radio size={22} />}
            />
          </div>
          <div className="min-w-0 flex-1">
            <h4 className="flex items-center gap-2 text-base font-bold text-fg">
              <span className="truncate" title={station.name}>{station.name}</span>
              {playing && <EqBars />}
            </h4>
            <p className="mt-1 text-xs text-fg-muted">{station.genre}</p>
          </div>
        </div>
        {body}
      </div>
      <div className="flex items-center justify-between border-t border-line pt-2.5 [&>*]:relative [&>*]:z-2">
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
  const [pendingDeleteStation, setPendingDeleteStation] = useState<RadioStation | null>(null);
  const isStationPlaying = (station: RadioStation) => currentStation?.url === station.url && isPlaying;
  const { coverUrl: heroCoverUrl, isLoading: isHeroCoverLoading } = usePreloadedCover({
    targetUrl: (currentStation && (liveStreamCoverUrl || currentStation.coverUrl)) ?? null,
    fallbackUrl: currentStation?.coverUrl ?? null,
    contextKey: currentStation?.url ?? null,
  });

  return (
    <ViewPage>
      <Card variant="panel" padding="md">
        <PageHeader
          icon={<Radio />}
          title={loc.radio.title}
          description={loc.radio.subtitle}
          actions={
            <Button onClick={onOpenAddModal}>
              <Plus /> {loc.radio.addCustomStation}
            </Button>
          }
        />
      </Card>

      {currentStation && (
        <Card variant="panel" padding="md" className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-line bg-cover-placeholder text-fg-muted">
              <CoverImage
                src={heroCoverUrl}
                alt={currentStation.name}
                className="size-full object-cover"
                fallback={<Radio size={22} />}
              />
              <CoverLoadingOverlay isLoading={isHeroCoverLoading} size="md" label={loc.radio.loadingCover} />
            </div>

            <div className="min-w-0">
              <h3 className="flex items-center gap-2.5 text-xl font-bold text-fg">
                {currentStation.name}
                {isPlaying && <EqBars />}
              </h3>
              {liveStreamTitle && <p className="mt-1 text-sm font-semibold text-accent-pink">{liveStreamTitle}</p>}
              <p className="mt-1 text-xs text-fg-muted">{currentStation.genre}</p>
            </div>
          </div>

          <PlayStopButton
            main
            playing={isPlaying}
            onPlay={() => onPlayStation(currentStation)}
            onStop={onStop}
            loc={loc}
          />
        </Card>
      )}

      <Card variant="panel" padding="md">
        <SectionHeader className="mb-4" icon={<Sparkles />} title={loc.radio.featuredStations} count={FEATURED_RADIO_STATIONS.length} />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {FEATURED_RADIO_STATIONS.map((station) => (
            <StationCard
              key={station.id}
              station={station}
              playing={isStationPlaying(station)}
              loc={loc}
              onPlay={() => onPlayStation(station)}
              onStop={onStop}
              body={<p className="mt-2.5 text-ui leading-snug text-fg-secondary">{stationDescription(loc, station)}</p>}
              footerStart={station.homepage ? <WebsiteLink url={station.homepage} label={loc.radio.website} /> : <span />}
            />
          ))}
        </div>
      </Card>

      <Card variant="panel" padding="md">
        <SectionHeader
          className="mb-4"
          icon={<Radio />}
          title={loc.radio.customStations}
          count={customStations.length || undefined}
        />

        {customStations.length === 0 ? (
          <EmptyState
            icon={<Radio />}
            title={loc.radio.noCustomStations}
            description={loc.radio.supportedStreamsHint}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            {customStations.map((station) => (
              <StationCard
                key={station.id}
                station={station}
                playing={isStationPlaying(station)}
                loc={loc}
                onPlay={() => onPlayStation(station)}
                onStop={onStop}
                body={
                  <p className="relative z-2 mt-2.5 truncate font-mono text-xs text-fg-muted select-text" title={station.url}>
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
      </Card>

      <ConfirmDialog
        open={pendingDeleteStation !== null}
        onClose={() => setPendingDeleteStation(null)}
        onConfirm={() => {
          if (pendingDeleteStation) onDeleteCustomStation(pendingDeleteStation.id);
          setPendingDeleteStation(null);
        }}
        title={loc.radio.deleteStation}
        message={loc.radio.deleteStationConfirm}
        confirmLabel={loc.radio.deleteStation}
        cancelLabel={loc.common.cancel}
        icon={<Trash2 />}
      />
    </ViewPage>
  );
}
