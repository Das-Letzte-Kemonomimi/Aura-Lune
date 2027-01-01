import React, { useState, useId, useMemo } from 'react';
import { Music, RotateCcw, Download, Repeat } from '../ui/icons';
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
import { cn } from '../../utils/cn';
import { cssVars } from '../../utils/cssVars';
import {
  Button,
  Callout,
  Card,
  Chip,
  IconButton,
  IconTile,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  Spinner,
  TextArea,
} from '../ui';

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
  <div
    className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-(--chord)/35 bg-linear-135 from-(--chord)/10 to-ink/40 px-5 py-4"
    style={cssVars({ '--chord': TONE_COLORS[active ? chordTone(active.quality) : 'none'] })}
  >
    <div className="flex flex-wrap items-center gap-7">
      <div>
        <div className="label-caps mb-1 text-xxs text-fg-secondary">{t.currentChord}</div>
        <div className="flex items-baseline gap-2.5">
          <span className="font-mono text-5xl leading-none font-black text-(--chord) text-shadow-[0_0_--spacing(5.5)] text-shadow-(color:--chord)/50">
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
  </div>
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

const ChordExportModal: React.FC<{ t: Translations; text: string; onClose: () => void }> = ({ t, text, onClose }) => {
  const titleId = useId();
  const title = fmt(t.analysis.exportChordsTitle, 'TEXT');
  return (
    <ModalShell onClose={onClose} layer="tool" size="md" labelledBy={titleId}>
      <ModalHeader titleId={titleId} title={title} onClose={onClose} closeLabel={t.common.close} />
      <ModalBody>
        <TextArea mono readOnly aria-label={title} value={text} className="h-55 resize-none" />
      </ModalBody>
      <ModalFooter>
        <Button variant="primary" onClick={() => void navigator.clipboard.writeText(text).then(onClose, onClose)}>
          {t.common.copyToClipboard}
        </Button>
      </ModalFooter>
    </ModalShell>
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
  const [exported, setExported] = useState<string | null>(null);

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
    return `${t.dsp.keyLabel}: ${transposed?.keyName ?? key} (${transposed?.camelot ?? camelot}) • ${tempo}`;
  };

  const exportChords = async () => {
    if (!trackId) return;
    try {
      const args = { trackId, format: 'text', title: trackTitle, artist: trackArtist };
      setExported(await invoke<string>('export_chords_file', args));
    } catch (e: unknown) {
      reportError(errorMessage(e));
    }
  };

  const renderChart = () => {
    if (loading) {
      return (
        <div className="flex flex-col items-center justify-center gap-3 p-12">
          <Spinner size="lg" />
          <p className="text-sm text-fg-secondary">{t.player.detectingChords}</p>
        </div>
      );
    }
    const failure = error !== null && (
      <Callout tone="red" role="alert" className="text-sm">
        {error}
      </Callout>
    );
    if (cells.length === 0 && failure) return failure;
    if (cells.length === 0) {
      return <div className="p-9 text-center text-sm text-fg-secondary">{t.analysis.noChordsDetected}</div>;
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
    <div className="flex size-full flex-col gap-4">
      <Card padding="row" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <IconTile size="sm">
            <Music size={18} />
          </IconTile>
          <div>
            <span className="text-sm font-extrabold text-fg">{t.player.chordTimelineTitle}</span>
            <p className="mt-0.5 text-xs text-fg-secondary">{data ? describe(data) : t.player.harmonicAnalysis}</p>
          </div>
        </div>

        <div className="flex items-center gap-2">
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

          <IconButton
            variant="secondary"
            label={t.player.recomputeChordsTooltip}
            onClick={recompute}
            disabled={loading}
          >
            <RotateCcw className={cn(loading && 'motion-safe:animate-spin')} />
          </IconButton>
          <IconButton
            variant="secondary"
            label={fmt(t.player.exportChords, 'TEXT')}
            onClick={() => void exportChords()}
          >
            <Download />
          </IconButton>
        </div>
      </Card>

      <CurrentChord
        t={t.player}
        active={activeIdx >= 0 ? cells.at(activeIdx) : undefined}
        next={findNextDistinctCell(cells, activeIdx)}
        transposeBy={transposeBy}
        onSetLoop={onSetLoop}
      />

      <div className="flex min-h-55 flex-1 flex-col gap-3">{renderChart()}</div>

      {exported && <ChordExportModal t={t} text={exported} onClose={() => setExported(null)} />}
    </div>
  );
};
