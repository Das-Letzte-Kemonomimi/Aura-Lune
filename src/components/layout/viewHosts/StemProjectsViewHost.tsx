import { useCallback } from 'react';
import { useModalActions, usePlaybackState, usePreferencesState } from '../../../contexts/appContexts';
import { StemProjectsLibraryView } from '../../../views/stems/StemProjectsLibraryView';

/** The saved stem projects; a new one starts from the playing song. */
export function StemProjectsViewHost() {
  const { language } = usePreferencesState();
  const { currentPlayingTrack } = usePlaybackState();
  const { openStemProject, openCreateStemProject } = useModalActions();
  const createFromCurrent = useCallback(
    () => openCreateStemProject(currentPlayingTrack),
    [openCreateStemProject, currentPlayingTrack],
  );

  return (
    <StemProjectsLibraryView
      currentLang={language}
      onOpenProject={openStemProject}
      onOpenCreateProject={createFromCurrent}
    />
  );
}
