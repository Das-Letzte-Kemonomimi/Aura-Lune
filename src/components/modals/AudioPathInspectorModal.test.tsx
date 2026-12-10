// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { AudioPathInspectorModal } from './AudioPathInspectorModal';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import type { ProcessingStage } from '../../types/playback';

const loc = getTranslations('en');

function renderWith(stages: ProcessingStage[]) {
  render(
    <AudioPathInspectorModal
      isOpen
      onClose={vi.fn()}
      onResetBitPerfect={vi.fn()}
      currentLang="en"
      status={{ ...DEFAULT_PLAYBACK_STATUS, engine: 'Bypass', processing_stages: stages }}
    />,
  );
}

describe('AudioPathInspectorModal', () => {
  afterEach(cleanup);

  it('shows the bit-perfect badge when nothing changes the audio', () => {
    renderWith([]);

    expect(screen.getByText(loc.audioPath.badgeBitPerfect)).toBeTruthy();
    expect(screen.getByText(loc.audioPath.bitPerfectSummary)).toBeTruthy();
  });

  it('names every stage that breaks bit-perfect, even with the engine bypassed', () => {
    renderWith(['replay_gain', 'limiter']);

    expect(screen.getByText(loc.audioPath.badgeProcessed)).toBeTruthy();
    const list = screen.getByRole('list', { name: loc.audioPath.activeStages });
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual([
      loc.audioPath.stages.replay_gain,
      loc.audioPath.stages.limiter,
    ]);
    expect(screen.getByRole('button', { name: loc.audioPath.resetBtn })).toBeTruthy();
  });

  it('offers no reset when only the volume is below 100%', () => {
    renderWith(['volume']);

    expect(screen.getByText(loc.audioPath.stages.volume)).toBeTruthy();
    expect(screen.queryByRole('button', { name: loc.audioPath.resetBtn })).toBeNull();
  });
});
