import React, { useEffect } from 'react';
import {
  useDspActions,
  useDspState,
  useModalActions,
  usePlaybackState,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import type { StageTarget } from '../audio-path/audioPathModel';

const AudioPathInspectorModal = React.lazy(() => import('../AudioPathInspectorModal').then((m) => ({ default: m.AudioPathInspectorModal })));
const AnalogLoFiModal = React.lazy(() => import('../AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal })));
const AudioHealthCheckModal = React.lazy(() => import('../AudioHealthCheckModal').then((m) => ({ default: m.AudioHealthCheckModal })));
const SoundscapeModal = React.lazy(() => import('../SoundscapeModal').then((m) => ({ default: m.SoundscapeModal })));
/** Suggests what mixes well with the playing track. */
export const HarmonicSuggesterModalHost = React.lazy(() => import('../HarmonicSuggesterHost').then((m) => ({ default: m.HarmonicSuggesterHost })));
const AutoEqModal = React.lazy(() => import('../AutoEqModal').then((m) => ({ default: m.AutoEqModal })));
const ParametricEqModal = React.lazy(() => import('../ParametricEqModal').then((m) => ({ default: m.ParametricEqModal })));
const DynamicsStudioModal = React.lazy(() => import('../DynamicsStudioModal').then((m) => ({ default: m.DynamicsStudioModal })));

/** Shows every stage between the file and the output. */
export function AudioPathModalHost() {
  const { language } = usePreferencesState();
  const { status, currentPlayingTrack } = usePlaybackState();
  const { outputs, preampDb } = useDspState();
  const { handleResetBitPerfect, handleTurnOffStage, refreshOutputs } = useDspActions();
  const { setIsAudioPathModalOpen, setIsParametricEqOpen, setIsDynamicsStudioOpen, openSettings } = useModalActions();
  const { setActiveTab, setIsBigScreen } = useShellActions();

  // The device or its format can change with the track, a plugged-in headset or the system settings.
  const trackUri = status.current_track?.uri;
  useEffect(() => {
    void refreshOutputs();
  }, [refreshOutputs, trackUri, status.state, status.audio_path?.output_sample_rate]);

  const openTarget = (target: StageTarget) => {
    setIsAudioPathModalOpen(false);
    switch (target) {
      case 'dsp':
        setIsBigScreen(false);
        setActiveTab('dsp');
        break;
      case 'parametricEq':
        setIsParametricEqOpen(true);
        break;
      case 'dynamics':
        setIsDynamicsStudioOpen(true);
        break;
      case 'playbackSettings':
        openSettings('playback');
        break;
    }
  };

  return (
    <AudioPathInspectorModal
      onClose={() => setIsAudioPathModalOpen(false)}
      status={status}
      currentTrack={currentPlayingTrack}
      outputs={outputs}
      preampDb={preampDb}
      currentLang={language}
      onResetBitPerfect={handleResetBitPerfect}
      onTurnOffStage={handleTurnOffStage}
      onOpenTarget={openTarget}
    />
  );
}

/** Vinyl and tape effects. */
export function LoFiModalHost() {
  const { language } = usePreferencesState();
  const { status } = usePlaybackState();
  const { setIsLoFiModalOpen } = useModalActions();

  return (
    <AnalogLoFiModal
      onClose={() => setIsLoFiModalOpen(false)}
      isPlaying={status.state === 'Playing'}
      currentLang={language}
    />
  );
}

/** Tests the audio environment. */
export function HealthCheckModalHost() {
  const { language } = usePreferencesState();
  const { setIsHealthCheckModalOpen } = useModalActions();
  return <AudioHealthCheckModal onClose={() => setIsHealthCheckModalOpen(false)} currentLang={language} />;
}

/** Background sounds. */
export function SoundscapeModalHost() {
  const { language } = usePreferencesState();
  const { setIsSoundscapeOpen } = useModalActions();
  return <SoundscapeModal onClose={() => setIsSoundscapeOpen(false)} currentLang={language} />;
}

/** Headphone correction profiles. */
export function AutoEqModalHost() {
  const { language } = usePreferencesState();
  const { handleApplyAutoEqProfile, handleResetEq } = useDspActions();
  const { setIsAutoEqOpen } = useModalActions();

  return (
    <AutoEqModal
      onClose={() => setIsAutoEqOpen(false)}
      onApplyProfile={async (bands, preampDb, profileName) => {
        if (await handleApplyAutoEqProfile(bands, preampDb, profileName)) setIsAutoEqOpen(false);
      }}
      onResetFlat={handleResetEq}
      currentLang={language}
    />
  );
}

/** The parametric equalizer. */
export function ParametricEqModalHost() {
  const { language } = usePreferencesState();
  const { setIsParametricEqOpen } = useModalActions();
  return <ParametricEqModal onClose={() => setIsParametricEqOpen(false)} currentLang={language} />;
}

/** Compressor, saturation and limiter. */
export function DynamicsStudioModalHost() {
  const { language } = usePreferencesState();
  const { setIsDynamicsStudioOpen } = useModalActions();
  const { limiterEnabled } = useDspState();
  const { applyLimiter } = useDspActions();
  return (
    <DynamicsStudioModal
      onClose={() => setIsDynamicsStudioOpen(false)}
      currentLang={language}
      limiterEnabled={limiterEnabled}
      applyLimiter={applyLimiter}
    />
  );
}
