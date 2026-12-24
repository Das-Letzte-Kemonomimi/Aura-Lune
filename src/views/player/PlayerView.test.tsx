// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { PlayerView, type PlayerViewProps } from './PlayerView';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';

type SectionProps = Record<string, unknown>;

const seen = vi.hoisted(() => ({} as Record<string, SectionProps[]>));

/** Replaces a section with a stub that records the props it was rendered with. */
function stubSection(name: string) {
  return (props: SectionProps) => {
    (seen[name] ??= []).push(props);
    return null;
  };
}

vi.mock('./sections/PlayerDeck', () => ({ PlayerDeck: stubSection('PlayerDeck') }));
vi.mock('./sections/PlayerDisplay', () => ({ PlayerDisplay: stubSection('PlayerDisplay') }));
vi.mock('./sections/PlayerFaceplate', () => ({ PlayerFaceplate: stubSection('PlayerFaceplate') }));
vi.mock('./sections/PlayerSoundRow', () => ({ PlayerSoundRow: stubSection('PlayerSoundRow') }));
vi.mock('./sections/PlayerToolsRow', () => ({ PlayerToolsRow: stubSection('PlayerToolsRow') }));
vi.mock('./sections/PlayerPanel', () => ({ PlayerPanel: stubSection('PlayerPanel') }));

beforeEach(() => {
  for (const key of Object.keys(seen)) delete seen[key];
});
afterEach(cleanup);

function makeProps(overrides: Partial<PlayerViewProps> = {}): PlayerViewProps {
  return {
    loc: getTranslations('en'),
    language: 'en',
    layoutMaxWidth: '1200px',
    status: DEFAULT_PLAYBACK_STATUS,
    tracks: [],
    albums: [],
    queue: { items: [], current_index: null, loop_mode: 'None', shuffle: false, shuffle_order: [], shuffle_cursor: 0 },
    effectiveDisplayTitle: 'Title',
    effectiveDisplayArtist: 'Artist',
    filePath: null,
    playerTab: 'queue',
    setPlayerTab: vi.fn(),
    handleSeek: vi.fn(),
    ambienceMode: 'off',
    onSelectAmbience: vi.fn(),
    isSoundscapeOpen: false,
    setIsSoundscapeOpen: vi.fn(),
    setIsSleepTimerOpen: vi.fn(),
    sleepTimerRemainingSec: 300,
    sleepTimerTargetMode: 'time',
    showDesktopLyrics: false,
    onToggleDesktopLyrics: vi.fn(),
    setIsKeyBpmModalOpen: vi.fn(),
    setIsAnalysisModalOpen: vi.fn(),
    setIsHarmonicSuggesterOpen: vi.fn(),
    ...overrides,
  } as unknown as PlayerViewProps;
}

const lastProps = (name: string): SectionProps => (seen[name] ?? []).at(-1) ?? {};

describe('PlayerView', () => {
  it('gives the sleep countdown only to the display and the faceplate', () => {
    render(<PlayerView {...makeProps()} />);

    for (const name of ['PlayerDisplay', 'PlayerFaceplate']) {
      expect(lastProps(name).sleepTimerRemainingSec, name).toBe(300);
      expect(lastProps(name).sleepTimerTargetMode, name).toBe('time');
    }
    for (const name of ['PlayerDeck', 'PlayerSoundRow', 'PlayerToolsRow', 'PlayerPanel']) {
      expect(seen[name]?.length, `${name} rendered`).toBeGreaterThan(0);
      expect('sleepTimerRemainingSec' in lastProps(name), `${name} must not receive the countdown`).toBe(false);
      expect('sleepTimerTargetMode' in lastProps(name), `${name} must not receive the timer mode`).toBe(false);
    }
  });

  it('answers a request to show the panel once', () => {
    const onPlayerPanelRevealed = vi.fn();
    render(<PlayerView {...makeProps({ revealPlayerPanel: true, onPlayerPanelRevealed })} />);
    expect(onPlayerPanelRevealed).toHaveBeenCalledTimes(1);
  });
});
