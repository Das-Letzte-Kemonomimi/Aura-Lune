import type { Translations } from '../i18n';
import type { PlaybackStatus, ProcessingStage } from '../types/playback';

/**
 * Whether the engine reports that nothing changes the samples. Before the first report the path is
 * unknown, which does not count as bit-perfect.
 */
export function isBitPerfect(status: Pick<PlaybackStatus, 'processing_stages'>): boolean {
  return status.processing_stages?.length === 0;
}

/**
 * Whether the stage converts the stream to what the output accepts. No player setting switches such
 * a stage off.
 */
export function isOutputConversion(stage: ProcessingStage): boolean {
  return stage === 'resample' || stage === 'channel_mix' || stage === 'sample_format';
}

/** Translated names of the stages that change the audio, in signal-chain order. */
export function processingStageNames(
  loc: Translations,
  stages: readonly ProcessingStage[] | undefined,
): string[] {
  return (stages ?? []).map((stage) => loc.audioPath.stages[stage]);
}
