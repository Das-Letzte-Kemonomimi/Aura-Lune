import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { X, Disc3, Sliders, Play, ListPlus, Zap, Search, Music2 } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { TrackKeyBpm } from '../../types/analysis';
import type { TrackRecord } from '../../types/library';
import { fmt } from '../../utils/fmt';
import {
  evaluateHarmonicMatch,
  harmonicBadgeLabel,
  parseCamelotKey,
  calculateBeatMatchedCrossfadeMs,
  type HarmonicMatchResult,
} from '../../utils/harmonicMixing';
import { readCachedKeyBpm } from '../../utils/keyBpmCache';
import { cssVars } from '../../utils/cssVars';
import {
  Badge,
  Button,
  Callout,
  Card,
  Chip,
  EmptyState,
  FieldLabel,
  IconButton,
  LoadingBlock,
  ModalHeader,
  ModalShell,
  SectionHeader,
  Select,
  TextField,
  type SelectOption,
} from '../ui';

export interface HarmonicTrack {
  id: number;
  /** `null` for a suggestion: its file is looked up when it is needed. */
  uri: string | null;
  title: string;
  artist: string;
  album: string | null;
  bpm: number | null;
  initial_key: string | null;
}

interface HarmonicSuggesterModalProps {
  onClose: () => void;
  currentTrack: HarmonicTrack | null;
  /** `null` until they are loaded. */
  libraryTracks: HarmonicTrack[] | null;
  onPlayTrack: (track: HarmonicTrack) => void;
  onEnqueueNext: (track: HarmonicTrack) => void;
  onSyncTempo: (targetBpm: number) => void;
  crossfadeDurationMs: number;
  onSetCrossfadeDuration: (ms: number) => void;
  onTrackKeyBpmUpdated: (trackId: number, bpm: number, keyName: string) => void;
  currentLang: Language;
}

const NO_TRACKS: HarmonicTrack[] = [];

/** The menu of base tracks draws every option, so a bigger library is searched instead of listed. */
const MAX_BASE_TRACK_OPTIONS = 100;

const matchesQuery = (track: HarmonicTrack, lowerCaseQuery: string) =>
  track.title.toLowerCase().includes(lowerCaseQuery) || track.artist.toLowerCase().includes(lowerCaseQuery);

const baseTrackOption = (track: HarmonicTrack): SelectOption<number> => ({
  value: track.id,
  label: `${track.title} — ${track.artist} ${track.bpm ? `(${track.bpm.toFixed(0)} BPM)` : ''}`,
});

const trackKeyOf = (track: HarmonicTrack) => `${track.id}:${track.uri ?? ''}`;

const BEAT_MODES = [
  { beats: 4, label: 'bar1' },
  { beats: 8, label: 'bar2' },
  { beats: 16, label: 'bar4' },
] as const;

/** The key and tempo of a track: its own, or measured when they are missing. */
function useTrackKeyBpm(
  baseTrack: HarmonicTrack | null,
  onTrackKeyBpmUpdated: HarmonicSuggesterModalProps['onTrackKeyBpmUpdated'],
) {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<{ trackKey: string; key: string; bpm: number } | null>(null);
  const [failure, setFailure] = useState<{ trackKey: string; message: string } | null>(null);
  const baseTrackKey = baseTrack && trackKeyOf(baseTrack);

  /** Values that the key and BPM dialog measured earlier, for a track whose own ones are missing. */
  const cached = useMemo(() => {
    if (!baseTrack || (parseCamelotKey(baseTrack.initial_key) && baseTrack.bpm)) return null;
    return readCachedKeyBpm(baseTrack);
  }, [baseTrack]);
  const baseTrackId = baseTrack?.id;
  useEffect(() => {
    if (baseTrackId && cached?.key && cached.bpm) onTrackKeyBpmUpdated(baseTrackId, cached.bpm, cached.key);
  }, [baseTrackId, cached, onTrackKeyBpmUpdated]);

  // An analysis that ends after the base track changed does not belong to the new one.
  const measured = analysis?.trackKey === baseTrackKey ? analysis : cached;
  const effectiveKey = measured?.key || baseTrack?.initial_key || null;
  const effectiveBpm = measured?.bpm || baseTrack?.bpm || null;
  const currentCamelot = parseCamelotKey(effectiveKey);

  const analyze = useCallback(
    async (track: HarmonicTrack) => {
      setIsAnalyzing(true);
      setFailure(null);
      try {
        const path =
          track.uri ?? (await invoke<TrackRecord | null>('get_library_track', { trackId: track.id, path: null }))?.path;
        if (!path) return;
        const res = await invoke<TrackKeyBpm>('detect_track_key_bpm', {
          path,
          // A stream has no library entry (id 0).
          trackId: track.id || null,
          forceRecompute: true,
        });
        const key = res.camelot || res.key_name;
        setAnalysis({ trackKey: trackKeyOf(track), key, bpm: res.bpm });
        if (track.id) onTrackKeyBpmUpdated(track.id, res.bpm, key);
      } catch (e: unknown) {
        setFailure({ trackKey: trackKeyOf(track), message: errorMessage(e) });
      } finally {
        setIsAnalyzing(false);
      }
    },
    [onTrackKeyBpmUpdated],
  );

  // Each track without a key or tempo is analysed once by itself while the dialog is open.
  const attemptedRef = useRef(new Set<string>());
  const needsAnalysis = baseTrack !== null && !(currentCamelot && effectiveBpm);
  useEffect(() => {
    if (isAnalyzing || !needsAnalysis) return;
    const trackKey = trackKeyOf(baseTrack);
    if (attemptedRef.current.has(trackKey)) return;
    attemptedRef.current.add(trackKey);
    void analyze(baseTrack);
  }, [baseTrack, needsAnalysis, isAnalyzing, analyze]);

  /** Measures the track again; null while nothing is missing. */
  const detect = needsAnalysis ? () => void analyze(baseTrack) : null;
  const error = failure?.trackKey === baseTrackKey ? failure.message : null;
  return { effectiveKey, effectiveBpm, currentCamelot, isAnalyzing, detect, error };
}

