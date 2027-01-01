import { useEffect, useState } from 'react';
import { Mic, Disc, Radio, Sliders, Sparkles, Play, RotateCcw } from '../ui/icons';
import { errorMessage, invoke } from '../../api/ipc';
import type { StemSeparationData, StemMixerState } from '../../types/analysis';
import { getTranslations, type Language } from '../../i18n';
import { useTauriEvent } from '../../hooks/useTauriEvent';
import { cn } from '../../utils/cn';
import { fmt } from '../../utils/fmt';
import { isRemoteUri } from '../../utils/providerUri';
import { Button, Callout, Card, Chip, DoneCheck, EmptyState, LoadingBlock, ProgressBar, RangeSlider } from '../ui';
import { StemLimitNotice } from './stem-studio/StemLimitNotice';
import { textTones } from '../ui/tones';

interface StemMixerPanelProps {
  trackId?: number;
  trackPath?: string;
  currentLang: Language;
}

interface StemProgressPayload {
  track_id: number;
  progress: number;
  message: string;
}

const INITIAL_MIXER: StemMixerState = {
  enabled: false,
  vocals_volume: 1.0,
  drums_volume: 1.0,
  bass_volume: 1.0,
  other_volume: 1.0,
  piano_volume: 1.0,
  guitar_volume: 1.0,
  vocals_mute: false,
  drums_mute: false,
  bass_mute: false,
  other_mute: false,
  piano_mute: false,
  guitar_mute: false,
  karaoke_mode: false,
};

const STEMS = [
  { id: 'vocals', label: 'channelVocals', icon: <Mic size={16} />, tone: 'pink' },
  { id: 'drums', label: 'channelDrums', icon: <Disc size={16} />, tone: 'amber' },
  { id: 'bass', label: 'channelBass', icon: <Radio size={16} />, tone: 'cyan' },
  { id: 'other', label: 'channelOther', icon: <Sliders size={16} />, tone: 'purple' },
] as const;

