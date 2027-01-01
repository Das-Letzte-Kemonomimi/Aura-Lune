import type { SettingsTab } from '../types/navigation';

/** Window event that asks `useModalManager` to open the Settings window on a tab. */
export const OPEN_SETTINGS_EVENT = 'auralune:open-settings';

declare global {
  interface WindowEventMap {
    [OPEN_SETTINGS_EVENT]: CustomEvent<SettingsTab>;
  }
}

/**
 * Opens Settings on `tab` from anywhere (a dialog section, a toast action) without
 * threading a callback through every prop builder. Dialogs that sit above Settings
 * close themselves before calling this.
 */
export function requestOpenSettings(tab: SettingsTab): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<SettingsTab>(OPEN_SETTINGS_EVENT, { detail: tab }));
}
