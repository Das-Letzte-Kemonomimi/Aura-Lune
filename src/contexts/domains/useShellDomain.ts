import { useCallback, useEffect, useRef, useState } from 'react';
import type { BootState } from '../../hooks/useAppBootstrap';
import { useMiniPlayer } from '../../hooks/useMiniPlayer';
import type { useModalManager } from '../../hooks/useModalManager';
import { resolveActiveTabAfterNavVisibilityChange, useNavTabs } from '../../hooks/useNavTabs';
import { usePlayerTab, type PlayerTab } from '../../hooks/usePlayerTab';
import type { ShowMessage, Toast } from '../../hooks/useToasts';
import type { Translations } from '../../i18n';
import { isSettingsRedirectTab, type AppTab } from '../../types/navigation';

export interface UseShellDomainOptions {
  modals: ReturnType<typeof useModalManager>;
  showMessage: ShowMessage;
  loc: Translations;
}

export function useShellDomain({ modals, showMessage, loc }: UseShellDomainOptions) {
  const { setIsSettingsOpen, setSettingsTab, setIsQueueOpen } = modals;
  const mainContentRef = useRef<HTMLElement | null>(null);
  const [activeTab, setActiveTab] = useState<AppTab>('player');

  // Old tabs that are now settings pages open the settings window instead.
  useEffect(() => {
    if (isSettingsRedirectTab(activeTab)) {
      setSettingsTab(activeTab);
      setIsSettingsOpen(true);
      setActiveTab('player');
    }
  }, [activeTab, setIsSettingsOpen, setSettingsTab]);

  // If the user hides the currently active view in Settings, return to Now Playing immediately.
  const { hiddenTabs } = useNavTabs();
  const prevHiddenTabsRef = useRef(hiddenTabs);
  useEffect(() => {
    const prev = prevHiddenTabsRef.current;
    prevHiddenTabsRef.current = hiddenTabs;
    const nextTab = resolveActiveTabAfterNavVisibilityChange(activeTab, prev, hiddenTabs);
    if (nextTab !== activeTab) {
      setActiveTab(nextTab);
    }
  }, [activeTab, hiddenTabs]);

  const { isMiniPlayer, toggleMiniPlayer } = useMiniPlayer({ showMessage, errorPrefix: loc.common.errorPrefix });
  const [isBigScreen, setIsBigScreen] = useState(false);
  // The mini player replaces the whole window, so Big Screen would still be open behind it.
  useEffect(() => {
    if (isMiniPlayer) setIsBigScreen(false);
  }, [isMiniPlayer]);

  // The panel under the Now Playing stage (queue or lyrics).
  const [playerTab, setPlayerTab] = usePlayerTab();
  const [revealPlayerPanel, setRevealPlayerPanel] = useState(false);
  const openPlayerPanel = useCallback((tab: PlayerTab) => {
    setPlayerTab(tab);
    setRevealPlayerPanel(true);
    setActiveTab('player');
  }, [setPlayerTab]);
  const openLyrics = useCallback(() => openPlayerPanel('lyrics'), [openPlayerPanel]);
  const onPlayerPanelRevealed = useCallback(() => setRevealPlayerPanel(false), []);
  const openPlayer = useCallback(() => {
    setActiveTab('player');
    mainContentRef.current?.scrollTo?.({ top: 0 });
  }, []);

  /** T: queue and lyrics swap on Now Playing; from any other view the lyrics open there. */
  const handleToggleLyrics = useCallback(() => {
    if (isBigScreen) return;
    openPlayerPanel(activeTab === 'player' && playerTab === 'lyrics' ? 'queue' : 'lyrics');
  }, [activeTab, isBigScreen, openPlayerPanel, playerTab]);
  /** The queue is a tab of Now Playing and a drawer everywhere else. */
  const handleShowQueue = useCallback(() => {
    if (isBigScreen) return;
    setIsQueueOpen((prev) => activeTab !== 'player' && !prev);
    if (activeTab === 'player') openPlayerPanel('queue');
  }, [activeTab, isBigScreen, openPlayerPanel, setIsQueueOpen]);

  // The bottom player bar takes over once the transport of the stage is out of view.
  const [isTransportVisible, setIsTransportVisible] = useState(true);

  return {
    mainContentRef,
    activeTab,
    setActiveTab,
    isMiniPlayer,
    toggleMiniPlayer,
    isBigScreen,
    setIsBigScreen,
    playerTab,
    setPlayerTab,
    revealPlayerPanel,
    onPlayerPanelRevealed,
    openLyrics,
    openPlayer,
    handleToggleLyrics,
    handleShowQueue,
    setIsTransportVisible,
    isPlayerScrolledDown: activeTab === 'player' && !isTransportVisible,
  };
}

export type ShellDomain = ReturnType<typeof useShellDomain>;

/** The shell with what only the providers know: messages on screen, start-up and file drops. */
export interface ShellContextValue extends ShellDomain {
  toasts: Toast[];
  dismissToast: (id: number) => void;
  bootState: BootState;
  isDraggingOver: boolean;
  setIsDraggingOver: (dragging: boolean) => void;
  isDraggingWallpaper: boolean;
}