interface BaseTrackPickerProps {
  baseTrack: HarmonicTrack;
  tracks: readonly HarmonicTrack[];
  onPick: (trackId: number) => void;
  loc: Translations;
}

/** Picks the base track from the library while nothing plays. */
function BaseTrackPicker({ baseTrack, tracks, onPick, loc }: BaseTrackPickerProps) {
  const id = useId();
  const t = loc.harmonicSuggester;
  const [search, setSearch] = useState('');
  const options = useMemo(() => {
    const query = search.trim().toLowerCase();
    const found: SelectOption<number>[] = [];
    for (const track of tracks) {
      if (found.length >= MAX_BASE_TRACK_OPTIONS) break;
      if (!query || matchesQuery(track, query)) found.push(baseTrackOption(track));
    }
    return found.some((option) => option.value === baseTrack.id) ? found : [baseTrackOption(baseTrack), ...found];
  }, [search, tracks, baseTrack]);

  return (
    <div className="flex flex-col gap-1.5">
      <FieldLabel htmlFor={id}>{t.selectBaseTrack}</FieldLabel>
      {tracks.length > MAX_BASE_TRACK_OPTIONS && (
        <TextField
          size="sm"
          icon={<Search size={16} />}
          aria-label={`${t.selectBaseTrack} ${t.filterTracksPlaceholder}`}
          placeholder={t.filterTracksPlaceholder}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      )}
      <Select id={id} size="sm" value={baseTrack.id} options={options} onChange={onPick} />
    </div>
  );
}

