import type { ComponentProps, ReactNode } from 'react';
import {
  DspProvider,
  LibraryProvider,
  ModalStateProvider,
  PlaybackProvider,
  PreferencesProvider,
  ShellProvider,
} from '../contexts/appContexts';
import type { BootState } from '../hooks/useAppBootstrap';
import { getTranslations } from '../i18n';
import type { LibrarySummary } from '../types/library';
import { DEFAULT_PLAYBACK_STATUS } from '../types/player';

const BOOTED: BootState = { isReady: true, isExiting: false, progress: 100, stage: 'ready' };
const EMPTY_LIBRARY: LibrarySummary = { total_tracks: 0, total_albums: 0, total_duration_ms: 0, youtube_songs_without_album: 0 };

type ValueOf<P extends (props: never) => unknown> = Partial<Parameters<P>[0] extends { value: infer V } ? V : never>;

export interface AppContextValues {
  preferences?: ValueOf<typeof PreferencesProvider>;
  shell?: ValueOf<typeof ShellProvider>;
  modals?: ValueOf<typeof ModalStateProvider>;
  dsp?: ValueOf<typeof DspProvider>;
  playback?: ValueOf<typeof PlaybackProvider>;
  library?: ValueOf<typeof LibraryProvider>;
}

/** The app contexts with only the values a test needs. Everything else is `undefined`. */
export function TestAppContexts({
  preferences,
  shell,
  modals,
  dsp,
  playback,
  library,
  children,
}: AppContextValues & { children: ReactNode }) {
  const full = <P,>(value: P): Required<P> => value as Required<P>;
  return (
    <PreferencesProvider
      value={full({ language: 'en', loc: getTranslations('en'), layoutMaxWidth: '1200px', ...preferences }) as ComponentProps<typeof PreferencesProvider>['value']}
    >
      <ShellProvider value={full({ activeTab: 'player', mainContentRef: { current: null }, bootState: BOOTED, ...shell }) as ComponentProps<typeof ShellProvider>['value']}>
        <ModalStateProvider value={full({ ...modals }) as ComponentProps<typeof ModalStateProvider>['value']}>
          <DspProvider value={full({ ...dsp }) as ComponentProps<typeof DspProvider>['value']}>
            <PlaybackProvider
              value={full({ status: DEFAULT_PLAYBACK_STATUS, filePath: '', currentPlayingTrack: null, practice: { session: undefined }, ...playback }) as ComponentProps<typeof PlaybackProvider>['value']}
            >
              <LibraryProvider value={full({ tracks: [], albums: [], playlists: [], queueOrigins: new Map(), librarySummary: EMPTY_LIBRARY, ...library }) as ComponentProps<typeof LibraryProvider>['value']}>
                {children}
              </LibraryProvider>
            </PlaybackProvider>
          </DspProvider>
        </ModalStateProvider>
      </ShellProvider>
    </PreferencesProvider>
  );
}
