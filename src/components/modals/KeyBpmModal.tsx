import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Activity, ArrowRight, RotateCcw, Plus, Minus, Check, Wand2, Sparkles } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import { getTranslations, type Language, type Translations } from '../../i18n';
import type { TrackKeyBpm } from '../../types/analysis';
import { isStreamUri } from '../../utils/radioStation';
import { totalPitchShiftSemitones, transposeKeyIndex } from '../../utils/keyTranspose';
import { CHROMATIC_NOTES, parseCamelotKey } from '../../utils/harmonicMixing';
import { readCachedKeyBpm, writeCachedKeyBpm } from '../../utils/keyBpmCache';
import {
  Badge,
  Button,
  Card,
  Chip,
  IconButton,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalShell,
  SegmentedControl,
  Spinner,
  TextField,
  type Tone,
} from '../ui';

interface KeyBpmModalProps {
  onClose: () => void;
  currentTrackTitle?: string;
  currentTrackId?: number;
  currentTrackPath?: string;
  pitchSemitones: number;
  tempoRatio: number;
  rateRatio: number;
  onPitchChange: (semitones: number) => void;
  onTempoChange: (tempo: number) => void;
  onTrackKeyBpmUpdated?: (trackId: number, bpm: number, keyName: string) => void;
  currentLang: Language;
}

const MIN_BPM = 40;
const MAX_BPM = 280;
const DEFAULT_BPM = 128;

const SOURCES = {
  tag: { tone: 'green', label: 'sourceMetadata' },
  acoustic: { tone: 'cyan', label: 'sourceAcoustic' },
  database: { tone: 'purple', label: 'sourceSqlite' },
  manual: { tone: 'amber', label: 'sourceManual' },
} as const satisfies Record<TrackKeyBpm['source'], { tone: Tone; label: keyof Translations['keyBpm'] }>;

const isSource = (value: string | undefined): value is TrackKeyBpm['source'] => value !== undefined && value in SOURCES;

interface KeyBpmValues {
  baseKeyIndex: number;
  isMinor: boolean;
  baseBpm: number;
  source: TrackKeyBpm['source'];
}

type Detection = { status: 'idle' } | { status: 'running' } | { status: 'failed'; error: string };

const keyNameOf = (index: number, isMinor: boolean) => `${CHROMATIC_NOTES[index]} ${isMinor ? 'm' : 'Maj'}`;

/** Key name with its Camelot code, as shown on the original and output cards. */
function KeyReadout({
  label,
  keyName,
  camelotTone,
  camelotTitle,
}: {
  label: string;
  keyName: string;
  camelotTone: Tone;
  camelotTitle: string;
}) {
  return (
    <div>
      <div className="mb-1 text-xs text-fg-muted">{label}</div>
      <div className="flex items-baseline gap-2">
        <span className="text-3xl font-extrabold tracking-tight text-fg">{keyName}</span>
        <Badge tone={camelotTone} mono className="text-sm" title={camelotTitle}>
          {parseCamelotKey(keyName)?.raw ?? '-'}
        </Badge>
      </div>
    </div>
  );
}

export function KeyBpmModal(props: KeyBpmModalProps) {
  const loc = getTranslations(props.currentLang);
  const titleId = useId();
  return (
    <ModalShell onClose={props.onClose} layer="top" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={loc.keyBpm.title}
        subtitle={props.currentTrackTitle || loc.keyBpm.currentTrack}
        icon={<Activity size={20} />}
        onClose={props.onClose}
        closeLabel={loc.common.close}
      />
      {/* Each track starts with its own values. */}
      <KeyBpmEditor key={props.currentTrackId ?? props.currentTrackPath} {...props} />
    </ModalShell>
  );
}

