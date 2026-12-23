import { lazy, Suspense, useCallback } from 'react';
import { useModalState, usePreferencesState, useShellActions, useShellState } from '../../../contexts/appContexts';
import { cn } from '../../../utils/cn';
import { loadAppSettingsModal } from '../../../views/settings/loadAppSettingsModal';
import { AppModalsContainer } from '../../modals/AppModalsContainer';
import { DragDropOverlay } from '../DragDropOverlay';
import { MainContentRouter } from '../MainContentRouter';
import { AppBackdrop } from './AppBackdrop';
import { AppHeaderHost } from './AppHeaderHost';
import { MiniPlayerHost } from './MiniPlayerHost';
import { NotificationsHost } from './NotificationsHost';
import { PlaybackDockHost } from './PlaybackDockHost';
import { QueueDrawerHost } from './QueueDrawerHost';

const AppSettingsHost = lazy(loadAppSettingsModal);
const BigScreenHost = lazy(() => import('../../../views/player/BigScreenHost').then((m) => ({ default: m.BigScreenHost })));
const OnboardingHost = lazy(() => import('../../../views/onboarding/OnboardingHost').then((m) => ({ default: m.OnboardingHost })));

function windowPadding(uiScale: number): string {
  if (uiScale >= 1.28) return 'px-3 pt-2.5 [--app-pb:0.375rem] sm:px-4';
  if (uiScale >= 1.18) return 'px-3.5 pt-3 [--app-pb:0.5rem] sm:px-5';
  return 'px-3.5 pt-3 [--app-pb:0.5rem] sm:px-6 sm:pt-3.5 sm:[--app-pb:0.625rem]';
}

/** What is on screen. It follows only the window mode and the open dialogs; each part reads its own values. */
export function AppShell() {
  const { uiScale, loc } = usePreferencesState();
  const { isMiniPlayer, isBigScreen, bootState, isDraggingOver } = useShellState();
  const { setIsDraggingOver } = useShellActions();
  const { isSettingsOpen, isOnboardingOpen } = useModalState();
  const dismissDragOverlay = useCallback(() => setIsDraggingOver(false), [setIsDraggingOver]);

  if (isMiniPlayer) return <MiniPlayerHost />;

  return (
    <div
      className={cn(
        'relative flex size-full max-h-full flex-col overflow-hidden pb-(--app-pb)',
        windowPadding(uiScale),
      )}
    >
      <AppBackdrop />

      {/* Hidden rather than unmounted in Big Screen and during setup, so the views keep their state. */}
      <div
        inert={!bootState.isReady ? true : undefined}
        className={cn('relative z-1 h-full min-h-0 flex-1 flex-col overflow-hidden', isBigScreen || isOnboardingOpen ? 'hidden' : 'flex')}
      >
        <AppHeaderHost />
        <MainContentRouter />
        <PlaybackDockHost />
        <QueueDrawerHost />
      </div>

      {isBigScreen && (
        <Suspense fallback={null}>
          <BigScreenHost />
        </Suspense>
      )}
      {isOnboardingOpen && (
        <Suspense fallback={null}>
          <OnboardingHost />
        </Suspense>
      )}
      {isSettingsOpen && (
        <Suspense fallback={null}>
          <AppSettingsHost />
        </Suspense>
      )}
      <AppModalsContainer />
      <NotificationsHost />
      {/* Outside the main container: its `z-1` stacking context would trap the overlay's `z-124`. */}
      <DragDropOverlay isDraggingOver={isDraggingOver} onDismiss={dismissDragOverlay} loc={loc} />
    </div>
  );
}
