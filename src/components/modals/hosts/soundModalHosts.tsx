import React, { useEffect } from 'react';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  usePlaybackActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../../contexts/appContexts';
import type { StageTarget } from '../audio-path/audioPathModel';

const AudioPathInspectorModal = React.lazy(() => import('../AudioPathInspectorModal').then((m) => ({ default: m.AudioPathInspectorModal })));
const AnalogLoFiModal = React.lazy(() => import('../AnalogLoFiModal').then((m) => ({ default: m.AnalogLoFiModal })));
const AudioHealthCheckModal = React.lazy(() => import('../AudioHealthCheckModal').then((m) => ({ default: m.AudioHealthCheckModal })));
const SoundscapeModal = React.lazy(() => import('../SoundscapeModal').then((m) => ({ default: m.SoundscapeModal })));
const HarmonicSuggesterHost = React.lazy(() => import('../HarmonicSuggesterHost').then((m) => ({ default: m.HarmonicSuggesterHost })));
const AutoEqModal = React.lazy(() => import('../AutoEqModal').then((m) => ({ default: m.AutoEqModal })));
const ParametricEqModal = React.lazy(() => import('../ParametricEqModal').then((m) => ({ default: m.ParametricEqModal })));
const DynamicsStudioModal = React.lazy(() => import('../DynamicsStudioModal').then((m) => ({ default: m.DynamicsStudioModal })));

const FLAT_BANDS = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];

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
      isOpen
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
      isOpen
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
  return <AudioHealthCheckModal isOpen onClose={() => setIsHealthCheckModalOpen(false)} currentLang={language} />;
}

/** Background sounds. */
export function SoundscapeModalHost() {
  const { language } = usePreferencesState();
  const { setIsSoundscapeOpen } = useModalActions();
  return <SoundscapeModal isOpen onClose={() => setIsSoundscapeOpen(false)} currentLang={language} />;
}

/** Suggests what mixes well with the playing track. */
export function HarmonicSuggesterModalHost() {
  const { language, loc } = usePreferencesState();
  const { showMessage } = usePreferencesActions();
  const { status, currentPlayingTrack } = usePlaybackState();
  const { handleNext, addTrackToQueue, addTrackNextToQueue, enqueueMixNextTrack } = usePlaybackActions();
  const { crossfadeDuration } = useDspState();
  const { handleCrossfadeDurationChange, handleTempoChange } = useDspActions();
  const { albums } = useLibraryState();
  const { handlePlayLibraryTrack, handleTrackKeyBpmUpdated } = useLibraryActions();
  const { setIsHarmonicSuggesterOpen } = useModalActions();

  return (
    <HarmonicSuggesterHost
      onClose={() => setIsHarmonicSuggesterOpen(false)}
      currentPlayingTrack={currentPlayingTrack}
      status={status}
      albums={albums}
      crossfadeDuration={crossfadeDuration}
      onSetCrossfadeDuration={handleCrossfadeDurationChange}
      onTrackKeyBpmUpdated={handleTrackKeyBpmUpdated}
      enqueueMixNextTrack={enqueueMixNextTrack}
      onNext={handleNext}
      onPlayLibraryTrack={handlePlayLibraryTrack}
      onAddTrackNextToQueue={addTrackNextToQueue}
      onAddTrackToQueue={addTrackToQueue}
      onTempoChange={handleTempoChange}
      showMessage={showMessage}
      language={language}
      loc={loc}
    />
  );
}

/** Headphone correction profiles. */
export function AutoEqModalHost() {
  const { language } = usePreferencesState();
  const { status } = usePlaybackState();
  const { handleApplyAutoEqProfile, handleResetEq } = useDspActions();
  const { setIsAutoEqOpen } = useModalActions();

  return (
    <AutoEqModal
      isOpen
      onClose={() => setIsAutoEqOpen(false)}
      currentBands={status.equalizer_bands || FLAT_BANDS}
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
  return <ParametricEqModal isOpen onClose={() => setIsParametricEqOpen(false)} currentLang={language} />;
}

/** Compressor, saturation and limiter. */
export function DynamicsStudioModalHost() {
  const { language } = usePreferencesState();
  const { setIsDynamicsStudioOpen } = useModalActions();
  const { limiterEnabled } = useDspState();
  const { applyLimiter } = useDspActions();
  return (
    <DynamicsStudioModal
      isOpen
      onClose={() => setIsDynamicsStudioOpen(false)}
      currentLang={language}
      limiterEnabled={limiterEnabled}
      applyLimiter={applyLimiter}
    />
  );
}
