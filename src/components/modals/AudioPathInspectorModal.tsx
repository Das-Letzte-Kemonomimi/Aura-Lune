import React, { useId, useMemo, useState } from 'react';
import { HelpCircle, Pause, Radio, RotateCcw, ShieldCheck, Sliders } from '../ui/icons';
import { type Language, type Translations, getTranslations } from '../../i18n';
import type { AudioOutputs } from '../../types/audioDevices';
import type { PlaybackStatus, ProcessingStage } from '../../types/playback';
import { fmt } from '../../utils/fmt';
import { Button, IconTile, ModalBody, ModalFooter, ModalHeader, ModalShell } from '../ui';
import type { ToneOrNeutral } from '../ui';
import { AudioPathNode } from './audio-path/AudioPathNode';
import {
  type AudioPathTrackInfo,
  type AudioPathView,
  type PathVerdict,
  type StageTarget,
  audioPathView,
} from './audio-path/audioPathModel';

export type { AudioPathTrackInfo };

interface AudioPathInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  status: PlaybackStatus;
  currentTrack?: AudioPathTrackInfo | null;
  outputs?: AudioOutputs | null;
  /** The user's own preamp, without what the equalizers add. */
  preampDb?: number;
  currentLang?: Language;
  onResetBitPerfect?: () => void;
  onTurnOffStage?: (stage: ProcessingStage) => Promise<void>;
  /** Opens the controls of a stage; the caller closes the inspector. */
  onOpenTarget?: (target: StageTarget) => void;
}

const VERDICT_LOOK: Record<PathVerdict, { tone: ToneOrNeutral; icon: React.ReactNode }> = {
  'bit-perfect': { tone: 'green', icon: <ShieldCheck /> },
  processed: { tone: 'cyan', icon: <Sliders /> },
  idle: { tone: 'neutral', icon: <Pause /> },
  unknown: { tone: 'neutral', icon: <HelpCircle /> },
};

function verdictText({ verdict, stages }: AudioPathView, { audioPath: t }: Translations): { title: string; hint: string } {
  switch (verdict) {
    case 'bit-perfect':
      return { title: t.verdictBitPerfect, hint: t.bitPerfectSummary };
    case 'processed':
      return { title: fmt(t.verdictProcessed, stages.length), hint: t.processedSummary };
    case 'idle':
      return { title: t.verdictIdle, hint: t.verdictIdleHint };
    case 'unknown':
      return { title: t.verdictUnknown, hint: t.verdictUnknownHint };
  }
}

/** Answers "is this bit-perfect, and if not, why?": the verdict, then the path from file to device. */
export const AudioPathInspectorModal: React.FC<AudioPathInspectorModalProps> = ({
  isOpen,
  onClose,
  status,
  currentTrack,
  outputs = null,
  preampDb = 0,
  currentLang = 'en',
  onResetBitPerfect,
  onTurnOffStage,
  onOpenTarget,
}) => {
  const titleId = useId();
  const [busyStage, setBusyStage] = useState<ProcessingStage | null>(null);
  const loc = getTranslations(currentLang);
  const view = useMemo(
    () => audioPathView({ status, track: currentTrack, outputs, preampDb, loc }),
    [status, currentTrack, outputs, preampDb, loc],
  );
  if (!isOpen) return null;

  const t = loc.audioPath;
  const { tone, icon } = VERDICT_LOOK[view.verdict];
  const { title, hint } = verdictText(view, loc);
  const item = status.current_track;
  const nodes = [view.file, ...view.stages, view.output, view.device].filter((node) => node !== null);

  const turnOff = async (stage: ProcessingStage) => {
    setBusyStage(stage);
    try {
      await onTurnOffStage?.(stage);
    } finally {
      setBusyStage(null);
    }
  };

  return (
    <ModalShell onClose={onClose} layer="studio" size="md" labelledBy={titleId}>
      <ModalHeader
        titleId={titleId}
        title={t.title}
        subtitle={item ? [item.title, item.artist].filter(Boolean).join(' · ') : undefined}
        icon={<Radio size={20} />}
        onClose={onClose}
        closeLabel={loc.common.close}
      />

      <ModalBody className="flex flex-col gap-5">
        <div role="status" className="flex items-center gap-4">
          <IconTile size="lg" tone={tone} className="[&_svg]:size-6">
            {icon}
          </IconTile>
          <div className="min-w-0">
            <p className="text-lg font-bold text-fg">{title}</p>
            <p className="text-ui text-fg-secondary">{hint}</p>
          </div>
        </div>

        {nodes.length > 0 && (
          <ol aria-label={t.chain}>
            {nodes.map((node, index) => (
              <AudioPathNode
                key={node.id}
                node={node}
                isLast={index === nodes.length - 1}
                loc={loc}
                busy={busyStage !== null}
                onTurnOff={onTurnOffStage && ((stage) => void turnOff(stage))}
                onOpen={onOpenTarget}
              />
            ))}
          </ol>
        )}
      </ModalBody>

      <ModalFooter className="justify-between">
        {onResetBitPerfect && view.canReset ? (
          <Button onClick={onResetBitPerfect}>
            <RotateCcw />
            {t.resetBtn}
          </Button>
        ) : (
          <span />
        )}
        <Button onClick={onClose}>{loc.common.close}</Button>
      </ModalFooter>
    </ModalShell>
  );
};
