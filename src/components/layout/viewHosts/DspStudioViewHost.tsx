import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useModalActions,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
} from '../../../contexts/appContexts';
import { DspStudioView } from '../../../views/dsp/DspStudioView';

/** The DSP studio with its values from the app contexts. */
export function DspStudioViewHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const modalActions = useModalActions();
  const dsp = useDspState();
  const dspActions = useDspActions();
  const playback = usePlaybackState();
  const libraryActions = useLibraryActions();

  return (
    <DspStudioView
      uiScale={prefs.uiScale}
      loc={prefs.loc}
      language={prefs.language}
      currentLang={prefs.language}
      status={playback.status}
      activeTrackKeyBpm={playback.activeTrackKeyBpm}
      dspAutoStartup={dsp.dspAutoStartup}
      dspDefaultEngine={dsp.dspDefaultEngine}
      dspBlockSize={dsp.dspBlockSize}
      dspCombination={playback.dspCombination}
      bassBoost={dsp.bassBoost}
      lastBassBoostRef={dsp.lastBassBoostRef}
      stereoWidenerActive={dsp.stereoWidenerActive}
      stereoWidenerAmount={dsp.stereoWidenerAmount}
      limiterEnabled={dsp.limiterEnabled}
      crossfeedEnabled={dsp.crossfeedEnabled}
      crossfeedPreset={dsp.crossfeedPreset}
      crossfeedFcut={dsp.crossfeedFcut}
      crossfeedFeed={dsp.crossfeedFeed}
      reverbEnabled={dsp.reverbEnabled}
      reverbRoomSize={dsp.reverbRoomSize}
      reverbDamping={dsp.reverbDamping}
      reverbWidth={dsp.reverbWidth}
      reverbLevel={dsp.reverbLevel}
      presets={dsp.presets}
      eqAutoStartup={dsp.eqAutoStartup}
      selectedEqPreset={dsp.selectedEqPreset}
      eqPresets={dsp.eqPresets}
      newPresetName={dsp.newPresetName}
      setNewPresetName={dspActions.setNewPresetName}
      handleToggleDspAutoStartup={dspActions.handleToggleDspAutoStartup}
      handleSaveDspStartupDefault={dspActions.handleSaveDspStartupDefault}
      handleResetDsp={dspActions.handleResetDsp}
      handleEngineChange={dspActions.handleEngineChange}
      handleSetDspBlockSize={dspActions.handleSetDspBlockSize}
      handlePitchChange={dspActions.handlePitchChange}
      handleTempoChange={dspActions.handleTempoChange}
      handleRateChange={dspActions.handleRateChange}
      handleBassBoostChange={dspActions.handleBassBoostChange}
      handleToggleStereoWidener={dspActions.handleToggleStereoWidener}
      handleStereoWidenerAmountChange={dspActions.handleStereoWidenerAmountChange}
      handleToggleLimiter={dspActions.handleToggleLimiter}
      handleSetCrossfeed={dspActions.handleSetCrossfeed}
      handleUpdateReverb={dspActions.handleUpdateReverb}
      handleLoadPreset={dspActions.handleLoadPreset}
      handleSavePreset={dspActions.handleSavePreset}
      handleApplySignatureProfile={libraryActions.handleApplySignatureProfile}
      handleToggleEqAutoStartup={dspActions.handleToggleEqAutoStartup}
      handleApplyEqPreset={dspActions.handleApplyEqPreset}
      handleResetEq={dspActions.handleResetEq}
      handleEqToggle={dspActions.handleEqToggle}
      handleEqBandChange={dspActions.handleEqBandChange}
      preampDb={dsp.preampDb}
      preampAuto={dsp.preampAuto}
      autoPreampValue={dsp.autoPreampValue}
      handlePreampChange={dspActions.handlePreampChange}
      handleTogglePreampAuto={dspActions.handleTogglePreampAuto}
      handleResetClipIndicator={dspActions.handleResetClipIndicator}
      setIsParametricEqOpen={modalActions.setIsParametricEqOpen}
      setIsAutoEqOpen={modalActions.setIsAutoEqOpen}
      setIsDynamicsStudioOpen={modalActions.setIsDynamicsStudioOpen}
      showMessage={prefsActions.showMessage}
    />
  );
}
