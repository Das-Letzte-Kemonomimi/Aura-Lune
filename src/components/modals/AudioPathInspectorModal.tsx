import type { PlaybackStatus } from '../../types/playback';
import React, { useId } from 'react';
import {
  Radio,
  Cpu,
  Layers,
  Speaker,
  CheckCircle2,
  AlertCircle,
  Sparkles,
  ArrowRight,
  RotateCcw,
  Sliders,
  ShieldCheck,
} from '../ui/icons';
import { type Language, getTranslations } from '../../i18n';
import { fmt } from '../../utils/fmt';
import { cn } from '../../utils/cn';
import { formatHz } from '../player/audio-report/audioReportModel';
import {
  isBitPerfect as isPathBitPerfect,
  isOutputConversion,
  processingStageNames,
} from '../../utils/bitPerfect';
import { Badge, Button, ModalBody, ModalFooter, ModalHeader, ModalShell } from '../ui';

export interface AudioPathTrackInfo {
  id?: number;
  path?: string;
  format?: string | null;
  sample_rate?: number | null;
  bit_depth?: number | null;
  channels?: number | null;
}

interface AudioPathInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: PlaybackStatus;
  currentTrack?: AudioPathTrackInfo | null;
  currentLang?: Language;
  onResetBitPerfect?: () => void;
}

/**
 * The library record of the file that plays. The app's current track can fall back to the library
 * selection, which says nothing about a radio stream.
 */
function playingFile(status: PlaybackStatus, track: AudioPathTrackInfo | null | undefined) {
  const item = status.current_track;
  if (!item || !track) return null;
  const isSame = item.track_id != null ? track.id === item.track_id : track.path === item.uri;
  return isSame ? track : null;
}

/** One measured value under its label. */
const Stat: React.FC<{ label: string; value: string; className?: string }> = ({ label, value, className }) => (
  <div>
    <dt className="text-fg-muted">{label}</dt>
    <dd>
      <strong className={cn('text-fg', className)}>{value}</strong>
    </dd>
  </div>
);