function KeyBpmEditor({
  onClose,
  currentTrackId,
  currentTrackPath,
  pitchSemitones,
  tempoRatio,
  rateRatio,
  onPitchChange,
  onTempoChange,
  onTrackKeyBpmUpdated,
  currentLang,
}: KeyBpmModalProps) {
  const loc = getTranslations(currentLang);
  const id = useId();
  const cacheId = currentTrackId ?? currentTrackPath;
  const [cached] = useState(() => readCachedKeyBpm({ id: currentTrackId, uri: currentTrackPath }));
  const [values, setValues] = useState<KeyBpmValues>({
    baseKeyIndex: cached?.baseKeyIndex ?? 0,
    isMinor: cached?.isMinor ?? false,
    baseBpm: cached?.bpm ?? DEFAULT_BPM,
    source: isSource(cached?.source) ? cached.source : 'manual',
  });
  const [detection, setDetection] = useState<Detection>({ status: 'idle' });
  const isDetecting = detection.status === 'running';
  const tapTimesRef = useRef<number[]>([]);
  const [tapActive, setTapActive] = useState(false);

  // A new callback of the parent must not start another detection.
  const onUpdatedRef = useRef(onTrackKeyBpmUpdated);
  useEffect(() => {
    onUpdatedRef.current = onTrackKeyBpmUpdated;
  }, [onTrackKeyBpmUpdated]);

  /** Measures the track. A result that comes after a track change is still stored for its own track. */
  const detect = useCallback(
    async (path: string, forceRecompute: boolean) => {
      setDetection({ status: 'running' });
      try {
        const res = await invoke<TrackKeyBpm>('detect_track_key_bpm', {
          path,
          trackId: currentTrackId ?? null,
          forceRecompute,
        });
        const detected: KeyBpmValues = {
          baseKeyIndex: res.base_key_index,
          isMinor: res.is_minor,
          baseBpm: res.bpm,
          source: res.source,
        };
        setValues(detected);
        setDetection({ status: 'idle' });
        writeCachedKeyBpm(currentTrackId ?? path, detected);
        if (currentTrackId) onUpdatedRef.current?.(currentTrackId, res.bpm, res.camelot || res.key_name);
      } catch (e: unknown) {
        console.warn('Key/BPM detection failed:', errorMessage(e));
        setDetection({ status: 'failed', error: errorMessage(e) });
      }
    },
    [currentTrackId],
  );

  const hasCachedKey = cached?.baseKeyIndex !== undefined;
  useEffect(() => {
    if (!hasCachedKey && currentTrackPath) void detect(currentTrackPath, false);
  }, [hasCachedKey, currentTrackPath, detect]);

  const edit = (change: Partial<KeyBpmValues>) => setValues({ ...values, ...change, source: 'manual' });

  /** Saves and closes; the dialog stays open with the reason when the library refuses. */
  const saveForTrack = async () => {
    if (currentTrackId) {
      const keyName = keyNameOf(values.baseKeyIndex, values.isMinor);
      try {
        await invoke('save_track_key_bpm', { trackId: currentTrackId, bpm: values.baseBpm, keyName });
      } catch (e: unknown) {
        setDetection({ status: 'failed', error: errorMessage(e) });
        return;
      }
      onTrackKeyBpmUpdated?.(currentTrackId, values.baseBpm, keyName);
    }
    if (cacheId) writeCachedKeyBpm(cacheId, { ...values, source: 'manual' });
    onClose();
  };

  const handleTap = () => {
    const now = performance.now();
    setTapActive(true);
    setTimeout(() => setTapActive(false), 150);

    const taps = [...tapTimesRef.current.filter((t) => now - t < 3000), now];
    tapTimesRef.current = taps;
    if (taps.length < 2) return;
    const averageMs = (now - taps[0]) / (taps.length - 1);
    const baseBpm = Math.round((60000 / averageMs) * 10) / 10;
    if (baseBpm < MIN_BPM || baseBpm > MAX_BPM) return;
    edit({ baseBpm });
    // Kept like a saved value, so the tapped tempo is there when the dialog opens again.
    if (cacheId) writeCachedKeyBpm(cacheId, { ...values, baseBpm, source: 'manual' });
  };

  // The rate works like tape speed (tempo and pitch together), so it shifts the key too.
  const totalSemitones = totalPitchShiftSemitones(pitchSemitones, rateRatio);
  const outputKeyIndex = transposeKeyIndex(values.baseKeyIndex, totalSemitones);
  const speed = tempoRatio * rateRatio;
  const speedPercent = Math.round((speed - 1) * 100);
  const source = SOURCES[values.source];

  return (
    <>
      <ModalBody className="flex flex-col gap-5">
        {/* Where the key and BPM came from, and re-detection */}
        <Card padding="xs" className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-ui" role="status">
            {isDetecting ? (
              <>
                <Spinner size="sm" />
                <span className="font-semibold text-accent-cyan">{loc.keyBpm.analyzing}</span>
              </>
            ) : (
              <>
                <Sparkles size={16} />
                <span className="text-fg-secondary">{loc.keyBpm.detectionSource}</span>
                <Badge tone={source.tone}>{loc.keyBpm[source.label]}</Badge>
                {detection.status === 'failed' && (
                  <span className="ml-1.5 text-xs text-accent-red">({detection.error})</span>
                )}
              </>
            )}
          </div>

          <Button
            size="sm"
            onClick={() => currentTrackPath && detect(currentTrackPath, true)}
            disabled={isDetecting || !currentTrackPath || isStreamUri(currentTrackPath)}
          >
            <Wand2 />
            {loc.keyBpm.autoDetect}
          </Button>
        </Card>

        {/* The original key and tempo next to the result after pitch, tempo and rate */}
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-4">
          <Card padding="none" className="flex flex-col gap-3 p-4.5">
            <div className="flex items-center justify-between">
              <span className="label-caps">{loc.keyBpm.originalSource}</span>
              <Badge size="xs">1.0x • 0.0 st</Badge>
            </div>
            <KeyReadout
              label={loc.keyBpm.baseKey}
              keyName={keyNameOf(values.baseKeyIndex, values.isMinor)}
              camelotTone="pink"
              camelotTitle={loc.keyBpm.camelotNotation}
            />
            <div className="border-t border-line pt-2.5">
              <div className="mb-1 text-xs text-fg-muted">{loc.keyBpm.bpmTempoLabel}</div>
              <div className="text-2xl font-bold text-fg">
                {values.baseBpm.toFixed(1)} <span className="text-sm font-semibold">BPM</span>
              </div>
            </div>
          </Card>

          <div className="flex flex-col items-center gap-1.5" aria-hidden="true">
            <ArrowRight size={24} />
            <span className="text-xxs font-semibold text-fg-secondary">DSP</span>
          </div>

          <Card padding="none" highlight="cyan" className="flex flex-col gap-3 p-4.5">
            <div className="flex items-center justify-between">
              <span className="label-caps text-accent-cyan">{loc.keyBpm.outputDsp}</span>
              <Badge tone="cyan" size="xs" mono>
                {totalSemitones > 0 ? `+${totalSemitones.toFixed(1)}` : totalSemitones.toFixed(1)} st
              </Badge>
            </div>
            <KeyReadout
              label={loc.keyBpm.transposedKey}
              keyName={keyNameOf(outputKeyIndex, values.isMinor)}
              camelotTone="cyan"
              camelotTitle={loc.keyBpm.camelotNotation}
            />
            <div className="border-t border-line pt-2.5">
              <div className="mb-1 text-xs text-fg-muted">{loc.keyBpm.effectiveBpm}</div>
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold text-accent-cyan">
                  {(values.baseBpm * speed).toFixed(1)} <span className="text-sm font-semibold">BPM</span>
                </span>
                {speedPercent !== 0 && (
                  <span className="text-xs font-bold text-fg-secondary">
                    ({speedPercent > 0 ? `+${speedPercent}` : speedPercent}%)
                  </span>
                )}
              </div>
            </div>
          </Card>
        </div>

        {/* Manual key: scale and root note */}
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <span id={`${id}-key`} className="text-sm font-semibold">
              {loc.keyBpm.manualOverride}
            </span>
            <SegmentedControl
              size="sm"
              label={loc.keyBpm.scaleLabel}
              value={values.isMinor ? 'minor' : 'major'}
              onChange={(scale) => edit({ isMinor: scale === 'minor' })}
              items={[
                { value: 'major', label: 'Major (Dur)' },
                { value: 'minor', label: 'Minor (Moll)' },
              ]}
            />
          </div>
          <div role="group" aria-labelledby={`${id}-key`} className="grid grid-cols-12 gap-1">
            {CHROMATIC_NOTES.map((note, idx) => (
              <Chip
                key={note}
                pressed={values.baseKeyIndex === idx}
                onClick={() => edit({ baseKeyIndex: idx })}
                size="md"
                className="px-0.5"
              >
                {note}
              </Chip>
            ))}
          </div>
        </div>

        {/* Manual BPM and tap tempo */}
        <Card padding="row" className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <label htmlFor={`${id}-bpm`} className="text-sm font-semibold">
              {loc.keyBpm.baseBpm}
            </label>
            <div className="flex items-center gap-1">
              <IconButton
                size="sm"
                variant="secondary"
                label="−1 BPM"
                onClick={() => edit({ baseBpm: Math.max(MIN_BPM, values.baseBpm - 1) })}
              >
                <Minus />
              </IconButton>
              <TextField
                id={`${id}-bpm`}
                size="sm"
                type="number"
                step={0.5}
                min={MIN_BPM}
                max={MAX_BPM}
                value={values.baseBpm}
                onChange={(e) => edit({ baseBpm: Number(e.target.value) || DEFAULT_BPM })}
                className="w-17.5 text-center font-bold"
              />
              <IconButton
                size="sm"
                variant="secondary"
                label="+1 BPM"
                onClick={() => edit({ baseBpm: Math.min(MAX_BPM, values.baseBpm + 1) })}
              >
                <Plus />
              </IconButton>
            </div>
          </div>

          {/* Flashes on each tap */}
          <Button variant={tapActive ? 'tinted' : 'secondary'} tone="cyan" onClick={handleTap}>
            <Activity />
            {loc.keyBpm.tapTempo}
          </Button>
        </Card>
      </ModalBody>

      {/* Quick transposition and save */}
      <ModalFooter className="justify-between">
        <div className="flex items-center gap-2">
          <span className="text-ui text-fg-muted">{loc.keyBpm.quickShift}</span>
          <Button onClick={() => onPitchChange(pitchSemitones - 1)}>{loc.keyBpm.semitoneDown}</Button>
          <Button onClick={() => onPitchChange(pitchSemitones + 1)}>{loc.keyBpm.semitoneUp}</Button>
          <Button
            variant="ghost"
            onClick={() => {
              onPitchChange(0);
              onTempoChange(1.0);
            }}
          >
            <RotateCcw /> {loc.dsp.reset}
          </Button>
        </div>
        <Button
          variant="primary"
          disabled={isDetecting}
          onClick={() => void saveForTrack()}
        >
          <Check />
          {loc.keyBpm.saveAndClose}
        </Button>
      </ModalFooter>
    </>
  );
}
