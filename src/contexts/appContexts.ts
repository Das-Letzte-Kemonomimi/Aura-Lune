import type { useModalManager } from '../hooks/useModalManager';
import { createDomainContext } from './createDomainContext';
import type { useDspDomain } from './domains/useDspDomain';
import type { useLibraryDomain } from './domains/useLibraryDomain';
import type { usePlaybackDomain } from './domains/usePlaybackDomain';
import type { usePreferencesDomain } from './domains/usePreferencesDomain';
import type { ShellContextValue } from './domains/useShellDomain';

/** Language, messages, themes, saved options and accounts. */
const Preferences = createDomainContext<ReturnType<typeof usePreferencesDomain>>('preferences');
export const PreferencesProvider = Preferences.Provider;
export const usePreferencesState = Preferences.useDomainState;
export const usePreferencesActions = Preferences.useActions;

/** Which view, window mode and panel is on screen, and start-up. */
const Shell = createDomainContext<ShellContextValue>('shell');
export const ShellProvider = Shell.Provider;
export const useShellState = Shell.useDomainState;
export const useShellActions = Shell.useActions;

/** Which dialogs are open, and for what. */
const ModalState = createDomainContext<ReturnType<typeof useModalManager>>('dialog');
export const ModalStateProvider = ModalState.Provider;
export const useModalState = ModalState.useDomainState;
export const useModalActions = ModalState.useActions;

/** Sound processing, ReplayGain and the output devices. */
const Dsp = createDomainContext<ReturnType<typeof useDspDomain>>('DSP');
export const DspProvider = Dsp.Provider;
export const useDspState = Dsp.useDomainState;
export const useDspActions = Dsp.useActions;

/** The playing track, transport, queue, sleep timer, practice mode and export. */
const Playback = createDomainContext<ReturnType<typeof usePlaybackDomain>>('playback');
export const PlaybackProvider = Playback.Provider;
export const usePlaybackState = Playback.useDomainState;
export const usePlaybackActions = Playback.useActions;

/** Songs, albums, playlists, radio, covers, search and downloads. */
const Library = createDomainContext<ReturnType<typeof useLibraryDomain>>('library');
export const LibraryProvider = Library.Provider;
export const useLibraryState = Library.useDomainState;
export const useLibraryActions = Library.useActions;
