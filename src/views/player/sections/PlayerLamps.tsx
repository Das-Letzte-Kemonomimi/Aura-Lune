import React from 'react';
import type { PlaybackStatus } from '../../../types/player';
import type { PlayerViewProps } from '../PlayerView';
import { Lamp } from '../../../components/player/Lamp';
import { isBitPerfect, processingStageNames } from '../../../utils/bitPerfect';
import { DSP_ENGINE_NAMES } from '../../../utils/dspEngines';
import { usePlatformCapabilities } from '../../../utils/platform';
import { isHiRes } from '../../library/sections/trackModel';
import { isSleepTimerActive, sleepTimerLabel } from './playerAtmosphereModel';
import { dspChangeText, formatReadout } from './playerDisplayModel';

export type PlayerLampsProps = Pick<
  PlayerViewProps,
  | 'loc'
  | 'currentPlayingTrack'
  | 'activeTrackKeyBpm'
  | 'dspCombination'
  | 'loopPointA'
  | 'loopPointB'
  | 'formatTimeMs'
  | 'setIsAudioPathModalOpen'
  | 'setIsLoopEditorOpen'
  | 'handleToggleStopAfterCurrent'
  | 'handleCancelSleepTimer'
  | 'sleepTimerRemainingSec'
  | 'sleepTimerTargetMode'
> & {
  status: PlaybackStatus;
};

/**
 * What is on right now, plus the file format. Together with the pressed buttons below it this is
 * the rule of the stage: nothing active may be hidden. The only section besides the Atmosphere menu that gets the
 * sleep countdown, which ticks once a second.
 */
export const PlayerLamps: React.FC<PlayerLampsProps> = React.memo(({
  activeTrackKeyBpm,
  currentPlayingTrack,
  dspCombination,
  formatTimeMs,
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
  const hasLoop = loopPointA !== null || loopPointB !== null;
  const sleeping = isSleepTimerActive(sleepTimerRemainingSec, sleepTimerTargetMode);
  const format = formatReadout(currentPlayingTrack);

  // What the listener hears: transposed key and tempo when pitch or speed is changed.
  const bpm = dspCombination.totalBpm ?? activeTrackKeyBpm?.bpm;
  const key = dspCombination.totalKey?.camelot ?? activeTrackKeyBpm?.key;
  const keyBpm = [bpm ? `${Math.round(bpm)} BPM` : null, key].filter(Boolean).join(' ');

  return (
    <div className="flex shrink-0 items-center gap-x-3 gap-y-0.5 group-data-[trim~=wrap]/foot:min-w-0 group-data-[trim~=wrap]/foot:shrink group-data-[trim~=wrap]/foot:flex-wrap">
      <Lamp tone={bitPerfect ? 'green' : 'cyan'} title={signalTitle} onClick={() => setIsAudioPathModalOpen(true)}>
        {bitPerfect ? loc.player.bitPerfect : change ? `DSP ${change}` : 'DSP'}
      </Lamp>
      <Lamp tone="purple" lit={Boolean(currentPlayingTrack && (currentPlayingTrack.channels ?? 2) >= 2)} title={loc.audioPath.stereo}>
        <span lang="ja">ステレオ</span>
      </Lamp>
      <Lamp tone="cyan" lit={Boolean(currentPlayingTrack && isHiRes(currentPlayingTrack))}>Hi-Res</Lamp>
      <Lamp
        tone="cyan"
        lit={hasLoop}
        title={hasLoop
          ? `${loopPointA !== null ? formatTimeMs(loopPointA) : '0:00.000'} – ${loopPointB !== null ? formatTimeMs(loopPointB) : '—'}\n${loc.player.editLoopTooltip}`
          : loc.player.loopAB}
        onClick={hasLoop ? () => setIsLoopEditorOpen(true) : undefined}
      >
        A-B
      </Lamp>
      <Lamp
        tone="purple"
        lit={sleeping}
        title={sleeping ? loc.player.turnOffSleepTimer : loc.player.sleepTimerOff}
        onClick={sleeping ? handleCancelSleepTimer : undefined}
      >
        {sleeping ? `${loc.player.lampSleep} ${sleepTimerLabel(loc, sleepTimerRemainingSec, sleepTimerTargetMode)}` : loc.player.lampSleep}
      </Lamp>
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

PlayerLamps.displayName = 'PlayerLamps';
