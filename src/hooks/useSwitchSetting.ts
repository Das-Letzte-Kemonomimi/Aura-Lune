import { useEffect, useState } from 'react';
import { restoreSetting, setSetting, type SettingKey } from '../api/settings';
import { useAttempt, type Messenger } from './useAttempt';
import { useStableCallback } from './useStableCallback';

interface SwitchSettingOptions extends Messenger {
  /** What counts until the listener has chosen. */
  fallback: boolean;
  /** Said after a change that was saved. */
  messages?: { on: string; off: string };
  /** Whether an older version remembers in the browser that this was switched off. */
  wasOptedOut?: () => boolean;
}

/**
 * An on/off app setting: restored at start-up and saved with each change. A change that could not
 * be saved is taken back, and the user is told.
 */
export function useSwitchSetting(
  key: SettingKey,
  { fallback, messages, wasOptedOut, showMessage, loc }: SwitchSettingOptions,
) {
  const attempt = useAttempt({ showMessage, loc });
  const [isOn, setIsOn] = useState(fallback);

  const change = useStableCallback(async (on: boolean) => {
    setIsOn(on);
    const isSaved = await attempt(async () => {
      await setSetting(key, String(on));
      if (messages) showMessage(on ? messages.on : messages.off);
    });
    if (!isSaved) setIsOn(!on);
  });

  const restore = useStableCallback((saved: string | null) => {
    if (saved === null && wasOptedOut?.()) void change(false);
    else setIsOn(fallback ? saved !== 'false' : saved === 'true');
  });
  useEffect(() => {
    void restoreSetting(key, restore);
  }, [key, restore]);

  return [isOn, change] as const;
}
