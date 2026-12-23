import { modelFocusStore } from './settingsData';
import { requestOpenSettings } from './settingsNavigation';

/** Model behind song radio and the sound analysis. */
export const SOUND_MODEL_ID = 'clap_sound';
/** Model behind the moods in "Describe a playlist". */
export const TEXT_MODEL_ID = 'clap_text';
/** Dictionary behind furigana and the romaji of kanji. */
export const LYRICS_DICTIONARY_ID = 'ipadic';

/** Opens Settings → External tools at one AI model, for a feature that needs it. */
export function openModelSettings(modelId: string): void {
  modelFocusStore.set(modelId);
  requestOpenSettings('tools');
}
