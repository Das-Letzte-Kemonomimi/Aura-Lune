import { parseCrossfadeSetting } from '../../utils/crossfade';
import { errorMessage, invoke } from '../../api/ipc';
import { getSetting, setSetting } from '../../api/settings';
import { clampPreampDb, parseFiniteSetting } from '../../utils/preamp';
import { isSupportedLanguage, loadLocale } from '../../i18n';
import type { UseAppBootstrapOptions } from '../useAppBootstrap';

/** The browser-side "Recap" toggle of earlier versions; only an explicit `false` is an opt-out. */
const LEGACY_RECAP_OPT_IN_KEY = 'auralune_recap_opt_in';

function readLegacyRecapOptOut(): boolean {
  try {
    return localStorage.getItem(LEGACY_RECAP_OPT_IN_KEY) === 'false';
  } catch {
    return false;
  }
}

/** Browser-side notification toggles from earlier versions; carries over an explicit `false`. */
const LEGACY_DESKTOP_NOTIF_KEYS = [
  'auralune_desktop_notifications',
  'auralune_notifications_enabled',
] as const;

function readLegacyDesktopNotificationsOptOut(): boolean {
  try {
    for (const key of LEGACY_DESKTOP_NOTIF_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw === 'false') return true;
      if (raw === 'true') return false;
    }
    return false;
  } catch {
    return false;
  }
}

type Options = Pick<
  UseAppBootstrapOptions,
  | 'setLanguage'
  | 'setCloseToTray'
  | 'setListeningHistoryEnabled'
  | 'setDesktopNotificationsEnabled'
  | 'setAutoFetchCoversBg'
  | 'setCrossfadeDuration'
  | 'setBassBoost'
  | 'setStereoWidenerActive'
  | 'setStereoWidenerAmount'
  | 'setLimiterEnabled'
  | 'stereoWidenerActive'
  | 'stereoWidenerAmount'
>;

/**
 * Restores the saved settings and applies those the engine needs. One that fails keeps its default.
 * After `isDisposed` turns true, no state is set any more.
 */
export function loadInitialSettings(
  {
    setLanguage,
    setCloseToTray,
    setListeningHistoryEnabled,
    setDesktopNotificationsEnabled,
    setAutoFetchCoversBg,
    setCrossfadeDuration,
    setBassBoost,
    setStereoWidenerActive,
    setStereoWidenerAmount,
    setLimiterEnabled,
    stereoWidenerActive,
    stereoWidenerAmount,
  }: Options,
  isDisposed: () => boolean,
) {
  return Promise.allSettled([
    getSetting('app_language')
      .then(async (val) => {
        if (val && isSupportedLanguage(val)) {
          await loadLocale(val);
          if (!isDisposed()) setLanguage(val);
        }
      })
      .catch((e: unknown) => console.warn('Failed to read app_language:', errorMessage(e))),

    getSetting('close_to_tray')
      .then((val) => {
        if (!isDisposed()) setCloseToTray(val !== 'false');
      })
      .catch((e: unknown) => console.warn('Failed to read close_to_tray:', errorMessage(e))),

    getSetting('listening_history_enabled')
      .then((val) => {
        if (isDisposed()) return;
        if (val !== null) {
          setListeningHistoryEnabled(val !== 'false');
          return;
        }
        // Never saved on the backend: carry over the old browser-side "Recap" opt-out, so
        // someone who switched recording off before the backend honoured it stays opted out.
        if (readLegacyRecapOptOut()) {
          setListeningHistoryEnabled(false);
          setSetting('listening_history_enabled', 'false').catch((e: unknown) =>
            console.warn('Failed to migrate listening_history_enabled:', errorMessage(e))
          );
        }
      })
      .catch((e: unknown) => console.warn('Failed to read listening_history_enabled:', errorMessage(e))),

    getSetting('desktop_notifications_enabled')
      .then((val) => {
        if (isDisposed()) return;
        if (val !== null) {
          setDesktopNotificationsEnabled(val !== 'false');
          return;
        }
        if (readLegacyDesktopNotificationsOptOut()) {
          setDesktopNotificationsEnabled(false);
          setSetting('desktop_notifications_enabled', 'false').catch((e: unknown) =>
            console.warn('Failed to migrate desktop_notifications_enabled:', errorMessage(e))
          );
        }
      })
      .catch((e: unknown) => console.warn('Failed to read desktop_notifications_enabled:', errorMessage(e))),

    getSetting('auto_fetch_covers_bg')
      .then((val) => {
        if (!isDisposed() && setAutoFetchCoversBg) setAutoFetchCoversBg(val !== 'false');
      })
      .catch((e: unknown) => console.warn('Failed to read auto_fetch_covers_bg:', errorMessage(e))),

    getSetting('crossfade_duration')
      .then((val) => {
        const ms = parseCrossfadeSetting(val);
        if (!isDisposed()) setCrossfadeDuration(ms);
        invoke('set_crossfade_duration', { durationMs: ms }).catch((e: unknown) =>
          console.warn('Failed to apply crossfade_duration:', errorMessage(e))
        );
      })
      .catch((e: unknown) => console.warn('Failed to read crossfade_duration:', errorMessage(e))),

    getSetting('bass_boost')
      .then((val) => {
        if (!isDisposed() && val) {
          const num = parseFloat(val);
          if (!isNaN(num)) {
            setBassBoost(num);
            invoke('set_bass_boost', { boostDb: num }).catch((e: unknown) =>
              console.warn('Failed to apply bass_boost:', errorMessage(e))
            );
          }
        }
      })
      .catch((e: unknown) => console.warn('Failed to read bass_boost:', errorMessage(e))),

    Promise.all([
      getSetting('stereo_widener_active'),
      getSetting('stereo_widener_amount'),
    ])
      .then(([activeVal, amountVal]) => {
        const active = activeVal !== null ? activeVal === 'true' : stereoWidenerActive;
        const parsedAmt = amountVal ? parseFloat(amountVal) : NaN;
        const hasAmt = !Number.isNaN(parsedAmt);
        const amount = hasAmt ? parsedAmt : stereoWidenerAmount;
        if (!isDisposed()) {
          setStereoWidenerActive(active);
          if (hasAmt) setStereoWidenerAmount(parsedAmt);
        }
        invoke('set_stereo_widener', { active, amount }).catch((e: unknown) =>
          console.warn('Failed to apply stereo_widener:', errorMessage(e))
        );
      })
      .catch((e: unknown) => console.warn('Failed to read stereo_widener settings:', errorMessage(e))),

    getSetting('limiter_enabled')
      .then((val) => {
        const enabled = val !== 'false';
        if (!isDisposed()) setLimiterEnabled(enabled);
        invoke('set_limiter_enabled', { enabled }).catch((e: unknown) =>
          console.warn('Failed to apply limiter_enabled:', errorMessage(e))
        );
      })
      .catch((e: unknown) => console.warn('Failed to read limiter_enabled:', errorMessage(e))),

    // The always-on preamp (DSP Studio); its controls are restored by useDspManager.
    getSetting('preamp_db')
      .then((val) => {
        const preampDb = clampPreampDb(parseFiniteSetting(val, 0));
        if (preampDb !== 0) {
          invoke('set_preamp', { preampDb }).catch((e: unknown) =>
            console.warn('Failed to apply preamp_db:', errorMessage(e))
          );
        }
      })
      .catch((e: unknown) => console.warn('Failed to read preamp_db:', errorMessage(e))),
  ]);
}