export function HarmonicSuggesterModal({
  onClose,
  currentTrack,
  libraryTracks: loadedTracks,
  onPlayTrack,
  onEnqueueNext,
  onSyncTempo,
  crossfadeDurationMs,
  onSetCrossfadeDuration,
  onTrackKeyBpmUpdated,
  currentLang,
}: HarmonicSuggesterModalProps) {
  const loc = getTranslations(currentLang);
  const libraryTracks = loadedTracks ?? NO_TRACKS;

  const titleId = useId();
  const [searchQuery, setSearchQuery] = useState('');
  const [filterOnlyInKey, setFilterOnlyInKey] = useState(false);
  const [filterOnlyBpm, setFilterOnlyBpm] = useState(false);
  const [selectedTrackId, setSelectedTrackId] = useState<number | null>(null);

  // Without a playing track, one picked from the library is the base.
  const baseTrack = useMemo<HarmonicTrack | null>(
    () => currentTrack ?? libraryTracks.find((t) => t.id === selectedTrackId) ?? libraryTracks.at(0) ?? null,
    [currentTrack, selectedTrackId, libraryTracks],
  );
  const baseTrackId = baseTrack?.id;
  const { effectiveKey, effectiveBpm, currentCamelot, isAnalyzing, detect, error } = useTrackKeyBpm(
    baseTrack,
    onTrackKeyBpmUpdated,
  );

  const beatModes = BEAT_MODES.map(({ beats, label }) => {
    const ms = calculateBeatMatchedCrossfadeMs(effectiveBpm ?? 128, beats);
    return { beats, ms, label: loc.harmonicSuggester[label] };
  });
  const activeBeats = beatModes.find(({ ms }) => Math.abs(crossfadeDurationMs - ms) < 150)?.beats;

  // Scoring and sorting the whole library is the expensive part; typing in the search only filters its result.
  const scoredTracks = useMemo(() => {
    if (baseTrackId === undefined) return [];
    return libraryTracks
      .filter((track) => track.id !== baseTrackId)
      .map((track) => ({ track, match: evaluateHarmonicMatch(effectiveKey, effectiveBpm, track.initial_key, track.bpm) }))
      .sort((a, b) => b.match.score - a.match.score);
  }, [baseTrackId, libraryTracks, effectiveKey, effectiveBpm]);

  const rankedTracks = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return scoredTracks.filter(({ track, match }) => {
      if (query && !matchesQuery(track, query)) return false;
      if (filterOnlyInKey && match.keyScore < 80) return false;
      return !(filterOnlyBpm && match.bpmScore < 70);
    });
  }, [scoredTracks, searchQuery, filterOnlyInKey, filterOnlyBpm]);

  return (
    <ModalShell onClose={onClose} layer="tool" size="2xl" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.harmonicSuggester.title}
        subtitle={loc.harmonicSuggester.subtitle}
        icon={<Disc3 size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      {/* The base track, and the beat-matched crossfade */}
      <div className="grid shrink-0 grid-cols-2 gap-4 border-b border-line bg-black/25 px-6 py-4">
        <Card padding="sm" className="flex flex-col gap-3">
          <SectionHeader
            icon={<Music2 />}
            title={baseTrack?.title || loc.harmonicSuggester.noActiveTrack}
            description={baseTrack?.artist || loc.harmonicSuggester.selectFromLibrary}
          />

          {!currentTrack && baseTrack && (
            <BaseTrackPicker baseTrack={baseTrack} tracks={libraryTracks} onPick={setSelectedTrackId} loc={loc} />
          )}

          <div className="flex flex-wrap items-center gap-2">
            {currentCamelot ? (
              <Badge size="md" tone="pink">
                {currentCamelot.raw} ({currentCamelot.keyName})
              </Badge>
            ) : (
              <span className="text-ui text-fg-muted">{loc.harmonicSuggester.keyUnknown}</span>
            )}
            {effectiveBpm ? (
              <Badge size="md" tone="cyan" className="tabular-nums">
                {effectiveBpm.toFixed(1)} BPM
              </Badge>
            ) : (
              <span className="text-ui text-fg-muted">{loc.harmonicSuggester.bpmUnknown}</span>
            )}
            {detect && (
              <Button size="sm" onClick={detect} busy={isAnalyzing}>
                <Zap />
                {loc.harmonicSuggester.detectNow}
              </Button>
            )}
          </div>
          {error && <Callout tone="danger">{error}</Callout>}
        </Card>

        <Card padding="sm" className="flex flex-col justify-between gap-3">
          <SectionHeader
            icon={<Sliders />}
            title={loc.harmonicSuggester.beatCrossfadeTitle}
            description={
              <span className="tabular-nums">
                {loc.harmonicSuggester.beatMatchedTransition}{' '}
                <strong className="text-fg">
                  {crossfadeDurationMs === 0
                    ? loc.harmonicSuggester.disabled
                    : `${crossfadeDurationMs} ms (${(crossfadeDurationMs / 1000).toFixed(2)}s)`}
                </strong>{' '}
                {effectiveBpm ? `@${effectiveBpm.toFixed(0)} BPM` : loc.harmonicSuggester.defaultBpm}
              </span>
            }
          />

          <div className="flex items-center gap-1.5">
            {beatModes.map((mode) => (
              <Chip
                key={mode.beats}
                pressed={activeBeats === mode.beats}
                onClick={() => onSetCrossfadeDuration(mode.ms)}
                className="flex-1 flex-col gap-0.5 px-1 py-1.5"
              >
                <span>{mode.label}</span>
                <span className="text-xxs tabular-nums opacity-85">{(mode.ms / 1000).toFixed(2)}s</span>
              </Chip>
            ))}
            <Chip
              pressed={crossfadeDurationMs === 0}
              onClick={() => onSetCrossfadeDuration(0)}
              title={loc.harmonicSuggester.disableCrossfade}
              className="flex-col gap-0.5 px-3 py-1.5"
            >
              <span>{loc.harmonicSuggester.crossfadeOff}</span>
              <span className="text-xxs tabular-nums opacity-85">0s</span>
            </Chip>
          </div>
        </Card>
      </div>

      {/* Search and filters */}
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b border-line px-6 py-3">
        <div className="min-w-55 flex-1">
          <TextField
            size="sm"
            icon={<Search size={16} />}
            aria-label={loc.harmonicSuggester.filterTracksPlaceholder}
            placeholder={loc.harmonicSuggester.filterTracksPlaceholder}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            endAction={
              searchQuery && (
                <IconButton size="xs" label={loc.common.clear} onClick={() => setSearchQuery('')}>
                  <X />
                </IconButton>
              )
            }
          />
        </div>

        <Chip pressed={filterOnlyInKey} onClick={() => setFilterOnlyInKey(!filterOnlyInKey)}>
          {loc.harmonicSuggester.compatibleCamelotOnly}
        </Chip>
        <Chip pressed={filterOnlyBpm} onClick={() => setFilterOnlyBpm(!filterOnlyBpm)}>
          {loc.harmonicSuggester.compatibleBpmOnly}
        </Chip>

        <div className="ml-auto text-ui text-fg-muted tabular-nums" role="status">
          {loadedTracks && (
            <>
              {loc.harmonicSuggester.foundCount} <strong>{rankedTracks.length}</strong> {loc.harmonicSuggester.tracksUnit}
            </>
          )}
        </div>
      </div>

      {/* Ranked candidates */}
      <div className="flex flex-1 flex-col gap-2 overflow-y-auto scrollbar-stable py-3 pr-4.5 pl-6">
        {!loadedTracks ? (
          <LoadingBlock label={loc.common.loading} />
        ) : rankedTracks.length === 0 ? (
          <EmptyState
            icon={<Disc3 />}
            title={loc.harmonicSuggester.noFilterMatches}
            description={loc.harmonicSuggester.noFilterMatchesDesc}
          />
        ) : (
          rankedTracks
            .slice(0, 50)
            .map(({ track, match }) => (
              <CandidateRow
                key={track.id}
                track={track}
                match={match}
                baseBpm={effectiveBpm}
                labels={loc.harmonicSuggester}
                onSyncTempo={onSyncTempo}
                onEnqueueNext={() => onEnqueueNext(track)}
                onPlay={() => onPlayTrack(track)}
              />
            ))
        )}
      </div>
    </ModalShell>
  );
}