/** Separates a library track into four stems and mixes them. Give it a `key` per track. */
export function StemMixerPanel({ trackId, trackPath, currentLang }: StemMixerPanelProps) {
  const t = getTranslations(currentLang);
  // Stems are stored against a library track, which a stream or a file outside the library is not.
  const source = trackId && trackPath && !isRemoteUri(trackPath) ? { trackId, path: trackPath } : null;
  /** `undefined` until the library answered whether the track has stems. */
  const [stems, setStems] = useState<StemSeparationData | null | undefined>(trackId ? undefined : null);
  /** The running separation. */
  const [separation, setSeparation] = useState<{ progress: number; message: string } | null>(null);
  /** The listener saw the separation end here. */
  const [justSeparated, setJustSeparated] = useState(false);
  /** The song is changing between its stems and the original. */
  const [switching, setSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mixer, setMixer] = useState(INITIAL_MIXER);

  useTauriEvent<StemProgressPayload>('auralune://stem-progress', ({ track_id, progress, message }) => {
    if (track_id === trackId) setSeparation((running) => running && { progress, message });
  });

  useEffect(() => {
    if (!trackId) return;
    const readStems = async () => {
      try {
        setStems((await invoke<StemSeparationData | null>('get_track_stems', { trackId })) ?? null);
        setMixer(await invoke<StemMixerState>('get_stem_mixer_state'));
      } catch (err: unknown) {
        setStems((known) => known ?? null);
        setError(errorMessage(err));
      }
    };
    void readStems();
  }, [trackId]);

  const startSeparation = async () => {
    if (!source) return;
    setError(null);
    setSeparation({ progress: 0.05, message: t.stems.initSeparation });
    try {
      setStems(await invoke<StemSeparationData>('start_stem_separation', source));
      setJustSeparated(true);
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setSeparation(null);
    }
  };

  const switchSource = async (change: () => Promise<unknown>) => {
    setSwitching(true);
    setError(null);
    try {
      await change();
    } catch (err: unknown) {
      setError(errorMessage(err));
    } finally {
      setSwitching(false);
    }
  };

  const loadStemsToPlayer = () =>
    switchSource(async () => setMixer(await invoke<StemMixerState>('load_track_stems', { trackId })));

  const restoreOriginalTrack = () =>
    switchSource(async () => {
      await invoke('restore_original_track');
      setMixer((prev) => ({ ...prev, enabled: false }));
    });

  const updateMixer = async (newMixer: StemMixerState) => {
    setMixer(newMixer);
    try {
      await invoke('set_stem_mixer_state', { statePayload: newMixer });
    } catch (err: unknown) {
      setError(errorMessage(err));
    }
  };

  if (stems === undefined) return <LoadingBlock label={t.common.loading} />;

  return (
    <div className="flex w-full flex-col gap-4">
      {/* Status and quick actions */}
      <Card padding="row" className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-ui text-fg-secondary tabular-nums">
          {(separation || justSeparated) && (
            <>
              <DoneCheck done={!separation} />
              <span role="status">{separation ? separation.message : t.stems.separationDone}</span>
              {separation && `${Math.round(separation.progress * 100)}%`}
            </>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          <Chip
            pressed={mixer.karaoke_mode}
            onClick={() => updateMixer({ ...mixer, karaoke_mode: !mixer.karaoke_mode })}
            size="md"
          >
            <Mic />
            {t.stems.karaokeMode}
          </Chip>

          {!mixer.enabled ? (
            <Button busy={switching} onClick={() => void loadStemsToPlayer()} disabled={!stems}>
              <Play />
              {t.stems.loadStemsBtn}
            </Button>
          ) : (
            <Button busy={switching} onClick={() => void restoreOriginalTrack()} title={t.stems.restoreOriginalTooltip}>
              <RotateCcw />
              {t.stems.returnToTrackBtn}
            </Button>
          )}
        </div>
      </Card>

      {error && <Callout tone="danger">{error}</Callout>}

      <StemLimitNotice trackId={trackId} separated={stems !== null} t={t} />

      {!stems ? (
        /* No stems yet: offer the separation */
        <Card padding="none">
          <EmptyState
            icon={<Sliders />}
            title={t.stems.separateStemsTitle}
            description={t.stems.separationDesc}
            action={
              separation ? (
                <ProgressBar value={separation.progress * 100} label={t.stems.separateStemsTitle} className="max-w-90" />
              ) : (
                <>
                  {!source && <Callout tone="amber">{t.common.needsLocalFile}</Callout>}
                  <Button variant="primary" size="lg" onClick={() => void startSeparation()} disabled={!source}>
                    <Sparkles />
                    {t.stems.startSeparation}
                  </Button>
                </>
              )
            }
          />
        </Card>
      ) : (
        /* The four stems */
        <div className="grid grid-cols-[repeat(auto-fit,minmax(--spacing(70),1fr))] gap-3.5">
          {STEMS.map(({ id, label, icon, tone }) => {
            const volumeKey = `${id}_volume` as const;
            const muteKey = `${id}_mute` as const;
            const isSolo = mixer.solo_stem === id;
            const isMuted = mixer[muteKey] || (id === 'vocals' && mixer.karaoke_mode);
            return (
              <Card
                key={id}
                padding="sm"
                highlight={isSolo ? 'amber' : isMuted && 'red'}
                className="flex flex-col gap-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className={cn('flex items-center', textTones[tone])}>{icon}</span>
                    <h3 className="text-ui font-semibold text-fg">{t.stems[label]}</h3>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Chip
                      size="xs"
                      tone="amber"
                      pressed={isSolo}
                      onClick={() => updateMixer({ ...mixer, solo_stem: isSolo ? undefined : id })}
                    >
                      {t.stems.solo}
                    </Chip>
                    <Chip
                      size="xs"
                      tone="red"
                      pressed={isMuted}
                      onClick={() => updateMixer({ ...mixer, [muteKey]: !mixer[muteKey] })}
                    >
                      {t.stems.mute}
                    </Chip>
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <RangeSlider
                    aria-label={fmt(t.stems.faderLabel, t.stems[label])}
                    min={0}
                    max={2}
                    step={0.05}
                    value={mixer[volumeKey]}
                    onChange={(volume) => updateMixer({ ...mixer, [volumeKey]: volume })}
                    className="flex-1"
                  />
                  <span className={cn('w-10.5 text-right font-mono text-ui font-semibold', isMuted ? 'text-fg-muted' : 'text-fg')}>
                    {Math.round(mixer[volumeKey] * 100)}%
                  </span>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
