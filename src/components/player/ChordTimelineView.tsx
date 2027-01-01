import React, { useEffect, useState, useMemo } from 'react';
import { Check, Copy, Music, RotateCcw, Repeat } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { getTranslations, type Language, type Translations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { useLiveSelector } from '../../state/livePlayback';
import {
  chordTone,
  findActiveCell,
  findNextDistinctCell,
  groupByBar,
  mergeChordSegments,
  transposeChordName,
  type ChordCell,
  TONE_COLORS,
} from '../../utils/chordChart';
import { getTransposedKey } from '../../utils/harmonicMixing';
import { ChordChart, ChordOverview } from './ChordChart';
import { useTrackChords } from './useTrackChords';
import { cssVars } from '../../utils/cssVars';
import { Button, Callout, Card, Chip, EmptyState, IconButton, LoadingBlock, SectionHeader } from '../ui';

const COPIED_MS = 2000;

interface ChordTimelineViewProps {
  trackId?: number;
  trackPath?: string;
  trackTitle?: string;
  trackArtist?: string;
  /** The position until the live one arrives. */
  currentTimeMs: number;
  durationMs?: number;
  pitchSemitones?: number;
  playbackSpeed?: number;
  onSeek: (positionMs: number) => void;
  onSetLoop?: (startMs: number, endMs: number) => void;
  currentLang?: Language;
}

/** The pitch and tempo change that is playing, and whether the chords are shown with it. */
function adjustmentLabel(t: Translations['player'], semitones: number, speed: number | null, isShown: boolean): string {
  const state = isShown ? t.transposedOn : t.transposedOrig;
  const pitch = semitones > 0 ? `+${semitones}` : String(semitones);
  if (speed === null) return fmt(t.transposition, pitch, state);
  const tempo = `${speed.toFixed(2)}×`;
  return semitones === 0 ? fmt(t.tempoAdaptation, tempo, state) : `${pitch} st · ${tempo} (${state})`;
}

interface CurrentChordProps {
  t: Translations['player'];
  active: ChordCell | undefined;
  next: ChordCell | null;
  transposeBy: number;
  onSetLoop?: (startMs: number, endMs: number) => void;
}

/** The chord being played in large type, and the one after it. */
const CurrentChord: React.FC<CurrentChordProps> = ({ t, active, next, transposeBy, onSetLoop }) => (
  <Card
    padding="sm"
    className="flex flex-wrap items-center justify-between gap-4 border-(--chord)/35 bg-(--chord)/10"
    style={cssVars({ '--chord': TONE_COLORS[active ? chordTone(active.quality) : 'none'] })}
  >
    <div className="flex flex-wrap items-center gap-7">
      <div>
        <div className="label-caps mb-1 text-xxs text-fg-secondary">{t.currentChord}</div>
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-5xl leading-none font-black text-(--chord)">
            {active ? transposeChordName(active.chord, transposeBy) : '—'}
          </span>
          {transposeBy !== 0 && active && (
            <span className="font-mono text-sm text-fg-secondary">
              ({t.transposedOrig.toLowerCase()} {active.chord})
            </span>
          )}
        </div>
      </div>

      {next && (
        <div>
          <div className="label-caps mb-1 text-xxs text-fg-secondary">{t.chordNext}</div>
          <span
            className="font-mono text-3xl font-extrabold opacity-90"
            style={{ color: TONE_COLORS[chordTone(next.quality)] }}
          >
            {transposeChordName(next.chord, transposeBy)}
          </span>
        </div>
      )}
    </div>

    {active && onSetLoop && (
      <Button onClick={() => onSetLoop(active.start_ms, active.end_ms)}>
        <Repeat />
        {t.loopChord}
      </Button>
    )}
  </Card>
);

const ChordLegend: React.FC<{ t: Translations['player'] }> = ({ t }) => {
  const names = {
    major: t.chordLegendMajor,
    minor: t.chordLegendMinor,
    seventh: t.chordLegendSeventh,
    other: t.chordLegendOther,
  };
  return (
    <div className="flex flex-wrap gap-3.5 text-xs text-fg-secondary">
      {(['major', 'minor', 'seventh', 'other'] as const).map((tone) => (
        <span key={tone} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: TONE_COLORS[tone] }} />
          {names[tone]}
        </span>
      ))}
    </div>
  );
};