interface CandidateRowProps {
  track: HarmonicTrack;
  match: HarmonicMatchResult;
  baseBpm: number | null;
  labels: Translations['harmonicSuggester'];
  onSyncTempo: (targetBpm: number) => void;
  onEnqueueNext: () => void;
  onPlay: () => void;
}

function CandidateRow({ track, match, baseBpm, labels, onSyncTempo, onEnqueueNext, onPlay }: CandidateRowProps) {
  const camelot = parseCamelotKey(track.initial_key);
  const candidateBpm = track.bpm;
  return (
    <Card
      padding="row"
      className="flex shrink-0 items-center justify-between gap-4"
      // The match colour comes from the harmonic score, so it stays a CSS variable.
      style={cssVars({ '--badge': match.badgeColor })}
    >
      <div className="flex min-w-27.5 items-center gap-3.5">
        <div
          className="flex size-11.5 flex-col items-center justify-center rounded-lg border-2 border-(--badge) bg-(--badge)/15 text-md leading-tight font-extrabold text-(--badge) tabular-nums"
        >
          {match.score}%
          <span className="text-2xs font-semibold">{labels.matchWord}</span>
        </div>
        <Badge className="bg-(--badge)/15 text-(--badge)">{harmonicBadgeLabel(match, labels)}</Badge>
      </div>

      <div className="min-w-0 flex-1">
        <div className="truncate text-md font-semibold">{track.title}</div>
        <div className="truncate text-ui text-fg-muted">
          {track.artist}
          {track.album && ` · ${track.album}`}
        </div>
        <div className="mt-1 flex items-center gap-2 tabular-nums">
          <Badge size="xs" className={camelot ? 'text-accent-pink' : undefined}>
            {camelot ? `${camelot.raw} (${camelot.keyName})` : labels.keyShortUnknown}
          </Badge>
          <Badge size="xs" className={candidateBpm ? 'text-accent-cyan' : undefined}>
            {candidateBpm ? `${candidateBpm.toFixed(1)} BPM` : labels.bpmShortUnknown}
          </Badge>
          {match.bpmDiffPercent > 0 && <span className="text-xxs text-fg-muted">(Δ {match.bpmDiffPercent}%)</span>}
        </div>
      </div>

      <div className="flex items-center gap-2">
        {candidateBpm && baseBpm && Math.abs(candidateBpm - baseBpm) > 0.5 && (
          <Button
            size="sm"
            onClick={() => onSyncTempo(candidateBpm)}
            title={fmt(labels.syncTempoTooltip, candidateBpm.toFixed(1))}
          >
            <Zap /> {labels.syncBpm}
          </Button>
        )}
        <Button size="sm" onClick={onEnqueueNext}>
          <ListPlus /> {labels.enqueueNext}
        </Button>
        <Button size="sm" onClick={onPlay} title={labels.playNowCrossfade}>
          <Play fill="currentColor" /> {labels.mixNow}
        </Button>
      </div>
    </Card>
  );
}
