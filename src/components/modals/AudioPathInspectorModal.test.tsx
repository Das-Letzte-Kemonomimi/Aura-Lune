// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AudioPathInspectorModal } from './AudioPathInspectorModal';
import { getTranslations } from '../../i18n';
import { DEFAULT_PLAYBACK_STATUS } from '../../types/player';
import type { ProcessingStage } from '../../types/playback';
import { fmt } from '../../utils/fmt';

const loc = getTranslations('en');
const t = loc.audioPath;

const TRACK = {
  id: 'q1',
  track_id: 7,
  uri: '/music/song.flac',
  title: 'Song',
  artist: 'Artist',
  album: null,
  duration_ms: 1000,
};

function show(stages: ProcessingStage[], isPlaying = true) {
  const handlers = { onResetBitPerfect: vi.fn(), onTurnOffStage: vi.fn(async () => {}), onOpenTarget: vi.fn() };
  render(
    <AudioPathInspectorModal
      onClose={vi.fn()}
      currentLang="en"
      currentTrack={null}
      outputs={null}
      preampDb={0}
      status={{
        ...DEFAULT_PLAYBACK_STATUS,
        state: isPlaying ? 'Playing' : 'Stopped',
        processing_stages: stages,
        current_track: isPlaying ? TRACK : null,
      }}
      {...handlers}
    />,
  );
  return handlers;
}

const turnOffName = (stage: ProcessingStage) => fmt(t.turnOffStage, t.stages[stage]);

describe('AudioPathInspectorModal', () => {
  afterEach(cleanup);

  it('says first whether playback is bit-perfect', () => {
    show([]);

    const verdict = within(screen.getByRole('status'));
    expect(verdict.getByText(t.verdictBitPerfect)).toBeTruthy();
    expect(verdict.getByText(t.bitPerfectSummary)).toBeTruthy();
    expect(screen.queryByRole('button', { name: t.resetBtn })).toBeNull();
  });

  it('counts and lists what changes the sound', () => {
    show(['replay_gain', 'limiter']);

    expect(screen.getByRole('status').textContent).toContain(fmt(t.verdictProcessed, 2));
    const steps = within(screen.getByRole('list', { name: t.chain })).getAllByRole('listitem');
    const texts = steps.map((step) => step.textContent);
    expect(texts[1]).toContain(t.stages.replay_gain);
    expect(texts[2]).toContain(t.stages.limiter);
  });

  it('turns off one stage', async () => {
    const { onTurnOffStage, onResetBitPerfect } = show(['reverb', 'crossfeed']);

    fireEvent.click(screen.getByRole('button', { name: turnOffName('reverb') }));

    expect(onTurnOffStage).toHaveBeenCalledExactlyOnceWith('reverb');
    expect(onResetBitPerfect).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: turnOffName('crossfeed') }).hasAttribute('disabled')).toBe(false),
    );
  });

  it('opens the controls of a stage', () => {
    const { onOpenTarget } = show(['parametric_eq']);

    fireEvent.click(screen.getByRole('button', { name: fmt(t.openStage, t.stages.parametric_eq) }));

    expect(onOpenTarget).toHaveBeenCalledWith('parametricEq');
  });

  it('resets everything', () => {
    const { onResetBitPerfect } = show(['reverb', 'volume']);

    fireEvent.click(screen.getByRole('button', { name: t.resetBtn }));

    expect(onResetBitPerfect).toHaveBeenCalledOnce();
  });

  it('says when nothing is playing', () => {
    show([], false);
    expect(screen.getByRole('status').textContent).toContain(t.verdictIdle);
  });
});