export const AudioPathInspectorModal: React.FC<AudioPathInspectorModalProps> = ({
  isOpen,
  onClose,
  status,
  currentTrack,
  currentLang = 'pl',
  onResetBitPerfect,
}) => {
  const titleId = useId();
  const sourceId = useId();
  const dspId = useId();
  const outputId = useId();
  if (!isOpen) return null;

  const loc = getTranslations(currentLang);

  // The engine lists every stage that changes samples; the badge only reports it.
  const isBitPerfect = isPathBitPerfect(status);
  const stageNames = processingStageNames(loc, status.processing_stages);
  // The reset leaves the volume alone and cannot change what the output accepts, so offer it only
  // when something else is active.
  const canReset =
    status.processing_stages?.some((stage) => stage !== 'volume' && !isOutputConversion(stage)) ?? false;
  const isBypass = status.engine === 'Bypass';
  // Bypass keeps the chosen tempo and pitch for later, but does not apply them.
  const tempo = isBypass ? 1 : status.tempo_ratio;
  const pitch = isBypass ? 0 : status.pitch_semitones;
  const isDefaultTempo = Math.abs(tempo - 1) < 0.001;
  const isDefaultPitch = Math.abs(pitch) < 0.01;

  const { unknown } = loc.audioPath;
  const path = status.audio_path;
  const file = playingFile(status, currentTrack);
  const hz = (rate: number | null | undefined) => (rate ? formatHz(rate) : unknown);
  const format = file?.format?.toUpperCase() || unknown;
  const bitDepth = file?.bit_depth ? `${file.bit_depth}-bit` : unknown;
  const channels = file?.channels || path?.source_channels;
  const channelsText = channels ? (channels === 2 ? loc.audioPath.stereo : `${channels} ch`) : unknown;
  const latency = path?.dsp_latency_ms;
  const sink = path?.sink || unknown;

  const bandCount = status.equalizer_bands?.length;
  const equalizers = [
    status.equalizer_enabled &&
      (bandCount ? fmt(loc.audioPath.activeBands, bandCount) : loc.audioPath.stages.graphic_eq),
    status.parametric_eq_enabled && loc.audioPath.stages.parametric_eq,
  ].filter(Boolean);

  return (
    <ModalShell onClose={onClose} layer="studio" size="lg" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={
          <span className="flex items-center gap-2">
            {loc.audioPath.title}
            <Badge tone={isBitPerfect ? 'green' : 'cyan'} className="flex items-center gap-1">
              {isBitPerfect ? <ShieldCheck size={12} /> : <Sparkles size={12} />}
              {isBitPerfect ? loc.audioPath.badgeBitPerfect : loc.audioPath.badgeProcessed}
            </Badge>
          </span>
        }
        subtitle={loc.audioPath.subtitle}
        icon={<Radio size={20} />}
        tone={isBitPerfect ? 'green' : 'cyan'}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-4">
          {/* Signal Chain Flow Visualization */}
          <div
            className="flex items-center justify-between rounded-xl bg-black/25 px-4 py-3 text-xs text-fg-secondary"
          >
            <div className="flex items-center gap-1.5">
              <Layers size={14} />
              <strong>{loc.audioPath.source}</strong>
            </div>
            <ArrowRight size={13} className="text-fg-muted" />
            <div className="flex items-center gap-1.5">
              <Cpu size={14} />
              <strong>GStreamer</strong>
            </div>
            <ArrowRight size={13} className="text-fg-muted" />
            <div className="flex items-center gap-1.5">
              <Sliders size={14} className={isBitPerfect ? 'text-accent-green' : 'text-accent-cyan'} />
              <strong>{isBypass ? loc.audioPath.directBypass : status.engine}</strong>
            </div>
            <ArrowRight size={13} className="text-fg-muted" />
            <div className="flex items-center gap-1.5">
              <Speaker size={14} />
              <strong>{sink}</strong>
            </div>
          </div>

          {/* 1. Audio input source */}
          <section aria-labelledby={sourceId} className="rounded-xl bg-black/25 px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-ui font-bold text-fg">
                <Layers size={16} />
                <span id={sourceId}>{loc.audioPath.inputSource}</span>
              </div>
              <span className="text-xs text-fg-secondary">
                {status.current_track?.title || loc.audioPath.noTrack}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2.5 text-ui sm:grid-cols-4">
              <Stat label={loc.audioPath.format} value={format} />
              <Stat label={loc.audioPath.sampleRate} value={hz(file?.sample_rate || path?.source_sample_rate)} />
              <Stat label={loc.audioPath.bitDepth} value={bitDepth} />
              <Stat label={loc.audioPath.channels} value={channelsText} />
            </dl>
          </section>

          {/* 2. DSP processing & effects */}
          <section aria-labelledby={dspId} className="rounded-xl bg-black/25 px-4 py-3.5">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-2 text-ui font-bold text-fg">
                <Cpu size={16} />
                <span id={dspId}>{loc.audioPath.dspProcessing}</span>
              </div>
              <span
                className={cn('text-xs font-semibold', isBitPerfect ? 'text-accent-green' : 'text-accent-cyan')}
              >
                {isBypass ? loc.audioPath.directBypass : status.engine}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-2.5 text-ui sm:grid-cols-4">
              <Stat
                label={loc.audioPath.tempo}
                value={`${tempo.toFixed(2)}x`}
                className={cn(!isDefaultTempo && 'text-accent-cyan')}
              />
              <Stat
                label={loc.audioPath.pitch}
                value={`${pitch >= 0 ? '+' : ''}${pitch.toFixed(1)} st`}
                className={cn(!isDefaultPitch && 'text-accent-cyan')}
              />
              <Stat
                label={loc.audioPath.equalizer}
                value={equalizers.join(' + ') || loc.audioPath.eqOff}
                className={equalizers.length > 0 ? 'text-accent-cyan' : 'text-fg-secondary'}
              />
              <Stat
                label={loc.audioPath.dspLatency}
                value={latency == null ? unknown : `${latency.toFixed(1)} ms`}
              />
            </dl>
          </section>

          {/* 3. Audio output */}
          <section aria-labelledby={outputId} className="rounded-xl bg-black/25 px-4 py-3.5">
            <div className="mb-2 flex items-center gap-2 text-ui font-bold text-fg">
              <Speaker size={16} />
              <span id={outputId}>{loc.audioPath.outputSink}</span>
            </div>
            <dl className="grid grid-cols-2 gap-2.5 text-ui sm:grid-cols-3">
              <Stat label={loc.audioPath.outputFormat} value={path?.output_format || unknown} />
              <Stat label={loc.audioPath.sampleRate} value={hz(path?.output_sample_rate)} />
              <Stat label={loc.audioPath.playerBuffer} value={path ? `${path.buffer_ms} ms` : unknown} />
            </dl>
          </section>

          {/* Summary */}
          <div
            className={cn(
              'flex items-center gap-2.5 rounded-xl border px-3.5 py-3 text-ui text-fg-secondary',
              isBitPerfect ? 'bg-accent-green/10' : 'bg-accent-cyan/10',
              isBitPerfect ? 'border-accent-green/25' : 'border-accent-cyan/25',
            )}
          >
            {isBitPerfect ? (
              <CheckCircle2 size={18} className="shrink-0 text-accent-green" />
            ) : (
              <AlertCircle size={18} className="shrink-0 text-accent-cyan" />
            )}
            <div className="flex flex-col gap-2">
              <span>
                {isBitPerfect ? loc.audioPath.bitPerfectSummary : loc.audioPath.processedSummary}
              </span>
              {stageNames.length > 0 && (
                <ul aria-label={loc.audioPath.activeStages} className="flex flex-wrap gap-1.5">
                  {stageNames.map((name) => (
                    <li key={name}>
                      <Badge tone="cyan">{name}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
      </ModalBody>

      {/* Footer with the Bit-Perfect reset button */}
      <ModalFooter className="justify-between">
        {onResetBitPerfect && canReset ? (
          <Button variant="tinted" tone="green" onClick={onResetBitPerfect}>
            <RotateCcw />
            {loc.audioPath.resetBtn}
          </Button>
        ) : (
          <div />
        )}
        <Button onClick={onClose}>
          {loc.common.close}
        </Button>
      </ModalFooter>
    </ModalShell>
  );
};
