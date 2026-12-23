import { useCallback, useEffect } from 'react';
import { errorMessage } from '../../api/ipc';
import { getSetting } from '../../api/settings';
import {
  useDspActions,
  useDspState,
  useLibraryActions,
  useLibraryState,
  useModalActions,
  useModalState,
  usePlaybackState,
  usePreferencesActions,
  usePreferencesState,
  useShellActions,
} from '../../contexts/appContexts';
import { targetSink } from '../settings/audio/outputModel';
import { OnboardingView } from './OnboardingView';
import { matchSystemLanguage } from './onboardingModel';

const FALLBACK_COVER = '/icon_lineout.png';

/** On a real first run, shows the setup in the system's language when the app speaks it. */
function useSystemLanguage(isFirstRun: boolean) {
  const { changeLanguage } = usePreferencesActions();
  useEffect(() => {
    if (!isFirstRun) return;
    let active = true;
    getSetting('app_language')
      .then((saved) => {
        const match = matchSystemLanguage(navigator.languages);
        if (active && saved === null && match) changeLanguage(match);
      })
      .catch((e: unknown) => console.warn('Failed to read app_language:', errorMessage(e)));
    return () => {
      active = false;
    };
  }, [changeLanguage, isFirstRun]);
}

/** The first-run setup with its values from the app contexts. */
export function OnboardingHost() {
  const prefs = usePreferencesState();
  const prefsActions = usePreferencesActions();
  const { onboardingCompleted } = useModalState();
  const { completeOnboarding } = useModalActions();
  const { setActiveTab } = useShellActions();
  const { outputs } = useDspState();
  const { refreshOutputs, handleSelectOutput } = useDspActions();
  const playback = usePlaybackState();
  const library = useLibraryState();
  const libraryActions = useLibraryActions();
  useSystemLanguage(!onboardingCompleted);

  const { handleSelectTheme } = prefsActions;
  const selectTheme = useCallback((id: string) => void handleSelectTheme(id, { quiet: true }), [handleSelectTheme]);
  const finish = () => {
    completeOnboarding();
    // The setup has already shown what the scan found.
    libraryActions.dismissLibraryRefreshSummary();
    setActiveTab('library');
  };

  return (
    <OnboardingView
      loc={prefs.loc}
      language={prefs.language}
      onLanguageChange={prefsActions.changeLanguage}
      folders={library.libraryFolders}
      foldersBusy={library.libraryFoldersBusy}
      foldersError={library.libraryFoldersError}
      folderCoveredBy={library.libraryFolderCoveredBy}
      scan={library.libraryRefresh}
      onAddFolder={() => void libraryActions.handleAddLibraryFolder()}
      onRemoveFolder={(path) => void libraryActions.handleRemoveLibraryFolder(path)}
      onReloadFolders={libraryActions.reloadLibraryFolders}
      onCancelScan={() => void libraryActions.cancelLibraryJob()}
      themes={prefs.themes}
      currentThemeId={prefs.currentTheme?.id}
      onSelectTheme={selectTheme}
      deck={prefs.nowPlayingVisualMode}
      onSelectDeck={prefsActions.handleSelectNowPlayingVisualMode}
      outputs={outputs}
      onRefreshOutputs={refreshOutputs}
      onSelectOutput={(device) => void handleSelectOutput(device)}
      listeningHistoryEnabled={prefs.listeningHistoryEnabled}
      onListeningHistoryChange={prefsActions.setListeningHistoryEnabled}
      coverUrl={playback.currentCover || FALLBACK_COVER}
      isPlaying={playback.status.state === 'Playing'}
      songCount={library.librarySummary.total_tracks}
      outputLabel={(outputs && targetSink(outputs)?.label) ?? prefs.loc.settings.output.systemDefault}
      onSkip={completeOnboarding}
      onFinish={finish}
    />
  );
}
