import React from 'react';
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
} from '../../../contexts/appContexts';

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
  const { handleResetBitPerfect } = useDspActions();
  const { setIsAudioPathModalOpen } = useModalActions();

  return (
    <AudioPathInspectorModal
      isOpen
      onClose={() => setIsAudioPathModalOpen(false)}
      status={status}
      currentTrack={currentPlayingTrack}
      currentLang={language}
      onResetBitPerfect={handleResetBitPerfect}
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
  const { tracks, albums } = useLibraryState();
  const { handlePlayLibraryTrack, handleTrackKeyBpmUpdated } = useLibraryActions();
  const { setIsHarmonicSuggesterOpen } = useModalActions();

  return (
    <HarmonicSuggesterHost
      onClose={() => setIsHarmonicSuggesterOpen(false)}
      currentPlayingTrack={currentPlayingTrack}
      status={status}
      tracks={tracks}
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
  return <DynamicsStudioModal isOpen onClose={() => setIsDynamicsStudioOpen(false)} currentLang={language} />;
}