export const ChordTimelineView: React.FC<ChordTimelineViewProps> = ({
  trackId,
  trackPath,
  trackTitle,
  trackArtist,
  currentTimeMs,
  durationMs,
  pitchSemitones = 0,
  playbackSpeed = 1,
  onSeek,
  onSetLoop,
  currentLang = 'en',
}) => {
  const t = getTranslations(currentLang);
  const { data, loading, error, recompute, rename, reportError } = useTrackChords(trackId, trackPath);
  const [showTransposed, setShowTransposed] = useState(true);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPIED_MS);
    return () => clearTimeout(timer);
  }, [copied]);

  const cells = useMemo(() => mergeChordSegments(data?.chords ?? []), [data]);
  const bars = useMemo(() => groupByBar(cells, data?.bpm), [cells, data?.bpm]);
  // Renders when the chord changes, not with every position.
  const activeIdx = useLiveSelector((live) => findActiveCell(cells, live.ready ? live.positionMs : currentTimeMs));

  const speed = playbackSpeed > 0 ? playbackSpeed : 1;
  const semitones = Math.round(pitchSemitones);
  const hasSpeedChange = Math.abs(speed - 1) > 0.005;
  const transposeBy = showTransposed ? semitones : 0;
  const shownSpeed = showTransposed ? speed : 1;

  const describe = ({ key, camelot, bpm }: NonNullable<typeof data>) => {
    const transposed = transposeBy === 0 ? null : getTransposedKey(key || camelot, transposeBy);
    const tempo = `${(bpm * shownSpeed).toFixed(1)} BPM${shownSpeed === 1 ? '' : ` (${shownSpeed.toFixed(2)}×)`}`;
    return `${t.dsp.keyLabel}: ${transposed?.keyName ?? key} (${transposed?.camelot ?? camelot}) · ${tempo}`;
  };

  const copyChords = async () => {
    if (!trackId) return;
    try {
      const args = { trackId, format: 'text', title: trackTitle, artist: trackArtist };
      await navigator.clipboard.writeText(await invoke<string>('export_chords_file', args));
      setCopied(true);
    } catch (e: unknown) {
      reportError(errorMessage(e));
    }
  };

  const renderChart = () => {
    if (loading) return <LoadingBlock label={t.player.detectingChords} />;
    const failure = error !== null && <Callout tone="danger">{error}</Callout>;
    if (cells.length === 0 && failure) return failure;
    if (cells.length === 0) {
      return <EmptyState icon={<Music />} title={t.analysis.noChordsDetected} />;
    }
    return (
      <>
        {failure}
        <ChordOverview cells={cells} currentTimeMs={currentTimeMs} onSeek={onSeek} durationMs={durationMs} />
        <ChordLegend t={t.player} />
        <ChordChart
          t={t}
          bars={bars}
          currentTimeMs={currentTimeMs}
          transposeBy={transposeBy}
          timeScale={shownSpeed}
          onSeek={onSeek}
          onRename={trackId ? (cell, chord) => void rename(cell, chord) : undefined}
        />
      </>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <Card padding="row">
        <SectionHeader
          icon={<Music />}
          title={t.player.chordTimelineTitle}
          description={data ? describe(data) : t.player.harmonicAnalysis}
          actions={
            <>
              {(semitones !== 0 || hasSpeedChange) && (
                <Chip
                  pressed={showTransposed}
                  onClick={() => setShowTransposed(!showTransposed)}
                  title={t.player.transposeToggleTooltip}
                  size="md"
                >
                  {adjustmentLabel(t.player, semitones, hasSpeedChange ? speed : null, showTransposed)}
                </Chip>
              )}
              <IconButton variant="secondary" label={t.player.recomputeChordsTooltip} onClick={recompute} busy={loading}>
                <RotateCcw />
              </IconButton>
              {Boolean(trackId) && cells.length > 0 && (
                <Button onClick={() => void copyChords()}>
                  {copied ? <Check className="text-accent-green" /> : <Copy />}
                  {copied ? t.common.copied : t.player.copyChords}
                </Button>
              )}
            </>
          }
        />
      </Card>

      <CurrentChord
        t={t.player}
        active={activeIdx >= 0 ? cells.at(activeIdx) : undefined}
        next={findNextDistinctCell(cells, activeIdx)}
        transposeBy={transposeBy}
        onSetLoop={onSetLoop}
      />

      <div className="flex min-h-55 flex-col gap-3">{renderChart()}</div>
    </div>
  );
};
