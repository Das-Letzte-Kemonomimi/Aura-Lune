// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { PlayerView, type PlayerViewProps } from './PlayerView';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';

type SectionProps = Record<string, unknown>;

const seen = vi.hoisted(() => ({} as Record<string, SectionProps[]>));

vi.mock('../../components', () => ({
  LyricsView: () => null,
  SpectrumVisualizer: () => null,
}));

/** Replaces a section with a stub that records the props it was rendered with. */
function stubSection(name: string) {
  return (props: SectionProps) => {
    (seen[name] ??= []).push(props);
    return null;
  };
}

vi.mock('./sections/PlayerQueuePanel', () => ({ PlayerQueuePanel: stubSection('PlayerQueuePanel') }));
vi.mock('./sections/PlayerDspMiniBar', () => ({ PlayerDspMiniBar: stubSection('PlayerDspMiniBar') }));
vi.mock('./sections/PlayerTransportControls', () => ({ PlayerTransportControls: stubSection('PlayerTransportControls') }));
vi.mock('./sections/PlayerProgressSection', () => ({ PlayerProgressSection: stubSection('PlayerProgressSection') }));
vi.mock('./sections/PlayerQuickDspVibes', () => ({ PlayerQuickDspVibes: stubSection('PlayerQuickDspVibes') }));
vi.mock('./sections/PlayerVisualColumn', () => ({ PlayerVisualColumn: stubSection('PlayerVisualColumn') }));
vi.mock('./sections/PlayerToolbar', () => ({ PlayerToolbar: stubSection('PlayerToolbar') }));
vi.mock('./sections/PlayerTrackHeader', () => ({ PlayerTrackHeader: stubSection('PlayerTrackHeader') }));
vi.mock('./sections/PlayerTrackTools', () => ({ PlayerTrackTools: stubSection('PlayerTrackTools') }));
vi.mock('./sections/PlayerAtmosphereBar', () => ({ PlayerAtmosphereBar: stubSection('PlayerAtmosphereBar') }));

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
    effectiveDisplayTitle: 'Title',
    effectiveDisplayArtist: 'Artist',
    filePath: null,
    showLyrics: false,
    setShowLyrics: vi.fn(),
    handleSeek: vi.fn(),
    ambienceMode: 'off',
    onCycleAmbience: vi.fn(),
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
  it('gives the sleep countdown only to the atmosphere bar', () => {
    render(<PlayerView {...makeProps()} />);

    expect(lastProps('PlayerAtmosphereBar').sleepTimerRemainingSec).toBe(300);
    expect(lastProps('PlayerAtmosphereBar').sleepTimerTargetMode).toBe('time');

    for (const name of ['PlayerVisualColumn', 'PlayerTrackTools', 'PlayerToolbar', 'PlayerQueuePanel']) {
      expect(seen[name]?.length, `${name} rendered`).toBeGreaterThan(0);
      expect('sleepTimerRemainingSec' in lastProps(name), `${name} must not receive the countdown`).toBe(false);
      expect('sleepTimerTargetMode' in lastProps(name), `${name} must not receive the timer mode`).toBe(false);
    }
  });

  it('passes the tool handlers to the track tools row', () => {
    const props = makeProps({ showDesktopLyrics: true });
    render(<PlayerView {...props} />);

    const tools = lastProps('PlayerTrackTools');
    expect(tools.setIsKeyBpmModalOpen).toBe(props.setIsKeyBpmModalOpen);
    expect(tools.setIsAnalysisModalOpen).toBe(props.setIsAnalysisModalOpen);
    expect(tools.setIsHarmonicSuggesterOpen).toBe(props.setIsHarmonicSuggesterOpen);
    expect(tools.onToggleDesktopLyrics).toBe(props.onToggleDesktopLyrics);
    expect(tools.setShowLyrics).toBe(props.setShowLyrics);
    expect(tools.showLyrics).toBe(false);
    expect(tools.showDesktopLyrics).toBe(true);
  });
});
