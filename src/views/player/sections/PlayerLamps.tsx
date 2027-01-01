import React from 'react';
import type { PlayerViewProps } from '../PlayerView';
import { Lamp } from '../../../components/player/Lamp';
import { isBitPerfect, processingStageNames } from '../../../utils/bitPerfect';
import { DSP_ENGINE_NAMES } from '../../../utils/dspEngines';
import { usePlatformCapabilities } from '../../../utils/platform';
import { formatTimeMs } from '../../../utils/timeFormat';
import { isHiRes } from '../../library/sections/trackModel';
import { isSleepTimerActive, sleepTimerLabel } from './playerAtmosphereModel';
import { dspChangeText, formatReadout } from './playerDisplayModel';

export type PlayerLampsProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'status'
  | 'currentPlayingTrack'
  | 'activeTrackKeyBpm'
  | 'dspCombination'
  | 'loopPointA'
  | 'loopPointB'
  | 'setIsAudioPathModalOpen'
  | 'setIsLoopEditorOpen'
  | 'handleToggleStopAfterCurrent'
  | 'handleCancelSleepTimer'
  | 'sleepTimerRemainingSec'
  | 'sleepTimerTargetMode'
>;

/** Key and tempo as heard: transposed when pitch or speed is changed. */
function keyBpmText(dsp: PlayerLampsProps['dspCombination'], track: PlayerLampsProps['activeTrackKeyBpm']): string {
  const bpm = dsp.totalBpm ?? track?.bpm;
  const key = dsp.totalKey?.camelot ?? track?.key;
  return [bpm ? `${Math.round(bpm)} BPM` : null, key].filter(Boolean).join(' ');
}

function LoopLamp({ loc, loopPointA, loopPointB, onEdit }: Pick<PlayerLampsProps, 'loc' | 'loopPointA' | 'loopPointB'> & { onEdit: () => void }) {
  if (loopPointA === null && loopPointB === null) return <Lamp tone="cyan" lit={false} title={loc.player.loopAB}>A-B</Lamp>;
  const range = `${formatTimeMs(loopPointA)} – ${loopPointB !== null ? formatTimeMs(loopPointB) : '—'}`;
  return <Lamp tone="cyan" title={`${range}\n${loc.player.editLoopTooltip}`} onClick={onEdit}>A-B</Lamp>;
}

type SleepLampProps = Pick<PlayerLampsProps, 'loc' | 'sleepTimerRemainingSec' | 'sleepTimerTargetMode' | 'handleCancelSleepTimer'>;

function SleepLamp({ loc, sleepTimerRemainingSec, sleepTimerTargetMode, handleCancelSleepTimer }: SleepLampProps) {
  const { lampSleep, sleepTimerOff, turnOffSleepTimer } = loc.player;
  if (!isSleepTimerActive(sleepTimerRemainingSec, sleepTimerTargetMode)) {
    return <Lamp tone="purple" lit={false} title={sleepTimerOff}>{lampSleep}</Lamp>;
  }
  return (
    <Lamp tone="purple" title={turnOffSleepTimer} onClick={handleCancelSleepTimer}>
      {`${lampSleep} ${sleepTimerLabel(loc, sleepTimerRemainingSec, sleepTimerTargetMode)}`}
    </Lamp>
  );
}

/**
 * What is on right now, plus the file format. Together with the pressed buttons below it this is
 * the rule of the stage: nothing active may be hidden. The only section besides the Atmosphere menu that gets the
 * sleep countdown, which ticks once a second.
 */
export const PlayerLamps: React.FC<PlayerLampsProps> = React.memo(({
  activeTrackKeyBpm,
  currentPlayingTrack,
  dspCombination,
  handleCancelSleepTimer,
  handleToggleStopAfterCurrent,
  loc,
  loopPointA,
  loopPointB,
  setIsAudioPathModalOpen,
  setIsLoopEditorOpen,
  sleepTimerRemainingSec,
  sleepTimerTargetMode,
  status,
}) => {
  const { audio_backend_label: backend } = usePlatformCapabilities();
  const bitPerfect = isBitPerfect(status);
  const stages = processingStageNames(loc, status.processing_stages);
  const signalTitle = [
    `${backend} • ${DSP_ENGINE_NAMES[status.engine]}`,
    stages.length > 0 && `${loc.audioPath.activeStages}: ${stages.join(', ')}`,
    loc.player.audioPathInspectorTooltip,
  ].filter(Boolean).join('\n');
  const change = dspChangeText(dspCombination);
  const format = formatReadout(currentPlayingTrack);
  const keyBpm = keyBpmText(dspCombination, activeTrackKeyBpm);

  return (
    <div className="flex shrink-0 items-center gap-x-3 gap-y-0.5 group-data-[trim~=wrap]/foot:min-w-0 group-data-[trim~=wrap]/foot:shrink group-data-[trim~=wrap]/foot:flex-wrap">
      <Lamp tone={bitPerfect ? 'green' : 'cyan'} title={signalTitle} onClick={() => setIsAudioPathModalOpen(true)}>
        {bitPerfect ? loc.player.bitPerfect : change ? `DSP ${change}` : 'DSP'}
      </Lamp>
      <Lamp tone="purple" lit={currentPlayingTrack !== null && currentPlayingTrack.channels >= 2} title={loc.audioPath.stereo}>
        <span lang="ja">ステレオ</span>
      </Lamp>
      <Lamp tone="cyan" lit={currentPlayingTrack !== null && isHiRes(currentPlayingTrack)}>Hi-Res</Lamp>
      <LoopLamp loc={loc} loopPointA={loopPointA} loopPointB={loopPointB} onEdit={() => setIsLoopEditorOpen(true)} />
      <SleepLamp
        loc={loc}
        sleepTimerRemainingSec={sleepTimerRemainingSec}
        sleepTimerTargetMode={sleepTimerTargetMode}
        handleCancelSleepTimer={handleCancelSleepTimer}
      />
      {status.stop_after_current && (
        <Lamp tone="amber" title={loc.player.turnOffStopAfter} onClick={handleToggleStopAfterCurrent}>
          {loc.player.lampStopAfter}
        </Lamp>
      )}
      {format && <span className="shrink-0 font-mono text-xs whitespace-nowrap text-fg-secondary">{format}</span>}
      {keyBpm && (
        <span className="shrink-0 font-mono text-xs whitespace-nowrap text-fg-secondary group-data-[trim~=key]/foot:hidden">{keyBpm}</span>
      )}
    </div>
  );
});
